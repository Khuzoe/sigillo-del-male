import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { catalog, checkManifest } from '../../assets/js/shared/khuzoe-blocks/index.mjs';
import { calc, ref } from '../../assets/js/shared/khuzoe-blocks/runtime/core.mjs';
import { compose } from '../../assets/js/shared/khuzoe-blocks/runtime/compose.mjs';
import { examples } from '../../assets/js/shared/khuzoe-blocks/simulator/examples.mjs';
import { initialValue } from '../../assets/js/shared/khuzoe-blocks/editor/values.mjs';
import {
  changeShape, createStep, description, duplicateProject, emptyProject, errorsFor, makeHistory,
  projectFrom, readProject, refsFor, renameResult, renameRule, reorder, shapes, simulation,
  subset, unique, validId, validVariable, exportManifest
} from '../../assets/js/shared/khuzoe-blocks/editor/model.mjs';

const file = new URL('../../output/khuzoe-blocks/' + catalog.moduleVersion + '/manifest.json',import.meta.url);
const {rules} = JSON.parse(readFileSync(file,'utf8'));
const library = new Map(rules.map(rule => [rule.id,rule]));

test('il manifesto esportato apre la regola scelta senza riordinare la bozza', () => {
  const original = ['first','selected','last'].map(id => ({id,on:'use',steps:[{op:'return',args:{value:true}}]}));
  const p = projectFrom({entry:'selected',title:'Prova',manifest:{version:1,rules:original}});
  const exported = exportManifest(p);
  assert.deepEqual(exported.rules.map(r => r.id),['selected','first','last']);
  assert.deepEqual(original,p.manifest.rules);
});
const project = (entry,trial) => projectFrom({entry,title:entry,manifest:subset(library,entry),trial});
const draft = (...steps) => {
  const p = emptyProject('Nuova prova','test','use');
  p.manifest.rules[0].steps = steps;
  return p;
};
const result = value => ({op:'return',args:{value}});
const set = (as,value) => ({op:'set',as,args:{value}});

test('ogni programma SDK si apre come bozza autonoma e arriva al simulatore con le sue dipendenze', () => {
  assert.equal(library.size,7228);
  let largest = 0;
  let total = 0;
  // Indice indipendente dei programmi raggiungibili, inclusi quelli differiti.
  const calls = new Map(rules.map(rule => [rule.id,rule.steps.flatMap(({args}) => [
    ...(args?.program ? [args.program] : []), ...(args?.programs ?? [])
  ])]));
  for (const id of library.keys()) {
    const source = project(id);
    const opened = readProject(source);
    const plan = simulation(opened);
    assert.equal(plan.id,id);
    assert.equal(plan.draft.rules[0].id,id);
    assert.notEqual(opened.manifest.rules[0],library.get(id));
    const seen = new Set();
    function visit(key) {
      if (seen.has(key)) return;
      seen.add(key);
      for (const target of calls.get(key)) visit(target);
    }
    visit(id);
    assert.equal(plan.draft.rules.length,seen.size,id);
    assert.deepEqual(new Set(plan.draft.rules.map(rule => rule.id)),seen,id);
    largest = Math.max(largest,seen.size);
    total += seen.size;
  }
  assert.equal(largest,168);
  assert.equal(total,56887);
});

test('il manifesto esportato ricompila esempi, varianti, compensazioni e i tre grafi da 168 programmi', () => {
  for (const sample of [...examples,{id:'spell.alter-self'},{id:'effects.decode'},
    ...[302,306,560].map(n => ({id:'recipe.use.subclass.' + n}))]) {
    const p = readProject(JSON.parse(JSON.stringify(project(sample.id,sample))));
    const plan = simulation(p);
    const info = checkManifest(plan.draft);
    assert.equal(info.describe(p.entry).on,library.get(p.entry).on);
    assert.equal(info.programs,p.manifest.rules.length);
    assert.deepEqual(plan.input,sample.input ?? {});
    assert.deepEqual(plan.replies,sample.replies ?? {});
    if (/^recipe\.use\.subclass\.(302|306|560)$/.test(sample.id)) assert.equal(info.programs,168);
  }
  assert.throws(() => subset(library,'mancante'));
});

