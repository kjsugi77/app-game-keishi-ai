/**
 * 形四 AI 対局場（Keishi AI Arena） - Quadivex (QDX3) 完全移植版 Web AI
 *
 * 原典: yasushi00/Quadivex (enhanced_engine.c, v1.0.2, QDX3 / level 10)
 * License: MIT License — Copyright (c) 2026 Yasushi Ishizuka
 *   https://github.com/yasushi00/Quadivex
 *
 * ※ Quadivex 本体は移動フェーズのみを探索するエンジンのため、
 *    本 Web AI は「準形四（initial_position）」専用です。
 *
 * 使い方:
 * 1. Google Apps Script (https://script.google.com/) で新規プロジェクトを作成
 * 2. この Code.gs を貼り付け、appsscript.json も同名ファイル内容に更新
 * 3. 「デプロイ > 新しいデプロイ > ウェブアプリ」で
 *    「次のユーザーとして実行: 自分」「アクセスできるユーザー: 全員」で公開
 * 4. 発行された /exec URL を形四 AI 対局場の「1. 参加者一覧」へ登録
 */

var AI_PROFILE = {
  name: 'Quadivex-QDX3',
  author: 'Yasushi Ishizuka (port)',
  version: '1.0.2',
  comment: 'Quadivex QDX3 完全移植（準形四専用・PVS/TT/threat_leaf）',
  supportedModes: ['initial_position']
};

