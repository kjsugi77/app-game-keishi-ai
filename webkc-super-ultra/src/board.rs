use wasm_bindgen::prelude::*;

// 定数
const BLACK: i32 = 0;   // 先手
const WHITE: i32 = 1;   // 後手
const NONE: i32 = -1;   // 石が無い
const SIZE: i32 = 5;    // 盤のサイズ (5×5マス)

// ビット位置→座標変換テーブル
const BIT_POS_X: [i32; 25] = [
    0,1,2,3,4,
    0,1,2,3,4,
    0,1,2,3,4,
    0,1,2,3,4,
    0,1,2,3,4,
];
const BIT_POS_Y: [i32; 25] = [
    0,0,0,0,0,
    1,1,1,1,1,
    2,2,2,2,2,
    3,3,3,3,3,
    4,4,4,4,4,
];

// 位置データ
#[wasm_bindgen]
#[repr(C)]
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Position {
    pub x: u8,
    pub y: u8,
}

#[wasm_bindgen]
impl Position {
    // コンストラクタ
    #[wasm_bindgen(constructor)]
    pub fn new(x: u8, y: u8) -> Self {
        Self { x, y }
    }
    // JavaScript側で clone() をよぶためのラッパ
    pub fn clone_js(&self) ->Self {
        self.clone()
    }

    // 無効な位置
    pub fn none() -> Self {
        POSITION_NONE
    }
}
const POSITION_NONE: Position = Position { x: 0xFF, y: 0xFF };

// 着手データ
#[wasm_bindgen]
#[repr(C)]
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Move {
    pub from: Position, // 移動元位置
    pub to: Position,   // 移動先位置
}

#[wasm_bindgen]
impl Move {
    // コンストラクタ
    #[wasm_bindgen(constructor)]
    pub fn new(from: Position, to: Position) -> Self {
        Self { from, to }
    }
    // JavaScript側で clone() をよぶためのラッパ
    pub fn clone_js(&self) ->Self {
        self.clone()
    }

    // u32との相互変換
    pub fn from_u32(val: u32) -> Self {
        let fx = ( val        & 0x000000FF) as u8;
        let fy = ((val >>  8) & 0x000000FF) as u8;
        let tx = ((val >> 16) & 0x000000FF) as u8;
        let ty = ((val >> 24) & 0x000000FF) as u8;
        let from = Position::new(fx, fy);
        let to = Position::new(tx, ty);
        Self {from, to}
    }
    pub fn to_u32(&self) ->u32 {
        let fx = self.from.x as u32;
        let fy = self.from.y as u32;
        let tx = self.to.x as u32;
        let ty = self.to.y as u32;
        fx | (fy << 8) | (tx << 16) | (ty <<24)
    }

    // 無効な着手
    pub fn none() -> Self {
        MOVE_NONE
    }
}
const MOVE_NONE: Move = Move { from: POSITION_NONE, to: POSITION_NONE };

// 盤面データ
#[wasm_bindgen]
#[derive(Clone, Copy, Debug)]
pub struct Board {
    // 最後の着手
    pub last_move_b: Move,
    pub last_move_w: Move,
    // 盤面
    pub black_stones: u32, // (x,y) -> bit位置: (x + y * SIZE)
    pub white_stones: u32, // (x,y) -> bit位置: (x + y * SIZE)
    // 手番持ちのプレイヤー（先手 or 後手）
    pub turn: i32,
}