test('il cambio di firma conserva i valori comuni e rimuove i campi non più necessari', () => {
  const p = draft();
  assert.equal(errorsFor(p)[0].index,-1);
  const rule = p.manifest.rules[0];
  const roll = createStep(rule,'dice.roll',initialValue,['formula','label']);
  assert.equal(roll.args.formula,'1d6');
  assert.equal(roll.as,'diceRoll');
  rule.steps.push(roll);
  assert.equal(createStep(rule,'dice.roll',initialValue).as,'diceRoll2');
  roll.args.label = 'Danno';
  changeShape(roll,['count','label','sides'],initialValue);
  assert.deepEqual(roll.args,{label:'Danno',count:0,sides:2});
  assert.equal(roll.as,'diceRoll');
  assert.throws(() => changeShape(roll,['formula','sides'],initialValue));
  assert.deepEqual(roll.args,{label:'Danno',count:0,sides:2});
  const guard = createStep(rule,'guard',initialValue);
  assert.deepEqual(guard,{op:'guard',args:{test:true}});
  changeShape(guard,shapes('guard')[1].fields,initialValue);
  assert.equal(guard.args.test,true);
  assert(Object.hasOwn(guard.args,'otherwise'));
  const refund = {op:'resource.refund',as:'daRimuovere',args:{kind:'reaction'}};
  changeShape(refund,[],initialValue);
  assert.deepEqual(refund,{op:'resource.refund',args:{}});
  assert.deepEqual(errorsFor(p),[]);
});

test('i collegamenti rispettano l’ordine e la rinomina aggiorna riferimenti, condizioni e rami annidati', () => {
  const p = draft(
    {op:'movement.request',args:{maximum:3,sides:6,step:10},as:'move'},
    set('movement',ref('input.move')),
    {...result(calc('if',ref('move.skip'),0,ref('move.dice'))),when:ref('move.feet')},
    result({x:[ref('move'),ref('movement'),ref('input.move')]})
  );
  const rule = p.manifest.rules[0];
  assert.deepEqual(refsFor(rule,0,{rank:1}),['input.rank','input.move']);
  assert.deepEqual(refsFor(rule,1),['input.move','move','move.dice','move.feet','move.skip']);
  assert.throws(() => renameResult(rule,0,'input'));
  assert.throws(() => renameResult(rule,0,'movement'));
  renameResult(rule,0,'passo');
  assert.equal(rule.steps[2].when.$ref,'passo.feet');
  assert.deepEqual(rule.steps[2].args.value,calc('if',ref('passo.skip'),0,ref('passo.dice')));
  assert.deepEqual(rule.steps[3].args.value.x,[ref('passo'),ref('movement'),ref('input.move')]);
  assert.deepEqual(errorsFor(p),[]);
  assert.equal(reorder(rule,'move',0,3),3);
  assert(errorsFor(p).some(e => e.id === 'test' && e.index === 1 && e.message.includes('passo.feet')));
  assert.equal(reorder(rule,'move',3,0),0);
  assert.deepEqual(errorsFor(p),[]);
});

test('ramificazioni eseguibili, guardia con alternativa, spostamento, duplicazione e cancellazione di blocchi', () => {
  const p = draft(
    {op:'guard',args:{test:ref('input.ready'),otherwise:'chiuso'}},
    set('danno',6),
    {...result(calc('mul',ref('danno'),2)),when:ref('input.critical')},
    result(ref('danno'))
  );
  assert.deepEqual(errorsFor(p),[]);
  const engine = compose(simulation(p).draft);
  assert.equal(engine.evaluate('test',{ready:false}),'chiuso');
  assert.equal(engine.evaluate('test',{ready:true,critical:true}),12);
  assert.equal(engine.evaluate('test',{ready:true,critical:false}),6);
  const rule = p.manifest.rules[0];
  assert.equal(reorder(rule,'duplicate',1),2);
  assert.equal(rule.steps[2].as,'danno2');
  rule.steps[2].args.value = 42;
  assert.equal(rule.steps[1].args.value,6);
  assert.equal(reorder(rule,'up',2),1);
  assert.equal(reorder(rule,'down',1),2);
  assert.equal(reorder(rule,'remove',2),2);
  assert.equal(reorder(rule,'up',0),0);
  assert.equal(reorder(rule,'down',3),3);
  assert.throws(() => reorder(rule,'duplicate',-1));
  assert.deepEqual(errorsFor(p),[]);
  reorder(rule,'remove',1);
  assert(errorsFor(p).some(e => e.index === 1 && e.message.includes('danno')));
});

