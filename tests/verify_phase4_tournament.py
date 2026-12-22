#!/usr/bin/env python3
"""
形四（Keishi）AI対戦アリーナ - Phase 4 自動検証スイート

検証項目:
  1. 準形四 先後入替2番勝負 (matchType="two-game") -> 第1局(黒先手) → 第2局(白先手・B/W初期配置交換)
     -> 公式 KJF v1.0 two-game 出力が kjf_validate.py CLI & keishi-replay parseKjf() をエラー0件で通過
  2. 通常形四 先後入替2番勝負 (matchType="two-game") -> 第2局で先攻/後攻が入れ替わることを検証
  3. 3体総当たりリーグ戦 (Round-Robin × 2番勝負 = 全3カード6局) の完全自動進行
  4. Elo レーティング計算（初期1500 / K=32 / レート総和保存 / 強AI1位 / 順位表11列＆総当たりマトリクス）
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tests"))

from verify_arena_e2e import build_e2e_v8  # type: ignore  # noqa: E402
from verify_rules_and_kjf import KjfOfficialVerifier, eval_json  # type: ignore  # noqa: E402


def test_phase4_two_game_and_round_robin_and_elo() -> None:
    v8 = build_e2e_v8()
    verifier = KjfOfficialVerifier(v8)

    # 3体目のランダムAIエンドポイントをモック登録（3体総当たり検証用）
    v8.eval(
        """
        __registerMockEndpoint('https://script.google.com/macros/s/MOCK_RANDOM_B/exec', function(e) {
          var req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
          if (req.action === 'ping') {
            return ContentService.createTextOutput(JSON.stringify({
              ok: true,
              name: 'RandomBotB',
              author: 'Tester',
              version: '1.0.0',
              comment: '3体目検証用ランダムAI',
              supportedModes: ['standard', 'initial_position']
            })).setMimeType(ContentService.MimeType.JSON);
          }
          return __RandomAiModule.doPost(e);
        });
        """
    )

    # 1. セットアップ & 3体登録
    reg = eval_json(
        v8,
        """
        (function() {
          setupArenaSheets();
          var r1 = registerParticipantByUrl('https://script.google.com/macros/s/MOCK_STRONG/exec');
          var r2 = registerParticipantByUrl('https://script.google.com/macros/s/MOCK_RANDOM/exec');
          var r3 = registerParticipantByUrl('https://script.google.com/macros/s/MOCK_RANDOM_B/exec');
          return { count: apiGetArenaState().participants.length, r1: r1.ok, r2: r2.ok, r3: r3.ok };
        })()
        """,
    )
    assert reg == {"count": 3, "r1": True, "r2": True, "r3": True}

    # 1b. バランス初期配置ジェネレータ検証（30個生成し、全件が偏りなし＆両者1-2手必勝ゼロ）
    bal_check = eval_json(
        v8,
        """
        (function() {
          var okCount = 0;
          for (var i = 0; i < 30; i++) {
            var pos = JudgeEngine.generateRandomInitialPieces();
            if (JudgeEngine.isBalancedInitialPosition(pos)) okCount++;
          }
          return { okCount: okCount };
        })()
        """,
    )
    assert bal_check["okCount"] == 30, f"Balanced initial generator failed: {bal_check}"
    print("[PASS] Balanced initial-position generator: 30/30 balanced with zero 1-2 move forced mates")

    # 2. 準形四 2番勝負（two-game）単体テスト
    two_game_init = eval_json(
        v8,
        """
        (function() {
          var parts = apiGetArenaState().participants;
          var cur = apiStartMatch({
            blackId: parts[0].id,
            whiteId: parts[1].id,
            mode: 'initial_position',
            matchType: 'two-game',
            timeLimitMs: 10000,
            maxPly: 80,
            enableRepetitionDraw: true
          });
          var seenGameNos = [];
          var guard = 0;
          while (MatchRunner.hasMoreAutoWork(cur) && guard < 250) {
            if (seenGameNos.indexOf(cur.gameNo) < 0) seenGameNos.push(cur.gameNo);
            cur = apiStepMatch(cur.matchId);
            guard++;
          }
          if (seenGameNos.indexOf(cur.gameNo) < 0) seenGameNos.push(cur.gameNo);
          return {
            seenGameNos: seenGameNos,
            matchType: cur.matchType,
            gameNo: cur.gameNo,
            status: cur.status,
            seriesSummary: cur.seriesSummary,
            kjfCompatible: cur.kjfCompatible,
            kjf: cur.kjfJson ? JSON.parse(cur.kjfJson) : null
          };
        })()
        """,
    )
    assert two_game_init["seenGameNos"] == [1, 2], f"Expected both games 1 and 2, got {two_game_init['seenGameNos']}"
    assert two_game_init["status"] == "finished"
    assert two_game_init["kjfCompatible"] is True
    assert two_game_init["kjf"]["header"]["matchType"] == "two-game"
    assert len(two_game_init["kjf"]["games"]) == 2
    assert two_game_init["kjf"]["games"][0]["initial"]["first"] == "B"
    assert two_game_init["kjf"]["games"][1]["initial"]["first"] == "W"
    verifier.assert_valid("phase4_initial_two_game", two_game_init["kjf"])
    print(f"[PASS] 準形四 2番勝負 (two-game KJF v1.0): {two_game_init['seriesSummary']}")

    # 3. 通常形四 2番勝負（第2局で黒白入替）
    two_game_std = eval_json(
        v8,
        """
        (function() {
          var parts = apiGetArenaState().participants;
          var cur = apiStartMatch({
            blackId: parts[0].id,
            whiteId: parts[1].id,
            mode: 'standard',
            matchType: 'two-game',
            timeLimitMs: 10000,
            maxPly: 80,
            enableRepetitionDraw: true
          });
          var g1Black = cur.players.black.name;
          var g2Black = null;
          var guard = 0;
          while (MatchRunner.hasMoreAutoWork(cur) && guard < 250) {
            cur = apiStepMatch(cur.matchId);
            if (cur.gameNo === 2 && !g2Black) g2Black = cur.players.black.name;
            guard++;
          }
          return {
            g1Black: g1Black,
            g2Black: g2Black,
            gameNo: cur.gameNo,
            status: cur.status,
            seriesSummary: cur.seriesSummary
          };
        })()
        """,
    )
    assert two_game_std["g1Black"] == "KeishiStrongAI"
    assert two_game_std["g2Black"] == "SampleRandomAI"
    assert two_game_std["gameNo"] == 2 and two_game_std["status"] == "finished"
    print(f"[PASS] 通常形四 2番勝負 (先後入替検証): {two_game_std['seriesSummary']}")

    # 4. 3体総当たりリーグ戦（通常形四 × 2局連続先後入替 = 全3カード6局）＋ Elo レーティング ＋ 回別専用シート検証
    league_out = eval_json(
        v8,
        """
        (function() {
          // 棋譜ログをクリアして純粋なリーグ戦の Elo 計算と「準形四が公式Eloに含まれないこと」を検証
          var ss = SpreadsheetApp.getActiveSpreadsheet();
          var logSh = ss.getSheetByName('3. 棋譜ログ (KJF)');
          logSh.clear();
          ArenaSheets.ensureKjfLogSheet(ss);

          var cur = apiStartTournament({
            mode: 'standard',
            numGames: 2,
            timeLimitMs: 10000,
            maxPly: 60,
            enableRepetitionDraw: true
          });
          var kjfs = [];
          var guard = 0;
          while (MatchRunner.hasMoreAutoWork(cur) && guard < 800) {
            cur = apiStepMatch(cur.matchId);
            if (cur.status === 'finished' && cur.kjfCompatible && cur.kjfJson) {
              kjfs.push({ matchId: cur.matchId, kjf: JSON.parse(cur.kjfJson) });
            }
            guard++;
          }

          var stSh = ss.getSheetByName('4. 成績・順位表');
          var header = stSh.getRange('A3:M3').getValues()[0];
          var standings = stSh.getRange(4, 1, 3, 13).getValues();
          var logCount = logSh.getLastRow() - 1;
          var snapName = cur.tournament ? cur.tournament.snapshotSheetName : null;
          var snapSh = snapName ? ss.getSheetByName(snapName) : null;
          var sheetNamesAfter1 = ss.getSheets().map(function (s) { return s.getName(); });
          var snap2Name = ArenaSheets.createLeagueSnapshotSheet(MatchRunner.loadTournament());
          var sheetNamesAfter2 = ss.getSheets().map(function (s) { return s.getName(); });
          return {
            tournament: cur.tournament,
            kjfs: kjfs,
            logCount: logCount,
            header: header,
            standings: standings,
            snapshotSheetExists: !!snapSh,
            snapshotSheetName: snapName,
            snapshotSheetName2: snap2Name,
            sheetNamesAfter1: sheetNamesAfter1,
            sheetNamesAfter2: sheetNamesAfter2
          };
        })()
        """,
    )

    tour = league_out["tournament"]
    assert tour["status"] == "completed", f"League did not complete: {tour}"
    assert tour["totalFixtures"] == 3 and tour["completedFixtures"] == 3
    assert league_out["logCount"] == 6  # 3 cards x 2 games
    assert league_out["snapshotSheetExists"] is True
    assert re.match(r"^\d{4}_1$", str(league_out["snapshotSheetName"])), f"Unexpected sheet name: {league_out['snapshotSheetName']}"
    assert re.match(r"^\d{4}_2$", str(league_out["snapshotSheetName2"])), f"Unexpected 2nd sheet name: {league_out['snapshotSheetName2']}"
    names2 = league_out["sheetNamesAfter2"]
    st_idx = names2.index("4. 成績・順位表")
    assert names2[st_idx + 1] == league_out["snapshotSheetName"], f"Expected {league_out['snapshotSheetName']} right of 4. 成績・順位表: {names2}"
    assert names2[st_idx + 2] == league_out["snapshotSheetName2"], f"Expected {league_out['snapshotSheetName2']} right of _1: {names2}"

    for idx, item in enumerate(league_out["kjfs"]):
        verifier.assert_valid(f"league_std_{idx + 1}", item["kjf"])

    assert league_out["header"][2] == "実力レート (Elo)"
    assert league_out["header"][7:10] == ["ルール違反", "時間切れ", "通信エラー"]
    standings = league_out["standings"]
    elos = [int(row[2]) for row in standings]
    assert elos == sorted(elos, reverse=True), f"Standings not sorted by Elo desc: {elos}"
    assert abs(sum(elos) - 4500) <= 2, f"Elo sum conservation violated: {elos}"
    assert standings[0][1] == "KeishiStrongAI" and elos[0] > 1500, f"Expected StrongAI #1 with Elo>1500, got {standings}"

    print(
        f"[PASS] 3体総当たりリーグ戦 (3カード6局完走・専用シート {league_out['snapshotSheetName']} 生成) & Elo検証: "
        + ", ".join(f"{r[1]}={r[2]}({r[4]}勝{r[5]}敗{r[6]}分)" for r in standings)
    )

    # 5. リーグ戦の参加者選択（明示 participantIds 指定・重複除去・1体エラー・B3:B4同期・302手動リダイレクト）検証
    sel_out = eval_json(
        v8,
        """
        (function() {
          var parts = apiGetArenaState().participants;
          var ss = SpreadsheetApp.getActiveSpreadsheet();
          var arenaSh = ss.getSheetByName('2. AI 対局場');

          // 5a. 1体のみ選択時は全参加者フォールバックせずエラーになること
          var threwTooFew = false;
          try {
            apiStartTournament({ participantIds: [parts[0].id], mode: 'initial_position', numGames: 2 });
          } catch (e) {
            threwTooFew = String(e.message || e).indexOf('2 体以上') >= 0;
          }

          // 5b. 3体中2体だけ選択（重複ID含む）-> 1カード（C(2,2)=1）のみ編成され、B3:B4が同期されること
          var snap = apiStartTournament({
            participantIds: [parts[1].id, parts[2].id, parts[1].id],
            mode: 'initial_position',
            numGames: 2,
            timeLimitMs: 10000,
            maxPly: 40
          });
          var b3 = String(arenaSh.getRange('B3').getValue());
          var b4 = String(arenaSh.getRange('B4').getValue());

          // 5c. 302手動リダイレクト（POST -> 302 Location -> GET）の動作検証
          var origFetch = UrlFetchApp.fetch;
          var calls = [];
          UrlFetchApp.fetch = function(url, opts) {
            calls.push({ url: url, method: opts.method, followRedirects: opts.followRedirects });
            if (url === 'https://script.google.com/macros/s/REDIRECT_TEST/exec') {
              return {
                getResponseCode: function() { return 302; },
                getHeaders: function() { return { Location: 'https://script.googleusercontent.com/macros/echo?k=1' }; },
                getContentText: function() { return ''; }
              };
            }
            return {
              getResponseCode: function() { return 200; },
              getHeaders: function() { return {}; },
              getContentText: function() { return JSON.stringify({ ok: true, name: 'RedirectBot' }); }
            };
          };
          var pingRes = MatchRunner.pingPushAi('https://script.google.com/macros/s/REDIRECT_TEST/exec');
          UrlFetchApp.fetch = origFetch;

          return {
            threwTooFew: threwTooFew,
            totalFixtures: snap.tournament.totalFixtures,
            p1Name: snap.tournament.fixtures[0].p1Name,
            p2Name: snap.tournament.fixtures[0].p2Name,
            b3: b3,
            b4: b4,
            expectedP1: parts[1].name,
            expectedP2: parts[2].name,
            pingOk: pingRes.ok && pingRes.profile && pingRes.profile.name === 'RedirectBot',
            redirectCalls: calls
          };
        })()
        """,
    )
    assert sel_out["threwTooFew"] is True, f"Expected error for <2 selected participants: {sel_out}"
    assert sel_out["totalFixtures"] == 1, f"Expected 1 fixture for 2 selected AIs, got {sel_out}"
    assert sel_out["p1Name"] == sel_out["expectedP1"] and sel_out["p2Name"] == sel_out["expectedP2"]
    assert sel_out["b3"] == sel_out["expectedP1"] and sel_out["b4"] == sel_out["expectedP2"], f"B3:B4 not synced: {sel_out}"
    assert sel_out["pingOk"] is True
    assert len(sel_out["redirectCalls"]) == 2
    assert sel_out["redirectCalls"][0]["method"] == "post" and sel_out["redirectCalls"][0]["followRedirects"] is False
    assert sel_out["redirectCalls"][1]["method"] == "get"
    print("[PASS] リーグ戦参加者選択（指定2体のみ1カード・1体エラー拒否・B3:B4同期・302手動リダイレクト）検証")

    cli_count = verifier.run_cli_batch()
    print(f"[PASS] Official tools/kjf_validate.py CLI passed on all {cli_count} Phase 4 two-game KJF v1.0 files (0 errors)")


def main() -> int:
    print("=== Keishi AI Arena Phase 4 Verification ===")
    test_phase4_two_game_and_round_robin_and_elo()
    print("=== ALL PHASE 4 CHECKS PASSED 100% ===")
    return 0


if __name__ == "__main__":
    sys.exit(main())
