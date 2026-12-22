import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { catalog } from '../../assets/js/shared/khuzoe-blocks/index.mjs';
import { examples } from '../../assets/js/shared/khuzoe-blocks/simulator/examples.mjs';
import { localExamples } from '../../assets/js/shared/khuzoe-blocks/local-examples.mjs';
import { createSimulator,scenario } from '../../assets/js/shared/khuzoe-blocks/simulator/session.mjs';
import { stepText,eventText,valueText,resultText,inputText,blockText,termText } from '../../assets/js/shared/khuzoe-blocks/game-text.mjs';

const file = new URL('../../output/khuzoe-blocks/' + catalog.moduleVersion + '/manifest.json',import.meta.url);
const manifest = JSON.parse(readFileSync(file,'utf8'));
const punch = localExamples.find(e => e.entry === 'esempio.pugno');
const rule = punch.manifest.rules[0];
function plain(text) {
  assert.equal(typeof text,'string');
  assert.ok(text.trim().length);
  assert.doesNotMatch(text,/\$ref|\$calc|\[object Object\]|\b(?:undefined|null)\b|[{}]|[a-z]\.[a-z]/i);
  return text;
}

test('il pugno racconta condizioni, dadi, bersaglio e durata senza dettagli del motore',() => {
  const view = rule.steps.map(step => plain(stepText(step,rule)));
  assert.match(view[0],/10 piedi/);
  assert.match(view[2],/mischia/);
  assert.match(view[4],/2 colpi consecutivi.*stesso bersaglio.*turno/);
  assert.match(view[6],/4d8.*critico.*2d8/i);
  assert.match(view[8],/critico.*Forza.*CD 21/i);
  assert.match(view[9],/salvezza.*fallito.*prono/i);
  assert.match(view[10],/2 colpi consecutivi.*\+1d4.*1 minuto.*concentrazione/i);
  assert.doesNotMatch(stepText(rule.steps[8],rule,{includeWhen:false}),/critico/);
  assert.equal(valueText({$ref:'attacco.hit'},rule),'attacco a segno');
});

test('la cronologia della prova del pugno usa gli esiti reali e distingue il mancato dalla soglia non raggiunta',async () => {
  const sim = createSimulator(punch.manifest);
  const out = await sim.run(scenario({id:punch.entry,...punch.trial}),{mode:'auto'});
  assert.equal(out.status,'done');
  const log = out.events.filter(e => e.type === 'call').map(e => plain(resultText(e))).join(' · ');
  assert.match(log,/colpo critico.*4d8.*18 danni contundenti.*Forza.*fallito.*prono.*1d4/i);
  const missed = hit => resultText({type:'call',op:'counter.streak',args:{threshold:2,hit},result:false});
  assert.match(missed(false),/mancato.*azzerata/);
  assert.doesNotMatch(missed(true),/mancato|azzerata|interrotta/);
  assert.match(missed(true),/soglia/i);
});

test('gli esempi del simulatore producono frasi leggibili per ogni chiamata e il bonus di Flash of Genius',async () => {
  const sim = createSimulator(manifest);
  for (const sample of examples) {
    const out = await sim.run(scenario(sample),{mode:'auto'});
    assert.equal(out.status,'done',sample.id + ' ' + out.error);
    const log = out.events.filter(e => e.type === 'call').map(e => plain(resultText(e))).join(' · ');
    if (sample.id === 'gear.flash') assert.match(log,/\+4 al tiro/);
    if (sample.id === 'standard.spell.2024.fireball') assert.match(log,/10d6.*fuoco.*Destrezza.*16/);
    if (sample.id === 'recipe.medic') assert.match(log,/13 PF/);
    if (sample.id === 'spell.negative-energy-flood.target') assert.match(log,/16 PF temporanei/);
    if (sample.id === 'recipe.use.subclass.31') assert.match(log,/rimborsato/);
    if (sample.id === 'ongoing.heat.contact') assert.match(log,/trattenerlo/i);
  }
});

test('tutte le regole del catalogo sono leggibili senza eseguire o cambiare i blocchi',() => {
  const before = JSON.stringify(manifest);
  for (const r of manifest.rules) {
    plain(eventText(r.on));
    for (const step of r.steps) plain(stepText(step,r));
  }
  assert.equal(JSON.stringify(manifest),before);
});

test('termini, campi, espressioni ed eventi non richiedono codici tecnici',() => {
  for (const [k,v] of Object.entries({str:'Forza',prone:'Prono',bludgeoning:'Contundente',mobile:'Mobile',
    slashing:'Tagliente',defensive:'Difensivo',free:'Dado gratuito',inspiration:'Ispirazione bardica',save:'Tiro salvezza'})) {
    assert.equal(termText(k),v);
  }
  assert.equal(inputText('input.modifier'),'Modificatore');
  assert.equal(inputText('sequence.previous'),'Attacchi precedenti');
  assert.match(eventText('attack.beforeDamage'),/prima dei danni/);
  assert.match(valueText({$calc:'add',args:[5,{$ref:'input.modifier'}]}),/5.*modificatore/);
  for (const op of catalog.operations) plain(blockText(op.id));
  for (const unknown of [eventText('private.event'),blockText('private.rule'),valueText({$ref:'private.secret'}),
    termText('recipe.private.25'),stepText({op:'program.run',args:{program:'private.id'}})]) plain(unknown);
});
