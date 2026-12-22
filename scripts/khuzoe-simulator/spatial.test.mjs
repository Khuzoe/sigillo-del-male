import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bundle, pinned } from './bundle.mjs';
import { localExamples } from '../../assets/js/shared/khuzoe-blocks/local-examples.mjs';
import { examples } from '../../assets/js/shared/khuzoe-blocks/simulator/examples.mjs';
import { initialBoard, moveToken } from '../../assets/js/shared/khuzoe-blocks/simulator/geometry.mjs';
import { storyOf } from '../../assets/js/shared/khuzoe-blocks/simulator/scene.mjs';
import { mapProfile } from '../../assets/js/shared/khuzoe-blocks/simulator/spatial.mjs';

// Stesso motore osservato del simulatore. Soltanto i tiri e le scelte del
// giocatore sono simulati, selezione e portata vengono dalla griglia.
const code = await bundle('session.mjs',{format:'esm',trace:true});
const { createSimulator, scenario, readScenario } = await import('data:text/javascript;base64,' +
  Buffer.from(code).toString('base64')).catch(error => { throw Error(error.message.slice(0,300)); });
const engine = createSimulator(JSON.parse(pinned('manifest.json')));
const example = id => examples.find(s => s.id === id);
const calls = (result,op) => result.events.filter(e => e.type === 'call' && (!op || e.op === op));
const at = (x,y) => moveToken(initialBoard(),'t2',{x,y});
const points = board => board.tokens.map(({x,y}) => ({x,y}));
async function run(sim,source,decide) {
  const result = await sim.run(source,{mode:decide ? 'guided' : 'auto',decide});
  assert.equal(result.status,'done',result.error);
  return result;
}
async function replay(sim,source,result) {
  const saved = readScenario(JSON.parse(JSON.stringify({...source,...result.answers})));
  const repeated = await run(sim,saved);
  assert.deepEqual(repeated.value,result.value);
  assert.deepEqual(repeated.events,result.events);
}

test('Pugno usa la distanza misurata anche in diagonale e si ferma prima dei dadi fuori portata',async () => {
  const sample = localExamples.find(s => s.entry === 'esempio.pugno');
  const sim = createSimulator(sample.manifest);
  const plan = board => scenario({id:sample.entry,draft:sample.manifest,...sample.trial,map:{board}});
  const allowed = plan(at(5,3));
  const hit = await run(sim,allowed);
  const check = calls(hit,'range.check')[0];
  assert.equal(check.subject.distance,10);
  assert.equal(check.measured,true);
  assert.equal(check.result,true);
  assert.deepEqual(hit.value,{danni:18,benedizione:true});
  assert.equal(calls(hit,'damage.apply')[0].subject.id,'t2');
  assert.equal(calls(hit,'effect.apply')[0].subject.id,'t1');
  await replay(sim,allowed,hit);

  const distant = plan(at(6,2));
  assert.equal(distant.replies['range.check'][0],true);
  const stopped = await run(sim,distant);
  assert.equal(stopped.value,false);
  assert.deepEqual(calls(stopped).map(e => [e.op,e.subject.distance,e.result]),[['range.check',15,false]]);
});

test('Flash of Genius ricalcola la portata dopo lo spostamento e ripete la prova senza spendere la reazione',async () => {
  const source = scenario({...example('gear.flash'),map:{board:at(9,5)}});
  const base = await run(engine,source);
  assert.equal(calls(base,'roll.add')[0].args.value,4);
  const shifted = points(at(10,5));
  const moved = await run(engine,source,(q,onMove) => {
    assert.equal(q.op,'reaction.offer');
    onMove(shifted);
    return true;
  });
  assert.deepEqual(calls(moved).map(e => e.op),['token.within','reaction.offer','token.within']);
  assert.deepEqual(calls(moved,'token.within').map(e => [e.subject.distance,e.result]),[[30,true],[35,false]]);
  assert.deepEqual(moved.answers.map.moves,[{n:1,points:shifted}]);
  assert.deepEqual(moved.answers.map.board,at(9,5));
  const frames = storyOf(moved.events,source.map.board);
  assert.deepEqual(frames.map(f => f.points[1].x),[9,10,10]);
  await replay(engine,source,moved);
});

