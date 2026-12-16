# 形四（Keishi）AI対戦アリーナ ＆ 対戦者Androidアプリ 仕様書 v1.0（確定版）

> [!NOTE]
> **新しい Antigravity エージェントへの引き継ぎメモ**  
> 本書は新規プロジェクト `app-game-keishi-ai` の確定仕様書です。  
> まず **Phase 1（`yasushi00/keishi-kjf` の実スキーマ確認＋審判エンジン＆KJF出力の実装・検証）** から順に、Phase 2 → Phase 3 → Phase 4 へと段階的に実装を進めてください。  
> なお、既存アプリ `c:\projects\app-game-keishi`（公開済み個人対戦アプリ）のソースコードは変更せず、参考・移植元（例：`ai_engine.js` の強AIロジック）として参照するのみとしてください。

---

## 1. プロジェクト概要・基本方針

| 項目 | 確定内容 |
| :--- | :--- |
| **プロジェクト名** | `app-game-keishi-ai`（形四 AI 対戦アリーナ） |
| **フォルダ / リポジトリ** | `C:\projects\app-game-keishi-ai` ／ GitHub **Public** リポジトリ |
| **目的** | AI将棋大会のように、複数のコンピュータ（AI）同士を形四で自動対戦させ、盤面をビジュアル表示しながら棋譜（KJF v1.0）を記録・観戦できる仕組みを構築する |
| **開発対象（2本柱）** | ① **大会アリーナ本体**（Google スプレッドシート ＋ GAS）<br>② **対戦者クライアント（兼 動作確認用）Android アプリ**（`android-ai-client/`）＋ 配布用 GAS サンプルAI（`ai-templates/`） |
| **対戦ルールのメイン** | **通常の形四**（空盤から4コマずつ配置 → 周囲8方向1マス移動）を標準とし、**準形四（初期配置あり・96番勝負互換）** も対局設定で選択可能にする |
| **参加者登録の権限** | 身内・知人同士の運用を想定し、**スプレッドシートを共有して直接 URL 入力＆実行ボタンで登録**する方式を採用（Android アプリからのワンタップ参加登録にも対応） |
| **制限時間・最大手数** | 1手あたり **10秒以内**（設定で変更可）、最大 **200手**（超過時は引き分け） |
| **ビジュアル表示** | **スプレッドシートの 5×5 セル盤面** ＋ **専用 HTML 観戦ダイアログ（配置・移動アニメ＆棋譜再生つき）** の両対応 |
| **棋譜互換目標** | [KJF v1.0（yasushi00/keishi-kjf）](https://github.com/yasushi00/keishi-kjf) 完全準拠 ／ [Keishi Replay（yasushi00.github.io/keishi-replay）](https://yasushi00.github.io/keishi-replay/) でそのまま再生可能 |

---

## 2. システム全体像（Push型 WebアプリAI ＋ Pull型 AndroidアプリAI 両対応）

> [!IMPORTANT]
> **なぜ Android アプリAI は「Pull型（ポーリング）」接続にするのか？**  
> Google Apps Script（`UrlFetchApp.fetch`）は Google のクラウド上で動作するため、家庭内 Wi-Fi にある Android 端末のローカルIPへ直接アクセスできません。  
> そこでアリーナ GAS は以下の **2方式を共通 JSON プロトコルで透過的に扱う** 設計にします：
> - **Push型（WebアプリURL参加）**：他の参加者が公開した GAS Webアプリ等の URL へ、アリーナ GAS から `POST` で思考リクエストを送信。
> - **Pull型（Android 対戦アプリ参加）**：アリーナ GAS 自身も Webアプリとしてエンドポイントを公開し、Android アプリがアリーナ URL へ参加登録＆ターン監視（ポーリング）を行い、自分の手番が来たら端末内の AI エンジンで思考して着手を `POST` 返却。  
> これにより、**ルーター設定や中継サーバー不要で、Android タブレット／スマホがそのまま大会の「対戦者AI」としてスプレッドシート上で対戦・動作確認**できます！

```mermaid
flowchart LR
    subgraph CloudAI["Push型 参加者AI（WebアプリURL）"]
        AI1["参加者AのAI\n(GAS Webアプリ等)"]
        AI2["公式サンプルAI\n(GAS Webアプリ)"]
    end

    subgraph AndroidApp["Pull型 対戦者Androidアプリ"]
        AppUI["Android 対戦クライアント\n・アリーナURL接続＆参加登録\n・搭載AI選択（超むず/ふつう/ランダム等）\n・ライブ盤面＆通信ログ表示"]
    end

    subgraph Arena["Google スプレッドシート ＋ GAS（大会アリーナ）"]
        S1["1. 参加者一覧シート"]
        S2["2. 対局アリーナシート\n（対戦選択・開始・5×5セル盤面）"]
        S3["3. 棋譜ログ (KJF) シート"]
        S4["4. 成績・順位表シート"]
        Judge["GAS 審判エンジン＆WebAPI\n(doPost / stepMatch / 合法手・反則判定)"]
        Viewer["HTML観戦ダイアログ\n（1手ずつステップ進行＆アニメ表示）"]
    end

    Replay["Keishi Replay\n(yasushi00.github.io/keishi-replay)"]

    AI1 <-->|"Push: HTTPS POST (JSON)"| Judge
    AI2 <-->|"Push: HTTPS POST (JSON)"| Judge
    AppUI <-->|"Pull: 参加登録 / 手番取得 / 着手送信 (JSON)"| Judge
    Judge <--> S1
    Judge <--> S2
    Judge --> S3
    Judge --> S4
    Viewer <-->|"1手ずつ google.script.run"| Judge
    S3 -.->|"KJF v1.0 JSON"| Replay
```

---

## 3. Google スプレッドシート ＆ GAS 設計

### 3.1 シート構成（4シート・初回セットアップ関数で自動生成）

| シート名 | 役割 | 主な列・UI要素 |
| :--- | :--- | :--- |
| **1. 参加者一覧** | 参加者AIの登録・疎通確認・一覧管理 | 参加者ID / AI名 / 作者名 / バージョン / 接続方式（`PUSH_URL` / `ANDROID_PULL`） / WebアプリURL（またはクライアントID） / ステータス（`✅ 疎通OK` / `🟢 待機中` / `❌ エラー`） / 平均応答ms / 登録日時 / **[URL入力欄＆「参加登録・疎通確認」ボタン]** |
| **2. 対局アリーナ** | 対戦カード設定・実行・5×5セル盤面 | 先攻(黒)プルダウン / 後攻(白)プルダウン / ルールモード（`standard` 通常形四 ／ `initial_position` 準形四） / 1手制限時間（既定 `10` 秒） / 最大手数（既定 `200` 手） / **[対局開始]** **[観戦ボードを開く]** **[一時停止/中断]** ボタン / **5×5ビジュアルセル盤面**（色分け・直前移動ハイライト・勝利正方形強調） / 現在手数・手番・直近思考時間・対局ログ |
| **3. 棋譜ログ (KJF)** | 全対局の棋譜データ保存 | 対局ID / 対局日時 / ルールモード / 先攻AI / 後攻AI / 勝者 / 決着理由（`square` / `foul` / `timeout` / `error` / `maxPly` / `repetition`） / 総手数 / **KJF v1.0 JSON文字列** / Drive保存リンク（任意） |
| **4. 成績・順位表** | 大会戦績の自動集計 | AI名 / 対局数 / 勝 / 敗 / 引分 / 反則敗 / 勝率 / 先手勝率 / 後手勝率 / 総当たり対戦マトリクス |

### 3.2 GAS の 6分制限・描画遅延対策
- **1手ごとステップ実行方式**：HTML 観戦ダイアログ（`ViewerDialog.html`）から `google.script.run.stepMatch(matchId)` を 1手ずつ呼び出して対局を進行する。これにより長手数・長考でも GAS の 6 分タイムアウトを完全回避する。
- **シート単独実行フォールバック**：シート上の `[対局開始]` ボタンから直接実行した場合も、安全時間（約4分30秒）で `PropertiesService` に状態を保存して自動継続／再開可能とする。
- **二重ビジュアル更新**：毎手ごとに、HTML 観戦ダイアログ上でコマ配置・スライド移動・矢印・勝利ラインをアニメーション表示しつつ、スプレッドシート上の 5×5 セル盤面も同期更新する。
- **302 リダイレクト対策**：Push型 AI への通信は必ず `UrlFetchApp.fetch(url, { method: 'post', contentType: 'application/json', payload: JSON.stringify(body), followRedirects: true, muteHttpExceptions: true })` を使用する。

---

## 4. 対戦プロトコル仕様（Keishi AI HTTP/JSON Protocol v1.0）

Push型（WebアプリAI）も Pull型（AndroidアプリAI）も、思考に使う盤面・着手 JSON 形式は **完全共通** とします。

### 4.1 座標系・盤面表現
- 5×5 盤面：`row` = `0..4`（上から下）、`col` = `0..4`（左から右）
- セル値：`null`（空） / `"black"`（先攻） / `"white"`（後攻）

### 4.2 Push型（アリーナ GAS → 参加者 Webアプリ URL）

#### (1) 疎通・プロフィール確認（`action: "ping"`）
- **Request**:
```json
{
  "protocol": "keishi-ai-http",
  "protocolVersion": "1.0",
  "action": "ping"
}
```
- **Response**:
```json
{
  "ok": true,
  "name": "MyKeishiAI",
  "author": "PlayerName",
  "version": "1.0.0",
  "comment": "評価関数＋探索AI",
  "supportedModes": ["standard", "initial_position"]
}
```

#### (2) 思考リクエスト（`action: "think"`）
- **Request**:
```json
{
  "protocol": "keishi-ai-http",
  "protocolVersion": "1.0",
  "action": "think",
  "matchId": "20261213-001",
  "mode": "standard",
  "ply": 9,
  "maxPly": 200,
  "turn": "black",
  "phase": "move",
  "timeLimitMs": 10000,
  "board": [
    [null, "black", null, null, null],
    [null, null, "white", null, "black"],
    [null, "white", null, null, null],
    ["black", null, null, null, "white"],
    ["white", null, null, "black", null]
  ],
  "pieces": {
    "black": [[0, 1], [1, 4], [3, 0], [4, 3]],
    "white": [[1, 2], [2, 1], [3, 4], [4, 0]]
  },
  "lastMoveByPlayer": {
    "black": { "from": [3, 1], "to": [3, 0] },
    "white": { "from": [2, 2], "to": [2, 1] }
  },
  "forbiddenReturn": { "from": [3, 0], "to": [3, 1] }
}
```
- **Response（配置フェーズ：`phase == "place"`）**:
```json
{
  "ok": true,
  "move": { "type": "place", "to": [2, 2] },
  "thinkMs": 120,
  "comment": "中央を確保"
}
```
- **Response（移動フェーズ：`phase == "move"`）**:
```json
{
  "ok": true,
  "move": { "type": "move", "from": [0, 1], "to": [0, 2] },
  "thinkMs": 340,
  "comment": "斜め正方形を狙う"
}
```

### 4.3 Pull型（Android 対戦アプリ → アリーナ GAS Webアプリ URL）
アリーナ GAS の `doPost(e)` が以下 4 アクションを提供する：
1. **`client_register`**：Android アプリから `{ name, author, version, aiProfile, clientId }` を送信 → `参加者一覧` シートに `接続方式 = ANDROID_PULL`・`🟢 待機中` として登録・更新。
2. **`client_poll`**：Android アプリが 1〜1.5秒間隔で `{ clientId }` を送信 → 自分が参加中の対局状態（最新盤面・手番・結果）と、自分の手番なら `think` リクエスト JSON と同一の `pendingTask` を返す。
3. **`client_submit_move`**：Android アプリが `{ clientId, matchId, ply, move, thinkMs, comment }` を送信 → アリーナ審判エンジンが検証・盤面更新・棋譜追記を行う。
4. **`client_heartbeat` / `client_unregister`**：オンライン待機状態の維持／退出。

---

## 5. 対戦者 Android アプリ仕様（`android-ai-client/`）

スプレッドシート側の動作確認と、タブレット／スマホからの大会参戦を兼ねる専用 Android アプリを作成する。

### 5.1 アプリ基本仕様
- **パッケージ名（案）**：`com.kjsugi77.keishi.ai`（既存の `com.kjsugi77.keishi` と別アプリとして共存可能にする）
- **技術構成**：Kotlin ＋ Jetpack Compose（または既存の `ai_engine.js` を活かす WebView/JS エンジン内蔵構成も可。**既存 `app-game-keishi` の「超むずAI」アルゴリズムを移植**して内蔵し、強さプリセットも選択可能にする）
- **共通UIルール**：シンプル＆コンパクトな1画面収容、誤操作防止、`alert/confirm` 不使用（インライン表示／専用ダイアログ）

### 5.2 主な画面・機能
1. **接続・参戦設定エリア**
   - アリーナ GAS の Webアプリ URL 入力欄（前回URLを自動保存）
   - 自分の AI 名・作者名・搭載AIエンジン選択（例：`超むずAI` / `ふつうAI` / `ランダムAI` / `人間操作モード（デバッグ用）`）
   - **[アリーナに参加登録（接続）]** ボタン → 押すと即座にスプレッドシートの `参加者一覧` に表示され、待機ステータス（`🟢 待機中`）になる
2. **ライブ対局ビュー（観戦＆動作確認）**
   - スプレッドシート側で対局が開始されると、Android 画面にも **5×5 盤面・現在の手数・先攻/後攻・直前の手矢印** がリアルタイム同期される
   - 自分の手番になると、端末内 AI が自動で思考 → 着手計算時間（ms）と選んだ手を画面に表示してアリーナへ送信
   - **ローカル単体テスト機能**：アリーナに接続しなくても、Android アプリ内で AI の応答 JSON と合法性を事前チェックできるテストボタンを備える
3. **通信・審判ログ表示**
   - 送受信した JSON の要約・応答時間・エラー内容をコンパクトなログ枠に表示し、スプレッドシート連携のデバッグが即座にできる

---

## 6. 審判ルール ＆ KJF v1.0 棋譜仕様

### 6.1 ルール判定（`JudgeEngine`）
- **配置フェーズ（`standard` の 1〜8手目）**：空マスのみ配置可能。自分のコマ4つが置かれた時点で正方形が完成していれば即勝利。
- **移動フェーズ（`standard` の 9手目以降／`initial_position` の 1手目以降）**：自分のコマ1つを周囲8方向1マス（チェビシェフ距離 1）の空マスへ移動。**直前の自分のターンで動かしたコマをすぐ元のマスへ戻す手は禁じ手（反則負け）**。
- **正方形判定**：4頂点の全6ペアの距離2乗を昇順ソートし、`d0 > 0 && d0 === d1 && d1 === d2 && d2 === d3 && d4 === d5 && d4 === 2 * d0` で軸並行・斜め正方形を漏れなく判定。
- **決着理由コード**：
  - `square`：正方形完成による勝利
  - `foul`：禁じ手・不正座標による反則負け
  - `timeout`：制限時間（10秒）超過による時間切れ負け
  - `error`：HTTPエラー・不正JSONによる通信失格
  - `maxPly`：最大手数（200手）超過による引き分け
  - `repetition`：同一局面（盤面・手番・戻し禁止条件）3回反復による引き分け（任意設定）

### 6.2 KJF v1.0（`yasushi00/keishi-kjf`）完全準拠の検証ルール
- **Phase 1 で最優先実施**：公式リポジトリ `https://github.com/yasushi00/keishi-kjf` の最新 JSON Schema（Draft 2020-12）および `tools/kjf_validate.py` を確認し、座標形式・必須プロパティ・`reason` 値・初期配置表記を完全一致させる。
- 出力した KJF JSON が **`kjf_validate.py` をエラー0件で通過すること**、および **[Keishi Replay](https://yasushi00.github.io/keishi-replay/)** へ貼り付け／読み込みして全手再生できることを自動テストで保証する。

---

## 7. リポジトリ構成 ＆ Public 公開時のセキュリティ方針

### 7.1 フォルダ構成（`C:\projects\app-game-keishi-ai`）
```text
app-game-keishi-ai/
├── .gitignore                     # 秘密情報・鍵・環境依存ファイルを除外
├── README.md                      # プロジェクト概要・大会参加手順
├── docs/
│   ├── keishi_ai_arena_spec.md    # 本仕様書
│   ├── PROTOCOL.md                # 参加者AI開発者向け API 接続仕様書
│   └── SETUP_GUIDE.md             # スプレッドシート＆GAS 構築手順書
├── gas-arena/                     # 大会アリーナ本体（Google Sheets + GAS）
│   ├── appsscript.json
│   ├── Code.gs                    # メニュー・シート自動生成・参加者登録・WebAPI(doPost)
│   ├── JudgeEngine.gs             # 形四ルール審判・正方形判定・反則判定
│   ├── MatchRunner.gs             # 1手ステップ進行・Push/Pull 制御
│   ├── KjfExporter.gs             # KJF v1.0 JSON 出力
│   └── ViewerDialog.html          # ビジュアル観戦・操作ボード（5×5アニメ＋棋譜再生）
├── ai-templates/                  # 参加者へ配布するサンプルAI（Push型 GAS Webアプリ）
│   ├── gas-random-ai/             # コピペ5分で参戦できる最小ランダムAI
│   └── gas-strong-ai/             # 既存 app-game-keishi の超むずAI移植版
├── android-ai-client/             # 対戦者 Android アプリ（Pull型クライアント兼 動作確認アプリ）
│   └── ...                        # Android Studio プロジェクト（Kotlin）
└── tests/                         # ローカル自動検証（審判ルール＆KJFスキーマ検証）
    └── verify_rules_and_kjf.py
```

### 7.2 GitHub Public リポジトリ運用ルール（重要）
`.gitignore` に必ず以下を含め、機密情報を一切コミットしないこと：
- `local.properties` / `*.jks` / `*.keystore` / `key.properties`
- `.clasp.json`（GAS スクリプトID記載ファイル）
- `secrets.*` / `.env` / 実際の参加者URLやスプレッドシートURLを含むローカル設定ファイル

---

## 8. 開発ロードマップ（Phase 1 → Phase 4）

| Phase | 内容 | 完了条件（受け入れ基準） |
| :--- | :--- | :--- |
| **Phase 1** | **仕様確定・審判エンジン＆KJF検証基盤** | `yasushi00/keishi-kjf` の最新スキーマを確認し、`JudgeEngine.gs` と `KjfExporter.gs` を実装。通常形四・準形四・反則・引き分けの全ケースが `kjf_validate.py` と `keishi-replay` で 100% 検証PASS。 |
| **Phase 2** | **GAS 大会アリーナ本体 ＋ 配布用サンプルAI** | スプレッドシート4シート自動生成、URL登録＆疎通確認、`gas-random-ai` / `gas-strong-ai` 同士の対局実行、5×5セル盤面＋HTML観戦ダイアログのビジュアル表示、KJF棋譜保存まで完了。 |
| **Phase 3** | **対戦者 Android アプリ（`android-ai-client`）** | アリーナ GAS URL への参加登録（スプレッドシートの参加者一覧に自動表示）→ シートから対戦開始 → Android 端末内AIが自動思考・応答し、タブレット画面とシート両方で盤面・棋譜がリアルタイム進行することを確認。 |
| **Phase 4** | **大会運営の拡張機能（任意）** | 先後入替 2 番勝負（ホーム＆アウェイ）、総当たりリーグ戦自動進行、Elo レーティング計算、Android アプリからの人間参戦モード。 |