#[wasm_bindgen]
impl Board {
    // コンストラクタ
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self {
            last_move_b: MOVE_NONE,
            last_move_w: MOVE_NONE,
            black_stones: 0,
            white_stones: 0,
            turn: BLACK,
        }
    }
    // JavaScript側で clone() をよぶためのラッパ
    pub fn clone_js(&self) ->Self {
        self.clone()
    }
    
    // 最後の着手を取得
    pub fn last_move(&self, player: i32) -> Move {
        self.get_last_move(player)
    }
    #[inline]
    fn get_last_move(&self, player: i32) -> Move {
        if player == BLACK {
            self.last_move_b
        } else {
            self.last_move_w
        }
    }

    // 最後の着手を設定
    #[inline]
    fn set_last_move(&mut self, player: i32, mv: &Move) {
        if player == BLACK {
            self.last_move_b = *mv;
        } else {
            self.last_move_w = *mv;
        }
    }
    
    // 盤面を初期状態にリセットする
    pub fn reset(&mut self) {
        self.last_move_b = MOVE_NONE;
        self.last_move_w = MOVE_NONE;
        self.black_stones = 0;
        self.white_stones = 0;
        self.turn = BLACK;
    }
    
    // 盤面を初期状態にリセットする (初期値付き)
    pub fn reset_with(&mut self, black: u32, white: u32) {
        self.reset();
        self.black_stones |= black;
        self.white_stones |= white;
    }

    // 指定された場所の石を取得する
    pub fn get_stone(&self, x: i32, y: i32) -> i32 {
        let mask = 1u32 << (x + y * SIZE);
        if (self.black_stones & mask) != 0 { return BLACK; }
        if (self.white_stones & mask) != 0 { return WHITE; }
        NONE
    }

    // 指定された場所の石を設定する
    pub fn set_stone(&mut self, x: i32, y: i32, owner: i32) {
        let mask = 1u32 << (x + y * SIZE);
        if owner == BLACK {
            self.black_stones |= mask;
        } else {
            self.white_stones |= mask;
        }
    }

    // 指定された場所の石を取り除く
    pub fn clear_stone(&mut self, x: i32, y: i32) {
        let mask = 1u32 << (x + y * SIZE);
        self.black_stones &= !mask;
        self.white_stones &= !mask;
    }

    // 盤面の範囲内か判定する
    #[inline]
    fn is_in_board(x: i32, y: i32) -> bool {
        x >= 0 && x < SIZE && y >= 0 && y < SIZE
    }

    // そこに自分の石があるか判定する
    pub fn is_my_stone(&self, pos: &Position) -> bool {
        if !Self::is_in_board(pos.x as i32, pos.y as i32) { return false; }
        self.get_stone(pos.x as i32, pos.y as i32) == self.turn
    }

    // そこに石がないことを判定する
    pub fn is_no_stone(&self, pos: &Position) -> bool {
        if !Self::is_in_board(pos.x as i32, pos.y as i32) { return false; }
        self.get_stone(pos.x as i32, pos.y as i32) == NONE
    }

    // 有効な着手か判定する
    pub fn is_available_move(&self, from: &Position, to: &Position) -> bool {
        // 着手前の位置に自分の石があることをチェック
        if !self.is_my_stone(from) { return false; }

        // 着手先の位置に石が無いことをチェック
        if !self.is_no_stone(to) { return false; }

        // うろちょろ禁止ルールチェック
        let last = self.get_last_move(self.turn);
        if last.from == *to && last.to == *from {
            return false;
        }

        // 選択中の石に隣接しているかチェック
        let dx = (to.x as i32 - from.x as i32).abs();
        let dy = (to.y as i32 - from.y as i32).abs();
        dx <= 1 && dy <= 1
    }
    
    // 着手する
    pub fn do_move(&mut self, mv: &Move) {
        // 石の移動
        self.clear_stone(mv.from.x as i32, mv.from.y as i32);
        self.set_stone(mv.to.x as i32, mv.to.y as i32, self.turn);

        // 最後の着手を更新
        self.set_last_move(self.turn, mv);

        // 手番交替
        self.turn = 1 - self.turn;
    }

    // 正方形か判定する
    pub fn is_square(&self, player: i32) -> bool {
        let stones = if player == BLACK { self.black_stones } else { self.white_stones };

        // 端四判定
        if stones == 0x110_0011 { return true; }
        
        // 菱四判定
        if stones == 0x040_4404 { return true; }
        
        // 崩四判定
        if stones == 0x080_8202 || stones == 0x028_0028 { return true; }

        // 格四判定
        if (stones & 0x000_0063) != 0 {
            const PATTERN: u32 = 0x004_8009;
            if  stones       == PATTERN { return true; }
            if (stones >> 1) == PATTERN { return true; }
            if (stones >> 5) == PATTERN { return true; }
            if (stones >> 6) == PATTERN { return true; }
        }
        // 桂四判定
        if (stones & 0x000_018C) != 0 {
            const PATTERN: u32 = 0x001_2024;
            if  stones       == PATTERN { return true; }
            if (stones >> 1) == PATTERN { return true; }
            if (stones >> 5) == PATTERN { return true; }
            if (stones >> 6) == PATTERN { return true; }
        }
        if (stones & 0x000_00C6) != 0 {
            const PATTERN: u32 = 0x002_0502;
            if  stones       == PATTERN { return true; }
            if (stones >> 1) == PATTERN { return true; }
            if (stones >> 5) == PATTERN { return true; }
            if (stones >> 6) == PATTERN { return true; }
        }

        if stones == 0 { return false; }
        let tz = stones.trailing_zeros() as usize;
        let x = BIT_POS_X[tz];
        let y = BIT_POS_Y[tz];

        // 間四判定
        if (stones & 0x000_1CE7) != 0 {
            if x <= 2 && y <= 2 {
                let shifted = stones >> tz;
                if shifted == 0x000_1405 {
                    return true;
                }
            }
        }
        // 十四判定
        if (stones & 0x000_39CE) != 0 {
            if x >= 1 && x <= 3 && y <= 2 {
                let shifted = stones >> (tz as u32 - 1);
                if shifted == 0x000_08A2 {
                    return true;
                }
            }
        }
        // 方四判定
        if (stones & 0x007_BDEF) != 0 {
            if x <= 3 && y <= 3 {
                let shifted = stones >> tz;
                if shifted == 0x000_0063 {
                    return true;
                }
            }
        }
        false // 正方形ではない
    }
}
// 以下の実装はJavaScriptには公開しない
impl Board {
    // 次の手を列挙する
    pub fn enum_next_moves(&self, next_moves: &mut [Move]) -> usize {
        let mut move_count = 0usize;
        let player = self.turn;
        let mut stones = if player == BLACK { self.black_stones } else { self.white_stones };
        let last_move = self.get_last_move(player);
        let occupied = self.black_stones | self.white_stones;

        let mut cnt = 0;
        while stones != 0 && cnt < 4 {
            // 最下位の 1 ビットの位置を取得
            let tz = stones.trailing_zeros() as usize;
            // 最下位の 1 ビットを落とす
            stones &= stones - 1;

            // 座標に変換
            let x = BIT_POS_X[tz];
            let y = BIT_POS_Y[tz];
            let from = Position::new(x as u8, y as u8);
            cnt += 1;

            // 隣接するマスを調べる
            let dx1 = if x > 0 { x - 1 } else { 0 };
            let dx2 = if x < SIZE - 1 { x + 1 } else { SIZE - 1 };
            let dy1 = if y > 0 { y - 1 } else { 0 };
            let dy2 = if y < SIZE - 1 { y + 1 } else { SIZE - 1 };

            for dx in dx1..=dx2 {
                for dy in dy1..=dy2 {
                    // 元の位置はスキップ
                    if dx == x && dy == y { continue; }

                    // 石がないことをチェック
                    let pos = 1u32 << (dx + dy * SIZE);
                    if (pos & occupied) != 0 { continue; }

                    let to = Position::new(dx as u8, dy as u8);

                    // うろちょろ禁止ルールチェック
                    if to == last_move.from && from == last_move.to {
                        continue;
                    }

                    // 有効な着手を追加
                    if move_count < next_moves.len() {
                        next_moves[move_count] = Move::new(from, to);
                        move_count += 1;
                    }
                } // for dx
            }// for dy
        }// while stones != 0 && cnt < 4
        // 候補手の数を返す
        move_count
    }
}

// 大パンチチェッカー
#[wasm_bindgen]
pub struct DaiPunch {
    moves: [Move; 32], // 大パンチチェック用の候補手バッファ
    pub positions: Board,
}

#[wasm_bindgen]
impl DaiPunch {
    // コンストラクタ
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self {
            moves: [MOVE_NONE; 32],
            positions: Board::new(),
        }
    }

    // 大パンチ位置チェック
    pub fn check(&mut self, board: &Board) {
        self.positions.reset();
        
        let mut tmp_board = *board;
        for player in BLACK..=WHITE {
            tmp_board.turn = player;
            let cnt = tmp_board.enum_next_moves(&mut self.moves);
            for i in 0..cnt {
                let mut next_board = tmp_board;
                next_board.do_move(&self.moves[i]);
                if next_board.is_square(player) {
                    let x = self.moves[i].to.x as i32;
                    let y = self.moves[i].to.y as i32;
                    self.positions.set_stone(x, y, player);
                }
            }
        }
    }

    // リセットする
    pub fn reset(&mut self) {
        self.positions.reset();
    }

    // 指定された場所の石を取得する
    pub fn get_stone(&self, x: i32, y: i32) -> i32 {
        self.positions.get_stone(x, y)
    }
}