test('la copia della bozza è indipendente e le rinomine raggiungono i richiami diretti e differiti', () => {
  const source = project('spell.alter-self',{input:{level:2}});
  const copy = duplicateProject(source);
  assert.notEqual(copy.title,source.title);
  assert.notEqual(copy.entry,source.entry);
  assert.equal(copy.manifest.rules[0].id,copy.entry);
  copy.trial.input.level = 4;
  assert.equal(source.trial.input.level,2);
  const commands = p => p.manifest.rules[0].steps.find(s => s.op === 'action.publish').args.programs;
  const before = commands(source)[0];
  renameRule(copy,before,'altro.ramo');
  assert.equal(commands(copy)[0],'altro.ramo');
  assert.equal(commands(source)[0],before);
  assert.deepEqual(errorsFor(copy),[]);
  assert.throws(() => renameRule(copy,'altro.ramo',copy.entry));
  const usage = project('recipe.use.subclass.31');
  const step = usage.manifest.rules[0].steps.find(s => s.op === 'program.run');
  renameRule(usage,step.args.program,'prepara');
  assert.equal(step.args.program,'prepara');
  assert.deepEqual(errorsFor(usage),[]);
});

test('validazione di bozza, versione, riferimenti, transazioni e importazione di dati estranei', () => {
  for (const id of ['','9id','A','a..b','a.prototype','a.constructor','a.__proto__','a'.repeat(161)]) assert(!validId(id));
  for (const name of [undefined,null,true,false,42,'','9id','input','constructor','prototype','__proto__','id.con.punti','a'.repeat(65)]) assert(!validVariable(name));
  const long = 'a'.repeat(64);
  assert.equal(unique(long,new Set([long])),long.slice(0,63) + '2');
  assert.throws(() => emptyProject(' ','prova','use'));
  const p = draft(result(1));
  for (const invalid of [{sdk:'altro'},{contracts:'altro'},{format:'altro'},{entry:'mancante'},
    {manifest:{version:0,rules:[]}},{manifest:{version:1,rules:[...p.manifest.rules,...p.manifest.rules]}},
    {trial:[]}, {trial:{input:[]}}, {trial:{replies:{'non.esiste':[true]}}}]) assert.throws(() => readProject({...p,...invalid}));
  assert.throws(() => readProject(draft({op:'script.execute'})));
  assert.throws(() => readProject(draft({op:'dice.roll',args:{count:2}})));
  assert.throws(() => readProject(draft({op:'guard',args:{oops:1}})));
  assert.throws(() => readProject(draft({op:'set',as:'x',args:{value:1,extra:true}})));
  assert.throws(() => readProject(draft({op:'return',args:null})));
  assert.throws(() => readProject(draft({op:'resource.refund',args:[]})));
  assert.throws(() => readProject(draft({op:'resource.refund',as:null})));
  assert.throws(() => readProject(draft({...result(1),unknown:'code'})));
  assert.deepEqual(description('guard',['test','otherwise']).fields,['test','otherwise']);
  assert.throws(() => readProject({...p,get nome(){ assert.fail('Lettura di una proprietà con getter'); }}),TypeError);
  const bad = draft({op:'token.within',args:{feet:-4},as:'near'},result(ref('near')));
  assert.equal(errorsFor(bad)[0].index,0);
  assert.equal(errorsFor(draft({op:'flow.commit',commit:true,args:{}})).length,1);
  assert(errorsFor(draft({op:'program.run',args:{program:'test',input:{}}})).length);
  assert.equal(errorsFor(draft(...Array.from({length:129},() => result(1))))[0].index,-1);
});

test('annulla, ripristina e nuovi rami della cronologia mantengono le copie, con limite di 40 passi', () => {
  const original = draft(result(0));
  const history = makeHistory(original);
  assert(!history.canUndo && !history.canRedo);
  assert.equal(history.change(() => {}),false);
  assert.throws(() => history.change(p => { p.title = 'fallita'; throw Error('errore'); }));
  assert(!history.canUndo);
  assert.equal(history.change(p => { p.manifest.rules[0].steps[0].args.value = 1; }),true);
  assert.equal(original.manifest.rules[0].steps[0].args.value,0);
  history.undo();
  assert(history.canRedo && !history.canUndo);
  history.redo();
  assert.equal(history.value.manifest.rules[0].steps[0].args.value,1);
  history.undo();
  for (let i=1;i<=45;i++) history.change(p => { p.title = String(i); });
  assert.equal(history.canRedo,false);
  for (let i=0;i<42;i++) history.undo();
  assert.equal(history.value.title,'5');
  assert(!history.canUndo);
  history.redo();
  assert.equal(history.value.title,'6');
});
