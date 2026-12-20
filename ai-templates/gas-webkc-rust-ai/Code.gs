/**
 * 形四 AI 対局場（Keishi AI Arena） - WebKC (Rust版 レベル7) 完全移植版 Web AI
 *
 * 原典: lipoyang/WebKC (src/board.rs, src/engine.rs)
 * License: MIT License — Copyright (c) 2026 Bizan Nishimura
 *   https://github.com/lipoyang/WebKC
 *
 * アルゴリズム（原典忠実移植）:
 * - アルファベータ探索（既定レベル7・固定深さ）
 * - 静的評価: 自乗形四率 SKR = floor(100 * 2 * minDistSq / maxDistSq) の差 + 乱数(-10..+10) を [-99, 99] にクランプ
 * - 詰み評価: ±(maxDepth - depth) * 100
 * - 移動順序: 石インデックス順(x + y*5) -> dx 外ループ -> dy 内ループ（うろちょろ禁止あり）
 *
 * ※ WebKC 本体は移動フェーズのみを探索するため、本 Web AI は「準形四（initial_position）」専用です。
 * ※ ブラウザ版と同じレベル7で動作させ、GAS の持ち時間制限超過が起きそうな場合のみ
 *    直前完了深さの手を安全に返す時間ガードを備えています。
 */

var AI_PROFILE = {
  name: 'WebKC-Rust',
  author: 'Bizan Nishimura (port)',
  version: '1.0.0',
  comment: 'WebKC Rust版レベル7 完全移植（準形四専用・SKR+αβ）',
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
          error: 'WebKC-Rust は準形四（initial_position・移動フェーズ）専用です。ルールで「準形四」を選択してください。'
        });
      }
      var result = WebKcRustAI.chooseMove(req);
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

