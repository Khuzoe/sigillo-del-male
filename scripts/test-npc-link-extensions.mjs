import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import {SDK, validateBinding} from '../assets/js/shared/khuzoe-blocks/binding.mjs';
import {checkManifest} from '../assets/js/shared/khuzoe-blocks/preflight.mjs';
import {validatePlan,templates} from '../assets/js/shared/khuzoe-rules.mjs';
import {nativeEqual} from '../assets/js/shared/npc-native-model.mjs';

// Same isolation as test-npc-link-worker.mjs. Only authorization and storage
// are simulated. No fetch, KV account, campaign, or Foundry connection.
const source=await readFile(new URL('../workers/main-worker/src/index.js',import.meta.url),'utf8');
const local=fn=>(...args)=>fn(...structuredClone(args));
const envVM={Request,Response,Headers,URL,URLSearchParams,TextEncoder,TextDecoder,structuredClone,crypto,
  atob,btoa,setTimeout,clearTimeout,console,CalendarStoreBase:class{},ActorCardGeneration:class{},
  managedActorWritesPaused:()=>false,validateBinding:local(validateBinding),checkManifest:local(checkManifest),
  validateKhuzoePlan:local(validatePlan),nativeEqual};
vm.runInNewContext(source.replace(/^import [^;]*;\r?\n/gm,'').replace(/^export \{.*;\r?\n/gm,'')
  .replace(/^export class /gm,'class ').replace('export default {','const worker = {')+
  'authorizeManagedActorStatsWrite=async (req,env)=>({source:"site",isEditor:env.dm,user:{id:"example"}});'+
  'globalThis.api={handleManagedActorCommandEnqueue,handleManagedActorCommandList,handleManagedActorCommandAck,'+
  'matchManagedActorCommandRoute,managedActorCommandIsSatisfied,managedActorDocumentKey,managedActorCommandQueueKey};',envVM);
const {api}=envVM;
const target={itemId:'id1',transferId:'hero:weapon1'};
const offer=()=>({version:1,sdk:SDK,identifier:'heat-metal',edition:'2014',type:'spell',
  changes:['Attività · Danno (damage)','Livello · 2']});
const values={
  profileSetup:offer,
  composition:()=>({version:1,rules:structuredClone(templates.legendary.rules)}),
  program:()=>({version:1,sdk:SDK,entry:'prova.danno',activity:'act1',manifest:{version:1,rules:[
    {id:'prova.danno',on:'activity.use',steps:[{op:'damage.apply',args:{amount:8,type:'fire'}}]}
  ]}})
};
const types=Object.keys(values);
const patch=key=>({path:'flags.khuzoe-automations.'+key,
  baseValue:key==='composition'?{version:1,rules:[]}:null,value:values[key]()});
const headers={'X-Cripta-Inventory-Secret':'local-test','X-Khuzoe-Sync-Contract':'1','X-Khuzoe-Foundry-Generation':'14'};

function world(key){
  const url='https://worker.test/api/managed-actors/world/npc/commands';
  const syncUrl='https://worker.test/api/managed-actor-commands/world';
  const route=api.matchManagedActorCommandRoute(new URL(url).pathname);
  const db=new Map(), actorKey=api.managedActorDocumentKey('test','world','npc');
  const queueKey=api.managedActorCommandQueueKey('test','world');
  const env={dm:true,INVENTORY_SYNC_SECRET:'local-test',SIGILLO_KV:{
    get:async k=>db.get(k)??null,put:async(k,v)=>db.set(k,v)
  }};
  const flags={},meta={program:1,sdk:SDK,programRevision:2,composition:1,catalog:4};
  const definition={activities:{act1:{type:'utility'}},flags:{'khuzoe-automations':flags}};
  if(key==='profileSetup')definition.khuzoeProfile={state:'setup',offer:offer()};
  const item={...target,type:key==='profileSetup'?'spell':'feat',definition};
  const actor={...route,actorType:'npc',revision:4,definition:{items:[item],editor:{automation:meta},
    resources:{legres:{value:3,max:3}}}};
  const queue=()=>JSON.parse(db.get(queueKey)??'{"commands":[]}');
  const post=async(overrides={},ai='')=>{
    db.set(actorKey,JSON.stringify(actor));
    const body={campaignId:'test',kind:'item.update',npcLink:1,expectedRevision:4,target,patches:[patch(key)],...overrides};
    const req=new Request(url,{method:'POST',body:JSON.stringify(body)});
    const result=await api.handleManagedActorCommandEnqueue(req,route,'test',env,{},null,ai);
    return {status:result.status,...await result.json()};
  };
  const reject=async(overrides={},ai='',label=key)=>{
    const before=queue();
    const response=await post(overrides,ai);
    assert.ok(response.status>=400&&response.status<500,label+' · ricevuto HTTP '+response.status);
    assert.deepEqual(queue(),before,label+' · la coda deve restare intatta');
  };
  const list=()=>api.handleManagedActorCommandList(new Request(syncUrl,{headers}),route,'test',env);
  const ack=id=>api.handleManagedActorCommandAck(new Request(syncUrl+'/ack',{method:'POST',headers,
    body:JSON.stringify({campaignId:'test',results:[{id,status:'applied'}]})}),route,'test',env);
  return {actor,item,definition,flags,meta,env,post,reject,queue,list,ack};
}

test('Talenti · il Worker accetta solo una scelta completa offerta da Foundry',async()=>{
  const w=world('profileSetup');
  const choices=['str','dex'].map(choice=>({label:choice,offer:{...offer(),choice,changes:[choice]}}));
  w.definition.khuzoeProfile={state:'setup',choices};
  const body=value=>({patches:[{...patch('profileSetup'),value}]});
  await w.reject(body({...choices[0].offer,choice:'dex'}));
  await w.reject(body({...choices[0].offer,choice:'wis'}));
  assert.equal((await w.post(body(choices[1].offer))).status,202);
});
for(const key of types){
  test(key+' · approvazione, consegna esatta, riscontro sulla scheda e conferma',async()=>{
    const w=world(key);
    const first=await w.post();
    assert.equal(first.status,202,first.error);
    assert.equal(first.command.status,'pending');
    assert.equal((await w.post()).command?.id,first.command.id,'la stessa approvazione deve riusare la coda');
    assert.equal(w.queue().commands.length,1);
    const [cmd]=(await (await w.list()).json()).commands;
    assert.equal(cmd.id,first.command.id);
    assert.equal(cmd.target.itemId,target.itemId);
    assert.equal(cmd.target.transferId,target.transferId);
    assert.deepEqual(cmd.patches,[patch(key)]);
    assert.equal(api.managedActorCommandIsSatisfied(w.actor,cmd),false);
    w.flags[key]=values[key]();
    assert.equal(api.managedActorCommandIsSatisfied(w.actor,cmd),true);
    const other={...cmd,target:{...target,itemId:'other'}};
    assert.equal(api.managedActorCommandIsSatisfied(w.actor,other),false,'transferId corretto con itemId errato');
    w.flags[key].version='1';
    assert.equal(api.managedActorCommandIsSatisfied(w.actor,cmd),false,'la verifica non deve convertire stringhe in numeri');
    w.flags[key].version=1;
    assert.equal((await w.ack(cmd.id)).status,200);
    assert.equal(w.queue().commands.length,0);
    await w.reject({},'','già collegata');
  });
  test(key+' · solo DM, approvazione esplicita, esclusi PG, versioni obsolete e richieste interne AI',async()=>{
    const w=world(key);
    w.env.dm=false;
    await w.reject({isEditor:true},'','falso DM');
    w.env.dm=true;
    await w.reject({},'assistant','AI senza approvazione');
    w.actor.actorType='character';
    await w.reject({},'','personaggio giocante');
    w.actor.actorType='npc';
    await w.reject({expectedRevision:3},'','revisione precedente');
    await w.reject({npcLink:2},'','versione collegamento sconosciuta');
    await w.reject({patches:[{path:'name',value:'Diverso'}]},'','modifica generica con conferma NPC');
    if(key==='composition')w.meta.catalog=2;
    else w.meta.programRevision=1;
    await w.reject({},'','ricevitore obsoleto');
    delete w.actor.definition.editor;
    await w.reject({},'','metadati mancanti');
  });
  test(key+' · identità completa e univoca, una sola modifica e base esatta',async()=>{
    const w=world(key);
    for(const bad of [{itemId:'id1'},{transferId:target.transferId},{...target,itemId:'other'},
        {...target,transferId:'other'},{...target,effectId:'other'}])
      await w.reject({target:bad},'',JSON.stringify(bad));
    await w.reject({patches:[patch(key),{path:'name',value:'Diverso'}]},'','modifica supplementare');
    await w.reject({patches:[{...patch(key),baseValue:undefined}]},'','base mancante');
    await w.reject({patches:[{...patch(key),baseValue:values[key]()}]},'','base non vuota');
    for(const extra of [{itemId:'other'},{transferId:'other'}]){
      w.actor.definition.items.push({...w.item,...extra});
      await w.reject({},'','identità ambigua '+JSON.stringify(extra));
      w.actor.definition.items.pop();
    }
  });
  test(key+' · rifiuta capacità protette e regole preesistenti',async()=>{
    const w=world(key);
    for(const label of [...types,'npcRules']){
      w.flags[label]=label==='npcRules'?{activities:{act1:{}}}:values[label]();
      await w.reject({},'','già presente '+label);
      delete w.flags[label];
    }
    w.definition.programManaged=true;
    await w.reject({},'','gestita dal motore');
    delete w.definition.programManaged;
    for(const state of ['protected','review']){
      w.definition.khuzoeProfile={state};
      await w.reject({},'',state);
    }
  });
  test(key+' · nessuna sovrascrittura di modifiche o collegamenti in attesa',async()=>{
    const w=world(key);
    const first=await w.post();
    assert.equal(first.status,202,first.error);
    for(const other of types.filter(k=>k!==key)){
      if(other==='profileSetup')w.definition.khuzoeProfile={state:'setup',offer:offer()};
      else delete w.definition.khuzoeProfile;
      const attempt=await w.post({patches:[patch(other)]});
      assert.equal(attempt.code,'NPC_PROGRAM_PENDING',other+' · '+attempt.error);
    }
    await w.reject({npcLink:undefined,patches:[{path:'name',value:'Nuovo'}]},'','rinomina in conflitto');
    await w.reject({npcLink:undefined,kind:'item.delete',patches:[]},'','eliminazione in conflitto');
    assert.equal(w.queue().commands.length,1);
    assert.equal(w.queue().commands[0].id,first.command.id);
    const reverse=world(key);
    const edit=await reverse.post({npcLink:undefined,patches:[{path:'name',value:'Nuovo'}]});
    assert.equal(edit.status,202,edit.error);
    await reverse.reject({},'','rinomina già in attesa');
  });
}

test('profileSetup · il Worker accetta solo l’offerta esatta del profilo sincronizzato',async()=>{
  const w=world('profileSetup');
  for(const delta of [{identifier:'altro'},{edition:'2024'},{type:'feat'},{version:'1'},{sdk:'0.0.0'},
      {changes:[]},{changes:[...offer().changes].reverse()},{patch:{'system.level':9}}]){
    const p=patch('profileSetup');
    Object.assign(p.value,delta);
    await w.reject({patches:[p]},'',JSON.stringify(delta));
  }
  w.definition.khuzoeProfile={state:'setup'};
  await w.reject({},'','offerta assente');
  w.definition.khuzoeProfile={state:'managed',offer:offer()};
  await w.reject({},'','offerta non più attiva');
});
test('composition · rispetta attività, catalogo e firma delle regole',async()=>{
  const w=world('composition');
  await w.reject({patches:[{...patch('composition'),value:{version:1,rules:[]}}]},'','piano vuoto');
  for(const delta of [{activity:'unknown'},{action:'unknown'},{arbitrary:true}]){
    const p=patch('composition');
    Object.assign(p.value.rules[0],delta);
    await w.reject({patches:[p]},'',JSON.stringify(delta));
  }
  w.meta.composition=0;
  await w.reject({},'','compositore assente');
});
test('composition · una modifica ordinaria con più campi non conferma il collegamento del pannello NPC',async()=>{
  const w=world('composition');
  const ordinary=await w.post({npcLink:undefined,patches:[patch('composition'),{path:'name',value:'Altro'}]});
  assert.equal(ordinary.status,202,ordinary.error);
  await w.reject({},'','comando ordinario con campi in più');
});
test('composition · la coda distingue due basi diverse anche se il valore richiesto è identico',async()=>{
  const w=world('composition');
  const previous={...patch('composition'),baseValue:{version:1,rules:structuredClone(templates.vampire.rules)}};
  const edit=await w.post({npcLink:undefined,patches:[previous]});
  assert.equal(edit.status,202,edit.error);
  await w.reject({},'','base differente');
});
test('program · rifiuta firme inesistenti, attività diverse e duplicazione danni nativi',async()=>{
  const w=world('program');
  for(const mutate of [v=>v.activity='unknown',v=>v.entry='unknown',v=>v.manifest.rules[0].steps[0].op='unknown',
      v=>v.manifest.rules[0].steps[0].args.amount='otto']){
    const p=patch('program');
    mutate(p.value);
    await w.reject({patches:[p]},'',String(mutate));
  }
  w.definition.activities.act1.type='damage';
  await w.reject({},'','danni già nativi');
});
