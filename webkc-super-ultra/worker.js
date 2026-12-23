/***********************
  思考エンジンのスレッド（WebKC + 超超むず）
 ***********************/

import { loadWebKCRuntime } from './runtime_loader.js';
import { SuperUltraKeishiEngine } from './super_ultra_engine.js';

/********** 変数 ***********/
let runtime = null;
let engine = null;
let initPromise = null;

/********** 初期化 ***********/
function ensureInitialized() {
    if (!initPromise) {
        initPromise = (async () => {
            runtime = await loadWebKCRuntime();
            engine = new runtime.Engine();
        })();
    }
    return initPromise;
}
ensureInitialized();

/********** メッセージハンドラ ***********/
onmessage = async (e) => {
    await ensureInitialized();

    const data = e.data || {};

    // 新規対局時に超超むずの置換表をリセット
    if (data.command === 'reset') {
        SuperUltraKeishiEngine.clearTT();
        postMessage({ status: 'reset_ok', runtime: runtime.runtime });
        return;
    }

    // getNextMove の処理
    if (data.command === 'getNextMove') {
        try {
            const board_obj = data.board_obj;
            const level = data.level;
            const order = data.order;
            const useSuperUltra = data.engine === 'super_ultra' || level === 'super_ultra';

            if (useSuperUltra) {
                const budgetMs = typeof data.budgetMs === 'number' ? data.budgetMs : 1000;
                const res = SuperUltraKeishiEngine.chooseMoveForWebKC(board_obj, { budgetMs });
                postMessage({
                    status: 'ok',
                    result: res.move_u32,
                    meta: {
                        engine: 'super_ultra',
                        runtime: runtime.runtime,
                        depth: res.depth,
                        score: res.score,
                        nodes: res.nodes,
                        thinkMs: res.thinkMs,
                        comment: res.comment
                    }
                });
                return;
            }

            // 既存の WebKC 思考エンジン（レベル1〜7）
            const started = Date.now();
            const { Board, Move } = runtime;
            const last_move_b = Move.from_u32(board_obj.last_move_b);
            const last_move_w = Move.from_u32(board_obj.last_move_w);
            const board = new Board();
            board.last_move_b = last_move_b;
            board.last_move_w = last_move_w;
            board.black_stones = board_obj.black_stones;
            board.white_stones = board_obj.white_stones;
            board.turn = board_obj.turn;

            const lv = Math.max(1, Math.min(7, Number(level) || 7));
            const nextMove = engine.get_next_move(board, lv, order);
            const nextMove_u32 = nextMove.to_u32();
            const thinkMs = Date.now() - started;

            postMessage({
                status: 'ok',
                result: nextMove_u32,
                meta: {
                    engine: 'webkc',
                    runtime: runtime.runtime,
                    level: lv,
                    thinkMs: thinkMs,
                    comment: 'WebKC Lv.' + lv
                }
            });
        } catch (err) {
            postMessage({
                status: 'error',
                error: err && err.message ? err.message : String(err)
            });
        }
    }
};
