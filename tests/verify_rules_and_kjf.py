#!/usr/bin/env python3
"""
形四（Keishi）AI対戦アリーナ - Phase 1 審判エンジン & KJF v1.0 自動検証スイート

gas-arena/JudgeEngine.gs と gas-arena/KjfExporter.gs の本番コードを
V8 エンジン (mini-racer) 上で直接実行し、以下を網羅的に検証します：
  1. 正方形判定の全通り検証（5x5盤面の全 12,650 通り -> 50正方形: 軸平行30 + 斜め20）
  2. 通常形四（配置フェーズ -> 移動フェーズ移行、早期配置勝利、軸平行・斜め勝利）
  3. 準形四（初期配置単局、2局セット: two_wins / split / drawn_game / playing）
  4. 全反則ケース（うろちょろ禁手、範囲外、占有マス、相手駒、非隣接、フェーズ不一致、不正形式）
  5. 時間切れ・通信エラー・投了・中断・最大手数引分・千日手3回反復引分
  6. ランダム対戦40局（通常形四20局＋準形四20局）の自動シミュレーション
  7. 生成した全 KJF v1.0 JSON を公式バリデータ両方で検証：
     - yasushi00/keishi-kjf (tools/kjf_validate.py: JSON Schema Draft 2020-12 + 意味検証 + CLI実行)
     - yasushi00/keishi-replay (lib/kjf/kjf-import.js: parseKjf)

実行方法:
    .venv\\Scripts\\python.exe tests\\verify_rules_and_kjf.py
"""

from __future__ import annotations

import json
import re
import subprocess
import sys
import tempfile
from itertools import combinations
from pathlib import Path

from jsonschema import Draft202012Validator, FormatChecker
from py_mini_racer import MiniRacer

ROOT = Path(__file__).resolve().parent.parent
GAS_DIR = ROOT / "gas-arena"
VENDOR_KJF_DIR = ROOT / "tests" / "vendor" / "keishi-kjf"
VENDOR_REPLAY_DIR = ROOT / "tests" / "vendor" / "keishi-replay"

# 公式 kjf_validate.py をインポート可能にする
sys.path.insert(0, str(VENDOR_KJF_DIR / "tools"))
import kjf_validate  # type: ignore  # noqa: E402


def eval_json(v8: MiniRacer, expr: str):
    """V8 式を評価して純粋な Python JSON オブジェクト（dict/list/プリミティブ）として返す。"""
    raw = v8.eval(f"JSON.stringify({expr})")
    return json.loads(raw)


def build_v8_context() -> MiniRacer:
    """本番 GAS コード (JudgeEngine.gs / KjfExporter.gs) と公式 keishi-replay parseKjf を V8 へロードする。"""
    ctx = MiniRacer()

    # 1. 本番 GAS ファイルそのままを読み込み
    judge_src = (GAS_DIR / "JudgeEngine.gs").read_text(encoding="utf-8")
    kjf_src = (GAS_DIR / "KjfExporter.gs").read_text(encoding="utf-8")
    ctx.eval(judge_src)
    ctx.eval(kjf_src)

    # 2. 公式 yasushi00/keishi-replay の ESM 3ファイルをバンドルして globalThis.keishiReplayParseKjf として登録
    rules_src = (VENDOR_REPLAY_DIR / "lib" / "internal" / "keishi_rules.js").read_text(encoding="utf-8")
    snap_src = (VENDOR_REPLAY_DIR / "lib" / "replay" / "snapshot.js").read_text(encoding="utf-8")
    import_src = (VENDOR_REPLAY_DIR / "lib" / "kjf" / "kjf-import.js").read_text(encoding="utf-8")

    def strip_esm(code: str) -> str:
        code = re.sub(r"^\s*import\s+.*?;\s*$", "", code, flags=re.MULTILINE)
        code = re.sub(r"\bexport\s+(?=(class|function|const|let|var)\b)", "", code)
        return code

    replay_bundle = (
        "var keishiReplayParseKjf = (function() {\n"
        + strip_esm(rules_src)
        + "\n"
        + strip_esm(snap_src)
        + "\n"
        + strip_esm(import_src)
        + "\nreturn parseKjf;\n})();"
    )
    ctx.eval(replay_bundle)
    return ctx


