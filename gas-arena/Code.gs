/**
 * 形四 AI 対局場（Keishi AI Arena） - メイン＆シート制御＆Web API (Code.gs)
 *
 * 機能:
 * 1. カスタムメニュー（「形四」）— 最上位に「形四 AI 対局場を開く」、管理系はサブメニューへ整理
 * 2. 4シート自動生成・既存シートの安全移行（2. 対局アリーナ -> 2. AI 対局場）
 * 3. 参加者AIの登録・接続テスト（Push型 AI 接続URL / Pull型 Androidクライアント）
 * 4. 棋譜ログ (KJF) の 1 行固定保存（改行なし＋切り詰め）＆過去対局の盤面リプレイ読込 API
 * 5. 成績・順位表：通常形四のみの公式集計＋実力レート (Elo) 説明付き＋準形四は参考記録として分離
 * 6. 総当たりリーグ戦 1 回実施ごとの専用記録シート自動生成（YYYY_1, YYYY_2, ... を 4. 成績・順位表 の右側へ作成）
 * 7. Pull型 Android クライアント向け Web API（doGet / doPost）
 */

var SHEET_NAMES = {
  PARTICIPANTS: '1. 参加者一覧',
  ARENA: '2. AI 対局場',
  LEGACY_ARENA: '2. 対局アリーナ',
  KJF_LOG: '3. 棋譜ログ (KJF)',
  STANDINGS: '4. 成績・順位表'
};

var PARTICIPANT_HEADER_ROW = 5;
var PARTICIPANT_DATA_START_ROW = 6;
var PULL_OFFLINE_THRESHOLD_MS = 180000;

// =============================================================================
// メニュー・初回セットアップ
// =============================================================================

function onOpen() {
  var ui = SpreadsheetApp.getUi();
  ui.createMenu('形四')
    .addItem('形四 AI 対局場を開く', 'openViewerDialog')
    .addSeparator()
    .addItem('シート初期作成・更新', 'setupArenaSheets')
    .addToUi();
}

function setupArenaSheets() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  ArenaSheets.ensureParticipantsSheet(ss);
  ArenaSheets.ensureArenaSheet(ss);
  ArenaSheets.ensureKjfLogSheet(ss);
  ArenaSheets.formatKjfLogSheetRows(ss);
  ArenaSheets.ensureStandingsSheet(ss);
  ArenaSheets.refreshParticipantDropdowns(ss);
  ArenaSheets.rebuildStandingsSheet();
  return { ok: true, message: 'シートのセットアップ・最新レイアウト反映を完了しました。' };
}

// =============================================================================
// メニュー・ボタン・ViewerDialog から呼び出す公開GAS関数
// =============================================================================

function openViewerDialog() {
  var html = HtmlService.createHtmlOutputFromFile('ViewerDialog')
    .setWidth(860)
    .setHeight(675)
    .setTitle('形四 AI 対局場（Keishi AI Arena）');
  SpreadsheetApp.getUi().showModalDialog(html, '形四 AI 対局場');
}

function registerParticipantFromSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEET_NAMES.PARTICIPANTS) || ArenaSheets.ensureParticipantsSheet(ss);
  var url = String(sh.getRange('C2').getValue() || '').trim();
  if (!url) {
    sh.getRange('C3').setValue('❌ C2 に AI 接続URL を入力してください');
    return { ok: false, error: 'C2 に AI 接続URL を入力してください' };
  }
  var res = registerParticipantByUrl(url);
  if (res.ok) {
    sh.getRange('C2').clearContent();
    sh.getRange('C3').setValue('✅ 登録完了: ' + res.participant.name + ' (' + res.elapsedMs + 'ms)');
  } else {
    sh.getRange('C3').setValue('❌ 接続エラー: ' + res.error);
  }
  return res;
}

function registerParticipantByUrl(url) {
  var trimmed = String(url || '').trim();
  if (!/^https?:\/\/.+/.test(trimmed)) {
    return { ok: false, error: '有効な http(s) の AI 接続URL を入力してください。' };
  }
  var ping = MatchRunner.pingPushAi(trimmed);
  if (!ping.ok) {
    return { ok: false, error: ping.error, elapsedMs: ping.elapsedMs };
  }
  var participant = ArenaSheets.upsertParticipant({
    name: ping.profile.name,
    author: ping.profile.author,
    version: ping.profile.version,
    connectionType: 'PUSH_URL',
    endpoint: trimmed,
    status: '✅ 接続OK',
    avgResponseMs: ping.elapsedMs
  });
  ArenaSheets.refreshParticipantDropdowns(SpreadsheetApp.getActiveSpreadsheet());
  return {
    ok: true,
    participant: participant,
    profile: ping.profile,
    elapsedMs: ping.elapsedMs
  };
}

function refreshAllParticipantStatuses() {
  var list = ArenaSheets.getParticipants();
  var now = Date.now();
  var updated = 0;

  for (var i = 0; i < list.length; i++) {
    var p = list[i];
    if (p.connectionType === 'PUSH_URL') {
      var ping = MatchRunner.pingPushAi(p.endpoint);
      ArenaSheets.upsertParticipant({
        id: p.id,
        name: ping.ok ? ping.profile.name : p.name,
        author: ping.ok ? ping.profile.author : p.author,
        version: ping.ok ? ping.profile.version : p.version,
        connectionType: 'PUSH_URL',
        endpoint: p.endpoint,
        status: ping.ok ? '✅ 接続OK' : '❌ 接続エラー',
        avgResponseMs: ping.ok ? ping.elapsedMs : p.avgResponseMs
      });
      updated++;
    } else if (p.connectionType === 'ANDROID_PULL') {
      var lastSeen = ArenaSheets.getPullHeartbeatMs(p.endpoint);
      var isOnline = lastSeen > 0 && now - lastSeen <= PULL_OFFLINE_THRESHOLD_MS;
      ArenaSheets.updateParticipantStatusById(p.id, isOnline ? '🟢 待機中' : '⚪ オフライン');
      updated++;
    }
  }
  ArenaSheets.refreshParticipantDropdowns(SpreadsheetApp.getActiveSpreadsheet());
  return { ok: true, updated: updated, participants: ArenaSheets.getParticipants() };
}

function runMatchDirectlyFromSheet() {
  var active = MatchRunner.loadActiveMatch();
  if (!active || !active.state || active.state.status !== 'playing') {
    var cfg = ArenaSheets.readMatchConfigFromSheet();
    MatchRunner.startMatch(cfg);
    active = MatchRunner.loadActiveMatch();
  }
  return MatchRunner.runMatchLoopWithTimeGuard(active.matchId);
}

function interruptMatchFromMenu() {
  return MatchRunner.interruptActiveMatch('メニューから中断');
}

function rebuildStandingsFromMenu() {
  ArenaSheets.rebuildStandingsSheet();
  return { ok: true };
}

// --- ViewerDialog.html（形四 AI 対局場）から呼ばれるサーバーAPI ---

function apiGetArenaState() {
  return {
    ok: true,
    participants: ArenaSheets.getParticipants(),
    sheetConfig: ArenaSheets.readRawSheetConfig(),
    match: MatchRunner.getActiveMatchSnapshot(),
    history: ArenaSheets.getMatchHistoryList(40)
  };
}

function apiStartMatch(formConfig) {
  var list = ArenaSheets.getParticipants();
  var byId = {};
  for (var i = 0; i < list.length; i++) {
    byId[list[i].id] = list[i];
  }
  var black = byId[formConfig.blackId];
  var white = byId[formConfig.whiteId];
  if (!black || !white) {
    throw new Error('選択された参加AIが見つかりません。');
  }
  ArenaSheets.writeMatchConfigToSheet({
    blackName: black.name,
    whiteName: white.name,
    mode: formConfig.mode,
    timeLimitSec: Math.round((formConfig.timeLimitMs || 10000) / 1000),
    maxPly: formConfig.maxPly || 200,
    enableRepetitionDraw: formConfig.enableRepetitionDraw !== false
  });
  var parsedOpeningNo = null;
  if (formConfig.openingNo !== undefined && formConfig.openingNo !== null && String(formConfig.openingNo).trim() !== '') {
    var oNum = parseInt(formConfig.openingNo, 10);
    if (isFinite(oNum) && oNum >= 1 && oNum <= JudgeEngine.OPENINGS_1811_COUNT) {
      parsedOpeningNo = oNum;
    }
  }
  return MatchRunner.startMatch({
    blackParticipant: black,
    whiteParticipant: white,
    mode: formConfig.mode,
    openingNo: parsedOpeningNo,
    numGames: formConfig.numGames,
    matchType: formConfig.matchType,
    timeLimitMs: formConfig.timeLimitMs,
    maxPly: formConfig.maxPly,
    enableRepetitionDraw: formConfig.enableRepetitionDraw !== false
  });
}

