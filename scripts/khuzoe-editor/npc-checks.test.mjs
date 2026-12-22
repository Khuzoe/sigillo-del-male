import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { interactions, prepareTrial } from '../../assets/js/shared/khuzoe-blocks/editor/npc-checks.mjs';
import { projectFrom, subset, simulation, errorsFor } from '../../assets/js/shared/khuzoe-blocks/editor/model.mjs';
import { examples } from '../../assets/js/shared/khuzoe-blocks/simulator/examples.mjs';
import { affected, distanceFeet } from '../../assets/js/shared/khuzoe-blocks/simulator/geometry.mjs';
import { createSimulator } from '../../assets/js/shared/khuzoe-blocks/simulator/session.mjs';
import { catalog } from '../../assets/js/shared/khuzoe-blocks/index.mjs';

const location = new URL('../../output/khuzoe-blocks/'+catalog.moduleVersion+'/manifest.json',import.meta.url);
const rules = new Map(JSON.parse(readFileSync(location,'utf8')).rules.map(r=>[r.id,r]));
const ability = (name,fields={})=>({key:name,name,kind:'Azione',description:'',...fields});
function program(entry,steps,on='activity.use',trial={}) {
  return projectFrom({entry,title:entry,manifest:{version:1,rules:[{id:entry,on,steps}]},trial});
}
const sample = (entry,trial)=>projectFrom({entry,title:entry,manifest:subset(rules,entry),trial});
const row = (name,project,props={})=>({ability:ability(name,props),project});

test('la mappa importa CD, livello e sagoma senza toccare la scheda o i blocchi',async () => {
  const src = sample('standard.spell.2024.fireball');
  const copy = structuredClone(src);
  const a = ability('Palla di fuoco',{actorName:'Incantatore',dc:19,level:3,area:{shape:'circle',size:15}});
  const {project,notes} = prepareTrial(src,a);
  assert.deepEqual(src,copy);
  assert.deepEqual(project.manifest,copy.manifest);
  assert.deepEqual(errorsFor(project),[]);
  assert.deepEqual(project.trial.input,{level:3,dc:19});
  const board = project.trial.map.board;
  assert.equal(board.tokens[0].name,'Incantatore');
  assert.equal(board.size,15);
  assert.equal(affected(board).length,3);
  assert.match(notes.join(' '),/CD 19/);
  const result = await createSimulator(project.manifest).run(simulation(project),{mode:'auto'});
  assert.equal(result.status,'done',result.error);
  assert.equal(result.events[0].args.dc,19);
  assert.equal(result.events[0].args.number,8);
  assert.equal(result.events[0].area.outcomes.length,3);
  const second = prepareTrial(project,{...a,dc:20});
  assert.ok(second.notes.some(text=>text.includes('CD 20')));
  assert.equal(second.project.trial.input.dc,19);
});

test('tutti gli esempi conservano input, risposte, gruppi e scenari impostati a mano',() => {
  for (const e of examples) {
    const source = sample(e.id,e);
    const copy = structuredClone(source.trial);
    const {project} = prepareTrial(source,ability(e.title,{actorName:'Mostro'}));
    assert.deepEqual(errorsFor(project),[]);
    assert.deepEqual(project.trial.replies,copy.replies);
    assert.deepEqual(project.trial.iterations,copy.iterations);
    for(const [k,v] of Object.entries(copy.input)) assert.deepEqual(project.trial.input[k],v);
    assert.deepEqual(prepareTrial(project,ability(e.title,{dc:25,level:9})).project,project);
  }
  const flash = sample('gear.flash',{replies:{'token.within':[true,false]}});
  const generated = prepareTrial(flash,ability('Lampo di genio'));
  assert.ok(!generated.project.trial.map);
  assert.match(generated.notes.join(' '),/rinuncia/);
});

test('distanza breve e danno in entrata sono scelte di prova, gli altri dati mancanti vengono segnalati',() => {
  const programA = program('difesa',[
    {op:'range.check',args:{feet:5},as:'vicino'},
    {op:'damage.prevent',args:{amount:{$ref:'input.amount'}}},
    {op:'return',args:{value:{$ref:'input.uses'}}}
  ],'damage.before');
  const {project,notes} = prepareTrial(programA,ability('Scudo'));
  const [actor,target] = project.trial.map.board.tokens;
  assert.equal(distanceFeet(actor,target),5);
  assert.equal(project.trial.input.amount,17);
  assert.match(notes.join(' '),/17 danni/);
  assert.match(notes.join(' '),/Usi disponibili/);
  assert.ok(!Object.hasOwn(project.trial.input,'uses'));
  assert.deepEqual(errorsFor(project),[]);
  const special = prepareTrial(sample('native.burning-hands',{iterations:{'target.each':[[{protected:true}]]}}),ability('Fuoco'));
  assert.ok(!special.project.trial.map);
});

test('le citazioni collegano anche abilità mancanti, con parole intere e senza ripetizioni',() => {
  const links = interactions([
    row('Multiattacco',null,{description:'Due volte Morso, poi Artiglio e Morso.'}),
    row('Morso',null),row('Artiglio',null),row('Arti',null),row('Morso affilato',null)
  ]);
  assert.equal(links.length,1);
  assert.deepEqual(links[0].keys,['Multiattacco','Morso','Artiglio']);
  assert.match(links[0].text,/sequenza/);
});

test('le verifiche tra più proposte coprono anche i passaggi delle regole figlie e ignorano quelle isolate',() => {
  const child = [
    {op:'reaction.offer',args:{amount:4}},
    {op:'damage.prevent',args:{amount:2}},
    {op:'resource.pay',args:{amount:1,pool:'psi'}},
    {op:'condition.apply',args:{status:'prone'}},
    {op:'counter.advance',args:{family:'shared',threshold:2}},
    {op:'effect.apply',args:{changes:[],concentration:true,expiry:[],recipients:{selection:'self'},seconds:60}}
  ];
  const shield = program('shield',[{op:'program.run',args:{program:'passive',input:{}}}]);
  shield.manifest.rules.push({id:'passive',on:'damage.before',steps:child});
  const block = program('block',child);
  const separate = program('separate',[{op:'resource.pay',args:{amount:1,pool:'item'}}]);
  separate.manifest.rules.push({id:'unused',on:'damage.before',steps:child});
  const found = interactions([row('Scudo',shield),row('Parata',block),row('Cura',separate)]);
  assert.ok(found.every(f => f.keys.length===2 && !f.keys.includes('Cura')));
  assert.ok(found.some(f => f.level==='warning' && /difese/.test(f.text)));
  for (const word of ['reazione','concentrazione','Psi','Prono','serie']) assert.ok(found.some(f => f.text.includes(word)),word);
  assert.deepEqual(interactions([row('Scudo',shield)]),[]);
  assert.deepEqual(interactions([row('Cura',separate),row('Ripresa',program('healing',separate.manifest.rules[0].steps))]),[]);
});
