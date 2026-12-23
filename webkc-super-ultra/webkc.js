/********** ランタイム（WASM があれば優先、無ければ純JS互換版へ自動切替） ***********/
import { loadWebKCRuntime } from "./runtime_loader.js";

let Position, Move, Board, DaiPunch;
let activeRuntimeName = "js";

/********** 思考エンジンのスレッド (Web Worker) ***********/
let worker = new Worker('worker.js', { type: 'module' });

/********** UIの要素 ***********/
const canvasBoard = document.getElementById('canvasBoard');
const selectMove = document.getElementById('selectMove');
const selectLevel = document.getElementById('selectLevel');
const selectGameType = document.getElementById('selectGameType');
const selectGameNum = document.getElementById('selectGameNum');
const group1811 = document.getElementById('group1811');
const inputGameNum1811 = document.getElementById('inputGameNum1811');
const buttonPrev1811 = document.getElementById('buttonPrev1811');
const buttonNext1811 = document.getElementById('buttonNext1811');
const buttonRand1811 = document.getElementById('buttonRand1811');
const buttonChange = document.getElementById('buttonChange');
const buttonStart = document.getElementById('buttonStart');
const textTurn = document.getElementById('textTurn');
const textTurnNum = document.getElementById('textTurnNum');
const textThinkInfo = document.getElementById('textThinkInfo');
const buttonUndo = document.getElementById('buttonUndo');
const buttonRedo = document.getElementById('buttonRedo');

/********** 定数 ***********/
const BLACK = 0; // 先手
const WHITE = 1; // 後手
const NONE = -1; // 誰でもない / 石が無い / 無効値
const SIZE = 5;  // 盤面のサイズ
const SUPER_ULTRA_BUDGET_MS = 1000; // ブラウザ上で快適な思考時間（約1秒）

let Position_NONE; // 無効な値 (app_initでランタイムから取得)
let Move_NONE;     // 無効な値 (app_initでランタイムから取得)

function isPosNone(pos) {
    return !pos || pos === Position_NONE || (pos.x === 0xFF && pos.y === 0xFF);
}

function isMoveNone(mv) {
    return !mv || mv === Move_NONE || (mv.from.x === 0xFF && mv.from.y === 0xFF);
}

/********** 変数 ***********/
// 盤面データ
let board;
// 盤面履歴
let record = [];

// 対局の状態
const GameStatus = {
    READY: 0,       // 対局前
    PLAYING: 1,     // 対局中
    FINISHED: 2,    // 終了
    RESIGNED: 3     // 投了
};
let gameStatus = GameStatus.READY;

// 何手目か
let turnCnt = 0;
// 選択中の石の位置
let selectedStone;
// 大パンチ位置データ
let daiPunch;

// プレイヤーの先手/後手
let you = BLACK;
// CPUの先手/後手
let cpu = WHITE;
// 勝者
let winner = NONE;
// CPUのレベル ("1".."7" または "super_ultra")
let cpuLevel = "super_ultra";

// 初期局面の数
const initPos1811Max = 1811;
const initPos96Max = 96;
// 初期局面データ（1811番手勝負: 全・公平対称／96番勝負: 従来互換）
const initialPosition1811 = new InitialPosition("InitialPosition1811.csv", initPos1811Max);
const initialPosition96 = new InitialPosition("InitialPosition.csv", initPos96Max);
let current1811No = 1;
let saved1811Input = "1";

// ランダム局面データ
let randomPosition;

function clamp1811No(n) {
    const num = parseInt(n, 10);
    if (!isFinite(num)) return current1811No;
    return Math.max(1, Math.min(initPos1811Max, num));
}

function setGameTypeVisibility() {
    const t = selectGameType.value;
    if (group1811) group1811.style.display = (t === "1811") ? "inline-flex" : "none";
    selectGameNum.style.display = (t === "96") ? "block" : "none";
    buttonChange.style.display = (t === "random") ? "block" : "none";
}

