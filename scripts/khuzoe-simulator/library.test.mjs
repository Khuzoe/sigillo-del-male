import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createLibrary } from '../../assets/js/shared/khuzoe-blocks/simulator/library.mjs';

const load = name => JSON.parse(readFileSync(new URL('../../output/khuzoe-blocks/0.56.2/' + name + '.json',import.meta.url),'utf8'));
const manifest = load('manifest');
const directory = load('directory');
const contracts = load('contracts');
const examples = [
  {id:'gear.flash',title:'Flash of Genius',subtitle:'Reazione a un tiro',description:'Reazione del possessore'},
  {id:'ongoing.heat.contact',title:'Heat Metal',subtitle:'Scelta dopo i danni'},
  {id:'standard.spell.2024.fireball',title:'Fireball',subtitle:'Livello di lancio · 2024'}
];
const library = createLibrary({manifest,directory,examples});

test('i collegamenti dal catalogo trovano le chiamate delle 435 operazioni, inclusi i rimborsi', () => {
  const expected = new Map(Object.keys(contracts.ports).map(id => [id,new Set()]));
  for (const {id,steps} of manifest.rules) for (const step of steps) {
    expected.get(step.op)?.add(id);
    if (step.rollback) expected.get(step.rollback).add(id);
  }
  for (const [op,ids] of expected) {
    assert(ids.size > 0);
    assert.deepEqual(new Set(library.search(op,{using:op,limit:Infinity}).map(row => row.id)),ids,op);
  }
});

test('indice completo, inclusi programmi indipendenti e profili condivisi', () => {
  assert.deepEqual(library.stats,{profiles:2093,programs:7228});
  const all = library.search('',{limit:Infinity});
  assert.equal(new Set(all.map(x => x.id)).size,manifest.rules.length);
  const links = Array.from(directory.rows,() => new Set());
  for (const item of all) {
    for (const profile of item.profiles) {
      assert.equal(profile.identifier,directory.rows[profile.index].identifier);
      links[profile.index].add(item.id);
    }
  }
  directory.rows.forEach((row,i) => assert.deepEqual(links[i],new Set(row.programs),row.identifier));
  for (const {id,inputs,on} of contracts.rules) {
    const item = library.get(id);
    assert.deepEqual(item.inputs,inputs,id);
    assert.equal(item.event,on);
    assert(item.title && item.subtitle);
  }
  assert.equal(library.search('manual.route')[0].profiles.length,0);
  assert.equal(library.get('programma.assente'),null);
});

test('ricerca normalizzata, priorità a esempi e programmi di ingresso', () => {
  assert.deepEqual(library.search('',{limit:3}).map(x => x.id),examples.map(x => x.id));
  assert.equal(library.search('Flash OF GÉNIUS')[0].id,'gear.flash');
  assert.equal(library.search('reazione possessore')[0].id,'gear.flash');
  assert.equal(library.search('Heat-metal')[0].id,'ongoing.heat.contact');
  assert.equal(library.search('Sylûn’s Viper')[0].id,'spell.sylunes-viper');
  assert(library.search('Na’Niss')[0].profiles.some(p => p.type === 'campaign'));
  const blade = library.search('blade flourish');
  assert(blade[0].root);
  assert(blade.some(x => x.id === 'combat.flourish'));
  const aid = library.search('aid');
  assert(aid[0].entry && aid[1].entry);
  assert(library.search('heat metal').some(x => x.profile?.identifier === 'heat-metal' && x.partial));
  assert.equal(library.search('spell.proc.heat-metal.heatMetalHeld')[0].id,'spell.proc.heat-metal.heatMetalHeld');
  assert.equal(library.search('ricerca-assolutamente-assente').length,0);
  assert.equal(library.search().length,40);
  assert.equal(library.search('',{limit:0}).length,0);
});

test('filtro edizione, omonimi e scelta del profilo su un programma condiviso', () => {
  for (const edition of [2014,2024]) {
    const matches = library.search('fireball',{edition:String(edition)});
    assert.equal(matches[0].id,'standard.spell.' + edition + '.fireball');
    assert(matches.every(x => x.edition === edition && x.profiles.every(p => p.edition === edition)));
    const helper = matches.find(x => x.id === 'policy.eligible');
    assert.equal(helper.profile.identifier,'fireball');
    assert.deepEqual(library.get(helper.id,{edition,profile:helper.profile}),helper);
  }
  assert.equal(library.get('standard.spell.2014.fireball',{edition:2024}),null);
  assert.equal(library.get('manual.route',{edition:'2014'}),null);
  assert.equal(library.search('heat metal',{edition:2024}).length,0);
  const common = library.search('bonus-proficiencies').find(x => x.id === 'grant.armor.med');
  assert.equal(common.profile,null);
  assert(common.profiles.length > 1);
  for (const profile of common.profiles) {
    const chosen = library.get(common.id,{profile});
    assert.equal(chosen.profile.source,profile.source);
    assert.equal(chosen.profiles.length,1);
    assert(chosen.subtitle.includes(String(profile.edition)));
  }
  assert.equal(library.get('policy.eligible').edition,null);
  assert.throws(() => library.search('',{edition:2021}));
  assert.throws(() => { library.get('gear.flash').inputs.push('input.unused'); });
});

test('versioni e riferimenti dell’indice incoerenti vengono rifiutati', () => {
  assert.throws(() => createLibrary({manifest,directory:{...directory,version:-1}}));
  const rule = manifest.rules[0];
  assert.throws(() => createLibrary({manifest:{...manifest,rules:[rule,rule]},directory}));
  assert.throws(() => createLibrary({manifest:{...manifest,rules:[]},directory}));
});
