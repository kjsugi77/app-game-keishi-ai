#!/usr/bin/env python3
"""
1811番手勝負（全・公平対称初期配置）独立検証スイート

検証項目:
  1. webkc-super-ultra/InitialPosition1811.csv の全 1,811 件がWebKC kifu.js形式準拠
  2. gas-arena/JudgeEngine.gs の getOpening1811(1..1811) が CSV 全 1,811 件と 100% 一致
  3. 全 1,811 件について:
     - 初期正方形 0 件
     - 16対称（D4 × 黒白入替）重複 0 件
     - 全件が公平対称（180°点対称 / 左右反転 / 上下反転 / 対角反転のいずれか）
     - 黒先手・白先手のどちらにも 1〜3 手以内（1/3/5プライ）の強制勝ちが 0 件
  4. gas-arena MatchRunner / apiStartMatch で openingNo: 423 指定時に
     第1局・第2局（先後入替 two-game）ともに #423 を使い、公式 KJF v1.0 検証を通過すること
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CSV_PATH = ROOT / "webkc-super-ultra" / "InitialPosition1811.csv"

sys.path.insert(0, str(ROOT / "tests"))
from verify_arena_e2e import build_e2e_v8  # type: ignore  # noqa: E402
from verify_rules_and_kjf import KjfOfficialVerifier, eval_json  # type: ignore  # noqa: E402


def parse_csv_1811() -> list[tuple[list[list[int]], list[list[int]]]]:
    raw_lines = CSV_PATH.read_text(encoding="utf-8").splitlines()
    # Allow trailing newline producing last empty string
    non_empty = [l.strip() for l in raw_lines if l.strip()]
    assert len(non_empty) == 1811 * 2, f"Expected 3622 non-empty lines, got {len(non_empty)}"
    assert len(raw_lines) >= 1811 * 3 - 1, f"Expected kifu.js blank separators, got {len(raw_lines)} lines"

    out = []
    for i in range(1811):
        b_line = raw_lines[i * 3].strip()
        w_line = raw_lines[i * 3 + 1].strip()
        assert b_line.startswith("B") and w_line.startswith("W"), f"Bad line format at #{i + 1}: {b_line} / {w_line}"
        b_coords = [[int(tok[1]) - 1, int(tok[0]) - 1] for tok in b_line[1:].split(",")]
        w_coords = [[int(tok[1]) - 1, int(tok[0]) - 1] for tok in w_line[1:].split(",")]
        assert len(b_coords) == 4 and len(w_coords) == 4
        out.append((b_coords, w_coords))
    return out


def main() -> int:
    print("=== 1811番手勝負 Verification ===")
    csv_openings = parse_csv_1811()
    assert len(csv_openings) == 1811
    print("[PASS] InitialPosition1811.csv format check (1,811 openings, 5,433 lines)")

    v8 = build_e2e_v8()
    verifier = KjfOfficialVerifier(v8)

    # 1. Parity & mathematical invariants across ALL 1,811 openings inside V8 JudgeEngine
    v8.eval("var __csv1811 = " + json.dumps(csv_openings) + ";")
    check = eval_json(
        v8,
        """
        (function() {
          if (JudgeEngine.OPENINGS_1811_COUNT !== 1811) {
            return { ok: false, err: 'OPENINGS_1811_COUNT != 1811' };
          }
          var BIT = [];
          for (var i = 0; i < 25; i++) BIT.push(1 << i);
          var D4 = [];
          for (var fx = 0; fx < 2; fx++) {
            for (var rot = 0; rot < 4; rot++) {
              var map = [];
              for (var y = 0; y < 5; y++) {
                for (var x = 0; x < 5; x++) {
                  var nx = fx ? 4 - x : x, ny = y;
                  for (var r = 0; r < rot; r++) { var t = nx; nx = 4 - ny; ny = t; }
                  map[y * 5 + x] = ny * 5 + nx;
                }
              }
              D4.push(map);
            }
          }
          function tMask(mask, map) {
            var out = 0;
            for (var p = 0; p < 25; p++) if (mask & BIT[p]) out |= BIT[map[p]];
            return out;
          }
          function coordsToMask(arr) {
            var m = 0;
            for (var i = 0; i < arr.length; i++) m |= BIT[arr[i][0] * 5 + arr[i][1]];
            return m;
          }
          function canon16(b, w) {
            var a = 0x7fffffff, bb = 0x7fffffff;
            for (var i = 0; i < 8; i++) {
              var tb = tMask(b, D4[i]), tw = tMask(w, D4[i]);
              if (tb < a || (tb === a && tw < bb)) { a = tb; bb = tw; }
              if (tw < a || (tw === a && tb < bb)) { a = tw; bb = tb; }
            }
            return a + ':' + bb;
          }
          // Any non-identity D4 transform swapping B <-> W proves fair symmetry!
          function isFairSymmetric(b, w) {
            for (var i = 1; i < 8; i++) {
              if (tMask(b, D4[i]) === w && tMask(w, D4[i]) === b) return true;
            }
            return false;
          }

          var seen = {};
          var parityMismatch = 0, initSq = 0, dupSym = 0, notFair = 0, forced3 = 0;
          for (var k = 1; k <= 1811; k++) {
            var op = JudgeEngine.getOpening1811(k);
            var csv = __csv1811[k - 1];
            if (JSON.stringify(op.black) !== JSON.stringify(csv[0]) ||
                JSON.stringify(op.white) !== JSON.stringify(csv[1])) {
              parityMismatch++;
            }
            if (JudgeEngine.checkSquare(op.black).isSquare || JudgeEngine.checkSquare(op.white).isSquare) {
              initSq++;
            }
            var bm = coordsToMask(op.black);
            var wm = coordsToMask(op.white);
            if (!isFairSymmetric(bm, wm)) notFair++;
            var key = canon16(bm, wm);
            if (seen[key]) dupSym++;
            seen[key] = 1;
            if (JudgeEngine.hasForcedWinWithinPlies(bm, wm, 5) ||
                JudgeEngine.hasForcedWinWithinPlies(wm, bm, 5)) {
              forced3++;
            }
          }
          var badErr = false;
          try { JudgeEngine.getOpening1811(0); } catch (e) { badErr = true; }
          var badErr2 = false;
          try { JudgeEngine.getOpening1811(1812); } catch (e) { badErr2 = true; }
          return {
            ok: true,
            parityMismatch: parityMismatch,
            initSq: initSq,
            notFair: notFair,
            dupSym: dupSym,
            forced3: forced3,
            uniqueCount: Object.keys(seen).length,
            boundsCheckOk: badErr && badErr2
          };
        })()
        """,
    )
    assert check["ok"] is True
    assert check["parityMismatch"] == 0, f"CSV/JudgeEngine mismatch: {check}"
    assert check["initSq"] == 0, f"Initial square found: {check}"
    assert check["notFair"] == 0, f"Non-fair-symmetric opening found: {check}"
    assert check["dupSym"] == 0 and check["uniqueCount"] == 1811, f"Symmetry duplicates: {check}"
    assert check["forced3"] == 0, f"Forced 1-3 move win found: {check}"
    assert check["boundsCheckOk"] is True, f"Bounds check failed: {check}"
    print("[PASS] ALL 1,811 openings verified: 100% CSV==JudgeEngine parity, 0 initSq, 0 non-symmetric, 0 16-sym dups, 0 forced 1-3 move wins!")

    # 2. MatchRunner integration with explicit openingNo: 423 (two-game swapped pair -> KJF v1.0 valid)
    match_out = eval_json(
        v8,
        """
        (function() {
          setupArenaSheets();
          var r1 = registerParticipantByUrl('https://script.google.com/macros/s/MOCK_STRONG/exec');
          var r2 = registerParticipantByUrl('https://script.google.com/macros/s/MOCK_RANDOM/exec');
          var op423 = JudgeEngine.getOpening1811(423);
          var cur = apiStartMatch({
            blackId: r1.participant.id,
            whiteId: r2.participant.id,
            mode: 'initial_position',
            openingNo: 423,
            numGames: 2,
            timeLimitMs: 10000,
            maxPly: 60,
            enableRepetitionDraw: true
          });
          var g1No = cur.openingNo;
          var g1Pieces = cur.pieces;
          var g2No = null;
          var g2Pieces = null;
          var guard = 0;
          while (MatchRunner.hasMoreAutoWork(cur) && guard < 220) {
            cur = apiStepMatch(cur.matchId);
            if (cur.gameNo === 2 && g2No === null) {
              g2No = cur.openingNo;
              g2Pieces = cur.pieces;
            }
            guard++;
          }
          return {
            expected: op423,
            g1No: g1No,
            g1Pieces: g1Pieces,
            g2No: g2No,
            g2Pieces: g2Pieces,
            status: cur.status,
            kjfCompatible: cur.kjfCompatible,
            kjf: cur.kjfJson ? JSON.parse(cur.kjfJson) : null
          };
        })()
        """,
    )
    assert match_out["g1No"] == 423 and match_out["g2No"] == 423
    assert match_out["g1Pieces"]["black"] == match_out["expected"]["black"]
    assert match_out["g1Pieces"]["white"] == match_out["expected"]["white"]
    assert match_out["status"] == "finished" and match_out["kjfCompatible"] is True
    verifier.assert_valid("opening_1811_no423_two_game", match_out["kjf"])
    verifier.run_cli_batch()
    print("[PASS] apiStartMatch(openingNo=423) two-game swapped pair & official KJF v1.0 CLI verified!")
    print("=== ALL 1811 OPENINGS CHECKS PASSED 100% ===")
    return 0


if __name__ == "__main__":
    sys.exit(main())
