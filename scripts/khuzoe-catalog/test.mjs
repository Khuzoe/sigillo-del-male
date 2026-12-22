import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { catalog, operation, search, schemaFor, contractFor, validateArgs, validateResult, checkManifest }
  from '../../assets/js/shared/khuzoe-blocks/index.mjs';
import { calc, ref, compile, operators } from '../../assets/js/shared/khuzoe-blocks/runtime/core.mjs';
import { compose } from '../../assets/js/shared/khuzoe-blocks/runtime/compose.mjs';
import { createClient } from '../../assets/js/shared/khuzoe-blocks/runtime/client.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const dir = resolve(process.env.KHUZOE_SDK ?? resolve(here,'../../output/khuzoe-blocks',catalog.moduleVersion));
const load = name => JSON.parse(readFileSync(resolve(dir,name + '.json'),'utf8'));
const manifest = load('manifest'), contracts = load('contracts'), directory = load('directory');
const rule = (...steps) => [{id:'test',on:'use',steps}];
const step = (op,args,as) => ({op,args,...(as && {as})});
const one = (...args) => checkManifest(rule(step(...args)));

test('export fissato, descrizioni e file generati coincidono', () => {
  execFileSync(process.execPath,[resolve(here,'build.mjs'),'--check',dir]);
  assert.equal(catalog.moduleVersion,load('khuzoe-blocks').moduleVersion);
  assert.equal(catalog.formatVersion,manifest.version);
  assert.equal(Object.keys(contracts.ports).length,435);
  assert.deepEqual(catalog.extensions,['counter.streak']);
  assert.deepEqual(catalog.operations.map(o => o.id),[...Object.keys(contracts.ports),...catalog.extensions]);
  assert.deepEqual(catalog.instructions.map(o => o.id),['guard','set','return']);
  assert.deepEqual(catalog.operators.map(o => o.id),operators);
  assert.deepEqual(operators,contracts.operators);
  assert.equal(operators.length,25);
  assert.throws(() => { catalog.operations[0].label = 'altro'; });
  assert.throws(() => { operation('token.within').parameters.feet.types.push('string'); });
  assert.equal(search('distanza token',{kind:'read'}).some(o => o.id === 'token.within'),true);
  assert.equal(search('reazione possessore',{kind:'choice'}).some(o => o.id === 'reaction.offer'),true);
  assert.throws(() => operation('constructor'));
  assert.throws(() => contractFor('token.within',['feet','feet']));
});

test('ogni firma ha schema chiuso, parametri, risultato e corrispondenza esatta', () => {
  let total = 0, fields = 0;
  for (const op of catalog.operations) {
    assert(op.label && op.description && op.kind);
    fields += Object.keys(op.parameters).length;
    const schema = JSON.parse(JSON.stringify(schemaFor(op.id)));
    const expected = op.id === 'counter.streak' ?
      [{fields:['family','threshold','hit'],readsResult:true}] : contracts.ports[op.id];
    assert.equal(schema.oneOf.length,expected.length);
    for (const [i,{fields,readsResult}] of expected.entries()) {
      total++;
      const contract = contractFor(op.id,[...fields].reverse());
      assert.equal(contract.readsResult,readsResult);
      assert(contract.returns.length > 0 && !contract.returns.includes('any'));
      if (readsResult) assert(contract.returns.some(t => t !== 'void'));
      const shape = schema.oneOf[i];
      assert.deepEqual(shape.required,fields);
      assert.deepEqual(Object.keys(shape.properties),fields);
      assert.equal(shape.additionalProperties,false);
      for (const key of fields) {
        const param = contract.parameters[key];
        assert(param.label && param.types.length && !param.types.includes('any'));
        assert.deepEqual([shape.properties[key].type].flat(),param.types);
      }
      assert.throws(() => contractFor(op.id,[...fields,'unknownOption']));
    }
  }
  assert.equal(total,902);
  assert.equal(fields,1138);
});

test('controllo integrale dei programmi, dei riferimenti e delle dipendenze', () => {
  const view = checkManifest(manifest);
  const direct = compile(manifest);
  assert.equal(view.programs,7228);
  assert.equal(view.steps,52454);
  assert.equal(view.events,470);
  assert.equal(view.variants,901);
  assert.equal(view.transactions,788);
  assert(view.deferred > 0 && view.resolved > 0);
  assert.equal(view.run,undefined);
  assert.equal(view.programs,contracts.rules.length);
  for (const {id,on,inputs,ports,composedPorts} of contracts.rules) {
    const linked = view.describe(id);
    assert.deepEqual(direct.describe(id),{id,on,inputs,ports});
    assert.deepEqual(linked.ports,composedPorts,id);
    assert(view.forEvent(on).includes(id));
  }
});

test('ogni operatore accetta i limiti dichiarati e rifiuta arità estranee', () => {
  for (const op of catalog.operators) {
    const build = n => compile(rule(step('return',{value:calc(op.id,...Array(n).fill(1))})));
    build(op.minArgs);
    build(op.maxArgs);
    assert.throws(() => build(op.minArgs - 1));
    assert.throws(() => build(op.maxArgs + 1));
  }
});

