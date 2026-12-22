import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { catalog,checkManifest,operation } from '../../assets/js/shared/khuzoe-blocks/index.mjs';
import { createLibrary } from '../../assets/js/shared/khuzoe-blocks/simulator/library.mjs';
import { examples } from '../../assets/js/shared/khuzoe-blocks/simulator/examples.mjs';
import { contextFor,fullContext } from '../../assets/js/shared/khuzoe-blocks/editor/astra-context.mjs';
import { findExamples } from '../../assets/js/shared/khuzoe-blocks/editor/astra-examples.mjs';

const root = new URL('../../output/khuzoe-blocks/' + catalog.moduleVersion + '/',import.meta.url);
const read = name => JSON.parse(readFileSync(new URL(name + '.json',root),'utf8'));
const manifest = read('manifest');
const library = createLibrary({manifest,directory:read('directory'),examples});
const archive = {library,rules:new Map(manifest.rules.map(r => [r.id,r]))};
const punch = 'pugno che colpisce a 10 piedi di distanza. Se fa critico, 4d8 danni, altrimenti solo 2d8. In caso di critico, il bersaglio deve superare un tiro salvezza forza o finire prono. Se colpisce 2 volte di fila, la creatura che ha tirato il pugno ottiene bless.\nPrecisazione del DM · CD 21, devono andare a segno nello stesso turno contro lo stesso bersaglio';
const english = 'A punch with 10 ft reach, 4d8 damage on a critical hit and 2d8 otherwise. On a crit the target makes a DC 21 Strength save or falls prone. Two hits in a row against the same target in the same turn grant Bless to the attacker.';
function select(instruction) {
  const samples = findExamples(archive,{instruction});
  const context = contextFor({instruction,examples:samples});
  return {samples,context,ids:context.contracts.map(entry => entry.id)};
}

test('pugno, critico, TS e Bless richiamano i contratti mirati e gli esempi reali senza alterarne le firme',() => {
  for (const instruction of [punch,english]) {
    const {samples,context,ids} = select(instruction);
    assert.deepEqual(ids.slice(0,2),['counter.streak','counter.advance']);
    for (const op of ['attack.roll','token.within','range.check','save.roll','condition.apply','damage.apply','effect.apply','effect.self']) {
      assert.ok(ids.includes(op),op);
    }
    assert.ok(!ids.includes('roll.critical'),'Un critico già ottenuto non cambia la soglia del dado');
    assert.deepEqual(context.contracts[0],operation('counter.streak'));
    assert.equal(checkManifest(samples).programs,samples.length);
    assert.ok(samples.some(r => r.id === 'npc.strike'));
    assert.ok(samples.some(r => r.id.endsWith('.bless')));
    assert.ok(!samples.some(r => r.id === 'npc.crush'));
    for (const r of samples) assert.deepEqual(r.steps,archive.rules.get(r.id).steps);
    assert.equal(context.complete,undefined);
    assert.ok(JSON.stringify(context).length < 35000);
  }
});

test('la priorità distingue colpi consecutivi, conteggi cumulativi e richieste senza contatore',() => {
  for (const text of [
    'Due colpi consecutivi sullo stesso nemico', 'La serie di pugni si azzera se manco',
    'Dopo tre attacchi di seguito','Se va a segno in successione',
    'Three consecutive strikes', 'Back-to-back punches', 'A miss resets my hit streak'
  ]) {
    const {ids,samples} = select(text);
    assert.deepEqual(ids.slice(0,2),['counter.streak','counter.advance'],text);
    assert.ok(samples.some(r => r.steps.some(s => s.op === 'counter.advance' || s.op === 'counter.streak')));
  }
  for (const text of [
    'Dopo il secondo pugno nello stesso turno', 'Ogni tre colpi sullo stesso bersaglio',
    'Every 3 successful strikes', 'Hit a target twice', 'Count hits this turn',
    '2 colpi anche non consecutivi', 'Two hits, not necessarily in a row', 'Psychic Strikes'
  ]) assert.deepEqual(select(text).ids.slice(0,2),['counter.advance','counter.streak'],text);
  for (const text of ['Pugno che infligge 2d8 danni','Cura un alleato di 2d6 PF','Roll 2d8 for a critical hit']) {
    assert.ok(!select(text).ids.some(id => ['counter.advance','counter.streak'].includes(id)),text);
  }
});

test('Psychic Strike e il nome italiano ritrovano il programma del colpo, distinto dagli eventi interni',() => {
  for (const name of ['Psychic Strike','Colpo psichico']) {
    const {ids,samples} = select(name);
    assert.equal(samples[0].id,'npc.strike');
    assert.equal(ids[0],'counter.advance');
  }
  assert.ok(select('counter.advance').samples.some(r => r.steps.some(s => s.op === 'counter.advance')));
  const {ids} = select('Azzera il valore del contatore di dosi');
  assert.ok(ids.includes('counter.read') && ids.includes('counter.set') && !ids.includes('counter.streak'));
});

test('il contesto completo restituisce tutti i contratti e ogni variante integrale senza cambiare la prima richiesta',() => {
  const before = select(punch).context;
  const full = JSON.parse(JSON.stringify(fullContext()));
  assert.equal(full.complete,true);
  assert.deepEqual(full.otherOperations,{});
  assert.deepEqual(full.contracts,catalog.operations);
  for (const key of ['moduleVersion','formatVersion','catalogVersion','instructions','operators','syntax','limits','grammar'])
    assert.deepEqual(full[key],before[key]);
  assert.ok(before.contracts.length < full.contracts.length);
  assert.deepEqual(select(punch).context,before);
});