test('Fireball applica un totale comune alle sole pedine del cerchio e conserva gli esiti per identificativo',async () => {
  const board = {...initialBoard(),shape:'circle',size:20};
  const source = scenario({...example('standard.spell.2024.fireball'),map:{board}});
  const result = await run(engine,source,q => {
    assert.equal(q.kind,'area-roll');
    assert.deepEqual(q.targets.map(t => t.id),['t2','t3','t4']);
    assert.equal(q.args.number,10);
    assert.equal(q.args.dc,16);
    return {total:29,saves:{t3:true,t4:false,t2:true}};
  });
  const event = calls(result,'roll.saveDamage')[0];
  assert.equal(event.result,undefined);
  assert.equal(event.area.total,29);
  const frames = storyOf(result.events,board);
  assert.deepEqual(frames.map(f=>f.tags.map(t=>[t.id,t.text])),[
    [],[['t2','14 danni']],[['t2','14 danni'],['t3','14 danni']],
    [['t2','14 danni'],['t3','14 danni'],['t4','29 danni']]
  ]);
  assert.deepEqual(event.area.outcomes.map(t => [t.id,t.success,t.damage]),[
    ['t2',true,14],['t3',true,14],['t4',false,29]
  ]);
  await replay(engine,source,result);
  const empty = {...board,aim:{x:15,y:0},size:5};
  const missed = await run(engine,scenario({...source,map:{board:empty}}),() => assert.fail('Nessuna salvezza attesa'));
  assert.deepEqual(calls(missed,'roll.saveDamage')[0].area.outcomes,[]);
});

test('Burning Hands esegue il programma figlio per ciascuna delle due pedine nel cono con salvezze indipendenti',async () => {
  const board = moveToken({...initialBoard(),shape:'cone',size:15},'t3',{x:5,y:4});
  const source = scenario({id:'native.burning-hands',input:{nativeHandled:false,level:1,dc:15},map:{board}});
  const result = await run(engine,source,q => {
    if (q.op === 'dice.roll') return 13;
    assert.equal(q.op,'save.roll');
    assert.equal(q.args.dc,15);
    return q.subject.id === 't3';
  });
  assert.equal(calls(result,'dice.roll').length,1);
  assert.deepEqual(result.answers.iterations['target.each'],[[{tokenId:'t2'},{tokenId:'t3'}]]);
  assert.deepEqual(calls(result,'save.roll').map(e => [e.subject.id,e.result]),[['t2',false],['t3',true]]);
  assert.deepEqual(calls(result,'damage.apply').map(e => [e.subject.id,e.args.amount,e.args.multiplier]),
    [['t2',13,1],['t3',13,0.5]]);
  assert.deepEqual(storyOf(result.events,board).at(-1).tags.map(t=>[t.id,t.text]),
    [['t2','13 danni'],['t3','6 danni']]);
  await replay(engine,source,result);
});

test('la mappa riconosce le distanze nelle regole figlie e rispetta i gruppi espliciti',() => {
  const child = {steps:[{op:'range.check',args:{feet:15}}]};
  const rule = {steps:[{op:'program.run',args:{program:'child'}},{op:'target.each',args:{program:'child',group:'party'}}]};
  const lookup = id=>id==='child'?child:undefined;
  assert.equal(mapProfile(rule,lookup).range,15);
  assert.equal(mapProfile(rule,lookup).multi,false);
  delete rule.steps[1].args.group;
  assert.equal(mapProfile(rule,lookup).multi,true);
});

test('Lightning Lure verifica la distanza reale dopo una salvezza riuscita anche senza portata preimpostata',async () => {
  for (const [board,feet,negated] of [[at(4,4),5,false],[at(5,3),10,true]]) {
    const source = scenario({id:'legacy.lightning-lure',input:{failed:false},map:{board}});
    const runResult = await run(engine,source);
    assert.equal(calls(runResult,'target.distance')[0].result,feet);
    assert.equal(calls(runResult,'damage.negate').length > 0,negated);
  }
});

test('importazione scarta cronologie esterne e rifiuta posizioni sovrapposte, movimenti fuori ordine ed esiti non validi',() => {
  const board = initialBoard();
  const source = scenario({...example('gear.flash'),map:{board}});
  const move = {n:1,points:points(board)};
  const restore = extras => readScenario({...source,map:{board,...extras}});
  assert.deepEqual(restore({outcomes:[{damage:99}]}).map,{board});
  assert.throws(() => restore({moves:[move,move]}));
  assert.throws(() => restore({moves:[{n:1,points:move.points.slice(1)}]}));
  assert.throws(() => restore({moves:[{n:1,points:board.tokens.map(() => ({x:1,y:1}))}]}));
  assert.throws(() => restore({rolls:[{total:-3,saves:{t2:false}}]}));
  assert.throws(() => restore({board:{...board,selected:['unknown']}}));
});