/********** アプリの初期化 ***********/
async function app_init() {
    Position_NONE = Position.none();
    Move_NONE = Move.none();
    board = new Board();
    selectedStone = Position_NONE;
    daiPunch = new DaiPunch();
    randomPosition = new Board();

    // 96番勝負のリスト生成
    selectGameNum.innerHTML = "";
    for (let i = 0; i < initPos96Max; i++) {
        const opt = document.createElement("option");
        opt.textContent = (i + 1) + "番";
        selectGameNum.appendChild(opt);
    }
    // 初期局面データの読み込み
    const [ok1811, ok96] = await Promise.all([
        initialPosition1811.load(),
        initialPosition96.load()
    ]);
    if (!ok1811 || !ok96) {
        showMessage("エラー", "初期局面データの読み込みに失敗しました。");
    }
    // ランダム局面の生成
    generateRandomPosition();

    // ゲーム設定の初期値
    selectMove.selectedIndex = 0;        // 先手
    selectGameType.value = "1811";       // 1811番手勝負（既定）
    current1811No = 1;
    inputGameNum1811.value = "1";
    selectGameNum.selectedIndex = 0;     // 96番勝負 1番目
    selectLevel.value = "super_ultra";   // 超超むず (KjSugi77)
    setGameTypeVisibility();

    // 盤面の初期化
    setInitialPosition();
    if (textThinkInfo) {
        const modeLabel = activeRuntimeName === "wasm" ? "WebKC WASM" : "JS互換";
        textThinkInfo.textContent = "準備完了（基盤: " + modeLabel + " / 既定AI: 超超むず）";
    }
}

/********** 一般の関数 ***********/
// ランダム盤面の生成
function generateRandomPosition() {
    randomPosition.reset();
    for (let i = 0; i < 8; i++) {
        let x, y;
        do {
            x = Math.floor(Math.random() * SIZE);
            y = Math.floor(Math.random() * SIZE);
        } while (randomPosition.get_stone(x, y) !== NONE);

        randomPosition.set_stone(x, y, (i % 2 === 0) ? BLACK : WHITE);
    }
}

// 直線を描く
function drawLine(ctx, x1, y1, x2, y2, color) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.stroke();
}

// 正方形を塗りつぶす
function fillSquare(ctx, x, y, w, color) {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, w);
}

