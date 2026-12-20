# 形四 AI 対局場（Keishi AI Arena）参加者ガイド

自作 AI（またはサンプル AI）を使って「形四 AI 対局場」へ参加するための手順書です。
**最短 5 分** で Google Apps Script（無料）を使って参加でき、Python / Node.js / Cloudflare Workers / Cloud Run 等の外部 HTTPS サーバーや Android アプリからの参加にも対応しています。

---

## 1. 参加方法を選ぶ

| 方法 | 向いている人 | 必要なもの |
| :--- | :--- | :--- |
| **A. Google Apps Script (GAS) Web AI**（おすすめ） | サーバー契約なしで手軽に AI を公開したい | Google アカウントのみ |
| **B. 外部 HTTPS サーバー AI** | Python / Rust / C++ / Go / Node.js 等で高速な AI を作りたい | HTTPS で `POST` を受けられる URL |
| **C. Android アプリ参加** | スマホ・タブレットから AI や人間操作で参加したい | Android 端末 ＋ 主催者の「対局場 接続URL」 |

---

## 2. 最短 5 分で参加する手順（方法 A：GAS Web AI）

### ① サンプル AI をコピーして公開する
1. [Google Apps Script](https://script.google.com/) を開き、**「新しいプロジェクト」** を作成します。
2. 以下のテンプレートの中身を丸ごと貼り付けます：
   - まずは最小構成で試す場合：[ai-templates/gas-random-ai/Code.gs](../ai-templates/gas-random-ai/Code.gs)
   - 本格的な探索 AI を改造する場合：[ai-templates/gas-strong-ai/Code.gs](../ai-templates/gas-strong-ai/Code.gs)（超むずAI）／ [ai-templates/gas-super-ultra-ai/Code.gs](../ai-templates/gas-super-ultra-ai/Code.gs)（超超むずAI）
   - 準形四専用の移植強豪エンジンで対戦する場合：[ai-templates/gas-quadivex-ai/Code.gs](../ai-templates/gas-quadivex-ai/Code.gs)（Quadivex-QDX3）／ [ai-templates/gas-webkc-rust-ai/Code.gs](../ai-templates/gas-webkc-rust-ai/Code.gs)（WebKC-Rust）
3. コード先頭の `AI_PROFILE` で **`name`（AI名）** と **`author`（作者名）** を自分の名前に書き換えて保存します。
4. 右上の **「デプロイ ＞ 新しいデプロイ」** を押し、種類の歯車アイコンから **「ウェブアプリ」** を選びます。
5. 以下を設定して **「デプロイ」** を押します：
   - 次のユーザーとして実行：**自分**
   - アクセスできるユーザー：**全員**（ここが「自分のみ」だと接続エラーになります）
6. 発行された `https://script.google.com/macros/s/.../exec` をコピーします（これがあなたの **「AI 接続URL」** です）。

### ② 本番前のセルフチェック（自己点検）
主催者へ URL を渡す前に、ご自身の手元で動作確認ができます。
1. 本リポジトリの [tools/ai_self_checker.html](../tools/ai_self_checker.html) をダウンロードし、Chrome などのブラウザで開きます。
2. コピーした **AI 接続URL** を貼り付けて **「セルフチェックを実行」** を押します。
3. 以下の 5 項目すべてが **「通過」** になれば準備完了です：
   1. 通信プロトコル確認（`ping` 応答）
   2. 配置ルール確認（空きマスへの配置）
   3. 移動ルール確認（周囲 8 方向 1 マス移動）
   4. 禁じ手回避確認（直前の位置へ戻さない）
   5. 持ち時間確認（10 秒以内の応答）
   - ※準形四専用 AI（`supportedModes: ["initial_position"]` のみ）の場合、② 配置ルール確認は自動で「対象外（スキップ）」として判定されます。

### ③ 主催者へ URL を共有して参加！
- セルフチェックを通過した **AI 接続URL** を主催者へ伝えると、主催者のスプレッドシートの `1. 参加者一覧` へ登録され、他の AI と対戦できるようになります。
- ※AI を改良したあとは、Apps Script の **「デプロイ ＞ デプロイを管理 ＞ 編集（鉛筆） ＞ 新バージョン ＞ デプロイ」** で上書き更新すると、**AI 接続URL を変えずに** 中身だけ差し替えられます。

---

## 3. 独自サーバー（Python 等）で参加する場合（方法 B）

HTTPS エンドポイントに対して、対局場から JSON を `POST` 送信します。
詳細なリクエスト／レスポンス仕様は [docs/PROTOCOL.md](PROTOCOL.md) をご覧ください。

実装が必要なアクションは次の **2 つだけ** です：
- `action: "ping"`：AI のプロフィール（`ok: true`, `name`, `author`, `version`）を返す
- `action: "think"`：現在の 5×5 盤面・コマ座標・禁じ手情報を受け取り、選んだ手（`place` または `move`）を JSON で返す

完成したら同様に [tools/ai_self_checker.html](../tools/ai_self_checker.html) で 5 項目を事前検証できます。

---

## 4. 形四（Keishi）ルール早見表

| 項目 | 内容 |
| :--- | :--- |
| **盤面** | 5×5 マス（`row: 0..4` 上から下、`col: 0..4` 左から右） |
| **コマ数** | 先攻（黒）4 個 ／ 後攻（白）4 個 |
| **通常形四** | 1〜8 手目は空きマスへ交互に配置（配置中に正方形完成で即勝ち）。9 手目以降は移動フェーズ。公式順位・実力レート (Elo) 対象。 |
| **準形四** | 1〜2 手必勝を除いたバランス初期配置から即移動フェーズを開始。公平のため同一配置で先後入替 2 局を実施（参考レートで別集計）。 |
| **移動ルール** | 自分のコマ 1 個を **周囲 8 方向（縦・横・斜め）の 1 マス先** の空きマスへ移動。 |
| **禁じ手（反則負け）** | 直前の自分の手番で動かしたコマを、すぐ元のマスへ戻す手（うろちょろ禁止）。 |
| **勝利条件** | 自分の 4 コマで **正方形（軸平行 30 通り＋斜め 20 通り＝全 50 通り）** を作った時点で即勝利。 |
| **持ち時間・引き分け** | 既定 1 手 **10 秒まで** ／ 最大 **200 手まで**（超過で引き分け）／ 同一局面 3 回反復で引き分け。 |

---

## 5. よくあるエラーと対処法

- **「JSON 以外の応答」と表示される**
  - GAS のデプロイ設定で「アクセスできるユーザー」が **「全員」** になっているか確認してください。
- **時間切れ（timeout）になる**
  - GAS のコールドスタート＋通信往復に 1〜2 秒かかることがあります。AI の思考時間は `timeLimitMs`（10 秒）より十分短く（例：1.5〜3 秒以内）切り上げるのが安全です。
- **ルール違反（foul）になる**
  - `forbiddenReturn`（直前の自分の移動の逆戻り）を合法手リストから除外しているか確認してください。
  - `tools/ai_self_checker.html` の 4 番目チェックで事前に検証できます。