class KjfOfficialVerifier:
    """yasushi00/keishi-kjf + yasushi00/keishi-replay の二重公式検証器。"""

    def __init__(self, v8: MiniRacer) -> None:
        self.v8 = v8
        schema_path = VENDOR_KJF_DIR / "schema" / "kjf-v1.0.schema.json"
        self.schema = json.loads(schema_path.read_text(encoding="utf-8"))
        Draft202012Validator.check_schema(self.schema)
        self.validator = Draft202012Validator(self.schema, format_checker=FormatChecker())
        self.cli_samples: list[tuple[str, str]] = []

    def assert_valid(self, label: str, kjf_obj: dict) -> None:
        # 1. JSON Schema (Draft 2020-12 + FormatChecker)
        schema_errors = [f"{e.json_path}: {e.message}" for e in self.validator.iter_errors(kjf_obj)]
        assert not schema_errors, f"[{label}] JSON Schema errors:\n  " + "\n  ".join(schema_errors)

        # 2. keishi-kjf 公式意味検証 (validate_semantics)
        sem_errors = kjf_validate.validate_semantics(kjf_obj)
        assert not sem_errors, f"[{label}] kjf_validate semantic errors:\n  " + "\n  ".join(sem_errors)

        # 3. keishi-replay 公式 parseKjf() 検証
        kjf_json = json.dumps(kjf_obj, ensure_ascii=False)
        parsed_summary = eval_json(
            self.v8,
            f"""
            (function() {{
              var res = keishiReplayParseKjf({json.dumps(kjf_json)});
              return {{
                format: res.format,
                version: res.version,
                gameCount: res.games.length,
                moveCounts: res.games.map(function(g) {{ return g.moves.length; }}),
                result: res.result
              }};
            }})()
            """,
        )
        assert parsed_summary["format"] == "KJF", f"[{label}] keishi-replay parse failed"
        assert parsed_summary["version"] == "1.0", f"[{label}] keishi-replay version mismatch"
        assert parsed_summary["gameCount"] == len(kjf_obj["games"])

        self.cli_samples.append((label, kjf_json))

    def run_cli_batch(self) -> int:
        """公式 tools/kjf_validate.py をサブプロセス CLI として全サンプルに実行する。"""
        with tempfile.TemporaryDirectory(prefix="kjf_verify_") as tmp:
            paths = []
            for idx, (label, raw) in enumerate(self.cli_samples):
                safe = re.sub(r"[^a-zA-Z0-9_-]+", "_", label)[:48]
                p = Path(tmp) / f"{idx:03d}_{safe}.kjf.json"
                p.write_text(raw, encoding="utf-8")
                paths.append(str(p))

            proc = subprocess.run(
                [sys.executable, str(VENDOR_KJF_DIR / "tools" / "kjf_validate.py"), *paths],
                capture_output=True,
                text=True,
                check=False,
            )
            if proc.returncode != 0:
                raise AssertionError(
                    f"kjf_validate.py CLI failed (rc={proc.returncode}):\n{proc.stdout}\n{proc.stderr}"
                )
            return len(paths)


# =============================================================================
# 個別テストケース
# =============================================================================


def test_exhaustive_squares(v8: MiniRacer) -> None:
    """5x5盤面の全 12,650 通りで正方形判定を全数検査し、keishi-kjf とも照合する。"""
    res = eval_json(
        v8,
        """
        (function() {
          var cells = [];
          for (var r = 0; r < 5; r++) {
            for (var c = 0; c < 5; c++) cells.push([r, c]);
          }
          var total = 0, squares = 0, axis = 0, tilted = 0;
          var foundCoords = [];
          for (var a = 0; a < 25; a++) {
            for (var b = a + 1; b < 25; b++) {
              for (var c = b + 1; c < 25; c++) {
                for (var d = c + 1; d < 25; d++) {
                  total++;
                  var pts = [cells[a], cells[b], cells[c], cells[d]];
                  var r = JudgeEngine.checkSquare(pts);
                  if (r.isSquare) {
                    squares++;
                    if (r.isTilted) tilted++; else axis++;
                    foundCoords.push(pts.map(JudgeEngine.toKjfCoord));
                  }
                }
              }
            }
          }
          return { total: total, squares: squares, axis: axis, tilted: tilted, foundCoords: foundCoords };
        })()
        """
    )
    assert res["total"] == 12650
    assert res["squares"] == 50, f"Expected 50 squares, got {res['squares']}"
    assert res["axis"] == 30, f"Expected 30 axis-aligned squares, got {res['axis']}"
    assert res["tilted"] == 20, f"Expected 20 tilted squares, got {res['tilted']}"

    # 公式 kjf_validate.square() と全50個＋非正方形を照合
    official_squares = {
        tuple(sorted(combo))
        for combo in combinations([f"{x}{y}" for y in range(1, 6) for x in range(1, 6)], 4)
        if kjf_validate.square(combo)
    }
    judge_squares = {tuple(sorted(c)) for c in res["foundCoords"]}
    assert judge_squares == official_squares, "Mismatch between JudgeEngine.checkSquare and official kjf_validate.square"
    print("[PASS] Exhaustive 5x5 square detection: 12,650 combos -> 50 squares (30 axis + 20 tilted)")


