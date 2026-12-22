import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { catalog, validateResult } from '../../assets/js/shared/khuzoe-blocks/index.mjs';
import { optionsFor, rollDice, saveUsesObject } from '../../assets/js/shared/khuzoe-blocks/simulator/choices.mjs';

const path = new URL('../../output/khuzoe-blocks/' + catalog.moduleVersion + '/manifest.json',import.meta.url);
const {rules} = JSON.parse(readFileSync(path,'utf8'));
function values(op,args) {
  return optionsFor(op,args).map(({value}) => validateResult(op,args,value));
}

test('reazione, portata e conferma distinguono falso e chiusura del menu', () => {
  const flash = {label:'Flash of Genius',bonus:4};
  assert.deepEqual(values('reaction.offer',flash),[true,false]);
  assert.deepEqual(optionsFor('reaction.offer',flash).map(o => o.label),['Accetta','Rinuncia']);
  assert.deepEqual(optionsFor('token.within',{feet:30}).map(o => o.label),['Entro portata','Fuori portata']);
  assert.deepEqual(values('flow.commit',{}),[true,false]);
  assert.deepEqual(values('choice.confirm',{}),[true,false,null]);
  assert.deepEqual(values('hp.confirm',{amount:5}),['restore','report',null]);
  assert.deepEqual(values('reaction.offer',{damage:20,label:'Scudo',slots:[
    {slot:'spell3',level:3},{slot:'pact',level:2}]}),['spell3','pact',null]);
  assert.deepEqual(values('reaction.offer',{amount:4,entries:[{limited:true}],transfer:2}),[]);
});

test('la scelta di Heat Metal conserva le etichette della regola e i codici di risposta', () => {
  const rule = rules.find(r => r.id === 'ongoing.heat.contact');
  const {args} = rule.steps.find(s => s.op === 'choice.pick');
  assert.deepEqual(values('choice.pick',args),['drop','hold','unable',null]);
  assert.deepEqual(optionsFor('choice.pick',args).map(o => o.label),[...args.labels,'Salta']);
  assert.deepEqual(values('save.roll',{ability:'con',key:'heatMetalHeld',level:3}),[true,false,null]);
  assert.deepEqual(values('save.roll',{ability:'dex',dc:15}),[{success:true,failed:false},{success:false,failed:true},null]);
  assert.deepEqual(values('attack.roll',{mode:'melee',spell:false}),[
    {hit:true,critical:false},{hit:true,critical:true},{hit:false,critical:false},null]);
});

test('un tiro salvezza fallito conserva il tipo richiesto dalla condizione successiva', () => {
  for (const [path,expected] of [['esito',false],['esito.success',true],['esito.failed',true]]) {
    const uses = saveUsesObject({steps:[{op:'guard',args:{test:{$ref:path}}}]},'esito');
    assert.equal(uses,expected);
    const chosen = optionsFor('save.roll',{ability:'str',dc:21},uses).find(v => v.label === 'Fallito');
    assert.deepEqual(chosen.value,expected ? {success:false,failed:true} : false);
  }
});