function doGet() {
  return ContentService.createTextOutput(
    JSON.stringify({
      ok: true,
      name: AI_PROFILE.name,
      author: AI_PROFILE.author,
      version: AI_PROFILE.version,
      supportedModes: AI_PROFILE.supportedModes
    })
  ).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  var started = Date.now();
  try {
    var req = JSON.parse((e && e.postData && e.postData.contents) || '{}');

    if (req.action === 'ping') {
      return jsonResponse({
        ok: true,
        name: AI_PROFILE.name,
        author: AI_PROFILE.author,
        version: AI_PROFILE.version,
        comment: AI_PROFILE.comment,
        supportedModes: AI_PROFILE.supportedModes
      });
    }

    if (req.action === 'think') {
      if (req.phase === 'place' || req.mode === 'standard') {
        return jsonResponse({
          ok: false,
          error: 'Quadivex-QDX3 は準形四（initial_position・移動フェーズ）専用です。ルールで「準形四」を選択してください。'
        });
      }
      var result = QuadivexQdxAI.chooseMove(req);
      return jsonResponse({
        ok: true,
        move: result.move,
        thinkMs: Date.now() - started,
        comment: result.comment
      });
    }

    return jsonResponse({ ok: false, error: 'Unsupported action: ' + req.action });
  } catch (err) {
    return jsonResponse({
      ok: false,
      error: err && err.message ? err.message : String(err)
    });
  }
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

var QuadivexQdxAI = (function () {
  'use strict';

  var TT_BITS = 18;
  var TT_SIZE = 1 << TT_BITS; // 262,144 entries (identical to enhanced_engine.c)
  var TT_MASK = TT_SIZE - 1;
  var MAX_PLY = 120;
  var INF = 1000200;
  var MATE = 1000000;
  var MATEBOUND = 900000;
  var WINFLAG = 0;
  var LOWFLAG = 1;
  var UPFLAG = 2;
  var ALLMASK = (1 << 25) - 1;
  var WEIGHT = new Int32Array([0, 1, 12, 115, 0]);

  var SQUARES = new Int32Array(50);
  var squareCount = 0;
  var NEAR = new Uint8Array(25 * 8);
  var NEAR_COUNT = new Uint8Array(25);
  var ADJ = new Uint8Array(25 * 25);
  var BIT = new Int32Array(25);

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

  // Exact 64-bit xorshift from enhanced_engine.c, pure 32-bit (hi, lo) for GAS parser compatibility
  var rngHi = 0;
  var rngLo = 0;
  function nextRand64Pair() {
    var hi = rngHi;
    var lo = rngLo;
    var sh = (hi << 13) | (lo >>> 19);
    var sl = lo << 13;
    hi ^= sh;
    lo ^= sl;
    sh = hi >>> 7;
    sl = (lo >>> 7) | (hi << 25);
    hi ^= sh;
    lo ^= sl;
    sh = (hi << 17) | (lo >>> 15);
    sl = lo << 17;
    hi ^= sh;
    lo ^= sl;
    rngHi = hi | 0;
    rngLo = lo | 0;
    return [rngHi, rngLo];
  }

  function initData() {
    if (setupDone) return;
    rngHi = 0xD838A2A3 | 0;
    rngLo = 0xED3E457B | 0;
    for (var i = 0; i < 25; i++) BIT[i] = 1 << i;
    for (var a0 = 0; a0 < 25; a0++) {
      var x0 = a0 % 5;
      var y0 = (a0 / 5) | 0;
      for (var b0 = 0; b0 < 25; b0++) {
        if (a0 === b0) continue;
        var xx0 = b0 % 5;
        var yy0 = (b0 / 5) | 0;
        if (xx0 >= x0 - 1 && xx0 <= x0 + 1 && yy0 >= y0 - 1 && yy0 <= y0 + 1) {
          NEAR[a0 * 8 + NEAR_COUNT[a0]++] = b0;
          ADJ[a0 * 25 + b0] = 1;
        }
      }
    }
    squareCount = 0;
    for (var a = 0; a < 25; a++) {
      for (var b = a + 1; b < 25; b++) {
        var ax = a % 5;
        var ay = (a / 5) | 0;
        var dx = (b % 5) - ax;
        var dy = ((b / 5) | 0) - ay;
        for (var sign = -1; sign <= 1; sign += 2) {
          var vx = sign * -dy;
          var vy = sign * dx;
          var xx = ax + vx;
          var yy = ay + vy;
          var xb = ax + dx + vx;
          var yb = ay + dy + vy;
          if (xx < 0 || xx >= 5 || yy < 0 || yy >= 5 || xb < 0 || xb >= 5 || yb < 0 || yb >= 5) continue;
          var mask = BIT[a] | BIT[b] | BIT[xx + yy * 5] | BIT[xb + yb * 5];
          var seen = false;
          for (var k = 0; k < squareCount; k++) {
            if (SQUARES[k] === mask) {
              seen = true;
              break;
            }
          }
          if (!seen && squareCount < 50) SQUARES[squareCount++] = mask;
        }
      }
    }
    for (var p = 0; p < 2; p++) {
      for (var j = 0; j < 25; j++) {
        var r1 = nextRand64Pair();
        ZOB_HI[p * 25 + j] = r1[0];
        ZOB_LO[p * 25 + j] = r1[1];
      }
      for (var m = 0; m < 626; m++) {
        var r2 = nextRand64Pair();
        ZLAST_HI[p * 626 + m] = r2[0];
        ZLAST_LO[p * 626 + m] = r2[1];
      }
    }
    var rt = nextRand64Pair();
    ZTURN_HI = rt[0];
    ZTURN_LO = rt[1];
    setupDone = true;
  }

  // Transposition Table & Search State (zero-allocation flat TypedArrays)
  var ttHashHi = new Int32Array(TT_SIZE);
  var ttHashLo = new Int32Array(TT_SIZE);
  var ttVal = new Int32Array(TT_SIZE);
  var ttMove = new Uint16Array(TT_SIZE);
  var ttDepth = new Int8Array(TT_SIZE);
  var ttFlag = new Uint8Array(TT_SIZE);
  var ttUsed = new Uint8Array(TT_SIZE);

  var hist = new Int32Array(2 * 625);
  var killer0 = new Uint16Array(MAX_PLY);
  var killer1 = new Uint16Array(MAX_PLY);

  // Per-ply preallocated move & rank buffers
  var moveBuf = new Int32Array(MAX_PLY * 32);
  var rankBuf = new Int32Array(MAX_PLY * 32);

  var black = 0;
  var white = 0;
  var turn = 0;
  var lastB = -1;
  var lastW = -1;
  var hashHi = 0;
  var hashLo = 0;
  var nodes = 0;
  var ttHits = 0;
  var nodeLimit = 15000000;
  var deadline = 0;
  var cutoff = 0;
  var finishedDepth = 0;
  var finishedScore = 0;

  function isSquare(m) {
    for (var i = 0; i < 50; i++) {
      if (SQUARES[i] === m) return 1;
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
    var p = turn;
    var m = p === 0 ? black : white;
    var occupied = black | white;
    var last = p === 0 ? lastB : lastW;
    var badFrom = last >= 0 ? last % 25 : -1;
    var badTo = last >= 0 ? (last / 25) | 0 : -1;
    while (m) {
      var f = ctz32(m);
      m &= m - 1;
      var nc = NEAR_COUNT[f];
      var fOff = f * 8;
      for (var i = 0; i < nc; i++) {
        var to = NEAR[fOff + i];
        if (occupied & BIT[to]) continue;
        if (f === badFrom && to === badTo) continue;
        moveBuf[base + n++] = f * 25 + to;
      }
    }
    return n;
  }

  function winningMove(p) {
    var my = p === 0 ? black : white;
    var opp = p === 0 ? white : black;
    var last = p === 0 ? lastB : lastW;
    var badFrom = last >= 0 ? last % 25 : -1;
    var badTo = last >= 0 ? (last / 25) | 0 : -1;
    var occ = my | opp;
    for (var i = 0; i < 50; i++) {
      var s = SQUARES[i];
      if (s & opp) continue;
      var have = s & my;
      if (pop32(have) !== 3) continue;
      var missing = s ^ have;
      var piece = my ^ have;
      if ((missing & occ) || pop32(piece) !== 1) continue;
      var f = ctz32(piece);
      var t = ctz32(missing);
      if (ADJ[f * 25 + t] && !(f === badFrom && t === badTo)) return f * 25 + t;
    }
    return -1;
  }

  function evaluation() {
    var s0 = 0;
    var s1 = 0;
    var n30 = 0;
    var n31 = 0;
    for (var i = 0; i < 50; i++) {
      var s = SQUARES[i];
      var b = pop32(s & black);
      var w = pop32(s & white);
      if (!w) {
        s0 += WEIGHT[b];
        if (b === 3) n30++;
      }
      if (!b) {
        s1 += WEIGHT[w];
        if (w === 3) n31++;
      }
    }
    s0 += (n30 > 3 ? 3 : n30) * 18;
    s1 += (n31 > 3 ? 3 : n31) * 18;
    if (winningMove(0) >= 0) s0 += 2200;
    if (winningMove(1) >= 0) s1 += 2200;
    return turn === 0 ? s0 - s1 : s1 - s0;
  }

  function rankMove(mv, ttmove, ply) {
    if (mv === ttmove) return 200000000;
    if (mv === killer0[ply]) return 1200000;
    if (mv === killer1[ply]) return 900000;
    var f = (mv / 25) | 0;
    var to = mv % 25;
    var side = turn;
    var my = side === 0 ? black : white;
    var opp = side === 0 ? white : black;
    var next = (my ^ BIT[f]) | BIT[to];
    if (isSquare(next)) return 100000000;
    var score = hist[side * 625 + mv];
    var toBit = BIT[to];
    for (var i = 0; i < 50; i++) {
      var s = SQUARES[i];
      if (!(s & opp)) {
        score += (WEIGHT[pop32(next & s)] - WEIGHT[pop32(my & s)]) * 10;
      } else if (pop32(s & opp) === 3 && !(s & my) && (s & toBit)) {
        score += 450;
      }
    }
    return score;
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
    if (deadline > 0 && (nodes & 2047) === 0 && Date.now() >= deadline) {
      cutoff = 1;
      return 1;
    }
    return 0;
  }

  function threatLeaf(ply) {
    var oppwin = winningMove(turn ^ 1);
    if (oppwin < 0) return evaluation();
    var base = ply * 32;
    var count = genMoves(base);
    var best = -INF;
    var defenses = 0;
    for (var i = 0; i < count; i++) {
      var mv = moveBuf[base + i];
      var f = (mv / 25) | 0;
      var t = mv % 25;
      var side = turn;
      var oldLast = side === 0 ? lastB : lastW;
      var oldHi = hashHi;
      var oldLo = hashLo;
      var nextMine;
      if (side === 0) {
        black = (black ^ BIT[f]) | BIT[t];
        nextMine = black;
        lastB = mv;
      } else {
        white = (white ^ BIT[f]) | BIT[t];
        nextMine = white;
        lastW = mv;
      }
      turn ^= 1;
      var win = isSquare(nextMine);
      if (win) {
        turn ^= 1;
        if (side === 0) {
          black = (black ^ BIT[t]) | BIT[f];
          lastB = oldLast;
        } else {
          white = (white ^ BIT[t]) | BIT[f];
          lastW = oldLast;
        }
        hashHi = oldHi;
        hashLo = oldLo;
        return MATE - ply - 1;
      }
      var threatened = winningMove(turn) >= 0;
      if (!threatened) {
        defenses++;
        var v = -evaluation();
        if (v > best) best = v;
      }
      turn ^= 1;
      if (side === 0) {
        black = (black ^ BIT[t]) | BIT[f];
        lastB = oldLast;
      } else {
        white = (white ^ BIT[t]) | BIT[f];
        lastW = oldLast;
      }
      hashHi = oldHi;
      hashLo = oldLo;
    }
    if (!defenses) return -MATE + ply + 2;
    return best;
  }

  function search(depth, alpha, beta, ply) {
    nodes++;
    if (shouldStop()) return 0;
    var direct = winningMove(turn);
    if (direct >= 0) return MATE - ply - 1;
    if (depth <= 0 || ply >= MAX_PLY - 1) return threatLeaf(ply);

    var slot = (hashHi ^ hashLo) & TT_MASK;
    var ttmove = -1;
    var original = alpha;
    if (ttUsed[slot] && ttHashHi[slot] === hashHi && ttHashLo[slot] === hashLo) {
      ttmove = ttMove[slot];
      if (ttDepth[slot] >= depth) {
        ttHits++;
        var tv = ttVal[slot];
        if (tv > MATEBOUND) tv -= ply;
        if (tv < -MATEBOUND) tv += ply;
        var fl = ttFlag[slot];
        if (fl === WINFLAG) return tv;
        if (fl === LOWFLAG && tv >= beta) return tv;
        if (fl === UPFLAG && tv <= alpha) return tv;
      }
    }

    var base = ply * 32;
    var cnt = genMoves(base);
    if (!cnt) return -MATE + ply;
    for (var i = 0; i < cnt; i++) {
      rankBuf[base + i] = rankMove(moveBuf[base + i], ttmove, ply);
    }
    sortMoves(base, cnt);

    var best = -INF;
    var bestmove = moveBuf[base];
    var side = turn;
    var zSideOff = side * 25;
    var zlSideOff = side * 626;

    for (var k = 0; k < cnt; k++) {
      var mv = moveBuf[base + k];
      var f = (mv / 25) | 0;
      var t = mv % 25;
      var oldHi = hashHi;
      var oldLo = hashLo;
      var oldLast = side === 0 ? lastB : lastW;
      var nextMine;

      if (side === 0) {
        black = (black ^ BIT[f]) | BIT[t];
        nextMine = black;
        lastB = mv;
      } else {
        white = (white ^ BIT[f]) | BIT[t];
        nextMine = white;
        lastW = mv;
      }
      hashHi ^= ZOB_HI[zSideOff + f] ^ ZOB_HI[zSideOff + t] ^ ZLAST_HI[zlSideOff + oldLast + 1] ^ ZLAST_HI[zlSideOff + mv + 1] ^ ZTURN_HI;
      hashLo ^= ZOB_LO[zSideOff + f] ^ ZOB_LO[zSideOff + t] ^ ZLAST_LO[zlSideOff + oldLast + 1] ^ ZLAST_LO[zlSideOff + mv + 1] ^ ZTURN_LO;
      turn = side ^ 1;

      var v;
      if (isSquare(nextMine)) {
        v = MATE - ply - 1;
      } else if (k === 0) {
        v = -search(depth - 1, -beta, -alpha, ply + 1);
      } else {
        v = -search(depth - 1, -alpha - 1, -alpha, ply + 1);
        if (!cutoff && v > alpha && v < beta) {
          v = -search(depth - 1, -beta, -alpha, ply + 1);
        }
      }

      turn = side;
      if (side === 0) {
        black = (black ^ BIT[t]) | BIT[f];
        lastB = oldLast;
      } else {
        white = (white ^ BIT[t]) | BIT[f];
        lastW = oldLast;
      }
      hashHi = oldHi;
      hashLo = oldLo;

      if (cutoff) return 0;
      if (v > best) {
        best = v;
        bestmove = mv;
      }
      if (v > alpha) alpha = v;
      if (alpha >= beta) {
        var hOff = side * 625;
        hist[hOff + mv] += depth * depth;
        if (hist[hOff + mv] > 1000000) {
          for (var hi = 0; hi < 625; hi++) hist[hOff + hi] = (hist[hOff + hi] / 2) | 0;
        }
        if (killer0[ply] !== mv) {
          killer1[ply] = killer0[ply];
          killer0[ply] = mv;
        }
        break;
      }
    }

    var oldDepth = ttUsed[slot] ? ttDepth[slot] : -1;
    if ((ttUsed[slot] && ttHashHi[slot] === hashHi && ttHashLo[slot] === hashLo) || oldDepth <= depth || (nodes & 7) === 0) {
      var storeV = best;
      if (storeV > MATEBOUND) storeV += ply;
      if (storeV < -MATEBOUND) storeV -= ply;
      ttHashHi[slot] = hashHi;
      ttHashLo[slot] = hashLo;
      ttVal[slot] = storeV;
      ttMove[slot] = bestmove;
      ttDepth[slot] = depth;
      ttFlag[slot] = best <= original ? UPFLAG : best >= beta ? LOWFLAG : WINFLAG;
      ttUsed[slot] = 1;
    }
    return best;
  }

  function root(depth, previous) {
    var cnt = genMoves(0);
    if (!cnt) return { move: -1, score: -MATE };
    for (var i = 0; i < cnt; i++) {
      rankBuf[i] = rankMove(moveBuf[i], previous, 0);
    }
    sortMoves(0, cnt);

    var alpha = -INF;
    var beta = INF;
    var best = -INF;
    var bestmove = moveBuf[0];
    var side = turn;
    var zSideOff = side * 25;
    var zlSideOff = side * 626;

    for (var k = 0; k < cnt; k++) {
      var mv = moveBuf[k];
      var f = (mv / 25) | 0;
      var t = mv % 25;
      var oldHi = hashHi;
      var oldLo = hashLo;
      var oldLast = side === 0 ? lastB : lastW;
      var nextMine;

      if (side === 0) {
        black = (black ^ BIT[f]) | BIT[t];
        nextMine = black;
        lastB = mv;
      } else {
        white = (white ^ BIT[f]) | BIT[t];
        nextMine = white;
        lastW = mv;
      }
      hashHi ^= ZOB_HI[zSideOff + f] ^ ZOB_HI[zSideOff + t] ^ ZLAST_HI[zlSideOff + oldLast + 1] ^ ZLAST_HI[zlSideOff + mv + 1] ^ ZTURN_HI;
      hashLo ^= ZOB_LO[zSideOff + f] ^ ZOB_LO[zSideOff + t] ^ ZLAST_LO[zlSideOff + oldLast + 1] ^ ZLAST_LO[zlSideOff + mv + 1] ^ ZTURN_LO;
      turn = side ^ 1;

      var v;
      if (isSquare(nextMine)) {
        v = MATE - 1;
      } else if (k === 0) {
        v = -search(depth - 1, -beta, -alpha, 1);
      } else {
        v = -search(depth - 1, -alpha - 1, -alpha, 1);
        if (!cutoff && v > alpha && v < beta) {
          v = -search(depth - 1, -beta, -alpha, 1);
        }
      }

      turn = side;
      if (side === 0) {
        black = (black ^ BIT[t]) | BIT[f];
        lastB = oldLast;
      } else {
        white = (white ^ BIT[t]) | BIT[f];
        lastW = oldLast;
      }
      hashHi = oldHi;
      hashLo = oldLo;

      if (cutoff) return { move: -1, score: 0 };
      if (v > best) {
        best = v;
        bestmove = mv;
      }
      if (v > alpha) alpha = v;
    }
    return { move: bestmove, score: best };
  }

  function searchLimited(b, w, side, lb, lw, level, ms, maxNodes, maxDepth) {
    setup(b, w, side, lb, lw);
    var budgetDepth = level === 8 ? 12 : level === 9 ? 18 : 30;
    if (level < 8) budgetDepth = 10;
    if (level > 10) budgetDepth = 30;
    if (maxDepth > 0) budgetDepth = maxDepth > MAX_PLY - 1 ? MAX_PLY - 1 : maxDepth;
    nodeLimit = maxNodes > 0 ? maxNodes : 15000000;
    if (ms < 0) {
      deadline = 0;
    } else {
      var limit = ms > 0 ? ms : level === 8 ? 450 : level === 9 ? 1600 : 4500;
      if (limit > 30000) limit = 30000;
      deadline = Date.now() + limit;
    }
    nodes = 0;
    ttHits = 0;
    cutoff = 0;
    finishedDepth = 0;
    finishedScore = 0;

    var cnt = genMoves(0);
    if (cnt === 0) return -1;
    var wm = winningMove(turn);
    if (wm >= 0) {
      finishedDepth = 1;
      finishedScore = MATE - 1;
      return wm;
    }
    var best = moveBuf[0];
    for (var depth = 1; depth <= budgetDepth; depth++) {
      var res = root(depth, best);
      if (cutoff || res.move < 0) break;
      best = res.move;
      finishedScore = res.score;
      finishedDepth = depth;
      if (res.score >= MATEBOUND || res.score <= -MATEBOUND) break;
    }
    return best;
  }

  function clearTT() {
    ttUsed.fill(0);
    hist.fill(0);
    killer0.fill(0);
    killer1.fill(0);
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
      // forbiddenReturn=(from->to) means previous move was (to->from)
      var prevEnc = fbTo * 25 + fbFrom;
      if (side === 0) lb = prevEnc;
      else lw = prevEnc;
    }

    var level = typeof opts.level === 'number' ? opts.level : 10; // QDX3
    var defaultBudget = Math.min(4000, Math.max(400, Math.floor((req.timeLimitMs || 10000) * 0.40)));
    var budgetMs = typeof opts.budgetMs === 'number' ? opts.budgetMs : defaultBudget;
    var maxNodes = typeof opts.maxNodes === 'number' ? opts.maxNodes : 0;
    var maxDepth = typeof opts.maxDepth === 'number' ? opts.maxDepth : 0;

    var mv = searchLimited(b, w, side, lb, lw, level, budgetMs, maxNodes, maxDepth);
    if (mv < 0) throw new Error('No legal moves available');
    var fromIdx = (mv / 25) | 0;
    var toIdx = mv % 25;
    var evalLabel =
      finishedScore >= MATEBOUND
        ? '必勝(+' + finishedScore + ')'
        : finishedScore <= -MATEBOUND
        ? '必敗(' + finishedScore + ')'
        : '評価' + (finishedScore >= 0 ? '+' : '') + finishedScore;
    var nodeLabel = nodes >= 10000 ? (nodes / 10000).toFixed(1) + '万局面' : nodes + '局面';
    return {
      move: {
        type: 'move',
        from: [(fromIdx / 5) | 0, fromIdx % 5],
        to: [(toIdx / 5) | 0, toIdx % 5]
      },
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
    getStats: function () {
      return { depth: finishedDepth, score: finishedScore, nodes: nodes, ttHits: ttHits, squares: (initData(), squareCount) };
    }
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    AI_PROFILE: AI_PROFILE,
    QuadivexQdxAI: QuadivexQdxAI,
    doGet: doGet,
    doPost: doPost
  };
}
