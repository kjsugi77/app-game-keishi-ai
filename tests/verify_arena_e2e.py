#!/usr/bin/env python3
"""
形四（Keishi）AI対戦アリーナ - Phase 2 E2E 自動検証スイート

GAS 環境（SpreadsheetApp / PropertiesService / LockService / ContentService / UrlFetchApp）を
V8 上にモックし、本番コード一式を結合テストします：
  - gas-arena/JudgeEngine.gs
  - gas-arena/KjfExporter.gs
  - gas-arena/MatchRunner.gs
  - gas-arena/Code.gs
  - ai-templates/gas-random-ai/Code.gs
  - ai-templates/gas-strong-ai/Code.gs
  - gas-arena/ViewerDialog.html（静的チェック）

生成された全対局の KJF v1.0 棋譜を公式 yasushi00/keishi-kjf (kjf_validate.py) および
公式 yasushi00/keishi-replay (parseKjf) の両方で検証します。

実行方法:
    .venv\\Scripts\\python.exe tests\\verify_arena_e2e.py
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

from py_mini_racer import MiniRacer

ROOT = Path(__file__).resolve().parent.parent
GAS_DIR = ROOT / "gas-arena"
AI_RANDOM_PATH = ROOT / "ai-templates" / "gas-random-ai" / "Code.gs"
AI_STRONG_PATH = ROOT / "ai-templates" / "gas-strong-ai" / "Code.gs"

sys.path.insert(0, str(ROOT / "tests"))
from verify_rules_and_kjf import KjfOfficialVerifier, eval_json  # type: ignore  # noqa: E402


GAS_MOCK_JS = r"""
// =============================================================================
// Lightweight in-memory GAS Runtime Mock for V8 E2E Testing
// =============================================================================
(function (root) {
  function colLettersToNum(letters) {
    var num = 0;
    for (var i = 0; i < letters.length; i++) {
      num = num * 26 + (letters.charCodeAt(i) - 64);
    }
    return num;
  }

  function parseA1(a1) {
    var parts = String(a1).split(':');
    var m1 = /^([A-Z]+)(\d+)$/.exec(parts[0].toUpperCase());
    if (!m1) throw new Error('Invalid A1: ' + a1);
    var c1 = colLettersToNum(m1[1]);
    var r1 = parseInt(m1[2], 10);
    if (parts.length === 1) return { r: r1, c: c1, numRows: 1, numCols: 1 };
    var m2 = /^([A-Z]+)(\d+)$/.exec(parts[1].toUpperCase());
    var c2 = colLettersToNum(m2[1]);
    var r2 = parseInt(m2[2], 10);
    return { r: r1, c: c1, numRows: r2 - r1 + 1, numCols: c2 - c1 + 1 };
  }

  function MockRange(sheet, row, col, numRows, numCols) {
    this.sheet = sheet;
    this.row = row;
    this.col = col;
    this.numRows = numRows;
    this.numCols = numCols;
  }
  MockRange.prototype._setCell = function (r, c, v) {
    if (!this.sheet._grid[r]) this.sheet._grid[r] = {};
    this.sheet._grid[r][c] = v;
    if (v !== '' && v !== null && v !== undefined) {
      if (r > this.sheet._lastRow) this.sheet._lastRow = r;
    }
  };
  MockRange.prototype._getCell = function (r, c) {
    return this.sheet._grid[r] && this.sheet._grid[r][c] !== undefined ? this.sheet._grid[r][c] : '';
  };
  MockRange.prototype.getValue = function () { return this._getCell(this.row, this.col); };
  MockRange.prototype.setValue = function (v) { this._setCell(this.row, this.col, v); return this; };
  MockRange.prototype.getValues = function () {
    var out = [];
    for (var r = 0; r < this.numRows; r++) {
      var line = [];
      for (var c = 0; c < this.numCols; c++) line.push(this._getCell(this.row + r, this.col + c));
      out.push(line);
    }
    return out;
  };
  MockRange.prototype.setValues = function (vals) {
    for (var r = 0; r < vals.length; r++) {
      for (var c = 0; c < vals[r].length; c++) this._setCell(this.row + r, this.col + c, vals[r][c]);
    }
    return this;
  };
  MockRange.prototype.clearContent = function () {
    for (var r = 0; r < this.numRows; r++) {
      for (var c = 0; c < this.numCols; c++) this._setCell(this.row + r, this.col + c, '');
    }
    return this;
  };
  // Styling chainable no-ops
  ['merge', 'setBackground', 'setBackgrounds', 'setFontColor', 'setFontColors',
   'setFontWeight', 'setFontSize', 'setHorizontalAlignment', 'setVerticalAlignment',
   'setBorder', 'setDataValidation', 'setWrapStrategy', 'setNumberFormat'].forEach(function (m) {
    MockRange.prototype[m] = function () { return this; };
  });

  function MockSheet(name) {
    this.name = name;
    this._grid = {};
    this._lastRow = 0;
  }
  MockSheet.prototype.getName = function () { return this.name; };
  MockSheet.prototype.clear = function () { this._grid = {}; this._lastRow = 0; return this; };
  MockSheet.prototype.getLastRow = function () { return this._lastRow; };
  MockSheet.prototype.getRange = function (a, b, c, d) {
    if (typeof a === 'string') {
      var p = parseA1(a);
      return new MockRange(this, p.r, p.c, p.numRows, p.numCols);
    }
    return new MockRange(this, a, b, c || 1, d || 1);
  };
  MockSheet.prototype.appendRow = function (arr) {
    var r = this._lastRow + 1;
    this.getRange(r, 1, 1, arr.length).setValues([arr]);
    return this;
  };
  MockSheet.prototype.setColumnWidth = function () { return this; };
  MockSheet.prototype.setRowHeight = function () { return this; };
  MockSheet.prototype.setFrozenRows = function () { return this; };

  var sheetsByName = {};
  var sheetOrder = [];
  var mockSpreadsheet = {
    getSheetByName: function (n) { return sheetsByName[n] || null; },
    getSheets: function () { return sheetOrder.slice(); },
    insertSheet: function (n, idx) {
      var s = new MockSheet(n);
      sheetsByName[n] = s;
      if (typeof idx === 'number' && idx >= 0 && idx <= sheetOrder.length) {
        sheetOrder.splice(idx, 0, s);
      } else {
        sheetOrder.push(s);
      }
      return s;
    }
  };

  root.SpreadsheetApp = {
    BorderStyle: { SOLID: 'SOLID' },
    WrapStrategy: { CLIP: 'CLIP', WRAP: 'WRAP', OVERFLOW: 'OVERFLOW' },
    getActiveSpreadsheet: function () { return mockSpreadsheet; },
    newDataValidation: function () {
      return {
        requireValueInList: function () { return this; },
        requireValueInRange: function () { return this; },
        build: function () { return {}; }
      };
    }
  };

  var propStore = {};
  root.PropertiesService = {
    getScriptProperties: function () {
      return {
        getProperty: function (k) { return Object.prototype.hasOwnProperty.call(propStore, k) ? propStore[k] : null; },
        setProperty: function (k, v) { propStore[k] = String(v); },
        deleteProperty: function (k) { delete propStore[k]; }
      };
    }
  };

  root.LockService = {
    getScriptLock: function () {
      return {
        tryLock: function () { return true; },
        releaseLock: function () {}
      };
    }
  };

  root.ContentService = {
    MimeType: { JSON: 'application/json' },
    createTextOutput: function (txt) {
      return {
        _text: txt,
        setMimeType: function () { return this; },
        getContent: function () { return this._text; }
      };
    }
  };

  root.Utilities = { sleep: function () {} };

  // Route UrlFetchApp.fetch to registered in-memory AI handlers
  var mockEndpoints = {};
  root.__registerMockEndpoint = function (url, handlerFn) {
    mockEndpoints[url] = handlerFn;
  };
  root.UrlFetchApp = {
    fetch: function (url, opts) {
      var fn = mockEndpoints[url];
      if (!fn) {
        return {
          getResponseCode: function () { return 404; },
          getContentText: function () { return 'Not found: ' + url; }
        };
      }
      var resObj = fn({ postData: { contents: opts.payload } });
      var txt = typeof resObj === 'string' ? resObj : resObj.getContent();
      return {
        getResponseCode: function () { return 200; },
        getContentText: function () { return txt; }
      };
    }
  };
})(globalThis);
"""


def build_e2e_v8() -> MiniRacer:
    ctx = MiniRacer()
    ctx.eval(GAS_MOCK_JS)

    # Load Arena GAS files verbatim
    for fname in ("JudgeEngine.gs", "KjfExporter.gs", "MatchRunner.gs", "Code.gs"):
        ctx.eval((GAS_DIR / fname).read_text(encoding="utf-8"))

    # Load Random AI and Strong AI inside isolated IIFEs so their top-level doPost/AI_PROFILE don't collide
    rand_src = AI_RANDOM_PATH.read_text(encoding="utf-8")
    strong_src = AI_STRONG_PATH.read_text(encoding="utf-8")

    ctx.eval(
        "var __RandomAiModule = (function() {\n"
        + rand_src
        + "\nreturn { doPost: doPost, doGet: doGet, AI_PROFILE: AI_PROFILE, RandomKeishiAI: RandomKeishiAI };\n})();"
    )
    ctx.eval(
        "var __StrongAiModule = (function() {\n"
        + strong_src
        + "\nreturn { doPost: doPost, doGet: doGet, AI_PROFILE: AI_PROFILE, StrongKeishiAI: StrongKeishiAI };\n})();"
    )

    ctx.eval(
        """
        __registerMockEndpoint('https://script.google.com/macros/s/MOCK_RANDOM/exec', __RandomAiModule.doPost);
        __registerMockEndpoint('https://script.google.com/macros/s/MOCK_STRONG/exec', __StrongAiModule.doPost);
        """
    )

    # Also load official keishi-replay parseKjf
    vendor_replay = ROOT / "tests" / "vendor" / "keishi-replay"
    rules_src = (vendor_replay / "lib" / "internal" / "keishi_rules.js").read_text(encoding="utf-8")
    snap_src = (vendor_replay / "lib" / "replay" / "snapshot.js").read_text(encoding="utf-8")
    import_src = (vendor_replay / "lib" / "kjf" / "kjf-import.js").read_text(encoding="utf-8")

    def strip_esm(code: str) -> str:
        code = re.sub(r"^\s*import\s+.*?;\s*$", "", code, flags=re.MULTILINE)
        code = re.sub(r"\bexport\s+(?=(class|function|const|let|var)\b)", "", code)
        return code

    ctx.eval(
        "var keishiReplayParseKjf = (function() {\n"
        + strip_esm(rules_src)
        + "\n"
        + strip_esm(snap_src)
        + "\n"
        + strip_esm(import_src)
        + "\nreturn parseKjf;\n})();"
    )
    return ctx


def test_viewer_html_static() -> None:
    html = (GAS_DIR / "ViewerDialog.html").read_text(encoding="utf-8")
    assert "alert(" not in html and "confirm(" not in html and "prompt(" not in html, (
        "ViewerDialog.html must not use alert/confirm/prompt"
    )
    assert 'inputmode="numeric"' in html, "ViewerDialog.html must set inputmode=numeric on numeric boxes"
    assert "閉じる</button>" in html, "ViewerDialog.html must include a Close button"
    assert "説明書</button>" in html, "ViewerDialog.html must include a Guide button"

    code_gs = (GAS_DIR / "Code.gs").read_text(encoding="utf-8")
    for fn in re.findall(r"\.(api[A-Za-z0-9_]+)\(", html):
        assert f"function {fn}(" in code_gs, f"ViewerDialog calls missing Code.gs function: {fn}"
    print("[PASS] ViewerDialog.html static compliance & Code.gs RPC binding check")


def test_e2e_arena_and_sample_ais() -> None:
    v8 = build_e2e_v8()
    verifier = KjfOfficialVerifier(v8)

    # 1. Setup 4 sheets + register both Push AIs via URL
    setup_out = eval_json(
        v8,
        """
        (function() {
          var s = setupArenaSheets();
          var r1 = registerParticipantByUrl('https://script.google.com/macros/s/MOCK_STRONG/exec');
          var r2 = registerParticipantByUrl('https://script.google.com/macros/s/MOCK_RANDOM/exec');
          var state = apiGetArenaState();
          var health = JSON.parse(doGet().getContent());
          return { s: s, r1: r1, r2: r2, participants: state.participants, health: health };
        })()
        """,
    )
    assert setup_out["s"]["ok"] is True
    assert setup_out["r1"]["ok"] is True and setup_out["r1"]["participant"]["name"] == "KeishiStrongAI"
    assert setup_out["r2"]["ok"] is True and setup_out["r2"]["participant"]["name"] == "SampleRandomAI"
    assert len(setup_out["participants"]) == 2
    assert setup_out["health"]["ok"] is True and setup_out["health"]["service"] == "keishi-ai-arena"
    print("[PASS] 4-sheet setup + Push URL ping/registration (KeishiStrongAI & SampleRandomAI)")

    # 2. Play 4 full Push-vs-Push matches (2 standard + 2 initial_position) with Strong AI vs Random AI
    matches_out = eval_json(
        v8,
        """
        (function() {
          var parts = apiGetArenaState().participants;
          var strongId = parts[0].id;
          var randomId = parts[1].id;
          var cards = [
            { label: 'std_strong_black', blackId: strongId, whiteId: randomId, mode: 'standard' },
            { label: 'std_strong_white', blackId: randomId, whiteId: strongId, mode: 'standard' },
            { label: 'init_strong_black', blackId: strongId, whiteId: randomId, mode: 'initial_position' },
            { label: 'init_strong_white', blackId: randomId, whiteId: strongId, mode: 'initial_position' }
          ];
          var summaries = [];
          for (var c = 0; c < cards.length; c++) {
            var card = cards[c];
            var cur = apiStartMatch({
              blackId: card.blackId,
              whiteId: card.whiteId,
              mode: card.mode,
              timeLimitMs: 10000,
              maxPly: 100,
              enableRepetitionDraw: true
            });
            var guard = 0;
            while (MatchRunner.hasMoreAutoWork(cur) && guard < 220) {
              cur = apiStepMatch(cur.matchId);
              guard++;
            }
            summaries.push({
              label: card.label,
              matchId: cur.matchId,
              mode: cur.mode,
              status: cur.status,
              winner: cur.winner,
              winnerName: cur.winner ? cur.players[cur.winner].name : null,
              reason: cur.reason,
              ply: cur.ply,
              kjfCompatible: cur.kjfCompatible,
              kjf: cur.kjfJson ? JSON.parse(cur.kjfJson) : null
            });
          }

          var ss = SpreadsheetApp.getActiveSpreadsheet();
          var arenaSh = ss.getSheetByName('2. AI 対局場');
          var logSh = ss.getSheetByName('3. 棋譜ログ (KJF)');
          var standSh = ss.getSheetByName('4. 成績・順位表');
          var histList = apiGetMatchHistory(10).history;
          var replayed = histList.length > 0 ? apiLoadHistoryMatch(histList[0].rowIndex) : null;
          var jsonCell = String(logSh.getRange(2, 10).getValue() || '');
          return {
            summaries: summaries,
            boardCells: arenaSh.getRange('E3:I7').getValues(),
            logRowCount: logSh.getLastRow() - 1,
            standingsRows: standSh.getRange(4, 1, 2, 11).getValues(),
            histCount: histList.length,
            replayedOk: !!(replayed && replayed.ok && replayed.moveHistory && replayed.moveHistory.length > 0),
            jsonHasNewline: jsonCell.indexOf('\\n') >= 0 || jsonCell.indexOf('\\r') >= 0
          };
        })()
        """,
    )

    strong_wins = 0
    for m in matches_out["summaries"]:
        assert m["status"] == "finished", f"{m['label']} did not finish"
        assert m["reason"] not in ("foul", "error", "timeout"), f"{m['label']} ended abnormally: {m}"
        if m["winnerName"] == "KeishiStrongAI":
            strong_wins += 1
        if m["kjfCompatible"]:
            verifier.assert_valid(m["label"], m["kjf"])

    assert strong_wins >= 3, f"Expected KeishiStrongAI to dominate SampleRandomAI, won {strong_wins}/4"
    assert matches_out["logRowCount"] == 6  # 2 standard + 2 initial_position pairs (4 games)
    assert matches_out["histCount"] == 6
    assert matches_out["replayedOk"] is True
    assert matches_out["jsonHasNewline"] is False  # KJF JSON is stored as compact 1-line string
    # 5x5 sheet board should have 4 '●' and 4 '○' (last game is initial_position)
    flat_cells = [cell for row in matches_out["boardCells"] for cell in row]
    assert flat_cells.count("●") == 4 and flat_cells.count("○") == 4
    assert matches_out["standingsRows"][0][1] == "KeishiStrongAI"
    print(
        f"[PASS] Push vs Push E2E (4 matches: KeishiStrongAI won {strong_wins}/4, "
        f"0 fouls/errors, 5x5 sheet board & standings verified)"
    )

    # 3. Full Pull (Android Client via doPost) vs Push (SampleRandomAI) match
    pull_out = eval_json(
        v8,
        """
        (function() {
          function callArenaPost(obj) {
            return JSON.parse(doPost({ postData: { contents: JSON.stringify(obj) } }).getContent());
          }
          var reg = callArenaPost({
            action: 'client_register',
            clientId: 'android-tablet-01',
            name: 'AndroidStrongClient',
            author: 'Tester',
            version: '1.0.0',
            aiProfile: 'ultra'
          });

          var parts = apiGetArenaState().participants;
          var androidPart = parts.find(function(p) { return p.endpoint === 'android-tablet-01'; });
          var randomPart = parts.find(function(p) { return p.name === 'SampleRandomAI'; });

          var cur = apiStartMatch({
            blackId: androidPart.id,
            whiteId: randomPart.id,
            mode: 'standard',
            numGames: 1,
            timeLimitMs: 10000,
            maxPly: 80,
            enableRepetitionDraw: true
          });

          // Before stepMatch(), Android poll MUST NOT get a task (prevents 1-step desync!)
          var prePoll = callArenaPost({ action: 'client_poll', clientId: 'android-tablet-01' });
          if (prePoll.isMyTurn || prePoll.pendingTask) {
            throw new Error('Android poll auto-issued task before stepMatch()!');
          }
          // ViewerDialog calls stepMatch -> sees ANDROID_PULL -> returns waiting=true & issues pendingTask
          var waitSnap = apiStepMatch(cur.matchId);
          // Verify pause keeps already-issued ply 1 in-flight (same behavior as Web AI), reflects it on sheet,
          // and then blocks any further ply 2 until resumed!
          var pausedSnap = apiTogglePause(true);
          if (!pausedSnap.waiting) {
            throw new Error('Expected pausedSnap.waiting=true while Android ply 1 is in-flight: ' + JSON.stringify(pausedSnap));
          }
          var inFlightChoice = __StrongAiModule.StrongKeishiAI.chooseMove(waitSnap.board ? {
            matchId: cur.matchId, mode: 'standard', ply: 1, maxPly: 80, turn: 'black', phase: 'place',
            timeLimitMs: 10000, board: waitSnap.board, pieces: waitSnap.pieces, lastMoveByPlayer: {}, forbiddenReturn: null
          } : {}, { maxDepth: 4, budgetMs: 80 });
          var inFlightSub = callArenaPost({
            action: 'client_submit_move',
            clientId: 'android-tablet-01',
            matchId: cur.matchId,
            ply: 1,
            move: inFlightChoice.move,
            thinkMs: 25,
            comment: inFlightChoice.comment
          });
          if (!inFlightSub.accepted || !inFlightSub.match || inFlightSub.match.ply !== 1) {
            throw new Error('In-flight Android move after pause should be accepted and reflected: ' + JSON.stringify(inFlightSub));
          }
          // While still paused, next poll MUST NOT issue any task
          var pausedNextPoll = callArenaPost({ action: 'client_poll', clientId: 'android-tablet-01' });
          if (pausedNextPoll.isMyTurn || pausedNextPoll.pendingTask) {
            throw new Error('Paused match should not issue next turn: ' + JSON.stringify(pausedNextPoll));
          }
          cur = inFlightSub.match;
          apiTogglePause(false);
          var guard = 0;
          while (cur.status === 'playing' && guard < 100) {
            guard++;
            var poll = callArenaPost({ action: 'client_poll', clientId: 'android-tablet-01' });
            if (poll.isMyTurn && poll.pendingTask) {
              var aiChoice = __StrongAiModule.StrongKeishiAI.chooseMove(poll.pendingTask, { maxDepth: 6, budgetMs: 120 });
              var sub = callArenaPost({
                action: 'client_submit_move',
                clientId: 'android-tablet-01',
                matchId: poll.pendingTask.matchId,
                ply: poll.pendingTask.ply,
                move: aiChoice.move,
                thinkMs: 55,
                comment: aiChoice.comment
              });
              if (!sub.ok || !sub.accepted) throw new Error('Pull submit failed: ' + JSON.stringify(sub));
              cur = sub.match;
            } else {
              cur = apiStepMatch(cur.matchId);
            }
          }

          var hb = callArenaPost({ action: 'client_heartbeat', clientId: 'android-tablet-01' });
          var unreg = callArenaPost({ action: 'client_unregister', clientId: 'android-tablet-01' });

          return {
            reg: reg,
            waitSnapWaiting: waitSnap.waiting,
            finalStatus: cur.status,
            finalWinnerName: cur.winner ? cur.players[cur.winner].name : null,
            finalReason: cur.reason,
            finalPly: cur.ply,
            kjfCompatible: cur.kjfCompatible,
            kjf: cur.kjfJson ? JSON.parse(cur.kjfJson) : null,
            hb: hb,
            unreg: unreg
          };
        })()
        """,
    )

    assert pull_out["reg"]["ok"] is True
    assert pull_out["waitSnapWaiting"] is True
    assert pull_out["finalStatus"] == "finished"
    assert pull_out["finalReason"] not in ("foul", "error", "timeout")
    assert pull_out["hb"]["ok"] is True and pull_out["unreg"]["status"] == "⚪ オフライン"
    if pull_out["kjfCompatible"]:
        verifier.assert_valid("pull_android_vs_push_random", pull_out["kjf"])
    print(
        f"[PASS] Pull (Android doPost) vs Push E2E finished in {pull_out['finalPly']} plies "
        f"(winner={pull_out['finalWinnerName']}, reason={pull_out['finalReason']})"
    )

    cli_count = verifier.run_cli_batch()
    print(f"[PASS] Official tools/kjf_validate.py CLI passed on all {cli_count} E2E KJF v1.0 files (0 errors)")


def main() -> int:
    print("=== Keishi AI Arena Phase 2 E2E Verification ===")
    test_viewer_html_static()
    test_e2e_arena_and_sample_ais()
    print("=== ALL PHASE 2 E2E CHECKS PASSED 100% ===")
    return 0


if __name__ == "__main__":
    sys.exit(main())