def test_coordinate_roundtrip(v8: MiniRacer) -> None:
    res = eval_json(
        v8,
        """
        (function() {
          var failures = [];
          for (var r = 0; r < 5; r++) {
            for (var c = 0; c < 5; c++) {
              var k = JudgeEngine.toKjfCoord([r, c]);
              var back = JudgeEngine.fromKjfCoord(k);
              if (back[0] !== r || back[1] !== c) failures.push([r, c, k, back]);
            }
          }
          return {
            failures: failures,
            topLeft: JudgeEngine.toKjfCoord([0, 0]),
            topRight: JudgeEngine.toKjfCoord([0, 4]),
            bottomLeft: JudgeEngine.toKjfCoord([4, 0]),
            bottomRight: JudgeEngine.toKjfCoord([4, 4]),
            center: JudgeEngine.toKjfCoord([2, 2])
          };
        })()
        """
    )
    assert res["failures"] == []
    assert res["topLeft"] == "11"
    assert res["topRight"] == "51"
    assert res["bottomLeft"] == "15"
    assert res["bottomRight"] == "55"
    assert res["center"] == "33"
    print("[PASS] Coordinate conversion roundtrip ([row,col] <-> KJF xy)")


def test_standard_mode_axis_and_tilted_wins(v8: MiniRacer, verifier: KjfOfficialVerifier) -> None:
    """通常形四: 8手配置 -> 移動フェーズ -> 軸平行勝利 & 斜め勝利 & プロトコルJSON検証。"""
    out = eval_json(
        v8,
        """
        (function() {
          // Case A: 通常形四 -> 黒が移動フェーズで軸平行正方形を完成
          var s1 = JudgeEngine.createGameState({
            matchId: 'std-axis-001',
            mode: 'standard',
            startedAt: '2026-12-13T09:00:00+09:00',
            blackPlayer: { id: 'p1', name: 'StrongAI', type: 'engine', version: '1.0.0', author: 'Alice', engine: { level: 8, budget: 500 } },
            whitePlayer: { id: 'p2', name: 'RandomAI', type: 'engine', version: '0.1.0', author: 'Bob' }
          });

          var req1 = JudgeEngine.buildThinkRequest(s1);
          // 8手配置（両者正方形を作らない）
          // B: [0,0], [0,1], [1,0], [1,2] -> 9手目で [1,2]->[1,1] で 2x2 正方形完成
          // W: [3,3], [3,4], [4,3], [2,4]
          var placements = [
            [0, 0], [3, 3],
            [0, 1], [3, 4],
            [1, 0], [4, 3],
            [1, 2], [2, 4]
          ];
          for (var i = 0; i < placements.length; i++) {
            var r = JudgeEngine.applyMove(s1, { type: 'place', to: placements[i] }, { thinkMs: 50 + i });
            if (!r.ok) throw new Error('Placement failed at ' + i + ': ' + r.detail);
          }
          var req9 = JudgeEngine.buildThinkRequest(s1);
          // 9手目: B [1,2] -> [1,1] で勝利
          var winRes1 = JudgeEngine.applyMove(
            s1,
            { type: 'move', from: [1, 2], to: [1, 1] },
            { thinkMs: 120, comment: '2x2軸平行正方形を完成', timestamp: '2026-12-13T09:01:30+09:00' }
          );
          var exp1 = KjfExporter.exportSingleGame(s1, { event: '形四AIテスト大会' });

          // Case B: 通常形四 -> 白が移動フェーズで斜め正方形（ひし形）を完成（斜め移動も使用）
          var s2 = JudgeEngine.createGameState({
            matchId: 'std-tilted-002',
            mode: 'standard',
            startedAt: '2026-12-13T09:10:00+09:00',
            blackPlayer: { id: 'p1', name: 'PlayerA', type: 'human' },
            whitePlayer: { id: 'p2', name: 'TiltedAI', type: 'engine', version: '2.0.0' }
          });
          // B: [0,0], [0,4], [4,0], [4,3]
          // W: [1,2], [2,1], [2,3], [4,1] -> Wが [4,1]->[3,2] (斜め1マス!) で {[1,2],[2,1],[2,3],[3,2]} の斜め正方形完成!
          var p2 = [
            [0, 0], [1, 2],
            [0, 4], [2, 1],
            [4, 0], [2, 3],
            [4, 3], [4, 1]
          ];
          for (var j = 0; j < p2.length; j++) {
            JudgeEngine.applyMove(s2, { type: 'place', to: p2[j] });
          }
          // 9手目: B [0,0] -> [1,1] (斜め1マス)
          JudgeEngine.applyMove(s2, { type: 'move', from: [0, 0], to: [1, 1] });
          // 10手目: W [4,1] -> [3,2] (斜め1マスで斜め正方形完成!)
          var winRes2 = JudgeEngine.applyMove(
            s2,
            { type: 'move', from: [4, 1], to: [3, 2] },
            { thinkMs: 210, comment: '斜め正方形で勝利', timestamp: '2026-12-13T09:11:00+09:00' }
          );
          var exp2 = KjfExporter.exportSingleGame(s2, { event: '斜め正方形テスト' });

          return {
            req1: req1,
            req9: req9,
            winRes1: winRes1,
            exp1: exp1,
            winRes2: winRes2,
            exp2: exp2
          };
        })()
        """
    )
    assert out["req1"]["ply"] == 1 and out["req1"]["phase"] == "place" and out["req1"]["turn"] == "black"
    assert out["req9"]["ply"] == 9 and out["req9"]["phase"] == "move" and out["req9"]["turn"] == "black"
    assert out["req9"]["forbiddenReturn"] is None
    assert out["winRes1"]["winner"] == "black" and out["winRes1"]["reason"] == "square"
    assert out["winRes1"]["winningSquare"]["isTilted"] is False
    assert out["exp1"]["compatible"] is True
    assert "[standard placement]" in out["exp1"]["kjf"]["header"]["comment"]
    verifier.assert_valid("standard_axis_win", out["exp1"]["kjf"])

    assert out["winRes2"]["winner"] == "white" and out["winRes2"]["reason"] == "square"
    assert out["winRes2"]["winningSquare"]["isTilted"] is True
    assert out["exp2"]["compatible"] is True
    assert "engine" not in out["exp2"]["kjf"]["players"]["p1"]  # human には engine を出力しない
    verifier.assert_valid("standard_tilted_win", out["exp2"]["kjf"])
    print("[PASS] Standard mode (axis & tilted wins, diagonal move, human/engine players, KJF v1.0)")


