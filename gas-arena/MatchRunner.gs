/**
 * 形四 AI 対局場（Keishi AI Arena） - 対局進行＆Push/Pull＆連続対局＆リーグ戦制御 (MatchRunner.gs)
 *
 * 機能:
 * - 通常形四：1局〜連続N局（10局・100局等、1局ごとに先攻・後攻を交互入替）
 * - 準形四：偏り・1手/2手必勝を排除した同一初期配置での先後入替2局ペア（KJF v1.0 two-game 準拠）
 * - 総当たりリーグ戦：全カードの1手ステップ自動連続進行＋完了時に回別の専用記録シートを自動保存
 * - Push型（UrlFetchApp POST + 302追従）および Pull型（Android クライアント）透過制御
 */

var MatchRunner = (function () {
  'use strict';

  var PROP_ACTIVE_MATCH = 'KEISHI_ACTIVE_MATCH_V1';
  var PROP_MATCH_SEQ = 'KEISHI_MATCH_SEQ_V1';
  var PROP_TOURNAMENT = 'KEISHI_TOURNAMENT_V1';
  var SAFE_LOOP_BUDGET_MS = 270000; // 4分30秒（GAS 6分制限に対する安全マージン）
  var PULL_WAIT_SLEEP_MS = 800;

  function nowRfc3339() {
    return KjfExporter.formatRfc3339(new Date(), 540);
  }

  function cloneJson(obj) {
    return obj === undefined ? undefined : JSON.parse(JSON.stringify(obj));
  }

  function withScriptLock(fn, timeoutMs) {
    var waitMs = typeof timeoutMs === 'number' ? timeoutMs : 8000;
    if (typeof LockService === 'undefined' || !LockService.getScriptLock) {
      return fn();
    }
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(waitMs)) {
      throw new Error('対局場が他の処理を実行中です。少し待ってから再試行してください。');
    }
    try {
      return fn();
    } finally {
      try {
        lock.releaseLock();
      } catch (e) {
        // ignore
      }
    }
  }

  function loadActiveMatch() {
    var raw = PropertiesService.getScriptProperties().getProperty(PROP_ACTIVE_MATCH);
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch (e) {
      return null;
    }
  }

  function saveActiveMatch(record) {
    var props = PropertiesService.getScriptProperties();
    if (!record) {
      props.deleteProperty(PROP_ACTIVE_MATCH);
      return;
    }
    props.setProperty(PROP_ACTIVE_MATCH, JSON.stringify(record));
  }

  function loadTournament() {
    var raw = PropertiesService.getScriptProperties().getProperty(PROP_TOURNAMENT);
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch (e) {
      return null;
    }
  }

  function saveTournament(tour) {
    var props = PropertiesService.getScriptProperties();
    if (!tour) {
      props.deleteProperty(PROP_TOURNAMENT);
      return;
    }
    props.setProperty(PROP_TOURNAMENT, JSON.stringify(tour));
  }

  function generateMatchId() {
    var props = PropertiesService.getScriptProperties();
    var seq = parseInt(props.getProperty(PROP_MATCH_SEQ) || '0', 10) + 1;
    props.setProperty(PROP_MATCH_SEQ, String(seq));
    var d = new Date();
    var jst = new Date(d.getTime() + 540 * 60000);
    var ymd =
      jst.getUTCFullYear() +
      ('0' + (jst.getUTCMonth() + 1)).slice(-2) +
      ('0' + jst.getUTCDate()).slice(-2);
    var num = ('000' + seq).slice(-3);
    return ymd + '-' + num;
  }

  function normalizeParticipant(p) {
    return {
      id: p.id,
      name: p.name,
      author: p.author || '',
      version: p.version || '1.0.0',
      type: p.type || 'engine',
      connectionType: p.connectionType,
      endpoint: p.endpoint
    };
  }

  // ===========================================================================
  // Push型 AI 通信（ping / think）
  // ===========================================================================

  function extractRedirectLocation(res) {
    if (!res || typeof res.getHeaders !== 'function') return null;
    var headers = res.getHeaders() || {};
    return headers.Location || headers.location || null;
  }

  function postJsonWithRedirect(url, bodyObj) {
    var started = Date.now();
    try {
      var res = UrlFetchApp.fetch(url, {
        method: 'post',
        contentType: 'application/json',
        payload: JSON.stringify(bodyObj),
        followRedirects: false,
        muteHttpExceptions: true
      });
      var code = res.getResponseCode();
      // GAS Webアプリは POST に対して 302 で GET(script.googleusercontent.com) へリダイレクトする
      var hops = 0;
      while ((code === 301 || code === 302 || code === 303 || code === 307 || code === 308) && hops < 3) {
        var loc = extractRedirectLocation(res);
        if (!loc) break;
        res = UrlFetchApp.fetch(loc, {
          method: 'get',
          followRedirects: false,
          muteHttpExceptions: true
        });
        code = res.getResponseCode();
        hops++;
      }
      var elapsedMs = Date.now() - started;
      var text = res.getContentText();

      if (code < 200 || code >= 300) {
        return {
          ok: false,
          httpCode: code,
          elapsedMs: elapsedMs,
          error: 'HTTP ' + code + ': ' + String(text || '').slice(0, 200),
          data: null
        };
      }

      var data;
      try {
        data = JSON.parse(text);
      } catch (parseErr) {
        return {
          ok: false,
          httpCode: code,
          elapsedMs: elapsedMs,
          error: 'JSON以外の応答（公開設定が「全員」か確認してください）: ' + String(text || '').slice(0, 140),
          data: null
        };
      }

      return {
        ok: true,
        httpCode: code,
        elapsedMs: elapsedMs,
        error: null,
        data: data
      };
    } catch (fetchErr) {
      return {
        ok: false,
        httpCode: 0,
        elapsedMs: Date.now() - started,
        error: '通信エラー: ' + (fetchErr && fetchErr.message ? fetchErr.message : String(fetchErr)),
        data: null
      };
    }
  }

  function pingPushAi(url) {
    var req = {
      protocol: 'keishi-ai-http',
      protocolVersion: '1.0',
      action: 'ping'
    };
    var resp = postJsonWithRedirect(url, req);
    if (!resp.ok) {
      return {
        ok: false,
        elapsedMs: resp.elapsedMs,
        error: resp.error,
        profile: null
      };
    }
    var d = resp.data || {};
    if (d.ok !== true || typeof d.name !== 'string' || d.name.trim().length === 0) {
      return {
        ok: false,
        elapsedMs: resp.elapsedMs,
        error: '接続テスト応答に ok:true および name が必要です',
        profile: null
      };
    }
    return {
      ok: true,
      elapsedMs: resp.elapsedMs,
      error: null,
      profile: {
        name: d.name.trim(),
        author: typeof d.author === 'string' ? d.author.trim() : '',
        version: typeof d.version === 'string' && d.version.trim().length > 0 ? d.version.trim() : '1.0.0',
        comment: typeof d.comment === 'string' ? d.comment.trim() : '',
        supportedModes: Array.isArray(d.supportedModes) ? d.supportedModes : ['standard', 'initial_position']
      }
    };
  }

  // ===========================================================================
  // UI 返却用ペイロード整形
  // ===========================================================================

  function buildTournamentSummary(tour) {
    if (!tour) return null;
    var doneCount = 0;
    for (var i = 0; i < tour.fixtures.length; i++) {
      if (tour.fixtures[i].status === 'done') doneCount++;
    }
    return {
      tournamentId: tour.tournamentId,
      status: tour.status,
      mode: tour.mode,
      numGamesPerPair: tour.numGamesPerPair || 1,
      matchType: tour.matchType || 'single',
      totalFixtures: tour.fixtures.length,
      completedFixtures: doneCount,
      currentFixtureIndex: tour.currentFixtureIndex,
      snapshotSheetName: tour.snapshotSheetName || null,
      fixtures: tour.fixtures.map(function (f) {
        return {
          index: f.index,
          p1Name: f.p1.name,
          p2Name: f.p2.name,
          status: f.status,
          summary: f.summary || ''
        };
      })
    };
  }

  function buildUiSnapshot(record, extra) {
    var st = record ? record.state : null;
    var kjfExport = record ? record.kjfExport : null;
    var tour = loadTournament();
    var out = {
      ok: true,
      hasMatch: !!st,
      waiting: false,
      waitingFor: null,
      remainingMs: null,
      message: (extra && extra.message) || '',
      tournament: buildTournamentSummary(tour)
    };
    if (!st) return out;

    var lastMove = st.moveHistory.length > 0 ? st.moveHistory[st.moveHistory.length - 1] : null;
    out.matchId = st.matchId;
    out.mode = st.mode;
    out.openingNo = record.openingNo || null;
    out.matchType = record.matchType || (record.totalGames === 2 ? 'two-game' : 'single');
    out.gameNo = record.gameNo || 1;
    out.totalGames = record.totalGames || 1;
    out.seriesTally = record.seriesTally || null;
    out.seriesSummary = record.seriesSummary || null;
    out.seriesContinuePending = !!record.seriesContinuePending;
    out.status = st.status;
    out.ply = st.ply;
    out.maxPly = st.maxPly;
    out.turn = st.turn;
    out.phase = st.phase;
    out.timeLimitMs = st.timeLimitMs;
    out.winner = st.winner;
    out.reason = st.reason;
    out.foulCode = st.foulCode;
    out.reasonDetail = st.reasonDetail;
    out.winningSquare = st.winningSquare;
    out.board = st.board;
    out.pieces = st.pieces;
    out.forbiddenReturn = st.forbiddenReturnByPlayer[st.turn] || null;
    out.players = {
      black: record.participants.black,
      white: record.participants.white
    };
    out.lastMove = lastMove;
    out.moveHistory = st.moveHistory;
    out.placementHistory = st.placementHistory;
    out.kjfInitial = st.kjfInitial;
    out.kjfCompatible = kjfExport ? !!kjfExport.compatible : null;
    out.kjfJson = kjfExport ? kjfExport.json : null;
    out.arenaRecordJson = kjfExport && kjfExport.arenaRecord ? JSON.stringify(kjfExport.arenaRecord) : null;
    out.paused = !!record.paused;

    if (extra) {
      if (extra.waiting !== undefined) out.waiting = !!extra.waiting;
      if (extra.waitingFor !== undefined) out.waitingFor = extra.waitingFor;
      if (extra.remainingMs !== undefined) out.remainingMs = extra.remainingMs;
      if (extra.stepResult !== undefined) out.stepResult = extra.stepResult;
    }
    return out;
  }

  // ===========================================================================
  // 連続対局（1局〜N局 / 準形四 同配置2局ペア）＆ リーグ戦進行
  // ===========================================================================

  function winnerParticipantIdOfGame(st, participants) {
    if (!st || !st.winner) return null;
    return participants[st.winner].id;
  }

  function winnerPlayerNameOfGame(st, participants) {
    if (!st || !st.winner) return null;
    return participants[st.winner].name;
  }

  function formatSeriesSummary(record) {
    var t = record.seriesTally;
    if (!t || record.totalGames <= 1) return null;
    var p1Name = record.seriesPlayers.p1.name;
    var p2Name = record.seriesPlayers.p2.name;
    var prefix =
      record.state.mode === JudgeEngine.MODES.INITIAL_POSITION && record.totalGames === 2
        ? '準形四 先後入替2局'
        : '連続' + record.totalGames + '局';

    if (record.gameNo < record.totalGames && record.state.status === 'finished') {
      return (
        prefix +
        ' (' +
        record.gameNo +
        '/' +
        record.totalGames +
        '局完了: ' +
        p1Name +
        ' ' +
        t.p1Wins +
        '勝 - ' +
        p2Name +
        ' ' +
        t.p2Wins +
        '勝' +
        (t.draws > 0 ? ' - ' + t.draws + '分' : '') +
        ')'
      );
    }

    if (record.totalGames === 2) {
      if (t.p1Wins === 2) return prefix + ' 決着: ' + p1Name + ' 2連勝！';
      if (t.p2Wins === 2) return prefix + ' 決着: ' + p2Name + ' 2連勝！';
      if (t.p1Wins === 1 && t.p2Wins === 1) return prefix + ' 引き分け（1勝1敗）';
      return prefix + ' 引き分け（' + t.p1Wins + '勝-' + t.p2Wins + '勝-' + t.draws + '分）';
    }

    var leader =
      t.p1Wins > t.p2Wins
        ? p1Name + ' 勝ち越し'
        : t.p2Wins > t.p1Wins
        ? p2Name + ' 勝ち越し'
        : '引き分け';
    return (
      prefix +
      ' 終了: ' +
      leader +
      '（' +
      p1Name +
      ' ' +
      t.p1Wins +
      '勝 - ' +
      p2Name +
      ' ' +
      t.p2Wins +
      '勝 - ' +
      t.draws +
      '分）'
    );
  }

  function finalizeIfEnded(record) {
    if (!record || !record.state || record.state.status === 'playing' || record.finalized) {
      return;
    }
    if (!record.state.endedAt) {
      record.state.endedAt = nowRfc3339();
    }
    record.pendingTask = null;

    var curGameNo = record.gameNo || 1;
    var totalGames = record.totalGames || 1;
    var isInitMode = record.state.mode === JudgeEngine.MODES.INITIAL_POSITION;
    var isPairGame2 = isInitMode && curGameNo % 2 === 0 && !!record.pairGame1Archive;

    var p1Meta = {
      name: record.seriesPlayers ? record.seriesPlayers.p1.name : record.participants.black.name,
      type: (record.seriesPlayers ? record.seriesPlayers.p1.type : record.participants.black.type) || 'engine',
      version: record.seriesPlayers ? record.seriesPlayers.p1.version : record.participants.black.version,
      author: record.seriesPlayers ? record.seriesPlayers.p1.author : record.participants.black.author
    };
    var p2Meta = {
      name: record.seriesPlayers ? record.seriesPlayers.p2.name : record.participants.white.name,
      type: (record.seriesPlayers ? record.seriesPlayers.p2.type : record.participants.white.type) || 'engine',
      version: record.seriesPlayers ? record.seriesPlayers.p2.version : record.participants.white.version,
      author: record.seriesPlayers ? record.seriesPlayers.p2.author : record.participants.white.author
    };

    // 1. KJF v1.0 棋譜出力（準形四のペア第2局は KJF v1.0 two-game 2局セットを出力）
    if (isPairGame2 && record.state.status === 'finished') {
      record.kjfExport = KjfExporter.exportMatch([record.pairGame1Archive.state, record.state], {
        matchType: 'two-game',
        event: record.eventName || '形四 AI 対局場（準形四 2局セット）',
        site: '形四 AI 対局場（Keishi AI Arena）',
        p1: p1Meta,
        p2: p2Meta
      });
    } else {
      record.kjfExport = KjfExporter.exportSingleGame(record.state, {
        event: record.eventName || '形四 AI 対局場',
        site: '形四 AI 対局場（Keishi AI Arena）',
        p1: {
          name: record.participants.black.name,
          type: record.participants.black.type || 'engine',
          version: record.participants.black.version,
          author: record.participants.black.author
        },
        p2: {
          name: record.participants.white.name,
          type: record.participants.white.type || 'engine',
          version: record.participants.white.version,
          author: record.participants.white.author
        }
      });
    }

    // 2. 連続対局スコア集計
    if (record.state.status === 'finished' && record.seriesTally) {
      var winId = winnerParticipantIdOfGame(record.state, record.participants);
      if (!winId) record.seriesTally.draws++;
      else if (winId === record.seriesPlayers.p1.id) record.seriesTally.p1Wins++;
      else record.seriesTally.p2Wins++;
    }

    // 3. 準形四の奇数局ならペア第1局を退避
    if (isInitMode && curGameNo % 2 === 1 && record.state.status === 'finished') {
      record.pairGame1Archive = {
        state: cloneJson(record.state),
        winnerName: winnerPlayerNameOfGame(record.state, record.participants),
        initialPieces: cloneJson(record.initialPieces)
      };
    }

    // 4. 次局の自動継続判定
    if (record.state.status === 'finished' && curGameNo < totalGames) {
      record.seriesContinuePending = true;
    } else {
      record.seriesContinuePending = false;
    }
    record.seriesSummary = formatSeriesSummary(record);
    record.finalized = true;

    // 5. リーグ戦の個別局ログ記録
    recordGameResultToTournament(record);

    if (typeof ArenaSheets !== 'undefined') {
      ArenaSheets.renderArenaBoard(record);
      ArenaSheets.appendKjfLog(record);
      ArenaSheets.rebuildStandingsSheet();
    }

    // 6. シリーズ（1局 or 連続N局）完了時にリーグ戦の次カードへ進める
    if (!record.seriesContinuePending) {
      updateTournamentOnSeriesFinished(record);
    }
  }

  function startNextGameInSeries(record) {
    var nextGameNo = (record.gameNo || 1) + 1;
    var mode = record.state.mode;
    var seriesMatchId = record.seriesMatchId || record.matchId.replace(/-G\d+$/, '');
    var nextMatchId = seriesMatchId + '-G' + nextGameNo;

    var nextBlack;
    var nextWhite;
    var nextFirst;
    var nextInitialPieces = null;

    if (mode === JudgeEngine.MODES.INITIAL_POSITION) {
      if (nextGameNo % 2 === 0 && record.pairGame1Archive) {
        // ペア第2局：同じ初期配置を黒白交換・白先手（KJF v1.0 §5.4 準拠）
        nextBlack = record.seriesPlayers.p1;
        nextWhite = record.seriesPlayers.p2;
        nextFirst = 'white';
        nextInitialPieces = JudgeEngine.swapInitialPieces(record.pairGame1Archive.initialPieces);
      } else {
        // 新しい2局ペアの第1局：固定番号指定がなければ別の1811番手配置を抽選
        record.pairGame1Archive = null;
        nextBlack = record.seriesPlayers.p1;
        nextWhite = record.seriesPlayers.p2;
        nextFirst = 'black';
        if (record.fixedOpeningNo) {
          var nextFixed = JudgeEngine.getOpening1811(record.fixedOpeningNo);
          nextInitialPieces = { black: nextFixed.black, white: nextFixed.white };
          record.openingNo = nextFixed.openingNo;
        } else {
          var nextRand = JudgeEngine.pickRandomOpening1811();
          if (JudgeEngine.OPENINGS_1811_COUNT > 1 && nextRand.openingNo === record.openingNo) {
            nextRand = JudgeEngine.getOpening1811((nextRand.openingNo % JudgeEngine.OPENINGS_1811_COUNT) + 1);
          }
          nextInitialPieces = { black: nextRand.black, white: nextRand.white };
          record.openingNo = nextRand.openingNo;
        }
      }
    } else {
      // 通常形四：奇数局は p1 先攻(黒)、偶数局は p2 先攻(黒) で交互入替
      if (nextGameNo % 2 === 1) {
        nextBlack = record.seriesPlayers.p1;
        nextWhite = record.seriesPlayers.p2;
      } else {
        nextBlack = record.seriesPlayers.p2;
        nextWhite = record.seriesPlayers.p1;
      }
      nextFirst = 'black';
    }

    var nextState = JudgeEngine.createGameState({
      matchId: nextMatchId,
      gameNo: mode === JudgeEngine.MODES.INITIAL_POSITION ? (nextGameNo % 2 === 0 ? 2 : 1) : nextGameNo,
      mode: mode,
      first: nextFirst,
      initialPieces: nextInitialPieces,
      maxPly: record.state.maxPly,
      enableRepetitionDraw: record.state.enableRepetitionDraw,
      timeLimitMs: record.state.timeLimitMs,
      startedAt: nowRfc3339(),
      blackPlayer: {
        id: 'p1',
        name: nextBlack.name,
        type: nextBlack.type || 'engine',
        version: nextBlack.version,
        author: nextBlack.author
      },
      whitePlayer: {
        id: 'p2',
        name: nextWhite.name,
        type: nextWhite.type || 'engine',
        version: nextWhite.version,
        author: nextWhite.author
      }
    });

    record.matchId = nextMatchId;
    record.gameNo = nextGameNo;
    record.participants = { black: nextBlack, white: nextWhite };
    record.initialPieces = nextInitialPieces;
    record.state = nextState;
    record.pendingTask = null;
    record.finalized = false;
    record.seriesContinuePending = false;
    record.kjfExport = null;

    saveActiveMatch(record);
    if (typeof ArenaSheets !== 'undefined') {
      if (typeof ArenaSheets.syncArenaPlayerLabels === 'function') {
        ArenaSheets.syncArenaPlayerLabels(nextBlack.name, nextWhite.name);
      }
      ArenaSheets.renderArenaBoard(record);
    }
    return record;
  }

  function recordGameResultToTournament(record) {
    var tour = loadTournament();
    if (!tour || tour.status !== 'running' || !record.tournamentId || tour.tournamentId !== record.tournamentId) {
      return;
    }
    if (record.state.status !== 'finished') return;
    if (!Array.isArray(tour.gameResults)) tour.gameResults = [];
    tour.gameResults.push({
      matchId: record.matchId,
      mode: record.state.mode,
      blackName: record.participants.black.name,
      whiteName: record.participants.white.name,
      winnerColor: record.state.winner,
      winnerName: record.state.winner ? record.participants[record.state.winner].name : null,
      reason: record.state.reason || '',
      ply: record.state.ply
    });
    saveTournament(tour);
  }

  function updateTournamentOnSeriesFinished(record) {
    var tour = loadTournament();
    if (!tour || tour.status !== 'running') return;
    if (!record.tournamentId || tour.tournamentId !== record.tournamentId) return;

    var idx = tour.currentFixtureIndex;
    if (idx < 0 || idx >= tour.fixtures.length) return;
    var fix = tour.fixtures[idx];

    if (record.state.status === 'interrupted') {
      fix.status = 'stopped';
      fix.summary = '中断';
      tour.status = 'stopped';
      saveTournament(tour);
      return;
    }

    fix.status = 'done';
    if (record.seriesSummary) {
      fix.summary = record.seriesSummary;
    } else if (record.state.winner) {
      fix.summary = record.participants[record.state.winner].name + ' 勝';
    } else {
      fix.summary = '引分';
    }

    tour.currentFixtureIndex = idx + 1;
    if (tour.currentFixtureIndex >= tour.fixtures.length) {
      tour.status = 'completed';
      tour.endedAt = nowRfc3339();
      // リーグ戦完了時に「今回の実施記録専用シート」を別シートとして自動生成！
      if (typeof ArenaSheets !== 'undefined' && ArenaSheets.createLeagueSnapshotSheet) {
        tour.snapshotSheetName = ArenaSheets.createLeagueSnapshotSheet(tour);
      }
    }
    saveTournament(tour);
  }

  function resolveTotalGames(cfg, mode) {
    var n = 1;
    if (typeof cfg.numGames === 'number' && cfg.numGames >= 1) {
      n = Math.min(200, Math.floor(cfg.numGames));
    } else if (cfg.matchType === 'two-game') {
      n = 2;
    }
    // 準形四は必ず「同一初期配置での先後入替 2局ペア」にする
    if (mode === JudgeEngine.MODES.INITIAL_POSITION) {
      if (n < 2) n = 2;
      else if (n % 2 === 1) n += 1;
    }
    return n;
  }

  function startMatchInternal(config) {
    var cfg = config || {};
    var blackParticipant = normalizeParticipant(cfg.blackParticipant);
    var whiteParticipant = normalizeParticipant(cfg.whiteParticipant);

    var mode = cfg.mode === JudgeEngine.MODES.INITIAL_POSITION
      ? JudgeEngine.MODES.INITIAL_POSITION
      : JudgeEngine.MODES.STANDARD;
    var totalGames = resolveTotalGames(cfg, mode);
    var matchType = totalGames === 2 ? 'two-game' : totalGames > 2 ? 'series' : 'single';
    var maxPly = typeof cfg.maxPly === 'number' && cfg.maxPly > 0 ? Math.floor(cfg.maxPly) : 200;
    var timeLimitMs = typeof cfg.timeLimitMs === 'number' && cfg.timeLimitMs >= 1000
      ? Math.floor(cfg.timeLimitMs)
      : 10000;
    var enableRepetitionDraw = cfg.enableRepetitionDraw !== undefined ? !!cfg.enableRepetitionDraw : true;

    var initialPieces = null;
    var openingNo = null;
    var fixedOpeningNo = null;
    if (mode === JudgeEngine.MODES.INITIAL_POSITION) {
      if (cfg.initialPieces) {
        initialPieces = cfg.initialPieces;
      } else {
        var reqNo = parseInt(cfg.openingNo, 10);
        if (isFinite(reqNo) && reqNo >= 1 && reqNo <= JudgeEngine.OPENINGS_1811_COUNT) {
          var chosenFixed = JudgeEngine.getOpening1811(reqNo);
          initialPieces = { black: chosenFixed.black, white: chosenFixed.white };
          openingNo = chosenFixed.openingNo;
          fixedOpeningNo = chosenFixed.openingNo;
        } else {
          var chosenRand = JudgeEngine.pickRandomOpening1811();
          initialPieces = { black: chosenRand.black, white: chosenRand.white };
          openingNo = chosenRand.openingNo;
        }
      }
    }

    var baseMatchId = cfg.matchId || generateMatchId();
    var matchId = totalGames > 1 ? baseMatchId + '-G1' : baseMatchId;

    var state = JudgeEngine.createGameState({
      matchId: matchId,
      gameNo: 1,
      mode: mode,
      first: cfg.first || 'black',
      initialPieces: initialPieces,
      maxPly: maxPly,
      enableRepetitionDraw: enableRepetitionDraw,
      timeLimitMs: timeLimitMs,
      startedAt: nowRfc3339(),
      blackPlayer: {
        id: 'p1',
        name: blackParticipant.name,
        type: blackParticipant.type,
        version: blackParticipant.version,
        author: blackParticipant.author
      },
      whitePlayer: {
        id: 'p2',
        name: whiteParticipant.name,
        type: whiteParticipant.type,
        version: whiteParticipant.version,
        author: whiteParticipant.author
      }
    });

    var record = {
      matchId: matchId,
      seriesMatchId: baseMatchId,
      matchType: matchType,
      gameNo: 1,
      totalGames: totalGames,
      openingNo: openingNo,
      fixedOpeningNo: fixedOpeningNo,
      tournamentId: cfg.tournamentId || null,
      eventName:
        cfg.eventName ||
        (mode === JudgeEngine.MODES.INITIAL_POSITION
          ? '形四 AI 対局場（準形四 ' + (openingNo ? '1811番手 #' + openingNo + '・' : '') + totalGames + '局）'
          : totalGames > 1
          ? '形四 AI 対局場（連続' + totalGames + '局）'
          : '形四 AI 対局場'),
      seriesPlayers: {
        p1: blackParticipant,
        p2: whiteParticipant
      },
      seriesTally: { p1Wins: 0, p2Wins: 0, draws: 0 },
      participants: {
        black: blackParticipant,
        white: whiteParticipant
      },
      initialPieces: initialPieces,
      state: state,
      pairGame1Archive: null,
      seriesContinuePending: false,
      seriesSummary: null,
      pendingTask: null,
      paused: false,
      finalized: false,
      kjfExport: null
    };

    saveActiveMatch(record);
    if (typeof ArenaSheets !== 'undefined') {
      if (typeof ArenaSheets.syncArenaPlayerLabels === 'function') {
        ArenaSheets.syncArenaPlayerLabels(blackParticipant.name, whiteParticipant.name);
      }
      ArenaSheets.renderArenaBoard(record);
    }
    return record;
  }

  function startMatch(config) {
    return withScriptLock(function () {
      var cfg = config || {};
      if (!cfg.blackParticipant || !cfg.whiteParticipant) {
        throw new Error('先攻(黒)・後攻(白)の両方の参加AIを指定してください。');
      }
      // 未完了のまま残っていた旧対局があれば自動で中断クリーンアップ
      var prev = loadActiveMatch();
      if (prev && prev.state && prev.state.status === 'playing') {
        JudgeEngine.applyInterruption(prev.state, '新規対局開始により自動終了', nowRfc3339());
        prev.pendingTask = null;
        saveActiveMatch(prev);
      }
      if (!cfg.tournamentId) {
        saveTournament(null);
      }
      var record = startMatchInternal(cfg);
      var label =
        record.totalGames > 1
          ? '連続' + record.totalGames + '局（第1局 ' + record.matchId + '）を開始しました。'
          : '対局 ' + record.matchId + ' を開始しました。';
      return buildUiSnapshot(record, { message: label });
    });
  }

  function startRoundRobinTournament(config) {
    return withScriptLock(function () {
      var cfg = config || {};
      var participants = Array.isArray(cfg.participants) ? cfg.participants : [];
      if (participants.length < 2) {
        throw new Error('総当たりリーグ戦には 2 体以上の参加AIが必要です。');
      }
      // 未完了のまま残っていた旧対局があれば自動で中断クリーンアップ
      var prev = loadActiveMatch();
      if (prev && prev.state && prev.state.status === 'playing') {
        JudgeEngine.applyInterruption(prev.state, 'リーグ戦開始により自動終了', nowRfc3339());
        prev.pendingTask = null;
        saveActiveMatch(prev);
      }

      var mode = cfg.mode === JudgeEngine.MODES.INITIAL_POSITION
        ? JudgeEngine.MODES.INITIAL_POSITION
        : JudgeEngine.MODES.STANDARD;
      var tourOpeningNo = null;
      if (mode === JudgeEngine.MODES.INITIAL_POSITION && cfg.openingNo !== undefined && cfg.openingNo !== null && cfg.openingNo !== '') {
        var parsedTourNo = parseInt(cfg.openingNo, 10);
        if (isFinite(parsedTourNo) && parsedTourNo >= 1 && parsedTourNo <= JudgeEngine.OPENINGS_1811_COUNT) {
          tourOpeningNo = parsedTourNo;
        }
      }
      var numGamesPerPair = resolveTotalGames(cfg, mode);
      var matchType = numGamesPerPair === 2 ? 'two-game' : numGamesPerPair > 2 ? 'series' : 'single';
      var timeLimitMs = typeof cfg.timeLimitMs === 'number' && cfg.timeLimitMs >= 1000 ? Math.floor(cfg.timeLimitMs) : 10000;
      var maxPly = typeof cfg.maxPly === 'number' && cfg.maxPly > 0 ? Math.floor(cfg.maxPly) : 200;
      var enableRepetitionDraw = cfg.enableRepetitionDraw !== undefined ? !!cfg.enableRepetitionDraw : true;

      var normalizedList = participants.map(normalizeParticipant);
      var fixtures = [];
      var idx = 0;
      for (var i = 0; i < normalizedList.length; i++) {
        for (var j = i + 1; j < normalizedList.length; j++) {
          fixtures.push({
            index: idx++,
            p1: normalizedList[i],
            p2: normalizedList[j],
            status: 'pending',
            summary: ''
          });
        }
      }

      var tournamentId = 'LEAGUE-' + generateMatchId();
      fixtures[0].status = 'playing';

      var tour = {
        tournamentId: tournamentId,
        startedAt: nowRfc3339(),
        endedAt: null,
        status: 'running',
        mode: mode,
        openingNo: tourOpeningNo,
        numGamesPerPair: numGamesPerPair,
        matchType: matchType,
        timeLimitMs: timeLimitMs,
        maxPly: maxPly,
        enableRepetitionDraw: enableRepetitionDraw,
        participants: normalizedList,
        fixtures: fixtures,
        gameResults: [],
        currentFixtureIndex: 0,
        snapshotSheetName: null
      };
      saveTournament(tour);

      var record = startMatchInternal({
        blackParticipant: fixtures[0].p1,
        whiteParticipant: fixtures[0].p2,
        mode: mode,
        openingNo: tourOpeningNo,
        numGames: numGamesPerPair,
        timeLimitMs: timeLimitMs,
        maxPly: maxPly,
        enableRepetitionDraw: enableRepetitionDraw,
        tournamentId: tournamentId,
        eventName: '形四 AI 総当たりリーグ戦 (' + tournamentId + ')'
      });

      return buildUiSnapshot(record, {
        message: '総当たりリーグ戦（全' + fixtures.length + 'カード×' + numGamesPerPair + '局）を開始しました！'
      });
    });
  }

  function stopTournament() {
    return withScriptLock(function () {
      var tour = loadTournament();
      if (tour && tour.status === 'running') {
        tour.status = 'stopped';
        saveTournament(tour);
      }
      var record = loadActiveMatch();
      if (record && record.state && record.state.status === 'playing') {
        record.pendingTask = null;
        record.paused = false;
        record.manualSingleStep = false;
        JudgeEngine.applyInterruption(record.state, 'リーグ戦中止', nowRfc3339());
        finalizeIfEnded(record);
        saveActiveMatch(record);
      }
      return buildUiSnapshot(record, { message: 'リーグ戦を中止しました。' });
    });
  }

  function stepMatch(matchId, onlyPly) {
    var prep = withScriptLock(function () {
      var record = loadActiveMatch();
      if (!record || !record.state) {
        return { action: 'none', snapshot: buildUiSnapshot(null, { message: '進行中の対局がありません。' }) };
      }

      // 手動［1手進行］時：指定された1手（onlyPly）がすでに指されていれば次の手番へ進まず一時停止状態で返す
      var isManualStep = typeof onlyPly === 'number' && onlyPly > 0;
      if (isManualStep && record.state.ply >= onlyPly) {
        if (record.manualSingleStep || !record.paused) {
          record.paused = true;
          record.manualSingleStep = false;
          record.pendingTask = null;
          saveActiveMatch(record);
        }
        return {
          action: 'done',
          snapshot: buildUiSnapshot(record, {
            message: '第' + record.state.ply + '手まで進行しました（1手進行）。'
          })
        };
      }

      if (record.state.status !== 'playing') {
        finalizeIfEnded(record);
        saveActiveMatch(record);

        if (record.seriesContinuePending) {
          var nextRec = startNextGameInSeries(record);
          return {
            action: 'transition',
            snapshot: buildUiSnapshot(nextRec, {
              message: '第' + nextRec.gameNo + '/' + nextRec.totalGames + '局（先後入替）を開始しました！'
            })
          };
        }

        var tour = loadTournament();
        if (tour && tour.status === 'running' && tour.currentFixtureIndex < tour.fixtures.length) {
          var nextFix = tour.fixtures[tour.currentFixtureIndex];
          nextFix.status = 'playing';
          saveTournament(tour);
          var nextFixRec = startMatchInternal({
            blackParticipant: nextFix.p1,
            whiteParticipant: nextFix.p2,
            mode: tour.mode,
            openingNo: tour.openingNo || null,
            numGames: tour.numGamesPerPair,
            timeLimitMs: tour.timeLimitMs,
            maxPly: tour.maxPly,
            enableRepetitionDraw: tour.enableRepetitionDraw,
            tournamentId: tour.tournamentId,
            eventName: '形四 AI 総当たりリーグ戦 (' + tour.tournamentId + ')'
          });
          return {
            action: 'transition',
            snapshot: buildUiSnapshot(nextFixRec, {
              message:
                'リーグ戦 第' +
                (tour.currentFixtureIndex + 1) +
                '/' +
                tour.fixtures.length +
                'カード開始: ' +
                nextFix.p1.name +
                ' vs ' +
                nextFix.p2.name
            })
          };
        }

        return { action: 'done', snapshot: buildUiSnapshot(record, { message: record.seriesSummary || '対局は終了しました。' }) };
      }

      if (matchId && record.matchId !== matchId) {
        return { action: 'none', snapshot: buildUiSnapshot(record, { message: '最新カードへ同期しました。' }) };
      }
      if (isManualStep) {
        // 手動［1手進行］は一時停止中でもその1手分だけ実行を許可し、着手完了後に自動で一時停止へ戻す
        record.paused = false;
        record.manualSingleStep = true;
      } else if (record.paused) {
        return { action: 'paused', snapshot: buildUiSnapshot(record, { message: '対局は一時停止中です。' }) };
      }

      var turn = record.state.turn;
      var actor = record.participants[turn];
      var expectedPly = record.state.ply + 1;

      if (actor.connectionType === 'ANDROID_PULL') {
        var now = Date.now();
        if (!record.pendingTask || record.pendingTask.ply !== expectedPly || record.pendingTask.turn !== turn) {
          record.pendingTask = {
            matchId: record.matchId,
            ply: expectedPly,
            turn: turn,
            clientId: actor.endpoint,
            issuedAtMs: now,
            deadlineMs: now + record.state.timeLimitMs,
            request: JudgeEngine.buildThinkRequest(record.state)
          };
          saveActiveMatch(record);
          return {
            action: 'waiting',
            snapshot: buildUiSnapshot(record, {
              waiting: true,
              waitingFor: actor.name,
              remainingMs: record.state.timeLimitMs,
              message: actor.name + '（Android）の応答待機中...'
            })
          };
        }

        var remaining = record.pendingTask.deadlineMs - now;
        if (remaining <= 0) {
          JudgeEngine.applyTimeout(
            record.state,
            turn,
            actor.name + ' (Android) timed out after ' + record.state.timeLimitMs + 'ms',
            nowRfc3339()
          );
          finalizeIfEnded(record);
          saveActiveMatch(record);
          return {
            action: 'done',
            snapshot: buildUiSnapshot(record, {
              message: actor.name + ' の持ち時間超過により決着しました。'
            })
          };
        }

        return {
          action: 'waiting',
          snapshot: buildUiSnapshot(record, {
            waiting: true,
            waitingFor: actor.name,
            remainingMs: remaining,
            message: actor.name + ' の思考応答待機中（残り ' + Math.ceil(remaining / 1000) + '秒）'
          })
        };
      }

      return {
        action: 'push',
        matchId: record.matchId,
        expectedPly: expectedPly,
        turn: turn,
        actor: actor,
        timeLimitMs: record.state.timeLimitMs,
        request: JudgeEngine.buildThinkRequest(record.state)
      };
    });

    if (prep.action !== 'push') {
      return prep.snapshot;
    }

    var resp = postJsonWithRedirect(prep.actor.endpoint, prep.request);

    return withScriptLock(function () {
      var record = loadActiveMatch();
      if (!record || record.matchId !== prep.matchId || record.state.status !== 'playing') {
        return buildUiSnapshot(record, { message: '対局状態が更新されました。' });
      }
      if (record.state.ply + 1 !== prep.expectedPly) {
        return buildUiSnapshot(record, { message: 'この手番は既に進行済みです。' });
      }

      var ts = nowRfc3339();
      var stepResult = null;

      if (typeof ArenaSheets !== 'undefined' && resp.ok) {
        ArenaSheets.updateParticipantResponseTime(prep.actor.id, resp.elapsedMs);
      }

      if (!resp.ok) {
        stepResult = JudgeEngine.applyError(record.state, prep.turn, resp.error, ts);
      } else if (resp.elapsedMs > prep.timeLimitMs) {
        stepResult = JudgeEngine.applyTimeout(
          record.state,
          prep.turn,
          prep.actor.name + ' exceeded time limit (' + resp.elapsedMs + 'ms > ' + prep.timeLimitMs + 'ms)',
          ts
        );
      } else if (!resp.data || resp.data.ok !== true || !resp.data.move) {
        stepResult = JudgeEngine.applyError(
          record.state,
          prep.turn,
          'AI response missing ok:true or move field: ' + JSON.stringify(resp.data).slice(0, 180),
          ts
        );
      } else {
        var aiThinkMs = typeof resp.data.thinkMs === 'number' ? resp.data.thinkMs : resp.elapsedMs;
        var aiComment = typeof resp.data.comment === 'string' ? resp.data.comment.slice(0, 120) : null;
        stepResult = JudgeEngine.applyMove(record.state, resp.data.move, {
          thinkMs: aiThinkMs,
          comment: aiComment,
          timestamp: ts
        });
      }

      if (record.state.status !== 'playing') {
        record.manualSingleStep = false;
        finalizeIfEnded(record);
      } else {
        if (record.manualSingleStep) {
          record.paused = true;
          record.manualSingleStep = false;
          record.pendingTask = null;
        }
        if (typeof ArenaSheets !== 'undefined') {
          ArenaSheets.renderArenaBoard(record);
        }
      }

      saveActiveMatch(record);
      return buildUiSnapshot(record, {
        stepResult: stepResult,
        message: buildStepMessage(record, prep.actor, resp.elapsedMs)
      });
    });
  }

  function buildStepMessage(record, actor, elapsedMs) {
    var st = record.state;
    if (st.status === 'finished') {
      var prefix = record.totalGames > 1 ? '第' + record.gameNo + '/' + record.totalGames + '局 ' : '';
      var base = st.winner
        ? prefix + '決着: ' + (st.winner === 'black' ? '黒' : '白') + '（' + record.participants[st.winner].name + '）勝利 [' + st.reason + ']'
        : prefix + '決着: 引き分け [' + st.reason + ']';
      return record.seriesSummary ? base + ' / ' + record.seriesSummary : base;
    }
    if (st.status === 'interrupted') {
      return '対局を中断しました。';
    }
    var last = st.moveHistory[st.moveHistory.length - 1];
    if (!last) return '';
    var mvStr =
      last.type === 'place'
        ? '配置 ' + JudgeEngine.toKjfCoord(last.to)
        : JudgeEngine.toKjfCoord(last.from) + '→' + JudgeEngine.toKjfCoord(last.to);
    return (
      st.ply +
      '手目 ' +
      (last.color === 'black' ? '●黒' : '○白') +
      '(' +
      actor.name +
      '): ' +
      mvStr +
      ' (' +
      elapsedMs +
      'ms)'
    );
  }

  // ===========================================================================
  // Pull型（Android アプリ）向け API ハンドラ
  // ===========================================================================

  function handlePullPoll(clientId) {
    return withScriptLock(function () {
      if (!clientId) {
        return { ok: false, error: 'clientId is required' };
      }
      if (typeof ArenaSheets !== 'undefined') {
        ArenaSheets.touchPullClientHeartbeat(clientId);
      }

      var record = loadActiveMatch();
      if (!record || !record.state) {
        return { ok: true, hasMatch: false, isMyTurn: false, pendingTask: null, match: null };
      }

      var st = record.state;
      var myColor = null;
      if (record.participants.black.connectionType === 'ANDROID_PULL' && record.participants.black.endpoint === clientId) {
        myColor = 'black';
      } else if (
        record.participants.white.connectionType === 'ANDROID_PULL' &&
        record.participants.white.endpoint === clientId
      ) {
        myColor = 'white';
      }

      var pendingTask = null;
      var isMyTurn = false;

      if (st.status === 'playing' && !record.paused && myColor && st.turn === myColor) {
        var now = Date.now();
        var expectedPly = st.ply + 1;
        // 1手進行時のタブレット先行ズレを防ぐため、pendingTask は必ずスプレッドシート側 stepMatch() が発行したもののみ配布する
        if (record.pendingTask && record.pendingTask.ply === expectedPly && record.pendingTask.turn === myColor) {
          if (now > record.pendingTask.deadlineMs) {
            JudgeEngine.applyTimeout(
              st,
              myColor,
              record.participants[myColor].name + ' (Android) timed out',
              nowRfc3339()
            );
            finalizeIfEnded(record);
            saveActiveMatch(record);
          } else {
            isMyTurn = true;
            pendingTask = record.pendingTask.request;
          }
        }
      }

      return {
        ok: true,
        hasMatch: true,
        myColor: myColor,
        isMyTurn: isMyTurn,
        pendingTask: pendingTask,
        match: buildUiSnapshot(record)
      };
    });
  }

  function handlePullSubmitMove(payload) {
    return withScriptLock(function () {
      var clientId = payload && payload.clientId;
      var matchId = payload && payload.matchId;
      var ply = payload && payload.ply;
      var move = payload && payload.move;

      if (!clientId || !matchId) {
        return { ok: false, error: 'clientId and matchId are required' };
      }
      var record = loadActiveMatch();
      if (!record || !record.state || record.matchId !== matchId) {
        return { ok: false, error: 'Active match not found for matchId=' + matchId };
      }
      var st = record.state;
      if (st.status !== 'playing') {
        return { ok: false, error: 'Match is already ended (' + st.status + ')' };
      }
      // すでに発行済みの手番（pendingTask）なら一時停止直後の到着でもそのまま受理してスプレッドシートへ反映する
      // （Web AI と同じ挙動：進行中の1手だけ反映し、次の手番へは進まない）
      if (!record.pendingTask || record.pendingTask.ply !== ply) {
        return {
          ok: true,
          accepted: false,
          paused: !!record.paused,
          error: 'この手番は既に完了または未発行です',
          match: buildUiSnapshot(record)
        };
      }

      var turn = st.turn;
      var actor = record.participants[turn];
      if (actor.connectionType !== 'ANDROID_PULL' || actor.endpoint !== clientId) {
        return { ok: false, error: 'It is not your turn' };
      }
      if (ply !== st.ply + 1) {
        return { ok: false, error: 'Ply mismatch: expected ' + (st.ply + 1) + ', got ' + ply };
      }

      var now = Date.now();
      var elapsedMs = record.pendingTask ? now - record.pendingTask.issuedAtMs : 0;
      var ts = nowRfc3339();
      var stepResult;

      if (record.pendingTask && now > record.pendingTask.deadlineMs) {
        stepResult = JudgeEngine.applyTimeout(
          st,
          turn,
          actor.name + ' (Android) submitted after deadline (' + elapsedMs + 'ms)',
          ts
        );
      } else {
        var thinkMs = typeof payload.thinkMs === 'number' ? payload.thinkMs : elapsedMs;
        var comment = typeof payload.comment === 'string' ? payload.comment.slice(0, 120) : null;
        stepResult = JudgeEngine.applyMove(st, move, {
          thinkMs: thinkMs,
          comment: comment,
          timestamp: ts
        });
      }

      record.pendingTask = null;
      if (typeof ArenaSheets !== 'undefined') {
        ArenaSheets.touchPullClientHeartbeat(clientId);
        ArenaSheets.updateParticipantResponseTime(actor.id, elapsedMs);
      }

      if (st.status !== 'playing') {
        record.manualSingleStep = false;
        finalizeIfEnded(record);
      } else {
        if (record.manualSingleStep) {
          record.paused = true;
          record.manualSingleStep = false;
        }
        if (typeof ArenaSheets !== 'undefined') {
          ArenaSheets.renderArenaBoard(record);
        }
      }

      saveActiveMatch(record);
      return {
        ok: true,
        accepted: !stepResult.foul,
        stepResult: stepResult,
        match: buildUiSnapshot(record)
      };
    });
  }

  function togglePause(paused) {
    return withScriptLock(function () {
      var record = loadActiveMatch();
      if (!record || !record.state) {
        return buildUiSnapshot(null, { message: '進行中の対局がありません。' });
      }
      record.paused = paused !== undefined ? !!paused : !record.paused;
      record.manualSingleStep = false;
      saveActiveMatch(record);
      // 一時停止時に既に発行済みの Android 手番 (pendingTask) があれば、
      // Web AI と同様にその1手だけ完了・反映させ、次の手番を発行しない
      var inFlightPull = !!(record.paused && record.pendingTask && record.state.status === 'playing');
      return buildUiSnapshot(record, {
        waiting: inFlightPull,
        message: inFlightPull
          ? '一時停止しました（進行中の1手の到着を反映中...）'
          : record.paused
          ? '対局を一時停止しました。'
          : '対局を再開しました。'
      });
    });
  }

  function interruptActiveMatch(reasonDetail) {
    return withScriptLock(function () {
      var record = loadActiveMatch();
      if (!record || !record.state) {
        return buildUiSnapshot(null, { message: '進行中の対局がありません。' });
      }
      if (record.state.status === 'playing') {
        record.pendingTask = null;
        record.paused = false;
        record.manualSingleStep = false;
        JudgeEngine.applyInterruption(record.state, reasonDetail || '手動中止', nowRfc3339());
        finalizeIfEnded(record);
        saveActiveMatch(record);
      }
      return buildUiSnapshot(record, { message: '対局を中止しました。' });
    });
  }

  function getActiveMatchSnapshot() {
    var record = loadActiveMatch();
    return buildUiSnapshot(record);
  }

  function hasMoreAutoWork(snap) {
    if (!snap || !snap.hasMatch) return false;
    if (snap.status === 'playing' && !snap.paused) return true;
    if (snap.seriesContinuePending) return true;
    if (snap.tournament && snap.tournament.status === 'running') return true;
    return false;
  }

  function runMatchLoopWithTimeGuard(matchId, budgetMs) {
    var limit = typeof budgetMs === 'number' && budgetMs > 0 ? budgetMs : SAFE_LOOP_BUDGET_MS;
    var started = Date.now();
    var lastSnap = getActiveMatchSnapshot();

    while (Date.now() - started < limit) {
      lastSnap = stepMatch(lastSnap && lastSnap.hasMatch ? lastSnap.matchId : matchId);
      if (!hasMoreAutoWork(lastSnap)) {
        break;
      }
      if (lastSnap.waiting && typeof Utilities !== 'undefined' && Utilities.sleep) {
        Utilities.sleep(PULL_WAIT_SLEEP_MS);
      }
    }
    return lastSnap;
  }

  return {
    PROP_ACTIVE_MATCH: PROP_ACTIVE_MATCH,
    PROP_TOURNAMENT: PROP_TOURNAMENT,
    SAFE_LOOP_BUDGET_MS: SAFE_LOOP_BUDGET_MS,
    postJsonWithRedirect: postJsonWithRedirect,
    pingPushAi: pingPushAi,
    loadActiveMatch: loadActiveMatch,
    saveActiveMatch: saveActiveMatch,
    loadTournament: loadTournament,
    saveTournament: saveTournament,
    startMatch: startMatch,
    startRoundRobinTournament: startRoundRobinTournament,
    stopTournament: stopTournament,
    stepMatch: stepMatch,
    handlePullPoll: handlePullPoll,
    handlePullSubmitMove: handlePullSubmitMove,
    togglePause: togglePause,
    interruptActiveMatch: interruptActiveMatch,
    getActiveMatchSnapshot: getActiveMatchSnapshot,
    hasMoreAutoWork: hasMoreAutoWork,
    runMatchLoopWithTimeGuard: runMatchLoopWithTimeGuard
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = MatchRunner;
}