// 円を塗りつぶす
function fillCircle(ctx, x, y, d, color) {
    ctx.beginPath();
    ctx.arc(x, y, d / 2, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
}

// 矢印を描く
function drawArrow(ctx, x1, y1, x2, y2, size, color) {
    const headLength = size;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const angle = Math.atan2(dy, dx);

    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.strokeStyle = color;
    ctx.lineWidth = 4;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(
        x2 - headLength * Math.cos(angle - Math.PI / 6),
        y2 - headLength * Math.sin(angle - Math.PI / 6)
    );
    ctx.lineTo(
        x2 - headLength * Math.cos(angle + Math.PI / 6),
        y2 - headLength * Math.sin(angle + Math.PI / 6)
    );
    ctx.lineTo(x2, y2);
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 1;
    ctx.fill();
}

// 盤面の描画
function drawBoard() {
    if (!board) return;
    const BOARD_WIDTH = canvasBoard.width;
    const BOX_WIDTH = BOARD_WIDTH / SIZE;
    const STONE_SIZE = BOX_WIDTH * 0.8;
    const MARK1_SIZE = BOX_WIDTH * 0.45;
    const MARK2_SIZE = BOX_WIDTH * 0.35;
    const ARROW_SIZE = BOX_WIDTH * 0.2;

    const ctx = canvasBoard.getContext("2d");

    // 盤面の背景色
    fillSquare(ctx, 0, 0, BOARD_WIDTH, "darkturquoise");

    // 升目の黒線
    const px1 = 0;
    const px2 = BOX_WIDTH * SIZE;
    const py1 = 0;
    const py2 = BOX_WIDTH * SIZE;
    for (let x = 0; x <= SIZE; x++) {
        const px = x * BOX_WIDTH;
        drawLine(ctx, px, py1, px, py2, "black");
    }
    for (let y = 0; y <= SIZE; y++) {
        const py = y * BOX_WIDTH;
        drawLine(ctx, px1, py, px2, py, "black");
    }

    // 石
    for (let x = 0; x < SIZE; x++) {
        for (let y = 0; y < SIZE; y++) {
            const rx = x * BOX_WIDTH + 1;
            const ry = y * BOX_WIDTH + 1;
            const rw = BOX_WIDTH - 2;
            const ex = x * BOX_WIDTH + BOX_WIDTH / 2;
            const ey = y * BOX_WIDTH + BOX_WIDTH / 2;

            // プレイヤーの石が選択されている場合
            if (!isPosNone(selectedStone)) {
                if (selectedStone.x === x && selectedStone.y === y) {
                    fillSquare(ctx, rx, ry, rw, "gold");
                }
                const pos = new Position(x, y);
                if (board.is_available_move(selectedStone, pos)) {
                    fillCircle(ctx, ex, ey, MARK1_SIZE, "gold");
                }
            }
            // 勝負がついている場合、勝者の石をハイライト
            if (winner !== NONE && turnCnt === record.length - 1) {
                if (board.get_stone(x, y) === winner) {
                    fillSquare(ctx, rx, ry, rw, "deeppink");
                }
            }
            // 大パンチ位置に印を付ける
            else {
                const punch = daiPunch.get_stone(x, y);
                if (punch !== NONE) {
                    const color = (punch === BLACK) ? "black" : "white";
                    fillCircle(ctx, ex, ey, MARK2_SIZE, color);
                }
            }
            // 直前の着手を矢印で示す
            for (let i = BLACK; i <= WHITE; i++) {
                const lastMove = board.last_move(i);
                if (isMoveNone(lastMove)) {
                    continue;
                }
                if (lastMove.from.x === x && lastMove.from.y === y) {
                    const x2 = lastMove.to.x;
                    const y2 = lastMove.to.y;

                    const ax1 = x * BOX_WIDTH + BOX_WIDTH / 2;
                    const ay1 = y * BOX_WIDTH + BOX_WIDTH / 2;
                    let ax2 = x2 * BOX_WIDTH + BOX_WIDTH / 2;
                    let ay2 = y2 * BOX_WIDTH + BOX_WIDTH / 2;
                    ax2 = (ax1 + ax2) / 2;
                    ay2 = (ay1 + ay2) / 2;

                    const color = (i === BLACK) ? "black" : "white";
                    drawArrow(ctx, ax1, ay1, ax2, ay2, ARROW_SIZE, color);
                }
            }
            // 先手の石（黒）
            if (board.get_stone(x, y) === BLACK) {
                fillCircle(ctx, ex, ey, STONE_SIZE, "black");
            }
            // 後手の石（白）
            else if (board.get_stone(x, y) === WHITE) {
                fillCircle(ctx, ex, ey, STONE_SIZE, "white");
            }
        }
    }

    // どちらが手番持ちかを表示
    switch (gameStatus) {
        case GameStatus.READY:
            textTurn.textContent = "対局前";
            textTurn.style.color = "green";
            break;
        case GameStatus.PLAYING:
            textTurn.textContent = (turnCnt % 2 === you) ? "あなた" : "CPU";
            textTurn.style.color = (turnCnt % 2 === you) ? "red" : "blue";
            break;
        case GameStatus.FINISHED:
            textTurn.textContent = "終了";
            textTurn.style.color = "green";
            break;
        case GameStatus.RESIGNED:
            textTurn.textContent = "投了";
            textTurn.style.color = "green";
            break;
    }

    textTurnNum.textContent = turnCnt;
    buttonUndo.disabled = !(turnCnt > 0);
    buttonRedo.disabled = !(turnCnt < record.length - 1);
}

// ボタン等の表示変更
function updateControls() {
    const playing = gameStatus === GameStatus.PLAYING;
    buttonStart.textContent = playing ? "投了する" : "対局開始";
    selectMove.disabled = playing;
    selectLevel.disabled = playing;
    selectGameType.disabled = playing;
    selectGameNum.disabled = playing;
    if (inputGameNum1811) inputGameNum1811.disabled = playing;
    if (buttonPrev1811) buttonPrev1811.disabled = playing;
    if (buttonNext1811) buttonNext1811.disabled = playing;
    if (buttonRand1811) buttonRand1811.disabled = playing;
    buttonChange.disabled = playing;
}

// 初期配置
function setInitialPosition() {
    switch (selectGameType.value) {
        // 1811番手勝負（全・公平対称／1〜3手必勝除外）
        case "1811": {
            const idx = clamp1811No(current1811No) - 1;
            const black = initialPosition1811.black[idx];
            const white = initialPosition1811.white[idx];
            if (black && white) {
                board.reset_with(black.stones, white.stones);
            } else {
                board.reset();
            }
            break;
        }
        // 96番勝負（従来互換）
        case "96": {
            const initPosNo = selectGameNum.selectedIndex;
            const black = initialPosition96.black[initPosNo];
            const white = initialPosition96.white[initPosNo];
            if (black && white) {
                board.reset_with(black.stones, white.stones);
            } else {
                board.reset();
            }
            break;
        }
        // ランダム
        default: {
            board = randomPosition.clone_js();
            break;
        }
    }

    gameStatus = GameStatus.READY;
    winner = NONE;
    turnCnt = 0;
    record = [];
    selectedStone = Position_NONE;
    daiPunch.reset();

    drawBoard();
    updateControls();
}

// 着手と棋譜更新
function doMoveAndRecord(move) {
    board.do_move(move);
    turnCnt++;
    if (turnCnt === record.length) {
        record.push(board.clone_js());
    } else if (turnCnt < record.length) {
        record[turnCnt] = board.clone_js();
        const del_index = turnCnt + 1;
        if (del_index < record.length) {
            record.splice(del_index);
        }
    } else {
        showMessage("エラー", "棋譜に予期しないエラーが発生しました。");
    }
}

/********** Web Workerのイベントハンドラ ***********/
function worker_start() {
    if (textThinkInfo) {
        const label = cpuLevel === "super_ultra" ? "超超むず" : "WebKC Lv." + cpuLevel;
        textThinkInfo.textContent = label + " が思考中...";
    }

    const last_move_b = board.last_move_b.to_u32();
    const last_move_w = board.last_move_w.to_u32();
    const board_obj = {
        last_move_b: last_move_b,
        last_move_w: last_move_w,
        black_stones: board.black_stones,
        white_stones: board.white_stones,
        turn: board.turn
    };

    worker.postMessage({
        command: "getNextMove",
        board_obj: board_obj,
        engine: cpuLevel === "super_ultra" ? "super_ultra" : "webkc",
        level: cpuLevel,
        order: cpu,
        budgetMs: SUPER_ULTRA_BUDGET_MS
    });
}

worker.onmessage = worker_onmessage;

function worker_onmessage(e) {
    const data = e.data || {};
    if (data.status === "reset_ok") return;
    if (data.status === "error") {
        showMessage("思考エラー", data.error || "CPU の思考中にエラーが発生しました。");
        return;
    }
    if (data.status !== "ok") return;

    const nextMove_u32 = data.result;
    const move = Move.from_u32(nextMove_u32);
    if (isMoveNone(move)) return;

    doMoveAndRecord(move);
    daiPunch.check(board);

    if (textThinkInfo && data.meta) {
        const name = data.meta.engine === "super_ultra" ? "超超むず" : "WebKC Lv." + data.meta.level;
        const ms = typeof data.meta.thinkMs === "number" ? " (" + data.meta.thinkMs + "ms)" : "";
        textThinkInfo.textContent = name + "：" + (data.meta.comment || "") + ms;
    }

    drawBoard();

    if (board.is_square(cpu)) {
        winner = cpu;
        gameStatus = GameStatus.FINISHED;
        selectedStone = Position_NONE;
        drawBoard();
        updateControls();
        showMessage("形四", "あなたの負けです！");
    }
}

// メッセージボックスの表示
function showMessage(title, message) {
    document.getElementById("alertTitle").textContent = title;
    document.getElementById("alertMessage").textContent = message;
    const modal = new bootstrap.Modal(document.getElementById("alertModal"));
    modal.show();
}

/********** UIのイベントハンドラ ***********/
// 対局開始/投了ボタン
buttonStart.addEventListener('click', function () {
    // 対局中 → 投了する
    if (gameStatus === GameStatus.PLAYING) {
        if (board.turn === cpu) {
            worker.terminate();
            worker = new Worker('worker.js', { type: 'module' });
            worker.onmessage = worker_onmessage;
        }
        gameStatus = GameStatus.RESIGNED;
        selectedStone = Position_NONE;
        if (textThinkInfo) textThinkInfo.textContent = "投了しました。";
        drawBoard();
        updateControls();
    }
    // 対局開始する
    else {
        you = (selectMove.selectedIndex === 0) ? BLACK : WHITE;
        cpu = (selectMove.selectedIndex === 0) ? WHITE : BLACK;
        cpuLevel = selectLevel.value;

        worker.postMessage({ command: "reset" });
        if (textThinkInfo) textThinkInfo.textContent = "";

        setInitialPosition();
        record.push(board.clone_js());

        gameStatus = GameStatus.PLAYING;
        drawBoard();
        updateControls();

        if (cpu === BLACK) {
            worker_start();
        }
    }
});

// 盤面のクリック（着手の操作）
canvasBoard.addEventListener("pointerdown", (e) => {
    const rect = canvasBoard.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    canvasBoard_onClick(x, y);
});

function canvasBoard_onClick(px, py) {
    if (gameStatus !== GameStatus.PLAYING) return;
    if (board.turn === cpu) {
        showMessage("エラー", "あなたの手番ではありません!");
        return;
    }

    const BOARD_WIDTH = canvasBoard.width;
    const BOX_WIDTH = BOARD_WIDTH / SIZE;
    const x = Math.floor(px / BOX_WIDTH);
    const y = Math.floor(py / BOX_WIDTH);
    const pos = new Position(x, y);

    if (board.is_my_stone(pos)) {
        selectedStone = pos;
        drawBoard();
    } else if (!isPosNone(selectedStone)) {
        if (board.is_available_move(selectedStone, pos)) {
            const move = new Move(selectedStone, pos);
            doMoveAndRecord(move);
            daiPunch.check(board);
            selectedStone = Position_NONE;
            drawBoard();

            if (board.is_square(you)) {
                winner = you;
                gameStatus = GameStatus.FINISHED;
                drawBoard();
                updateControls();
                showMessage("形四", "あなたの勝ちです！！");
                return;
            }

            worker_start();
        }
    }
}

// 初期局面タイプの変更
selectGameType.addEventListener('change', function () {
    setGameTypeVisibility();
    setInitialPosition();
});

// 1811番手勝負の番号入力（タップ時自動クリア・未変更時復元・範囲クランプ）
function apply1811No(no) {
    current1811No = clamp1811No(no);
    inputGameNum1811.value = String(current1811No);
    setInitialPosition();
}

inputGameNum1811.addEventListener('focus', function () {
    saved1811Input = inputGameNum1811.value || String(current1811No);
    inputGameNum1811.value = '';
});

inputGameNum1811.addEventListener('blur', function () {
    const clean = inputGameNum1811.value.replace(/[^0-9]/g, '');
    if (!clean) {
        inputGameNum1811.value = saved1811Input;
        return;
    }
    apply1811No(clean);
});

inputGameNum1811.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') {
        inputGameNum1811.blur();
    }
});