def test_standard_early_placement_win(v8: MiniRacer) -> None:
    """通常形四: 配置フェーズ7手目・8手目の即勝利と KJF v1.0 非互換ハンドリング。"""
    out = eval_json(
        v8,
        """
        (function() {
          // 7手目で黒が正方形完成
          var s7 = JudgeEngine.createGameState({ mode: 'standard' });
          var seq7 = [[0,0],[4,4], [0,1],[4,3], [1,0],[3,4], [1,1]];
          var last7 = null;
          for (var i = 0; i < seq7.length; i++) {
            last7 = JudgeEngine.applyMove(s7, { type: 'place', to: seq7[i] });
          }
          var exp7 = KjfExporter.exportSingleGame(s7);

          // 8手目で白が正方形完成
          var s8 = JudgeEngine.createGameState({ mode: 'standard' });
          var seq8 = [[0,0],[3,3], [0,1],[3,4], [1,0],[4,3], [2,2],[4,4]];
          var last8 = null;
          for (var j = 0; j < seq8.length; j++) {
            last8 = JudgeEngine.applyMove(s8, { type: 'place', to: seq8[j] });
          }
          var exp8 = KjfExporter.exportSingleGame(s8);

          return { last7: last7, exp7: exp7, last8: last8, exp8: exp8 };
        })()
        """
    )
    assert out["last7"]["winner"] == "black" and out["last7"]["reason"] == "square" and out["last7"]["ply"] == 7
    assert out["exp7"]["compatible"] is False and out["exp7"]["kjf"] is None
    assert len(out["exp7"]["arenaRecord"]["games"][0]["placementHistory"]) == 7

    assert out["last8"]["winner"] == "white" and out["last8"]["reason"] == "square" and out["last8"]["ply"] == 8
    assert out["exp8"]["compatible"] is False and out["exp8"]["kjf"] is None
    print("[PASS] Standard mode early placement wins (ply 7 & ply 8) cleanly handled")


