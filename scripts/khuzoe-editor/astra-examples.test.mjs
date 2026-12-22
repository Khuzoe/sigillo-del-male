import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { catalog,checkManifest } from '../../assets/js/shared/khuzoe-blocks/index.mjs';
import { createLibrary } from '../../assets/js/shared/khuzoe-blocks/simulator/library.mjs';
import { examples } from '../../assets/js/shared/khuzoe-blocks/simulator/examples.mjs';
import { findExamples } from '../../assets/js/shared/khuzoe-blocks/editor/astra-examples.mjs';

const root = new URL('../../output/khuzoe-blocks/'+catalog.moduleVersion+'/',import.meta.url);
const read = name => JSON.parse(readFileSync(new URL(name+'.json',root),'utf8'));
const manifest = read('manifest');
const library = createLibrary({manifest,directory:read('directory'),examples});
const rules = new Map(manifest.rules.map(s => [s.id,s]));
const archive = {library,rules,events:[...new Set(manifest.rules.map(s => s.on))]};
function pick(instruction,rule) {
  const result = findExamples(archive,{instruction,rule});
  assert.ok(result.length >= 1 && result.length <= 3,instruction);
  assert.ok(JSON.stringify(result).length <= 8500);
  assert.equal(new Set(result.map(s => s.id)).size,result.length);
  for (const example of result) {
    const {id,on,steps} = rules.get(example.id);
    assert.deepEqual(example,{id,on,steps});
    assert.notEqual(example.steps,steps);
  }
  assert.equal(checkManifest(result).programs,result.length);
  return result;
}
const ids = (...args) => pick(...args).map(s => s.id);
const has = (result,op) => result.some(s => s.steps.some(step => step.op === op || step.rollback === op));

test('nomi in italiano, titoli SDK, alias di profilo e regole 2024',() => {
  for (const query of ['Flash of Genius','Ricrea il LAMPO di genio!']) assert.deepEqual(ids(query),['gear.flash']);
  for (const query of ['Heat Metal','Scaldare il metallo']) assert.ok(ids(query).includes('ongoing.heat.contact'));
  assert.ok(ids('Syluns Viper').includes('spell.sylunes-viper'));
  assert.deepEqual(ids('Palla di fuoco 2024'),['standard.spell.2024.fireball']);
});
test('la meccanica richiesta prevale sulla distanza e sulle altre indicazioni secondarie',() => {
  const cure = pick('Cura un alleato entro 30 piedi di 2d8 PF');
  assert.ok(has(cure,'hp.give'));
  assert.equal(has(cure,'reaction.offer'),false);
  const shove = pick('Spingi il bersaglio di 10 piedi');
  assert.ok(has(shove,'movement.push'));
  assert.equal(has(shove,'reaction.offer'),false);
  const reaction = pick('Riduci il danno con una reazione');
  assert.ok(has(reaction,'reaction.offer') && has(reaction,'damage.prevent'));
  assert.ok(ids('Mostra la reazione al possessore').includes('response.recipient'));
});
test('eventi, operazioni, rollback e contesto disambiguano la richiesta',() => {
  assert.equal(pick('roll.complete')[0].on,'roll.complete');
  for (const op of ['reaction.offer','movement.push','resource.refund','hp.heal']) assert.ok(has(pick(op),op));
  const rule = {id:'private.draft',on:'roll.complete',steps:[{op:'roll.add',args:{note:'solo per il DM'}}]};
  const result = pick('aggiungi una reazione',rule);
  assert.equal(result[0].on,'roll.complete');
  assert.doesNotMatch(JSON.stringify(result),/private\.draft|solo per il DM/);
});
test('include i programmi figli per intero senza condividere riferimenti con il catalogo',() => {
  const names = ['spell.proc.heat-metal.cast','ongoing.heat','ongoing.heat.contact'];
  const first = pick(names[0]);
  assert.deepEqual(first.map(s => s.id),names);
  first[0].steps.length = 0;
  assert.deepEqual(ids(names[0]),names);
});
test('nessun riempitivo, bozza privata, UUID, email, URL, programma incompleto o sovradimensionato',() => {
  for (const instruction of ['','fai qualcosa di speciale','xxxyyyzzz']) {
    assert.deepEqual(findExamples(archive,{instruction}),[]);
  }
  const sources = ['Actor.0123456789ABCDEF','https://example.org','utente@example.org','x'.repeat(3601),'contenuto mondo']
    .map((value,i) => ({id:'private.'+i,on:'use',steps:[{op:'return',args:{value}}]}));
  sources.push({id:'private.broken',on:'use',steps:[{op:'program.run',args:{program:'missing'}}]});
  const fixture = {
    library:{search:() => sources.map(({id}) => ({id,profiles:id === 'private.4' ? [{type:'campaign'}] : []}))},
    rules:new Map(sources.map(s => [s.id,s]))
  };
  for (const s of sources) assert.deepEqual(findExamples(fixture,{instruction:s.id}),[]);
});