test('il client portabile conserva l’edizione e il ripiego su 2014', () => {
  const client = createClient({directory,manifest});
  assert.equal(directory.rows.length,2093);
  assert.equal(directory.rows.filter(r => r.status === 'partial').length,331);
  const heat = {type:'spell',identifier:'heat-metal',edition:2024};
  assert.equal(client.select(heat).fallback,true);
  assert.equal(client.select(heat).row.edition,2014);
  assert.equal(client.select({...heat,fallback:false}),null);
  assert.equal(client.select({...heat,identifier:'aid'}).row.edition,2024);
});

test('argomenti reali, limiti, scelte e combinazioni incompatibili', () => {
  assert.deepEqual(validateArgs('dice.roll',{count:2,sides:8}),{count:2,sides:8});
  assert.deepEqual(validateArgs('dice.roll',{formula:'2d8'}),{formula:'2d8'});
  for (const args of [{count:2},{count:1.5,sides:6},{count:2,sides:1},{formula:'  '},
    {formula:'2d8',count:2,sides:8},{count:2,sides:6,extra:true}]) assert.throws(() => validateArgs('dice.roll',args));
  assert.throws(() => validateArgs('token.within',{feet:-1}));
  assert.throws(() => validateArgs('token.within',{feet:'30'}));
  assert.equal(operation('token.within').parameters.feet.unit,'ft');
  assert.equal(validateArgs('roll.add',{amount:-5}).amount,-5);
  assert.throws(() => validateArgs('activity.use',{consume:false}));
  validateArgs('activity.use',{consume:{spellSlot:false,resources:false,action:false}});
  validateArgs('activity.use',{consume:false,targets:[]});
  const request = {minimum:1,maximum:10,suggested:2};
  assert.throws(() => validateArgs('number.request',{...request,maximum:0}));
  assert.throws(() => validateResult('number.request',request,11));
  assert.equal(validateResult('number.request',request,3),3);
  const menu = {label:'Opzioni',labels:['a','b','c'],indices:[0,2]};
  assert.equal(validateResult('choice.index',menu,undefined),null);
  assert.equal(validateResult('choice.index',menu,2),2);
  assert.throws(() => validateResult('choice.index',menu,1));
  assert.throws(() => validateArgs('choice.index',{...menu,indices:[3]}));
  assert.throws(() => validateResult('choice.one',{label:'Danno',choices:['cold']},'fire'));
  assert.throws(() => validateResult('resource.pay',{pool:'ki',amount:1},'ok'));
});

test('vincoli annidati per dadi, effetti e varianti delle reazioni', () => {
  const args = params => ({cost:null,params});
  validateArgs('damage.replaceDie',args({faces:8}));
  assert.throws(() => validateArgs('damage.replaceDie',args({faces:13})));
  assert.throws(() => validateArgs('damage.chooseBonus',args({formula:'1d6',types:[]})));
  assert.throws(() => one('damage.chooseBonus',args({formula:'bad',types:ref('input.types')})));
  const effect = fields => args({kind:'flight',seconds:60,changes:[{field:'flightSpeed',...fields}]});
  validateArgs('effect.attach',effect({feet:30}));
  for (const f of [{},{feet:0},{feet:30,value:'5'},{feet:30,other:true}])
    assert.throws(() => validateArgs('effect.attach',effect(f)));
  const flash = {bonus:4,label:'Flash of Genius'};
  assert.equal(validateResult('reaction.offer',flash,false),false);
  assert.throws(() => validateResult('reaction.offer',flash,'pact'));
  const spell = {label:'Egida',damage:15,slots:[{slot:'pact',level:3}]};
  assert.equal(validateResult('reaction.offer',spell,'pact'),'pact');
  assert.throws(() => validateResult('reaction.offer',spell,'spell1'));
  assert.throws(() => validateResult('reaction.offer',spell,{slot:'pact',level:3}));
  const transfer = {amount:8,entries:[{limited:true}],transfer:4};
  assert.throws(() => validateResult('reaction.offer',transfer,{}));
  assert.deepEqual(validateResult('reaction.offer',transfer,{limited:true}),{limited:true});
  const movement = {step:10,maximum:5,sides:6};
  assert.deepEqual(contractFor('movement.request',Object.keys(movement)).resultPaths,['dice','feet','skip']);
  validateResult('movement.request',movement,{feet:35});
  validateResult('movement.request',movement,{dice:-1,skip:true});
  assert.throws(() => validateResult('movement.request',movement,{dice:9}));
  assert.throws(() => validateResult('hp.confirm',{amount:5},'unexpected'));
});

