// Offline: node --test scripts/test-npc-classic.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {actions,templates,rule,validatePlan} from '../assets/js/shared/khuzoe-rules.mjs';
import {readNpc} from '../assets/js/shared/khuzoe-blocks/editor/npc-sheet.mjs';
import {classicContext,classicCandidates,validateClassic,validateClassicContext,classicOptions,describeClassic,
  classicGuide,bindClassic,attackRefs,activityRefs} from '../assets/js/shared/khuzoe-blocks/editor/npc-classic.mjs';

const item=(itemId,name,activities={},data={})=>({itemId,name,type:'feat',definition:{activities,...data}});
const attack=(name,extra={})=>({type:'attack',name,activation:{type:'action'},...extra});
const create=(name,{activities={},fields={},others=[],catalog=4,uses=3}={})=>{
  const source={definition:{items:[item('abilityId',name,activities,fields),...others],editor:{automation:{composition:1,catalog}},resources:{legres:{max:uses}}}};
  const ability=readNpc(source).abilities[0];
  const ctx=classicContext(source,ability);
  return {source,ability,ctx,choices:classicCandidates(source,ability)};
};
const plan=(...rules)=>({version:1,rules});
const leg=plan({event:'incoming',action:'legendary'});
const def={main:{type:'utility'}};
const bite=item('biteId','Morso',{biteActivity:attack('Morso')});
const claw=item('clawId','Presa Vampirica',{clawActivity:attack('Presa Vampirica')});
const strike={event:'use',action:'strike',kind:'m1:a1',amount:'2'};
const strikes=plan(strike);