def test_initial_position_single_and_two_game(v8: MiniRacer, verifier: KjfOfficialVerifier) -> None:
    """準形四: 初期配置検証 + 単局 + 2局セット（two_wins / split / drawn_game / playing）。"""
    out = eval_json(
        v8,
        """
        (function() {
          // 初期配置バリデーション: 既に正方形を含む配置は拒否されること
          var badSq = JudgeEngine.validateInitialPieces({
            black: [[0,0],[0,1],[1,0],[1,1]],
            white: [[3,3],[3,4],[4,3],[4,1]]
          });
          var badDup = JudgeEngine.validateInitialPieces({
            black: [[0,0],[0,1],[1,0],[2,2]],
            white: [[2,2],[3,4],[4,3],[4,4]]
          });

          // 有効な初期配置（公式 example 準拠）
          // B: 11=[0,0], 12=[1,0], 21=[0,1], 32=[1,2] -> 32->22 ([1,2]->[1,1]) で即勝利可能
          // W: 33=[2,2], 34=[3,2], 43=[2,3], 55=[4,4]
          var init1 = {
            black: [[0,0], [1,0], [0,1], [1,2]],
            white: [[2,2], [3,2], [2,3], [4,4]]
          };
          var init2 = JudgeEngine.swapInitialPieces(init1);

          // 1) two-game: split (G1: p1 win, G2: p2 win)
          var g1 = JudgeEngine.createGameState({
            matchId: 'twogame-split',
            gameNo: 1,
            mode: 'initial_position',
            first: 'black',
            initialPieces: init1,
            startedAt: '2026-12-13T10:00:00+09:00',
            blackPlayer: { id: 'p1', name: 'Quadivex', type: 'engine', version: '1.5.2', engine: { level: 8, budget: 450 } },
            whitePlayer: { id: 'p2', name: 'ArenaBot', type: 'engine', version: '' } // 空文字versionは無視されること
          });
          JudgeEngine.applyMove(g1, { type: 'move', from: [1,2], to: [1,1] }, { timestamp: '2026-12-13T10:00:10+09:00' });

          // 途中保存（G1終了後、G2未開始）
          var expInProgress = KjfExporter.exportMatch([g1], { matchType: 'two-game', event: '2局セット途中保存' });

          var g2Split = JudgeEngine.createGameState({
            matchId: 'twogame-split',
            gameNo: 2,
            mode: 'initial_position',
            first: 'white',
            initialPieces: init2,
            blackPlayer: g1.players.black,
            whitePlayer: g1.players.white
          });
          // G2 は W 先手で W が [1,2]->[1,1] で勝利
          JudgeEngine.applyMove(g2Split, { type: 'move', from: [1,2], to: [1,1] }, { timestamp: '2026-12-13T10:01:00+09:00' });
          var expSplit = KjfExporter.exportMatch([g1, g2Split], { matchType: 'two-game', event: '2局セット引き分け(1勝1敗)' });

          // 2) two-game: two_wins (G1: p1 win, G2: Wが勝ちを逃してB(p1)が勝利)
          var g2TwoWins = JudgeEngine.createGameState({
            matchId: 'twogame-2wins',
            gameNo: 2,
            mode: 'initial_position',
            first: 'white',
            initialPieces: init2,
            blackPlayer: g1.players.black,
            whitePlayer: g1.players.white
          });
          // W moves [1,2]->[1,3], then B moves [4,4]->[3,3] -> B={[2,2],[3,2],[2,3],[3,3]} でB勝利!
          JudgeEngine.applyMove(g2TwoWins, { type: 'move', from: [1,2], to: [1,3] });
          JudgeEngine.applyMove(g2TwoWins, { type: 'move', from: [4,4], to: [3,3] }, { timestamp: '2026-12-13T10:02:00+09:00' });
          var expTwoWins = KjfExporter.exportMatch([g1, g2TwoWins], { matchType: 'two-game', event: '2局セット2連勝' });

          // 3) two-game: drawn_game (G1: p1 win, G2: maxPly draw)
          var g2Draw = JudgeEngine.createGameState({
            matchId: 'twogame-draw',
            gameNo: 2,
            mode: 'initial_position',
            first: 'white',
            initialPieces: init2,
            maxPly: 2,
            blackPlayer: g1.players.black,
            whitePlayer: g1.players.white
          });
          JudgeEngine.applyMove(g2Draw, { type: 'move', from: [1,2], to: [1,3] });
          JudgeEngine.applyMove(g2Draw, { type: 'move', from: [4,4], to: [4,3] }, { timestamp: '2026-12-13T10:03:00+09:00' });
          var expDrawnGame = KjfExporter.exportMatch([g1, g2Draw], { matchType: 'two-game', event: '2局セット引分含み' });

          return {
            badSq: badSq,
            badDup: badDup,
            expInProgress: expInProgress,
            expSplit: expSplit,
            expTwoWins: expTwoWins,
            expDrawnGame: expDrawnGame
          };
        })()
        """
    )
    assert out["badSq"]["valid"] is False
    assert out["badDup"]["valid"] is False

    assert out["expInProgress"]["kjf"]["result"] == {"status": "playing", "winner": None, "reason": None}
    verifier.assert_valid("two_game_in_progress", out["expInProgress"]["kjf"])

    assert out["expSplit"]["kjf"]["result"] == {"status": "finished", "winner": None, "reason": "split"}
    verifier.assert_valid("two_game_split", out["expSplit"]["kjf"])

    assert out["expTwoWins"]["kjf"]["result"] == {"status": "finished", "winner": "p1", "reason": "two_wins"}
    verifier.assert_valid("two_game_two_wins", out["expTwoWins"]["kjf"])

    assert out["expDrawnGame"]["kjf"]["result"] == {"status": "finished", "winner": None, "reason": "drawn_game"}
    verifier.assert_valid("two_game_drawn_game", out["expDrawnGame"]["kjf"])
    print("[PASS] Initial-position mode & two-game matches (in-progress / split / two_wins / drawn_game)")


