import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStreakCounter, validateArgs } from '../../assets/js/shared/khuzoe-blocks/index.mjs';
import { createStep, projectFrom, simulation } from '../../assets/js/shared/khuzoe-blocks/editor/model.mjs';
import { checkPortable, makeRequest } from '../../assets/js/shared/khuzoe-blocks/editor/astra-contract.mjs';
import { localExamples } from '../../assets/js/shared/khuzoe-blocks/local-examples.mjs';

const sample = localExamples.find(p => p.entry === 'esempio.pugno');
test('serie parametrica su tre colpi, eventi ripetuti e identificativi distinti',() => {
  const count = createStreakCounter();
  const use = (event,hit=true,who={}) => count({family:'melee',threshold:3,hit},
    {attacker:'a',target:'t',turn:'1',event,...who});
  assert.equal(use('1'),false);
  assert.equal(use('1',false),false);
  assert.equal(use('2'),false);
  assert.equal(use('3',true,{attacker:'b'}),false);
  assert.equal(use('3'),true);
  assert.equal(use('3'),false);
  assert.equal(use('4'),false);
  assert.equal(use('5',false),false);
  assert.equal(use('6'),false);
  assert.equal(use('7'),false);
  assert.equal(use('8'),true);
  assert.throws(() => use(' ',true),/event/);
  assert.throws(() => use('9',null),/booleano/);
  assert.throws(() => use('9',true,{turn:''}),/turn/);
});

test('nuovo blocco collegato al tiro precedente o a input.hit, mai a un risultato futuro',() => {
  const rule = {id:'custom.mischia',steps:[{op:'attack.roll',as:'tiro'}]};
  const make = index => createStep(rule,'counter.streak',() => null,undefined,index);
  const step = make(1);
  assert.equal(step.args.hit.$ref,'tiro.hit');
  assert.equal(make(0).args.hit.$ref,'input.hit');
  assert.equal(step.args.family,rule.id);
  assert.equal(step.args.threshold,2);
  assert.throws(() => validateArgs('counter.streak',{...step.args,threshold:1,hit:true}),/minimo/);
  assert.throws(() => validateArgs('counter.streak',{...step.args,family:' ',hit:true}),/formato/);
});

test('nessun risultato della serie pilotabile dalle risposte o da uno storico malformato',() => {
  const p = projectFrom(sample);
  p.trial.replies['counter.streak'] = [true];
  assert.throws(() => simulation(p),/risposte preimpostate/);
  delete p.trial.replies['counter.streak'];
  for (const sequence of [null, {previous:[{hit:'true'}]}, {turn:1}, {previous:[{}]},
    {previous:[{hit:true,event:''}]}, {previous:Array(257).fill({hit:true})}]) {
    p.trial.input.sequence = sequence;
    assert.throws(() => simulation(p),/counter.streak/);
  }
});

test('Astra rileva una guardia prematura e l’evento che esclude i mancati',() => {
  const request = makeRequest({mode:'create',instruction:'Due colpi di fila'});
  const answer = {status:'proposal',title:sample.title,summary:'Serie',notes:[],rules:structuredClone(sample.manifest.rules),trial:null};
  const rule = answer.rules[0];
  const i = rule.steps.findIndex(s => s.op === 'counter.streak');
  const step = rule.steps[i];
  step.when = step.args.hit;
  assert.throws(() => checkPortable(answer,request),/mancati/);
  delete step.when;
  [rule.steps[i],rule.steps[i+1]] = [rule.steps[i+1],step];
  assert.throws(() => checkPortable(answer,request),/mancati/);
  rule.on = 'attack.hit';
  rule.steps = [step];
  step.args.hit = {$ref:'input.hit'};
  assert.throws(() => checkPortable(answer,request),/mancati/);
});
