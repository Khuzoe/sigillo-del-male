import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { catalog } from '../../assets/js/shared/khuzoe-blocks/index.mjs';
import { errorsFor,simulation } from '../../assets/js/shared/khuzoe-blocks/editor/model.mjs';
import { makeNpcCatalog } from '../../assets/js/shared/khuzoe-blocks/editor/npc-catalog.mjs';
import { examples } from '../../assets/js/shared/khuzoe-blocks/simulator/examples.mjs';
import { createSimulator } from '../../assets/js/shared/khuzoe-blocks/simulator/session.mjs';

const root = new URL('../../output/khuzoe-blocks/'+catalog.moduleVersion+'/',import.meta.url);
const read = name => JSON.parse(readFileSync(new URL(name+'.json',root),'utf8'));
const manifest = read('manifest'),directory = read('directory');
const find = makeNpcCatalog({manifest,directory,examples});

test('la traduzione italiana riusa il programma 2024 con mappa e i valori del PNG',async () => {
  const ability = {name:'Palla di fuoco',type:'spell',level:3,dc:18,area:{shape:'circle',size:15}};
  const matches = find(ability,{name:'Arcimago'});
  assert.equal(matches.length,1);
  const [{id,project,edition,exact,partial}] = matches;
  assert.equal(id,'standard.spell.2024.fireball');
  assert.equal(edition,2024);
  assert.equal(partial,false);
  assert.equal(exact,true);
  assert.deepEqual(errorsFor(project),[]);
  assert.deepEqual(project.trial.input,{level:3,dc:18});
  assert.equal(project.trial.map.board.size,15);
  assert.equal(project.trial.map.board.tokens[0].name,'Arcimago');
  const result = await createSimulator(project.manifest).run(simulation(project),{mode:'auto'});
  assert.equal(result.status,'done',result.error);
  const call = result.events.find(event=>event.op==='roll.saveDamage');
  assert.equal(call.args.number,8);
  assert.equal(call.args.dc,18);
  assert.equal(call.area.outcomes.length,3);
  assert.equal(find({...ability,edition:2014})[0].edition,2014);
  assert.equal(find({identifier:'fireball'})[0].project.trial.input.level,5);
});

test('le fasi parziali e il ripiego su 2014 non sono automazioni certe',() => {
  for (const [name,id] of [
    ['Rigenerazione','campaign.regeneration'],['Immagine speculare','spell.proc.mirror-image.cast'],
    ['Riscaldare il metallo','spell.proc.heat-metal.cast'],['Passo velato','expanded.misty-step']
  ]) {
    const [hit] = find({name,edition:2024});
    assert.equal(hit.id,id);
    assert.equal(hit.edition,2014);
    assert.match(hit.reason,/2014/);
    assert.equal(hit.partial,true);
    assert.equal(hit.exact,false);
    assert.deepEqual(errorsFor(hit.project),[]);
  }
  const [flash] = find({name:'Lampo di genio',kind:'Reazione'});
  assert.equal(flash.id,'gear.flash');
  assert.deepEqual(flash.project.trial.replies['token.within'],[true,true]);
  assert.equal(flash.exact,false);
});

test('omonimi, nomi incompleti e abilità di altri personaggi non vengono assegnati automaticamente',() => {
  assert.deepEqual(find({name:'Morso',description:'Dopo un colpo usa Fireball.'}),[]);
  assert.deepEqual(find({name:'Multiattack'}),[]);
  assert.deepEqual(find({name:'Palla di fuoco superiore'}),[]);
  assert.deepEqual(find({name:'Scurovisione',kind:'Tratto'}),[]);
  assert.equal(find({name:'Palla di fuoco (Ricarica 5-6)'})[0].exact,false);
  assert.equal(find({name:'Fireball',identifier:'homebrew-combustion'})[0].exact,false);
  assert.ok(find({name:'Darkness'}).every(hit=>!hit.exact));
  assert.ok(find({name:'Schivata prodigiosa'}).every(hit=>!hit.exact));
  assert.equal(find({name:'Darkness',type:'spell',edition:2024})[0].id,'spell.darkness');
  assert.equal(find({name:'Benedizione',edition:2014}).length,2);
  assert.ok(find({name:'Benedizione',edition:2014}).every(hit=>!hit.exact));
});

test('alias del profilo, dipendenze in copia, limiti e proposte non importabili',() => {
  const rule = id=>({id,on:'activity.use',steps:[{op:'program.run',args:{program:'figlia',input:{}}}]});
  const profile = entry=>({entry,aliases:['lampo'],identifier:'flash',edition:2014,status:'program',type:'feat'});
  const entries = Array.from({length:9},(_,i)=>'azione.'+i);
  const archive = {
    manifest:{version:1,rules:[...entries.map(rule),{id:'figlia',on:'use',steps:[{op:'return',args:{value:1}}]}]},
    directory:{version:1,rows:[profile('inesistente'),...entries.map(profile)]}
  };
  const lookup = makeNpcCatalog(archive);
  const hits = lookup({name:'Lampo'});
  assert.equal(hits.length,6);
  assert.ok(hits.every(hit=>!hit.exact));
  assert.deepEqual(hits[0].project.manifest.rules.map(r=>r.id),['azione.0','figlia']);
  hits[0].project.manifest.rules[1].steps.length = 0;
  assert.equal(lookup({name:'flash'})[0].project.manifest.rules[1].steps.length,1);
  archive.manifest.rules.pop();
  assert.deepEqual(makeNpcCatalog(archive)({name:'flash'}),[]);
  assert.throws(()=>makeNpcCatalog({...archive,directory:{version:2,rows:[]}}),/incompatibile/);
});
