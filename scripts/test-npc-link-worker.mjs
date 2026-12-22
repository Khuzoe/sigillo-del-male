import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {validateBinding as validateLocal} from '../assets/js/shared/khuzoe-blocks/binding.mjs';
import {checkManifest as preflight} from '../assets/js/shared/khuzoe-blocks/preflight.mjs';
import {validatePlan as validateKhuzoePlan} from '../assets/js/shared/khuzoe-rules.mjs';
import {nativeEditablePath,nativeValidateChanges,nativeEqual} from '../assets/js/shared/npc-native-model.mjs';

// Execute the deployed handlers against an isolated in-memory campaign. The
// import-free harness follows test-managed-actor-roundtrip.mjs, with real SDK
// validators and synthetic identities instead of a network connection.
const source=await readFile(new URL('../workers/main-worker/src/index.js',import.meta.url),'utf8');
const sandbox={Request,Response,Headers,URL,URLSearchParams,TextEncoder,TextDecoder,structuredClone,crypto,
  console,atob,btoa,setTimeout,clearTimeout,CalendarStoreBase:class{},ActorCardGeneration:class{},
  managedActorWritesPaused:()=>false,validateKhuzoePlan,nativeEqual,
  validateBinding:(...args)=>validateLocal(...structuredClone(args)),checkManifest:value=>preflight(structuredClone(value))};
