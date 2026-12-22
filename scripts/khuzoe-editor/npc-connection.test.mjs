import assert from 'node:assert/strict';
import test from 'node:test';
import {SDK,PROGRAM_PATH,compileBinding} from '../../assets/js/shared/khuzoe-blocks/binding.mjs';
import {npcConnection} from '../../assets/js/shared/khuzoe-blocks/editor/npc-connection.mjs';
import {readNpc} from '../../assets/js/shared/khuzoe-blocks/editor/npc-sheet.mjs';
import {projectFrom} from '../../assets/js/shared/khuzoe-blocks/editor/model.mjs';
import {approvals,readyForBatch} from '../../assets/js/shared/khuzoe-blocks/editor/npc-session.mjs';
import {localExamples} from '../../assets/js/shared/khuzoe-blocks/local-examples.mjs';

const program=(steps=[{op:'damage.apply',args:{amount:8,type:'fire'}}],on='activity.use')=>({
  version:1,sdk:SDK,activity:'fire',entry:'prova.danno',manifest:{version:1,rules:[{id:'prova.danno',on,steps}]}
});
const make=()=>{
  const item={itemId:'idNC',transferId:'a:Npc1',type:'feat',name:'Braci',definition:{
    description:'Infligge 8 danni da fuoco',activities:{fire:{name:'Scintilla',type:'utility'}}}};
  const actor={worldId:'volcano',actorId:'idA',actorType:'npc',revision:4,name:'Idra',
    permissions:{isEditor:true,canEditStats:true},definition:{items:[item],editor:{automation:{program:1,sdk:SDK}}}};
  const fresh=structuredClone(actor); fresh.revision++;
  let current=actor;
  const bridge={current:()=>current,active:()=>true,campaign:()=>'Cripta',accept(doc,cmd){
    current={...doc,sync:{commands:cmd?[cmd]:[]}};
  }};
  const calls=[];
  const app={auth:{getToken:()=>'test'},api:{
    async get(endpoint,options){calls.push({endpoint,options});return {data:fresh};},
    async post(endpoint,body,options){
      calls.push({endpoint,options,body});
      return {command:{...structuredClone(body),id:'command-01',status:'pending'}};
    }
  }};
  const connection=npcConnection({actor,app,campaign:'Cripta',bridge});
  const sheet=readNpc(actor);
  const row={ability:sheet.abilities[0],project:projectFrom({...program(),title:'Braci',trial:{input:{damage:15},replies:{},iterations:{}}}),
    status:'generated',origin:'astra'};
  const values=new Map();
  const storage={getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v)};
  const store=approvals(storage,'Cripta',sheet);
  return {actor,fresh,app,item,sheet,row,store,storage,bridge,calls,...connection};
};

