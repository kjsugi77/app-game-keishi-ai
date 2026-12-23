# WebKC + 超超むず (KjSugi77) — ブラウザ対戦版

西村様公開の **[lipoyang/WebKC](https://github.com/lipoyang/WebKC)**（MIT License）に、形四 AI 対局場向けの最強エンジン **「超超むず（`SuperUltraKeishiAI` v2.2）」** を組み込んだ一式です。

ブラウザだけで **人間 vs 超超むず（既定・約1秒思考）** および **人間 vs WebKC レベル 1〜7** をそのまま対戦できます。**Rust / `wasm-pack` が無くても即動作**する純 JavaScript 互換ランタイムを同梱しており、ビルド済み `./pkg/` を配置すれば自動的に Rust/WASM 側を優先使用します。

## 1. ローカルで今すぐ動かす（Rust 不要）

`index.html` は ES Module / Web Worker / CSV 読込を使うため、`file://` 直接開きではなく簡易 HTTP サーバー経由で開きます。

```powershell
cd webkc-super-ultra
python -m http.server 8000
```

ブラウザで `http://localhost:8000/` を開くと対戦できます。

- **レベル**：`超超むず (KjSugi77)`（既定）／ `1`〜`7`（WebKC 互換）
- **配置**：`1811番手勝負`（既定・`InitialPosition1811.csv` の 1〜1811番。`＜`／`＞`／番号直接入力／`抽選` に対応）／ `96番勝負`（従来 `InitialPosition.csv` 互換）／ `ランダム`
  - **1811番手勝負の定義**：5×5盤面上で黒4コマ・白4コマが完全対等（点対称・左右対称・対角対称の3系統すべて）となる全配置から、16対称（回転・反転8通り×黒白入替2通り）の重複・初期正方形・1〜3手以内の必勝手順を数学的に厳密除外した **全 1,811 種類**（決定的な順番で番号付け）。
- **操作**：自分のコマをクリック → 光った移動先マスをクリック／`戻る`・`進む` で局面確認／思考欄に先読み手数・評価値・検討局面数・思考時間を表示

## 2. 静的ホスティング（GitHub Pages 等）で公開する

`webkc-super-ultra/` の中身をそのまま GitHub Pages / Netlify / Cloudflare Pages 等へ置くだけで公開できます（`./dist.sh` を実行すると配布用 `./dist/` が作成されます）。

## 3. オプション：Rust / WASM ビルドを併用する場合

WebKC のレベル 1〜7 を本家 Rust/WASM で動かしたい場合のみ、以下を実行して `./pkg/` を生成します（`超超むず` は引き続き JS/Worker で高速動作します）。

```sh
cargo install wasm-pack
wasm-pack build --target web
./dist.sh
```

## 4. 本家 `lipoyang/WebKC` へ組み込む際の差分ファイル

すでに `./pkg/webkc_rust.js` が揃っている本家 `lipoyang/WebKC` に「超超むず」だけを追加する場合は、次のファイル一式がそのまま使えます：

- **新規追加**：`super_ultra_engine.js`（＋未ビルド対応を残すなら `runtime_loader.js`、`webkc_js_runtime.js`）
- **更新**：`worker.js`、`index.html`、`webkc.js`、`dist.sh`

## 5. ライセンス・謝辞

- 本フォルダの WebKC UI・`InitialPosition.csv`・Rust ソースおよび互換ランタイム（`webkc_js_runtime.js`）は、MIT License のもとで [lipoyang/WebKC](https://github.com/lipoyang/WebKC)（Copyright (c) 2026 Bizan Nishimura）を利用・参照しています。原文は [LICENSE](LICENSE) をご確認ください。
- 「超超むず」思考エンジン（`super_ultra_engine.js`）は `ai-templates/gas-super-ultra-ai/Code.gs`（KjSugi77）から抽出した ES Module 版です。
