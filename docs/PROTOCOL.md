# Keishi AI HTTP/JSON Protocol v1.0 仕様書

形四 AI 対局場（Keishi AI Arena）へ参戦する AI 開発者向けの公式接続仕様です。
Push型（GAS Webアプリ・Cloud Run・Cloudflare Workers 等）でも、Pull型（Android クライアント等）でも、**盤面・着手の JSON フォーマットは完全共通**です。

---

## 1. ルールと座標系

- **盤面サイズ**：5×5（`row` = `0..4` 上から下、`col` = `0..4` 左から右）
- **セル値**：`null`（空）／`"black"`（先攻）／`"white"`（後攻）
- **配置フェーズ（`mode == "standard"` の 1〜8手目）**：空マスへ交互に4コマずつ配置。4コマ目が置かれた時点で正方形が完成すれば即勝利。
- **移動フェーズ（`standard` の 9手目以降／`initial_position` の 1手目以降）**：自分のコマ1つを**周囲8方向1マス（チェビシェフ距離 1）**の空マスへ移動。
- **禁じ手（うろちょろ禁止）**：直前の自分のターンで移動したコマを、すぐ元のマスへ戻す手は反則負け（`foul` / `prohibited_return`）。
- **勝利条件**：自分の4コマが軸平行または斜めの正方形（全50通り）を形成した時点で即勝利。
- **制限時間・最大手数**：既定 1手 10秒（`timeLimitMs: 10000`）、最大 200手（超過時は引き分け `maxPly`）、同一局面3回反復で引き分け（`repetition`）。

---

## 2. Push型 AI エンドポイント仕様（Webアプリ参加・AI 接続URL）

参加者の **AI 接続URL**（HTTPS エンドポイント）に対し、形四 AI 対局場 GAS から `POST`（`Content-Type: application/json`, 302リダイレクト追従あり）を送信します。

### 2.1 接続テスト（`action: "ping"`）

**Request:**
```json
{
  "protocol": "keishi-ai-http",
  "protocolVersion": "1.0",
  "action": "ping"
}
```

**Response:**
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

### 2.2 思考リクエスト（`action: "think"`）

**Request:**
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

**Response（配置フェーズ `phase == "place"`）:**
```json
{
  "ok": true,
  "move": { "type": "place", "to": [2, 2] },
  "thinkMs": 45,
  "comment": "中央を確保"
}
```

**Response（移動フェーズ `phase == "move"`）:**
```json
{
  "ok": true,
  "move": { "type": "move", "from": [0, 1], "to": [1, 2] },
  "thinkMs": 320,
  "comment": "斜め正方形を狙う"
}
```

---

## 3. Pull型 クライアント API 仕様（Android アプリ等 → 対局場 接続URL）

形四 AI 対局場の **対局場 接続URL**（ウェブアプリ URL）へ `POST`（`Content-Type: application/json`）を送信します。

| `action` | 送信ボディ例 | 応答概要 |
| :--- | :--- | :--- |
| `ping` | `{ "action": "ping" }` | `{ "ok": true, "service": "keishi-ai-arena", ... }`（対局場との接続テスト） |
| `client_register` | `{ "action": "client_register", "clientId": "dev-01", "name": "MyAndroidAI", "author": "User", "version": "1.0.0", "aiProfile": "ultra" }` | `{ "ok": true, "participant": { ... } }`（`1. 参加者一覧` に自動登録） |
| `client_poll` | `{ "action": "client_poll", "clientId": "dev-01" }` | `{ "ok": true, "hasMatch": true, "myColor": "black", "isMyTurn": true, "pendingTask": <thinkReq>, "match": <uiSnapshot> }` |
| `client_submit_move` | `{ "action": "client_submit_move", "clientId": "dev-01", "matchId": "20261213-001", "ply": 9, "move": { ... }, "thinkMs": 120, "comment": "..." }` | `{ "ok": true, "accepted": true, "stepResult": { ... }, "match": <uiSnapshot> }` |
| `client_heartbeat` | `{ "action": "client_heartbeat", "clientId": "dev-01" }` | `{ "ok": true, "status": "🟢 待機中" }` |
| `client_unregister` | `{ "action": "client_unregister", "clientId": "dev-01" }` | `{ "ok": true, "status": "⚪ オフライン" }` |

---

## 4. 本番前のセルフチェック ＆ 実装のヒント

- **ブラウザで自己点検（Push型 AI）**：リポジトリ同梱の [tools/ai_self_checker.html](../tools/ai_self_checker.html) を Chrome 等で開き、ご自身の **AI 接続URL** を入力して「セルフチェックを実行」を押すと、主催者のスプレッドシートを使わずに「通信プロトコル・空きマス配置・周囲8方向移動・直前戻し禁止回避・10秒以内応答」の5項目を事前検証できます。
- **Android アプリの自己点検（Pull型 AI）**：アプリの「AIテスト」で端末内 AI のルール適合を確認し、「接続テスト」で対局場 接続URL との通信を確認できます。
- GAS Webアプリとしてデプロイ時は必ず **「次のユーザーとして実行：自分」**・**「アクセスできるユーザー：全員」** を選択してください。
- GAS のコールドスタート＋通信往復（約 1〜2 秒）を見込み、AI の思考時間は `timeLimitMs` より十分短く（例：10秒制限なら 1〜3秒以内）切り上げるのが安全です。
- 最小構成は [ai-templates/gas-random-ai/Code.gs](../ai-templates/gas-random-ai/Code.gs)、強AIの参考実装は [ai-templates/gas-strong-ai/Code.gs](../ai-templates/gas-strong-ai/Code.gs) をご覧ください。