buttonPrev1811.addEventListener('click', function () {
    const next = current1811No <= 1 ? initPos1811Max : current1811No - 1;
    apply1811No(next);
});

buttonNext1811.addEventListener('click', function () {
    const next = current1811No >= initPos1811Max ? 1 : current1811No + 1;
    apply1811No(next);
});

buttonRand1811.addEventListener('click', function () {
    const next = Math.floor(Math.random() * initPos1811Max) + 1;
    apply1811No(next);
});

// 余白タップで入力フォーカス解除（ソフトウェアキーボードを閉じる）
document.addEventListener('click', function (e) {
    if (!e.target.closest('input, select, textarea, button')) {
        if (document.activeElement && document.activeElement.blur) {
            document.activeElement.blur();
        }
    }
});

// 96番勝負の局面選択の変更
selectGameNum.addEventListener('change', function () {
    setInitialPosition();
});

// ランダム局面のチェンジボタン
buttonChange.addEventListener('click', function () {
    generateRandomPosition();
    setInitialPosition();
});

// 戻るボタン
buttonUndo.addEventListener('click', function () {
    if (turnCnt === 0) return;
    turnCnt--;
    board = record[turnCnt].clone_js();
    selectedStone = Position_NONE;
    daiPunch.check(board);
    drawBoard();
});

