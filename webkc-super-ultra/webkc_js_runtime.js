/**
 * WebKC pure-JS runtime fallback (API compatible with ./pkg/webkc_rust.js)
 *
 * Original Rust implementation: lipoyang/WebKC (src/board.rs, src/engine.rs)
 * License: MIT License — Copyright (c) 2026 Bizan Nishimura
 *   https://github.com/lipoyang/WebKC
 *
 * Rust / wasm-pack のビルド成果物 (./pkg/webkc_rust.js) が無い環境でも
 * そのままブラウザだけで WebKC（レベル1〜7＋超超むず）を動作させるための互換ランタイムです。
 */

const BLACK = 0;
const WHITE = 1;
const NONE = -1;
const SIZE = 5;
const MAX_MOVE = 32;
const INT_MIN = -2147483648;
const INT_MAX = 2147483647;

const BIT_POS_X = new Int32Array([
  0, 1, 2, 3, 4,
  0, 1, 2, 3, 4,
  0, 1, 2, 3, 4,
  0, 1, 2, 3, 4,
  0, 1, 2, 3, 4
]);
const BIT_POS_Y = new Int32Array([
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
  const s = stones >>> 0;
  // 端四
  if (s === 0x1100011) return true;
  // 菱四
  if (s === 0x0404404) return true;
  // 崩四
  if (s === 0x0808202 || s === 0x0280028) return true;
  // 格四
  if (s & 0x0000063) {
    if (s === 0x0048009) return true;
    if ((s >>> 1) === 0x0048009) return true;
    if ((s >>> 5) === 0x0048009) return true;
    if ((s >>> 6) === 0x0048009) return true;
  }
  // 桂四
  if (s & 0x000018c) {
    if (s === 0x0012024) return true;
    if ((s >>> 1) === 0x0012024) return true;
    if ((s >>> 5) === 0x0012024) return true;
    if ((s >>> 6) === 0x0012024) return true;
  }
  if (s & 0x00000c6) {
    if (s === 0x0020502) return true;
    if ((s >>> 1) === 0x0020502) return true;
    if ((s >>> 5) === 0x0020502) return true;
    if ((s >>> 6) === 0x0020502) return true;
  }
  if (s === 0) return false;
  const tz = ctz32(s);
  const x = BIT_POS_X[tz];
  const y = BIT_POS_Y[tz];
  // 間四
  if ((s & 0x0001ce7) && x <= 2 && y <= 2) {
    if ((s >>> tz) === 0x0001405) return true;
  }
  // 十四
  if ((s & 0x00039ce) && x >= 1 && x <= 3 && y <= 2) {
    if ((s >>> (tz - 1)) === 0x00008a2) return true;
  }
  // 方四
  if ((s & 0x007bdef) && x <= 3 && y <= 3) {
    if ((s >>> tz) === 0x0000063) return true;
  }
  return false;
}

// Exact Square Keishi Rate (SKR: 0..100) from WebKC src/engine.rs
function getSkr(stones) {
  let sx0 = 0, sx1 = 0, sx2 = 0, sx3 = 0;
  let sy0 = 0, sy1 = 0, sy2 = 0, sy3 = 0;
  let idx = 0;
  let s = stones >>> 0;
  while (s !== 0 && idx < 4) {
    const pos = ctz32(s);
    s &= s - 1;
    const x = BIT_POS_X[pos];
    const y = BIT_POS_Y[pos];
    if (idx === 0) { sx0 = x; sy0 = y; }
    else if (idx === 1) { sx1 = x; sy1 = y; }
    else if (idx === 2) { sx2 = x; sy2 = y; }
    else { sx3 = x; sy3 = y; }
    idx++;
  }
  if (idx !== 4) return 0;

  let minD = INT_MAX;
  let maxD = INT_MIN;
  let dx, dy, d;

  dx = sx0 - sx1; dy = sy0 - sy1; d = dx * dx + dy * dy; if (d < minD) minD = d; if (d > maxD) maxD = d;
  dx = sx0 - sx2; dy = sy0 - sy2; d = dx * dx + dy * dy; if (d < minD) minD = d; if (d > maxD) maxD = d;
  dx = sx0 - sx3; dy = sy0 - sy3; d = dx * dx + dy * dy; if (d < minD) minD = d; if (d > maxD) maxD = d;
  dx = sx1 - sx2; dy = sy1 - sy2; d = dx * dx + dy * dy; if (d < minD) minD = d; if (d > maxD) maxD = d;
  dx = sx1 - sx3; dy = sy1 - sy3; d = dx * dx + dy * dy; if (d < minD) minD = d; if (d > maxD) maxD = d;
  dx = sx2 - sx3; dy = sy2 - sy3; d = dx * dx + dy * dy; if (d < minD) minD = d; if (d > maxD) maxD = d;

  if (maxD === 0) return 0;
  return ((100 * 2 * minD) / maxD) | 0;
}

export class Position {
  constructor(x, y) {
    this.x = x & 0xff;
    this.y = y & 0xff;
  }
  clone_js() {
    if (this.x === 0xff && this.y === 0xff) return POSITION_NONE;
    return new Position(this.x, this.y);
  }
  static none() {
    return POSITION_NONE;
  }
}
const POSITION_NONE = new Position(0xff, 0xff);

export class Move {
  constructor(from, to) {
    this.from = from;
    this.to = to;
  }
  clone_js() {
    if (
      this === MOVE_NONE ||
      (this.from.x === 0xff && this.from.y === 0xff && this.to.x === 0xff && this.to.y === 0xff)
    ) {
      return MOVE_NONE;
    }
    return new Move(this.from.clone_js(), this.to.clone_js());
  }
  static from_u32(val) {
    const u = val >>> 0;
    const fx = u & 0xff;
    const fy = (u >>> 8) & 0xff;
    const tx = (u >>> 16) & 0xff;
    const ty = (u >>> 24) & 0xff;
    if (u === 0xffffffff || (fx === 0xff && fy === 0xff && tx === 0xff && ty === 0xff)) {
      return MOVE_NONE;
    }
    return new Move(new Position(fx, fy), new Position(tx, ty));
  }
  to_u32() {
    return (
      (this.from.x & 0xff) |
      ((this.from.y & 0xff) << 8) |
      ((this.to.x & 0xff) << 16) |
      ((this.to.y & 0xff) << 24)
    ) >>> 0;
  }
  static none() {
    return MOVE_NONE;
  }
}
const MOVE_NONE = new Move(POSITION_NONE, POSITION_NONE);

function isInBoard(x, y) {
  return x >= 0 && x < SIZE && y >= 0 && y < SIZE;
}

export class Board {
  constructor() {
    this.last_move_b = MOVE_NONE;
    this.last_move_w = MOVE_NONE;
    this.black_stones = 0;
    this.white_stones = 0;
    this.turn = BLACK;
  }
  clone_js() {
    const b = new Board();
    b.last_move_b = this.last_move_b.clone_js();
    b.last_move_w = this.last_move_w.clone_js();
    b.black_stones = this.black_stones >>> 0;
    b.white_stones = this.white_stones >>> 0;
    b.turn = this.turn;
    return b;
  }
  last_move(player) {
    return player === BLACK ? this.last_move_b : this.last_move_w;
  }
  reset() {
    this.last_move_b = MOVE_NONE;
    this.last_move_w = MOVE_NONE;
    this.black_stones = 0;
    this.white_stones = 0;
    this.turn = BLACK;
  }
  reset_with(black, white) {
    this.reset();
    this.black_stones = (black >>> 0) & 0x01ffffff;
    this.white_stones = (white >>> 0) & 0x01ffffff;
  }
  get_stone(x, y) {
    const mask = 1 << (x + y * SIZE);
    if ((this.black_stones & mask) !== 0) return BLACK;
    if ((this.white_stones & mask) !== 0) return WHITE;
    return NONE;
  }
  set_stone(x, y, owner) {
    const mask = 1 << (x + y * SIZE);
    if (owner === BLACK) this.black_stones = (this.black_stones | mask) >>> 0;
    else this.white_stones = (this.white_stones | mask) >>> 0;
  }
  clear_stone(x, y) {
    const mask = ~(1 << (x + y * SIZE));
    this.black_stones = (this.black_stones & mask) >>> 0;
    this.white_stones = (this.white_stones & mask) >>> 0;
  }
  is_my_stone(pos) {
    if (!pos || !isInBoard(pos.x, pos.y)) return false;
    return this.get_stone(pos.x, pos.y) === this.turn;
  }
  is_no_stone(pos) {
    if (!pos || !isInBoard(pos.x, pos.y)) return false;
    return this.get_stone(pos.x, pos.y) === NONE;
  }
  is_available_move(from, to) {
    if (!this.is_my_stone(from)) return false;
    if (!this.is_no_stone(to)) return false;
    const last = this.last_move(this.turn);
    if (
      last &&
      last.from.x === to.x &&
      last.from.y === to.y &&
      last.to.x === from.x &&
      last.to.y === from.y
    ) {
      return false;
    }
    const dx = Math.abs(to.x - from.x);
    const dy = Math.abs(to.y - from.y);
    return dx <= 1 && dy <= 1 && !(dx === 0 && dy === 0);
  }
  do_move(mv) {
    this.clear_stone(mv.from.x, mv.from.y);
    this.set_stone(mv.to.x, mv.to.y, this.turn);
    if (this.turn === BLACK) this.last_move_b = mv.clone_js();
    else this.last_move_w = mv.clone_js();
    this.turn = 1 - this.turn;
  }
  is_square(player) {
    return isSquareBits(player === BLACK ? this.black_stones : this.white_stones);
  }
}

function encodeMovePair(mv) {
  if (!mv || mv.from.x >= SIZE || mv.from.y >= SIZE || mv.to.x >= SIZE || mv.to.y >= SIZE) {
    return -1;
  }
  const f = mv.from.x + mv.from.y * SIZE;
  const t = mv.to.x + mv.to.y * SIZE;
  return (f << 5) | t;
}

function enumNextMovesBits(black, white, turn, lastB, lastW, buf, base) {
  let count = 0;
  let stones = (turn === BLACK ? black : white) >>> 0;
  const last = turn === BLACK ? lastB : lastW;
  const banFrom = last >= 0 ? last & 31 : -1;
  const banTo = last >= 0 ? last >> 5 : -1;
  const occupied = (black | white) >>> 0;

  let cnt = 0;
  while (stones !== 0 && cnt < 4) {
    const tz = ctz32(stones);
    stones &= stones - 1;
    const x = BIT_POS_X[tz];
    const y = BIT_POS_Y[tz];
    cnt++;

    const dx1 = x > 0 ? x - 1 : 0;
    const dx2 = x < SIZE - 1 ? x + 1 : SIZE - 1;
    const dy1 = y > 0 ? y - 1 : 0;
    const dy2 = y < SIZE - 1 ? y + 1 : SIZE - 1;

    for (let dx = dx1; dx <= dx2; dx++) {
      for (let dy = dy1; dy <= dy2; dy++) {
        if (dx === x && dy === y) continue;
        const toIdx = dx + dy * SIZE;
        if ((1 << toIdx) & occupied) continue;
        if (tz === banFrom && toIdx === banTo) continue;
        buf[base + count++] = (tz << 5) | toIdx;
      }
    }
  }
  return count;
}

export class DaiPunch {
  constructor() {
    this._moveBuf = new Int32Array(MAX_MOVE);
    this.positions = new Board();
  }
  check(board) {
    this.positions.reset();
    const b = board.black_stones >>> 0;
    const w = board.white_stones >>> 0;
    const lastB = encodeMovePair(board.last_move_b);
    const lastW = encodeMovePair(board.last_move_w);

    for (let player = BLACK; player <= WHITE; player++) {
      const cnt = enumNextMovesBits(b, w, player, lastB, lastW, this._moveBuf, 0);
      for (let i = 0; i < cnt; i++) {
        const mv = this._moveBuf[i];
        const fromIdx = mv >> 5;
        const toIdx = mv & 31;
        const nextStones = player === BLACK
          ? (((b ^ (1 << fromIdx)) | (1 << toIdx)) >>> 0)
          : (((w ^ (1 << fromIdx)) | (1 << toIdx)) >>> 0);
        if (isSquareBits(nextStones)) {
          this.positions.set_stone(BIT_POS_X[toIdx], BIT_POS_Y[toIdx], player);
        }
      }
    }
  }
  reset() {
    this.positions.reset();
  }
  get_stone(x, y) {
    return this.positions.get_stone(x, y);
  }
}

export class Engine {
  constructor() {
    this._moveBuf = new Int32Array(16 * MAX_MOVE);
    this._myOrder = BLACK;
    this._hisOrder = WHITE;
    this._maxDepth = 7;
    this._bestMove = -1;
    this._nodes = 0;
  }
  _randInt() {
    return ((Math.random() * 21) | 0) - 10; // -10..=10 inclusive
  }
  _readAlphaBeta(black, white, turn, lastB, lastW, depth, alpha, beta) {
    this._nodes++;
    const hisStones = this._hisOrder === BLACK ? black : white;
    const hisEval = getSkr(hisStones);

    const base = depth * MAX_MOVE;
    const moveCount = enumNextMovesBits(black, white, turn, lastB, lastW, this._moveBuf, base);
    const player = turn;
    const isMe = player === this._myOrder;

    for (let i = 0; i < moveCount; i++) {
      const mv = this._moveBuf[base + i];
      const fromIdx = mv >> 5;
      const toIdx = mv & 31;
      let nextBlack = black;
      let nextWhite = white;
      let nextLastB = lastB;
      let nextLastW = lastW;
      let movedStones;

      if (player === BLACK) {
        nextBlack = ((black ^ (1 << fromIdx)) | (1 << toIdx)) >>> 0;
        nextLastB = mv;
        movedStones = nextBlack;
      } else {
        nextWhite = ((white ^ (1 << fromIdx)) | (1 << toIdx)) >>> 0;
        nextLastW = mv;
        movedStones = nextWhite;
      }

      let ev;
      if (isSquareBits(movedStones)) {
        ev = isMe ? (this._maxDepth - depth) * 100 : -(this._maxDepth - depth) * 100;
      } else if (depth + 1 === this._maxDepth) {
        const myStones = this._myOrder === BLACK ? nextBlack : nextWhite;
        const myEval = getSkr(myStones);
        ev = myEval - hisEval + this._randInt();
        if (ev >= 100) ev = 99;
        if (ev <= -100) ev = -99;
      } else {
        ev = this._readAlphaBeta(nextBlack, nextWhite, 1 - player, nextLastB, nextLastW, depth + 1, alpha, beta);
      }

      if (isMe && ev > alpha) {
        alpha = ev;
        if (depth === 0) this._bestMove = mv;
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
  get_next_move(board, level, order) {
    const lv = Math.max(1, Math.min(7, Number(level) || 7));
    this._myOrder = order ? WHITE : BLACK;
    this._hisOrder = 1 - this._myOrder;
    this._maxDepth = lv;
    this._bestMove = -1;
    this._nodes = 0;

    const b = board.black_stones >>> 0;
    const w = board.white_stones >>> 0;
    const lastB = encodeMovePair(board.last_move_b);
    const lastW = encodeMovePair(board.last_move_w);

    this._readAlphaBeta(b, w, board.turn ? WHITE : BLACK, lastB, lastW, 0, INT_MIN, INT_MAX);

    if (this._bestMove < 0) {
      const cnt = enumNextMovesBits(b, w, board.turn ? WHITE : BLACK, lastB, lastW, this._moveBuf, 0);
      if (cnt === 0) return MOVE_NONE;
      this._bestMove = this._moveBuf[0];
    }

    const fromIdx = this._bestMove >> 5;
    const toIdx = this._bestMove & 31;
    return new Move(
      new Position(BIT_POS_X[fromIdx], BIT_POS_Y[fromIdx]),
      new Position(BIT_POS_X[toIdx], BIT_POS_Y[toIdx])
    );
  }
}

export default async function init() {
  // Pure-JS fallback needs no asynchronous WASM initialization.
}
