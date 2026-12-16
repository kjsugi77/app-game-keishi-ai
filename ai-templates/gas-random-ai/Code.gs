/**
 * 形四（Keishi）AI対戦アリーナ - 配布用サンプルAI（最小ランダムAI）
 *
 * 使い方（コピペ5分で参戦できます）:
 * 1. Google Apps Script (https://script.google.com/) で新規プロジェクトを作成
 * 2. この Code.gs を貼り付けて AI_PROFILE の name / author を自分の名前に変更
 * 3. 「デプロイ > 新しいデプロイ > ウェブアプリ」で
 *    「次のユーザーとして実行: 自分」「アクセスできるユーザー: 全員」で公開
 * 4. 発行されたウェブアプリ URL を大会アリーナの「1. 参加者一覧」へ登録！
 */

var AI_PROFILE = {
  name: 'SampleRandomAI',
  author: 'KeishiArena',
  version: '1.0.0',
  comment: '合法手からランダムに選ぶ最小サンプルAI',
  supportedModes: ['standard', 'initial_position']
};

function doGet() {
  return ContentService.createTextOutput(
    JSON.stringify({
      ok: true,
      name: AI_PROFILE.name,
      author: AI_PROFILE.author,
      version: AI_PROFILE.version
    })
  ).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  var started = Date.now();
  try {
    var req = JSON.parse((e && e.postData && e.postData.contents) || '{}');

    if (req.action === 'ping') {
      return jsonResponse({
        ok: true,
        name: AI_PROFILE.name,
        author: AI_PROFILE.author,
        version: AI_PROFILE.version,
        comment: AI_PROFILE.comment,
        supportedModes: AI_PROFILE.supportedModes
      });
    }

    if (req.action === 'think') {
      var result = RandomKeishiAI.chooseMove(req);
      return jsonResponse({
        ok: true,
        move: result.move,
        thinkMs: Date.now() - started,
        comment: result.comment
      });
    }

    return jsonResponse({ ok: false, error: 'Unsupported action: ' + req.action });
  } catch (err) {
    return jsonResponse({
      ok: false,
      error: err && err.message ? err.message : String(err)
    });
  }
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

var RandomKeishiAI = (function () {
  'use strict';

  var DIRS_8 = [
    [-1, -1], [-1, 0], [-1, 1],
    [0, -1],           [0, 1],
    [1, -1],  [1, 0],  [1, 1]
  ];

  function getLegalMoves(req) {
    var board = req.board;
    var turn = req.turn;
    var moves = [];

    if (req.phase === 'place') {
      for (var r = 0; r < 5; r++) {
        for (var c = 0; c < 5; c++) {
          if (board[r][c] === null) {
            moves.push({ type: 'place', to: [r, c] });
          }
        }
      }
      return moves;
    }

    var ban = req.forbiddenReturn;
    var myPieces = (req.pieces && req.pieces[turn]) || [];
    for (var i = 0; i < myPieces.length; i++) {
      var fr = myPieces[i][0];
      var fc = myPieces[i][1];
      for (var d = 0; d < DIRS_8.length; d++) {
        var tr = fr + DIRS_8[d][0];
        var tc = fc + DIRS_8[d][1];
        if (tr < 0 || tr >= 5 || tc < 0 || tc >= 5) continue;
        if (board[tr][tc] !== null) continue;
        if (ban && ban.from[0] === fr && ban.from[1] === fc && ban.to[0] === tr && ban.to[1] === tc) {
          continue;
        }
        moves.push({ type: 'move', from: [fr, fc], to: [tr, tc] });
      }
    }
    return moves;
  }

  function chooseMove(req, rng) {
    var rand = typeof rng === 'function' ? rng : Math.random;
    var legal = getLegalMoves(req);
    if (legal.length === 0) {
      throw new Error('No legal moves available');
    }
    var pick = legal[Math.floor(rand() * legal.length)];
    return {
      move: pick,
      comment: 'ランダム選択 (' + legal.length + '候補)'
    };
  }

  return {
    getLegalMoves: getLegalMoves,
    chooseMove: chooseMove
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    AI_PROFILE: AI_PROFILE,
    RandomKeishiAI: RandomKeishiAI,
    doGet: doGet,
    doPost: doPost
  };
}