// 進むボタン
buttonRedo.addEventListener('click', function () {
    if (turnCnt >= record.length - 1) return;
    turnCnt++;
    board = record[turnCnt].clone_js();
    selectedStone = Position_NONE;
    daiPunch.check(board);
    drawBoard();
});

/********** 起動時の処理・レイアウト表示更新 ***********/
function updateLayout() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const isHorizontal = w >= h;

    const layout = document.getElementById("layout");
    if (isHorizontal) {
        layout.classList.add("horizontal");
        layout.classList.remove("vertical");
    } else {
        layout.classList.add("vertical");
        layout.classList.remove("horizontal");
    }

    let size;
    if (isHorizontal) {
        size = Math.min(h * 0.8, w * 0.4);
    } else {
        size = Math.min(w * 0.9, h * 0.5);
    }
    size = Math.min(size, 600);
    canvasBoard.width = size;
    canvasBoard.height = size;
}

// ロード時
document.addEventListener("DOMContentLoaded", async () => {
    const rt = await loadWebKCRuntime();
    Position = rt.Position;
    Move = rt.Move;
    Board = rt.Board;
    DaiPunch = rt.DaiPunch;
    activeRuntimeName = rt.runtime;

    await app_init();
    updateLayout();
    drawBoard();
});

// 画面サイズ変更時
window.addEventListener("resize", () => {
    updateLayout();
    drawBoard();
});