test('rifiuta dati estranei, riferimenti non disponibili, cicli e calcoli impossibili', () => {
  let accessed = false;
  const unsafe = { get feet() { accessed = true; return 30; } };
  const cyclic = {}; cyclic.self = cyclic;
  for (const value of [unsafe,cyclic,{feet:Infinity},{feet:NaN},{feet:()=>1},Object.create({feet:1}),
    JSON.parse('{"__proto__":{},"feet":30}')]) assert.throws(() => validateArgs('token.within',value));
  assert.throws(() => one('token.within',unsafe));
  assert.equal(accessed,false);
  assert.throws(() => checkManifest({version:2,rules:[]}));
  assert.throws(() => one('host.evaluate',{}));
  assert.throws(() => one('token.within',{feet:ref('later')}));
  assert.throws(() => one('token.within',{feet:calc('eq',1,1)}));
  assert.throws(() => one('resource.pay',{pool:'ki',amount:calc('sub',1,2)}));
  assert.throws(() => one('set',{value:calc('div',1,0)},'bad'));
  one('set',{value:calc('if',false,calc('div',1,0),42)},'ok');
  assert.throws(() => one('program.run',{program:'test',input:{}}));
  assert.throws(() => one('program.run',{program:'missing',input:{}}));
  assert.throws(() => one('program.run',{program:ref('input.name'),input:{}}));
  assert.throws(() => one('action.publish',{programs:['missing'],commands:[],tick:null,remaining:null,concentration:false,seconds:0}));
  assert.equal(one('token.within',{feet:ref('input.range')}).deferred,1);
  assert.throws(() => checkManifest(rule(step('token.within',{feet:1},'near'),
    step('dice.roll',{count:ref('near'),sides:6}))));
});

test('Flash of Genius con destinatario, rinuncia, distanza da ricontrollare e bonus sul tiro', async () => {
  const engine = compose(manifest);
  const recipient = {assigned:true,assignedOnline:['owner'],explicit:false,explicitOnline:[],
    playerOwned:true,ownersOnline:['roller','owner'],gm:'gm'};
  assert.equal(engine.evaluate('response.recipient',recipient),'owner');
  assert.equal(engine.evaluate('response.recipient',{...recipient,assignedOnline:[]}),null);
  assert.equal(engine.evaluate('response.recipient',{...recipient,assignedOnline:['a','b']}),null);
  const play = async (choice,stillNear) => {
    const calls = [];
    let checks = 0;
    const handlers = Object.fromEntries(engine.describe('gear.flash').ports.map(id => [id,async raw => {
      const args = validateArgs(id,raw);
      calls.push(id);
      let reply = true;
      if (id === 'reaction.offer') {
        assert.equal(args.bonus,4);
        reply = choice;
      }
      if (id === 'token.within') {
        assert.equal(args.feet,30);
        reply = ++checks === 1 || stillNear;
      }
      if (id === 'roll.add') assert.equal(args.value,4);
      return validateResult(id,args,reply);
    }]));
    await engine.run('gear.flash',{kind:'save',modifier:4,uses:1},handlers);
    return calls;
  };
  const offer = ['token.within','reaction.offer'];
  assert.deepEqual(await play(false,true),offer);
  assert.deepEqual(await play(true,false),[...offer,'token.within']);
  assert.deepEqual(await play(true,true),[...offer,'token.within','resource.reserve','roll.add']);
});

test('pagamento e conferma richiedono le rispettive guardie e una compensazione compatibile', async () => {
  const cost = {pool:'ki',amount:1};
  const pay = {...step('resource.pay',cost,'paid'),rollback:'resource.refund'};
  const commit = {...step('flow.commit',{},'confirmed'),commit:true};
  const paid = step('guard',{test:ref('paid'),otherwise:false});
  const confirmed = step('guard',{test:ref('confirmed'),otherwise:false});
  const roll = step('dice.roll',{formula:'1d6'},'total');
  const done = step('return',{value:ref('total')});
  assert.throws(() => checkManifest(rule(pay,roll,commit,confirmed)));
  assert.throws(() => checkManifest(rule(pay,paid,roll,commit)));
  assert.throws(() => checkManifest(rule({...pay,rollback:'resource.pay'},paid,commit,confirmed)));
  assert.throws(() => checkManifest(rule(pay,paid,{...commit,op:'flow.active'},confirmed)));
  const example = rule(pay,paid,roll,commit,confirmed,done);
  const engine = compose(checkManifest(example).manifest);
  const run = async (canPay,canCommit,interrupt) => {
    const calls = [];
    const controller = new AbortController();
    const host = Object.fromEntries(engine.describe('test').ports.map(id => [id,async raw => {
      const args = validateArgs(id,raw);
      calls.push(id);
      if (id === 'resource.refund') assert.deepEqual(args,cost);
      if (id === 'dice.roll' && interrupt) controller.abort();
      const result = {'resource.pay':canPay,'flow.commit':canCommit,'dice.roll':4}[id];
      return validateResult(id,args,result);
    }]));
    const pending = engine.run('test',{},host,{signal:controller.signal});
    if (interrupt) await assert.rejects(pending,{name:'AbortError'});
    else assert.equal(await pending,canPay && canCommit ? 4 : false);
    return calls;
  };
  const spent = ['resource.pay','dice.roll'];
  assert.deepEqual(await run(false,true,false),['resource.pay']);
  assert.deepEqual(await run(true,true,false),[...spent,'flow.commit']);
  assert.deepEqual(await run(true,false,false),[...spent,'flow.commit','resource.refund']);
  assert.deepEqual(await run(true,true,true),[...spent,'resource.refund']);
});
