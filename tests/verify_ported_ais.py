#!/usr/bin/env python3
"""Verify ported Web AIs (Quadivex-QDX3, WebKC-Rust) and SuperUltra (超超むず)."""

from __future__ import annotations

import json
import sys
from pathlib import Path

from py_mini_racer import MiniRacer

ROOT = Path(__file__).resolve().parent.parent


def eval_json(v8: MiniRacer, expr: str):
    return json.loads(v8.eval(f"JSON.stringify({expr})"))


def make_gas_mock(v8: MiniRacer):
    v8.eval(
        "var ContentService = { MimeType: { JSON: 'json' }, "
        "createTextOutput: function(s){ return { getContent: function(){ return s; }, "
        "setMimeType: function(){ return this; } }; } };"
    )


def test_quadivex():
    v8 = MiniRacer()
    make_gas_mock(v8)
    v8.eval((ROOT / "ai-templates" / "gas-quadivex-ai" / "Code.gs").read_text(encoding="utf-8"))

    ping = eval_json(v8, "JSON.parse(doPost({ postData: { contents: JSON.stringify({ action: 'ping' }) } }).getContent())")
    assert ping["ok"] is True and ping["name"] == "Quadivex-QDX3"
    assert ping["supportedModes"] == ["initial_position"]

    # Reject placement phase honestly
    place_res = eval_json(
        v8,
        "JSON.parse(doPost({ postData: { contents: JSON.stringify({ action: 'think', mode: 'standard', phase: 'place', turn: 'black', board: [[null,null,null,null,null],[null,null,null,null,null],[null,null,null,null,null],[null,null,null,null,null],[null,null,null,null,null]] }) } }).getContent())",
    )
    assert place_res["ok"] is False

    # Tilted immediate win while respecting forbiddenReturn
    board = [[None] * 5 for _ in range(5)]
    for r, c in [(0, 2), (2, 0), (2, 4), (3, 2)]:
        board[r][c] = "black"
    for r, c in [(0, 0), (0, 4), (4, 0), (4, 4)]:
        board[r][c] = "white"
    req = {
        "action": "think",
        "mode": "initial_position",
        "phase": "move",
        "turn": "black",
        "timeLimitMs": 10000,
        "board": board,
        "lastMoveByPlayer": {"black": {"from": [2, 2], "to": [3, 2]}, "white": None},
        "forbiddenReturn": {"from": [3, 2], "to": [2, 2]},
    }
    res = eval_json(v8, f"JSON.parse(doPost({{ postData: {{ contents: {json.dumps(json.dumps(req))} }} }}).getContent())")
    assert res["ok"] is True
    assert res["move"] == {"type": "move", "from": [3, 2], "to": [4, 2]}, f"Unexpected QDX3 move: {res}"
    print(f"[PASS] Quadivex-QDX3 Web AI: ping, mode guard, tilted win & forbiddenReturn ({res['comment']})")


