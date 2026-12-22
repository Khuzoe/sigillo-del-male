import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { bundle, sdk } from './bundle.mjs';
import * as original from '../../assets/js/shared/khuzoe-blocks/simulator/session.mjs';
import { examples } from '../../assets/js/shared/khuzoe-blocks/simulator/examples.mjs';

const manifest = JSON.parse(readFileSync(resolve(sdk,'manifest.json'),'utf8'));
const code = await bundle('session.mjs',{format:'esm',trace:true});
const observed = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))
  .catch(error => { throw Error(error.message.slice(0,300)); });
const engine = observed.createSimulator(manifest);
const baseline = original.createSimulator(manifest);
const { scenario, readScenario, LIMITS } = observed;
const clone = data => JSON.parse(JSON.stringify(data));
const example = id => examples.find(entry => entry.id === id);
const plan = (id,replies = {},input = {}) => {
  const data = example(id);
  return scenario({id,input:{...data.input,...input},replies:{...data.replies,...replies}});
};
const calls = run => run.events.filter(event => event.type === 'call');
const names = run => calls(run).map(call => call.op);
const plain = run => calls(run).map(({op,n,args,result}) => ({op,n,args,result}));
function done(run) {
  assert.equal(run.status,'done',run.error);
  return run;
}
async function replay(sim, source, first) {
  const data = clone({...source,...first.answers,events:[{op:'ignore.this'}]});
  const imported = readScenario(data);
  assert.equal(Object.hasOwn(imported,'events'),false);
  const second = done(await sim.run(imported,{mode:'auto'}));
  assert.deepEqual(second.value,first.value);
  assert.deepEqual(names(second),names(first));
  return second;
}

test('i 13 scenari producono gli stessi risultati e le stesse chiamate con e senza osservatore', async () => {
  assert.equal(new Set(examples.map(e => e.id)).size,13);
  for (const data of examples) {
    const recorded = [];
    const source = scenario(data);
    const clean = done(await baseline.run(original.scenario(data),{mode:'auto'}));
    const traced = done(await engine.run(source,{mode:'auto',emit:event => recorded.push(event)}));
    assert.deepEqual(clean.value,data.expected,data.id);
    assert.deepEqual(traced.value,clean.value,data.id);
    assert.deepEqual(plain(traced),plain(clean),data.id);
    assert.deepEqual(recorded,traced.events,data.id);
    assert.deepEqual(clone(traced.answers.replies),data.replies,data.id);
    assert(traced.steps > 0,data.id);
    const repeated = await replay(engine,source,traced);
    assert.deepEqual(repeated.events,traced.events,data.id);
  }
});

test('modalità guidata, risposta del possessore e seconda verifica della portata', async () => {
  const questions = [];
  const source = plan('gear.flash');
  const declined = done(await engine.run(source,{mode:'guided',decide:q => {
    questions.push(q);
    return false;
  }}));
  assert.deepEqual(questions.map(q => q.op),['reaction.offer']);
  assert.equal(questions[0].suggested,true);
  assert.equal(questions[0].args.bonus,4);
  assert.deepEqual(names(declined),['token.within','reaction.offer']);
  assert.equal(declined.events.at(-1).passed,false);
  assert.equal(declined.events.at(-1).step,5);
  await replay(engine,source,declined);
  const outOfRange = done(await engine.run(plan('gear.flash',{'token.within':[true,false]}),{mode:'auto'}));
  assert.deepEqual(names(outOfRange),['token.within','reaction.offer','token.within']);
  const noUses = done(await engine.run(plan('gear.flash',{}, {uses:0}),{mode:'auto'}));
  assert.deepEqual(names(noUses),[]);
  assert.equal(noUses.steps,1);
  const absent = done(await engine.run(plan('response.recipient',{}, {assignedOnline:[]})));
  assert.equal(absent.value,null);
  assert.deepEqual(names(absent),[]);
});