test('una sola scrittura dopo approvazione, limitata al programma, conferma dalla scheda',async()=>{
  const {row,store,inspect,send,calls,bridge,fresh}=make();
  assert.equal(inspect(row).state,'ready');
  await assert.rejects(send(row),/Approva/);
  assert.equal(calls.length,0);
  store.approve(row);
  const first=send(row);
  await assert.rejects(send(row));
  assert.equal((await first).state,'queued');
  assert.equal(calls.length,2);
  assert.equal(calls[0].options.cache,false);
  assert.equal(calls[1].options.campaignId,'Cripta');
  assert.equal(calls[1].endpoint,'api/managed-actors/volcano/idA/commands');
  const body=calls[1].body;
  assert.equal(body.expectedRevision,5);
  assert.deepEqual(body.target,{itemId:'idNC',transferId:'a:Npc1'});
  assert.equal(body.patches.length,1);
  assert.deepEqual(JSON.parse(JSON.stringify(body.patches[0])),{path:PROGRAM_PATH,baseValue:null,value:program()});
  assert.equal(inspect(row).state,'queued');
  await assert.rejects(send(row));
  fresh.definition.items[0].definition.flags={'khuzoe-automations':{program:program()}};
  bridge.accept(fresh);
  assert.equal(inspect(row).state,'connected');
  assert.equal(readNpc(fresh).abilities[0].existing,true);
  fresh.definition.items[0].definition.flags['khuzoe-automations'].program.manifest.rules[0].steps[0].args.amount=6;
  assert.equal(inspect(row).state,'blocked');
  assert.equal(calls.length,2);
});
test('non si sceglie in silenzio tra due attività, nemmeno con lo stesso nome',async()=>{
  const {actor,fresh,item,inspect,row,store,calls,send}=make();
  item.definition.activities.flame={name:'Scintilla',type:'utility'};
  fresh.definition=structuredClone(actor.definition);
  store.approve(row);
  assert.equal(inspect(row).choices.length,2);
  await assert.rejects(send(row),/Scegli/);
  row.destination='flame';
  await send(row);
  assert.equal(calls[1].body.patches[0].value.activity,'flame');
});
test('rifiuta modifiche concorrenti, oggetti ambigui e cambio campagna, nessun invio o retry',async()=>{
  for(const change of [
    d=>d.actorId='altro',d=>d.permissions.isEditor=false,d=>d.actorType='character',
    d=>d.definition.items.push(structuredClone(d.definition.items[0])),
    d=>d.definition.items[0].transferId='altro',d=>d.definition.items[0].definition.activities.fire.type='save',
    d=>d.definition.items[0].definition.flags={'khuzoe-automations':{composition:{rules:[{}]}}},
    d=>d.definition.editor.automation.sdk='altro',
    d=>d.sync={commands:[{status:'failed',target:{itemId:'idNC'}}]},
    d=>d.sync={commands:[{status:'pending',target:{type:'Item',id:'idNC'}}]}
  ]){
    const c=make();
    c.store.approve(c.row);change(c.fresh);
    await assert.rejects(c.send(c.row));
    assert.equal(c.calls.length,1);
  }
  const c=make();c.store.approve(c.row);
  c.bridge.campaign=()=>'altra';
  await assert.rejects(c.send(c.row),/campagna/);
  assert.equal(c.calls.length,0);
  c.bridge.campaign=()=>'Cripta';
  let writes=0;c.app.api.post=async()=>{writes++;throw Object.assign(Error('Conflitto'),{code:'VERSION_CONFLICT'});};
  await assert.rejects(c.send(c.row),/Conflitto/);
  assert.equal(writes,1);
  c.store.checkSaved(c.row);
  assert.equal(readyForBatch({ability:{},status:'missing',connection:'queued'}),false);
});
test('il contratto ammette il Pugno sul tiro della scheda e controlla i rami prima di qualsiasi effetto',()=>{
  const activities={fire:{type:'attack'}};
  const {entry,manifest}=localExamples[0];
  const punch={...program(),entry,manifest};
  assert.ok(compileBinding(punch,activities).describe(entry).ports.includes('counter.streak'));
  assert.throws(()=>compileBinding(punch,{fire:{type:'utility'}}),/attacco/);
  assert.throws(()=>compileBinding(punch,{fire:{type:'attack',damage:{parts:[{}]}}}),/due volte/);
  assert.throws(()=>compileBinding(program(undefined,'damage.after'),activities),/Evento/);
  for(const step of [{op:'attack.fake'},{op:'effect.apply',args:{changes:[['flags.any','1d6']],seconds:30}},
    {op:'condition.apply',args:{status:'foo'}},{op:'save.roll',args:{ability:'str',dc:120}},
    {op:'dice.roll',args:{formula:'@macro'}},{op:'damage.apply',args:{type:'cold',amount:{$ref:'input.example'}}}]){
    assert.throws(()=>compileBinding(program([step]),activities));
  }
  const action=program([{op:'hp.temporary',args:{amount:5}}],'turn.start');
  assert.throws(()=>compileBinding(action,activities));
  action.activity='';
  assert.equal(compileBinding(action,{}).describe(action.entry).on,'turn.start');
  const invalid=program();invalid.manifest.rules.push({id:'extra',on:'activity.use',steps:[{op:'return',args:{value:null}}]});
  assert.throws(()=>compileBinding(invalid,activities),/scollegati/);
});
test('non installa programmi parziali, profili nativi o revisioni obsolete della bozza',()=>{
  const {actor,row,inspect,store,storage}=make();
  row.candidate={partial:true};
  assert.equal(inspect(row).state,'blocked');
  row.candidate=null;
  actor.definition.items[0].definition.programManaged=true;
  assert.equal(inspect(row).state,'managed');
  delete actor.definition.items[0].definition.programManaged;
  store.approve(row);
  const original=storage.getItem;storage.getItem=k=>JSON.stringify({...JSON.parse(original(k)),revision:'rev-altro'});
  assert.throws(()=>store.checkSaved(row),/cambiata/);
});
