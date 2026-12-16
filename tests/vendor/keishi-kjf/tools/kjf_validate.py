#!/usr/bin/env python3
"""KJF v1.0: JSON Schema and cross-field/board-rule validation.

Usage:
    python tools/kjf_validate.py file.kjf.json [other.json ...]
Requires: pip install 'jsonschema>=4.18'
"""
import argparse
import json
import sys
from datetime import datetime
from itertools import combinations
from pathlib import Path
from jsonschema import Draft202012Validator, FormatChecker

SCHEMA = Path(__file__).resolve().parent.parent / 'schema' / 'kjf-v1.0.schema.json'


def square(coords):
    """Four distinct points form a square, including rotated squares."""
    pts = [tuple(map(int, c)) for c in coords]
    distances = sorted((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2
                       for a, b in combinations(pts, 2))
    return (len(set(pts)) == 4 and distances[0] > 0
            and distances[:4] == [distances[0]] * 4
            and distances[4:] == [2 * distances[0]] * 2)


def opponent(c):
    return 'W' if c == 'B' else 'B'


def expected_match_result(doc):
    games = doc['games']
    statuses = [g['result']['status'] for g in games]
    if doc['header']['matchType'] == 'single':
        r = games[0]['result']
        if r['status'] == 'finished':
            return {'status': 'finished', 'winner': r['winner'], 'reason': 'single_game'}
        return {'status': r['status'], 'winner': None,
                'reason': 'interrupted' if r['status'] == 'interrupted' else None}

    if len(games) == 1:
        if statuses[0] == 'interrupted':
            return {'status': 'interrupted', 'winner': None, 'reason': 'interrupted'}
        return None  # First game may be ongoing, or complete before game 2 starts.

    if statuses[0] != 'finished':
        return None  # The semantic validator rejects game 2 before game 1 finishes.
    if statuses[1] == 'interrupted':
        return {'status': 'interrupted', 'winner': None, 'reason': 'interrupted'}
    if statuses[1] == 'playing':
        return {'status': 'playing', 'winner': None, 'reason': None}

    winners = [g['result']['winner'] for g in games]
    if None in winners:
        return {'status': 'finished', 'winner': None, 'reason': 'drawn_game'}
    if winners[0] == winners[1]:
        return {'status': 'finished', 'winner': winners[0], 'reason': 'two_wins'}
    return {'status': 'finished', 'winner': None, 'reason': 'split'}


def validate_semantics(doc):
    errors = []
    def err(path, message):
        errors.append(f'{path}: {message}')

    if doc['header'].get('startedAt') and doc['header'].get('endedAt'):
        start = datetime.fromisoformat(doc['header']['startedAt'].replace('Z', '+00:00'))
        end = datetime.fromisoformat(doc['header']['endedAt'].replace('Z', '+00:00'))
        if end < start:
            err('header.endedAt', 'endedAt must be >= startedAt')

    games = doc['games']
    if len(games) == 2 and games[0]['result']['status'] != 'finished':
        err('games[1]', 'game 2 may exist only after game 1 finishes')
    if len(games) == 1 and doc['header']['matchType'] == 'two-game' and games[0]['result']['status'] == 'interrupted':
        if doc['result']['status'] != 'interrupted':
            err('result.status', 'interrupted game 1 requires interrupted match')
    for gi, game in enumerate(games):
        at = f'games[{gi}]'
        if gi and (game['black'], game['white']) != (games[0]['black'], games[0]['white']):
            err(at, 'two-game original rule: player/color assignment must not change')
        if gi:
            old = games[0]['initial']['board']
            new = game['initial']['board']
            if new['B'] != old['W'] or new['W'] != old['B']:
                err(f'{at}.initial.board', 'game 2 must exchange game 1 initial B/W coordinate arrays, index-for-index')

        board = game['initial']['board']
        last_moves = {'B': None, 'W': None}
        for color in ('B', 'W'):
            if square(board[color]):
                err(f'{at}.initial.board.{color}', 'initial position may not already form a square')
        if len(set(board['B'] + board['W'])) != 8:
            err(f'{at}.initial.board', 'all eight coordinates must be distinct')

        first = game['initial']['first']
        for mi, move in enumerate(game['moves']):
            path = f'{at}.moves[{mi}]'
            actor = first if mi % 2 == 0 else opponent(first)
            if move['color'] != actor:
                err(f'{path}.color', f'expected {actor}, got {move["color"]}')
            new = move['board']
            if len(set(new['B'] + new['W'])) != 8:
                err(f'{path}.board', 'all eight coordinates must be distinct')
            if new[opponent(actor)] != board[opponent(actor)]:
                err(f'{path}.board.{opponent(actor)}', 'non-moving side may not change or reorder')
            changed = [i for i in range(4) if board[actor][i] != new[actor][i]]
            if len(changed) != 1:
                err(f'{path}.board.{actor}', 'exactly one indexed stone must move')
            else:
                i = changed[0]
                src, dst = board[actor][i], new[actor][i]
                dx, dy = abs(int(src[0])-int(dst[0])), abs(int(src[1])-int(dst[1]))
                if max(dx, dy) != 1:
                    err(f'{path}.board.{actor}[{i}]', 'move must be one step in any of eight directions')
                if dst in board['B'] or dst in board['W']:
                    err(f'{path}.board.{actor}[{i}]', 'destination must have been empty')
                previous = last_moves[actor]
                if previous and previous[0] == i and previous[1] == dst:
                    err(f'{path}.board.{actor}[{i}]', 'immediate return by the same stone is forbidden')
                last_moves[actor] = (i, src, dst)

            # A square achieved mid-game must end the game immediately.
            if square(new[actor]):
                if mi != len(game['moves']) - 1:
                    err(path, 'moves cannot continue after a square is completed')
                if (game['result']['status'] != 'finished'
                        or game['result']['winner'] != game['black' if actor == 'B' else 'white']
                        or game['result']['reason'] not in ('square', 'unknown')):
                    err(path, 'completed square must be the final winning move')
            board = new

        result = game['result']
        if result['status'] == 'finished' and result['winner'] is not None and result['reason'] == 'square':
            winner_color = 'B' if result['winner'] == game['black'] else 'W'
            if not square(board[winner_color]):
                err(f'{at}.result', 'reason square requires a square in the last board')
            if not game['moves'] or game['moves'][-1]['color'] != winner_color:
                err(f'{at}.result', 'reason square requires the winner to have made the final move')

    computed = expected_match_result(doc)
    actual = doc['result']
    if computed is not None and actual != computed:
        err('result', f'expected {computed!r}, got {actual!r}')
    if computed is None:
        # 2-game match with only game 1 in file; it can be playing or interrupted.
        if actual['status'] not in ('playing', 'interrupted'):
            err('result.status', 'two-game match with only one game cannot be finished')
        elif games[0]['result']['status'] == 'playing' and actual['status'] != 'playing':
            err('result.status', 'a match with an ongoing first game must be playing')
    return errors


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('files', nargs='+')
    args = parser.parse_args()
    schema = json.loads(SCHEMA.read_text(encoding='utf-8'))
    Draft202012Validator.check_schema(schema)
    validator = Draft202012Validator(schema, format_checker=FormatChecker())
    fail = 0
    for name in args.files:
        doc = json.loads(Path(name).read_text(encoding='utf-8'))
        errors = [f'{e.json_path}: {e.message}' for e in validator.iter_errors(doc)]
        if not errors:
            errors = validate_semantics(doc)
        print(f'{name}: {"OK" if not errors else "NG"}')
        for e in errors:
            print(f'  - {e}')
        fail += bool(errors)
    return int(bool(fail))


if __name__ == '__main__':
    sys.exit(main())