test('passo per passo, Heat Metal salta il tiro se il bersaglio lascia cadere l’oggetto', async () => {
  const source = plan('ongoing.heat.contact');
  const questions = [];
  const dropped = done(await engine.run(source,{mode:'step',decide:q => {
    questions.push(q);
    return q.op === 'choice.pick' ? 'drop' : q.suggested;
  }}));
  assert.equal(dropped.value,false);
  assert.equal(questions[0].args.owner,'target');
  assert.deepEqual(questions.map(q => q.op),['choice.pick','effect.remove','notice.show']);
  assert.equal(questions[1].needsReply,false);
  assert.deepEqual(dropped.events.filter(e => e.skip).map(e => e.op),['save.roll','effect.apply']);
  assert.deepEqual(clone(dropped.answers.replies),{'choice.pick':['drop']});
  await replay(engine,source,dropped);
  const armor = done(await engine.run(plan(source.id,{'choice.pick':['unable'],'save.roll':[false]}),{mode:'auto'}));
  assert.equal(armor.value,true);
  assert.equal(calls(armor).at(-1).args.kind,'heat-metal-held');
});

test('Blade Flourish gratuito, movimento dichiarato e limite dei dadi', async () => {
  const free = done(await engine.run(plan('combat.flourish',{'choice.pick':['defensive','free']}),{mode:'auto'}));
  assert.deepEqual(free.value,{style:'defensive',formula:'1d6',paid:false});
  assert(!names(free).includes('resource.reserve'));
  const push = done(await engine.run(plan('combat.flourish.result'),{mode:'auto'}));
  assert.equal(calls(push).at(-1).args.feet,11);
  for (const [feet,dice] of [[9,0],[35,3],[100,7]]) {
    const run = done(await engine.run(plan('party.stride-hit',{'movement.request':[{feet}]}),{mode:'auto'}));
    assert.equal(run.value,dice > 0);
    assert.equal(calls(run).find(e => e.op === 'damage.addDice')?.args.count ?? 0,dice);
    assert.equal(names(run).includes('turn.mark'),dice > 0);
  }
});

test('la prenotazione è confermata, rifiutata o rimborsata una sola volta', async () => {
  const id = 'recipe.use.subclass.31';
  const rejected = done(await engine.run(plan(id),{mode:'auto'}));
  const refund = calls(rejected).filter(e => e.refund);
  assert.equal(refund.length,1);
  assert.equal(refund[0].op,'resource.refund');
  assert.equal(refund[0].program,'recipe.prepare.subclass.31.1');
  assert.deepEqual(refund[0].args,{pool:'self',amount:1});
  assert.deepEqual(refund[0].args,calls(rejected).find(e => e.rollback)?.args);
  assert.equal(rejected.value,false);
  const denied = done(await engine.run(plan(id,{'resource.pay':[false]}),{mode:'auto'}));
  assert.equal(names(denied).at(-1),'resource.pay');
  const accepted = done(await engine.run(plan(id,{'flow.commit':[true],'flow.active':Array(5).fill(true)}),{mode:'auto'}));
  assert.equal(accepted.value,true);
  assert.equal(names(accepted).at(-1),'effect.grant');
  assert(!names(accepted).includes('resource.refund'));
});

test('interruzione e risposta non valida dopo il pagamento conservano il rimborso', async () => {
  const source = plan('recipe.use.subclass.31');
  const control = new AbortController();
  const prompted = [];
  const stopped = await engine.run(source,{mode:'step',signal:control.signal,decide:q => {
    prompted.push(q.op);
    if (q.op === 'flow.commit') control.abort();
    return q.suggested;
  }});
  assert.equal(stopped.status,'stopped');
  assert.equal(prompted.at(-1),'flow.commit');
  assert.equal(calls(stopped).at(-1).refund,true);
  assert.equal(names(stopped).filter(op => op === 'resource.refund').length,1);
  const invalid = await engine.run(source,{mode:'guided',decide:() => 'sì'});
  assert.equal(invalid.status,'error');
  assert.match(invalid.error,/flow\.commit/);
  assert.equal(calls(invalid).at(-1).refund,true);
  const before = await engine.run(source,{mode:'auto',signal:AbortSignal.abort()});
  assert.equal(before.status,'stopped');
  assert.equal(before.events.length,0);
});