test('le opzioni mantengono gli indici originali e i valori tipizzati', () => {
  const indices = {label:'Effetto',labels:['a','b','c'],indices:[2,0]};
  assert.deepEqual(values('choice.index',indices),[2,0,null]);
  assert.deepEqual(optionsFor('choice.index',indices).map(o=>o.label),['c','a','Salta']);
  assert.deepEqual(values('choice.one',{label:'Punti',choices:[1,3,3,5]}),[1,3,5,null]);
  assert.deepEqual(values('choice.key',{label:'Opzioni',options:{a:'Primo',b:'Secondo'}}),['a','b',null]);
  assert.deepEqual(values('choice.offer',{entries:[{title:'Terzo',value:3}]}),[3,null]);
  assert.deepEqual(values('dice.choose',{sides:[4,8]}),[4,8,null]);
  const ability = {allowed:['wis','int','cha'],label:'Caratteristica',preferred:'cha'};
  assert.deepEqual(values('ability.select',ability),['cha','wis','int',null]);
  assert.deepEqual(ability.allowed,['wis','int','cha']);
  assert.deepEqual(values('number.request',{minimum:1,maximum:5,suggested:3}),[3,null]);
  assert.deepEqual(values('choice.pick',{options:[{uuid:'id'}]}),[]);
  assert.deepEqual(values('choice.pick',{options:['a','b'],labels:['solo una']}),[]);
  assert.deepEqual(values('choice.pick',{table:'ability'}),[]);
  assert.deepEqual(values('choice.pick',{multipleTokens:true,options:['a']}),[]);
  assert.deepEqual(values('choice.one',{label:'Test',choices:Array(101).fill(1)}),[]);
  assert.deepEqual(values('token.within',{feet:'30'}),[]);
  assert.deepEqual(values('operation.unknown',{}),[]);
});

test('i tiri semplici restituiscono dadi e bonus separati e riproducibili', () => {
  const expected = {value:12,dice:[1,8],bonus:3,formula:'2d8+3'};
  for (const args of [
    {formula:'2D8 + 3'}, {formula:'2d8',bonus:3}, {count:2,sides:8,bonus:3},
    {row:7,number:2,faces:8,bonus:3}
  ]) {
    const samples = [0,0.99999];
    const result = rollDice('dice.roll',args,()=>samples.shift());
    assert.deepEqual(result,expected);
    assert.equal(validateResult('dice.roll',args,result.value),12);
    assert.equal(samples.length,0);
  }
  assert.deepEqual(rollDice('dice.roll',{formula:'1d6-2'},()=>0),{value:-1,dice:[1],bonus:-2,formula:'1d6-2'});
  assert.equal(rollDice('dice.roll',{count:1,sides:4,rank:2},()=>0.5).value,3);
  assert.equal(rollDice('dice.roll',{number:2,faces:6,label:'Prova'},()=>0.5).value,8);
  assert.equal(rollDice('dice.roll',{count:1,sides:4,critical:false,type:'fire'},()=>0).value,1);
});

test('le formule ambigue e i tiri fuori limite restano manuali', () => {
  const never = () => assert.fail('Non era previsto un tiro');
  for (const formula of ['1d8rr8','{4}d6+@mod','1d6 + 1d4','0d8','101d4','1d1000001','1d1',
    '2d6 + 3 / 2','2d6+9007199254740991','1d6; alert(1)']) {
    assert.equal(rollDice('dice.roll',{formula},never),null);
  }
  for (const args of [{formula:'1d6+2',bonus:3},{count:1,sides:6,critical:true,type:'fire'},
    {count:-2,sides:8},{count:1.5,sides:8},{count:101,sides:8},{count:1,sides:1},
    {formula:'2d8',count:2,sides:8}]) assert.equal(rollDice('dice.roll',args,never),null);
  assert.equal(rollDice('damage.roll',{formula:'1d6'},never),null);
  for (const x of [NaN,Infinity,-0.01,1]) assert.equal(rollDice('dice.roll',{formula:'1d6'},()=>x),null);
});

test('ogni proposta sulle chiamate statiche dell’SDK è conforme al contratto', () => {
  const seen = new Set();
  const instructions = new Set(catalog.instructions.map(i => i.id));
  let choices = 0, rolls = 0;
  for (const {steps} of rules) for (const {op,args = {}} of steps) {
    if (instructions.has(op)) continue;
    const key = op + JSON.stringify(args);
    if (key.includes('$ref') || key.includes('$calc') || seen.has(key)) continue;
    seen.add(key);
    choices += values(op,args).length;
    const rolled = rollDice(op,args,()=>0.5);
    if (rolled) {
      assert.equal(validateResult(op,args,rolled.value),rolled.value);
      rolls++;
    }
  }
  assert.ok(choices > 0 && rolls > 0);
});