function apiStartTournament(formConfig) {
  var cfg = formConfig || {};
  var list = ArenaSheets.getParticipants();
  var selected = [];
  if (Array.isArray(cfg.participantIds)) {
    var byId = {};
    var seen = {};
    for (var i = 0; i < list.length; i++) byId[list[i].id] = list[i];
    for (var j = 0; j < cfg.participantIds.length; j++) {
      var pid = String(cfg.participantIds[j] || '');
      if (pid && !seen[pid] && byId[pid]) {
        seen[pid] = true;
        selected.push(byId[pid]);
      }
    }
    if (selected.length < 2) {
      throw new Error('総当たりリーグ戦には 2 体以上の参加AIを選択してください。');
    }
  } else {
    for (var k = 0; k < list.length; k++) {
      if (list[k].status.indexOf('OK') >= 0 || list[k].status.indexOf('待機中') >= 0) {
        selected.push(list[k]);
      }
    }
    if (selected.length < 2) selected = list;
  }
  var parsedTourOpeningNo = null;
  if (cfg.openingNo !== undefined && cfg.openingNo !== null && String(cfg.openingNo).trim() !== '') {
    var toNum = parseInt(cfg.openingNo, 10);
    if (isFinite(toNum) && toNum >= 1 && toNum <= JudgeEngine.OPENINGS_1811_COUNT) {
      parsedTourOpeningNo = toNum;
    }
  }
  return MatchRunner.startRoundRobinTournament({
    participants: selected,
    mode: cfg.mode,
    openingNo: parsedTourOpeningNo,
    numGames: cfg.numGames,
    matchType: cfg.matchType,
    timeLimitMs: cfg.timeLimitMs,
    maxPly: cfg.maxPly,
    enableRepetitionDraw: cfg.enableRepetitionDraw !== false
  });
}

function apiStopTournament() {
  return MatchRunner.stopTournament();
}

function apiStepMatch(matchId, onlyPly) {
  return MatchRunner.stepMatch(matchId, onlyPly);
}

function apiTogglePause(paused) {
  return MatchRunner.togglePause(paused);
}

function apiInterruptMatch() {
  return MatchRunner.interruptActiveMatch('形四 AI 対局場から中断');
}

function apiRegisterUrl(url) {
  return registerParticipantByUrl(url);
}

function apiRefreshParticipants() {
  return refreshAllParticipantStatuses();
}

function apiGetMatchHistory(limit) {
  return {
    ok: true,
    history: ArenaSheets.getMatchHistoryList(limit || 40)
  };
}

function apiLoadHistoryMatch(rowIndex) {
  return ArenaSheets.loadHistoryMatchSnapshot(rowIndex);
}

// =============================================================================
// Web アプリエンドポイント（Pull型 Android クライアント向け JSON API）
// =============================================================================

function jsonOutput(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  var active = MatchRunner.loadActiveMatch();
  return jsonOutput({
    ok: true,
    service: 'keishi-ai-arena',
    title: '形四 AI 対局場（Keishi AI Arena）',
    protocol: 'keishi-ai-http',
    protocolVersion: '1.0',
    activeMatchId: active ? active.matchId : null,
    activeStatus: active && active.state ? active.state.status : null
  });
}

function doPost(e) {
  try {
    var raw = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    var req = JSON.parse(raw);
    var action = req.action;

    if (action === 'ping') {
      return jsonOutput({
        ok: true,
        service: 'keishi-ai-arena',
        title: '形四 AI 対局場（Keishi AI Arena）',
        protocol: 'keishi-ai-http',
        protocolVersion: '1.0'
      });
    }

    if (action === 'client_register') {
      var clientId = String(req.clientId || '').trim();
      var name = String(req.name || '').trim();
      if (!clientId || !name) {
        return jsonOutput({ ok: false, error: 'clientId and name are required' });
      }
      var participant = ArenaSheets.upsertParticipant({
        id: 'AND-' + clientId.slice(0, 12),
        name: name,
        author: String(req.author || '').trim(),
        version: String(req.version || '1.0.0').trim(),
        type: req.aiProfile === 'human' ? 'human' : 'engine',
        connectionType: 'ANDROID_PULL',
        endpoint: clientId,
        status: '🟢 待機中'
      });
      ArenaSheets.touchPullClientHeartbeat(clientId);
      ArenaSheets.refreshParticipantDropdowns(SpreadsheetApp.getActiveSpreadsheet());
      return jsonOutput({ ok: true, participant: participant });
    }

    if (action === 'client_poll') {
      return jsonOutput(MatchRunner.handlePullPoll(String(req.clientId || '').trim()));
    }

    if (action === 'client_submit_move') {
      return jsonOutput(MatchRunner.handlePullSubmitMove(req));
    }

    if (action === 'client_heartbeat') {
      var hbId = String(req.clientId || '').trim();
      if (!hbId) return jsonOutput({ ok: false, error: 'clientId is required' });
      ArenaSheets.touchPullClientHeartbeat(hbId);
      return jsonOutput({ ok: true, status: '🟢 待機中' });
    }

    if (action === 'client_unregister') {
      var unregId = String(req.clientId || '').trim();
      if (!unregId) return jsonOutput({ ok: false, error: 'clientId is required' });
      ArenaSheets.markPullClientOffline(unregId);
      return jsonOutput({ ok: true, status: '⚪ オフライン' });
    }

    return jsonOutput({ ok: false, error: 'Unknown action: ' + action });
  } catch (err) {
    return jsonOutput({
      ok: false,
      error: err && err.message ? err.message : String(err)
    });
  }
}

// =============================================================================
// シート操作モジュール (ArenaSheets)
// =============================================================================