def test_fouls_timeouts_errors_draws(v8: MiniRacer, verifier: KjfOfficialVerifier) -> None:
    """全反則（うろちょろ禁手・範囲外・占有・相手駒・非隣接・フェーズ違）・時間切れ・エラー・投了・中断・最大手数・千日手。"""
    out = eval_json(
        v8,
        """
        (function() {
          var init = {
            black: [[0,0], [0,2], [2,0], [4,4]],
            white: [[0,4], [2,4], [4,0], [4,2]]
          };
          function makeGame(opts) {
            var base = {
              mode: 'initial_position',
              initialPieces: init,
              startedAt: '2026-12-13T11:00:00+09:00'
            };
            for (var k in opts) base[k] = opts[k];
            return JudgeEngine.createGameState(base);
          }

          // 1. うろちょろ禁手 (prohibited_return)
          var gRet = makeGame({ matchId: 'foul-return' });
          JudgeEngine.applyMove(gRet, { type: 'move', from: [0,0], to: [0,1] });
          JudgeEngine.applyMove(gRet, { type: 'move', from: [0,4], to: [0,3] });
          var reqBeforeFoul = JudgeEngine.buildThinkRequest(gRet);
          var retFoul = JudgeEngine.applyMove(gRet, { type: 'move', from: [0,1], to: [0,0] }, { timestamp: '2026-12-13T11:00:20+09:00' });
          var expRet = KjfExporter.exportSingleGame(gRet);

          // 1b. 別の駒を動かした後なら元の位置に戻せること（合法）
          var gRetOk = makeGame({ matchId: 'return-allowed-later' });
          JudgeEngine.applyMove(gRetOk, { type: 'move', from: [0,0], to: [0,1] });
          JudgeEngine.applyMove(gRetOk, { type: 'move', from: [0,4], to: [0,3] });
          JudgeEngine.applyMove(gRetOk, { type: 'move', from: [4,4], to: [3,4] }); // 別の黒駒を移動
          JudgeEngine.applyMove(gRetOk, { type: 'move', from: [4,0], to: [3,0] });
          var okReturn = JudgeEngine.applyMove(gRetOk, { type: 'move', from: [0,1], to: [0,0] });

          // 2. 不正座標 (out_of_bounds)
          var gOob = makeGame({ matchId: 'foul-oob' });
          var oobFoul = JudgeEngine.applyMove(gOob, { type: 'move', from: [0,0], to: [-1,0] });
          var expOob = KjfExporter.exportSingleGame(gOob);

          // 3. 占有マスへの移動 (occupied_cell)
          var gOcc = makeGame({ matchId: 'foul-occ' });
          JudgeEngine.applyMove(gOcc, { type: 'move', from: [0,0], to: [0,1] });
          JudgeEngine.applyMove(gOcc, { type: 'move', from: [0,4], to: [0,3] });
          var occFoul = JudgeEngine.applyMove(gOcc, { type: 'move', from: [0,1], to: [0,2] });
          var expOcc = KjfExporter.exportSingleGame(gOcc);

          // 4. 相手駒の移動 (not_own_piece)
          var gOpp = makeGame({ matchId: 'foul-opp' });
          var oppFoul = JudgeEngine.applyMove(gOpp, { type: 'move', from: [0,4], to: [0,3] });

          // 5. 非隣接移動 (not_adjacent: 2マスジャンプ)
          var gJump = makeGame({ matchId: 'foul-jump' });
          var jumpFoul = JudgeEngine.applyMove(gJump, { type: 'move', from: [0,0], to: [2,2] });

          // 6. フェーズ不一致 (wrong_phase)
          var gPhase = makeGame({ matchId: 'foul-phase' });
          var phaseFoul = JudgeEngine.applyMove(gPhase, { type: 'place', to: [1,1] });

          // 7. 不正形式 (invalid_format)
          var gFmt = makeGame({ matchId: 'foul-fmt' });
          var fmtFoul = JudgeEngine.applyMove(gFmt, null);

          // 8. タイムアウト (timeout)
          var gTo = makeGame({ matchId: 'timeout-case' });
          JudgeEngine.applyMove(gTo, { type: 'move', from: [0,0], to: [0,1] });
          JudgeEngine.applyTimeout(gTo, 'white', 'Timed out at 10050ms', '2026-12-13T11:01:00+09:00');
          var expTo = KjfExporter.exportSingleGame(gTo);

          // 9. 通信エラー (error)
          var gErr = makeGame({ matchId: 'error-case' });
          JudgeEngine.applyMove(gErr, { type: 'move', from: [0,0], to: [0,1] });
          JudgeEngine.applyError(gErr, 'white', 'HTTP 500 Internal Server Error', '2026-12-13T11:01:05+09:00');
          var expErr = KjfExporter.exportSingleGame(gErr);

          // 10. 投了 (resignation)
          var gRes = makeGame({ matchId: 'resign-case' });
          JudgeEngine.applyMove(gRes, { type: 'move', from: [0,0], to: [0,1] });
          JudgeEngine.applyResignation(gRes, 'white', null, '2026-12-13T11:01:10+09:00');
          var expRes = KjfExporter.exportSingleGame(gRes);

          // 11. 中断 (interrupted)
          var gInt = makeGame({ matchId: 'interrupt-case' });
          JudgeEngine.applyMove(gInt, { type: 'move', from: [0,0], to: [0,1] });
          JudgeEngine.applyInterruption(gInt, 'Operator stopped match', '2026-12-13T11:01:15+09:00');
          var expInt = KjfExporter.exportSingleGame(gInt);

          // 12. 最大手数引分 (maxPly)
          var gMax = makeGame({ matchId: 'maxply-case', maxPly: 4, enableRepetitionDraw: false });
          JudgeEngine.applyMove(gMax, { type: 'move', from: [0,0], to: [0,1] });
          JudgeEngine.applyMove(gMax, { type: 'move', from: [0,4], to: [0,3] });
          JudgeEngine.applyMove(gMax, { type: 'move', from: [4,4], to: [3,4] });
          JudgeEngine.applyMove(gMax, { type: 'move', from: [4,0], to: [3,0] }, { timestamp: '2026-12-13T11:02:00+09:00' });
          var expMax = KjfExporter.exportSingleGame(gMax);

          // 13. 千日手3回反復引分 (repetition)
          // 駒を三角形に循環させて「戻し禁止」を回避しながら同一局面（盤面・手番・戻し禁止条件）を3回作る
          var gRep = makeGame({ matchId: 'repetition-case', enableRepetitionDraw: true, repetitionLimit: 3 });
          // B[0]: [0,0] -> [0,1] -> [1,1] -> [0,0] (3手サイクル)
          // W[0]: [0,4] -> [0,3] -> [1,3] -> [0,4] (3手サイクル)
          var bCycle = [[[0,0],[0,1]], [[0,1],[1,1]], [[1,1],[0,0]]];
          var wCycle = [[[0,4],[0,3]], [[0,3],[1,3]], [[1,3],[0,4]]];
          var repLast = null;
          for (var step = 0; step < 30 && gRep.status === 'playing'; step++) {
            var bm = bCycle[step % 3];
            repLast = JudgeEngine.applyMove(gRep, { type: 'move', from: bm[0], to: bm[1] });
            if (gRep.status !== 'playing') break;
            var wm = wCycle[step % 3];
            repLast = JudgeEngine.applyMove(gRep, { type: 'move', from: wm[0], to: wm[1] }, { timestamp: '2026-12-13T11:03:00+09:00' });
          }
          var expRep = KjfExporter.exportSingleGame(gRep);

          return {
            reqBeforeFoul: reqBeforeFoul,
            retFoul: retFoul,
            expRet: expRet,
            okReturn: okReturn,
            oobFoul: oobFoul,
            expOob: expOob,
            occFoul: occFoul,
            expOcc: expOcc,
            oppFoul: oppFoul,
            jumpFoul: jumpFoul,
            phaseFoul: phaseFoul,
            fmtFoul: fmtFoul,
            expTo: expTo,
            expErr: expErr,
            expRes: expRes,
            expInt: expInt,
            expMax: expMax,
            gRep: { status: gRep.status, winner: gRep.winner, reason: gRep.reason, ply: gRep.ply },
            expRep: expRep
          };
        })()
        """
    )

    # 1. prohibited_return
    assert out["reqBeforeFoul"]["forbiddenReturn"] == {"from": [0, 1], "to": [0, 0]}
    assert out["retFoul"]["foul"] is True and out["retFoul"]["foulCode"] == "prohibited_return"
    assert out["retFoul"]["winner"] == "white"
    assert len(out["expRet"]["kjf"]["games"][0]["moves"]) == 2  # 不成立手は含まれない
    assert out["expRet"]["kjf"]["games"][0]["result"] == {
        "status": "finished",
        "winner": "p2",
        "reason": "prohibited_return",
    }
    verifier.assert_valid("foul_prohibited_return", out["expRet"]["kjf"])

    # 1b. allowed return after another piece moved
    assert out["okReturn"]["ok"] is True

    # 2-7. other fouls
    assert out["oobFoul"]["foulCode"] == "out_of_bounds" and out["oobFoul"]["winner"] == "white"
    verifier.assert_valid("foul_out_of_bounds", out["expOob"]["kjf"])
    assert out["occFoul"]["foulCode"] == "occupied_cell" and out["occFoul"]["winner"] == "white"
    verifier.assert_valid("foul_occupied_cell", out["expOcc"]["kjf"])
    assert out["oppFoul"]["foulCode"] == "not_own_piece"
    assert out["jumpFoul"]["foulCode"] == "not_adjacent"
    assert out["phaseFoul"]["foulCode"] == "wrong_phase"
    assert out["fmtFoul"]["foulCode"] == "invalid_format"

    # 8-11. timeout / error / resignation / interrupted
    assert out["expTo"]["kjf"]["games"][0]["result"] == {"status": "finished", "winner": "p1", "reason": "timeout"}
    verifier.assert_valid("timeout", out["expTo"]["kjf"])

    assert out["expErr"]["kjf"]["games"][0]["result"] == {"status": "finished", "winner": "p1", "reason": "unknown"}
    verifier.assert_valid("communication_error", out["expErr"]["kjf"])

    assert out["expRes"]["kjf"]["games"][0]["result"] == {"status": "finished", "winner": "p1", "reason": "resignation"}
    verifier.assert_valid("resignation", out["expRes"]["kjf"])

    assert out["expInt"]["kjf"]["games"][0]["result"] == {"status": "interrupted", "winner": None, "reason": "interrupted"}
    assert out["expInt"]["kjf"]["result"] == {"status": "interrupted", "winner": None, "reason": "interrupted"}
    verifier.assert_valid("interrupted", out["expInt"]["kjf"])

    # 12. maxPly
    assert out["expMax"]["kjf"]["games"][0]["result"] == {"status": "finished", "winner": None, "reason": "move_limit"}
    verifier.assert_valid("draw_max_ply", out["expMax"]["kjf"])

    # 13. repetition
    assert out["gRep"]["status"] == "finished" and out["gRep"]["winner"] is None and out["gRep"]["reason"] == "repetition"
    assert out["expRep"]["kjf"]["games"][0]["result"] == {"status": "finished", "winner": None, "reason": "draw"}
    verifier.assert_valid("draw_repetition", out["expRep"]["kjf"])

    print("[PASS] All foul, timeout, error, resignation, interruption, maxPly, and repetition cases")