test('verifica dei contratti sulle risposte e sugli argomenti risolti', async () => {
  const missing = await engine.run(plan('gear.flash',{'reaction.offer':[]}),{mode:'auto'});
  assert.equal(missing.status,'error');
  assert.match(missing.error,/reaction\.offer/);
  assert.deepEqual(names(missing),['token.within']);
  const wrong = await engine.run(plan('gear.flash',{'reaction.offer':['slot']}),{mode:'auto'});
  assert.equal(wrong.status,'error');
  assert.match(wrong.error,/boolean/);
  assert(!names(wrong).includes('resource.reserve'));
  const run = await engine.run(plan('standard.spell.2024.fireball',{}, {dc:'segreta'}),{mode:'auto'});
  assert.equal(run.status,'error');
  assert.match(run.error,/roll\.saveDamage.*dc/);
  assert.deepEqual(names(run),[]);
});

test('importazione vincolata alla versione e a dati JSON, con limiti di dimensione', () => {
  const source = plan('gear.flash');
  for (const extra of [{sdk:'altro'},{contracts:'altro'},{format:'altro'},{input:[]},
    {replies:{'reaction.offer':true}},{replies:{'world.update':[true]}},
    {iterations:{'target.each':[[null]]}},{iterations:{'target.each':[Array(LIMITS.rows + 1).fill({})]}},
    {draft:{version:1,rules:Array(LIMITS.draftRules + 1).fill({})}},
    {input:{extra:Array(20).fill('a'.repeat(50000))}},{input:{n:NaN}},{input:{callback:()=>true}}])
    assert.throws(() => readScenario({...source,...extra}));
  let touched = false;
  assert.throws(() => readScenario({...source,input:{get n() {touched = true; return 7;}}}));
  assert.equal(touched,false);
  assert.throws(() => observed.createSimulator({version:1,rules:[{id:'demo',on:'use',steps:[{op:'world.update'}]}]}));
  assert.throws(() => observed.createSimulator({version:1,rules:[{id:'demo',on:'use',
    steps:[{op:'program.run',args:{program:'demo',input:{}}}]}]}));
});

test('bozza con destinatari multipli, valori dei figli e riproduzione senza nuove domande', async () => {
  const draft = {version:1,rules:[
    {id:'demo',on:'use',steps:[
      {op:'target.each',args:{program:'demo.child',input:{bonus:2}},as:'totals'},
      {op:'return',args:{value:{$ref:'totals'}}}
    ]},
    {id:'demo.child',on:'hit',steps:[
      {op:'return',args:{value:{$calc:'add',args:[{$ref:'input.amount'},{$ref:'input.bonus'}]}}}
    ]}
  ]};
  const sim = observed.createSimulator(draft);
  const source = scenario({id:'demo',draft});
  const questions = [];
  const run = done(await sim.run(source,{mode:'guided',decide:q => {
    questions.push(q.kind);
    return q.kind === 'rows' ? [{amount:1},{amount:7}] : q.children;
  }}));
  assert.equal(questions[0],'rows');
  assert.equal(questions.length,2);
  assert.deepEqual(run.value,[3,9]);
  assert.deepEqual(run.events.filter(e => e.program === 'demo.child').map(e => e.value),[3,9]);
  assert.equal(run.events.find(e => e.type === 'iteration').count,2);
  assert.deepEqual((await replay(sim,source,run)).events,run.events);
});

test('replay con due chiamate della stessa operazione quando solo la seconda legge il risultato', async () => {
  const draft = {version:1,rules:[{id:'demo',on:'use',steps:[
    {op:'roll.add',args:{amount:1}},
    {op:'roll.add',args:{value:2},as:'ok'},
    {op:'return',args:{value:{$ref:'ok'}}}
  ]}]};
  const sim = observed.createSimulator(draft);
  const source = scenario({id:'demo',draft});
  const run = done(await sim.run(source,{mode:'guided',decide:() => true}));
  assert.equal(run.value,true);
  await replay(sim,source,run);
});
