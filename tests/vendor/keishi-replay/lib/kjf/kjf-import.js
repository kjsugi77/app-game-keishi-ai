/** KJF v1.0 reader: structural and replay-semantic checks, no runtime dependencies. */
import {Board,Move,Position} from '../internal/keishi_rules.js';
import {snap,moveInfo} from '../replay/snapshot.js';
export class KjfError extends Error {
  constructor(path,message){super(`${path}: ${message}`);this.name='KjfError';this.path=path;}
}
const fail=(p,m)=>{throw new KjfError(p,m);};
const require=(v,p,m)=>{if(!v)fail(p,m);};
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
function fields(v,p,required,optional=[]){
  require(object(v),p,'オブジェクトが必要です');
  for(const k of required)require(Object.hasOwn(v,k),`${p}.${k}`,'必須項目です');
  for(const k of Object.keys(v))require(required.includes(k)||optional.includes(k),`${p}.${k}`,'未定義の項目です');
}
const strings=(o,p,keys)=>{for(const k of keys)if(Object.hasOwn(o,k))require(typeof o[k]==='string',`${p}.${k}`,'文字列が必要です');};
const one=(v,values,p)=>require(values.includes(v),p,'規定外の値です');
const same=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
const other=c=>c==='B'?'W':'B';
const side=c=>c==='B'?0:1;
const point=c=>new Position(Number(c[0])-1,Number(c[1])-1);
const mask=a=>a.reduce((n,c)=>n|(1<<((Number(c[1])-1)*5+Number(c[0])-1)),0);
const freeze=o=>{if(o&&typeof o==='object'&&!Object.isFrozen(o)){Object.values(o).forEach(freeze);Object.freeze(o);}return o;};
function dateValid(v){if(!/^\d{4}-\d{2}-\d{2}$/.test(v))return false; const d=new Date(v+'T00:00:00Z');return Number.isFinite(+d)&&d.toISOString().slice(0,10)===v;}
function timeValid(v){return /^\d{4}-\d{2}-\d{2}[Tt](?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:[Zz]|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(v)&&dateValid(v.slice(0,10))&&Number.isFinite(Date.parse(v));}
function header(h){
  const p='header';fields(h,p,['matchType','rules'],['event','date','startedAt','endedAt','site','comment']);
  one(h.matchType,['single','two-game'],p+'.matchType');one(h.rules,['jun-keishi'],p+'.rules');
  strings(h,p,['event','date','startedAt','endedAt','site','comment']);
  if(Object.hasOwn(h,'date'))require(dateValid(h.date),p+'.date','日付が不正です');
  for(const k of ['startedAt','endedAt'])if(Object.hasOwn(h,k))require(timeValid(h[k]),p+'.'+k,'RFC 3339日時（タイムゾーン付き）が必要です');
  if(h.date&&h.startedAt)require(h.date===h.startedAt.slice(0,10),p+'.date','開始日時の日付と一致しません');
  if(h.endedAt&&h.startedAt)require(Date.parse(h.endedAt)>=Date.parse(h.startedAt),p+'.endedAt','開始日時より前です');
}
function players(o){
  fields(o,'players',['p1','p2']);
  for(const id of ['p1','p2']){
    const v=o[id],p='players.'+id;fields(v,p,['name','type'],['engine']);
    require(typeof v.name==='string'&&v.name.length>0,p+'.name','空でない名前が必要です');one(v.type,['human','engine','unknown'],p+'.type');
    if(Object.hasOwn(v,'engine')){
      const e=v.engine,q=p+'.engine';require(v.type!=='human',q,'humanにはengineを指定できません');fields(e,q,[],['version','level','budget','parameters']);strings(e,q,['version']);
      for(const k of ['level','budget'])if(Object.hasOwn(e,k))require(Number.isInteger(e[k])&&e[k]>=0,q+'.'+k,'0以上の整数が必要です');
      if(Object.hasOwn(e,'parameters')){require(object(e.parameters),q+'.parameters','オブジェクトが必要です');for(const [k,x] of Object.entries(e.parameters))require(x===null||['string','number','boolean'].includes(typeof x)&&!(typeof x==='number'&&!Number.isFinite(x)),q+'.parameters.'+k,'スカラー値が必要です');}
    }
  }
}
function checkBoard(v,p){
  fields(v,p,['B','W']);
  for(const c of ['B','W'])require(Array.isArray(v[c])&&v[c].length===4&&v[c].every(x=>typeof x==='string'&&/^[1-5]{2}$/.test(x)),p+'.'+c,'4個の座標（11〜55）が必要です');
  require(new Set([...v.B,...v.W]).size===8,p,'駒の座標が重複しています');
}
function result(r,p,match=false){
  fields(r,p,['status','winner','reason']);one(r.status,['playing','interrupted','finished'],p+'.status');one(r.winner,[null,'p1','p2'],p+'.winner');
  if(r.status==='playing')require(r.winner===null&&r.reason===null,p,'進行中の結果が不正です');
  else if(r.status==='interrupted')require(r.winner===null&&r.reason==='interrupted',p,'中断の結果が不正です');
  else if(match)one(r.reason,['single_game','two_wins','split','drawn_game'],p+'.reason');
  else one(r.reason,r.winner===null?['draw','move_limit']:['square','prohibited_return','resignation','timeout','unknown'],p+'.reason');
}
function game(g,i,ps){
  const p=`games[${i}]`;fields(g,p,['gameNo','black','white','initial','moves','result']);
  require(g.gameNo===i+1,p+'.gameNo','局番号が不正です');one(g.black,['p1','p2'],p+'.black');one(g.white,['p1','p2'],p+'.white');require(g.black!==g.white,p,'黒白の担当者が同じです');
  fields(g.initial,p+'.initial',['first','board']);one(g.initial.first,['B','W'],p+'.initial.first');checkBoard(g.initial.board,p+'.initial.board');
  let current=g.initial.board;const firstColor=g.initial.first;
  const board=new Board();board.reset_with(mask(current.B),mask(current.W));board.turn=side(firstColor);
  require(!board.is_square(0)&&!board.is_square(1),p+'.initial.board','初期配置に正方形があります');
  require(Array.isArray(g.moves),p+'.moves','配列が必要です');
  const snapshots=[snap(board,0)],moves=[];
  for(const [n,m] of g.moves.entries()){
    const q=`${p}.moves[${n}]`;require(!board.is_square(0)&&!board.is_square(1),q,'正方形成立後の着手です');
    fields(m,q,['color','board'],['comment']);strings(m,q,['comment']);const c=board.turn===0?'B':'W';require(m.color===c,q+'.color','手番が不正です');checkBoard(m.board,q+'.board');
    require(same(current[other(c)],m.board[other(c)]),q+'.board','相手色の座標または駒順が変化しています');
    const changed=current[c].map((x,j)=>x!==m.board[c][j]?j:-1).filter(j=>j!==-1);require(changed.length===1,q+'.board','同じ駒インデックスの1駒だけを移動してください');
    const j=changed[0],mv=new Move(point(current[c][j]),point(m.board[c][j]));require(board.is_available_move(mv.from,mv.to),q+'.board','不正な着手（隣接・空き・うろちょろ禁手を確認）');board.do_move(mv);
    const info=Object.freeze({...moveInfo(mv,c),coordinates:Object.freeze([...m.board[c]]),comment:m.comment});moves.push(info);snapshots.push(snap(board,n+1,info));current=m.board;
  }
  result(g.result,p+'.result');const r=g.result,winner=r.winner===g.black?'B':r.winner===g.white?'W':null;
  const squareWinner=board.is_square(0)?'B':board.is_square(1)?'W':null;
  if(r.reason==='square')require(squareWinner===winner,p+'.result','勝者の正方形が成立していません');
  if(squareWinner)require(r.status==='finished'&&winner===squareWinner&&['square','unknown'].includes(r.reason),p+'.result','正方形成立と結果が矛盾しています');
  return freeze({leg:i+1,firstColor,blackName:ps[g.black].name,whiteName:ps[g.white].name,blackId:g.black,whiteId:g.white,initial:{black:snapshots[0].black,white:snapshots[0].white},snapshots,moves,recordedWin:r.status==='finished'&&winner!==null,winner,squareWinner,winName:r.winner?ps[r.winner].name:null,result:r});
}
function matchResult(doc){
  const r=doc.result,gs=doc.games,single=doc.header.matchType==='single';result(r,'result',true);
  const complete=gs.length===(single?1:2)&&gs.every(g=>g.result.status==='finished');
  require((r.status==='finished')===complete,'result','個別局の終了状態と対戦全体の結果が一致しません');
  if(!complete)return;
  let winner=null,reason;
  if(single){winner=gs[0].result.winner;reason='single_game';}
  else {const [a,b]=gs.map(g=>g.result.winner);if(!a||!b)reason='drawn_game';else if(a===b){winner=a;reason='two_wins';}else reason='split';}
  require(r.winner===winner&&r.reason===reason,'result','個別局の勝敗集計と一致しません');
}
export function parseKjf(source){
  require(typeof source==='string','JSON','文字列が必要です');require(source.length<=5_000_000,'JSON','サイズは5MB以下にしてください');
  let d;try{d=JSON.parse(source.replace(/^\uFEFF/,''));}catch(e){fail('JSON',e.message);}
  fields(d,'KJF',['format','version','header','players','games','result']);one(d.format,['KJF'],'format');one(d.version,['1.0'],'version');header(d.header);players(d.players);
  require(Array.isArray(d.games)&&d.games.length>=1&&d.games.length<=(d.header.matchType==='single'?1:2),'games','対局数が不正です');
  const games=d.games.map((g,i)=>game(g,i,d.players));
  if(d.header.matchType==='two-game'){
    const [a,b]=d.games;require(a.initial.first==='B','games[0].initial.first','第1局は黒先手です');
    if(b){require(a.result.status==='finished','games[0].result','第1局が終了していません');require(b.initial.first==='W','games[1].initial.first','第2局は白先手です');require(a.black===b.black&&a.white===b.white,'games[1]','担当色を維持してください');require(same(a.initial.board.B,b.initial.board.W)&&same(a.initial.board.W,b.initial.board.B),'games[1].initial.board','第1局の黒白交換（配列順も維持）が必要です');}
  }
  matchResult(d);
  return freeze({format:'KJF',version:d.version,header:d.header,players:d.players,games,result:d.result,warnings:[],source});
}
