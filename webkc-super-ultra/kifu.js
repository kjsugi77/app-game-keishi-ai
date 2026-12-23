// 棋譜クラス
class Kifu {
    static BLACK = 0;  // 先手
    static WHITE = 1;  // 後手
    static NONE  = -1; // なし
    static SIZE  = 5;  // 盤のサイズ (5×5マス)

    constructor(str) {
        this.player = Kifu.NONE; // 先手/後手
        this.stones = 0; // 石の位置

        // 文字数チェック
        if (!str || str.length < 12) return;

        // 先手/後手
        const c = str[0];
        if (c === 'B' || c === 'b') {
            this.player = Kifu.BLACK;
        } else if (c === 'W' || c === 'w') {
            this.player = Kifu.WHITE;
        } else {
            return; // 1文字目が不正
        }

        // 石の座標を解釈
        const s = str.substring(1);
        const items = s.split(",").filter(x => x.length > 0);
        if (items.length !== 4) return; // 座標データが4個無い

        for (let i = 0; i < 4; i++) {
            const item = items[i];
            if (item.length !== 2) return; // 座標データが2文字でない

            const x = item.charCodeAt(0) - '0'.charCodeAt(0) - 1;
            const y = item.charCodeAt(1) - '0'.charCodeAt(0) - 1;

            if (x < 0 || x >= Kifu.SIZE) return;
            if (y < 0 || y >= Kifu.SIZE) return;

            this.stones |= (1 << (y * 5 + x));
        }
    }
}

// 初期局面クラス
class InitialPosition {
    constructor(path, max) {
        // 初期局面の棋譜ファイルパスと棋譜データ
        this.InitialPositionFilePath = path;
        this.InitialPositionNum = max;
        this.black = new Array(max);
        this.white = new Array(max);
    }

    // 初期局面のロード
    async load() {
        try {
            // 初期局面を読み込む
            const text = await fetch(this.InitialPositionFilePath).then(r => r.text());
            const lines = text.split(/\r?\n/);

            if (lines.length < this.InitialPositionNum * 3 - 1) {
                console.log("InitialPosition.load: few lines", lines.length);
                return false; // 行数が足りない
            }

            for (let i = 0; i < this.InitialPositionNum; i++) {
                const strB = lines[i * 3];
                const strW = lines[i * 3 + 1];

                const kifB = new Kifu(strB);
                const kifW = new Kifu(strW);

                if (kifB.player !== Kifu.BLACK) return false; // 先手の棋譜が不正
                if (kifW.player !== Kifu.WHITE) return false; // 後手の棋譜が不正

                this.black[i] = kifB;
                this.white[i] = kifW;
            }

            return true;
        } catch (e) {
            return false; // ファイルアクセスエラーなど
        }
    }
}
