use wasm_bindgen::prelude::*;
use rand::Rng;        // 乱数発生器
use crate::board::*;  // board.rs を使う

// 定数
const BLACK: i32 = 0;   // 先手
const WHITE: i32 = 1;   // 後手

// 次の手の候補用バッファのサイズ (1局面最大32通り)
const MAX_MOVE: usize = 32;

// 無効な値
const POSITION_NONE: Position = Position { x: 0xFF, y: 0xFF };
const MOVE_NONE: Move = Move { from: POSITION_NONE, to: POSITION_NONE };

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

// 思考エンジン（探索：アルファベータ法、評価：速く詰むか、詰まないなら自乗形四率(SKR)+乱数 ）
#[wasm_bindgen]
pub struct Engine {
    rng: rand::rngs::ThreadRng, // 乱数生成器

    max_depth: i32, // 読みの深さ
    my_order: i32,  // 自分の手番 (先手/後手)
    his_order: i32, // 相手の手番 (先手/後手)

    best_move: Move, // 最善手
}

#[wasm_bindgen]
impl Engine {
    // コンストラクタ
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Engine {
            rng: rand::thread_rng(),
            max_depth: 7, // 仮
            my_order: BLACK, // 仮
            his_order: WHITE, // 仮
            best_move: MOVE_NONE,
        }
    }

    // 次の手を取得する
    pub fn get_next_move(
        &mut self,
        board: &Board,  // 盤面
        level: i32,     // 読みの深さ
        order: i32      // CPUの手番 (先手 or 後手)
    ) -> Move {

        // 読みの深さと彼我の手番を設定
        self.max_depth = level;
        self.my_order = order;
        self.his_order = 1 - order;

        // 次の手を考える
        let eval = self.read_alpha_beta(&board, 0, i32::MIN, i32::MAX);

        if eval == i32::MIN {
            return MOVE_NONE;
        }

        self.best_move
    }

    // 自乗形四率(Square Keishi Rate)の計算 (0～100)
    fn get_skr(mut stones: u32) -> i32 {
        let mut sx = [0i32; 4];
        let mut sy = [0i32; 4];

        // 石の座標を取得
        let mut idx: usize = 0;
        while stones != 0 && idx < 4 {
            // 最下位の 1 ビットの位置を取得
            let pos = stones.trailing_zeros() as usize;

            // 座標に変換
            sx[idx] = BIT_POS_X[pos];
            sy[idx] = BIT_POS_Y[pos];
            idx += 1;

            // 最下位の 1 ビットを落とす
            stones &= stones - 1;
        }
        if idx != 4 { return 0; } // 不正

        // 4点間の距離の2乗を全部列挙（6個）
        // そのうちの最大値と最小値を求める
        let mut min_dist = i32::MAX;
        let mut max_dist = i32::MIN;

        for i in 0..4 {
            for j in (i + 1)..4 {
                let dx = sx[i] - sx[j];
                let dy = sy[i] - sy[j];
                let dist = dx * dx + dy * dy;
                if dist < min_dist {
                    min_dist = dist;
                }
                if dist > max_dist {
                    max_dist = dist;
                }
            }
        }

        // 自乗形四率(Square Keishi Rate)の計算 (0～100)
        if max_dist == 0 { return 0; }
        let skr = 100 * 2 * min_dist / max_dist;
        skr
    }

    // アルファベータ法による先読み (再帰)
    fn read_alpha_beta(
        &mut self,
        board: &Board,
        depth: i32,
        mut alpha: i32,
        mut beta: i32
    ) -> i32 {

        // 相手の石の静的評価値を計算
        let his_stones = if self.his_order == BLACK {
            board.black_stones
        } else {
            board.white_stones
        };
        let his_eval = Self::get_skr(his_stones);

        // 次の局面を列挙
        let mut next_moves =  [MOVE_NONE; MAX_MOVE];
        let move_count = board.enum_next_moves(&mut next_moves);

        let player = board.turn;

        // 自分の手番なら最も自分に有利な手を選択（自分にとっての最善手）
        // 相手の手番なら最も自分に不利な手を選択（相手にとっての最善手）
        for i in 0..move_count {

            let mut next_board = board.clone();
            next_board.do_move(&next_moves[i]);
            let mut eval: i32; // 評価値

            // 決まり手か？ (正方形判定)
            if next_board.is_square(player) {
                // 決まり手の評価値 (速いほど高い)
                if player == self.my_order {
                    eval =  (self.max_depth - depth) * 100;
                } else {
                    eval = -(self.max_depth - depth) * 100;
                }
            }
            // 先読み深さの末端に到達したか？
            else if depth + 1 == self.max_depth {
                // 自分の石の静的評価値を計算
                let my_stones = if self.my_order == BLACK {
                    next_board.black_stones
                } else {
                    next_board.white_stones
                };
                let my_eval = Self::get_skr(my_stones);

                // 静的評価値 = 彼我の評価値の差 + 乱数
                eval = my_eval - his_eval;
                eval += self.rng.gen_range(-10..=10);
                if eval >= 100 {
                    eval = 99;
                }
                if eval <= -100 {
                    eval = -99;
                }
            }
            // いずれでもないなら再帰呼び出し
            else {
                eval = self.read_alpha_beta(&mut next_board, depth + 1, alpha, beta);
            }

            // アルファカット
            if (player == self.my_order) && (eval > alpha) {
                alpha = eval;
                if depth == 0 {
                    self.best_move = next_moves[i].clone();
                }
                if alpha >= beta {
                    alpha = beta;
                    break;
                }
            }
            // ベータカット
            if (player != self.my_order) && (eval < beta) {
                beta = eval;
                if beta <= alpha {
                    beta = alpha;
                    break;
                }
            }
        }

        let best = if player == self.my_order { alpha } else { beta };

        best
    }
}
