/**
 * 形四（Keishi）AI対戦アリーナ - 配布用サンプルAI（強AI：超むずAI移植版）
 *
 * 既存 app-game-keishi/ai_engine.js の高速ビットボード探索エンジン
 * （全50正方形ビットマスク・Zobristハッシュ・置換表・反復深化PVS Alpha-Beta Negamax・
 *   3頂点リーチ評価・機動性評価）を Google Apps Script (V8) 向けに移植した強AIです。
 *
 * 使い方:
 * 1. Google Apps Script (https://script.google.com/) で新規プロジェクトを作成
 * 2. この Code.gs を貼り付けて AI_PROFILE の name / author を変更（任意）
 * 3. 「デプロイ > 新しいデプロイ > ウェブアプリ」で
 *    「次のユーザーとして実行: 自分」「アクセスできるユーザー: 全員」で公開
 * 4. 発行された URL を大会アリーナの「1. 参加者一覧」へ登録！
 */

var AI_PROFILE = {
  name: 'KeishiStrongAI',
  author: 'KeishiArena',
  version: '1.0.0',
  comment: 'ビットボード反復深化PVS探索AI（超むず移植版）',
  supportedModes: ['standard', 'initial_position']
};

function doGet() {
  return ContentService.createTextOutput(
    JSON.stringify({
      ok: true,
      name: AI_PROFILE.name,
      author: AI_PROFILE.author,
      version: AI_PROFILE.version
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
      var result = StrongKeishiAI.chooseMove(req);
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

var StrongKeishiAI = (function () {
  'use strict';

  // ===========================================================================
  // 1. 5x5盤面の正方形パターン事前計算（全50通り: 軸平行30 + 斜め20）
  // ===========================================================================
  var SQUARES = [];
  var SQUARE_MASK_SET = new Set();
  var THREAT_PATTERNS = [];
  var ADJ_MASKS = new Int32Array(25);
  var CELL_WEIGHTS = new Int32Array(25);

  (function precomputeGeometry() {
    for (var r = 0; r < 5; r++) {
      for (var c = 0; c < 5; c++) {
        var idx = r * 5 + c;
        var adj = 0;
        for (var dr = -1; dr <= 1; dr++) {
          for (var dc = -1; dc <= 1; dc++) {
            if (dr === 0 && dc === 0) continue;
            var nr = r + dr;
            var nc = c + dc;
            if (nr >= 0 && nr < 5 && nc >= 0 && nc < 5) {
              adj |= 1 << (nr * 5 + nc);
            }
          }
        }
        ADJ_MASKS[idx] = adj;
      }
    }

    var seen = new Set();
    for (var r0 = 0; r0 < 5; r0++) {
      for (var c0 = 0; c0 < 5; c0++) {
        for (var d1 = 0; d1 < 5; d1++) {
          for (var d2 = 0; d2 < 5; d2++) {
            if (d1 === 0 && d2 === 0) continue;
            var pts = [
              { row: r0, col: c0 },
              { row: r0 + d1, col: c0 + d2 },
              { row: r0 + d1 - d2, col: c0 + d2 + d1 },
              { row: r0 - d2, col: c0 + d1 }
            ];
            var inside = true;
            var mask = 0;
            for (var p = 0; p < 4; p++) {
              if (pts[p].row < 0 || pts[p].row >= 5 || pts[p].col < 0 || pts[p].col >= 5) {
                inside = false;
                break;
              }
              mask |= 1 << (pts[p].row * 5 + pts[p].col);
            }
            if (inside && !seen.has(mask)) {
              seen.add(mask);
              var isTilted = d1 !== 0 && d2 !== 0;
              SQUARES.push({ mask: mask, points: pts, isTilted: isTilted });
              SQUARE_MASK_SET.add(mask);
              for (var q = 0; q < 4; q++) {
                CELL_WEIGHTS[pts[q].row * 5 + pts[q].col] += isTilted ? 3 : 4;
              }
            }
          }
        }
      }
    }

    for (var s = 0; s < SQUARES.length; s++) {
      var sq = SQUARES[s];
      for (var i = 0; i < 4; i++) {
        var miss = sq.points[i];
        var missIdx = miss.row * 5 + miss.col;
        var missBit = 1 << missIdx;
        THREAT_PATTERNS.push({
          mask3: sq.mask ^ missBit,
          missingIdx: missIdx,
          missingBit: missBit,
          isTilted: sq.isTilted,
          adjMask: ADJ_MASKS[missIdx]
        });
      }
    }
  })();

  // ===========================================================================
  // 2. ビット演算 ＆ Zobrist ハッシュ
  // ===========================================================================
  function popcount(n) {
    var c = 0;
    var x = n;
    while (x) {
      x &= x - 1;
      c++;
    }
    return c;
  }

  function ctz(n) {
    return 31 - Math.clz32(n & -n);
  }

  var ZOBRIST_BLACK_HI = new Int32Array(25);
  var ZOBRIST_BLACK_LO = new Int32Array(25);
  var ZOBRIST_WHITE_HI = new Int32Array(25);
  var ZOBRIST_WHITE_LO = new Int32Array(25);
  var ZOBRIST_TURN_HI = 0x5a3c9e17;
  var ZOBRIST_TURN_LO = 0x2f81b4d3;
  var ZOBRIST_BAN_HI = new Int32Array(625);
  var ZOBRIST_BAN_LO = new Int32Array(625);

  (function initZobrist() {
    var seed = 0x12345678;
    function nextRand() {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return seed | 0;
    }
    for (var i = 0; i < 25; i++) {
      ZOBRIST_BLACK_HI[i] = nextRand();
      ZOBRIST_BLACK_LO[i] = nextRand();
      ZOBRIST_WHITE_HI[i] = nextRand();
      ZOBRIST_WHITE_LO[i] = nextRand();
    }
    for (var k = 0; k < 625; k++) {
      ZOBRIST_BAN_HI[k] = nextRand();
      ZOBRIST_BAN_LO[k] = nextRand();
    }
  })();

  // ===========================================================================
  // 3. 高速ビットボード探索エンジン
  // ===========================================================================
  var MOVE_IS_SLIDE = 0x400;
  var WIN_SCORE = 100000;
  var TT_SIZE = 1 << 16; // 65,536 entries（GAS 実行時間＆メモリ効率に最適化）
  var TT_MASK = TT_SIZE - 1;
  var FLAG_EXACT = 0;
  var FLAG_LOWER = 1;
  var FLAG_UPPER = 2;

  function SearchEngine() {
    this.ttKeyHi = new Int32Array(TT_SIZE);
    this.ttKeyLo = new Int32Array(TT_SIZE);
    this.ttDepth = new Int8Array(TT_SIZE);
    this.ttScore = new Int32Array(TT_SIZE);
    this.ttFlag = new Uint8Array(TT_SIZE);
    this.ttMove = new Int16Array(TT_SIZE);
    this.ttGen = new Uint8Array(TT_SIZE);
    this.generation = 1;
    this.nodes = 0;
    this.deadline = 0;
    this.aborted = false;
    this.killerMoves = new Int16Array(64);
  }

  SearchEngine.prototype.generateMoves = function (myBits, oppBits, myBan, out) {
    var occupied = myBits | oppBits;
    var myCount = popcount(myBits);
    var len = 0;

    if (myCount < 4) {
      var empty = ~occupied & 0x1ffffff;
      while (empty) {
        var idx = ctz(empty);
        out[len++] = idx;
        empty &= empty - 1;
      }
    } else {
      var pieces = myBits;
      while (pieces) {
        var fromIdx = ctz(pieces);
        var targets = ADJ_MASKS[fromIdx] & ~occupied;
        while (targets) {
          var toIdx = ctz(targets);
          var pair = (fromIdx << 5) | toIdx;
          if (pair !== myBan) {
            out[len++] = MOVE_IS_SLIDE | pair;
          }
          targets &= targets - 1;
        }
        pieces &= pieces - 1;
      }
    }
    return len;
  };

  SearchEngine.prototype.applyMoveToBits = function (myBits, moveCode) {
    if ((moveCode & MOVE_IS_SLIDE) === 0) {
      return { nextBits: myBits | (1 << moveCode), nextBan: -1 };
    }
    var raw = moveCode & 0x3ff;
    var fromIdx = raw >> 5;
    var toIdx = raw & 31;
    return {
      nextBits: (myBits ^ (1 << fromIdx)) | (1 << toIdx),
      nextBan: (toIdx << 5) | fromIdx
    };
  };

  SearchEngine.prototype.evaluate = function (myBits, oppBits, myBan) {
    var occupied = myBits | oppBits;
    var myCount = popcount(myBits);
    var oppCount = popcount(oppBits);
    var score = 0;

    var b = myBits;
    while (b) {
      score += CELL_WEIGHTS[ctz(b)] * 6;
      b &= b - 1;
    }
    b = oppBits;
    while (b) {
      score -= CELL_WEIGHTS[ctz(b)] * 6;
      b &= b - 1;
    }

    var myImmediate = 0;
    var oppImmediate = 0;
    var myPotential = 0;
    var oppPotential = 0;

    if (myCount >= 3 || oppCount >= 3) {
      for (var i = 0; i < THREAT_PATTERNS.length; i++) {
        var tp = THREAT_PATTERNS[i];
        if (myCount >= 3 && (myBits & tp.mask3) === tp.mask3) {
          if ((occupied & tp.missingBit) === 0) {
            if (myCount < 4) {
              myImmediate++;
            } else {
              var fourth = myBits ^ tp.mask3;
              if (fourth & tp.adjMask) {
                if (((ctz(fourth) << 5) | tp.missingIdx) !== myBan) {
                  myImmediate++;
                }
              } else {
                myPotential++;
              }
            }
          } else if (oppBits & tp.missingBit) {
            score += 18;
          }
        }

        if (oppCount >= 3 && (oppBits & tp.mask3) === tp.mask3) {
          if ((occupied & tp.missingBit) === 0) {
            if (oppCount < 4) {
              oppImmediate++;
            } else {
              var oppFourth = oppBits ^ tp.mask3;
              if (oppFourth & tp.adjMask) {
                oppImmediate++;
              } else {
                oppPotential++;
              }
            }
          } else if (myBits & tp.missingBit) {
            score += 28;
          }
        }
      }
    }

    if (myImmediate > 0) {
      return WIN_SCORE - 200;
    }

    score += myPotential * 145;
    score -= oppImmediate * 540;
    score -= oppPotential * 125;
    if (oppImmediate >= 2) score -= 1200;

    var myPairs = 0;
    var oppPairs = 0;
    for (var s = 0; s < SQUARES.length; s++) {
      var mask = SQUARES[s].mask;
      var myIn = myBits & mask;
      var oppIn = oppBits & mask;
      if (myIn && !oppIn && popcount(myIn) === 2) myPairs++;
      else if (oppIn && !myIn && popcount(oppIn) === 2) oppPairs++;
    }
    score += (myPairs - oppPairs) * 30;

    if (myCount === 4) {
      var mob = 0;
      var p1 = myBits;
      while (p1) {
        mob += popcount(ADJ_MASKS[ctz(p1)] & ~occupied);
        p1 &= p1 - 1;
      }
      score += mob * 8;
    }
    if (oppCount === 4) {
      var oppMob = 0;
      var p2 = oppBits;
      while (p2) {
        oppMob += popcount(ADJ_MASKS[ctz(p2)] & ~occupied);
        p2 &= p2 - 1;
      }
      score -= oppMob * 8;
    }
    return score;
  };

  SearchEngine.prototype.computeHash = function (black, white, turn, banBlack, banWhite) {
    var hi = 0;
    var lo = 0;
    var b = black;
    while (b) {
      var idx = ctz(b);
      hi ^= ZOBRIST_BLACK_HI[idx];
      lo ^= ZOBRIST_BLACK_LO[idx];
      b &= b - 1;
    }
    var w = white;
    while (w) {
      var wIdx = ctz(w);
      hi ^= ZOBRIST_WHITE_HI[wIdx];
      lo ^= ZOBRIST_WHITE_LO[wIdx];
      w &= w - 1;
    }
    if (turn === 1) {
      hi ^= ZOBRIST_TURN_HI;
      lo ^= ZOBRIST_TURN_LO;
    }
    if (banBlack >= 0) {
      var kb = ((banBlack >> 5) * 25 + (banBlack & 31)) % 625;
      hi ^= ZOBRIST_BAN_HI[kb];
      lo ^= ZOBRIST_BAN_LO[kb];
    }
    if (banWhite >= 0) {
      var kw = ((banWhite >> 5) * 25 + (banWhite & 31)) % 625;
      hi ^= ZOBRIST_BAN_LO[kw];
      lo ^= ZOBRIST_BAN_HI[kw];
    }
    return { hi: hi, lo: lo };
  };

  SearchEngine.prototype.storeTT = function (idx, hi, lo, depth, score, flag, move) {
    if (this.ttGen[idx] !== this.generation || this.ttDepth[idx] <= depth) {
      this.ttKeyHi[idx] = hi;
      this.ttKeyLo[idx] = lo;
      this.ttDepth[idx] = depth;
      this.ttScore[idx] = score;
      this.ttFlag[idx] = flag;
      this.ttMove[idx] = move;
      this.ttGen[idx] = this.generation;
    }
  };

  SearchEngine.prototype.negamax = function (black, white, turn, banBlack, banWhite, depth, alpha, beta, ply) {
    this.nodes++;
    if ((this.nodes & 1023) === 0 && Date.now() >= this.deadline) {
      this.aborted = true;
      return 0;
    }

    var myBits = turn === 0 ? black : white;
    var oppBits = turn === 0 ? white : black;
    var myBan = turn === 0 ? banBlack : banWhite;

    var alphaOrig = alpha;
    var hash = this.computeHash(black, white, turn, banBlack, banWhite);
    var ttIdx = (hash.lo ^ hash.hi) & TT_MASK;
    var ttBestMove = -1;

    if (
      this.ttGen[ttIdx] === this.generation &&
      this.ttKeyHi[ttIdx] === hash.hi &&
      this.ttKeyLo[ttIdx] === hash.lo
    ) {
      ttBestMove = this.ttMove[ttIdx];
      if (this.ttDepth[ttIdx] >= depth) {
        var ttScore = this.ttScore[ttIdx];
        if (ttScore > WIN_SCORE - 1000) ttScore -= ply;
        else if (ttScore < -WIN_SCORE + 1000) ttScore += ply;

        var flag = this.ttFlag[ttIdx];
        if (flag === FLAG_EXACT) return ttScore;
        if (flag === FLAG_LOWER && ttScore > alpha) alpha = ttScore;
        else if (flag === FLAG_UPPER && ttScore < beta) beta = ttScore;
        if (alpha >= beta) return ttScore;
      }
    }

    if (depth <= 0) {
      return this.evaluate(myBits, oppBits, myBan);
    }

    var moves = new Int16Array(32);
    var moveCount = this.generateMoves(myBits, oppBits, myBan, moves);
    if (moveCount === 0) {
      return -WIN_SCORE + ply;
    }

    // 1手即勝ちチェック
    for (var i = 0; i < moveCount; i++) {
      var m0 = moves[i];
      var res0 = this.applyMoveToBits(myBits, m0);
      if (SQUARE_MASK_SET.has(res0.nextBits)) {
        this.storeTT(ttIdx, hash.hi, hash.lo, depth, WIN_SCORE - ply - 1, FLAG_EXACT, m0);
        return WIN_SCORE - ply - 1;
      }
    }

    var scores = new Int32Array(moveCount);
    var killer = ply < 64 ? this.killerMoves[ply] : -1;
    for (var s = 0; s < moveCount; s++) {
      var ms = moves[s];
      if (ms === ttBestMove) scores[s] = 1000000;
      else if (ms === killer) scores[s] = 500000;
      else scores[s] = CELL_WEIGHTS[ms & MOVE_IS_SLIDE ? ms & 31 : ms] * 10;
    }

    var bestScore = -Infinity;
    var bestMove = moves[0];

    for (var k = 0; k < moveCount; k++) {
      var bestIdx = k;
      for (var j = k + 1; j < moveCount; j++) {
        if (scores[j] > scores[bestIdx]) bestIdx = j;
      }
      if (bestIdx !== k) {
        var tm = moves[k];
        moves[k] = moves[bestIdx];
        moves[bestIdx] = tm;
        var ts = scores[k];
        scores[k] = scores[bestIdx];
        scores[bestIdx] = ts;
      }

      var mv = moves[k];
      var applied = this.applyMoveToBits(myBits, mv);
      var nextBlack = turn === 0 ? applied.nextBits : black;
      var nextWhite = turn === 1 ? applied.nextBits : white;
      var nextBanBlack = turn === 0 ? applied.nextBan : banBlack;
      var nextBanWhite = turn === 1 ? applied.nextBan : banWhite;

      var val = -this.negamax(
        nextBlack,
        nextWhite,
        1 - turn,
        nextBanBlack,
        nextBanWhite,
        depth - 1,
        -beta,
        -alpha,
        ply + 1
      );

      if (this.aborted) return 0;

      if (val > bestScore) {
        bestScore = val;
        bestMove = mv;
      }
      if (val > alpha) alpha = val;
      if (alpha >= beta) {
        if (ply < 64) this.killerMoves[ply] = mv;
        break;
      }
    }

    var storeScore = bestScore;
    if (storeScore > WIN_SCORE - 1000) storeScore += ply;
    else if (storeScore < -WIN_SCORE + 1000) storeScore -= ply;

    var outFlag = FLAG_EXACT;
    if (bestScore <= alphaOrig) outFlag = FLAG_UPPER;
    else if (bestScore >= beta) outFlag = FLAG_LOWER;
    this.storeTT(ttIdx, hash.hi, hash.lo, depth, storeScore, outFlag, bestMove);

    return bestScore;
  };

  SearchEngine.prototype.searchBest = function (state, maxDepth, budgetMs) {
    this.generation = (this.generation + 1) & 0xff;
    if (this.generation === 0) this.generation = 1;
    this.killerMoves.fill(-1);
    this.nodes = 0;
    this.aborted = false;
    this.deadline = Date.now() + budgetMs;

    var myBits = state.turn === 0 ? state.black : state.white;
    var oppBits = state.turn === 0 ? state.white : state.black;
    var myBan = state.turn === 0 ? state.banBlack : state.banWhite;

    var moves = new Int16Array(32);
    var moveCount = this.generateMoves(myBits, oppBits, myBan, moves);
    if (moveCount === 0) return null;

    var items = [];
    for (var i = 0; i < moveCount; i++) {
      var code = moves[i];
      var app = this.applyMoveToBits(myBits, code);
      var isWin = SQUARE_MASK_SET.has(app.nextBits);
      items.push({
        code: code,
        nextBits: app.nextBits,
        nextBan: app.nextBan,
        isImmediateWin: isWin,
        score: isWin ? WIN_SCORE - 1 : CELL_WEIGHTS[code & MOVE_IS_SLIDE ? code & 31 : code]
      });
    }

    // 1手勝ちがあるなら即座に採用
    for (var w = 0; w < items.length; w++) {
      if (items[w].isImmediateWin) {
        return { code: items[w].code, score: WIN_SCORE - 1, depth: 1, nodes: this.nodes };
      }
    }

    var lastCompleted = items;
    var depthReached = 0;

    for (var d = 1; d <= maxDepth; d++) {
      var currentResults = [];
      var completed = true;
      lastCompleted.sort(function (a, b) {
        return b.score - a.score;
      });

      var rootAlpha = -WIN_SCORE * 2;
      var rootBeta = WIN_SCORE * 2;

      for (var k = 0; k < lastCompleted.length; k++) {
        var it = lastCompleted[k];
        var nextBlack = state.turn === 0 ? it.nextBits : state.black;
        var nextWhite = state.turn === 1 ? it.nextBits : state.white;
        var nextBanBlack = state.turn === 0 ? it.nextBan : state.banBlack;
        var nextBanWhite = state.turn === 1 ? it.nextBan : state.banWhite;
        var sc;

        if (k > 0) {
          sc = -this.negamax(
            nextBlack,
            nextWhite,
            1 - state.turn,
            nextBanBlack,
            nextBanWhite,
            d - 1,
            -(rootAlpha + 1),
            -rootAlpha,
            1
          );
          if (!this.aborted && sc > rootAlpha) {
            sc = -this.negamax(
              nextBlack,
              nextWhite,
              1 - state.turn,
              nextBanBlack,
              nextBanWhite,
              d - 1,
              -rootBeta,
              -rootAlpha,
              1
            );
          }
        } else {
          sc = -this.negamax(
            nextBlack,
            nextWhite,
            1 - state.turn,
            nextBanBlack,
            nextBanWhite,
            d - 1,
            -rootBeta,
            -rootAlpha,
            1
          );
        }

        if (this.aborted) {
          completed = false;
          break;
        }
        if (sc > rootAlpha) rootAlpha = sc;
        currentResults.push({
          code: it.code,
          nextBits: it.nextBits,
          nextBan: it.nextBan,
          isImmediateWin: it.isImmediateWin,
          score: sc
        });
      }

      if (completed) {
        currentResults.sort(function (a, b) {
          return b.score - a.score;
        });
        lastCompleted = currentResults;
        depthReached = d;
        if (lastCompleted[0].score >= WIN_SCORE - 20 && d >= 3) break;
      } else {
        break;
      }

      if (Date.now() >= this.deadline) break;
    }

    return {
      code: lastCompleted[0].code,
      score: lastCompleted[0].score,
      depth: depthReached,
      nodes: this.nodes
    };
  };

  var sharedEngine = new SearchEngine();

  function encodeBanFromLastMove(lm) {
    if (!lm || !lm.from || !lm.to) return -1;
    var banFrom = lm.to[0] * 5 + lm.to[1];
    var banTo = lm.from[0] * 5 + lm.from[1];
    return (banFrom << 5) | banTo;
  }

  function encodeBanDirect(fb) {
    if (!fb || !fb.from || !fb.to) return -1;
    var fromIdx = fb.from[0] * 5 + fb.from[1];
    var toIdx = fb.to[0] * 5 + fb.to[1];
    return (fromIdx << 5) | toIdx;
  }

  function decodeProtocolMove(code) {
    if ((code & MOVE_IS_SLIDE) === 0) {
      return {
        type: 'place',
        to: [(code / 5) | 0, code % 5]
      };
    }
    var raw = code & 0x3ff;
    var fromIdx = raw >> 5;
    var toIdx = raw & 31;
    return {
      type: 'move',
      from: [(fromIdx / 5) | 0, fromIdx % 5],
      to: [(toIdx / 5) | 0, toIdx % 5]
    };
  }

  function chooseMove(req, options) {
    var opts = options || {};
    var black = 0;
    var white = 0;
    var board = req.board;
    for (var r = 0; r < 5; r++) {
      for (var c = 0; c < 5; c++) {
        if (board[r][c] === 'black') black |= 1 << (r * 5 + c);
        else if (board[r][c] === 'white') white |= 1 << (r * 5 + c);
      }
    }

    var turn = req.turn === 'black' ? 0 : 1;
    var banBlack = encodeBanFromLastMove(req.lastMoveByPlayer && req.lastMoveByPlayer.black);
    var banWhite = encodeBanFromLastMove(req.lastMoveByPlayer && req.lastMoveByPlayer.white);
    if (req.forbiddenReturn) {
      var directBan = encodeBanDirect(req.forbiddenReturn);
      if (turn === 0) banBlack = directBan;
      else banWhite = directBan;
    }

    var pieceCount = popcount(black | white);
    var maxDepth = typeof opts.maxDepth === 'number' ? opts.maxDepth : pieceCount < 8 ? 7 : 9;
    var defaultBudget = Math.min(1200, Math.max(200, Math.floor((req.timeLimitMs || 10000) * 0.15)));
    var budgetMs = typeof opts.budgetMs === 'number' ? opts.budgetMs : defaultBudget;

    var res = sharedEngine.searchBest(
      { black: black, white: white, turn: turn, banBlack: banBlack, banWhite: banWhite },
      maxDepth,
      budgetMs
    );
    if (!res) {
      throw new Error('No legal moves available');
    }

    var move = decodeProtocolMove(res.code);
    var evalLabel =
      res.score >= WIN_SCORE - 500
        ? '必勝(+' + res.score + ')'
        : res.score <= -WIN_SCORE + 500
        ? '必敗(' + res.score + ')'
        : '評価' + (res.score >= 0 ? '+' : '') + res.score;
    var nodeLabel =
      res.nodes >= 10000
        ? (res.nodes / 10000).toFixed(1) + '万局面'
        : res.nodes + '局面';
    return {
      move: move,
      score: res.score,
      depth: res.depth,
      nodes: res.nodes,
      comment: '先読み' + res.depth + '手 / ' + evalLabel + ' / ' + nodeLabel
    };
  }

  return {
    chooseMove: chooseMove,
    SearchEngine: SearchEngine
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    AI_PROFILE: AI_PROFILE,
    StrongKeishiAI: StrongKeishiAI,
    doGet: doGet,
    doPost: doPost
  };
}
