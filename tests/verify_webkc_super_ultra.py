#!/usr/bin/env python3
"""
WebKC + 超超むず (webkc-super-ultra/) 自動検証スイート

検証項目:
  1. 必須ファイル・MIT LICENSE・相対参照アセット・alert/confirm/prompt 非使用の静的検証
  2. webkc_js_runtime.js の Board.is_square が全 50 正方形に完全一致（ランダム 2,000 件で誤検知 0）
  3. DaiPunch.check が即勝利移動先を検出し、うろちょろ禁止手を除外すること
  4. Move.from_u32 / to_u32（符号なし 0xFFFFFFFF 含む）＆ Position.none / Move.none 往復検証
  5. SuperUltraKeishiEngine.chooseMoveForWebKC の last_move デコード・うろちょろ禁止回避・傾斜正方形必勝・合法手検証
  6. InitialPosition.csv #1 で SuperUltra (120ms) vs WebKC JS Runtime Lv.5 の先後入替 2 局（全手合法・反則 0・正常決着）
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

from py_mini_racer import MiniRacer

ROOT = Path(__file__).resolve().parent.parent
WEBKC_DIR = ROOT / "webkc-super-ultra"


def strip_esm_exports(code: str) -> str:
    code = re.sub(r"^\s*export\s+default\s+", "", code, flags=re.MULTILINE)
    code = re.sub(r"^\s*export\s+(?=(class|function|const|let|var)\b)", "", code, flags=re.MULTILINE)
    return code


def eval_json(v8: MiniRacer, expr: str):
    return json.loads(v8.eval("JSON.stringify(" + expr + ")"))


def test_static_integrity() -> None:
    required = [
        "LICENSE",
        "Cargo.toml",
        "Cargo.lock",
        "InitialPosition.csv",
        "InitialPosition1811.csv",
        "index.html",
        "kifu.js",
        "webkc.css",
        "webkc.js",
        "worker.js",
        "super_ultra_engine.js",
        "webkc_js_runtime.js",
        "runtime_loader.js",
        "dist.sh",
        "README.md",
        "src/board.rs",
        "src/engine.rs",
        "src/lib.rs",
        "css/bootstrap.min.css",
        "lib/bootstrap.bundle.min.js",
    ]
    missing = [p for p in required if not (WEBKC_DIR / p).is_file()]
    assert not missing, f"Missing files in webkc-super-ultra/: {missing}"

    lic = (WEBKC_DIR / "LICENSE").read_text(encoding="utf-8")
    assert "Bizan Nishimura" in lic and "MIT License" in lic, "MIT License copyright missing"

    for fname in ("index.html", "webkc.js", "worker.js"):
        txt = (WEBKC_DIR / fname).read_text(encoding="utf-8")
        assert not re.search(r"\b(alert|confirm|prompt)\s*\(", txt), f"Forbidden dialog call in {fname}"

    html = (WEBKC_DIR / "index.html").read_text(encoding="utf-8")
    assert 'value="super_ultra" selected' in html, "super_ultra must be default selected in index.html"
    assert 'value="1811" selected' in html, "1811番手勝負 must be default selected in index.html"
    assert "inputGameNum1811" in html, "inputGameNum1811 missing in index.html"
    assert "textThinkInfo" in html, "textThinkInfo display element missing in index.html"

    # Verify relative script/link href/src references exist
    for m in re.finditer(r'(?:src|href)="([^"]+)"', html):
        ref = m.group(1)
        if not ref.startswith(("http://", "https://", "#")):
            assert (WEBKC_DIR / ref).is_file(), f"Broken asset reference in index.html: {ref}"

    # Ensure no BigInt numeric literals (e.g. 13n) crept in
    for js_file in ("super_ultra_engine.js", "webkc_js_runtime.js", "runtime_loader.js", "worker.js", "webkc.js"):
        txt = (WEBKC_DIR / js_file).read_text(encoding="utf-8")
        assert not re.search(r"\b\d+n\b|\b0x[0-9a-fA-F]+n\b", txt), f"BigInt literal found in {js_file}"

    dist_sh = (WEBKC_DIR / "dist.sh").read_text(encoding="utf-8")
    for name in ("super_ultra_engine.js", "webkc_js_runtime.js", "runtime_loader.js", "InitialPosition1811.csv", "LICENSE"):
        assert name in dist_sh, f"{name} missing in dist.sh"

    print("[PASS] Static integrity, MIT LICENSE, asset references & dist.sh check")


def build_v8() -> MiniRacer:
    v8 = MiniRacer()
    js_rt = strip_esm_exports((WEBKC_DIR / "webkc_js_runtime.js").read_text(encoding="utf-8"))
    su_src = strip_esm_exports((WEBKC_DIR / "super_ultra_engine.js").read_text(encoding="utf-8"))

    v8.eval(
        "var __WebKCRT = (function() {\n"
        + js_rt
        + "\nreturn { Position: Position, Move: Move, Board: Board, DaiPunch: DaiPunch, Engine: Engine, init: init };\n})();"
    )
    v8.eval(
        "var __SuperUltra = (function() {\n"
        + su_src
        + "\nreturn SuperUltraKeishiEngine;\n})();"
    )
    return v8


def test_runtime_and_engine() -> None:
    v8 = build_v8()

    # 1. All 50 squares + 2,000 random 4-stone masks
    sq_check = eval_json(
        v8,
        """
        (function() {
          var b = new __WebKCRT.Board();
          var seen = {};
          var squares = [];
          for (var y0 = 0; y0 < 5; y0++) {
            for (var x0 = 0; x0 < 5; x0++) {
              for (var d1 = 0; d1 < 5; d1++) {
                for (var d2 = 0; d2 < 5; d2++) {
                  if (d1 === 0 && d2 === 0) continue;
                  var pts = [
                    [x0, y0],
                    [x0 + d1, y0 + d2],
                    [x0 + d1 - d2, y0 + d2 + d1],
                    [x0 - d2, y0 + d1]
                  ];
                  var ok = true, mask = 0;
                  for (var p = 0; p < 4; p++) {
                    if (pts[p][0] < 0 || pts[p][0] >= 5 || pts[p][1] < 0 || pts[p][1] >= 5) { ok = false; break; }
                    mask |= 1 << (pts[p][0] + pts[p][1] * 5);
                  }
                  if (ok && !seen[mask]) { seen[mask] = true; squares.push(mask); }
                }
              }
            }
          }
          var matched = 0;
          for (var i = 0; i < squares.length; i++) {
            b.reset_with(squares[i], 0);
            if (b.is_square(0)) matched++;
          }
          var seed = 123456789;
          function rng() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed; }
          var falsePos = 0;
          for (var t = 0; t < 2000; t++) {
            var picks = {};
            var cnt = 0, m = 0;
            while (cnt < 4) {
              var c = rng() % 25;
              if (!picks[c]) { picks[c] = true; m |= 1 << c; cnt++; }
            }
            if (!seen[m]) {
              b.reset_with(m, 0);
              if (b.is_square(0)) falsePos++;
            }
          }
          return { total: squares.length, matched: matched, falsePos: falsePos };
        })()
        """,
    )
    assert sq_check == {"total": 50, "matched": 50, "falsePos": 0}, f"Square mismatch: {sq_check}"
    print("[PASS] webkc_js_runtime.Board.is_square: 50/50 exact, 0 false positives in 2,000 masks")

    # 2. Move u32 roundtrip & Move.none / Position.none
    rt_check = eval_json(
        v8,
        """
        (function() {
          var noneP = __WebKCRT.Position.none();
          var noneM = __WebKCRT.Move.none();
          var noneU32 = noneM.to_u32();
          var noneFromU32 = __WebKCRT.Move.from_u32(noneU32);
          var mv = new __WebKCRT.Move(new __WebKCRT.Position(4, 3), new __WebKCRT.Position(3, 2));
          var u = mv.to_u32();
          var mv2 = __WebKCRT.Move.from_u32(u);
          var dec = __SuperUltra.decodeWebKcLastMove(u);
          var decNone = __SuperUltra.decodeWebKcLastMove(noneU32);
          var expectedEnc = (3 * 5 + 4) * 25 + (2 * 5 + 3);
          return {
            noneU32: noneU32,
            noneSame: noneFromU32 === noneM,
            posNoneOk: noneP.x === 255 && noneP.y === 255,
            roundtripOk: mv2.from.x === 4 && mv2.from.y === 3 && mv2.to.x === 3 && mv2.to.y === 2,
            decOk: dec === expectedEnc,
            decNoneOk: decNone === -1
          };
        })()
        """,
    )
    assert rt_check["noneU32"] == 0xFFFFFFFF and rt_check["noneSame"] is True
    assert rt_check["posNoneOk"] is True and rt_check["roundtripOk"] is True
    assert rt_check["decOk"] is True and rt_check["decNoneOk"] is True
    print("[PASS] Move.to_u32 / from_u32 / none() & SuperUltra decodeWebKcLastMove roundtrip")

    # 3. DaiPunch & tilted win & forbiddenReturn avoidance
    tactics = eval_json(
        v8,
        """
        (function() {
          // Tilted square (桂四): (1,0), (3,1), (2,3), (0,2). Place stone at (0,3) so (0,3)->(0,2) wins!
          var b = new __WebKCRT.Board();
          b.set_stone(1, 0, 0);
          b.set_stone(3, 1, 0);
          b.set_stone(2, 3, 0);
          b.set_stone(0, 3, 0);
          b.set_stone(4, 0, 1);
          b.set_stone(4, 1, 1);
          b.set_stone(4, 2, 1);
          b.set_stone(4, 3, 1);
          b.turn = 0;

          // Case A: no forbidden return -> DaiPunch marks (0,2), SuperUltra picks (0,3)->(0,2)
          var dp = new __WebKCRT.DaiPunch();
          dp.check(b);
          var dpWinMarked = dp.get_stone(0, 2) === 0;
          var resA = __SuperUltra.chooseMoveForWebKC({
            black_stones: b.black_stones,
            white_stones: b.white_stones,
            last_move_b: b.last_move_b.to_u32(),
            last_move_w: b.last_move_w.to_u32(),
            turn: b.turn
          }, { budgetMs: 200 });
          var mvA = __WebKCRT.Move.from_u32(resA.move_u32);
          var pickedWin = mvA.from.x === 0 && mvA.from.y === 3 && mvA.to.x === 0 && mvA.to.y === 2;

          // Case B: last_move_b was (0,2)->(0,3), so returning (0,3)->(0,2) is FORBIDDEN!
          b.last_move_b = new __WebKCRT.Move(new __WebKCRT.Position(0, 2), new __WebKCRT.Position(0, 3));
          dp.check(b);
          var dpForbiddenExcluded = dp.get_stone(0, 2) === -1;
          var resB = __SuperUltra.chooseMoveForWebKC({
            black_stones: b.black_stones,
            white_stones: b.white_stones,
            last_move_b: b.last_move_b.to_u32(),
            last_move_w: b.last_move_w.to_u32(),
            turn: b.turn
          }, { budgetMs: 200 });
          var mvB = __WebKCRT.Move.from_u32(resB.move_u32);
          var avoidedForbidden = !(mvB.from.x === 0 && mvB.from.y === 3 && mvB.to.x === 0 && mvB.to.y === 2);
          var legalB = b.is_available_move(mvB.from, mvB.to);

          return {
            dpWinMarked: dpWinMarked,
            pickedWin: pickedWin,
            dpForbiddenExcluded: dpForbiddenExcluded,
            avoidedForbidden: avoidedForbidden,
            legalB: legalB,
            commentA: resA.comment
          };
        })()
        """,
    )
    assert all(tactics[k] is True for k in ("dpWinMarked", "pickedWin", "dpForbiddenExcluded", "avoidedForbidden", "legalB")), f"Tactics failed: {tactics}"
    print(f"[PASS] DaiPunch + tilted win + forbiddenReturn avoidance ({tactics['commentA']})")

    # 4. Play 2 full games (swapped sides) on InitialPosition.csv #1
    csv_lines = [l.strip() for l in (WEBKC_DIR / "InitialPosition.csv").read_text(encoding="utf-8").splitlines() if l.strip()]
    b_tokens = csv_lines[0][1:].split(",")
    w_tokens = csv_lines[1][1:].split(",")
    b_mask = sum(1 << ((int(t[1]) - 1) * 5 + (int(t[0]) - 1)) for t in b_tokens)
    w_mask = sum(1 << ((int(t[1]) - 1) * 5 + (int(t[0]) - 1)) for t in w_tokens)

    match_out = eval_json(
        v8,
        f"""
        (function() {{
          var eng = new __WebKCRT.Engine();
          var results = [];
          for (var side = 0; side < 2; side++) {{
            __SuperUltra.clearTT();
            var b = new __WebKCRT.Board();
            b.reset_with({b_mask}, {w_mask});
            b.turn = 0;
            var winner = -1;
            var illegal = 0;
            var ply = 0;
            while (ply < 160) {{
              var isSuper = (b.turn === side);
              var mv;
              if (isSuper) {{
                var res = __SuperUltra.chooseMoveForWebKC({{
                  black_stones: b.black_stones,
                  white_stones: b.white_stones,
                  last_move_b: b.last_move_b.to_u32(),
                  last_move_w: b.last_move_w.to_u32(),
                  turn: b.turn
                }}, {{ budgetMs: 120 }});
                mv = __WebKCRT.Move.from_u32(res.move_u32);
              }} else {{
                mv = eng.get_next_move(b, 5, b.turn);
              }}
              if (!b.is_available_move(mv.from, mv.to)) {{ illegal++; break; }}
              var mover = b.turn;
              b.do_move(mv);
              ply++;
              if (b.is_square(mover)) {{ winner = mover; break; }}
            }}
            results.push({{
              superSide: side === 0 ? 'black' : 'white',
              winner: winner === -1 ? 'draw' : (winner === side ? 'super_ultra' : 'webkc_lv5'),
              ply: ply,
              illegal: illegal
            }});
          }}
          return results;
        }})()
        """,
    )
    for r in match_out:
        assert r["illegal"] == 0, f"Illegal move in {r}"
        assert r["ply"] > 0, f"Game did not progress: {r}"
    print(f"[PASS] 2 full games on InitialPosition.csv #1 (0 illegal moves): {match_out}")


def main() -> int:
    print("=== WebKC + SuperUltra Verification ===")
    test_static_integrity()
    test_runtime_and_engine()
    print("=== ALL WEBKC + SUPER ULTRA CHECKS PASSED 100% ===")
    return 0


if __name__ == "__main__":
    sys.exit(main())
