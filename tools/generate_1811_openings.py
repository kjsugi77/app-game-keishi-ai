#!/usr/bin/env python3
"""
形四（準形四）— 「1811番手勝負」初期配置データセット生成スクリプト

定義（数学的厳密列挙）:
  1. 5×5盤面上で黒4コマと白4コマが完全対等（公平対称）となる3系統の和集合:
     - 点対称（180°回転: (x,y) <-> (4-x,4-y)）
     - 線対称・左右反転（(x,y) <-> (4-x,y)）
     - 線対称・対角反転（(x,y) <-> (y,x)）
  2. 16対称（D4の回転・反転8通り × 黒白入替2通り）で重複排除
  3. 初期正方形（黒または白がすでに正方形）を除外
  4. 黒先手・白先手のどちらから始めても、1手・2手・3手以内（1/3/5プライ）の
     防ぎようがない必勝手順（うろちょろ禁止考慮）が存在する配置を除外
  5. 正確に 1,811 種類をカノニカルソート後、再現可能な決定的シャッフル
     （LCG Fisher-Yates, seed=20261811）で番号付けして出力

出力:
  - webkc-super-ultra/InitialPosition1811.csv（WebKC kifu.js 互換形式）
  - gas-arena/JudgeEngine.gs 用のコンパクトHEX文字列（1件14文字 × 1,811 = 25,354文字）
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

from py_mini_racer import MiniRacer

ROOT = Path(__file__).resolve().parent.parent
CSV_OUT = ROOT / "webkc-super-ultra" / "InitialPosition1811.csv"
HEX_OUT = ROOT / "tools" / "openings_1811.hex"

EXPECTED_COUNT = 1811
SHUFFLE_SEED = 20261811

ENUM_JS = r"""
(function () {
  var BIT = new Int32Array(25);
  var ADJ = new Int32Array(25);
  var SQUARES = new Int32Array(50);
  var sqCnt = 0;

  for (var i = 0; i < 25; i++) BIT[i] = 1 << i;
  for (var y = 0; y < 5; y++) {
    for (var x = 0; x < 5; x++) {
      var m = 0;
      for (var dy = -1; dy <= 1; dy++) {
        for (var dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          var nx = x + dx, ny = y + dy;
          if (nx >= 0 && nx < 5 && ny >= 0 && ny < 5) {
            m |= 1 << (ny * 5 + nx);
          }
        }
      }
      ADJ[y * 5 + x] = m;
    }
  }

  var sqSeen = {};
  for (var y0 = 0; y0 < 5; y0++) {
    for (var x0 = 0; x0 < 5; x0++) {
      for (var d1 = 0; d1 < 5; d1++) {
        for (var d2 = 0; d2 < 5; d2++) {
          if (!d1 && !d2) continue;
          var pts = [
            [x0, y0],
            [x0 + d1, y0 + d2],
            [x0 + d1 - d2, y0 + d2 + d1],
            [x0 - d2, y0 + d1]
          ];
          var ok = true, sm = 0;
          for (var k = 0; k < 4; k++) {
            if (pts[k][0] < 0 || pts[k][0] >= 5 || pts[k][1] < 0 || pts[k][1] >= 5) {
              ok = false;
              break;
            }
            sm |= 1 << (pts[k][1] * 5 + pts[k][0]);
          }
          if (ok && !sqSeen[sm]) {
            sqSeen[sm] = 1;
            SQUARES[sqCnt++] = sm;
          }
        }
      }
    }
  }

  var SQ_SET = {};
  for (var sIdx = 0; sIdx < sqCnt; sIdx++) SQ_SET[SQUARES[sIdx]] = 1;

  function ctz(v) { return 31 - Math.clz32(v & -v); }

  var D4 = [];
  for (var fx = 0; fx < 2; fx++) {
    for (var rot = 0; rot < 4; rot++) {
      var map = new Int32Array(25);
      for (var yy = 0; yy < 5; yy++) {
        for (var xx = 0; xx < 5; xx++) {
          var nx2 = fx ? 4 - xx : xx;
          var ny2 = yy;
          for (var r = 0; r < rot; r++) {
            var tmp = nx2;
            nx2 = 4 - ny2;
            ny2 = tmp;
          }
          map[yy * 5 + xx] = ny2 * 5 + nx2;
        }
      }
      D4.push(map);
    }
  }

  function transformMask(mask, map) {
    var out = 0, s = mask;
    while (s) {
      var p = ctz(s);
      s &= s - 1;
      out |= BIT[map[p]];
    }
    return out;
  }

  function canon16Pair(b, w) {
    var bestA = 0x7fffffff;
    var bestB = 0x7fffffff;
    for (var i = 0; i < 8; i++) {
      var tb = transformMask(b, D4[i]);
      var tw = transformMask(w, D4[i]);
      if (tb < bestA || (tb === bestA && tw < bestB)) {
        bestA = tb;
        bestB = tw;
      }
      if (tw < bestA || (tw === bestA && tb < bestB)) {
        bestA = tw;
        bestB = tb;
      }
    }
    return [bestA, bestB];
  }

  function canWin(my, opp, myBan, oppBan, pliesLeft) {
    var occ = my | opp;
    var s = my;
    while (s) {
      var f = ctz(s); s &= s - 1;
      var tm = ADJ[f] & ~occ;
      var fb = my ^ BIT[f];
      while (tm) {
        var t = ctz(tm); tm &= tm - 1;
        if (((f << 5) | t) === myBan) continue;
        if (SQ_SET[fb | BIT[t]]) return true;
      }
    }
    if (pliesLeft <= 1) return false;
    s = my;
    while (s) {
      var f2 = ctz(s); s &= s - 1;
      var tm2 = ADJ[f2] & ~occ;
      var fb2 = my ^ BIT[f2];
      while (tm2) {
        var t2 = ctz(tm2); tm2 &= tm2 - 1;
        if (((f2 << 5) | t2) === myBan) continue;
        if (!canSurvive(opp, fb2 | BIT[t2], oppBan, (t2 << 5) | f2, pliesLeft - 1)) return true;
      }
    }
    return false;
  }

  function canSurvive(def, att, defBan, attBan, pliesLeft) {
    var occ = def | att;
    var s = def;
    var hasMove = false;
    while (s) {
      var f = ctz(s); s &= s - 1;
      var tm = ADJ[f] & ~occ;
      var fb = def ^ BIT[f];
      while (tm) {
        var t = ctz(tm); tm &= tm - 1;
        if (((f << 5) | t) === defBan) continue;
        hasMove = true;
        if (SQ_SET[fb | BIT[t]]) return true;
      }
    }
    if (!hasMove) return false;
    s = def;
    while (s) {
      var f2 = ctz(s); s &= s - 1;
      var tm2 = ADJ[f2] & ~occ;
      var fb2 = def ^ BIT[f2];
      while (tm2) {
        var t2 = ctz(tm2); tm2 &= tm2 - 1;
        if (((f2 << 5) | t2) === defBan) continue;
        if (!canWin(att, fb2 | BIT[t2], attBan, (t2 << 5) | f2, pliesLeft - 1)) return true;
      }
    }
    return false;
  }

  function collectPairs(pairFn) {
    var used = {}, res = [];
    for (var i = 0; i < 25; i++) {
      var j = pairFn(i);
      if (i === j || used[i] || used[j]) continue;
      used[i] = used[j] = 1;
      res.push([i, j]);
    }
    return res;
  }

  var families = [
    collectPairs(function (i) { var x = i % 5, y = (i / 5) | 0; return (4 - y) * 5 + (4 - x); }), // rot180
    collectPairs(function (i) { var x = i % 5, y = (i / 5) | 0; return y * 5 + (4 - x); }),       // mirror X
    collectPairs(function (i) { var x = i % 5, y = (i / 5) | 0; return x * 5 + y; })              // diag
  ];

  var seen = {};
  var list = [];
  for (var fi = 0; fi < families.length; fi++) {
    var pairs = families[fi];
    var n = pairs.length;
    for (var a = 0; a < n; a++) {
      for (var b = a + 1; b < n; b++) {
        for (var c = b + 1; c < n; c++) {
          for (var d = c + 1; d < n; d++) {
            var ps = [pairs[a], pairs[b], pairs[c], pairs[d]];
            for (var bits = 0; bits < 16; bits++) {
              var bm = 0, wm = 0;
              for (var k = 0; k < 4; k++) {
                if ((bits >> k) & 1) {
                  bm |= BIT[ps[k][0]];
                  wm |= BIT[ps[k][1]];
                } else {
                  bm |= BIT[ps[k][1]];
                  wm |= BIT[ps[k][0]];
                }
              }
              var canon = canon16Pair(bm, wm);
              var key = canon[0] + ':' + canon[1];
              if (seen[key]) continue;
              seen[key] = 1;
              if (SQ_SET[canon[0]] || SQ_SET[canon[1]]) continue;
              if (canWin(canon[0], canon[1], -1, -1, 5) || canWin(canon[1], canon[0], -1, -1, 5)) continue;
              list.push(canon);
            }
          }
        }
      }
    }
  }

  list.sort(function (p, q) {
    return p[0] !== q[0] ? p[0] - q[0] : p[1] - q[1];
  });
  return JSON.stringify(list);
})();
"""


def mask_to_kjf_tokens(mask: int) -> list[str]:
    tokens = []
    for bit in range(25):
        if (mask >> bit) & 1:
            row = bit // 5
            col = bit % 5
            tokens.append(f"{col + 1}{row + 1}")
    return tokens


def main() -> int:
    v8 = MiniRacer()
    openings = json.loads(v8.eval(ENUM_JS))
    if len(openings) != EXPECTED_COUNT:
        raise RuntimeError(f"Expected {EXPECTED_COUNT} openings, got {len(openings)}")

    # Deterministic LCG Fisher-Yates shuffle (exact same formula as plan)
    seed = SHUFFLE_SEED
    for i in range(len(openings) - 1, 0, -1):
        seed = (seed * 1664525 + 1013904223) & 0xFFFFFFFF
        j = seed % (i + 1)
        openings[i], openings[j] = openings[j], openings[i]

    # Write WebKC kifu.js-compatible CSV (3 lines per opening: B..., W..., blank)
    csv_lines: list[str] = []
    hex_parts: list[str] = []
    for b_mask, w_mask in openings:
        b_toks = mask_to_kjf_tokens(b_mask)
        w_toks = mask_to_kjf_tokens(w_mask)
        assert len(b_toks) == 4 and len(w_toks) == 4
        csv_lines.append("B" + ",".join(b_toks))
        csv_lines.append("W" + ",".join(w_toks))
        csv_lines.append("")
        hex_parts.append(f"{b_mask:07x}{w_mask:07x}")

    CSV_OUT.write_text("\n".join(csv_lines) + "\n", encoding="utf-8", newline="\n")
    hex_str = "".join(hex_parts)
    assert len(hex_str) == EXPECTED_COUNT * 14
    HEX_OUT.write_text(hex_str, encoding="utf-8")

    print(f"Generated {len(openings)} exact fair-symmetric openings.")
    print(f"  CSV: {CSV_OUT} ({CSV_OUT.stat().st_size:,} bytes, {len(csv_lines)} lines)")
    print(f"  HEX: {HEX_OUT} ({len(hex_str):,} chars = {len(openings)} x 14)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
