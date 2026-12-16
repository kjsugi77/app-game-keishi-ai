/**
 * 形四（Keishi）AI対戦アリーナ - 審判エンジン (JudgeEngine.gs)
 *
 * Google Apps Script (V8) およびローカルテスト環境（Node.js / V8）の両方で動作します。
 *
 * 仕様準拠:
 * - docs/keishi_ai_arena_spec.md
 * - KJF v1.0 (yasushi00/keishi-kjf) / Keishi Replay (yasushi00/keishi-replay)
 * - 移動ルール: 周囲8方向1マス（Chebyshev距離 1）を標準とする
 *   （既存 app-game-keishi/ai_engine.js および yasushi00/keishi-kjf と完全整合）
 * - 駒インデックス維持: KJF v1.0 準拠のため pieces.black / pieces.white の配列順を保持する
 */

var JudgeEngine = (function () {
  'use strict';

  var BOARD_SIZE = 5;
  var PIECES_PER_PLAYER = 4;

  var MODES = {
    STANDARD: 'standard',
    INITIAL_POSITION: 'initial_position'
  };

  var DEFAULT_MAX_PLY = 200;
  var DEFAULT_REPETITION_LIMIT = 3;
  var DEFAULT_TIME_LIMIT_MS = 10000;

  // ===========================================================================
  // 座標・ユーティリティ関数
  // ===========================================================================

  function opponentOf(color) {
    if (color === 'black') return 'white';
    if (color === 'white') return 'black';
    throw new Error('Invalid color: ' + color);
  }

  function colorToKjf(color) {
    return color === 'black' ? 'B' : 'W';
  }

  function kjfToColor(kjfColor) {
    return kjfColor === 'B' ? 'black' : 'white';
  }

  function isValidCoord(coord) {
    return (
      Array.isArray(coord) &&
      coord.length === 2 &&
      typeof coord[0] === 'number' &&
      typeof coord[1] === 'number' &&
      isFinite(coord[0]) &&
      isFinite(coord[1]) &&
      Math.floor(coord[0]) === coord[0] &&
      Math.floor(coord[1]) === coord[1] &&
      coord[0] >= 0 &&
      coord[0] < BOARD_SIZE &&
      coord[1] >= 0 &&
      coord[1] < BOARD_SIZE
    );
  }

  function coordsEqual(a, b) {
    return !!(a && b && a[0] === b[0] && a[1] === b[1]);
  }

  /**
   * 内部座標 [row, col] (0..4) -> KJF v1.0 座標 "xy" ("11".."55")
   * KJF v1.0 仕様: x は横方向(1..5, 左->右), y は縦方向(1..5, 上->下)
   */
  function toKjfCoord(coord) {
    if (!isValidCoord(coord)) {
      throw new Error('Invalid coord for KJF conversion: ' + JSON.stringify(coord));
    }
    return String(coord[1] + 1) + String(coord[0] + 1);
  }

  /**
   * KJF v1.0 座標 "xy" ("11".."55") -> 内部座標 [row, col] (0..4)
   */
  function fromKjfCoord(kjfCoord) {
    if (typeof kjfCoord !== 'string' || !/^[1-5][1-5]$/.test(kjfCoord)) {
      throw new Error('Invalid KJF coord: ' + kjfCoord);
    }
    var x = parseInt(kjfCoord.charAt(0), 10);
    var y = parseInt(kjfCoord.charAt(1), 10);
    return [y - 1, x - 1];
  }

  function clonePiecesArray(arr) {
    var out = [];
    for (var i = 0; i < arr.length; i++) {
      out.push([arr[i][0], arr[i][1]]);
    }
    return out;
  }

  function cloneBoard(board) {
    var out = [];
    for (var r = 0; r < BOARD_SIZE; r++) {
      out.push(board[r].slice());
    }
    return out;
  }

  function createEmptyBoard() {
    var board = [];
    for (var r = 0; r < BOARD_SIZE; r++) {
      board.push([null, null, null, null, null]);
    }
    return board;
  }

  function snapshotKjfBoard(pieces) {
    if (
      !pieces ||
      !Array.isArray(pieces.black) ||
      !Array.isArray(pieces.white) ||
      pieces.black.length !== PIECES_PER_PLAYER ||
      pieces.white.length !== PIECES_PER_PLAYER
    ) {
      return null;
    }
    var b = [];
    var w = [];
    for (var i = 0; i < PIECES_PER_PLAYER; i++) {
      b.push(toKjfCoord(pieces.black[i]));
      w.push(toKjfCoord(pieces.white[i]));
    }
    return { B: b, W: w };
  }

  function isAdjacent(from, to) {
    var dr = Math.abs(from[0] - to[0]);
    var dc = Math.abs(from[1] - to[1]);
    // 周囲8方向1マス（チェビシェフ距離 1）
    return Math.max(dr, dc) === 1;
  }

  // ===========================================================================
  // 正方形判定（軸平行30通り + 斜め20通り = 全50通りを完全判定）
  // ===========================================================================

  /**
   * 4頂点 coords = [[r0,c0], [r1,c1], [r2,c2], [r3,c3]] が正方形をなすか判定する。
   * 6ペアの距離の2乗を昇順ソートし:
   *   d0 > 0 && d0===d1===d2===d3 && d4===d5 && d4===2*d0
   */
  function checkSquare(coords) {
    if (!Array.isArray(coords) || coords.length !== PIECES_PER_PLAYER) {
      return { isSquare: false, vertices: null, isTilted: false };
    }
    for (var k = 0; k < 4; k++) {
      if (!isValidCoord(coords[k])) {
        return { isSquare: false, vertices: null, isTilted: false };
      }
    }

    var dists = [];
    for (var i = 0; i < 4; i++) {
      for (var j = i + 1; j < 4; j++) {
        var dr = coords[i][0] - coords[j][0];
        var dc = coords[i][1] - coords[j][1];
        dists.push(dr * dr + dc * dc);
      }
    }
    dists.sort(function (a, b) {
      return a - b;
    });

    var isSq =
      dists[0] > 0 &&
      dists[0] === dists[1] &&
      dists[1] === dists[2] &&
      dists[2] === dists[3] &&
      dists[4] === dists[5] &&
      dists[4] === 2 * dists[0];

    if (!isSq) {
      return { isSquare: false, vertices: null, isTilted: false };
    }

    // 描画用に重心まわりの角度順で頂点を整列
    var cy = (coords[0][0] + coords[1][0] + coords[2][0] + coords[3][0]) / 4;
    var cx = (coords[0][1] + coords[1][1] + coords[2][1] + coords[3][1]) / 4;
    var ordered = clonePiecesArray(coords).sort(function (a, b) {
      return Math.atan2(a[0] - cy, a[1] - cx) - Math.atan2(b[0] - cy, b[1] - cx);
    });

    // 隣り合う頂点間の辺ベクトルが軸平行でない場合は斜め正方形
    var isTilted = ordered[0][0] !== ordered[1][0] && ordered[0][1] !== ordered[1][1];

    return {
      isSquare: true,
      vertices: ordered,
      isTilted: isTilted
    };
  }

  // ===========================================================================
  // 初期配置（準形四）検証・交換・生成
  // ===========================================================================

  function validateInitialPieces(initialPieces) {
    if (!initialPieces || !Array.isArray(initialPieces.black) || !Array.isArray(initialPieces.white)) {
      return { valid: false, detail: 'initialPieces must have black and white arrays' };
    }
    if (
      initialPieces.black.length !== PIECES_PER_PLAYER ||
      initialPieces.white.length !== PIECES_PER_PLAYER
    ) {
      return { valid: false, detail: 'initialPieces must have exactly 4 black and 4 white stones' };
    }

    var seen = {};
    var all = initialPieces.black.concat(initialPieces.white);
    for (var i = 0; i < all.length; i++) {
      if (!isValidCoord(all[i])) {
        return { valid: false, detail: 'Invalid initial coordinate at index ' + i };
      }
      var key = all[i][0] + ',' + all[i][1];
      if (seen[key]) {
        return { valid: false, detail: 'Duplicate initial coordinate: [' + key + ']' };
      }
      seen[key] = true;
    }

    if (checkSquare(initialPieces.black).isSquare) {
      return { valid: false, detail: 'Initial black stones already form a square' };
    }
    if (checkSquare(initialPieces.white).isSquare) {
      return { valid: false, detail: 'Initial white stones already form a square' };
    }

    return { valid: true, detail: null };
  }

  /**
   * 2局セットの第2局用に黒白の初期配置を配列インデックスを保ったまま交換する（KJF v1.0 §5.4準拠）
   */
  function swapInitialPieces(initialPieces) {
    var check = validateInitialPieces(initialPieces);
    if (!check.valid) {
      throw new Error('Cannot swap invalid initialPieces: ' + check.detail);
    }
    return {
      black: clonePiecesArray(initialPieces.white),
      white: clonePiecesArray(initialPieces.black)
    };
  }

  // 1手詰め・2手詰め（防げない必勝）高速判定用の50正方形・隣接8方向マスク
  var FAST_ADJ_MASKS = [];
  var FAST_SQUARE_SET = {};
  (function initFastTables() {
    for (var r = 0; r < BOARD_SIZE; r++) {
      for (var c = 0; c < BOARD_SIZE; c++) {
        var adj = 0;
        for (var dr = -1; dr <= 1; dr++) {
          for (var dc = -1; dc <= 1; dc++) {
            if (dr === 0 && dc === 0) continue;
            var nr = r + dr;
            var nc = c + dc;
            if (nr >= 0 && nr < BOARD_SIZE && nc >= 0 && nc < BOARD_SIZE) {
              adj |= 1 << (nr * BOARD_SIZE + nc);
            }
          }
        }
        FAST_ADJ_MASKS.push(adj);
      }
    }
    for (var r0 = 0; r0 < BOARD_SIZE; r0++) {
      for (var c0 = 0; c0 < BOARD_SIZE; c0++) {
        for (var d1 = 0; d1 < BOARD_SIZE; d1++) {
          for (var d2 = 0; d2 < BOARD_SIZE; d2++) {
            if (d1 === 0 && d2 === 0) continue;
            var pts = [
              [r0, c0],
              [r0 + d1, c0 + d2],
              [r0 + d1 - d2, c0 + d2 + d1],
              [r0 - d2, c0 + d1]
            ];
            var ok = true;
            var mask = 0;
            for (var p = 0; p < 4; p++) {
              if (pts[p][0] < 0 || pts[p][0] >= BOARD_SIZE || pts[p][1] < 0 || pts[p][1] >= BOARD_SIZE) {
                ok = false;
                break;
              }
              mask |= 1 << (pts[p][0] * BOARD_SIZE + pts[p][1]);
            }
            if (ok) FAST_SQUARE_SET[mask] = true;
          }
        }
      }
    }
  })();

  function coordsToMask(arr) {
    var m = 0;
    for (var i = 0; i < arr.length; i++) {
      m |= 1 << (arr[i][0] * BOARD_SIZE + arr[i][1]);
    }
    return m;
  }

  function listBitMoves(myBits, oppBits, banPair) {
    var occ = myBits | oppBits;
    var out = [];
    for (var from = 0; from < 25; from++) {
      if ((myBits & (1 << from)) === 0) continue;
      var targets = FAST_ADJ_MASKS[from] & ~occ;
      for (var to = 0; to < 25; to++) {
        if ((targets & (1 << to)) === 0) continue;
        var pair = (from << 5) | to;
        if (pair === banPair) continue;
        out.push({ from: from, to: to, nextBits: (myBits ^ (1 << from)) | (1 << to), nextBan: (to << 5) | from });
      }
    }
    return out;
  }

  function hasImmediateWinBits(myBits, oppBits, banPair) {
    var moves = listBitMoves(myBits, oppBits, banPair);
    for (var i = 0; i < moves.length; i++) {
      if (FAST_SQUARE_SET[moves[i].nextBits]) return true;
    }
    return false;
  }

  /**
   * 初期配置において、firstBits 側に「1手必勝」または「どう防いでも勝てる2手必勝（3プライ強制勝ち）」が存在するか判定
   */
  function hasForcedWinWithinTwoMoves(firstBits, secondBits) {
    var firstMoves = listBitMoves(firstBits, secondBits, -1);
    for (var i = 0; i < firstMoves.length; i++) {
      var m1 = firstMoves[i];
      if (FAST_SQUARE_SET[m1.nextBits]) return true; // 1手必勝
      var replies = listBitMoves(secondBits, m1.nextBits, -1);
      if (replies.length === 0) return true; // 相手手詰まり
      var allDefensesFail = true;
      for (var j = 0; j < replies.length; j++) {
        var r = replies[j];
        // 後手が1手で逆に勝てるなら先手の必勝ではない
        if (FAST_SQUARE_SET[r.nextBits]) {
          allDefensesFail = false;
          break;
        }
        // この応手に対して先手が次の1手で勝てないなら防げている
        if (!hasImmediateWinBits(m1.nextBits, r.nextBits, m1.nextBan)) {
          allDefensesFail = false;
          break;
        }
      }
      if (allDefensesFail) return true; // どの応手でも防げない2手必勝
    }
    return false;
  }

  /**
   * 一直線や極端な偏り配置を避けるバランス検査（同色3コマ以上の縦横斜め一直線を排除し、盤面全体に分散）
   */
  function isBalancedColorLayout(coords) {
    var rowCounts = [0, 0, 0, 0, 0];
    var colCounts = [0, 0, 0, 0, 0];
    var diagMain = {};
    var diagAnti = {};
    var distinctRows = 0;
    var distinctCols = 0;
    for (var i = 0; i < coords.length; i++) {
      var r = coords[i][0];
      var c = coords[i][1];
      if (rowCounts[r] === 0) distinctRows++;
      if (colCounts[c] === 0) distinctCols++;
      rowCounts[r]++;
      colCounts[c]++;
      if (rowCounts[r] >= 3 || colCounts[c] >= 3) return false;
      var dm = r - c;
      var da = r + c;
      diagMain[dm] = (diagMain[dm] || 0) + 1;
      diagAnti[da] = (diagAnti[da] || 0) + 1;
      if (diagMain[dm] >= 3 || diagAnti[da] >= 3) return false;
    }
    return distinctRows >= 3 && distinctCols >= 3;
  }

  function isBalancedInitialPosition(candidate) {
    if (!validateInitialPieces(candidate).valid) return false;
    if (!isBalancedColorLayout(candidate.black) || !isBalancedColorLayout(candidate.white)) return false;
    var bBits = coordsToMask(candidate.black);
    var wBits = coordsToMask(candidate.white);
    // 先後入替2局セットの両方（黒先手・白先手）で1手詰め・防げない2手詰めが無いことを保証
    if (hasForcedWinWithinTwoMoves(bBits, wBits)) return false;
    if (hasForcedWinWithinTwoMoves(wBits, bBits)) return false;
    return true;
  }

  /**
   * バランスが良く、先手・後手ともに1手詰め・防げない2手詰めが存在しない準形四の初期配置を生成する
   */
  function generateRandomInitialPieces(rng) {
    var rand = typeof rng === 'function' ? rng : Math.random;
    var cells = [];
    for (var r = 0; r < BOARD_SIZE; r++) {
      for (var c = 0; c < BOARD_SIZE; c++) {
        cells.push([r, c]);
      }
    }

    for (var attempt = 0; attempt < 1500; attempt++) {
      var shuffled = cells.slice();
      for (var i = shuffled.length - 1; i > 0; i--) {
        var j = Math.floor(rand() * (i + 1));
        var tmp = shuffled[i];
        shuffled[i] = shuffled[j];
        shuffled[j] = tmp;
      }
      var candidate = {
        black: clonePiecesArray(shuffled.slice(0, 4)),
        white: clonePiecesArray(shuffled.slice(4, 8))
      };
      if (isBalancedInitialPosition(candidate)) {
        return candidate;
      }
    }
    // フォールバック：検証済みのバランス初期配置
    return {
      black: [[0, 1], [1, 4], [3, 0], [4, 3]],
      white: [[0, 3], [1, 0], [3, 4], [4, 1]]
    };
  }

  // ===========================================================================
  // 千日手（同一局面判定）キー生成
  // ===========================================================================

  function computePositionKey(state) {
    var bCoords = state.pieces.black.map(toKjfCoord).sort().join(',');
    var wCoords = state.pieces.white.map(toKjfCoord).sort().join(',');
    var banB = state.forbiddenReturnByPlayer.black
      ? toKjfCoord(state.forbiddenReturnByPlayer.black.from) +
        '>' +
        toKjfCoord(state.forbiddenReturnByPlayer.black.to)
      : '-';
    var banW = state.forbiddenReturnByPlayer.white
      ? toKjfCoord(state.forbiddenReturnByPlayer.white.from) +
        '>' +
        toKjfCoord(state.forbiddenReturnByPlayer.white.to)
      : '-';
    return state.turn + '|B:' + bCoords + '|W:' + wCoords + '|FB:' + banB + '|FW:' + banW;
  }

  // ===========================================================================
  // 対局状態の初期化
  // ===========================================================================

  function createGameState(options) {
    var opts = options || {};
    var mode = opts.mode || MODES.STANDARD;
    if (mode !== MODES.STANDARD && mode !== MODES.INITIAL_POSITION) {
      throw new Error('Unsupported mode: ' + mode);
    }

    var first = opts.first || 'black';
    if (first !== 'black' && first !== 'white') {
      throw new Error('Invalid first player: ' + first);
    }

    var maxPly = typeof opts.maxPly === 'number' && opts.maxPly > 0 ? Math.floor(opts.maxPly) : DEFAULT_MAX_PLY;
    var enableRepetitionDraw = opts.enableRepetitionDraw !== undefined ? !!opts.enableRepetitionDraw : true;
    var repetitionLimit =
      typeof opts.repetitionLimit === 'number' && opts.repetitionLimit >= 2
        ? Math.floor(opts.repetitionLimit)
        : DEFAULT_REPETITION_LIMIT;
    var timeLimitMs =
      typeof opts.timeLimitMs === 'number' && opts.timeLimitMs > 0
        ? Math.floor(opts.timeLimitMs)
        : DEFAULT_TIME_LIMIT_MS;

    var board = createEmptyBoard();
    var pieces = { black: [], white: [] };
    var phase = 'place';
    var kjfInitial = null;

    if (mode === MODES.INITIAL_POSITION) {
      if (!opts.initialPieces) {
        throw new Error('initialPieces is required for initial_position mode');
      }
      var check = validateInitialPieces(opts.initialPieces);
      if (!check.valid) {
        throw new Error('Invalid initialPieces: ' + check.detail);
      }
      pieces.black = clonePiecesArray(opts.initialPieces.black);
      pieces.white = clonePiecesArray(opts.initialPieces.white);
      for (var i = 0; i < PIECES_PER_PLAYER; i++) {
        board[pieces.black[i][0]][pieces.black[i][1]] = 'black';
        board[pieces.white[i][0]][pieces.white[i][1]] = 'white';
      }
      phase = 'move';
      kjfInitial = {
        first: colorToKjf(first),
        board: snapshotKjfBoard(pieces)
      };
    }

    var state = {
      matchId: opts.matchId || 'match-001',
      gameNo: opts.gameNo || 1,
      mode: mode,
      first: first,
      maxPly: maxPly,
      enableRepetitionDraw: enableRepetitionDraw,
      repetitionLimit: repetitionLimit,
      timeLimitMs: timeLimitMs,
      startedAt: opts.startedAt || null,
      endedAt: null,
      players: {
        black: opts.blackPlayer || { id: 'p1', name: 'Black AI', type: 'engine' },
        white: opts.whitePlayer || { id: 'p2', name: 'White AI', type: 'engine' }
      },
      board: board,
      pieces: pieces,
      ply: 0,
      turn: first,
      phase: phase,
      lastMoveByPlayer: { black: null, white: null },
      forbiddenReturnByPlayer: { black: null, white: null },
      placementHistory: [],
      kjfInitial: kjfInitial,
      moveHistory: [],
      positionCounts: {},
      status: 'playing',
      winner: null,
      reason: null,
      foulCode: null,
      reasonDetail: null,
      winningSquare: null
    };

    if (phase === 'move') {
      var initialPosKey = computePositionKey(state);
      state.positionCounts[initialPosKey] = 1;
    }

    return state;
  }

  // ===========================================================================
  // 合法手列挙・プロトコルリクエスト生成
  // ===========================================================================

  function getLegalMoves(state) {
    if (!state || state.status !== 'playing') {
      return [];
    }

    var moves = [];
    if (state.phase === 'place') {
      for (var r = 0; r < BOARD_SIZE; r++) {
        for (var c = 0; c < BOARD_SIZE; c++) {
          if (state.board[r][c] === null) {
            moves.push({ type: 'place', to: [r, c] });
          }
        }
      }
      return moves;
    }

    var actor = state.turn;
    var myPieces = state.pieces[actor];
    var ban = state.forbiddenReturnByPlayer[actor];
    var dirs = [
      [-1, -1],
      [-1, 0],
      [-1, 1],
      [0, -1],
      [0, 1],
      [1, -1],
      [1, 0],
      [1, 1]
    ];

    for (var i = 0; i < myPieces.length; i++) {
      var from = myPieces[i];
      for (var d = 0; d < dirs.length; d++) {
        var nr = from[0] + dirs[d][0];
        var nc = from[1] + dirs[d][1];
        if (nr < 0 || nr >= BOARD_SIZE || nc < 0 || nc >= BOARD_SIZE) continue;
        if (state.board[nr][nc] !== null) continue;
        var to = [nr, nc];
        if (ban && coordsEqual(ban.from, from) && coordsEqual(ban.to, to)) {
          continue;
        }
        moves.push({ type: 'move', from: [from[0], from[1]], to: to });
      }
    }

    return moves;
  }

  function cloneLastMoveForProtocol(lm) {
    if (!lm) return null;
    return {
      from: [lm.from[0], lm.from[1]],
      to: [lm.to[0], lm.to[1]]
    };
  }

  /**
   * docs/keishi_ai_arena_spec.md §4.2 (2) に完全準拠した思考リクエストJSONを生成
   */
  function buildThinkRequest(state) {
    var ban = state.forbiddenReturnByPlayer[state.turn];
    return {
      protocol: 'keishi-ai-http',
      protocolVersion: '1.0',
      action: 'think',
      matchId: state.matchId,
      mode: state.mode,
      ply: state.ply + 1,
      maxPly: state.maxPly,
      turn: state.turn,
      phase: state.phase,
      timeLimitMs: state.timeLimitMs,
      board: cloneBoard(state.board),
      pieces: {
        black: clonePiecesArray(state.pieces.black),
        white: clonePiecesArray(state.pieces.white)
      },
      lastMoveByPlayer: {
        black: cloneLastMoveForProtocol(state.lastMoveByPlayer.black),
        white: cloneLastMoveForProtocol(state.lastMoveByPlayer.white)
      },
      forbiddenReturn: ban
        ? { from: [ban.from[0], ban.from[1]], to: [ban.to[0], ban.to[1]] }
        : null
    };
  }

  // ===========================================================================
  // 着手検証（副作用なし）
  // ===========================================================================

  function validateMove(state, move) {
    if (!state || state.status !== 'playing') {
      return { valid: false, foulCode: 'game_not_playing', detail: 'Game is already ended' };
    }
    if (!move || typeof move !== 'object' || Array.isArray(move)) {
      return { valid: false, foulCode: 'invalid_format', detail: 'Move must be an object' };
    }

    var actor = state.turn;

    if (state.phase === 'place') {
      if (move.type !== 'place') {
        return {
          valid: false,
          foulCode: 'wrong_phase',
          detail: 'Expected move.type="place" during place phase, got "' + move.type + '"'
        };
      }
      if (!isValidCoord(move.to)) {
        return {
          valid: false,
          foulCode: 'out_of_bounds',
          detail: 'Invalid placement coordinate: ' + JSON.stringify(move.to)
        };
      }
      var pr = move.to[0];
      var pc = move.to[1];
      if (state.board[pr][pc] !== null) {
        return {
          valid: false,
          foulCode: 'occupied_cell',
          detail: 'Target cell [' + pr + ',' + pc + '] is already occupied'
        };
      }
      return {
        valid: true,
        normalizedMove: { type: 'place', to: [pr, pc] },
        pieceIndex: state.pieces[actor].length
      };
    }

    // move phase
    if (move.type !== 'move') {
      return {
        valid: false,
        foulCode: 'wrong_phase',
        detail: 'Expected move.type="move" during move phase, got "' + move.type + '"'
      };
    }
    if (!isValidCoord(move.from) || !isValidCoord(move.to)) {
      return {
        valid: false,
        foulCode: 'out_of_bounds',
        detail: 'Invalid move coordinates: from=' + JSON.stringify(move.from) + ', to=' + JSON.stringify(move.to)
      };
    }

    var fr = move.from[0];
    var fc = move.from[1];
    var tr = move.to[0];
    var tc = move.to[1];

    if (state.board[fr][fc] !== actor) {
      return {
        valid: false,
        foulCode: 'not_own_piece',
        detail: 'No ' + actor + ' piece at [' + fr + ',' + fc + ']'
      };
    }
    if (state.board[tr][tc] !== null) {
      return {
        valid: false,
        foulCode: 'occupied_cell',
        detail: 'Destination cell [' + tr + ',' + tc + '] is not empty'
      };
    }
    if (!isAdjacent([fr, fc], [tr, tc])) {
      return {
        valid: false,
        foulCode: 'not_adjacent',
        detail: 'Move from [' + fr + ',' + fc + '] to [' + tr + ',' + tc + '] is not within 8-direction 1-step'
      };
    }

    var ban = state.forbiddenReturnByPlayer[actor];
    if (ban && coordsEqual(ban.from, [fr, fc]) && coordsEqual(ban.to, [tr, tc])) {
      return {
        valid: false,
        foulCode: 'prohibited_return',
        detail: 'Immediate return move [' + fr + ',' + fc + '] -> [' + tr + ',' + tc + '] is prohibited'
      };
    }

    // 該当駒のインデックスを検索（配列順を厳格に維持するため）
    var myPieces = state.pieces[actor];
    var pieceIndex = -1;
    for (var i = 0; i < myPieces.length; i++) {
      if (myPieces[i][0] === fr && myPieces[i][1] === fc) {
        pieceIndex = i;
        break;
      }
    }
    if (pieceIndex === -1) {
      return {
        valid: false,
        foulCode: 'internal_mismatch',
        detail: 'Piece at [' + fr + ',' + fc + '] not found in pieces array'
      };
    }

    return {
      valid: true,
      normalizedMove: { type: 'move', from: [fr, fc], to: [tr, tc] },
      pieceIndex: pieceIndex
    };
  }

  // ===========================================================================
  // 着手適用・各種終局処理
  // ===========================================================================

  function applyMove(state, move, meta) {
    if (!state || state.status !== 'playing') {
      throw new Error('Cannot applyMove: game is not in playing status');
    }

    var info = meta || {};
    var actor = state.turn;
    var opp = opponentOf(actor);
    var validation = validateMove(state, move);

    if (!validation.valid) {
      // 反則負け：不成立の着手は盤面・moveHistory には一切記録しない（KJF v1.0 §5.3準拠）
      state.status = 'finished';
      state.winner = opp;
      state.reason = 'foul';
      state.foulCode = validation.foulCode;
      state.reasonDetail = validation.detail;
      if (info.timestamp) state.endedAt = info.timestamp;
      return {
        ok: false,
        foul: true,
        actor: actor,
        ply: state.ply,
        status: state.status,
        winner: state.winner,
        reason: state.reason,
        foulCode: state.foulCode,
        detail: state.reasonDetail
      };
    }

    var norm = validation.normalizedMove;
    var pieceIndex = validation.pieceIndex;
    var currentPhase = state.phase;
    state.ply += 1;

    if (currentPhase === 'place') {
      var pr = norm.to[0];
      var pc = norm.to[1];
      state.board[pr][pc] = actor;
      state.pieces[actor].push([pr, pc]);
      state.forbiddenReturnByPlayer[actor] = null;

      var placementEntry = {
        ply: state.ply,
        color: actor,
        to: [pr, pc],
        kjfCoord: toKjfCoord([pr, pc]),
        thinkMs: typeof info.thinkMs === 'number' ? info.thinkMs : null,
        comment: typeof info.comment === 'string' && info.comment.length > 0 ? info.comment : null
      };
      state.placementHistory.push(placementEntry);

      var placeRecord = {
        ply: state.ply,
        phase: 'place',
        color: actor,
        type: 'place',
        from: null,
        to: [pr, pc],
        pieceIndex: pieceIndex,
        boardSnapshot: null,
        thinkMs: placementEntry.thinkMs,
        comment: placementEntry.comment
      };
      state.moveHistory.push(placeRecord);

      // 4駒揃った時点で正方形完成なら即勝利
      if (state.pieces[actor].length === PIECES_PER_PLAYER) {
        var placeSq = checkSquare(state.pieces[actor]);
        if (placeSq.isSquare) {
          state.status = 'finished';
          state.winner = actor;
          state.reason = 'square';
          state.winningSquare = { vertices: placeSq.vertices, isTilted: placeSq.isTilted };
          if (info.timestamp) state.endedAt = info.timestamp;
          return {
            ok: true,
            foul: false,
            actor: actor,
            ply: state.ply,
            move: norm,
            status: state.status,
            winner: state.winner,
            reason: state.reason,
            winningSquare: state.winningSquare
          };
        }
      }

      // 両者4駒配置完了かつ正方形未成立 -> 移動フェーズへ移行し KJF initial を確定
      state.turn = opp;
      if (
        state.pieces.black.length === PIECES_PER_PLAYER &&
        state.pieces.white.length === PIECES_PER_PLAYER
      ) {
        state.phase = 'move';
        state.kjfInitial = {
          first: colorToKjf(state.turn),
          board: snapshotKjfBoard(state.pieces)
        };
        var startMoveKey = computePositionKey(state);
        state.positionCounts[startMoveKey] = 1;
      }

      if (state.ply >= state.maxPly) {
        state.status = 'finished';
        state.winner = null;
        state.reason = 'maxPly';
        state.reasonDetail = 'Reached maxPly (' + state.maxPly + ')';
        if (info.timestamp) state.endedAt = info.timestamp;
      }

      return {
        ok: true,
        foul: false,
        actor: actor,
        ply: state.ply,
        move: norm,
        status: state.status,
        winner: state.winner,
        reason: state.reason,
        winningSquare: null
      };
    }

    // move phase
    var fr = norm.from[0];
    var fc = norm.from[1];
    var tr = norm.to[0];
    var tc = norm.to[1];

    state.board[fr][fc] = null;
    state.board[tr][tc] = actor;
    // 配列インデックスを厳格に維持したまま座標を更新
    state.pieces[actor][pieceIndex] = [tr, tc];

    state.lastMoveByPlayer[actor] = {
      from: [fr, fc],
      to: [tr, tc],
      pieceIndex: pieceIndex
    };
    state.forbiddenReturnByPlayer[actor] = {
      from: [tr, tc],
      to: [fr, fc]
    };

    var snap = snapshotKjfBoard(state.pieces);
    var moveRecord = {
      ply: state.ply,
      phase: 'move',
      color: actor,
      type: 'move',
      from: [fr, fc],
      to: [tr, tc],
      pieceIndex: pieceIndex,
      boardSnapshot: snap,
      thinkMs: typeof info.thinkMs === 'number' ? info.thinkMs : null,
      comment: typeof info.comment === 'string' && info.comment.length > 0 ? info.comment : null
    };
    state.moveHistory.push(moveRecord);

    // 1. 正方形完成判定
    var sq = checkSquare(state.pieces[actor]);
    if (sq.isSquare) {
      state.status = 'finished';
      state.winner = actor;
      state.reason = 'square';
      state.winningSquare = { vertices: sq.vertices, isTilted: sq.isTilted };
      if (info.timestamp) state.endedAt = info.timestamp;
      return {
        ok: true,
        foul: false,
        actor: actor,
        ply: state.ply,
        move: norm,
        status: state.status,
        winner: state.winner,
        reason: state.reason,
        winningSquare: state.winningSquare
      };
    }

    // 手番交代
    state.turn = opp;

    // 2. 千日手（同一局面3回反復）判定
    var posKey = computePositionKey(state);
    state.positionCounts[posKey] = (state.positionCounts[posKey] || 0) + 1;
    if (state.enableRepetitionDraw && state.positionCounts[posKey] >= state.repetitionLimit) {
      state.status = 'finished';
      state.winner = null;
      state.reason = 'repetition';
      state.reasonDetail = 'Same position repeated ' + state.positionCounts[posKey] + ' times';
      if (info.timestamp) state.endedAt = info.timestamp;
      return {
        ok: true,
        foul: false,
        actor: actor,
        ply: state.ply,
        move: norm,
        status: state.status,
        winner: null,
        reason: state.reason,
        winningSquare: null
      };
    }

    // 3. 最大手数判定
    if (state.ply >= state.maxPly) {
      state.status = 'finished';
      state.winner = null;
      state.reason = 'maxPly';
      state.reasonDetail = 'Reached maxPly (' + state.maxPly + ')';
      if (info.timestamp) state.endedAt = info.timestamp;
      return {
        ok: true,
        foul: false,
        actor: actor,
        ply: state.ply,
        move: norm,
        status: state.status,
        winner: null,
        reason: state.reason,
        winningSquare: null
      };
    }

    // 4. 次手番に合法手が1つも無い場合（極稀な詰み・手詰まり）
    if (getLegalMoves(state).length === 0) {
      state.status = 'finished';
      state.winner = actor;
      state.reason = 'foul';
      state.foulCode = 'no_legal_moves';
      state.reasonDetail = opp + ' has no legal moves available';
      if (info.timestamp) state.endedAt = info.timestamp;
    }

    return {
      ok: true,
      foul: false,
      actor: actor,
      ply: state.ply,
      move: norm,
      status: state.status,
      winner: state.winner,
      reason: state.reason,
      winningSquare: null
    };
  }

  function applyTimeout(state, color, detail, timestamp) {
    if (!state || state.status !== 'playing') {
      throw new Error('Cannot applyTimeout: game is not in playing status');
    }
    var loser = color || state.turn;
    state.status = 'finished';
    state.winner = opponentOf(loser);
    state.reason = 'timeout';
    state.foulCode = null;
    state.reasonDetail = detail || loser + ' exceeded time limit (' + state.timeLimitMs + 'ms)';
    if (timestamp) state.endedAt = timestamp;
    return {
      status: state.status,
      winner: state.winner,
      reason: state.reason,
      detail: state.reasonDetail
    };
  }

  function applyError(state, color, detail, timestamp) {
    if (!state || state.status !== 'playing') {
      throw new Error('Cannot applyError: game is not in playing status');
    }
    var loser = color || state.turn;
    state.status = 'finished';
    state.winner = opponentOf(loser);
    state.reason = 'error';
    state.foulCode = null;
    state.reasonDetail = detail || loser + ' returned communication/JSON error';
    if (timestamp) state.endedAt = timestamp;
    return {
      status: state.status,
      winner: state.winner,
      reason: state.reason,
      detail: state.reasonDetail
    };
  }

  function applyResignation(state, color, detail, timestamp) {
    if (!state || state.status !== 'playing') {
      throw new Error('Cannot applyResignation: game is not in playing status');
    }
    var loser = color || state.turn;
    state.status = 'finished';
    state.winner = opponentOf(loser);
    state.reason = 'resignation';
    state.foulCode = null;
    state.reasonDetail = detail || loser + ' resigned';
    if (timestamp) state.endedAt = timestamp;
    return {
      status: state.status,
      winner: state.winner,
      reason: state.reason,
      detail: state.reasonDetail
    };
  }

  function applyInterruption(state, detail, timestamp) {
    if (!state || state.status !== 'playing') {
      throw new Error('Cannot applyInterruption: game is not in playing status');
    }
    state.status = 'interrupted';
    state.winner = null;
    state.reason = 'interrupted';
    state.foulCode = null;
    state.reasonDetail = detail || 'Match interrupted';
    if (timestamp) state.endedAt = timestamp;
    return {
      status: state.status,
      winner: null,
      reason: state.reason,
      detail: state.reasonDetail
    };
  }

  return {
    BOARD_SIZE: BOARD_SIZE,
    PIECES_PER_PLAYER: PIECES_PER_PLAYER,
    MODES: MODES,
    DEFAULT_MAX_PLY: DEFAULT_MAX_PLY,
    DEFAULT_REPETITION_LIMIT: DEFAULT_REPETITION_LIMIT,
    DEFAULT_TIME_LIMIT_MS: DEFAULT_TIME_LIMIT_MS,
    opponentOf: opponentOf,
    colorToKjf: colorToKjf,
    kjfToColor: kjfToColor,
    isValidCoord: isValidCoord,
    coordsEqual: coordsEqual,
    toKjfCoord: toKjfCoord,
    fromKjfCoord: fromKjfCoord,
    checkSquare: checkSquare,
    validateInitialPieces: validateInitialPieces,
    isBalancedInitialPosition: isBalancedInitialPosition,
    hasForcedWinWithinTwoMoves: hasForcedWinWithinTwoMoves,
    swapInitialPieces: swapInitialPieces,
    generateRandomInitialPieces: generateRandomInitialPieces,
    computePositionKey: computePositionKey,
    createGameState: createGameState,
    getLegalMoves: getLegalMoves,
    buildThinkRequest: buildThinkRequest,
    validateMove: validateMove,
    applyMove: applyMove,
    applyTimeout: applyTimeout,
    applyError: applyError,
    applyResignation: applyResignation,
    applyInterruption: applyInterruption
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = JudgeEngine;
}
