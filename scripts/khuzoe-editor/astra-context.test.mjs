import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { catalog, contractFor, operation } from '../../assets/js/shared/khuzoe-blocks/index.mjs';
import { contextFor } from '../../assets/js/shared/khuzoe-blocks/editor/astra-context.mjs';

const file = new URL('../../output/khuzoe-blocks/' + catalog.moduleVersion + '/manifest.json',import.meta.url);
const { rules } = JSON.parse(readFileSync(file,'utf8'));
const ids = new Set(catalog.operations.map(o => o.id));
const names = context => context.contracts.map(o => o.id);
const signature = fields => fields.slice().sort().join(',');
const chars = context => JSON.stringify(context).length;
function expectOps(instruction,expected) {
  const result = contextFor({instruction});
  const found = names(result);
  for (const id of expected.split(' ')) assert.ok(found.includes(id),instruction + ' → ' + id);
  assert.ok(found.indexOf(expected.split(' ')[0]) < 8,'La meccanica principale deve avere priorità');
  assert.ok(chars(result) <= 45000 && chars(result) >= 20000);
  return result;
}

test('cura, PF temporanei, danni con TS, spinta e reazione del possessore in italiano e inglese', () => {
  expectOps('Cura 2d8+4 PF a un alleato entro 9 metri','hp.heal healing.grant dice.roll token.within');
  expectOps('Grant 10 temporary hit points','hp.temporary hp.current');
  expectOps('Deal 2d6 fire damage, half on a successful saving throw','damage.apply save.roll dice.roll roll.saveDamage');
  expectOps('Spingi un bersaglio di 10 piedi se fallisce il TS','movement.push target.valid save.roll token.within');
  expectOps('Riduci il danno e trasferiscilo come reazione','damage.prevent damage.transfer reaction.offer');
  const reaction = expectOps('Lampo di genio, reazione con bonus ai TS di un alleato entro 30 piedi',
    'reaction.offer token.within resource.reserve roll.add reaction.available');
  const offer = reaction.contracts.find(o => o.id === 'reaction.offer');
  assert.ok(offer.description.includes('possiede'));
  assert.ok(offer.variants.some(v => signature(v.fields) === 'bonus,label' && v.returns[0] === 'boolean'));
});

test('la grammatica e le transazioni conservano operatori, limiti, divieti e compensazioni SDK', () => {
  const ctx = expectOps('Spendi una risorsa e rimborsa in caso di annullamento','resource.pay resource.refund flow.commit');
  for (const key of ['moduleVersion','formatVersion','catalogVersion','instructions','operators','syntax','limits'])
    assert.deepEqual(ctx[key],catalog[key]);
  for (const token of ['$ref','$calc','when','guard','rollback','flow.commit','resource.refund','program-id'])
    assert.ok(JSON.stringify(ctx.grammar).includes(token));
  for (const id of ['resource.pay','resource.refund','flow.commit'])
    assert.deepEqual(ctx.contracts.find(o => o.id === id),operation(id));
});

function verifySteps(ctx,rule) {
  const provided = new Map(ctx.contracts.map(e => [e.id,e]));
  for (const {op,args={},rollback} of rule.steps) {
    if (!ids.has(op)) continue;
    const label = rule.id + ' → ' + op;
    if (rollback) assert.ok(provided.has(rollback),label + ' → ' + rollback);
    const fields = signature(Object.keys(args));
    assert.ok(provided.get(op)?.variants.some(v => signature(v.fields) === fields),label + '(' + fields + ')');
  }
}
test('le firme usate nella regola e nei tre esempi reali hanno precedenza sulle parole chiave', () => {
  const examples = ['combat.flourish','ongoing.heat.contact','gear.flash'].map(id => rules.find(r => r.id === id));
  const rule = rules.find(r => r.steps.some(s => s.rollback));
  const ctx = contextFor({rule,examples,instruction:'Attacco con danni e scelte, reazione, cura entro 30 piedi'});
  for (const sample of [rule,...examples]) verifySteps(ctx,sample);
  assert.ok(chars(ctx) <= 45000);
});

test('ogni combinazione di firme dell’archivio reale viene conservata nella regola attiva', () => {
  const unique = new Map();
  for (const rule of rules) {
    const key = rule.steps.filter(s => ids.has(s.op)).map(s =>
      [s.op,signature(Object.keys(s.args ?? {})),s.rollback ?? ''].join(':'));
    unique.set([...new Set(key)].sort().join(';'),rule);
  }
  assert.ok(unique.size > 0);
  for (const rule of unique.values()) {
    const ctx = contextFor({rule});
    verifySteps(ctx,rule);
    assert.ok(chars(ctx) <= 45000,rule.id);
  }
});

test('varianti ridotte senza tipi inventati, sovrascritture o vincoli persi', () => {
  const ctx = contextFor({instruction:'Applica effetto ad area con durata e concentrazione, scelta e reazione'});
  assert.ok(ctx.contracts.find(o => o.id === 'effect.apply').omittedVariants > 0);
  for (const entry of ctx.contracts) {
    const source = operation(entry.id);
    assert.equal(entry.label,source.label);
    assert.equal(entry.description,source.description);
    assert.equal(entry.variants.length + (entry.omittedVariants ?? 0),source.variants.length);
    for (const variant of entry.variants) {
      const expected = contractFor(entry.id,variant.fields);
      const parameters = Object.fromEntries(variant.fields.map(key =>
        [key,{...entry.parameters[key],...variant.parameters?.[key]}]));
      assert.deepEqual({id:entry.id,...variant,returns:variant.returns ?? entry.returns,parameters},expected);
    }
  }
});

test('richieste esplicite e riparazioni includono le firme rare, ignorando gli ID estranei', () => {
  const ctx = contextFor({instruction:'Correggi door.UNLOCK e Activity.rollDamage',extraOps:['effect.apply','area.create','unknown.op','__proto__']});
  for (const id of ['door.unlock','activity.rollDamage','effect.apply','area.create'])
    assert.deepEqual(ctx.contracts.find(o => o.id === id),operation(id));
  assert.ok(!names(ctx).includes('unknown.op'));
  assert.ok(chars(ctx) <= 45000);
});

test('indice complementare, dimensione massima e selezione deterministica anche con tutti gli ID', () => {
  const input = {
    instruction:'Non riportare qui privato-12345. ' + Array.from(ids).join(' '),
    rule:{id:'test',on:'use',steps:[{op:'message.send',args:{text:'altro-segreto-9876'}}]},
    extraOps:[...ids,...ids]
  };
  const before = structuredClone(input);
  const ctx = contextFor(input);
  const remaining = Object.entries(ctx.otherOperations).flatMap(([prefix,suffixes]) => suffixes.map(s => prefix + '.' + s));
  assert.deepEqual([...names(ctx),...remaining].sort(),[...ids].sort());
  assert.equal(names(ctx)[0],'message.send');
  assert.deepEqual(JSON.parse(JSON.stringify(ctx)),contextFor(input));
  assert.deepEqual(input,before);
  assert.doesNotMatch(JSON.stringify(ctx),/privato-12345|altro-segreto-9876/);
  assert.ok(chars(ctx) <= 45000);
});
