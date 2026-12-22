import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localExamples } from '../../assets/js/shared/khuzoe-blocks/local-examples.mjs';
import { checkPortable, envelope, makeRequest, previewFor } from '../../assets/js/shared/khuzoe-blocks/editor/astra-contract.mjs';
import { errorsFor, projectFrom, readProject, simulation } from '../../assets/js/shared/khuzoe-blocks/editor/model.mjs';
import { createSimulator } from '../../assets/js/shared/khuzoe-blocks/simulator/session.mjs';

const project = readProject(projectFrom(localExamples.find(p => p.entry === 'esempio.pugno')));
const engine = createSimulator(project.manifest);
const instruction = 'Pugno entro 10 piedi. Danni 2d8, 4d8 su critico con TS Forza CD 21 o prono. Al secondo colpo consecutivo dello stesso turno contro lo stesso avversario ottengo Bless.';
const normal = {hit:true,critical:false};
const miss = {hit:false,critical:false};
const events = result => result.events.filter(e => e.type === 'call');
const calls = (result,op) => events(result).filter(e => e.op === op);
const ordered = result => events(result).map(e => e.op);

async function run({sequence={},replies={}}={}) {
  const plan = structuredClone(simulation(project));
  Object.assign(plan.input.sequence,{attacker:'a',target:'t',turn:'c/1/1',event:'roll2'},sequence);
  Object.assign(plan.replies,replies);
  // Solo il simulatore conosce l'esito della serie. Nessuna risposta preimpostata.
  assert.equal(Object.hasOwn(plan.replies,'counter.streak'),false);
  const result = await engine.run(plan,{mode:'auto'});
  assert.equal(result.status,'done',result.error);
  return result;
}

test('la bozza è importabile e produce la stessa simulazione attraverso Astra',() => {
  assert.deepEqual(errorsFor(project),[]);
  const request = makeRequest({mode:'create',instruction});
  const answer = {status:'proposal',title:project.title,summary:instruction,notes:[],
    rules:project.manifest.rules,trial:project.trial};
  checkPortable(answer,request);
  const preview = previewFor(envelope(answer),request);
  assert.deepEqual(preview.project,project);
  assert.deepEqual(preview.plan,simulation(project));
});

test('secondo pugno critico, danni 4d8, TS Forza CD 21 fallito, prono e Bless solo per chi attacca',async () => {
  const result = await run();
  assert.deepEqual(ordered(result),['range.check','attack.roll','counter.streak','dice.roll',
    'damage.apply','save.roll','condition.apply','effect.apply']);
  assert.deepEqual(calls(result,'range.check')[0].args,{feet:10});
  assert.deepEqual(calls(result,'attack.roll')[0].args,{mode:'melee',spell:false});
  assert.deepEqual(calls(result,'counter.streak')[0].args,{family:'pugno',threshold:2,hit:true});
  assert.deepEqual(calls(result,'dice.roll')[0].args,{count:4,sides:8});
  assert.deepEqual(calls(result,'damage.apply')[0].args,{amount:18,type:'bludgeoning'});
  assert.deepEqual(calls(result,'save.roll')[0].args,{ability:'str',dc:21});
  assert.deepEqual(calls(result,'condition.apply')[0].args,{status:'prone'});
  assert.deepEqual(calls(result,'effect.apply')[0].args,{
    changes:[['attacks','1d4'],['allSaves','1d4']],concentration:true,seconds:60,
    recipients:{selection:'self',distinct:true}
  });
});

test('un colpo normale infligge 2d8 senza TS, il secondo concede Bless anche senza critico',async () => {
  const replies = {'attack.roll':[normal],'dice.roll':[9]};
  const first = await run({sequence:{previous:[]},replies});
  assert.deepEqual(ordered(first),['range.check','attack.roll','counter.streak','dice.roll','damage.apply']);
  assert.deepEqual(calls(first,'dice.roll')[0].args,{count:2,sides:8});
  assert.equal(calls(first,'damage.apply')[0].args.amount,9);
  const second = await run({replies});
  assert.deepEqual(ordered(second),[...ordered(first),'effect.apply']);
});

test('il TS modifica soltanto prono e accetta esiti booleani, oggetti e annullamenti',async () => {
  for (const save of [true,{success:true},null,false,{success:false}]) {
    const result = await run({replies:{'save.roll':[save]}});
    assert.equal(calls(result,'condition.apply').length,save === false || save?.success === false ? 1 : 0);
    assert.equal(calls(result,'effect.apply').length,1);
  }
  const first = await run({sequence:{previous:[]}});
  assert.equal(calls(first,'condition.apply').length,1);
  assert.equal(calls(first,'effect.apply').length,0);
});

test('fuori portata e annullamento non toccano la serie, un mancato confermato la interrompe',async () => {
  assert.deepEqual(ordered(await run({replies:{'range.check':[false]}})),['range.check']);
  for (const attack of [null,{}]) {
    const result = await run({replies:{'attack.roll':[attack]}});
    assert.deepEqual(ordered(result),['range.check','attack.roll']);
  }
  const missed = await run({replies:{'attack.roll':[miss]}});
  assert.deepEqual(ordered(missed),['range.check','attack.roll','counter.streak']);
  assert.equal(calls(missed,'counter.streak')[0].args.hit,false);
});

test('Bless scatta una volta per serie continua del medesimo attaccante, bersaglio, famiglia e turno',async () => {
  const first = {event:'r1',hit:true};
  const second = {event:'r2',hit:true};
  for (const [label,previous,benefit] of [
    ['bersaglio diverso',[{...first,target:'altro'}],false],
    ['cambio e ritorno',[first,{...second,target:'altro'}],false],
    ['attaccante diverso',[{...first,attacker:'b'}],false],
    ['altro attaccante interposto',[first,{...second,attacker:'b'}],true],
    ['famiglia diversa',[{...first,family:'spada'}],false],
    ['turno diverso',[{...first,turn:'c/1/0'}],false],
    ['round diverso',[{...first,turn:'c/0/1'}],false],
    ['mancato interposto',[first,{...second,hit:false}],false],
    ['nuova serie dopo un mancato',[{...first,hit:false},second],true],
    ['terzo successo',[first,second],false],
    ['stesso evento ripetuto',[{...first,event:'roll2'}],false],
    ['duplicato nello storico',[first,first],true]
  ]) {
    const result = await run({sequence:{previous}});
    assert.equal(calls(result,'counter.streak')[0].result,benefit,label);
    assert.equal(calls(result,'effect.apply').length,Number(benefit),label);
  }
});