def test_webkc():
    v8 = MiniRacer()
    make_gas_mock(v8)
    v8.eval((ROOT / "ai-templates" / "gas-webkc-rust-ai" / "Code.gs").read_text(encoding="utf-8"))

    ping = eval_json(v8, "JSON.parse(doPost({ postData: { contents: JSON.stringify({ action: 'ping' }) } }).getContent())")
    assert ping["ok"] is True and ping["name"] == "WebKC-Rust"
    assert ping["supportedModes"] == ["initial_position"]

    # Reject placement phase honestly
    place_res = eval_json(
        v8,
        "JSON.parse(doPost({ postData: { contents: JSON.stringify({ action: 'think', mode: 'standard', phase: 'place', turn: 'black', board: [[null,null,null,null,null],[null,null,null,null,null],[null,null,null,null,null],[null,null,null,null,null],[null,null,null,null,null]] }) } }).getContent())",
    )
    assert place_res["ok"] is False

    # Verify SKR of perfect 2x2 square == 100
    sq_mask = (1 << 0) | (1 << 1) | (1 << 5) | (1 << 6)
    assert v8.eval(f"WebKcRustAI.getSkr({sq_mask})") == 100
    assert v8.eval(f"WebKcRustAI.isSquareBits({sq_mask})") is True

    # Tilted immediate win while respecting forbiddenReturn
    board = [[None] * 5 for _ in range(5)]
    for r, c in [(0, 2), (2, 0), (2, 4), (3, 2)]:
        board[r][c] = "black"
    for r, c in [(0, 0), (0, 4), (4, 0), (4, 4)]:
        board[r][c] = "white"
    req = {
        "action": "think",
        "mode": "initial_position",
        "phase": "move",
        "turn": "black",
        "timeLimitMs": 10000,
        "board": board,
        "lastMoveByPlayer": {"black": {"from": [2, 2], "to": [3, 2]}, "white": None},
        "forbiddenReturn": {"from": [3, 2], "to": [2, 2]},
    }
    res = eval_json(v8, f"JSON.parse(doPost({{ postData: {{ contents: {json.dumps(json.dumps(req))} }} }}).getContent())")
    assert res["ok"] is True
    assert res["move"] == {"type": "move", "from": [3, 2], "to": [4, 2]}, f"Unexpected WebKC move: {res}"
    print(f"[PASS] WebKC-Rust Web AI: ping, mode guard, SKR=100, tilted win & forbiddenReturn ({res['comment']})")


def test_super_ultra():
    v8 = MiniRacer()
    make_gas_mock(v8)
    v8.eval((ROOT / "ai-templates" / "gas-super-ultra-ai" / "Code.gs").read_text(encoding="utf-8"))

    ping = eval_json(v8, "JSON.parse(doPost({ postData: { contents: JSON.stringify({ action: 'ping' }) } }).getContent())")
    assert ping["ok"] is True and ping["name"] == "KeishiSuperUltraAI"
    assert ping["supportedModes"] == ["standard", "initial_position"]

    # Standard placement phase check
    empty = [[None] * 5 for _ in range(5)]
    empty[2][2] = "black"
    empty[0][0] = "white"
    p_req = {
        "action": "think",
        "mode": "standard",
        "phase": "place",
        "turn": "black",
        "timeLimitMs": 10000,
        "board": empty,
        "lastMoveByPlayer": {"black": None, "white": None},
        "forbiddenReturn": None,
    }
    p_res = eval_json(v8, f"JSON.parse(doPost({{ postData: {{ contents: {json.dumps(json.dumps(p_req))} }} }}).getContent())")
    assert p_res["ok"] is True and p_res["move"]["type"] == "place"
    tr, tc = p_res["move"]["to"]
    assert empty[tr][tc] is None

    # Move phase tilted win while respecting forbiddenReturn
    board = [[None] * 5 for _ in range(5)]
    for r, c in [(0, 2), (2, 0), (2, 4), (3, 2)]:
        board[r][c] = "black"
    for r, c in [(0, 0), (0, 4), (4, 0), (4, 4)]:
        board[r][c] = "white"
    m_req = {
        "action": "think",
        "mode": "initial_position",
        "phase": "move",
        "turn": "black",
        "timeLimitMs": 10000,
        "board": board,
        "lastMoveByPlayer": {"black": {"from": [2, 2], "to": [3, 2]}, "white": None},
        "forbiddenReturn": {"from": [3, 2], "to": [2, 2]},
    }
    m_res = eval_json(v8, f"JSON.parse(doPost({{ postData: {{ contents: {json.dumps(json.dumps(m_req))} }} }}).getContent())")
    assert m_res["ok"] is True
    assert m_res["move"] == {"type": "move", "from": [3, 2], "to": [4, 2]}, f"Unexpected SuperUltra move: {m_res}"
    print(f"[PASS] KeishiSuperUltraAI (超超むず): ping, placement, tilted win & forbiddenReturn ({m_res['comment']})")


def main() -> int:
    print("=== Ported Web AIs & SuperUltra Verification ===")
    test_quadivex()
    test_webkc()
    test_super_ultra()
    print("=== ALL PORTED AI CHECKS PASSED 100% ===")
    return 0


if __name__ == "__main__":
    sys.exit(main())
