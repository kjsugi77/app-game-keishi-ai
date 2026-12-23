/**
 * WebKC + 超超むず (KjSugi77) - SuperUltraKeishiEngine (ES Module)
 *
 * ai-templates/gas-super-ultra-ai/Code.gs の探索エンジン本体（v2.2 / sqCell6_pair30_skr3）を
 * ブラウザ Web Worker (ES Module) 向けに抽出し、WebKC の Board / Move (u32) 形式と相互変換します。
 *
 * 座標系:
 *   WebKC: (x, y) -> bit = x + y * 5, Move u32 = fx | (fy << 8) | (tx << 16) | (ty << 24)
 *   SuperUltraKeishiAI: bit = row * 5 + col (同一), lastMove = fromIdx * 25 + toIdx
 */

var SuperUltraKeishiAI = (function () {
  'use strict';

  var TT_BITS = 19;
  var TT_SIZE = 1 << TT_BITS; // 524,288 entries
  var TT_MASK = TT_SIZE - 1;
  var MAX_PLY = 96;
  var INF = 1000200;
  var MATE = 1000000;
  var MATEBOUND = 900000;
  var FLAG_EXACT = 0;
  var FLAG_LOWER = 1;
  var FLAG_UPPER = 2;
  var ALLMASK = (1 << 25) - 1;
  var MOVE_SLIDE = 0x400; // bit 10 distinguishes slide from place

  // 形状重み（0,1,2,3,4個占有）
  var SHAPE_W = new Int32Array([0, 2, 18, 120, 0]);
  var PLACE_CELL_W = new Int32Array([
     4,  8, 10,  8,  4,
     8, 14, 16, 14,  8,
    10, 16, 20, 16, 10,
     8, 14, 16, 14,  8,
     4,  8, 10,  8,  4
  ]);
  var CELL_POS_BONUS = new Int32Array([
     0,  2,  3,  2,  0,
     2,  6,  9,  6,  2,
     3,  9, 13,  9,  3,
     2,  6,  9,  6,  2,
     0,  2,  3,  2,  0
  ]);
  // Exact square-membership weight per cell (computed in initData: axis=4, tilted=3)
  var CELL_SQ_WEIGHT = new Int32Array(25);

  // Precomputed geometry
  var BIT = new Int32Array(25);
  var ADJ_MASKS = new Int32Array(25);
  var ADJ_MAT = new Uint8Array(25 * 25);
  var CHEB_DIST = new Uint8Array(25 * 25);
  var SQUARES = new Int32Array(50);
  var SQ_TILTED = new Uint8Array(50);
  var SQ_OF_CELL_LO = new Int32Array(25); // squares 0..24
  var SQ_OF_CELL_HI = new Int32Array(25); // squares 25..49
  var PAIR_TO_ZIDX = new Int16Array(1024); // (from<<5)|to -> 0..624
  var squareCount = 0;

  // Zobrist keys (64-bit stored as two Int32 arrays)
  var ZOB_HI = new Int32Array(2 * 25);
  var ZOB_LO = new Int32Array(2 * 25);
  var ZLAST_HI = new Int32Array(2 * 626);
  var ZLAST_LO = new Int32Array(2 * 626);
  var ZTURN_HI = 0;
  var ZTURN_LO = 0;

  var setupDone = false;

  function pop32(a) {
    a = a - ((a >>> 1) & 0x55555555);
    a = (a & 0x33333333) + ((a >>> 2) & 0x33333333);
    return (((a + (a >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
  }

  function ctz32(a) {
    return 31 - Math.clz32(a & -a);
  }

  var rngSeed = 0;
  function nextRand32() {
    var x = rngSeed | 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    rngSeed = x | 0;
    return rngSeed;
  }

  function initData() {
    if (setupDone) return;
    for (var i = 0; i < 25; i++) {
      BIT[i] = 1 << i;
      var r = (i / 5) | 0;
      var c = i % 5;
      var mask = 0;
      for (var j = 0; j < 25; j++) {
        var r2 = (j / 5) | 0;
        var c2 = j % 5;
        var d = Math.max(Math.abs(r - r2), Math.abs(c - c2));
        CHEB_DIST[i * 25 + j] = d;
        if (d === 1) {
          mask |= 1 << j;
          ADJ_MAT[i * 25 + j] = 1;
        }
      }
      ADJ_MASKS[i] = mask;
    }

    PAIR_TO_ZIDX.fill(-1);
    for (var f = 0; f < 25; f++) {
      for (var t = 0; t < 25; t++) {
        PAIR_TO_ZIDX[(f << 5) | t] = f * 25 + t;
      }
    }

    squareCount = 0;
    for (var a = 0; a < 25; a++) {
      for (var b = a + 1; b < 25; b++) {
        var ax = a % 5;
        var ay = (a / 5) | 0;
        var dx = (b % 5) - ax;
        var dy = ((b / 5) | 0) - ay;
        for (var sg = -1; sg <= 1; sg += 2) {
          var vx = sg * -dy;
          var vy = sg * dx;
          var xx = ax + vx;
          var yy = ay + vy;
          var xb = ax + dx + vx;
          var yb = ay + dy + vy;
          if (xx < 0 || xx >= 5 || yy < 0 || yy >= 5 || xb < 0 || xb >= 5 || yb < 0 || yb >= 5) continue;
          var sqMask = BIT[a] | BIT[b] | BIT[xx + yy * 5] | BIT[xb + yb * 5];
          var dup = false;
          for (var k = 0; k < squareCount; k++) {
            if (SQUARES[k] === sqMask) {
              dup = true;
              break;
            }
          }
          if (!dup && squareCount < 50) {
            var sIdx = squareCount++;
            SQUARES[sIdx] = sqMask;
            var tilted = dx !== 0 && dy !== 0 ? 1 : 0;
            SQ_TILTED[sIdx] = tilted;
            var tmp = sqMask;
            while (tmp) {
              var cell = ctz32(tmp);
              tmp &= tmp - 1;
              CELL_SQ_WEIGHT[cell] += tilted ? 3 : 4;
              if (sIdx < 25) SQ_OF_CELL_LO[cell] |= 1 << sIdx;
              else SQ_OF_CELL_HI[cell] |= 1 << (sIdx - 25);
            }
          }
        }
      }
    }

    rngSeed = 0x51a7f3c9;
    for (var p = 0; p < 2; p++) {
      for (var cIdx = 0; cIdx < 25; cIdx++) {
        ZOB_HI[p * 25 + cIdx] = nextRand32();
        ZOB_LO[p * 25 + cIdx] = nextRand32();
      }
      for (var m = 0; m < 626; m++) {
        ZLAST_HI[p * 626 + m] = nextRand32();
        ZLAST_LO[p * 626 + m] = nextRand32();
      }
    }
    ZTURN_HI = nextRand32();
    ZTURN_LO = nextRand32();
    setupDone = true;
  }

  // Flat Transposition Table & Search Heuristics
  var ttHashHi = new Int32Array(TT_SIZE);
  var ttHashLo = new Int32Array(TT_SIZE);
  var ttVal = new Int32Array(TT_SIZE);
  var ttMove = new Uint16Array(TT_SIZE);
  var ttDepth = new Int8Array(TT_SIZE);
  var ttFlag = new Uint8Array(TT_SIZE);
  var ttGen = new Uint8Array(TT_SIZE);

  var hist = new Int32Array(2 * 625);
  var killer0 = new Int32Array(MAX_PLY);
  var killer1 = new Int32Array(MAX_PLY);
  var counterMv = new Int32Array(2 * 626);

  var moveBuf = new Int32Array(MAX_PLY * 32);
  var rankBuf = new Int32Array(MAX_PLY * 32);
  var pathHashHi = new Int32Array(MAX_PLY + 8);
  var pathHashLo = new Int32Array(MAX_PLY + 8);

  // Configurable parameters for A/B tuning
  var cfgUseNmp = true;
  var cfgUseExt = true;
  var cfgMaxExt = 4;
  var cfgUseLmr = true;
  var cfgUseRepetition = true;
  var cfgAspDelta = 52;
  var cfgEvalDist2Bonus = 155;
  var cfgEvalBannedWinBonus = 195;
  var cfgEvalOppPinBonus = 34;
  var cfgEvalMobW = 3;
  var cfgEvalTrapPenalty = 16;
  var cfgEvalCohesion = 4;
  var cfgEvalReach3Mult = 28;
  var cfgEvalImmediateWin = 2650;
  var cfgEvalDoubleWin = 900;
  var cfgEvalSqCellMult = 6; // Measured best combo: sqCell6_pair30_skr3 (32-16 vs QDX3, 25-21-2 vs Strong)
  var cfgEvalPairBonus = 30;
  var cfgEvalTiltedMult = 0;
  var cfgEvalSkrMult = 3;

  // Search state
  var black = 0;
  var white = 0;
  var turn = 0;
  var lastB = -1; // 0..624 (from*25+to), or -1
  var lastW = -1;
  var hashHi = 0;
  var hashLo = 0;
  var generation = 1;
  var nodes = 0;
  var ttHits = 0;
  var nodeLimit = 20000000;
  var deadline = 0;
  var cutoff = 0;
  var finishedDepth = 0;
  var finishedScore = 0;

  function isSquareOnCell(bits, cellIdx) {
    var lo = SQ_OF_CELL_LO[cellIdx];
    while (lo) {
      var s = ctz32(lo);
      lo &= lo - 1;
      if (SQUARES[s] === bits) return 1;
    }
    var hi = SQ_OF_CELL_HI[cellIdx];
    while (hi) {
      var s2 = ctz32(hi) + 25;
      hi &= hi - 1;
      if (SQUARES[s2] === bits) return 1;
    }
    return 0;
  }

  function isSquareAny(bits) {
    for (var i = 0; i < 50; i++) {
      if (SQUARES[i] === bits) return 1;
    }
    return 0;
  }

  function setup(b, w, side, lb, lw) {
    initData();
    black = b & ALLMASK;
    white = w & ALLMASK;
    turn = side & 1;
    lastB = lb >= 0 && lb < 625 ? lb : -1;
    lastW = lw >= 0 && lw < 625 ? lw : -1;
    hashHi = 0;
    hashLo = 0;
    var t = black;
    while (t) {
      var p = ctz32(t);
      t &= t - 1;
      hashHi ^= ZOB_HI[p];
      hashLo ^= ZOB_LO[p];
    }
    t = white;
    while (t) {
      var q = ctz32(t);
      t &= t - 1;
      hashHi ^= ZOB_HI[25 + q];
      hashLo ^= ZOB_LO[25 + q];
    }
    hashHi ^= ZLAST_HI[lastB + 1] ^ ZLAST_HI[626 + lastW + 1];
    hashLo ^= ZLAST_LO[lastB + 1] ^ ZLAST_LO[626 + lastW + 1];
    if (turn) {
      hashHi ^= ZTURN_HI;
      hashLo ^= ZTURN_LO;
    }
  }

  function genMoves(base) {
    var n = 0;
    var my = turn === 0 ? black : white;
    var opp = turn === 0 ? white : black;
    var occ = my | opp;
    var myCount = pop32(my);

    if (myCount < 4) {
      var empty = ~occ & ALLMASK;
      while (empty) {
        var eIdx = ctz32(empty);
        empty &= empty - 1;
        moveBuf[base + n++] = eIdx;
      }
      return n;
    }

    var last = turn === 0 ? lastB : lastW;
    var badFrom = last >= 0 ? last % 25 : -1;
    var badTo = last >= 0 ? (last / 25) | 0 : -1;
    var pieces = my;
    while (pieces) {
      var f = ctz32(pieces);
      pieces &= pieces - 1;
      var targets = ADJ_MASKS[f] & ~occ;
      var banTo = f === badFrom ? badTo : -1;
      while (targets) {
        var to = ctz32(targets);
        targets &= targets - 1;
        if (to === banTo) continue;
        moveBuf[base + n++] = MOVE_SLIDE | (f << 5) | to;
      }
    }
    return n;
  }

  /**
   * Side p の即勝ち手を探す（戻り値: 移動/配置コード、なければ -1）
   */
  function findWinningMove(p) {
    var my = p === 0 ? black : white;
    var myCount = pop32(my);
    if (myCount < 3) return -1;
    var opp = p === 0 ? white : black;
    var occ = my | opp;

    var activeLo = 0;
    var activeHi = 0;
    var tmp = my;
    while (tmp) {
      var c = ctz32(tmp);
      tmp &= tmp - 1;
      activeLo |= SQ_OF_CELL_LO[c];
      activeHi |= SQ_OF_CELL_HI[c];
    }

    if (myCount < 4) {
      while (activeLo) {
        var s0 = ctz32(activeLo);
        activeLo &= activeLo - 1;
        var sq0 = SQUARES[s0];
        if (sq0 & opp) continue;
        var h0 = sq0 & my;
        if (pop32(h0) === 3) {
          var miss0 = sq0 ^ h0;
          if (!(miss0 & occ)) return ctz32(miss0);
        }
      }
      while (activeHi) {
        var s1 = ctz32(activeHi) + 25;
        activeHi &= activeHi - 1;
        var sq1 = SQUARES[s1];
        if (sq1 & opp) continue;
        var h1 = sq1 & my;
        if (pop32(h1) === 3) {
          var miss1 = sq1 ^ h1;
          if (!(miss1 & occ)) return ctz32(miss1);
        }
      }
      return -1;
    }

    var last = p === 0 ? lastB : lastW;
    var badFrom = last >= 0 ? last % 25 : -1;
    var badTo = last >= 0 ? (last / 25) | 0 : -1;

    while (activeLo) {
      var sa = ctz32(activeLo);
      activeLo &= activeLo - 1;
      var sqa = SQUARES[sa];
      if (sqa & opp) continue;
      var ha = sqa & my;
      if (pop32(ha) !== 3) continue;
      var ma = sqa ^ ha;
      if (ma & occ) continue;
      var pa = my ^ ha;
      var fa = ctz32(pa);
      var ta = ctz32(ma);
      if (ADJ_MAT[fa * 25 + ta] && !(fa === badFrom && ta === badTo)) {
        return MOVE_SLIDE | (fa << 5) | ta;
      }
    }
    while (activeHi) {
      var sb = ctz32(activeHi) + 25;
      activeHi &= activeHi - 1;
      var sqb = SQUARES[sb];
      if (sqb & opp) continue;
      var hb = sqb & my;
      if (pop32(hb) !== 3) continue;
      var mb = sqb ^ hb;
      if (mb & occ) continue;
      var pb = my ^ hb;
      var fb = ctz32(pb);
      var tb = ctz32(mb);
      if (ADJ_MAT[fb * 25 + tb] && !(fb === badFrom && tb === badTo)) {
        return MOVE_SLIDE | (fb << 5) | tb;
      }
    }
    return -1;
  }

  /**
   * 静止評価（手番 turn 視点）
   * - 距離別の3頂点リーチ評価（隣接即勝ち・戻し禁止解除待ち・距離2準大パンチ・封鎖石圧迫）
   * - 同時ダブル脅威ボーナス
   * - 機動性・中央支配・味方結束・孤立/詰まり石ペナルティ
   */
  function evaluate() {
    var s0 = 0;
    var s1 = 0;
    var occ = black | white;
    var bCnt = pop32(black);
    var wCnt = pop32(white);
    var isPlace = bCnt < 4 || wCnt < 4;

    var bBadFrom = lastB >= 0 ? lastB % 25 : -1;
    var bBadTo = lastB >= 0 ? (lastB / 25) | 0 : -1;
    var wBadFrom = lastW >= 0 ? lastW % 25 : -1;
    var wBadTo = lastW >= 0 ? (lastW / 25) | 0 : -1;

    // 1. Stone position, mobility, trapped penalty, cohesion, and optional SKR geometry
    var bx0 = 0, by0 = 0, bx1 = 0, by1 = 0, bx2 = 0, by2 = 0, bx3 = 0, by3 = 0, bi = 0;
    var tb = black;
    while (tb) {
      var cb = ctz32(tb);
      tb &= tb - 1;
      s0 += isPlace ? PLACE_CELL_W[cb] : CELL_POS_BONUS[cb] + CELL_SQ_WEIGHT[cb] * cfgEvalSqCellMult;
      if (!isPlace) {
        if (cfgEvalSkrMult) {
          var crb = (cb / 5) | 0;
          var ccb = cb % 5;
          if (bi === 0) { bx0 = ccb; by0 = crb; }
          else if (bi === 1) { bx1 = ccb; by1 = crb; }
          else if (bi === 2) { bx2 = ccb; by2 = crb; }
          else { bx3 = ccb; by3 = crb; }
          bi++;
        }
        var adjB = ADJ_MASKS[cb];
        var degB = pop32(adjB & ~occ);
        s0 += degB * cfgEvalMobW + pop32(adjB & black) * cfgEvalCohesion;
        if (degB === 0) s0 -= cfgEvalTrapPenalty;
        else if (degB === 1) s0 -= cfgEvalTrapPenalty >> 2;
      }
    }
    var wx0 = 0, wy0 = 0, wx1 = 0, wy1 = 0, wx2 = 0, wy2 = 0, wx3 = 0, wy3 = 0, wi = 0;
    var tw = white;
    while (tw) {
      var cw = ctz32(tw);
      tw &= tw - 1;
      s1 += isPlace ? PLACE_CELL_W[cw] : CELL_POS_BONUS[cw] + CELL_SQ_WEIGHT[cw] * cfgEvalSqCellMult;
      if (!isPlace) {
        if (cfgEvalSkrMult) {
          var crw = (cw / 5) | 0;
          var ccw = cw % 5;
          if (wi === 0) { wx0 = ccw; wy0 = crw; }
          else if (wi === 1) { wx1 = ccw; wy1 = crw; }
          else if (wi === 2) { wx2 = ccw; wy2 = crw; }
          else { wx3 = ccw; wy3 = crw; }
          wi++;
        }
        var adjW = ADJ_MASKS[cw];
        var degW = pop32(adjW & ~occ);
        s1 += degW * cfgEvalMobW + pop32(adjW & white) * cfgEvalCohesion;
        if (degW === 0) s1 -= cfgEvalTrapPenalty;
        else if (degW === 1) s1 -= cfgEvalTrapPenalty >> 2;
      }
    }
    if (!isPlace && cfgEvalSkrMult) {
      var bMin = 99, bMax = 0, dx, dy, dd;
      dx = bx0 - bx1; dy = by0 - by1; dd = dx * dx + dy * dy; if (dd < bMin) bMin = dd; if (dd > bMax) bMax = dd;
      dx = bx0 - bx2; dy = by0 - by2; dd = dx * dx + dy * dy; if (dd < bMin) bMin = dd; if (dd > bMax) bMax = dd;
      dx = bx0 - bx3; dy = by0 - by3; dd = dx * dx + dy * dy; if (dd < bMin) bMin = dd; if (dd > bMax) bMax = dd;
      dx = bx1 - bx2; dy = by1 - by2; dd = dx * dx + dy * dy; if (dd < bMin) bMin = dd; if (dd > bMax) bMax = dd;
      dx = bx1 - bx3; dy = by1 - by3; dd = dx * dx + dy * dy; if (dd < bMin) bMin = dd; if (dd > bMax) bMax = dd;
      dx = bx2 - bx3; dy = by2 - by3; dd = dx * dx + dy * dy; if (dd < bMin) bMin = dd; if (dd > bMax) bMax = dd;
      if (bMax > 0) s0 += (((200 * bMin) / bMax) | 0) * cfgEvalSkrMult;

      var wMin = 99, wMax = 0;
      dx = wx0 - wx1; dy = wy0 - wy1; dd = dx * dx + dy * dy; if (dd < wMin) wMin = dd; if (dd > wMax) wMax = dd;
      dx = wx0 - wx2; dy = wy0 - wy2; dd = dx * dx + dy * dy; if (dd < wMin) wMin = dd; if (dd > wMax) wMax = dd;
      dx = wx0 - wx3; dy = wy0 - wy3; dd = dx * dx + dy * dy; if (dd < wMin) wMin = dd; if (dd > wMax) wMax = dd;
      dx = wx1 - wx2; dy = wy1 - wy2; dd = dx * dx + dy * dy; if (dd < wMin) wMin = dd; if (dd > wMax) wMax = dd;
      dx = wx1 - wx3; dy = wy1 - wy3; dd = dx * dx + dy * dy; if (dd < wMin) wMin = dd; if (dd > wMax) wMax = dd;
      dx = wx2 - wx3; dy = wy2 - wy3; dd = dx * dx + dy * dy; if (dd < wMin) wMin = dd; if (dd > wMax) wMax = dd;
      if (wMax > 0) s1 += (((200 * wMin) / wMax) | 0) * cfgEvalSkrMult;
    }

    // 2. Square pattern & distance-aware 3-of-4 threat evaluation
    var win0 = 0;
    var win1 = 0;
    var r30 = 0;
    var r31 = 0;
    var winMask0 = 0;
    var winMask1 = 0;

    for (var i = 0; i < 50; i++) {
      var sq = SQUARES[i];
      var mb = sq & black;
      var mw = sq & white;
      if (mw === 0 && mb !== 0) {
        var bc = pop32(mb);
        s0 += SHAPE_W[bc];
        if (bc === 2 && cfgEvalPairBonus) s0 += cfgEvalPairBonus;
        else if (bc === 3) {
          r30++;
          if (cfgEvalTiltedMult && SQ_TILTED[i]) s0 += cfgEvalTiltedMult;
          var missB = sq ^ mb;
          var missIdxB = ctz32(missB);
          if (!(missB & occ)) {
            if (bCnt < 4) {
              if (!(winMask0 & missB)) {
                winMask0 |= missB;
                win0++;
              }
            } else {
              var fB = ctz32(black ^ mb);
              var dB = CHEB_DIST[fB * 25 + missIdxB];
              if (dB === 1) {
                if (fB === bBadFrom && missIdxB === bBadTo) {
                  s0 += cfgEvalBannedWinBonus;
                } else {
                  if (!(winMask0 & missB)) {
                    winMask0 |= missB;
                    win0++;
                  }
                }
              } else if (dB === 2) {
                var bridgeB = ADJ_MASKS[fB] & ADJ_MASKS[missIdxB] & ~occ;
                s0 += bridgeB ? cfgEvalDist2Bonus : (cfgEvalDist2Bonus >> 1);
              }
            }
          } else if (white & missB) {
            // 相手石で塞がれているが、4つ目の石が隣接していればピン圧迫
            var fBp = bCnt === 4 ? ctz32(black ^ mb) : -1;
            if (fBp >= 0 && ADJ_MAT[fBp * 25 + missIdxB]) s0 += cfgEvalOppPinBonus;
            else s0 += 14;
          }
        }
      } else if (mb === 0 && mw !== 0) {
        var wc = pop32(mw);
        s1 += SHAPE_W[wc];
        if (wc === 2 && cfgEvalPairBonus) s1 += cfgEvalPairBonus;
        else if (wc === 3) {
          r31++;
          if (cfgEvalTiltedMult && SQ_TILTED[i]) s1 += cfgEvalTiltedMult;
          var missW = sq ^ mw;
          var missIdxW = ctz32(missW);
          if (!(missW & occ)) {
            if (wCnt < 4) {
              if (!(winMask1 & missW)) {
                winMask1 |= missW;
                win1++;
              }
            } else {
              var fW = ctz32(white ^ mw);
              var dW = CHEB_DIST[fW * 25 + missIdxW];
              if (dW === 1) {
                if (fW === wBadFrom && missIdxW === wBadTo) {
                  s1 += cfgEvalBannedWinBonus;
                } else {
                  if (!(winMask1 & missW)) {
                    winMask1 |= missW;
                    win1++;
                  }
                }
              } else if (dW === 2) {
                var bridgeW = ADJ_MASKS[fW] & ADJ_MASKS[missIdxW] & ~occ;
                s1 += bridgeW ? cfgEvalDist2Bonus : (cfgEvalDist2Bonus >> 1);
              }
            }
          } else if (black & missW) {
            var fWp = wCnt === 4 ? ctz32(white ^ mw) : -1;
            if (fWp >= 0 && ADJ_MAT[fWp * 25 + missIdxW]) s1 += cfgEvalOppPinBonus;
            else s1 += 14;
          }
        }
      }
    }

    s0 += (r30 > 3 ? 3 : r30) * cfgEvalReach3Mult;
    s1 += (r31 > 3 ? 3 : r31) * cfgEvalReach3Mult;

    if (win0 > 0) s0 += cfgEvalImmediateWin + (win0 >= 2 ? cfgEvalDoubleWin : 0);
    if (win1 > 0) s1 += cfgEvalImmediateWin + (win1 >= 2 ? cfgEvalDoubleWin : 0);

    return turn === 0 ? s0 - s1 : s1 - s0;
  }

  /**
   * 着手 mv が実行後に「即勝ち脅威（大パンチ）」を作るかを高速判定
   */
  function moveCreatesThreat(nextMy, opp, occ, toIdx, myCount, nextLast) {
    if (myCount < 3) return 0;
    var badFrom = nextLast >= 0 ? nextLast % 25 : -1;
    var badTo = nextLast >= 0 ? (nextLast / 25) | 0 : -1;

    var lo = SQ_OF_CELL_LO[toIdx];
    while (lo) {
      var s = ctz32(lo);
      lo &= lo - 1;
      var sq = SQUARES[s];
      if (sq & opp) continue;
      var h = sq & nextMy;
      if (pop32(h) !== 3) continue;
      var m = sq ^ h;
      if (m & occ) continue;
      if (myCount < 4) return 1;
      var f = ctz32(nextMy ^ h);
      var t = ctz32(m);
      if (ADJ_MAT[f * 25 + t] && !(f === badFrom && t === badTo)) return 1;
    }
    var hi = SQ_OF_CELL_HI[toIdx];
    while (hi) {
      var s2 = ctz32(hi) + 25;
      hi &= hi - 1;
      var sq2 = SQUARES[s2];
      if (sq2 & opp) continue;
      var h2 = sq2 & nextMy;
      if (pop32(h2) !== 3) continue;
      var m2 = sq2 ^ h2;
      if (m2 & occ) continue;
      if (myCount < 4) return 1;
      var f2 = ctz32(nextMy ^ h2);
      var t2 = ctz32(m2);
      if (ADJ_MAT[f2 * 25 + t2] && !(f2 === badFrom && t2 === badTo)) return 1;
    }
    return 0;
  }

  function rankMove(mv, ttmove, ply, cmv) {
    if (mv === ttmove) return 200000000;
    var side = turn;
    var my = side === 0 ? black : white;
    var opp = side === 0 ? white : black;
    var isSlide = (mv & MOVE_SLIDE) !== 0;
    var fIdx = isSlide ? (mv >> 5) & 31 : -1;
    var tIdx = mv & 31;
    var next = isSlide ? (my ^ BIT[fIdx]) | BIT[tIdx] : my | BIT[tIdx];

    if (isSquareOnCell(next, tIdx)) return 100000000;
    if (mv === killer0[ply]) return 1200000;
    if (mv === killer1[ply]) return 900000;
    if (mv === cmv) return 700000;

    var r = 0;
    var zIdx = isSlide ? PAIR_TO_ZIDX[mv & 0x3ff] : tIdx;
    if (isSlide && zIdx >= 0) r += hist[side * 625 + zIdx];

    var lo = isSlide ? SQ_OF_CELL_LO[fIdx] | SQ_OF_CELL_LO[tIdx] : SQ_OF_CELL_LO[tIdx];
    var hi = isSlide ? SQ_OF_CELL_HI[fIdx] | SQ_OF_CELL_HI[tIdx] : SQ_OF_CELL_HI[tIdx];
    var tBit = BIT[tIdx];
    var myCnt = pop32(next);
    var occ = next | opp;
    var nextLast = isSlide ? zIdx : -1;
    var badFrom = nextLast >= 0 ? nextLast % 25 : -1;
    var badTo = nextLast >= 0 ? (nextLast / 25) | 0 : -1;

    while (lo) {
      var s = ctz32(lo);
      lo &= lo - 1;
      var sq = SQUARES[s];
      if (!(sq & opp)) {
        var nc = pop32(next & sq);
        var pc = pop32(my & sq);
        r += (SHAPE_W[nc] - SHAPE_W[pc]) * 9;
        if (nc === 3 && (sq & tBit)) {
          var miss = sq ^ (next & sq);
          if (!(miss & occ)) {
            if (myCnt < 4) r += 1600;
            else {
              var fr = ctz32(next ^ (next & sq));
              var tm = ctz32(miss);
              if (ADJ_MAT[fr * 25 + tm] && !(fr === badFrom && tm === badTo)) r += 2600;
            }
          }
        }
      } else if (pop32(sq & opp) === 3 && !(sq & my) && (sq & tBit)) {
        r += 750;
      }
    }
    while (hi) {
      var s2 = ctz32(hi) + 25;
      hi &= hi - 1;
      var sq2 = SQUARES[s2];
      if (!(sq2 & opp)) {
        var nc2 = pop32(next & sq2);
        var pc2 = pop32(my & sq2);
        r += (SHAPE_W[nc2] - SHAPE_W[pc2]) * 9;
        if (nc2 === 3 && (sq2 & tBit)) {
          var miss2 = sq2 ^ (next & sq2);
          if (!(miss2 & occ)) {
            if (myCnt < 4) r += 1600;
            else {
              var fr2 = ctz32(next ^ (next & sq2));
              var tm2 = ctz32(miss2);
              if (ADJ_MAT[fr2 * 25 + tm2] && !(fr2 === badFrom && tm2 === badTo)) r += 2600;
            }
          }
        }
      } else if (pop32(sq2 & opp) === 3 && !(sq2 & my) && (sq2 & tBit)) {
        r += 750;
      }
    }

    if (isSlide) r += (CELL_POS_BONUS[tIdx] - CELL_POS_BONUS[fIdx]) * 4;
    else r += PLACE_CELL_W[tIdx] * 6;
    return r;
  }

  function sortMoves(base, count) {
    for (var i = 1; i < count; i++) {
      var vm = moveBuf[base + i];
      var vr = rankBuf[base + i];
      var j = i;
      while (j > 0 && rankBuf[base + j - 1] < vr) {
        moveBuf[base + j] = moveBuf[base + j - 1];
        rankBuf[base + j] = rankBuf[base + j - 1];
        j--;
      }
      moveBuf[base + j] = vm;
      rankBuf[base + j] = vr;
    }
  }

  function shouldStop() {
    if (nodes >= nodeLimit) {
      cutoff = 1;
      return 1;
    }
    if (deadline > 0 && (nodes & 1023) === 0 && Date.now() >= deadline) {
      cutoff = 1;
      return 1;
    }
    return 0;
  }

  function doMoveInPlace(mv) {
    var side = turn;
    var isSlide = (mv & MOVE_SLIDE) !== 0;
    var zOff = side * 25;
    var zlOff = side * 626;
    var oldLast = side === 0 ? lastB : lastW;

    if (isSlide) {
      var f = (mv >> 5) & 31;
      var t = mv & 31;
      var zIdx = PAIR_TO_ZIDX[mv & 0x3ff];
      if (side === 0) {
        black = (black ^ BIT[f]) | BIT[t];
        lastB = zIdx;
      } else {
        white = (white ^ BIT[f]) | BIT[t];
        lastW = zIdx;
      }
      hashHi ^= ZOB_HI[zOff + f] ^ ZOB_HI[zOff + t] ^ ZLAST_HI[zlOff + oldLast + 1] ^ ZLAST_HI[zlOff + zIdx + 1] ^ ZTURN_HI;
      hashLo ^= ZOB_LO[zOff + f] ^ ZOB_LO[zOff + t] ^ ZLAST_LO[zlOff + oldLast + 1] ^ ZLAST_LO[zlOff + zIdx + 1] ^ ZTURN_LO;
      turn = side ^ 1;
      return isSquareOnCell(side === 0 ? black : white, t);
    }

    var p = mv & 31;
    if (side === 0) {
      black |= BIT[p];
      lastB = -1;
    } else {
      white |= BIT[p];
      lastW = -1;
    }
    hashHi ^= ZOB_HI[zOff + p] ^ ZLAST_HI[zlOff + oldLast + 1] ^ ZLAST_HI[zlOff] ^ ZTURN_HI;
    hashLo ^= ZOB_LO[zOff + p] ^ ZLAST_LO[zlOff + oldLast + 1] ^ ZLAST_LO[zlOff] ^ ZTURN_LO;
    turn = side ^ 1;
    return isSquareOnCell(side === 0 ? black : white, p);
  }

  function undoMoveInPlace(mv, oldLast, oldHi, oldLo) {
    var side = turn ^ 1;
    turn = side;
    if (mv & MOVE_SLIDE) {
      var f = (mv >> 5) & 31;
      var t = mv & 31;
      if (side === 0) {
        black = (black ^ BIT[t]) | BIT[f];
        lastB = oldLast;
      } else {
        white = (white ^ BIT[t]) | BIT[f];
        lastW = oldLast;
      }
    } else {
      var p = mv & 31;
      if (side === 0) {
        black ^= BIT[p];
        lastB = oldLast;
      } else {
        white ^= BIT[p];
        lastW = oldLast;
      }
    }
    hashHi = oldHi;
    hashLo = oldLo;
  }

  function threatLeaf(ply, knownOppThreat) {
    var oppHas = knownOppThreat !== undefined ? knownOppThreat : findWinningMove(turn ^ 1) >= 0;
    if (!oppHas) return evaluate();
    var base = ply * 32;
    var count = genMoves(base);
    var best = -INF;
    var defenses = 0;
    for (var i = 0; i < count; i++) {
      var mv = moveBuf[base + i];
      var oldHi = hashHi;
      var oldLo = hashLo;
      var oldLast = turn === 0 ? lastB : lastW;
      var win = doMoveInPlace(mv);
      if (win) {
        undoMoveInPlace(mv, oldLast, oldHi, oldLo);
        return MATE - ply - 1;
      }
      if (findWinningMove(turn) < 0) {
        defenses++;
        var v = -evaluate();
        if (v > best) best = v;
      }
      undoMoveInPlace(mv, oldLast, oldHi, oldLo);
    }
    if (!defenses) return -MATE + ply + 2;
    return best;
  }

  function isRepetition(ply) {
    if (!cfgUseRepetition || ply < 4) return false;
    var curHi = hashHi;
    var curLo = hashLo;
    for (var p = ply - 2; p >= 0; p -= 2) {
      if (pathHashHi[p] === curHi && pathHashLo[p] === curLo) return true;
    }
    return false;
  }

  function search(depth, alpha, beta, ply, allowNull, extUsed, prevOppLast) {
    nodes++;
    if (shouldStop()) return 0;

    if (ply > 0 && isRepetition(ply)) return 0;

    if (findWinningMove(turn) >= 0) return MATE - ply - 1;

    var oppThreat = findWinningMove(turn ^ 1) >= 0 ? 1 : 0;

    // 脅威延長（大パンチや禁手追い込みの連続を読み切らないように+1手延長）
    if (cfgUseExt && oppThreat && extUsed < cfgMaxExt && ply < MAX_PLY - 4) {
      depth++;
      extUsed++;
    }

    if (depth <= 0 || ply >= MAX_PLY - 2) return threatLeaf(ply, oppThreat === 1);

    pathHashHi[ply] = hashHi;
    pathHashLo[ply] = hashLo;

    var slot = (hashHi ^ hashLo) & TT_MASK;
    var ttmove = -1;
    var original = alpha;
    // Full 64-bit hash match reuses warm TT entries across consecutive moves (no per-move wipe)
    if (ttGen[slot] !== 0 && ttHashHi[slot] === hashHi && ttHashLo[slot] === hashLo) {
      ttmove = ttMove[slot];
      if (ttDepth[slot] >= depth) {
        ttHits++;
        var tv = ttVal[slot];
        if (tv > MATEBOUND) tv -= ply;
        else if (tv < -MATEBOUND) tv += ply;
        var fl = ttFlag[slot];
        if (fl === FLAG_EXACT) return tv;
        if (fl === FLAG_LOWER && tv >= beta) return tv;
        if (fl === FLAG_UPPER && tv <= alpha) return tv;
      }
    }

    // Null Move Pruning (disabled in placement, when opp has winning threat, or low depth)
    if (cfgUseNmp && allowNull && depth >= 4 && ply > 0 && !oppThreat && pop32(black | white) === 8) {
      var oldHiN = hashHi;
      var oldLoN = hashLo;
      var oldTurnN = turn;
      turn ^= 1;
      hashHi ^= ZTURN_HI;
      hashLo ^= ZTURN_LO;
      var R = depth >= 7 ? 3 : 2;
      var nv = -search(depth - 1 - R, -beta, -beta + 1, ply + 1, 0, extUsed, -1);
      turn = oldTurnN;
      hashHi = oldHiN;
      hashLo = oldLoN;
      if (cutoff) return 0;
      if (nv >= beta && nv < MATEBOUND) return beta;
    }

    var base = ply * 32;
    var cnt = genMoves(base);
    if (!cnt) return -MATE + ply;

    var cmv = counterMv[turn * 626 + (prevOppLast + 1)];
    for (var i = 0; i < cnt; i++) {
      rankBuf[base + i] = rankMove(moveBuf[base + i], ttmove, ply, cmv);
    }
    sortMoves(base, cnt);

    var best = -INF;
    var bestmove = moveBuf[base];
    var side = turn;
    var oppBits = side === 0 ? white : black;

    for (var k = 0; k < cnt; k++) {
      var mv = moveBuf[base + k];
      var oldHi = hashHi;
      var oldLo = hashLo;
      var oldLast = side === 0 ? lastB : lastW;
      var win = doMoveInPlace(mv);
      var v;

      if (win) {
        v = MATE - ply - 1;
      } else if (k === 0) {
        v = -search(depth - 1, -beta, -alpha, ply + 1, 1, extUsed, side === 0 ? lastB : lastW);
      } else {
        var red = 0;
        if (
          cfgUseLmr &&
          depth >= 3 &&
          k >= 3 &&
          !oppThreat &&
          mv !== killer0[ply] &&
          mv !== killer1[ply] &&
          mv !== cmv &&
          rankBuf[base + k] < 1000
        ) {
          var nextMy = side === 0 ? black : white;
          var myLastNow = side === 0 ? lastB : lastW;
          if (!moveCreatesThreat(nextMy, oppBits, black | white, mv & 31, pop32(nextMy), myLastNow)) {
            red = k >= 9 && depth >= 5 ? 2 : 1;
            if (red >= depth) red = depth - 1;
          }
        }
        var curLast = side === 0 ? lastB : lastW;
        if (red > 0) {
          v = -search(depth - 1 - red, -alpha - 1, -alpha, ply + 1, 1, extUsed, curLast);
          if (!cutoff && v > alpha) {
            v = -search(depth - 1, -alpha - 1, -alpha, ply + 1, 1, extUsed, curLast);
          }
        } else {
          v = -search(depth - 1, -alpha - 1, -alpha, ply + 1, 1, extUsed, curLast);
        }
        if (!cutoff && v > alpha && v < beta) {
          v = -search(depth - 1, -beta, -alpha, ply + 1, 1, extUsed, curLast);
        }
      }

      undoMoveInPlace(mv, oldLast, oldHi, oldLo);
      if (cutoff) return 0;

      if (v > best) {
        best = v;
        bestmove = mv;
      }
      if (v > alpha) alpha = v;
      if (alpha >= beta) {
        if (mv & MOVE_SLIDE) {
          var zIdx = PAIR_TO_ZIDX[mv & 0x3ff];
          var hOff = side * 625;
          hist[hOff + zIdx] += depth * depth;
          if (hist[hOff + zIdx] > 1000000) {
            for (var hi = 0; hi < 625; hi++) hist[hOff + hi] = (hist[hOff + hi] / 2) | 0;
          }
        }
        if (killer0[ply] !== mv) {
          killer1[ply] = killer0[ply];
          killer0[ply] = mv;
        }
        counterMv[side * 626 + (prevOppLast + 1)] = mv;
        break;
      }
    }

    if (
      ttGen[slot] !== generation ||
      (ttHashHi[slot] === hashHi && ttHashLo[slot] === hashLo) ||
      ttDepth[slot] <= depth ||
      (nodes & 7) === 0
    ) {
      var storeV = best;
      if (storeV > MATEBOUND) storeV += ply;
      else if (storeV < -MATEBOUND) storeV -= ply;
      ttHashHi[slot] = hashHi;
      ttHashLo[slot] = hashLo;
      ttVal[slot] = storeV;
      ttMove[slot] = bestmove;
      ttDepth[slot] = depth;
      ttFlag[slot] = best <= original ? FLAG_UPPER : best >= beta ? FLAG_LOWER : FLAG_EXACT;
      ttGen[slot] = generation;
    }

    return best;
  }

  function rootSearch(depth, prevMove, prevScore) {
    var cnt = genMoves(0);
    if (!cnt) return { move: -1, score: -MATE };

    var oppLast = turn === 0 ? lastW : lastB;
    pathHashHi[0] = hashHi;
    pathHashLo[0] = hashLo;

    var delta = cfgAspDelta;
    var alpha = -INF;
    var beta = INF;
    if (depth >= 4 && prevScore > -MATEBOUND && prevScore < MATEBOUND) {
      alpha = prevScore - delta;
      beta = prevScore + delta;
    }

    while (true) {
      for (var i = 0; i < cnt; i++) {
        rankBuf[i] = rankMove(moveBuf[i], prevMove, 0, -1);
      }
      sortMoves(0, cnt);

      var a = alpha;
      var b = beta;
      var best = -INF;
      var bestmove = moveBuf[0];
      var side = turn;

      for (var k = 0; k < cnt; k++) {
        var mv = moveBuf[k];
        var oldHi = hashHi;
        var oldLo = hashLo;
        var oldLast = side === 0 ? lastB : lastW;
        var win = doMoveInPlace(mv);
        var curLast = side === 0 ? lastB : lastW;
        var v;
        if (win) {
          v = MATE - 1;
        } else if (k === 0) {
          v = -search(depth - 1, -b, -a, 1, 1, 0, curLast);
        } else {
          v = -search(depth - 1, -a - 1, -a, 1, 1, 0, curLast);
          if (!cutoff && v > a && v < b) {
            v = -search(depth - 1, -b, -a, 1, 1, 0, curLast);
          }
        }
        undoMoveInPlace(mv, oldLast, oldHi, oldLo);
        if (cutoff) return { move: -1, score: 0 };
        if (v > best) {
          best = v;
          bestmove = mv;
        }
        if (v > a) a = v;
        if (a >= b) break;
      }

      if (best <= alpha && alpha > -INF) {
        delta *= 2;
        alpha = delta > 20000 ? -INF : prevScore - delta;
        continue;
      }
      if (best >= beta && beta < INF) {
        delta *= 2;
        beta = delta > 20000 ? INF : prevScore + delta;
        continue;
      }
      return { move: bestmove, score: best };
    }
  }

  function searchLimited(b, w, side, lb, lw, ms, maxNodes, maxDepth) {
    setup(b, w, side, lb, lw);
    // Keep TT warm across calls unless generation wraps (ages old entries naturally)
    generation = (generation + 1) & 0xff;
    if (generation === 0) generation = 1;
    killer0.fill(-1);
    killer1.fill(-1);

    var pieceCount = pop32(b | w);
    var budgetDepth = maxDepth > 0 ? Math.min(MAX_PLY - 4, maxDepth) : pieceCount < 8 ? 14 : 36;
    nodeLimit = maxNodes > 0 ? maxNodes : 20000000;
    var started = Date.now();
    var limit = ms < 0 ? 0 : ms > 0 ? Math.min(30000, ms) : 4000;
    deadline = limit > 0 ? started + limit : 0;

    nodes = 0;
    ttHits = 0;
    cutoff = 0;
    finishedDepth = 0;
    finishedScore = 0;

    var cnt = genMoves(0);
    if (cnt === 0) return -1;
    var wm = findWinningMove(turn);
    if (wm >= 0) {
      finishedDepth = 1;
      finishedScore = MATE - 1;
      return wm;
    }

    var best = moveBuf[0];
    var prevScore = 0;
    for (var depth = 1; depth <= budgetDepth; depth++) {
      var res = rootSearch(depth, best, prevScore);
      if (cutoff || res.move < 0) break;
      best = res.move;
      prevScore = res.score;
      finishedScore = res.score;
      finishedDepth = depth;
      if (res.score >= MATEBOUND || res.score <= -MATEBOUND) break;
      if (limit > 0 && Date.now() - started >= limit * 0.90) break;
    }
    return best;
  }

  function clearTT() {
    ttGen.fill(0);
    hist.fill(0);
    counterMv.fill(-1);
    killer0.fill(-1);
    killer1.fill(-1);
  }

  function setConfig(c) {
    if (!c) return;
    if (c.useNmp !== undefined) cfgUseNmp = !!c.useNmp;
    if (c.useExt !== undefined) cfgUseExt = !!c.useExt;
    if (typeof c.maxExt === 'number') cfgMaxExt = c.maxExt;
    if (c.useLmr !== undefined) cfgUseLmr = !!c.useLmr;
    if (c.useRepetition !== undefined) cfgUseRepetition = !!c.useRepetition;
    if (typeof c.evalDist2Bonus === 'number') cfgEvalDist2Bonus = c.evalDist2Bonus;
    if (typeof c.evalBannedWinBonus === 'number') cfgEvalBannedWinBonus = c.evalBannedWinBonus;
    if (typeof c.evalOppPinBonus === 'number') cfgEvalOppPinBonus = c.evalOppPinBonus;
    if (typeof c.evalMobW === 'number') cfgEvalMobW = c.evalMobW;
    if (typeof c.evalTrapPenalty === 'number') cfgEvalTrapPenalty = c.evalTrapPenalty;
    if (typeof c.evalCohesion === 'number') cfgEvalCohesion = c.evalCohesion;
    if (typeof c.evalReach3Mult === 'number') cfgEvalReach3Mult = c.evalReach3Mult;
    if (typeof c.evalImmediateWin === 'number') cfgEvalImmediateWin = c.evalImmediateWin;
    if (typeof c.evalDoubleWin === 'number') cfgEvalDoubleWin = c.evalDoubleWin;
    if (typeof c.evalSqCellMult === 'number') cfgEvalSqCellMult = c.evalSqCellMult;
    if (typeof c.evalPairBonus === 'number') cfgEvalPairBonus = c.evalPairBonus;
    if (typeof c.evalTiltedMult === 'number') cfgEvalTiltedMult = c.evalTiltedMult;
    if (typeof c.evalSkrMult === 'number') cfgEvalSkrMult = c.evalSkrMult;
  }

  function encodeLastMove(lm) {
    if (!lm || !lm.from || !lm.to) return -1;
    return (lm.from[0] * 5 + lm.from[1]) * 25 + (lm.to[0] * 5 + lm.to[1]);
  }

  function chooseMove(req, options) {
    var opts = options || {};
    var b = 0;
    var w = 0;
    var board = req.board;
    for (var r = 0; r < 5; r++) {
      for (var c = 0; c < 5; c++) {
        if (board[r][c] === 'black') b |= 1 << (r * 5 + c);
        else if (board[r][c] === 'white') w |= 1 << (r * 5 + c);
      }
    }
    var side = req.turn === 'black' ? 0 : 1;
    var lb = encodeLastMove(req.lastMoveByPlayer && req.lastMoveByPlayer.black);
    var lw = encodeLastMove(req.lastMoveByPlayer && req.lastMoveByPlayer.white);
    if (req.forbiddenReturn && req.forbiddenReturn.from && req.forbiddenReturn.to) {
      var fbFrom = req.forbiddenReturn.from[0] * 5 + req.forbiddenReturn.from[1];
      var fbTo = req.forbiddenReturn.to[0] * 5 + req.forbiddenReturn.to[1];
      var prevEnc = fbTo * 25 + fbFrom;
      if (side === 0) lb = prevEnc;
      else lw = prevEnc;
    }

    var defaultBudget = Math.min(4000, Math.max(400, Math.floor((req.timeLimitMs || 10000) * 0.40)));
    var budgetMs = typeof opts.budgetMs === 'number' ? opts.budgetMs : defaultBudget;
    var maxNodes = typeof opts.maxNodes === 'number' ? opts.maxNodes : 0;
    var maxDepth = typeof opts.maxDepth === 'number' ? opts.maxDepth : 0;

    var mv = searchLimited(b, w, side, lb, lw, budgetMs, maxNodes, maxDepth);
    if (mv < 0) throw new Error('No legal moves available');

    var protoMove;
    if ((mv & MOVE_SLIDE) === 0) {
      var toOnly = mv & 31;
      protoMove = { type: 'place', to: [(toOnly / 5) | 0, toOnly % 5] };
    } else {
      var fromIdx = (mv >> 5) & 31;
      var toIdx = mv & 31;
      protoMove = {
        type: 'move',
        from: [(fromIdx / 5) | 0, fromIdx % 5],
        to: [(toIdx / 5) | 0, toIdx % 5]
      };
    }

    var evalLabel =
      finishedScore >= MATEBOUND
        ? '必勝(+' + finishedScore + ')'
        : finishedScore <= -MATEBOUND
        ? '必敗(' + finishedScore + ')'
        : '評価' + (finishedScore >= 0 ? '+' : '') + finishedScore;
    var nodeLabel = nodes >= 10000 ? (nodes / 10000).toFixed(1) + '万局面' : nodes + '局面';
    return {
      move: protoMove,
      score: finishedScore,
      depth: finishedDepth,
      nodes: nodes,
      ttHits: ttHits,
      comment: '先読み' + finishedDepth + '手 / ' + evalLabel + ' / ' + nodeLabel
    };
  }

  return {
    chooseMove: chooseMove,
    searchLimited: searchLimited,
    clearTT: clearTT,
    setConfig: setConfig,
    getStats: function () {
      return { depth: finishedDepth, score: finishedScore, nodes: nodes, ttHits: ttHits, squares: (initData(), squareCount) };
    }
  };
})();

function decodeWebKcLastMove(u32) {
  if (typeof u32 !== 'number' || !isFinite(u32)) return -1;
  var u = u32 >>> 0;
  if (u === 0xffffffff) return -1;
  var fx = u & 0xff;
  var fy = (u >>> 8) & 0xff;
  var tx = (u >>> 16) & 0xff;
  var ty = (u >>> 24) & 0xff;
  if (fx >= 5 || fy >= 5 || tx >= 5 || ty >= 5) return -1;
  return (fy * 5 + fx) * 25 + (ty * 5 + tx);
}

function encodeWebKcMove(mv) {
  if (typeof mv !== 'number' || mv < 0) return 0xffffffff >>> 0;
  var fromIdx = (mv >> 5) & 31;
  var toIdx = mv & 31;
  var fx = fromIdx % 5;
  var fy = (fromIdx / 5) | 0;
  var tx = toIdx % 5;
  var ty = (toIdx / 5) | 0;
  return (fx | (fy << 8) | (tx << 16) | (ty << 24)) >>> 0;
}

function chooseMoveForWebKC(boardObj, options) {
  var opts = options || {};
  var started = Date.now();
  var b = (boardObj && boardObj.black_stones) >>> 0;
  var w = (boardObj && boardObj.white_stones) >>> 0;
  var turn = (boardObj && boardObj.turn) ? 1 : 0;
  var lb = decodeWebKcLastMove(boardObj ? boardObj.last_move_b : 0xffffffff);
  var lw = decodeWebKcLastMove(boardObj ? boardObj.last_move_w : 0xffffffff);

  var budgetMs = typeof opts.budgetMs === 'number' ? opts.budgetMs : 1000;
  var maxNodes = typeof opts.maxNodes === 'number' ? opts.maxNodes : 0;
  var maxDepth = typeof opts.maxDepth === 'number' ? opts.maxDepth : 0;

  var mv = SuperUltraKeishiAI.searchLimited(b, w, turn, lb, lw, budgetMs, maxNodes, maxDepth);
  var thinkMs = Date.now() - started;
  var stats = SuperUltraKeishiAI.getStats();
  var score = stats.score;
  var depth = stats.depth;
  var nodes = stats.nodes;
  var evalLabel =
    score >= 900000
      ? '必勝(+' + score + ')'
      : score <= -900000
      ? '必敗(' + score + ')'
      : '評価' + (score >= 0 ? '+' : '') + score;
  var nodeLabel = nodes >= 10000 ? (nodes / 10000).toFixed(1) + '万局面' : nodes + '局面';

  return {
    move_u32: encodeWebKcMove(mv),
    depth: depth,
    score: score,
    nodes: nodes,
    thinkMs: thinkMs,
    comment: '先読み' + depth + '手 / ' + evalLabel + ' / ' + nodeLabel
  };
}

export const SuperUltraKeishiEngine = {
  chooseMove: SuperUltraKeishiAI.chooseMove,
  chooseMoveForWebKC: chooseMoveForWebKC,
  searchLimited: SuperUltraKeishiAI.searchLimited,
  clearTT: SuperUltraKeishiAI.clearTT,
  setConfig: SuperUltraKeishiAI.setConfig,
  getStats: SuperUltraKeishiAI.getStats,
  decodeWebKcLastMove: decodeWebKcLastMove,
  encodeWebKcMove: encodeWebKcMove
};

export default SuperUltraKeishiEngine;