var ArenaSheets = (function () {
  'use strict';

  var HEARTBEAT_PROP_PREFIX = 'KEISHI_HB_';

  function formatDisplayTime(dateObj) {
    var d = dateObj || new Date();
    var jst = new Date(d.getTime() + 540 * 60000);
    return (
      jst.getUTCFullYear() +
      '-' +
      ('0' + (jst.getUTCMonth() + 1)).slice(-2) +
      '-' +
      ('0' + jst.getUTCDate()).slice(-2) +
      ' ' +
      ('0' + jst.getUTCHours()).slice(-2) +
      ':' +
      ('0' + jst.getUTCMinutes()).slice(-2) +
      ':' +
      ('0' + jst.getUTCSeconds()).slice(-2)
    );
  }

  function safeSetClip(range) {
    if (range && typeof range.setWrapStrategy === 'function' && typeof SpreadsheetApp !== 'undefined' && SpreadsheetApp.WrapStrategy) {
      range.setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);
    }
  }

  function safeSetRowHeights(sh, startRow, numRows, heightPx) {
    if (!sh || numRows <= 0) return;
    if (typeof sh.setRowHeights === 'function') {
      sh.setRowHeights(startRow, numRows, heightPx);
    } else if (typeof sh.setRowHeight === 'function') {
      for (var r = 0; r < numRows; r++) sh.setRowHeight(startRow + r, heightPx);
    }
  }

  function getOrCreateSheet(ss, name) {
    var sh = ss.getSheetByName(name);
    if (!sh) sh = ss.insertSheet(name);
    return sh;
  }

  function getArenaSheet(ss) {
    var sh = ss.getSheetByName(SHEET_NAMES.ARENA);
    if (!sh) {
      var legacy = ss.getSheetByName(SHEET_NAMES.LEGACY_ARENA);
      if (legacy) {
        if (typeof legacy.setName === 'function') {
          legacy.setName(SHEET_NAMES.ARENA);
        }
        sh = legacy;
      }
    }
    return sh;
  }

  function ensureParticipantsSheet(ss) {
    var sh = getOrCreateSheet(ss, SHEET_NAMES.PARTICIPANTS);
    var curTitle = String(sh.getRange('A1').getValue() || '');
    var isInitialized = curTitle.indexOf('参加者') >= 0;

    if (!isInitialized) {
      sh.clear();
    }
    sh.getRange('A1:I1').merge().setValue('形四 AI 対局場（Keishi AI Arena）— 参加者一覧')
      .setBackground('#1E293B').setFontColor('#FFFFFF').setFontWeight('bold').setFontSize(13);

    // 2〜4行目：左側 A2:A4 に［参加登録］ボタン（左上をA2に揃える）、右側 B〜I列に URL入力・接続結果・説明
    try {
      sh.getRange('A2:I4').breakApart();
    } catch (e) {
      // ignore in mock
    }
    sh.getRange('A2:A4').clearContent().setBackground('#F8FAFC');

    sh.getRange('B2').setValue('AI 接続URL').setBackground('#E2E8F0').setFontWeight('bold');
    sh.getRange('C2:I2').merge().setBackground('#FFFBEB');

    sh.getRange('B3').setValue('接続結果').setBackground('#E2E8F0').setFontWeight('bold');
    sh.getRange('C3:I3').merge().setBackground('#F8FAFC');
    if (!isInitialized || !String(sh.getRange('C3').getValue() || '').trim()) {
      sh.getRange('C3').setValue('待機中');
    }

    sh.getRange('B4:I4').merge()
      .setValue('C2 に外部AIの「AI 接続URL」を貼り付け、左側の［参加登録］ボタンを押してください（参加登録時に接続テストも自動で行います）。')
      .setBackground('#FFFFFF').setFontColor('#475569').setFontSize(9);

    var headers = ['参加者ID', 'AI名', '作者名', 'バージョン', '接続方式', 'AI 接続URL / 端末ID', '接続状態', '平均応答ms', '登録・更新日時'];
    sh.getRange(PARTICIPANT_HEADER_ROW, 1, 1, headers.length)
      .setValues([headers])
      .setBackground('#334155')
      .setFontColor('#FFFFFF')
      .setFontWeight('bold');

    var widths = [116, 150, 110, 85, 115, 290, 105, 95, 150];
    for (var i = 0; i < widths.length; i++) {
      sh.setColumnWidth(i + 1, widths[i]);
    }
    sh.setRowHeight(2, 26);
    sh.setRowHeight(3, 24);
    sh.setRowHeight(4, 24);
    sh.setFrozenRows(PARTICIPANT_HEADER_ROW);
    return sh;
  }

  function ensureArenaSheet(ss) {
    var sh = getArenaSheet(ss);
    if (!sh) sh = ss.insertSheet(SHEET_NAMES.ARENA);
    var curTitle = String(sh.getRange('A1').getValue() || '');
    var alreadySetup = curTitle.indexOf('形四 AI') >= 0;

    if (!alreadySetup) {
      sh.clear();
      var labels = [
        ['先攻 (黒)', ''],
        ['後攻 (白)', ''],
        ['ルールモード', 'standard'],
        ['持ち時間(秒)', 10],
        ['最大手数', 200],
        ['千日手引分(3回)', 'ON'],
        ['対局ID', '-'],
        ['ステータス', '待機中']
      ];
      sh.getRange('A3:B10').setValues(labels);
      sh.getRange('A3:A10').setBackground('#E2E8F0').setFontWeight('bold');
      sh.getRange('B3:B8').setBackground('#FFFBEB');

      var modeRule = SpreadsheetApp.newDataValidation().requireValueInList(['standard', 'initial_position'], true).build();
      sh.getRange('B5').setDataValidation(modeRule);
      var repRule = SpreadsheetApp.newDataValidation().requireValueInList(['ON', 'OFF'], true).build();
      sh.getRange('B8').setDataValidation(repRule);

      sh.getRange('E2:I2').setValues([['1', '2', '3', '4', '5']])
        .setHorizontalAlignment('center').setFontWeight('bold').setFontColor('#475569');
      sh.getRange('D3:D7').setValues([['1'], ['2'], ['3'], ['4'], ['5']])
        .setHorizontalAlignment('center').setVerticalAlignment('middle').setFontWeight('bold').setFontColor('#475569');

      var boardRange = sh.getRange('E3:I7');
      boardRange.setBackground('#F6F1E7')
        .setHorizontalAlignment('center')
        .setVerticalAlignment('middle')
        .setFontSize(22)
        .setFontWeight('bold')
        .setBorder(true, true, true, true, true, true, '#94A3B8', SpreadsheetApp.BorderStyle.SOLID);

      sh.setColumnWidth(1, 130);
      sh.setColumnWidth(2, 175);
      sh.setColumnWidth(3, 24);
      sh.setColumnWidth(4, 28);
      for (var col = 5; col <= 9; col++) sh.setColumnWidth(col, 58);
      for (var row = 3; row <= 7; row++) sh.setRowHeight(row, 54);

      sh.getRange('E9').setValue('現在手数').setBackground('#E2E8F0').setFontWeight('bold');
      sh.getRange('F9').setValue(0);
      sh.getRange('G9').setValue('手番').setBackground('#E2E8F0').setFontWeight('bold');
      sh.getRange('H9:I9').merge().setValue('-');

      sh.getRange('E10').setValue('直近着手').setBackground('#E2E8F0').setFontWeight('bold');
      sh.getRange('F10:I10').merge().setValue('-');

      sh.getRange('E11').setValue('勝敗結果').setBackground('#E2E8F0').setFontWeight('bold');
      sh.getRange('F11:I11').merge().setValue('-');

      sh.getRange('A13:I13').merge().setValue('直近の着手ログ（最新12手）')
        .setBackground('#334155').setFontColor('#FFFFFF').setFontWeight('bold');
      sh.getRange('A14:I14').setValues([['手数', '手番', 'フェーズ', '着手', '思考ms', 'コメント', '', '', '']])
        .setBackground('#E2E8F0').setFontWeight('bold');
      sh.getRange('F14:I14').merge();
    }

    sh.getRange('A1:I1').merge().setValue('形四 AI 対局場（Keishi AI Arena）— ライブ盤面')
      .setBackground('#1E293B').setFontColor('#FFFFFF').setFontWeight('bold').setFontSize(13);
    // 2行目左側（A2:B2）に［形四 AI 対局場を開く］ボタンを余裕を持って収めるため高さを確保
    sh.setRowHeight(2, 46);
    sh.getRange('E2:I2').setVerticalAlignment('bottom');
    try {
      sh.getRange('E12:I12').breakApart();
    } catch (e) {
      // ignore in mock
    }
    sh.getRange('E12:I12').clearContent();
    return sh;
  }

  function ensureKjfLogSheet(ss) {
    var sh = getOrCreateSheet(ss, SHEET_NAMES.KJF_LOG);
    var headers = [
      '対局ID',
      '対局日時',
      'ルールモード',
      '先攻AI (黒)',
      '後攻AI (白)',
      '勝者',
      '決着理由',
      '総手数',
      '棋譜形式',
      'KJF v1.0 JSON（1行保存・クリックで数式バー確認）',
      '再生データ(内部用)'
    ];
    if (sh.getRange('A1').getValue() !== '対局ID') {
      sh.clear();
    }
    sh.getRange(1, 1, 1, headers.length)
      .setValues([headers])
      .setBackground('#1E293B')
      .setFontColor('#FFFFFF')
      .setFontWeight('bold');
    var widths = [115, 145, 110, 130, 130, 145, 95, 65, 120, 220, 90];
    for (var i = 0; i < widths.length; i++) {
      sh.setColumnWidth(i + 1, widths[i]);
    }
    sh.setFrozenRows(1);
    safeSetClip(sh.getRange(1, 1, 1, headers.length));
    return sh;
  }

  /**
   * 既存の棋譜ログ行も含め、JSONの改行を除去して1行・高さ26px・切り詰め表示へ整える
   */
  function formatKjfLogSheetRows(ss) {
    var sh = ss.getSheetByName(SHEET_NAMES.KJF_LOG);
    if (!sh) return;
    var lastRow = sh.getLastRow();
    if (lastRow < 2) return;
    var numRows = lastRow - 1;
    var jsonRange = sh.getRange(2, 10, numRows, 1);
    var vals = jsonRange.getValues();
    var changed = false;
    for (var i = 0; i < vals.length; i++) {
      var s = String(vals[i][0] || '');
      if (s.indexOf('\n') >= 0 || s.indexOf('\r') >= 0) {
        try {
          vals[i][0] = JSON.stringify(JSON.parse(s));
        } catch (e) {
          vals[i][0] = s.replace(/[\r\n]+/g, ' ');
        }
        changed = true;
      }
    }
    if (changed) jsonRange.setValues(vals);
    safeSetClip(sh.getRange(2, 1, numRows, 11));
    safeSetRowHeights(sh, 2, numRows, 26);
  }

  function ensureStandingsSheet(ss) {
    var sh = getOrCreateSheet(ss, SHEET_NAMES.STANDINGS);
    if (String(sh.getRange('A1').getValue() || '').indexOf('成績・順位表') >= 0) {
      return sh;
    }
    sh.clear();
    sh.getRange('A1:M1').merge().setValue('形四 AI 対局場（Keishi AI Arena）— 成績・順位表')
      .setBackground('#1E293B').setFontColor('#FFFFFF').setFontWeight('bold').setFontSize(13);
    sh.getRange('A3:M3').setValues([['順位', 'AI名', '実力レート (Elo)', '対局数', '勝', '敗', '引分', 'ルール違反', '時間切れ', '通信エラー', '勝率', '先手勝率', '後手勝率']])
      .setBackground('#334155').setFontColor('#FFFFFF').setFontWeight('bold');
    return sh;
  }

  function refreshParticipantDropdowns(ss) {
    var arena = getArenaSheet(ss);
    var part = ss.getSheetByName(SHEET_NAMES.PARTICIPANTS);
    if (!arena || !part) return;
    var lastRow = Math.max(part.getLastRow(), PARTICIPANT_DATA_START_ROW);
    var range = part.getRange(PARTICIPANT_DATA_START_ROW, 2, lastRow - PARTICIPANT_DATA_START_ROW + 1, 1);
    var rule = SpreadsheetApp.newDataValidation().requireValueInRange(range, true).build();
    arena.getRange('B3:B4').setDataValidation(rule);
  }

  // ===========================================================================
  // 参加者 CRUD
  // ===========================================================================

  function getParticipants() {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sh = ss.getSheetByName(SHEET_NAMES.PARTICIPANTS);
    if (!sh) return [];
    var lastRow = sh.getLastRow();
    if (lastRow < PARTICIPANT_DATA_START_ROW) return [];

    var rows = sh.getRange(PARTICIPANT_DATA_START_ROW, 1, lastRow - PARTICIPANT_DATA_START_ROW + 1, 9).getValues();
    var list = [];
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (!r[0] && !r[1]) continue;
      list.push({
        rowIndex: PARTICIPANT_DATA_START_ROW + i,
        id: String(r[0] || ''),
        name: String(r[1] || ''),
        author: String(r[2] || ''),
        version: String(r[3] || '1.0.0'),
        connectionType: String(r[4] || 'PUSH_URL'),
        endpoint: String(r[5] || ''),
        status: String(r[6] || ''),
        avgResponseMs: Number(r[7]) || 0,
        updatedAt: String(r[8] || ''),
        type: 'engine'
      });
    }
    return list;
  }

  function upsertParticipant(info) {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sh = ss.getSheetByName(SHEET_NAMES.PARTICIPANTS) || ensureParticipantsSheet(ss);
    var list = getParticipants();
    var existing = null;
    for (var i = 0; i < list.length; i++) {
      if (
        (info.id && list[i].id === info.id) ||
        (info.endpoint && list[i].endpoint === info.endpoint && list[i].connectionType === info.connectionType)
      ) {
        existing = list[i];
        break;
      }
    }

    var id = (existing && existing.id) || info.id || 'P-' + ('000' + (list.length + 1)).slice(-3);
    var avgMs = typeof info.avgResponseMs === 'number' ? Math.round(info.avgResponseMs) : existing ? existing.avgResponseMs : 0;
    var rowValues = [
      id,
      info.name || (existing ? existing.name : 'Unknown AI'),
      info.author !== undefined ? info.author : existing ? existing.author : '',
      info.version || (existing ? existing.version : '1.0.0'),
      info.connectionType || (existing ? existing.connectionType : 'PUSH_URL'),
      info.endpoint || (existing ? existing.endpoint : ''),
      info.status || (existing ? existing.status : '✅ 接続OK'),
      avgMs,
      formatDisplayTime()
    ];

    var targetRow = existing ? existing.rowIndex : Math.max(sh.getLastRow() + 1, PARTICIPANT_DATA_START_ROW);
    sh.getRange(targetRow, 1, 1, 9).setValues([rowValues]);

    return {
      rowIndex: targetRow,
      id: rowValues[0],
      name: rowValues[1],
      author: rowValues[2],
      version: rowValues[3],
      connectionType: rowValues[4],
      endpoint: rowValues[5],
      status: rowValues[6],
      avgResponseMs: rowValues[7],
      updatedAt: rowValues[8],
      type: info.type || 'engine'
    };
  }

  function updateParticipantStatusById(id, status) {
    var list = getParticipants();
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sh = ss.getSheetByName(SHEET_NAMES.PARTICIPANTS);
    if (!sh) return;
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) {
        sh.getRange(list[i].rowIndex, 7).setValue(status);
        sh.getRange(list[i].rowIndex, 9).setValue(formatDisplayTime());
        return;
      }
    }
  }

  function updateParticipantResponseTime(id, elapsedMs) {
    var list = getParticipants();
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sh = ss.getSheetByName(SHEET_NAMES.PARTICIPANTS);
    if (!sh) return;
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) {
        var prev = list[i].avgResponseMs;
        var next = prev > 0 ? Math.round(prev * 0.7 + elapsedMs * 0.3) : Math.round(elapsedMs);
        sh.getRange(list[i].rowIndex, 8).setValue(next);
        return;
      }
    }
  }

  function touchPullClientHeartbeat(clientId) {
    var props = PropertiesService.getScriptProperties();
    props.setProperty(HEARTBEAT_PROP_PREFIX + clientId, String(Date.now()));
    var stateKey = HEARTBEAT_PROP_PREFIX + 'ST_' + clientId;
    if (props.getProperty(stateKey) === 'ONLINE') {
      return;
    }
    var list = getParticipants();
    for (var i = 0; i < list.length; i++) {
      if (list[i].connectionType === 'ANDROID_PULL' && list[i].endpoint === clientId) {
        if (list[i].status !== '🟢 待機中') {
          updateParticipantStatusById(list[i].id, '🟢 待機中');
        }
        props.setProperty(stateKey, 'ONLINE');
        return;
      }
    }
  }

  function getPullHeartbeatMs(clientId) {
    var raw = PropertiesService.getScriptProperties().getProperty(HEARTBEAT_PROP_PREFIX + clientId);
    return raw ? parseInt(raw, 10) : 0;
  }

  function markPullClientOffline(clientId) {
    var props = PropertiesService.getScriptProperties();
    props.deleteProperty(HEARTBEAT_PROP_PREFIX + clientId);
    props.deleteProperty(HEARTBEAT_PROP_PREFIX + 'ST_' + clientId);
    var list = getParticipants();
    for (var i = 0; i < list.length; i++) {
      if (list[i].connectionType === 'ANDROID_PULL' && list[i].endpoint === clientId) {
        updateParticipantStatusById(list[i].id, '⚪ オフライン');
        return;
      }
    }
  }

  // ===========================================================================
  // シート2（AI 対局場）設定読書き＆5×5盤面描画
  // ===========================================================================

  function readRawSheetConfig() {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sh = getArenaSheet(ss);
    if (!sh) {
      return { blackName: '', whiteName: '', mode: 'standard', timeLimitSec: 10, maxPly: 200, enableRepetitionDraw: true };
    }
    var vals = sh.getRange('B3:B8').getValues();
    return {
      blackName: String(vals[0][0] || '').trim(),
      whiteName: String(vals[1][0] || '').trim(),
      mode: String(vals[2][0] || 'standard').trim() === 'initial_position' ? 'initial_position' : 'standard',
      timeLimitSec: Number(vals[3][0]) || 10,
      maxPly: Number(vals[4][0]) || 200,
      enableRepetitionDraw: String(vals[5][0] || 'ON').trim().toUpperCase() !== 'OFF'
    };
  }

  function writeMatchConfigToSheet(cfg) {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sh = getArenaSheet(ss) || ensureArenaSheet(ss);
    sh.getRange('B3:B8').setValues([
      [cfg.blackName || ''],
      [cfg.whiteName || ''],
      [cfg.mode || 'standard'],
      [cfg.timeLimitSec || 10],
      [cfg.maxPly || 200],
      [cfg.enableRepetitionDraw === false ? 'OFF' : 'ON']
    ]);
  }

  function readMatchConfigFromSheet() {
    var raw = readRawSheetConfig();
    var list = getParticipants();
    var black = null;
    var white = null;
    for (var i = 0; i < list.length; i++) {
      if (!black && list[i].name === raw.blackName) black = list[i];
      if (!white && list[i].name === raw.whiteName) white = list[i];
    }
    if (!black || !white) {
      throw new Error('「2. AI 対局場」の B3（先攻黒）・B4（後攻白）に有効な参加AIを選択してください。');
    }
    return {
      blackParticipant: black,
      whiteParticipant: white,
      mode: raw.mode,
      timeLimitMs: Math.max(1000, Math.round(raw.timeLimitSec * 1000)),
      maxPly: Math.max(1, Math.round(raw.maxPly)),
      enableRepetitionDraw: raw.enableRepetitionDraw
    };
  }

  function syncArenaPlayerLabels(blackName, whiteName) {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sh = getArenaSheet(ss) || ensureArenaSheet(ss);
    sh.getRange('B3:B4').setValues([[blackName || ''], [whiteName || '']]);
  }

  function renderArenaBoard(record) {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sh = getArenaSheet(ss) || ensureArenaSheet(ss);
    var st = record.state;

    sh.getRange('B9').setValue(record.matchId);
    var statusLabel = st.status === 'playing' ? '対局中' : st.status === 'interrupted' ? '中止' : '決着';
    sh.getRange('B10').setValue(statusLabel);

    var values = [];
    var bgs = [];
    var fcs = [];

    var last = st.moveHistory.length > 0 ? st.moveHistory[st.moveHistory.length - 1] : null;
    var winSet = {};
    if (st.winningSquare && st.winningSquare.vertices) {
      for (var w = 0; w < st.winningSquare.vertices.length; w++) {
        winSet[st.winningSquare.vertices[w][0] + ',' + st.winningSquare.vertices[w][1]] = true;
      }
    }

    for (var r = 0; r < 5; r++) {
      var vRow = [];
      var bgRow = [];
      var fcRow = [];
      for (var c = 0; c < 5; c++) {
        var cell = st.board[r][c];
        var key = r + ',' + c;
        if (cell === 'black') {
          vRow.push('●');
          fcRow.push('#0F172A');
        } else if (cell === 'white') {
          vRow.push('○');
          fcRow.push('#1D4ED8');
        } else {
          vRow.push('');
          fcRow.push('#94A3B8');
        }

        var bg = '#F6F1E7';
        if (last && last.from && last.from[0] === r && last.from[1] === c) bg = '#FEF3C7';
        if (last && last.to && last.to[0] === r && last.to[1] === c) bg = '#FDE68A';
        if (winSet[key]) bg = '#86EFAC';
        bgRow.push(bg);
      }
      values.push(vRow);
      bgs.push(bgRow);
      fcs.push(fcRow);
    }

    var boardRange = sh.getRange('E3:I7');
    boardRange.setValues(values);
    boardRange.setBackgrounds(bgs);
    boardRange.setFontColors(fcs);

    sh.getRange('F9').setValue(st.ply);
    sh.getRange('H9').setValue((st.turn === 'black' ? '●黒' : '○白') + ' / ' + (st.phase === 'place' ? '配置' : '移動'));

    if (last) {
      var mvDesc =
        last.type === 'place'
          ? '配置 ' + JudgeEngine.toKjfCoord(last.to)
          : JudgeEngine.toKjfCoord(last.from) + '→' + JudgeEngine.toKjfCoord(last.to);
      var lastText =
        (last.color === 'black' ? '●黒 ' : '○白 ') +
        mvDesc +
        (last.thinkMs !== null ? ' (' + last.thinkMs + 'ms)' : '') +
        (last.comment ? ' 「' + last.comment + '」' : '');
      sh.getRange('F10').setValue(lastText);
    } else {
      sh.getRange('F10').setValue('対局開始');
    }

    if (st.status === 'finished') {
      var resText = st.winner
        ? (st.winner === 'black' ? '●黒 ' : '○白 ') + record.participants[st.winner].name + ' 勝利 [' + st.reason + ']'
        : '引き分け [' + st.reason + ']';
      sh.getRange('F11').setValue(resText);
    } else if (st.status === 'interrupted') {
      sh.getRange('F11').setValue('中止');
    } else {
      sh.getRange('F11').setValue('対局中...');
    }

    var logRows = [];
    var recent = st.moveHistory.slice(-12);
    for (var i = 0; i < 12; i++) {
      var m = recent[i];
      if (!m) {
        logRows.push(['', '', '', '', '', '', '', '', '']);
      } else {
        var mvCell =
          m.type === 'place'
            ? '配置 ' + JudgeEngine.toKjfCoord(m.to)
            : JudgeEngine.toKjfCoord(m.from) + '→' + JudgeEngine.toKjfCoord(m.to);
        logRows.push([
          m.ply,
          m.color === 'black' ? '●黒' : '○白',
          m.phase === 'place' ? '配置' : '移動',
          mvCell,
          m.thinkMs !== null ? m.thinkMs : '',
          m.comment || '',
          '',
          '',
          ''
        ]);
      }
    }
    sh.getRange(15, 1, 12, 9).setValues(logRows);
  }

  // ===========================================================================
  // シート3（棋譜ログ KJF）追記・1行固定・過去対局リプレイ読込
  // ===========================================================================

  function buildCompactReplayPayload(record) {
    var st = record.state;
    return JSON.stringify({
      matchId: record.matchId,
      mode: st.mode,
      status: st.status,
      ply: st.ply,
      maxPly: st.maxPly,
      winner: st.winner,
      reason: st.reason,
      winningSquare: st.winningSquare,
      players: {
        black: { name: record.participants.black.name },
        white: { name: record.participants.white.name }
      },
      kjfInitial: st.kjfInitial,
      moveHistory: st.moveHistory.map(function (m) {
        return {
          ply: m.ply,
          phase: m.phase,
          color: m.color,
          type: m.type,
          from: m.from,
          to: m.to,
          pieceIndex: m.pieceIndex,
          thinkMs: m.thinkMs,
          comment: m.comment
        };
      })
    });
  }

  function appendKjfLog(record) {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sh = ss.getSheetByName(SHEET_NAMES.KJF_LOG) || ensureKjfLogSheet(ss);
    var st = record.state;
    var winnerCell = '引き分け';
    if (st.status === 'interrupted') {
      winnerCell = '中断';
    } else if (st.winner === 'black') {
      winnerCell = '黒: ' + record.participants.black.name;
    } else if (st.winner === 'white') {
      winnerCell = '白: ' + record.participants.white.name;
    }

    var kjfExp = record.kjfExport;
    var isTwoGameSet =
      kjfExp &&
      kjfExp.compatible &&
      kjfExp.kjf &&
      kjfExp.kjf.header &&
      kjfExp.kjf.header.matchType === 'two-game';
    var formatLabel = isTwoGameSet
      ? 'KJF v1.0 (2局セット)'
      : kjfExp && kjfExp.compatible
      ? 'KJF v1.0'
      : '対局場記録(配置決着)';

    // 改行なし 1 行 JSON にしてセル縦伸びを完全に防止（内容は完全に有効な KJF v1.0 JSON）
    var jsonPayload = '';
    if (kjfExp && kjfExp.compatible && kjfExp.kjf) {
      jsonPayload = JSON.stringify(kjfExp.kjf);
    } else if (kjfExp && kjfExp.arenaRecord) {
      jsonPayload = JSON.stringify(kjfExp.arenaRecord);
    }

    var replayPayload = buildCompactReplayPayload(record);

    sh.appendRow([
      record.matchId,
      formatDisplayTime(),
      st.mode,
      record.participants.black.name,
      record.participants.white.name,
      winnerCell,
      st.reason || '',
      st.ply,
      formatLabel,
      jsonPayload,
      replayPayload
    ]);

    var appendedRow = sh.getLastRow();
    safeSetClip(sh.getRange(appendedRow, 1, 1, 11));
    safeSetRowHeights(sh, appendedRow, 1, 26);
  }

  function getMatchHistoryList(limit) {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sh = ss.getSheetByName(SHEET_NAMES.KJF_LOG);
    if (!sh) return [];
    var lastRow = sh.getLastRow();
    if (lastRow < 2) return [];
    var maxItems = typeof limit === 'number' && limit > 0 ? Math.min(100, limit) : 40;
    var startRow = Math.max(2, lastRow - maxItems + 1);
    var rows = sh.getRange(startRow, 1, lastRow - startRow + 1, 9).getValues();
    var out = [];
    for (var i = rows.length - 1; i >= 0; i--) {
      var r = rows[i];
      if (!r[0]) continue;
      out.push({
        rowIndex: startRow + i,
        matchId: String(r[0] || ''),
        timestamp: String(r[1] || ''),
        mode: String(r[2] || 'standard'),
        blackName: String(r[3] || ''),
        whiteName: String(r[4] || ''),
        winnerText: String(r[5] || ''),
        reason: String(r[6] || ''),
        ply: Number(r[7]) || 0,
        formatLabel: String(r[8] || '')
      });
    }
    return out;
  }

  function parseKjfToReplaySnapshot(kjf, rowMeta) {
    var games = kjf.games || [];
    var g = games[games.length - 1];
    if (!g || !g.initial || !g.initial.board) return null;

    var curB = g.initial.board.B.slice();
    var curW = g.initial.board.W.slice();
    var history = [];

    for (var i = 0; i < (g.moves || []).length; i++) {
      var mv = g.moves[i];
      var isB = mv.color === 'B';
      var prevArr = isB ? curB : curW;
      var nextArr = isB ? mv.board.B : mv.board.W;
      var changedIdx = 0;
      for (var k = 0; k < 4; k++) {
        if (prevArr[k] !== nextArr[k]) {
          changedIdx = k;
          break;
        }
      }
      history.push({
        ply: i + 1,
        phase: 'move',
        color: isB ? 'black' : 'white',
        type: 'move',
        from: JudgeEngine.fromKjfCoord(prevArr[changedIdx]),
        to: JudgeEngine.fromKjfCoord(nextArr[changedIdx]),
        pieceIndex: changedIdx,
        thinkMs: null,
        comment: mv.comment || null
      });
      curB = mv.board.B.slice();
      curW = mv.board.W.slice();
    }

    var finalWinner = null;
    if (g.result && g.result.winner === g.black) finalWinner = 'black';
    else if (g.result && g.result.winner === g.white) finalWinner = 'white';

    var winSq = null;
    if (finalWinner) {
      var pts = (finalWinner === 'black' ? curB : curW).map(JudgeEngine.fromKjfCoord);
      var sq = JudgeEngine.checkSquare(pts);
      if (sq.isSquare) winSq = { vertices: sq.vertices, isTilted: sq.isTilted };
    }

    return {
      ok: true,
      hasMatch: true,
      isHistoryReplay: true,
      matchId: rowMeta.matchId,
      mode: 'initial_position',
      status: g.result ? g.result.status : 'finished',
      ply: history.length,
      maxPly: Math.max(200, history.length),
      turn: 'black',
      phase: 'move',
      winner: finalWinner,
      reason: rowMeta.reason || (g.result ? g.result.reason : ''),
      winningSquare: winSq,
      players: {
        black: { name: rowMeta.blackName || (kjf.players && kjf.players[g.black] ? kjf.players[g.black].name : '黒') },
        white: { name: rowMeta.whiteName || (kjf.players && kjf.players[g.white] ? kjf.players[g.white].name : '白') }
      },
      kjfInitial: g.initial,
      moveHistory: history,
      kjfCompatible: true,
      kjfJson: JSON.stringify(kjf, null, 2)
    };
  }

  /**
   * 3. 棋譜ログ (KJF) の指定行から、形四 AI 対局場でそのまま再生可能なスナップショットを復元する
   */
  function loadHistoryMatchSnapshot(rowIndex) {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sh = ss.getSheetByName(SHEET_NAMES.KJF_LOG);
    if (!sh) return { ok: false, error: '棋譜ログシートが見つかりません。' };
    var idx = parseInt(rowIndex, 10);
    if (!idx || idx < 2 || idx > sh.getLastRow()) {
      return { ok: false, error: '指定された対局履歴が見つかりません。' };
    }
    var row = sh.getRange(idx, 1, 1, 11).getValues()[0];
    var rowMeta = {
      matchId: String(row[0] || ''),
      timestamp: String(row[1] || ''),
      mode: String(row[2] || 'standard'),
      blackName: String(row[3] || ''),
      whiteName: String(row[4] || ''),
      winnerText: String(row[5] || ''),
      reason: String(row[6] || ''),
      ply: Number(row[7]) || 0
    };
    var kjfRaw = String(row[9] || '').trim();
    var replayRaw = String(row[10] || '').trim();

    // 1. 完全再生データ（配置手・思考ms・コメント込み）があれば最優先で使用
    if (replayRaw) {
      try {
        var r = JSON.parse(replayRaw);
        return {
          ok: true,
          hasMatch: true,
          isHistoryReplay: true,
          matchId: r.matchId || rowMeta.matchId,
          mode: r.mode || rowMeta.mode,
          status: r.status || 'finished',
          ply: r.ply || (r.moveHistory ? r.moveHistory.length : 0),
          maxPly: r.maxPly || 200,
          turn: 'black',
          phase: 'move',
          winner: r.winner || null,
          reason: r.reason || rowMeta.reason,
          winningSquare: r.winningSquare || null,
          players: r.players || { black: { name: rowMeta.blackName }, white: { name: rowMeta.whiteName } },
          kjfInitial: r.kjfInitial || null,
          moveHistory: r.moveHistory || [],
          kjfCompatible: kjfRaw.indexOf('"format":"KJF"') >= 0 || kjfRaw.indexOf('"format": "KJF"') >= 0,
          kjfJson: kjfRaw ? JSON.stringify(JSON.parse(kjfRaw), null, 2) : null
        };
      } catch (e) {
        // fallback to kjfRaw
      }
    }

    // 2. 過去の既存ログ行：列J の KJF v1.0 JSON または Arena記録 JSON から復元
    if (kjfRaw) {
      try {
        var parsed = JSON.parse(kjfRaw);
        if (parsed.format === 'KJF') {
          var snap = parseKjfToReplaySnapshot(parsed, rowMeta);
          if (snap) return snap;
        } else if (parsed.format === 'KEISHI_ARENA_RECORD' && parsed.games && parsed.games[0]) {
          var ag = parsed.games[0];
          return {
            ok: true,
            hasMatch: true,
            isHistoryReplay: true,
            matchId: rowMeta.matchId,
            mode: ag.mode || rowMeta.mode,
            status: ag.status || 'finished',
            ply: ag.ply || 0,
            maxPly: 200,
            turn: 'black',
            phase: 'place',
            winner: ag.winner || null,
            reason: ag.reason || rowMeta.reason,
            winningSquare: null,
            players: { black: { name: rowMeta.blackName }, white: { name: rowMeta.whiteName } },
            kjfInitial: null,
            moveHistory: ag.moveHistory || [],
            kjfCompatible: false,
            kjfJson: null,
            arenaRecordJson: JSON.stringify(parsed, null, 2)
          };
        }
      } catch (err) {
        return { ok: false, error: '棋譜データの解析に失敗しました: ' + err.message };
      }
    }

    return { ok: false, error: 'この対局には再生用データが含まれていません。' };
  }

  // ===========================================================================
  // シート4（成績・順位表）集計（通常形四のみ公式Elo / 準形四は参考記録）＆ リーグ回別シート
  // ===========================================================================

  function aggregateRecords(records, calcElo) {
    var ELO_INITIAL = 1500;
    var ELO_K = 32;
    var stats = {};
    var h2h = {};

    function ensurePlayer(name) {
      if (!stats[name]) {
        stats[name] = {
          name: name,
          elo: ELO_INITIAL,
          games: 0,
          wins: 0,
          losses: 0,
          draws: 0,
          foulLosses: 0,
          timeoutLosses: 0,
          errorLosses: 0,
          blackGames: 0,
          blackWins: 0,
          whiteGames: 0,
          whiteWins: 0
        };
      }
      if (!h2h[name]) h2h[name] = {};
      return stats[name];
    }

    function addH2H(a, b, outcome) {
      if (!h2h[a][b]) h2h[a][b] = { w: 0, l: 0, d: 0 };
      if (outcome === 'w') h2h[a][b].w++;
      else if (outcome === 'l') h2h[a][b].l++;
      else h2h[a][b].d++;
    }

    function updateElo(pA, pB, scoreA) {
      if (!calcElo || pA.name === pB.name) return;
      var expA = 1 / (1 + Math.pow(10, (pB.elo - pA.elo) / 400));
      pA.elo += ELO_K * (scoreA - expA);
      pB.elo += ELO_K * (1 - scoreA - (1 - expA));
    }

    function addLossCause(loserStats, reason) {
      if (reason === 'foul') loserStats.foulLosses++;
      else if (reason === 'timeout') loserStats.timeoutLosses++;
      else if (reason === 'error') loserStats.errorLosses++;
    }

    for (var i = 0; i < records.length; i++) {
      var rec = records[i];
      if (!rec.blackName || !rec.whiteName || rec.reason === 'interrupted') continue;

      var b = ensurePlayer(rec.blackName);
      var w = ensurePlayer(rec.whiteName);
      b.games++;
      w.games++;
      b.blackGames++;
      w.whiteGames++;

      if (rec.winnerColor === 'black') {
        b.wins++;
        b.blackWins++;
        w.losses++;
        addLossCause(w, rec.reason);
        addH2H(rec.blackName, rec.whiteName, 'w');
        addH2H(rec.whiteName, rec.blackName, 'l');
        updateElo(b, w, 1.0);
      } else if (rec.winnerColor === 'white') {
        w.wins++;
        w.whiteWins++;
        b.losses++;
        addLossCause(b, rec.reason);
        addH2H(rec.whiteName, rec.blackName, 'w');
        addH2H(rec.blackName, rec.whiteName, 'l');
        updateElo(b, w, 0.0);
      } else {
        b.draws++;
        w.draws++;
        addH2H(rec.blackName, rec.whiteName, 'd');
        addH2H(rec.whiteName, rec.blackName, 'd');
        updateElo(b, w, 0.5);
      }
    }

    var list = Object.keys(stats).map(function (k) {
      var s = stats[k];
      s.eloRounded = Math.round(s.elo);
      s.winRate = s.games > 0 ? s.wins / s.games : 0;
      s.blackWinRate = s.blackGames > 0 ? s.blackWins / s.blackGames : 0;
      s.whiteWinRate = s.whiteGames > 0 ? s.whiteWins / s.whiteGames : 0;
      return s;
    });

    list.sort(function (a, b) {
      if (calcElo && b.eloRounded !== a.eloRounded) return b.eloRounded - a.eloRounded;
      if (b.winRate !== a.winRate) return b.winRate - a.winRate;
      if (b.wins !== a.wins) return b.wins - a.wins;
      return a.name.localeCompare(b.name);
    });

    return { list: list, h2h: h2h };
  }

  function writeMatrixBlock(sh, startRow, title, list, h2h) {
    var colCount = list.length + 1;
    sh.getRange(startRow, 1, 1, Math.max(colCount, 4)).merge()
      .setValue(title)
      .setBackground('#1E293B').setFontColor('#FFFFFF').setFontWeight('bold');
    sh.getRange(startRow + 1, 1, 1, Math.max(colCount, 4)).merge()
      .setValue('見方：左端のAI（行）から見た、上端のAI（列）に対する「勝-敗-分」（未対戦は -）')
      .setFontColor('#475569').setFontSize(9);

    var headerRow = startRow + 2;
    sh.getRange(headerRow, 1, 1, colCount)
      .setValues([['自分 ＼ 相手'].concat(list.map(function (s) { return s.name; }))])
      .setBackground('#334155').setFontColor('#FFFFFF').setFontWeight('bold')
      .setHorizontalAlignment('center');

    var matrixRows = [];
    for (var r = 0; r < list.length; r++) {
      var rowName = list[r].name;
      var mRow = [rowName];
      for (var c = 0; c < list.length; c++) {
        var colName = list[c].name;
        if (rowName === colName) {
          mRow.push('—');
        } else {
          var rec = h2h[rowName] && h2h[rowName][colName];
          mRow.push(rec ? rec.w + '-' + rec.l + '-' + rec.d : '-');
        }
      }
      matrixRows.push(mRow);
    }
    var bodyRange = sh.getRange(headerRow + 1, 1, matrixRows.length, colCount);
    // Googleスプレッドシートが "4-1-0" を日付 (2000/4/1 -> 4-1-2000) に自動変換するのを防ぐため必ず文字列書式を先設定
    bodyRange.setNumberFormat('@')
      .setValues(matrixRows)
      .setHorizontalAlignment('center')
      .setBorder(true, true, true, true, true, true, '#CBD5E1', SpreadsheetApp.BorderStyle.SOLID);
    sh.getRange(headerRow + 1, 1, matrixRows.length, 1).setBackground('#F1F5F9').setFontWeight('bold').setHorizontalAlignment('left');
    return headerRow + matrixRows.length;
  }

  function rebuildStandingsSheet() {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var logSh = ss.getSheetByName(SHEET_NAMES.KJF_LOG);
    var stSh = ss.getSheetByName(SHEET_NAMES.STANDINGS) || ensureStandingsSheet(ss);

    if (!logSh || logSh.getLastRow() < 2) {
      return;
    }

    var rows = logSh.getRange(2, 1, logSh.getLastRow() - 1, 8).getValues();
    var standardRecords = [];
    var junRecords = [];

    for (var i = 0; i < rows.length; i++) {
      var mode = String(rows[i][2] || 'standard').trim();
      var blackName = String(rows[i][3] || '').trim();
      var whiteName = String(rows[i][4] || '').trim();
      var winnerText = String(rows[i][5] || '').trim();
      var reason = String(rows[i][6] || '').trim();
      if (!blackName || !whiteName || winnerText === '中断' || reason === 'interrupted') continue;

      var winnerColor = winnerText.indexOf('黒:') === 0 ? 'black' : winnerText.indexOf('白:') === 0 ? 'white' : null;
      var rec = { blackName: blackName, whiteName: whiteName, winnerColor: winnerColor, reason: reason };
      if (mode === 'initial_position') junRecords.push(rec);
      else standardRecords.push(rec);
    }

    var stdAgg = aggregateRecords(standardRecords, true);
    var junAgg = aggregateRecords(junRecords, true);

    stSh.clear();
    stSh.getRange('A1:M1').merge().setValue('形四 AI 対局場（Keishi AI Arena）— 成績・順位表（公式：通常形四）')
      .setBackground('#1E293B').setFontColor('#FFFFFF').setFontWeight('bold').setFontSize(13);
    stSh.getRange('A2:M2').merge()
      .setValue('最終集計: ' + formatDisplayTime() + ' ／ 実力レート (Elo)：全員1500点開始、強い相手に勝つほど大きく上昇（通常形四のみ公式集計・準形四は下部で別計算）')
      .setFontColor('#475569').setFontSize(9);

    stSh.getRange('A3:M3')
      .setValues([['順位', 'AI名', '実力レート (Elo)', '対局数', '勝', '敗', '引分', 'ルール違反', '時間切れ', '通信エラー', '勝率', '先手勝率', '後手勝率']])
      .setBackground('#334155').setFontColor('#FFFFFF').setFontWeight('bold')
      .setHorizontalAlignment('center');

    var cursorRow = 4;
    if (stdAgg.list.length > 0) {
      var table = stdAgg.list.map(function (s, idx) {
        return [
          idx + 1,
          s.name,
          s.eloRounded,
          s.games,
          s.wins,
          s.losses,
          s.draws,
          s.foulLosses,
          s.timeoutLosses,
          s.errorLosses,
          Math.round(s.winRate * 1000) / 10 + '%',
          s.blackGames > 0 ? Math.round(s.blackWinRate * 1000) / 10 + '%' : '-',
          s.whiteGames > 0 ? Math.round(s.whiteWinRate * 1000) / 10 + '%' : '-'
        ];
      });
      stSh.getRange(cursorRow, 1, table.length, 13)
        .setValues(table)
        .setBorder(true, true, true, true, true, true, '#CBD5E1', SpreadsheetApp.BorderStyle.SOLID);
      cursorRow += table.length + 2;

      cursorRow = writeMatrixBlock(
        stSh,
        cursorRow,
        '通算対戦表（通常形四の累計）',
        stdAgg.list,
        stdAgg.h2h
      ) + 2;
    } else {
      stSh.getRange('A4:M4').merge().setValue('通常形四の公式対局記録がまだありません。').setFontColor('#64748B');
      cursorRow = 6;
    }

    // 準形四の参考記録（通常形四とは独立した専用参考レートを別計算）
    if (junAgg.list.length > 0) {
      stSh.getRange(cursorRow, 1, 1, 13).merge()
        .setValue('【参考記録】準形四（初期配置あり）の戦績 ※公式順位には含めず、準形四専用の参考レート(Elo)を別計算')
        .setBackground('#475569').setFontColor('#FFFFFF').setFontWeight('bold');
      cursorRow++;
      stSh.getRange(cursorRow, 1, 1, 13)
        .setValues([['順', 'AI名', '参考レート (Elo)', '対局数', '勝', '敗', '引分', 'ルール違反', '時間切れ', '通信エラー', '勝率', '先手勝率', '後手勝率']])
        .setBackground('#64748B').setFontColor('#FFFFFF').setFontWeight('bold')
        .setHorizontalAlignment('center');
      cursorRow++;
      var junTable = junAgg.list.map(function (s, idx) {
        return [
          idx + 1,
          s.name,
          s.eloRounded,
          s.games,
          s.wins,
          s.losses,
          s.draws,
          s.foulLosses,
          s.timeoutLosses,
          s.errorLosses,
          Math.round(s.winRate * 1000) / 10 + '%',
          s.blackGames > 0 ? Math.round(s.blackWinRate * 1000) / 10 + '%' : '-',
          s.whiteGames > 0 ? Math.round(s.whiteWinRate * 1000) / 10 + '%' : '-'
        ];
      });
      stSh.getRange(cursorRow, 1, junTable.length, 13)
        .setValues(junTable)
        .setBorder(true, true, true, true, true, true, '#CBD5E1', SpreadsheetApp.BorderStyle.SOLID);
    }
  }

  /**
   * 総当たりリーグ戦 1 回実施ごとの専用記録シート（YYYY_1, YYYY_2, ...）を
   * 「4. 成績・順位表」シートの右側へ作成して保存する
   */
  function createLeagueSnapshotSheet(tour) {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var d = new Date();
    var jst = new Date(d.getTime() + 540 * 60000);
    var yearStr = String(jst.getUTCFullYear());
    var prefix = yearStr + '_';

    var allSheets = ss.getSheets ? ss.getSheets() : [];
    var maxSeq = 0;
    var standingsIdx0 = -1;
    var insertIdx = allSheets.length;

    for (var i = 0; i < allSheets.length; i++) {
      var sName = allSheets[i].getName();
      if (sName === SHEET_NAMES.STANDINGS) {
        standingsIdx0 = i;
      }
      if (sName.indexOf(prefix) === 0) {
        var numPart = sName.slice(prefix.length);
        if (/^\d+$/.test(numPart)) {
          var n = parseInt(numPart, 10);
          if (n > maxSeq) maxSeq = n;
        }
      }
    }

    var sheetName = prefix + (maxSeq + 1);
    while (ss.getSheetByName(sheetName)) {
      maxSeq++;
      sheetName = prefix + (maxSeq + 1);
    }

    if (standingsIdx0 >= 0) {
      insertIdx = standingsIdx0 + 1;
      // 既存の YYYY_N シートが右側にあれば、その右端へ順番に並べる
      while (insertIdx < allSheets.length && /^\d{4}_\d+$/.test(allSheets[insertIdx].getName())) {
        insertIdx++;
      }
    }

    var sh = ss.insertSheet(sheetName, insertIdx);
    var isStd = tour.mode !== 'initial_position';
    var agg = aggregateRecords(tour.gameResults || [], isStd);

    sh.getRange('A1:I1').merge()
      .setValue('形四 AI 対局場 — 総当たりリーグ戦 記録 (' + tour.tournamentId + ')')
      .setBackground('#1E293B').setFontColor('#FFFFFF').setFontWeight('bold').setFontSize(12);
    sh.getRange('A2:I2').merge()
      .setValue(
        '実施日時: ' +
          formatDisplayTime() +
          ' ／ ルール: ' +
          (isStd ? '通常形四' : '準形四（参考）') +
          ' ／ 1カード ' +
          (tour.numGamesPerPair || 1) +
          '局 ／ 参加 ' +
          (tour.participants ? tour.participants.length : agg.list.length) +
          '体'
      )
      .setFontColor('#475569').setFontSize(9);

    sh.getRange('A4:I4')
      .setValues([['順位', 'AI名', '対局数', '勝', '敗', '引分', '勝率', '先手勝率', '後手勝率']])
      .setBackground('#334155').setFontColor('#FFFFFF').setFontWeight('bold').setHorizontalAlignment('center');

    var rowCursor = 5;
    if (agg.list.length > 0) {
      var rows = agg.list.map(function (s, idx) {
        return [
          idx + 1,
          s.name,
          s.games,
          s.wins,
          s.losses,
          s.draws,
          Math.round(s.winRate * 1000) / 10 + '%',
          s.blackGames > 0 ? Math.round(s.blackWinRate * 1000) / 10 + '%' : '-',
          s.whiteGames > 0 ? Math.round(s.whiteWinRate * 1000) / 10 + '%' : '-'
        ];
      });
      sh.getRange(rowCursor, 1, rows.length, 9)
        .setValues(rows)
        .setBorder(true, true, true, true, true, true, '#CBD5E1', SpreadsheetApp.BorderStyle.SOLID);
      rowCursor += rows.length + 2;

      rowCursor = writeMatrixBlock(sh, rowCursor, 'このリーグ戦の総当たり戦績表', agg.list, agg.h2h) + 2;
    }

    if (tour.fixtures && tour.fixtures.length > 0) {
      sh.getRange(rowCursor, 1, 1, 4)
        .setValues([['カード番号', '対戦1', '対戦2', '結果要約']])
        .setBackground('#334155').setFontColor('#FFFFFF').setFontWeight('bold');
      var fixRows = tour.fixtures.map(function (f) {
        var n1 = f.p1 && f.p1.name ? f.p1.name : f.p1Name || '';
        var n2 = f.p2 && f.p2.name ? f.p2.name : f.p2Name || '';
        return [f.index + 1, n1, n2, f.summary || f.status];
      });
      sh.getRange(rowCursor + 1, 1, fixRows.length, 4)
        .setValues(fixRows)
        .setBorder(true, true, true, true, true, true, '#CBD5E1', SpreadsheetApp.BorderStyle.SOLID);
    }

    return sheetName;
  }

  return {
    ensureParticipantsSheet: ensureParticipantsSheet,
    ensureArenaSheet: ensureArenaSheet,
    ensureKjfLogSheet: ensureKjfLogSheet,
    formatKjfLogSheetRows: formatKjfLogSheetRows,
    ensureStandingsSheet: ensureStandingsSheet,
    refreshParticipantDropdowns: refreshParticipantDropdowns,
    getParticipants: getParticipants,
    upsertParticipant: upsertParticipant,
    updateParticipantStatusById: updateParticipantStatusById,
    updateParticipantResponseTime: updateParticipantResponseTime,
    touchPullClientHeartbeat: touchPullClientHeartbeat,
    getPullHeartbeatMs: getPullHeartbeatMs,
    markPullClientOffline: markPullClientOffline,
    readRawSheetConfig: readRawSheetConfig,
    writeMatchConfigToSheet: writeMatchConfigToSheet,
    readMatchConfigFromSheet: readMatchConfigFromSheet,
    syncArenaPlayerLabels: syncArenaPlayerLabels,
    renderArenaBoard: renderArenaBoard,
    appendKjfLog: appendKjfLog,
    getMatchHistoryList: getMatchHistoryList,
    loadHistoryMatchSnapshot: loadHistoryMatchSnapshot,
    rebuildStandingsSheet: rebuildStandingsSheet,
    createLeagueSnapshotSheet: createLeagueSnapshotSheet
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    SHEET_NAMES: SHEET_NAMES,
    ArenaSheets: ArenaSheets,
    setupArenaSheets: setupArenaSheets,
    registerParticipantByUrl: registerParticipantByUrl,
    refreshAllParticipantStatuses: refreshAllParticipantStatuses,
    apiGetArenaState: apiGetArenaState,
    apiStartMatch: apiStartMatch,
    apiStartTournament: apiStartTournament,
    apiStopTournament: apiStopTournament,
    apiStepMatch: apiStepMatch,
    apiTogglePause: apiTogglePause,
    apiInterruptMatch: apiInterruptMatch,
    apiGetMatchHistory: apiGetMatchHistory,
    apiLoadHistoryMatch: apiLoadHistoryMatch,
    doGet: doGet,
    doPost: doPost
  };
}
