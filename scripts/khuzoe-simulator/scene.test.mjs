import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { catalog } from '../../assets/js/shared/khuzoe-blocks/index.mjs';
import { localExamples } from '../../assets/js/shared/khuzoe-blocks/local-examples.mjs';
import { examples } from '../../assets/js/shared/khuzoe-blocks/simulator/examples.mjs';
import { createSimulator, scenario } from '../../assets/js/shared/khuzoe-blocks/simulator/session.mjs';
import { sceneRoles, storyOf } from '../../assets/js/shared/khuzoe-blocks/simulator/scene.mjs';

const punch = localExamples.find(p => p.entry === 'esempio.pugno');
const draft = createSimulator(punch.manifest);
async function run(attack,save,previous) {
  const plan = structuredClone(punch.trial);
  plan.replies['attack.roll'] = [attack];
  plan.replies['save.roll'] = [save];
  if (previous) plan.input.sequence.previous = previous;
  const report = await draft.run(scenario({id:punch.entry,...plan}),{mode:'auto'});
  assert.equal(report.status,'done',report.error);
  return storyOf(report.events);
}

test('la scena distingue l’attaccante dal bersaglio e mostra soltanto gli effetti già avvenuti',async () => {
  const story = await run({hit:true,critical:true},{success:false});
  assert.deepEqual(sceneRoles(punch.manifest.rules[0].steps),['Chi attacca','Bersaglio']);
  assert.deepEqual(story.map(f => f.metric).slice(0,4),['In portata','Critico','2 di fila','18']);
  assert.equal(story[3].tags.length,0);
  assert.deepEqual(story[4].tags.map(x=>x.text),['18 danni']);
  assert.equal(story[5].metric,'Fallito');
  assert.deepEqual(story[6].tags.map(x=>x.text),['18 danni','Prono']);
  assert.deepEqual(story[7].tags.map(x=>x.side),['target','target','actor']);
  assert.match(story[7].tags.at(-1).text,/1d4/);
  assert.equal(story[6].tags.length,2,'Il fotogramma precedente rimane indipendente');
});
test('un mancato non mostra danni, un TS riuscito non mostra prono e una serie interrotta non assegna il bonus',async () => {
  const missed = await run({hit:false,critical:false},false);
  assert.equal(missed.at(-1).metric,'Serie persa');
  assert.deepEqual(missed.at(-1).tags,[]);
  const interrupted = await run({hit:true,critical:true},true,[{hit:true},{hit:false}]);
  assert.deepEqual(interrupted.at(-1).tags.map(t => t.text),['18 danni']);
  const normal = await run({hit:true,critical:false},false);
  assert(!normal.some(f => f.event.op === 'save.roll'));
});
test('gli esempi SDK mostrano gli esiti reali delle chiamate, inclusi rinuncia, cura e rimborso',async () => {
  const path = new URL('../../output/khuzoe-blocks/'+catalog.moduleVersion+'/manifest.json',import.meta.url);
  const engine = createSimulator(JSON.parse(readFileSync(path)));
  for (const sample of examples) {
    const report = await engine.run(scenario(sample),{mode:'auto'});
    assert.equal(report.status,'done');
    const before = structuredClone(report.events);
    const frames = storyOf(report.events);
    assert.deepEqual(before,report.events);
    for (const frame of frames) {
      assert(frame.text);
      assert.doesNotMatch(frame.text,/[{}]|undefined|\$ref|\$calc/);
    }
    const tags = frames.at(-1)?.tags.map(t => t.text);
    if (sample.id === 'gear.flash') {
      assert(tags.includes('+4 al tiro'));
      const plan = scenario({...sample,replies:{...sample.replies,'reaction.offer':[false]}});
      const no = await engine.run(plan,{mode:'auto'});
      assert.deepEqual(storyOf(no.events).at(-1).tags,[]);
    }
    if (sample.id === 'recipe.medic') assert.deepEqual(tags,['+13 PF']);
    if (sample.id === 'recipe.use.subclass.31') assert.deepEqual(tags,['Uso restituito']);
  }
});