vm.runInNewContext(source.replace(/^import [^;]*;\r?\n/gm,'').replace(/^export \{.*;\r?\n/gm,'')
  .replace(/^export class /gm,'class ').replace('export default {','const worker = {')+
  'authorizeManagedActorStatsWrite=async (req,env)=>({source:"site",isEditor:env.dm,user:{id:"example"}});'+
  'globalThis.api={handleManagedActorCommandEnqueue,handleManagedActorCommandList,handleManagedActorCommandAck,'+
  'matchManagedActorCommandRoute,managedActorCommandIsSatisfied,normalizeManagedActorCommandPatch,'+
  'managedActorDocumentKey,managedActorCommandQueueKey};',sandbox);
const {api}=sandbox;
const path='flags.khuzoe-automations.program';
const makeProgram=()=>({version:1,sdk:'0.56.2',entry:'prova.danno',activity:'act1',manifest:{version:1,rules:[
  {id:'prova.danno',on:'activity.use',steps:[{op:'damage.apply',args:{amount:8,type:'fire'}}]}
]}});
const patch=()=>({path,baseValue:null,value:makeProgram()});
const target={itemId:'id1',transferId:'hero:weapon1'};
const syncHeaders={'X-Cripta-Inventory-Secret':'local-test','X-Khuzoe-Sync-Contract':'1','X-Khuzoe-Foundry-Generation':'14'};
function world(){
  const url='https://worker.test/api/managed-actors/world/npc/commands';
  const route=api.matchManagedActorCommandRoute(new URL(url).pathname);
  const db=new Map(), actorKey=api.managedActorDocumentKey('test','world','npc');
  const queueKey=api.managedActorCommandQueueKey('test','world');
  const env={dm:true,INVENTORY_SYNC_SECRET:'local-test',SIGILLO_KV:{
    get:async k=>db.get(k)??null,put:async(k,v)=>db.set(k,v)
  }};
  const item={...target,type:'feat',definition:{activities:{act1:{type:'utility'}},flags:{'khuzoe-automations':{}}}};
  const actor={...route,actorType:'npc',revision:4,definition:{items:[item],editor:{automation:{program:1,sdk:'0.56.2',composition:1}}}};
  const post=async(overrides={},ai='')=>{
    db.set(actorKey,JSON.stringify(actor));
    const req=new Request(url,{method:'POST',body:JSON.stringify({campaignId:'test',kind:'item.update',expectedRevision:4,target,patches:[patch()],...overrides})});
    const result=await api.handleManagedActorCommandEnqueue(req,route,'test',env,{},null,ai);
    return {status:result.status,...await result.json()};
  };
  const list=()=>api.handleManagedActorCommandList(new Request('https://worker.test/api/managed-actor-commands/world',{headers:syncHeaders}),route,'test',env);
  const ack=id=>api.handleManagedActorCommandAck(new Request('https://worker.test/api/managed-actor-commands/world/ack',
    {method:'POST',headers:syncHeaders,body:JSON.stringify({campaignId:'test',results:[{id,status:'applied'}]})}),route,'test',env);
  const queue=()=>JSON.parse(db.get(queueKey)??'{"commands":[]}');
  const seed=cmd=>db.set(queueKey,JSON.stringify({commands:[cmd]}));
  return {actor,item,env,post,list,ack,queue,seed,flags:item.definition.flags['khuzoe-automations']};
}
test('approvazione del DM, coda idempotente, lettura di Wiki Sync e conferma',async()=>{
  const {post,actor,flags,queue,list,ack}=world();
  const first=await post();
  assert.equal(first.status,202,first.error);
  assert.equal(first.command.status,'pending');
  assert.equal((await post()).command.id,first.command.id);
  assert.equal(queue().commands.length,1);
  assert.equal(queue().version,1);
  const [delivered]=(await (await list()).json()).commands;
  assert.equal(delivered.id,first.command.id);
  assert.deepEqual(delivered.patches,[patch()]);
  assert.equal(api.managedActorCommandIsSatisfied(actor,delivered),false);
  flags.program=makeProgram();
  assert.equal(api.managedActorCommandIsSatisfied(actor,delivered),true);
  flags.program.manifest.rules[0].steps[0].args.amount='8';
  assert.equal(api.managedActorCommandIsSatisfied(actor,delivered),false);
  flags.program=makeProgram();
  assert.equal((await ack(delivered.id)).status,200);
  assert.equal(queue().commands.length,0);
  assert.equal((await post()).code,'NPC_PROGRAM_EXISTS');
});
test('nessun invio da non DM, assistente diretto, PG o mondo incompatibile',async()=>{
  const {env,post,actor,queue}=world();
  env.dm=false;
  assert.equal((await post()).status,403);
  env.dm=true;
  assert.equal((await post({},'assistant')).status,403);
  actor.actorType='character';
  assert.equal((await post()).status,403);
  actor.actorType='npc';
  assert.equal((await post({expectedRevision:3})).code,'VERSION_CONFLICT');
  actor.definition.editor.automation.sdk='0.56.1';
  assert.equal((await post()).code,'NPC_PROGRAM_VERSION');
  delete actor.definition.editor;
  assert.equal((await post()).code,'NPC_PROGRAM_VERSION');
  assert.equal(queue().commands.length,0);
});
test('la destinazione è esatta e il programma passa per i contratti condivisi',async()=>{
  const {item,post,actor,queue}=world();
  assert.equal(api.normalizeManagedActorCommandPatch(patch()),null);
  for(const changes of [{target:{itemId:'other'}},{target:{itemId:target.itemId}},
      {target:{transferId:target.transferId}},{target:{...target,itemId:'other'}},{kind:'actor.update'},
      {patches:[patch(),{path:'name',value:'Diverso'}]},{patches:[{...patch(),baseValue:{}}]},
      {patches:[{path,value:makeProgram()}]}])assert.ok((await post(changes)).status>=400);
  for(const mutate of [v=>v.activity='assente',v=>v.entry='ignoto',v=>v.code='extra',
      v=>v.manifest.rules[0].steps[0].op='ignoto',v=>v.manifest.rules[0].steps[0].args.amount='otto']){
    const changed=patch();
    mutate(changed.value);
    assert.equal((await post({patches:[changed]})).code,'INVALID_PATCH');
  }
  actor.definition.items.push({...item});
  assert.equal((await post()).code,'NPC_PROGRAM_TARGET');
  actor.definition.items.pop();
  item.definition.activities.act1.type='damage';
  assert.equal((await post()).code,'INVALID_PATCH');
  assert.equal(queue().commands.length,0);
});
test('rispetta regole preesistenti e non sostituisce richieste concorrenti sullo stesso elemento',async()=>{
  const {post,flags,queue,seed}=world();
  for(const [key,value] of [['composition',{rules:[{}]}],['npcRules',{activities:{act1:{}}}],['program',makeProgram()]]){
    flags[key]=value;
    assert.equal((await post()).code,'NPC_PROGRAM_EXISTS');
    delete flags[key];
  }
  const previous={id:'old',actorId:'npc',kind:'item.update',target,patches:[{path:'name',value:'Altro'}],status:'pending'};
  for(const cmd of [previous,{...previous,status:'conflict'},{...previous,kind:'item.delete'},
      {...previous,nativeEditorVersion:1,target:{type:'Item',id:'id1'}}]){
    seed(cmd);
    assert.equal((await post()).code,'NPC_PROGRAM_PENDING');
    assert.deepEqual(queue().commands,[cmd]);
  }
  seed({...previous,target:{itemId:'other'}});
  const result=await post();
  assert.equal(result.status,202);
  assert.equal((await post({patches:previous.patches})).code,'NPC_PROGRAM_PENDING');
  assert.equal((await post({kind:'item.delete',patches:[]})).code,'NPC_PROGRAM_PENDING');
  const other=patch();
  other.value.manifest.rules[0].steps[0].args.amount=11;
  assert.equal((await post({patches:[other]})).code,'NPC_PROGRAM_PENDING');
  assert.equal(queue().commands[1].id,result.command.id);
});
test('l’editor completo non modifica il programma né rimuove la sua attività',()=>{
  const admin={isAdmin:true};
  const source={type:'feat',system:{activities:{act1:{type:'utility'}}},flags:{'khuzoe-automations':{program:makeProgram()}}};
  for(const key of [path,path+'.activity',path+'.manifest.rules'])assert.equal(nativeEditablePath('Item',key,admin),false);
  const change=(path,value)=>nativeValidateChanges(source,{type:'Item'},[{op:'set',path,baseExists:false,value}],admin);
  assert.throws(()=>change(path,makeProgram()));
  assert.throws(()=>change('system.activities',{}));
  assert.throws(()=>change('flags.khuzoe-automations.npcRules',{version:1,activities:{}}));
  assert.equal(change('name','Altro').name,'Altro');
});
