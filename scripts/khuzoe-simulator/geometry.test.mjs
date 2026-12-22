import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  COLS, ROWS, FEET, MAX_TOKENS, validTokenId, distanceFeet, inArea, affected,
  initialBoard, readBoard, moveToken, addToken, removeToken
} from '../../assets/js/shared/khuzoe-blocks/simulator/geometry.mjs';

const point = (x,y) => ({x,y});
const ids = board => affected(board).map(t => t.id);

test('la portata conta 5 piedi anche in diagonale, le selezioni seguono le pedine in ordine di mappa',() => {
  const board = initialBoard();
  assert.deepEqual(board,readBoard(board));
  assert.deepEqual(ids(board),['t2']);
  const [actor,target] = board.tokens;
  assert.equal(distanceFeet(actor,target),10);
  assert.equal(distanceFeet(actor,actor),0);
  assert.equal(distanceFeet(actor,point(1,3)),2*FEET);
  assert.equal(distanceFeet(actor,point(1,8)),3*FEET);
  const next = moveToken({...board,selected:['t4','t2']},target.id,point(15,9));
  assert.deepEqual(ids(next),['t2','t4']);
  assert.equal(distanceFeet(next.tokens[1],actor),60);
  assert.equal(inArea(target,next),false);
  assert.deepEqual(ids({...board,selected:[]}),[]);
});

test('cerchio e quadrato usano rispettivamente raggio e lato, possono colpire anche chi agisce',() => {
  const board = {...initialBoard(),shape:'circle'};
  assert.deepEqual(ids(board),['t2','t3','t4']);
  assert.equal(inArea(point(11,5),board),true);
  assert.equal(inArea(point(11,6),board),false);
  assert.deepEqual(ids({...board,aim:point(3,5)}),['t1','t2']);
  const square = {...board,shape:'square'};
  assert.deepEqual(ids(square),[]);
  assert.equal(inArea(point(9,6),square),true);
  assert.equal(inArea(point(10,6),square),false);
  assert.equal(inArea(point(10,7),{...square,size:20}),true);
  const cells = Array.from({length:COLS*ROWS},(_,i) => point(i%COLS,Math.floor(i/COLS)));
  for (const size of [5,10,15,20,25,30]) {
    assert.equal(cells.filter(p => inArea(p,{...square,size})).length,(size/FEET)**2);
  }
});

test('il cono comprende il bordo a 45° e rispetta la lunghezza, anche se puntato in diagonale',() => {
  const cone = {...initialBoard(),shape:'cone'};
  assert.deepEqual(ids(cone),['t2']);
  assert.equal(inArea(point(5,3),cone),true);
  assert.equal(inArea(point(5,7),cone),true);
  assert.equal(inArea(point(4,7),cone),false);
  assert.equal(inArea(point(6,6),cone),false);
  const diagonal = {...cone,aim:point(2,4)};
  assert.equal(inArea(point(3,2),diagonal),true);
  assert.equal(inArea(point(1,3),diagonal),true);
  assert.equal(inArea(point(4,3),diagonal),false);
});

test('la linea è larga una sola casella e si estende oltre la mira, senza superare la lunghezza',() => {
  const line = {...initialBoard(),shape:'line',aim:point(4,5)};
  assert.equal(inArea(point(6,5),line),true);
  assert.equal(inArea(point(7,5),line),false);
  assert.equal(inArea(point(4,4),line),false);
  const slanted = {...line,aim:point(5,6)};
  assert.equal(inArea(point(4,5),slanted),true);
  assert.equal(inArea(point(5,5),slanted),false);
  for (const shape of ['line','cone']) {
    const board = {...line,shape};
    assert.equal(inArea(point(2,5),board),false);
    assert.equal(inArea(point(3,5),board),false);
    assert.deepEqual(ids({...board,aim:point(3,5)}),[]);
  }
});

test('gli spostamenti non modificano le prove precedenti e non consentono sovrapposizioni',() => {
  const board = initialBoard();
  const moved = moveToken(board,'t1',{id:'x',x:0,y:0});
  assert.equal(moved.tokens[0].id,'t1');
  assert.deepEqual(board,initialBoard());
  assert.throws(() => moveToken(board,'t3',board.tokens[0]),/occupata/);
  assert.throws(() => addToken(board,board.tokens[0]),/occupata/);
  assert.throws(() => moveToken(board,'inesistente',point(0,0)));
  assert.throws(() => removeToken(board,'inesistente'));
  assert.throws(() => removeToken(board,'t1'),/altra pedina/);
  const reduced = removeToken(removeToken(board,'t2'),'t3');
  assert.deepEqual(reduced.selected,[]);
  assert.throws(() => removeToken(reduced,'t4'),/2 a 10/);
  let full = reduced;
  for (let x=0; x<MAX_TOKENS-2; x++) full = addToken(full,point(x,0));
  assert.equal(full.tokens.length,MAX_TOKENS);
  assert.equal(new Set(full.tokens.map(t => t.id)).size,MAX_TOKENS);
  assert.throws(() => addToken(full,point(0,1)),/2 a 10/);
  assert.deepEqual(board,initialBoard());
});

test('la mappa importa solo i campi previsti e respinge coordinate, aree e identità non valide',() => {
  const board = initialBoard();
  const first = board.tokens[0];
  const modifyFirst = values => ({...board,tokens:[{...first,...values},...board.tokens.slice(1)]});
  const copy = readBoard({...modifyFirst({name:'  Valdor  ',extra:1}),extra:true,aim:{...board.aim,extra:1}});
  assert.deepEqual(copy,board);
  copy.tokens[0].x++;
  copy.selected.pop();
  copy.aim.y++;
  assert.deepEqual(board,initialBoard());
  for (const value of [null,[],{},modifyFirst({id:'t2'}),modifyFirst({name:'   '}),
    modifyFirst({name:'<img>'}),modifyFirst({name:'x'.repeat(27)}),modifyFirst({x:COLS}),modifyFirst({y:ROWS}),
    {...board,aim:point(1,-1)},{...board,aim:point(1,1.5)},{...board,shape:'hex'},
    {...board,actor:'t5'},...['t1',['t1'],['t2','t2'],['t6']].map(selected => ({...board,selected})),
    ...[0,4,11,'15',65].map(size => ({...board,size}))])
    assert.throws(() => readBoard(value),TypeError);
  for (const id of ['','__proto__','constructor','prototype','toString','a'.repeat(33),1,{}])
    assert.equal(validTokenId(id),false);
  assert.equal(validTokenId('t_1-2'),true);
});