test('Resistenza leggendaria IT/EN. Portatore, usi nativi o della capacità e ID isolati',()=>{
  for(const name of ['Legendary Resistance (3/Day)','Resistenza leggendaria (3/giorno)','Resistenza Leggendaria','Legendary Resistance']){
    const {ctx,choices,source,ability}=create(name);
    assert.equal(choices.length,1);
    assert.equal(choices[0].exact,true);
    assert.deepEqual(choices[0].composition,validateClassic(leg,ctx));
    assert.deepEqual(bindClassic(choices[0].composition,source,ability),plan(...templates.legendary.rules));
    assert.match(describeClassic(choices[0].composition,ctx)[0],/portatore/);
    assert.equal(ctx.resistanceUses,3);
  }
  const fallback=create('Legendary Resistance',{uses:0,fields:{uses:{max:'5'}}});
  assert.equal(fallback.ctx.resistanceUses,5);
  assert.equal(fallback.choices[0].exact,true);
  const mismatch=create('Legendary Resistance (5/Day)');
  assert.equal(mismatch.choices[0].exact,false);
  const depleted=create('Legendary Resistance',{uses:0});
  assert.equal(depleted.choices[0].exact,false);
  assert.throws(()=>bindClassic(leg,depleted.source,depleted.ability),/usi/);
  const custom=create('Potere',{fields:{identifier:'legendary-resistance'}});
  assert.equal(custom.choices[0].exact,false);
  assert.equal(create('Resistenza leggendaria superiore',{fields:{description:'Resistenza leggendaria'}}).choices.length,0);
  assert.equal(create('Azioni leggendarie').choices.length,0);
  assert.equal(create('Legendary Resistance',{catalog:2}).choices.length,0);
});
test('Rigenerazione semplice e vampirica discriminano danni e interruzioni',()=>{
  const texts=[
    'Il vampiro recupera 25 punti ferita a inizio turno se ha almeno 1 PF e non si trova sotto la luce solare o in acqua corrente. Se subisce danni radiosi o danni da acqua santa la capacità non si attiva.',
    'The vampire regains 25 hit points at the start of its turn if it has at least 1 hit point and is not in sunlight or running water. Radiant damage or holy water stops this trait.'
  ];
  for(const description of texts){
    const c=create('Regeneration',{fields:{description}}).choices[0];
    assert.equal(c.exact,true);
    assert.deepEqual(c.composition.rules[0],{...templates.vampire.rules[0],amount:'25'});
  }
  const simple=create('Rigenerazione',{fields:{description:'Recupera 8 PF.'}}).choices[0];
  assert.equal(simple.exact,false);
  assert.equal(simple.composition.rules[0].action,'heal');
  assert.equal(simple.composition.rules[0].amount,'8');
  assert.equal(create('Rigenerazione',{fields:{description:'Recupera 8 PF. Non funziona con fuoco o acido.'}}).choices.length,0);
});
test('Nessuna diffusione degli ID originali, dei nomi riservati o degli attacchi esclusi',()=>{
  const forbidden=[
    {...bite,itemId:'hiddenID',name:'Nascosto',hidden:true},
    item('two','Privato',{other:attack('Segreto',{private:true})}),
    item('three','Poteri',{cost:attack('Costo',{consumption:{targets:[{type:'itemUses'}]}})}),
    item('four','Alternativa',{legend:attack('Leggendaria',{activation:{type:'legendary'}})}),
    item('five','Riflesso',{reaction:attack('Reazione',{activation:{type:'reaction'}})}),
    item('six','Supporto',{automated:attack('Esclusa',{midiProperties:{automationOnly:true}})}),
    item('seven','Forma',{hidden:attack('Segreto',{flags:{cat:{hidden:true}}})})
  ];
  const c=create('Multiattack',{activities:def,others:[bite,...forbidden,claw]});
  assert.deepEqual(c.ctx.attacks,[{id:'m1:a1',name:'Morso'},{id:'m2:a1',name:'Presa Vampirica'}]);
  assert.doesNotMatch(JSON.stringify(c.ctx),/biteId|clawId|clawActivity|biteActivity|main|abilityId|Segreto|Privato|Nascosto/);
  assert.deepEqual([...attackRefs(c.source,c.ability)],[['m1:a1','biteId:biteActivity'],['m2:a1','clawId:clawActivity']]);
  assert.throws(()=>validateClassicContext({...c.ctx,actorId:'leak'}));
  assert.throws(()=>validateClassicContext({...c.ctx,attacks:[{...c.ctx.attacks[0],id:'biteId:biteActivity'}]}));
  assert.throws(()=>validateClassicContext({...c.ctx,attacks:[{...c.ctx.attacks[0],name:'<script>'}]}));
  assert.equal(validateClassicContext(c.ctx),c.ctx);
});
test('Multiattacco limitato, alternative esplicite e risoluzione dei riferimenti solo in locale',()=>{
  const c=create('Multiattacco',{activities:def,others:[bite,claw],fields:{description:'Effettua due attacchi, solo uno dei quali può essere un attacco con morso.'}});
  assert.equal(c.choices.length,3);
  for(const option of c.choices){
    assert.equal(option.exact,false);
    const before=structuredClone(option.composition);
    const bound=bindClassic(option.composition,c.source,c.ability);
    assert.deepEqual(before,option.composition);
    assert.ok(bound.rules.every(r=>r.activity==='main'&&r.action==='strike'));
    assert.equal(bound.rules.reduce((n,r)=>n+Number(r.amount),0),2);
    assert.ok(bound.rules.reduce((n,r)=>n+(r.kind==='biteId:biteActivity'?Number(r.amount):0),0)<=1);
    assert.ok(!JSON.stringify(option).includes('biteId'));
  }
  const first=c.choices[0].composition;
  assert.notDeepEqual(bindClassic(first,c.source,c.ability),
    bindClassic(first,{definition:{...c.source.definition,items:[c.source.definition.items[0],claw,bite]}},c.ability));
  assert.throws(()=>validateClassic(plan({...strike,kind:'biteId:biteActivity'}),c.ctx));
  assert.throws(()=>validateClassic(plan({...strike,amount:'7'}),c.ctx));
  assert.throws(()=>validateClassic(plan({...strike,amount:'6'},{...strike,amount:'6'},strike),c.ctx));
  assert.equal(create('Multiattacco',{activities:def,others:[bite,claw]}).choices.length,0);
  const preset=create('Multiattack',{activities:def,others:[bite],fields:{description:'It makes three attacks.'}});
  assert.equal(preset.choices[0].composition.rules[0].amount,'3');
});
test('Una regola per ciascuna azione e verifica di entrambe le rappresentazioni',()=>{
  const src=create('Test',{activities:{...def,hit:{type:'attack',damage:{parts:[{number:2}]}},save:{type:'save'},heal:{type:'heal'}},others:[bite]});
  const all=classicOptions(src.ctx);
  assert.equal(Object.keys(all.actions).length,31);
  assert.equal(Object.keys(all.events).length,15);
  assert.equal(Object.keys(all.conditions).length,12);
  assert.equal(Object.keys(all.templates).length,18);
  const builder={};
  for(const t of Object.values(templates))for(const r of t.rules)builder[r.action]=r;
  for(const id of ['absorb','corrupt','convert','reduce','weaken','magicWard'])builder[id]={event:'incoming',action:id,kind:['absorb','corrupt','convert'].includes(id)?'fire':''};
  Object.assign(builder,{
    temp:{event:'start',action:'temp',amount:'5'},spend:{event:'start',action:'spend',amount:'2'},
    strike, tick:{event:'hit',action:'tick',amount:'2d6',kind:'cold',rounds:2},
    progress:{...builder.progressCurse,action:'progress'},
    resist:{event:'aura',action:'resist',kind:'fire',cap:10},immune:{event:'aura',action:'immune',kind:'cold',cap:15},
    pull:{...builder.push,action:'pull'},hazard:{...builder.leech,action:'hazard'},
    invert:{event:'incoming',action:'invert',kind:'fire'}
  });
  assert.deepEqual(Object.keys(builder).sort(),Object.keys(actions).sort());
  for(const [id,r] of Object.entries(builder)){
    const local=validateClassic(plan(r.event==='use'?{...r,activity:'a1'}:r),src.ctx);
    assert.deepEqual(validateClassic(local,src.ctx),local,id);
    const bound=bindClassic(local,src.source,src.ability);
    validatePlan(bound,src.source.definition.items[0].definition.activities,{items:src.source.definition.items,except:src.ability.itemId});
    assert.ok(describeClassic(local,src.ctx)[0],id);
    assert.ok(classicGuide(src.ctx).includes('"'+id+'"'));
  }
});
test('Nessuna scelta arbitraria fra attività omonime, nessun invio al mondo sbagliato',()=>{
  const c=create('Veleno al colpo',{activities:{segreta:attack('Nascosta',{hidden:true}),one:attack('Colpo'),two:attack('Colpo')}});
  assert.deepEqual([...activityRefs(c.source,c.ability)],[['a1','one'],['a2','two']]);
  assert.equal(c.choices.length,2);
  assert.ok(c.choices.every(x=>!x.exact));
  assert.throws(()=>validateClassic(plan(...templates.poison.rules),c.ctx),/quale attività/);
  assert.deepEqual(c.choices.map(x=>bindClassic(x.composition,c.source,c.ability).rules[0].activity),['one','two']);
  const offline=structuredClone(c.source);
  delete offline.definition.editor;
  const ctx=classicContext(offline,c.ability);
  assert.equal(ctx.catalog,0);
  assert.deepEqual(validateClassic(c.choices[0].composition,ctx),c.choices[0].composition);
  assert.throws(()=>bindClassic(c.choices[0].composition,offline,c.ability),/Risincronizza/);
  for(const flags of [{program:{}},{composition:leg},{npcRules:{activities:{one:{}}}}]){
    const copy=structuredClone(c.source);
    copy.definition.items[0].definition.flags={'khuzoe-automations':flags};
    assert.throws(()=>bindClassic(c.choices[0].composition,copy,c.ability),/già/);
  }
});
test('Duplicati nativi e valori arbitrari sono respinti prima di accodare',()=>{
  const d=create('Test',{activities:{hit:attack('Colpo',{damage:{parts:[{number:1}]},effects:[{_id:'A'}]}),heal:{type:'heal'}}});
  const damage=rule({event:'hit',action:'damage',amount:'3d8',kind:'fire'});
  for(const invalid of [
    {...damage,script:'test'},damage,{...damage,when:'stacks',compare:'25',amount:'1+eval(3)'},templates.poison.rules[0],
    {event:'use',action:'heal',amount:'1',activity:'a2'}, {...strike,kind:'m9:a7'},
    {...damage,action:'no'}, {...damage,event:'__proto__'}, {...damage,ask:'true'}, {...damage,activity:'hit'},
    {...templates.legendary.rules[0],activity:'a1'}
  ])assert.throws(()=>validateClassic(plan(invalid),d.ctx));
  assert.throws(()=>validateClassic(plan(...leg.rules,...leg.rules),d.ctx),/identica/);
  assert.throws(()=>validateClassic({...leg,version:2},d.ctx));
  assert.throws(()=>validateClassic({version:1,rules:[]},d.ctx));
});
test('Tutti i 18 modelli sono riproponibili su schede con attività compatibili',()=>{
  const activities={main:{type:'utility'},hit:{type:'attack',damage:{parts:[{number:2}]}},heal:{type:'heal'},save:{type:'save'}};
  for(const [id,t] of Object.entries(templates)){
    const c=create(t.name,{activities});
    assert.ok(c.choices.length>0,t.name);
    for(const option of c.choices){
      assert.match(option.id,new RegExp('^classic[.]'+id+'(?:[.]|$)'));
      if(c.choices.length>1)assert.equal(option.exact,false);
      const bound=bindClassic(option.composition,c.source,c.ability);
      if(id==='vitality')assert.deepEqual(bound.rules.map(r=>r.action),['echo']);
      if(id==='fire')assert.deepEqual(bound.rules.map(r=>r.action),['damage','reset','add']);
    }
  }
});
