/**
 * 形四（Keishi）AI対戦アリーナ - KJF v1.0 棋譜エクスポーター (KjfExporter.gs)
 *
 * yasushi00/keishi-kjf (KJF v1.0, JSON Schema Draft 2020-12) および
 * yasushi00/keishi-replay (https://yasushi00.github.io/keishi-replay/) に
 * 完全準拠した KJF JSON を生成します。
 *
 * 仕様上のポイント:
 * - 座標は "xy"（x=col+1, y=row+1, "11".."55"）
 * - initial.board および moves[n].board は B/W 各4駒の配列インデックス（駒同一性）を厳密維持
 * - 準形四（initial_position）は0手目から完全出力
 * - 通常形四（standard）は8手配置完了後の盤面を initial とし、9手目以降を moves に出力
 *   （配置フェーズ履歴は header.comment に記録。配置完了前に決着した場合は KJF v1.0 仕様§10 に従い
 *     compatible: false として明示し、不整合な初期盤面を捏造しない）
 * - 単局（matchType: "single"）および2局セット（matchType: "two-game"）の両方に対応
 */

var KjfExporter = (function () {
  'use strict';

  var RFC3339_RE =
    /^\d{4}-\d{2}-\d{2}[Tt](?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:[Zz]|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;
  var DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  /**
   * Date または ISO 文字列をタイムゾーン付き RFC 3339 文字列（既定 +09:00）に整形する
   */
  function formatRfc3339(input, tzOffsetMinutes) {
    if (!input) return null;
    if (typeof input === 'string' && RFC3339_RE.test(input)) {
      return input;
    }
    var d = input instanceof Date ? input : new Date(input);
    if (isNaN(d.getTime())) return null;

    var offsetMin = typeof tzOffsetMinutes === 'number' ? tzOffsetMinutes : 540; // JST (+09:00)
    var shifted = new Date(d.getTime() + offsetMin * 60000);
    var sign = offsetMin >= 0 ? '+' : '-';
    var absMin = Math.abs(offsetMin);
    var tzH = pad2(Math.floor(absMin / 60));
    var tzM = pad2(absMin % 60);

    return (
      shifted.getUTCFullYear() +
      '-' +
      pad2(shifted.getUTCMonth() + 1) +
      '-' +
      pad2(shifted.getUTCDate()) +
      'T' +
      pad2(shifted.getUTCHours()) +
      ':' +
      pad2(shifted.getUTCMinutes()) +
      ':' +
      pad2(shifted.getUTCSeconds()) +
      sign +
      tzH +
      ':' +
      tzM
    );
  }

  /**
   * KJF v1.0 §4 players.p1 / p2 オブジェクトをスキーマ厳密準拠で構築
   * - type === "human" の場合は engine を付与しない（keishi-replay 準拠）
   * - engine.version は空文字を禁止（minLength: 1）
   * - engine.level / budget は 0 以上の整数のみ
   * - engine.parameters は string / finite number / boolean / null のみ
   */
  function buildPlayer(playerInfo, fallbackName) {
    var src = playerInfo || {};
    var name = typeof src.name === 'string' && src.name.trim().length > 0 ? src.name.trim() : fallbackName;
    var type = src.type === 'human' || src.type === 'engine' || src.type === 'unknown' ? src.type : 'engine';

    var out = {
      name: name,
      type: type
    };

    if (type !== 'human') {
      var engSrc = src.engine && typeof src.engine === 'object' ? src.engine : {};
      var engine = {};
      var hasEngineField = false;

      var ver =
        typeof engSrc.version === 'string' && engSrc.version.trim().length > 0
          ? engSrc.version.trim()
          : typeof src.version === 'string' && src.version.trim().length > 0
          ? src.version.trim()
          : null;
      if (ver) {
        engine.version = ver;
        hasEngineField = true;
      }

      if (typeof engSrc.level === 'number' && isFinite(engSrc.level) && Math.floor(engSrc.level) === engSrc.level && engSrc.level >= 0) {
        engine.level = engSrc.level;
        hasEngineField = true;
      }

      if (typeof engSrc.budget === 'number' && isFinite(engSrc.budget) && Math.floor(engSrc.budget) === engSrc.budget && engSrc.budget >= 0) {
        engine.budget = engSrc.budget;
        hasEngineField = true;
      }

      var params = {};
      var hasParam = false;
      if (engSrc.parameters && typeof engSrc.parameters === 'object' && !Array.isArray(engSrc.parameters)) {
        var keys = Object.keys(engSrc.parameters);
        for (var i = 0; i < keys.length; i++) {
          var k = keys[i];
          var v = engSrc.parameters[k];
          if (
            v === null ||
            typeof v === 'string' ||
            typeof v === 'boolean' ||
            (typeof v === 'number' && isFinite(v))
          ) {
            params[k] = v;
            hasParam = true;
          }
        }
      }
      if (typeof src.author === 'string' && src.author.trim().length > 0 && params.author === undefined) {
        params.author = src.author.trim();
        hasParam = true;
      }
      if (hasParam) {
        engine.parameters = params;
        hasEngineField = true;
      }

      if (hasEngineField) {
        out.engine = engine;
      }
    }

    return out;
  }

  /**
   * 審判エンジンの終局理由 -> KJF v1.0 gameResult への厳密マッピング
   */
  function mapGameResult(gameState, blackId, whiteId) {
    var status = gameState.status;
    if (status === 'playing') {
      return {
        result: { status: 'playing', winner: null, reason: null },
        note: null
      };
    }
    if (status === 'interrupted') {
      return {
        result: { status: 'interrupted', winner: null, reason: 'interrupted' },
        note: gameState.reasonDetail ? 'interrupted: ' + gameState.reasonDetail : null
      };
    }

    // status === 'finished'
    var winnerId = null;
    if (gameState.winner === 'black') winnerId = blackId;
    else if (gameState.winner === 'white') winnerId = whiteId;

    var arenaReason = gameState.reason;
    var kjfReason = null;
    var note = null;

    if (winnerId === null) {
      if (arenaReason === 'maxPly') {
        kjfReason = 'move_limit';
      } else if (arenaReason === 'repetition') {
        kjfReason = 'draw';
        note = 'draw by repetition' + (gameState.reasonDetail ? ' (' + gameState.reasonDetail + ')' : '');
      } else {
        kjfReason = 'draw';
        note = gameState.reasonDetail || null;
      }
    } else {
      if (arenaReason === 'square') {
        kjfReason = 'square';
      } else if (arenaReason === 'foul' && gameState.foulCode === 'prohibited_return') {
        kjfReason = 'prohibited_return';
      } else if (arenaReason === 'timeout') {
        kjfReason = 'timeout';
      } else if (arenaReason === 'resignation') {
        kjfReason = 'resignation';
      } else if (arenaReason === 'foul') {
        // 戻し禁止以外の反則（不正座標・非隣接・空きでない等）は KJF v1.0 列挙に従い unknown + note
        kjfReason = 'unknown';
        note = 'foul(' + (gameState.foulCode || 'illegal_move') + ')' + (gameState.reasonDetail ? ': ' + gameState.reasonDetail : '');
      } else if (arenaReason === 'error') {
        kjfReason = 'unknown';
        note = 'communication_error' + (gameState.reasonDetail ? ': ' + gameState.reasonDetail : '');
      } else {
        kjfReason = 'unknown';
        note = gameState.reasonDetail || null;
      }
    }

    return {
      result: {
        status: 'finished',
        winner: winnerId,
        reason: kjfReason
      },
      note: note
    };
  }

  /**
   * KJF v1.0 §6.2 / §6.3 に準拠したトップレベル matchResult を計算
   */
  function computeMatchResult(matchType, kjfGames) {
    if (matchType === 'single') {
      var r = kjfGames[0].result;
      if (r.status === 'finished') {
        return { status: 'finished', winner: r.winner, reason: 'single_game' };
      }
      if (r.status === 'interrupted') {
        return { status: 'interrupted', winner: null, reason: 'interrupted' };
      }
      return { status: 'playing', winner: null, reason: null };
    }

    // two-game
    if (kjfGames.length === 1) {
      var g1Status = kjfGames[0].result.status;
      if (g1Status === 'interrupted') {
        return { status: 'interrupted', winner: null, reason: 'interrupted' };
      }
      return { status: 'playing', winner: null, reason: null };
    }

    var g2Status = kjfGames[1].result.status;
    if (g2Status === 'interrupted') {
      return { status: 'interrupted', winner: null, reason: 'interrupted' };
    }
    if (g2Status === 'playing') {
      return { status: 'playing', winner: null, reason: null };
    }

    var w1 = kjfGames[0].result.winner;
    var w2 = kjfGames[1].result.winner;
    if (w1 === null || w2 === null) {
      return { status: 'finished', winner: null, reason: 'drawn_game' };
    }
    if (w1 === w2) {
      return { status: 'finished', winner: w1, reason: 'two_wins' };
    }
    return { status: 'finished', winner: null, reason: 'split' };
  }

  function formatPlacementSummary(placementHistory) {
    if (!Array.isArray(placementHistory) || placementHistory.length === 0) return null;
    var parts = [];
    for (var i = 0; i < placementHistory.length; i++) {
      var p = placementHistory[i];
      var c = p.color === 'black' ? 'B' : 'W';
      parts.push(c + ':' + p.kjfCoord);
    }
    return '[standard placement] ' + parts.join(',');
  }

  function buildArenaRecord(games, options) {
    var opts = options || {};
    return {
      format: 'KEISHI_ARENA_RECORD',
      version: '1.0',
      matchId: opts.matchId || (games[0] && games[0].matchId) || 'match-001',
      mode: games[0] ? games[0].mode : 'standard',
      games: games.map(function (g, idx) {
        return {
          gameNo: idx + 1,
          mode: g.mode,
          first: g.first,
          ply: g.ply,
          status: g.status,
          winner: g.winner,
          reason: g.reason,
          foulCode: g.foulCode,
          reasonDetail: g.reasonDetail,
          placementHistory: g.placementHistory,
          moveHistory: g.moveHistory
        };
      })
    };
  }

  /**
   * 1局または2局の審判状態配列から KJF v1.0 JSON オブジェクトを構築する。
   *
   * 戻り値:
   * {
   *   compatible: boolean,             // KJF v1.0 出力可能か
   *   kjf: object | null,              // KJF v1.0 オブジェクト（compatible=true 時）
   *   json: string | null,             // 整形済み JSON 文字列
   *   incompatibilityReason: string | null,
   *   arenaRecord: object              // 配置手や詳細理由を含むアリーナ完全記録
   * }
   */
  function exportMatch(gameStates, options) {
    var opts = options || {};
    var games = Array.isArray(gameStates) ? gameStates : [gameStates];
    if (games.length < 1 || games.length > 2) {
      throw new Error('exportMatch requires 1 or 2 game states');
    }

    var matchType = opts.matchType || (games.length === 2 ? 'two-game' : 'single');
    if (matchType !== 'single' && matchType !== 'two-game') {
      throw new Error('Invalid matchType: ' + matchType);
    }
    if (matchType === 'single' && games.length !== 1) {
      throw new Error('matchType="single" requires exactly 1 game');
    }

    var arenaRecord = buildArenaRecord(games, opts);

    // 各局が KJF v1.0 互換（8駒配置済み初期盤面を持つ）か確認
    for (var ci = 0; ci < games.length; ci++) {
      var gs = games[ci];
      if (!gs || !gs.kjfInitial || !gs.kjfInitial.board) {
        return {
          compatible: false,
          kjf: null,
          json: null,
          incompatibilityReason:
            'Game ' +
            (ci + 1) +
            ' ended before all 8 stones were placed without an initial square (KJF v1.0 §10 covers 8-stone move phase only).',
          arenaRecord: arenaRecord
        };
      }
    }

    // 2局セット時の KJF v1.0 §5.4 整合チェック
    if (matchType === 'two-game') {
      if (games[0].kjfInitial.first !== 'B') {
        return {
          compatible: false,
          kjf: null,
          json: null,
          incompatibilityReason: 'two-game match requires game 1 initial.first to be "B"',
          arenaRecord: arenaRecord
        };
      }
      if (games.length === 2) {
        if (games[0].status !== 'finished') {
          return {
            compatible: false,
            kjf: null,
            json: null,
            incompatibilityReason: 'two-game match requires game 1 to be finished before game 2 exists',
            arenaRecord: arenaRecord
          };
        }
        if (games[1].kjfInitial.first !== 'W') {
          return {
            compatible: false,
            kjf: null,
            json: null,
            incompatibilityReason: 'two-game match requires game 2 initial.first to be "W"',
            arenaRecord: arenaRecord
          };
        }
      }
    }

    // players (p1 = 第1局の黒担当, p2 = 第1局の白担当を既定)
    var p1Info = opts.p1 || (games[0].players && games[0].players.black);
    var p2Info = opts.p2 || (games[0].players && games[0].players.white);
    var players = {
      p1: buildPlayer(p1Info, 'Player 1'),
      p2: buildPlayer(p2Info, 'Player 2')
    };

    var blackId = opts.blackId === 'p2' ? 'p2' : 'p1';
    var whiteId = blackId === 'p1' ? 'p2' : 'p1';

    var commentParts = [];
    if (typeof opts.comment === 'string' && opts.comment.trim().length > 0) {
      commentParts.push(opts.comment.trim());
    }

    var kjfGames = [];
    for (var gi = 0; gi < games.length; gi++) {
      var g = games[gi];
      var kjfMoves = [];
      for (var mi = 0; mi < g.moveHistory.length; mi++) {
        var mv = g.moveHistory[mi];
        if (mv.phase !== 'move' || !mv.boardSnapshot) continue;
        var entry = {
          color: mv.color === 'black' ? 'B' : 'W',
          board: {
            B: mv.boardSnapshot.B.slice(),
            W: mv.boardSnapshot.W.slice()
          }
        };
        if (typeof mv.comment === 'string' && mv.comment.length > 0) {
          entry.comment = mv.comment;
        }
        kjfMoves.push(entry);
      }

      var mapped = mapGameResult(g, blackId, whiteId);
      if (mapped.note) {
        commentParts.push('G' + (gi + 1) + ': ' + mapped.note);
      }
      if (g.mode === 'standard' && g.placementHistory && g.placementHistory.length > 0) {
        var ps = formatPlacementSummary(g.placementHistory);
        if (ps) commentParts.push('G' + (gi + 1) + ' ' + ps);
      }

      kjfGames.push({
        gameNo: gi + 1,
        black: blackId,
        white: whiteId,
        initial: {
          first: g.kjfInitial.first,
          board: {
            B: g.kjfInitial.board.B.slice(),
            W: g.kjfInitial.board.W.slice()
          }
        },
        moves: kjfMoves,
        result: mapped.result
      });
    }

    // header の構築（date と startedAt の整合・endedAt >= startedAt を保証）
    var header = {
      matchType: matchType,
      rules: 'jun-keishi'
    };
    if (typeof opts.event === 'string' && opts.event.length > 0) {
      header.event = opts.event;
    }

    var startedAtStr = formatRfc3339(opts.startedAt || games[0].startedAt, opts.tzOffsetMinutes);
    var lastGame = games[games.length - 1];
    var endedAtStr = formatRfc3339(opts.endedAt || lastGame.endedAt, opts.tzOffsetMinutes);

    if (startedAtStr) {
      header.startedAt = startedAtStr;
      header.date = startedAtStr.slice(0, 10);
    } else if (typeof opts.date === 'string' && DATE_RE.test(opts.date)) {
      header.date = opts.date;
    }

    if (endedAtStr) {
      if (!startedAtStr || Date.parse(endedAtStr) >= Date.parse(startedAtStr)) {
        header.endedAt = endedAtStr;
      } else {
        header.endedAt = startedAtStr;
      }
    }

    if (typeof opts.site === 'string' && opts.site.length > 0) {
      header.site = opts.site;
    } else {
      header.site = 'Keishi AI Arena';
    }

    if (commentParts.length > 0) {
      header.comment = commentParts.join(' | ');
    }

    var matchResult = computeMatchResult(matchType, kjfGames);

    var kjf = {
      format: 'KJF',
      version: '1.0',
      header: header,
      players: players,
      games: kjfGames,
      result: matchResult
    };

    return {
      compatible: true,
      kjf: kjf,
      json: JSON.stringify(kjf, null, 2),
      incompatibilityReason: null,
      arenaRecord: arenaRecord
    };
  }

  /**
   * 単局用のショートカット
   */
  function exportSingleGame(gameState, options) {
    var opts = {};
    if (options) {
      var keys = Object.keys(options);
      for (var i = 0; i < keys.length; i++) {
        opts[keys[i]] = options[keys[i]];
      }
    }
    opts.matchType = 'single';
    return exportMatch([gameState], opts);
  }

  return {
    formatRfc3339: formatRfc3339,
    buildPlayer: buildPlayer,
    mapGameResult: mapGameResult,
    computeMatchResult: computeMatchResult,
    exportMatch: exportMatch,
    exportSingleGame: exportSingleGame
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = KjfExporter;
}
