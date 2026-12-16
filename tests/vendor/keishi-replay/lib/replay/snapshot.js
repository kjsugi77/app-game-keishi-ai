import {Move} from '../internal/keishi_rules.js';
export function snap(board,ply,move=null){
  return Object.freeze({
    ply, black:board.black_stones>>>0,white:board.white_stones>>>0,
    turn:board.turn===0?'B':'W',
    lastMove:move,
    lastB:board.last_move_b===Move.none()?null:moveInfo(board.last_move_b,'B'),
    lastW:board.last_move_w===Move.none()?null:moveInfo(board.last_move_w,'W')
  });
}
export function moveInfo(m,color){
  return Object.freeze({color,from:Object.freeze({...m.from}),to:Object.freeze({...m.to}),
    fromCoord:`${m.from.x+1}${m.from.y+1}`,toCoord:`${m.to.x+1}${m.to.y+1}`});
}
