# 形四 AI 対局場（Keishi AI Arena）(`app-game-keishi-ai`)

複数の AI（GAS Webアプリ／外部 HTTPS サーバー／Android アプリ）同士を 5×5 盤面のボードゲーム「形四（Keishi）」で自動対局させ、Google スプレッドシート＋専用対局ボードでリアルタイム観戦・棋譜（**KJF v1.0**）保存・過去対局リプレイ・成績集計まで行える AI 対局システムです。

## まずはこちら（目的別ドキュメント）

- **AI を作って大会に参加したい方**：[参加者ガイド（docs/PARTICIPANT_GUIDE.md）](docs/PARTICIPANT_GUIDE.md) ／ [API 仕様書（docs/PROTOCOL.md）](docs/PROTOCOL.md) ／ [本番前セルフチェッカー（tools/ai_self_checker.html）](tools/ai_self_checker.html)
- **主催者としてスプレッドシート対局場を構築したい方**：[構築手順書（docs/SETUP_GUIDE.md）](docs/SETUP_GUIDE.md)

## 主な特徴

- **Google スプレッドシート ＋ GAS で完結**：専用サーバー不要で4シート（`1. 参加者一覧`・`2. AI 対局場`・`3. 棋譜ログ (KJF)`・`4. 成績・順位表`）を自動生成。
- **Push型（WebアプリAI）＋ Pull型（AndroidアプリAI）両対応**：共通 JSON プロトコル（Keishi AI HTTP/JSON Protocol v1.0）で透過的に対局。
- **形四 AI 対局場（専用モーダル UI）**：`ViewerDialog.html` から1手ずつ進行するため GAS の 6 分制限を回避し、配置・周囲8方向スライド移動・矢印・勝利正方形ラインをアニメ表示。**スプレッドシート上でそのまま過去対局（対局履歴）をクリック再生**でき、`参加者一覧・登録` タブから AI の接続テスト・追加も完結。
- **KJF v1.0 完全準拠**：[yasushi00/keishi-kjf](https://github.com/yasushi00/keishi-kjf) の JSON Schema Draft 2020-12 ＆ `kjf_validate.py` 検証済み（単局 `single`・先後入替 2 局セット `two-game` 両対応）。棋譜ログは1行コンパクト保存で縦伸びしません。
- **公平な準形四 ＆ 大会運営機能**：
  - **通常形四**：自由な連続対局数（1・2・5・10・100局…先後自動入替）と、全AIによる **総当たりリーグ戦**（1開催ごとに `2026_1`, `2026_2`… の専用シートを `4. 成績・順位表` の右側へ自動作成して永久保存）に対応。`4. 成績・順位表` では **実力レート (Elo)**（初期1500・K=32）を自動計算。
  - **準形四（1811番手勝負）**：点対称・左右対称・対角対称の全公平配置から、16対称重複・初期正方形・1〜3手必勝を数学的に厳密除外した **全 1,811 種類**（番号指定または自動抽選）。必ず **同一配置・先後入替の2局セット** で対局し、公式順位・実力レートには混ぜず【参考記録】として別枠集計。
- **外部AIセルフチェッカー同梱**：`tools/ai_self_checker.html` をブラウザで開くだけで、本番登録前に「通信プロトコル・空きマス配置・8方向移動・直前戻し禁止回避・10秒以内応答」の5項目を自己点検可能。
- **配布用サンプル・移植AI同梱**：コピペ5分で参加できる最小ランダムAI（`ai-templates/gas-random-ai`）、ビットボード探索の **超むずAI**（`ai-templates/gas-strong-ai`）、さらに進化させた **超超むずAI**（`ai-templates/gas-super-ultra-ai`）に加え、外部強豪エンジン完全移植の **Quadivex (QDX3)**（`ai-templates/gas-quadivex-ai`）・**WebKC (Rust版 L7)**（`ai-templates/gas-webkc-rust-ai`）を収録。

## フォルダ構成

```text
app-game-keishi-ai/
├── docs/
│   ├── PARTICIPANT_GUIDE.md      # 外部参加者向けクイックスタート＆ルール早見表
│   ├── PROTOCOL.md               # 参加者AI開発者向け HTTP/JSON API 仕様書
│   ├── SETUP_GUIDE.md            # 主催者向け スプレッドシート＆GAS 構築手順書
│   └── keishi_ai_arena_spec.md   # 全体仕様書
├── tools/
│   └── ai_self_checker.html      # 外部Web AI 向けブラウザ単体セルフチェッカー
├── gas-arena/                    # 形四 AI 対局場 本体（Google Sheets + GAS）
│   ├── appsscript.json
│   ├── Code.gs                   # メニュー・4シート自動生成・Web API (doGet/doPost)
│   ├── JudgeEngine.gs            # 形四審判エンジン（通常形四・バランス準形四・正方形/反則判定）
│   ├── MatchRunner.gs            # 1手ステップ進行・連続対局・総当たりリーグ戦・Push/Pull制御
│   ├── KjfExporter.gs            # KJF v1.0 棋譜出力
│   └── ViewerDialog.html         # 「形四 AI 対局場」観戦・対局履歴リプレイ・参加者管理UI
├── ai-templates/                 # 配布用 Push型 GAS AI テンプレート
│   ├── gas-random-ai/            # 最小ランダムAI
│   ├── gas-strong-ai/            # 超むずAI（ビットボード探索 強AI）
│   ├── gas-super-ultra-ai/       # 超超むずAI（次世代ゼロアロケーション探索・脅威延長・禁手読み強化）
│   ├── gas-quadivex-ai/          # Quadivex (QDX3) 完全移植版（準形四専用・MIT）
│   └── gas-webkc-rust-ai/        # WebKC (Rust版 レベル7) 完全移植版（準形四専用・MIT）
├── webkc-super-ultra/            # ブラウザ対戦用 WebKC + 超超むず 統合版（1811番手勝負・96番勝負対応・Rust不要・MIT）
├── android-ai-client/            # 対戦者 Android アプリ（Pull型クライアント兼 動作確認アプリ）
│   └── app/src/main/java/com/kjsugi77/keishi/ai/
│       ├── engine/               # Kotlin 移植版 超超むず / 超むず / ふつう / ランダムAI
│       ├── network/              # GAS 302リダイレクト対応 Pull API クライアント
│       └── ui/                   # Jetpack Compose ライブ盤面・接続テスト・設定UI
└── tests/                        # ローカル自動検証スイート（V8 + 公式KJFバリデータ）
    ├── verify_rules_and_kjf.py   # Phase 1: 審判ルール＆KJF v1.0 検証
    ├── verify_arena_e2e.py       # Phase 2: 対局場全体＆サンプルAI・履歴リプレイ E2E検証
    ├── verify_phase4_tournament.py # Phase 4: 連続対局・バランス準形四・総当たり・実力レート検証
    └── verify_ported_ais.py      # 移植AI（Quadivex / WebKC）＆超超むずAI 検証
```

## クイックスタート

1. **対局場の構築**：[docs/SETUP_GUIDE.md](docs/SETUP_GUIDE.md) に従い、スプレッドシートへ `gas-arena/` の 5 ファイルを貼り付けて「形四 > シート初期作成・更新」を実行します。
2. **サンプルAIの公開とセルフチェック**：`ai-templates/gas-random-ai/Code.gs` や `ai-templates/gas-strong-ai/Code.gs` を別 GAS プロジェクトでウェブアプリ公開し、必要に応じて `tools/ai_self_checker.html` で本番前の接続・ルール確認を行います。
3. **参加登録＆対局開始**：メニュー **「形四 > 形四 AI 対局場を開く」** を開き、`参加者一覧・登録` タブから **AI 接続URL** を登録 → `対局・着手ログ` タブで先攻・後攻・対局数を選んで対局開始します。
4. **オリジナルAIの開発**：[docs/PROTOCOL.md](docs/PROTOCOL.md) を参照してください。

## Android 対戦者クライアント（`android-ai-client/`）

スマホ／タブレットから形四 AI 対局場へ参戦できる専用 Android アプリです（パッケージ名：`com.kjsugi77.keishi.ai`、既存 `com.kjsugi77.keishi` と共存可能）。

- **ビルド＆単体テスト**：
  ```powershell
  cd android-ai-client
  .\gradlew.bat testDebugUnitTest assembleDebug
  ```
- **主な機能**：**対局場 接続URL** 入力（自動保存）→ **接続テスト** → ワンタップ参加（`1. 参加者一覧` に自動表示）→ 端末内 AI（**超超むず** / 超むず / ふつう / ランダム / 人間操作）による自動思考＆ライブ 5×5 盤面同期、画面回転耐性＆画面スリープ防止、通信・審判ログ表示。

## ローカル自動検証の実行

```powershell
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r tests\requirements.txt
.venv\Scripts\python.exe tests\verify_rules_and_kjf.py
.venv\Scripts\python.exe tests\verify_arena_e2e.py
.venv\Scripts\python.exe tests\verify_phase4_tournament.py
.venv\Scripts\python.exe tests\verify_ported_ais.py
```

## ライセンス・謝辞

- KJF v1.0 スキーマおよび検証ツール（`tests/vendor/keishi-kjf/`, `tests/vendor/keishi-replay/`）は MIT License のもとで [yasushi00/keishi-kjf](https://github.com/yasushi00/keishi-kjf) および [yasushi00/keishi-replay](https://github.com/yasushi00/keishi-replay) を参照・利用しています。
- `ai-templates/gas-quadivex-ai/Code.gs` は MIT License（Copyright (c) 2026 Yasushi Ishizuka）のもとで [yasushi00/Quadivex](https://github.com/yasushi00/Quadivex)（`enhanced_engine.c`, QDX3 / level 10）を純 JavaScript（GAS）へ完全移植したものです。
- `ai-templates/gas-webkc-rust-ai/Code.gs` は MIT License（Copyright (c) 2026 Bizan Nishimura）のもとで [lipoyang/WebKC](https://github.com/lipoyang/WebKC)（`src/board.rs`, `src/engine.rs`, Level 7）を純 JavaScript（GAS）へ完全移植したものです。
- `webkc-super-ultra/` は MIT License（Copyright (c) 2026 Bizan Nishimura）のもとで [lipoyang/WebKC](https://github.com/lipoyang/WebKC) をベースに「超超むず（`SuperUltraKeishiEngine`）」を組み込んだブラウザ対戦用一式です。