var WebKcRustAI = (function () {
  'use strict';

  var BLACK = 0;
  var WHITE = 1;
  var SIZE = 5;
  var MAX_MOVE = 32;
  var INT_MIN = -2147483648;
  var INT_MAX = 2147483647;

  var BIT_POS_X = new Int32Array([
    0, 1, 2, 3, 4,
    0, 1, 2, 3, 4,
    0, 1, 2, 3, 4,
    0, 1, 2, 3, 4,
    0, 1, 2, 3, 4
  ]);
  var BIT_POS_Y = new Int32Array([
    0, 0, 0, 0, 0,
    1, 1, 1, 1, 1,
    2, 2, 2, 2, 2,
    3, 3, 3, 3, 3,
    4, 4, 4, 4, 4
  ]);

  function ctz32(n) {
    return 31 - Math.clz32(n & -n);
  }

  // Exact square check from WebKC src/board.rs
  function isSquareBits(stones) {
    // 端四
    if (stones === 0x1100011) return true;
    // 菱四
    if (stones === 0x0404404) return true;
    // 崩四
    if (stones === 0x0808202 || stones === 0x0280028) return true;
    // 格四
    if (stones & 0x0000063) {
      if (stones === 0x0048009) return true;
      if ((stones >>> 1) === 0x0048009) return true;
      if ((stones >>> 5) === 0x0048009) return true;
      if ((stones >>> 6) === 0x0048009) return true;
    }
    // 桂四
    if (stones & 0x000018c) {
      if (stones === 0x0012024) return true;
      if ((stones >>> 1) === 0x0012024) return true;
      if ((stones >>> 5) === 0x0012024) return true;
      if ((stones >>> 6) === 0x0012024) return true;
    }
    if (stones & 0x00000c6) {
      if (stones === 0x0020502) return true;
      if ((stones >>> 1) === 0x0020502) return true;
      if ((stones >>> 5) === 0x0020502) return true;
      if ((stones >>> 6) === 0x0020502) return true;
    }
    if (stones === 0) return false;
    var tz = ctz32(stones);
    var x = BIT_POS_X[tz];
    var y = BIT_POS_Y[tz];
    // 間四
    if ((stones & 0x0001ce7) && x <= 2 && y <= 2) {
      if ((stones >>> tz) === 0x0001405) return true;
    }
    // 十四
    if ((stones & 0x00039ce) && x >= 1 && x <= 3 && y <= 2) {
      if ((stones >>> (tz - 1)) === 0x00008a2) return true;
    }
    // 方四
    if ((stones & 0x007bdef) && x <= 3 && y <= 3) {
      if ((stones >>> tz) === 0x0000063) return true;
    }
    return false;
  }

  // Exact Square Keishi Rate (SKR: 0..100) from WebKC src/engine.rs
  function getSkr(stones) {
    var sx0 = 0, sx1 = 0, sx2 = 0, sx3 = 0;
    var sy0 = 0, sy1 = 0, sy2 = 0, sy3 = 0;
    var idx = 0;
    var s = stones;
    while (s !== 0 && idx < 4) {
      var pos = ctz32(s);
      s &= s - 1;
      var x = BIT_POS_X[pos];
      var y = BIT_POS_Y[pos];
      if (idx === 0) { sx0 = x; sy0 = y; }
      else if (idx === 1) { sx1 = x; sy1 = y; }
      else if (idx === 2) { sx2 = x; sy2 = y; }
      else { sx3 = x; sy3 = y; }
      idx++;
    }
    if (idx !== 4) return 0;

    var minD = INT_MAX;
    var maxD = INT_MIN;
    var dx, dy, d;

    dx = sx0 - sx1; dy = sy0 - sy1; d = dx * dx + dy * dy; if (d < minD) minD = d; if (d > maxD) maxD = d;
    dx = sx0 - sx2; dy = sy0 - sy2; d = dx * dx + dy * dy; if (d < minD) minD = d; if (d > maxD) maxD = d;
    dx = sx0 - sx3; dy = sy0 - sy3; d = dx * dx + dy * dy; if (d < minD) minD = d; if (d > maxD) maxD = d;
    dx = sx1 - sx2; dy = sy1 - sy2; d = dx * dx + dy * dy; if (d < minD) minD = d; if (d > maxD) maxD = d;
    dx = sx1 - sx3; dy = sy1 - sy3; d = dx * dx + dy * dy; if (d < minD) minD = d; if (d > maxD) maxD = d;
    dx = sx2 - sx3; dy = sy2 - sy3; d = dx * dx + dy * dy; if (d < minD) minD = d; if (d > maxD) maxD = d;

    if (maxD === 0) return 0;
    return ((100 * 2 * minD) / maxD) | 0;
  }

  // Flat preallocated move buffers (max depth <= 12)
  var moveBuf = new Int32Array(16 * MAX_MOVE);

  var myOrder = BLACK;
  var hisOrder = WHITE;
  var maxDepth = 7;
  var bestMove = -1;
  var nodes = 0;
  var deadline = 0;
  var aborted = false;

  // Deterministic optional RNG override for tests, Math.random() by default
  var randInt = function () {
    return ((Math.random() * 21) | 0) - 10; // -10..=10 inclusive
  };

  function enumNextMoves(black, white, turn, lastB, lastW, base) {
    var count = 0;
    var stones = turn === BLACK ? black : white;
    var last = turn === BLACK ? lastB : lastW;
    // last = (fromIdx << 5) | toIdx; forbidden return is from=toIdx, to=fromIdx
    var banFrom = last >= 0 ? last & 31 : -1;
    var banTo = last >= 0 ? last >> 5 : -1;
    var occupied = black | white;

    var cnt = 0;
    while (stones !== 0 && cnt < 4) {
      var tz = ctz32(stones);
      stones &= stones - 1;
      var x = BIT_POS_X[tz];
      var y = BIT_POS_Y[tz];
      cnt++;

      var dx1 = x > 0 ? x - 1 : 0;
      var dx2 = x < SIZE - 1 ? x + 1 : SIZE - 1;
      var dy1 = y > 0 ? y - 1 : 0;
      var dy2 = y < SIZE - 1 ? y + 1 : SIZE - 1;

      for (var dx = dx1; dx <= dx2; dx++) {
        for (var dy = dy1; dy <= dy2; dy++) {
          if (dx === x && dy === y) continue;
          var toIdx = dx + dy * SIZE;
          if ((1 << toIdx) & occupied) continue;
          if (tz === banFrom && toIdx === banTo) continue;
          moveBuf[base + count++] = (tz << 5) | toIdx;
        }
      }
    }
    return count;
  }

  function readAlphaBeta(black, white, turn, lastB, lastW, depth, alpha, beta) {
    nodes++;
    if (deadline > 0 && (nodes & 2047) === 0 && Date.now() >= deadline) {
      aborted = true;
      return 0;
    }

    var hisStones = hisOrder === BLACK ? black : white;
    var hisEval = getSkr(hisStones);

    var base = depth * MAX_MOVE;
    var moveCount = enumNextMoves(black, white, turn, lastB, lastW, base);
    var player = turn;
    var isMe = player === myOrder;

    for (var i = 0; i < moveCount; i++) {
      var mv = moveBuf[base + i];
      var fromIdx = mv >> 5;
      var toIdx = mv & 31;
      var nextBlack = black;
      var nextWhite = white;
      var nextLastB = lastB;
      var nextLastW = lastW;
      var movedStones;

      if (player === BLACK) {
        nextBlack = (black ^ (1 << fromIdx)) | (1 << toIdx);
        nextLastB = mv;
        movedStones = nextBlack;
      } else {
        nextWhite = (white ^ (1 << fromIdx)) | (1 << toIdx);
        nextLastW = mv;
        movedStones = nextWhite;
      }

      var ev;
      if (isSquareBits(movedStones)) {
        ev = isMe ? (maxDepth - depth) * 100 : -(maxDepth - depth) * 100;
      } else if (depth + 1 === maxDepth) {
        var myStones = myOrder === BLACK ? nextBlack : nextWhite;
        var myEval = getSkr(myStones);
        ev = myEval - hisEval + randInt();
        if (ev >= 100) ev = 99;
        if (ev <= -100) ev = -99;
      } else {
        ev = readAlphaBeta(nextBlack, nextWhite, 1 - player, nextLastB, nextLastW, depth + 1, alpha, beta);
        if (aborted) return 0;
      }

      if (isMe && ev > alpha) {
        alpha = ev;
        if (depth === 0) bestMove = mv;
        if (alpha >= beta) {
          alpha = beta;
          break;
        }
      }
      if (!isMe && ev < beta) {
        beta = ev;
        if (beta <= alpha) {
          beta = alpha;
          break;
        }
      }
    }

    return isMe ? alpha : beta;
  }

  function encodeLastMove(lm) {
    if (!lm || !lm.from || !lm.to) return -1;
    var f = lm.from[0] * 5 + lm.from[1];
    var t = lm.to[0] * 5 + lm.to[1];
    return (f << 5) | t;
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
    var turn = req.turn === 'black' ? BLACK : WHITE;
    var lastB = encodeLastMove(req.lastMoveByPlayer && req.lastMoveByPlayer.black);
    var lastW = encodeLastMove(req.lastMoveByPlayer && req.lastMoveByPlayer.white);
    if (req.forbiddenReturn && req.forbiddenReturn.from && req.forbiddenReturn.to) {
      var fbFrom = req.forbiddenReturn.from[0] * 5 + req.forbiddenReturn.from[1];
      var fbTo = req.forbiddenReturn.to[0] * 5 + req.forbiddenReturn.to[1];
      var prev = (fbTo << 5) | fbFrom;
      if (turn === BLACK) lastB = prev;
      else lastW = prev;
    }

    var targetLevel = typeof opts.level === 'number' ? opts.level : 7;
    var budgetMs =
      typeof opts.budgetMs === 'number'
        ? opts.budgetMs
        : Math.min(4500, Math.max(500, Math.floor((req.timeLimitMs || 10000) * 0.45)));
    if (typeof opts.randFn === 'function') {
      randInt = opts.randFn;
    }

    myOrder = turn;
    hisOrder = 1 - turn;
    nodes = 0;
    aborted = false;
    deadline = budgetMs > 0 ? Date.now() + budgetMs : 0;

    // 既定は忠実なレベル7探索。時間制限の安全ガードとして段階的に試行し、
    // 期限内に完了した最も深い手（通常はそのままレベル7）を採用する。
    var useDirect = opts.directLevel === true || budgetMs <= 0;
    var finalMove = -1;
    var finalScore = 0;
    var depthReached = 0;

    if (useDirect) {
      maxDepth = targetLevel;
      bestMove = -1;
      var scDirect = readAlphaBeta(b, w, turn, lastB, lastW, 0, INT_MIN, INT_MAX);
      finalMove = bestMove;
      finalScore = scDirect;
      depthReached = targetLevel;
    } else {
      // 安全確保のため、まず高速にレベル1〜5を完了させ、続けてレベル6・7へ進む
      var startD = targetLevel >= 5 ? 5 : targetLevel;
      for (var d = 1; d <= targetLevel; d++) {
        if (d > 1 && d < startD) continue;
        maxDepth = d;
        bestMove = -1;
        aborted = false;
        var sc = readAlphaBeta(b, w, turn, lastB, lastW, 0, INT_MIN, INT_MAX);
        if (!aborted && bestMove >= 0) {
          finalMove = bestMove;
          finalScore = sc;
          depthReached = d;
          if (sc >= 100 || sc <= -100) break; // 必勝/必敗確定
        } else {
          break;
        }
        if (Date.now() >= deadline) break;
      }
    }

    if (finalMove < 0) {
      // フォールバック（時間切れ時でも合法手を返す）
      var fallbackCnt = enumNextMoves(b, w, turn, lastB, lastW, 0);
      if (fallbackCnt === 0) throw new Error('No legal moves available');
      finalMove = moveBuf[0];
      depthReached = 0;
    }

    var fromIdx = finalMove >> 5;
    var toIdx = finalMove & 31;
    var evalLabel =
      finalScore >= 100
        ? '必勝(+' + finalScore + ')'
        : finalScore <= -100
        ? '必敗(' + finalScore + ')'
        : '評価' + (finalScore >= 0 ? '+' : '') + finalScore;
    var nodeLabel = nodes >= 10000 ? (nodes / 10000).toFixed(1) + '万局面' : nodes + '局面';
    return {
      move: {
        type: 'move',
        from: [(fromIdx / 5) | 0, fromIdx % 5],
        to: [(toIdx / 5) | 0, toIdx % 5]
      },
      score: finalScore,
      depth: depthReached,
      nodes: nodes,
      comment: '先読み' + depthReached + '手 / ' + evalLabel + ' / ' + nodeLabel
    };
  }

  return {
    chooseMove: chooseMove,
    getSkr: getSkr,
    isSquareBits: isSquareBits
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    AI_PROFILE: AI_PROFILE,
    WebKcRustAI: WebKcRustAI,
    doGet: doGet,
    doPost: doPost
  };
}
