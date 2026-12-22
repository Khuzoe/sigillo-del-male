import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultAreaRoll, formula, readAreaRoll, resolveAreaRoll } from '../../assets/js/shared/khuzoe-blocks/simulator/area-roll.mjs';
import { affected, initialBoard } from '../../assets/js/shared/khuzoe-blocks/simulator/geometry.mjs';

const args = {number:10,faces:6,bonus:0,save:'dex',dc:16,type:'fire',half:true,
  recipients:{selection:'targets',ifEmpty:'none',distinct:true}};
const targets = affected({...initialBoard(),shape:'circle',size:20});

test('la prova automatica tira una volta per tutta l’area e distingue le salvezze per pedina',() => {
  const answer = defaultAreaRoll(args,targets);
  assert.deepEqual(answer,{total:35,saves:{t2:false,t3:true,t4:false}});
  const outcomes = resolveAreaRoll(args,[...targets].reverse(),answer);
  assert.deepEqual(outcomes,[
    {id:'t4',name:'Ran’Dra',success:false,damage:35},
    {id:'t3',name:'Velkarya',success:true,damage:17},
    {id:'t2',name:'Theldarion',success:false,damage:35}
  ]);
  assert.deepEqual(defaultAreaRoll(args,targets),answer);
  assert.deepEqual(resolveAreaRoll(args,[],{total:0,saves:{}}),[]);
});

test('salvezza completa, danno deciso a mano, bonus e arrotondamento per difetto',() => {
  const values = {...args,half:false,number:3,bonus:4};
  assert.equal(formula(values),'3d6+4');
  assert.equal(formula({...values,bonus:-1}),'3d6-1');
  assert.equal(formula(args),'10d6');
  const answer = defaultAreaRoll(values,targets);
  assert.equal(answer.total,14);
  const copy = readAreaRoll(answer);
  copy.saves.t2 = true;
  copy.total = 11;
  assert.equal(answer.saves.t2,false);
  assert.deepEqual(resolveAreaRoll(values,targets,copy).map(t => t.damage),[0,0,11]);
  assert.equal(defaultAreaRoll({...values,bonus:-18},targets).total,0);
});

test('una risposta non può passare a una selezione diversa o ripetere una pedina',() => {
  const answer = defaultAreaRoll(args,targets);
  const mismatched = {total:35,saves:{t1:true,t2:true,t3:true}};
  assert.throws(() => resolveAreaRoll(args,targets,mismatched));
  assert.throws(() => resolveAreaRoll(args,targets.slice(1),answer));
  assert.throws(() => resolveAreaRoll(args,targets,{total:35,saves:{}}));
  assert.throws(() => defaultAreaRoll(args,[targets[0],targets[0]]));
});

test('il tiro respinge risposte non valide, chiavi riservate, dadi o totali fuori limite',() => {
  const tooMany = Object.fromEntries(Array.from({length:11},(_,i) => ['t'+i,true]));
  for (const saves of [null,[],tooMany,{t1:'true'},{'t2.t3':true},{constructor:false},
    JSON.parse('{"__proto__":true}'),{[Symbol('t1')]:true}])
    assert.throws(() => readAreaRoll({total:6,saves}));
  for (const total of [-1,0.5,NaN,Infinity,'10',1_000_001])
    assert.throws(() => readAreaRoll({total,saves:{}}));
  for (const change of [{number:0},{number:101},{faces:1},{bonus:0.1},{faces:1e6},{half:'sì'}])
    assert.throws(() => defaultAreaRoll({...args,...change},targets));
});