def test_randomized_games(v8: MiniRacer, verifier: KjfOfficialVerifier) -> None:
    """決定論的乱数で通常形四20局＋準形四20局を完全自動対局し、全 KJF 出力を公式検証する。"""
    results = eval_json(
        v8,
        """
        (function() {
          var seed = 20261213;
          function rand() {
            seed = (seed * 1664525 + 1013904223) >>> 0;
            return seed / 4294967296;
          }

          var out = [];
          for (var i = 0; i < 40; i++) {
            var mode = i < 20 ? 'standard' : 'initial_position';
            var opts = {
              matchId: 'sim-' + mode + '-' + i,
              mode: mode,
              maxPly: 120,
              enableRepetitionDraw: true,
              startedAt: '2026-12-13T12:00:00+09:00',
              blackPlayer: { id: 'p1', name: 'SimBlack', type: 'engine', version: '1.0' },
              whitePlayer: { id: 'p2', name: 'SimWhite', type: 'engine', version: '1.0' }
            };
            if (mode === 'initial_position') {
              opts.initialPieces = JudgeEngine.generateRandomInitialPieces(rand);
            }
            var st = JudgeEngine.createGameState(opts);
            while (st.status === 'playing') {
              var legal = JudgeEngine.getLegalMoves(st);
              if (legal.length === 0) throw new Error('Unexpected 0 legal moves while playing');
              var pick = legal[Math.floor(rand() * legal.length)];
              var step = JudgeEngine.applyMove(st, pick, { timestamp: '2026-12-13T12:05:00+09:00' });
              if (!step.ok) throw new Error('Legal move rejected: ' + step.detail);
            }
            var exp = KjfExporter.exportSingleGame(st, { event: 'ランダム検証対局' });
            out.push({
              id: opts.matchId,
              mode: mode,
              ply: st.ply,
              reason: st.reason,
              winner: st.winner,
              compatible: exp.compatible,
              kjf: exp.kjf
            });
          }
          return out;
        })()
        """
    )

    compat_count = 0
    early_std_count = 0
    reason_counts: dict[str, int] = {}

    for item in results:
        reason_counts[item["reason"]] = reason_counts.get(item["reason"], 0) + 1
        if item["mode"] == "initial_position":
            assert item["compatible"] is True, f"{item['id']} must be KJF compatible"
        if item["compatible"]:
            verifier.assert_valid(item["id"], item["kjf"])
            compat_count += 1
        else:
            assert item["mode"] == "standard" and item["ply"] <= 8
            early_std_count += 1

    print(
        f"[PASS] 40 simulated games (20 standard + 20 initial_position): "
        f"{compat_count} KJF-verified, {early_std_count} early-placement-wins, reasons={reason_counts}"
    )


def main() -> int:
    print("=== Keishi AI Arena Phase 1 Verification ===")
    v8 = build_v8_context()
    verifier = KjfOfficialVerifier(v8)

    test_exhaustive_squares(v8)
    test_coordinate_roundtrip(v8)
    test_standard_mode_axis_and_tilted_wins(v8, verifier)
    test_standard_early_placement_win(v8)
    test_initial_position_single_and_two_game(v8, verifier)
    test_fouls_timeouts_errors_draws(v8, verifier)
    test_randomized_games(v8, verifier)

    cli_count = verifier.run_cli_batch()
    print(f"[PASS] Official tools/kjf_validate.py CLI passed on all {cli_count} generated KJF v1.0 files (0 errors)")
    print("=== ALL PHASE 1 CHECKS PASSED 100% ===")
    return 0


if __name__ == "__main__":
    sys.exit(main())
