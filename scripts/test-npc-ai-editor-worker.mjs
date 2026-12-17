import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createHmac} from "node:crypto";
import {Miniflare} from "../workers/main-worker/node_modules/miniflare/dist/src/index.js";
import worker from "../workers/main-worker/src/index.js";
import {AbilityGenerationStore} from "../workers/main-worker/src/ability-generation.js";
import {managedActorStorageRecord} from "../workers/main-worker/src/managed-actor-store.js";
import {nativeAbilityProposal,nativeAbilityActor,nativeAbilityVersions} from "./fixtures/npc-native-ability.mjs";

let checks=0;const eq=(a,b,message)=>{assert.deepEqual(a,b,message);checks++;},ok=(a,message)=>{assert.ok(a,message);checks++;};
class Storage{
 values=new Map();async get(k){return structuredClone(this.values.get(k));}async put(k,v){if(typeof k==="object")for(const[key,value]of Object.entries(k))await this.put(key,value);else this.values.set(k,structuredClone(v));}async delete(k){this.values.delete(k);}async setAlarm(value){this.alarm=value;}async deleteAlarm(){this.alarm=null;}async transaction(fn){const before=structuredClone(this.values);try{return await fn(this);}catch(error){this.values=before;throw error;}}
}
const campaign="cripta-di-sangue",world="world",id=nativeAbilityActor._id.toLowerCase(),secret="native-ai-local-test";
const actorKey=`campaign:${campaign}:managed-actor:${world}:${id}`,snapshotKey=`campaign:${campaign}:managed-actor-native-snapshot:${world}:${id}`;
const actor={campaignId:campaign,worldId:world,actorId:id,foundryActorId:nativeAbilityActor._id,name:nativeAbilityActor.name,actorType:"npc",revision:5,visibility:{state:"dm"},prototypeToken:{actorLink:true},definition:{editor:{generatedAbilities:1},attributes:{hp:{value:20,max:90,temp:0}},items:[]},runtime:{hp:{value:20,max:90}}};
import {stagedProposal,request as stageRequest,step} from "./fixtures/khuzoe-progression.mjs";
const v4=process.argv.includes("--progression");
const v3=v4||process.argv.includes("--memory");
const v2=v3||process.argv.includes("--blocks");
const enhanced=v2||process.argv.includes("--composition");
if(enhanced)actor.definition.editor.automation={version:1,profile:"khuzoe",composition:1};
if(v2)actor.definition.editor.automation.catalog=v4?4:v3?3:2;
const extra=v4?step:v3?{activity:"bite",event:"hit",target:"target",action:"push",when:"always",compare:"",amount:"15",cap:0,rounds:0,kind:"",once:true,ask:true}:v2?{activity:"bite",event:"hit",target:"target",action:"saveEnd",kind:"poisoned",when:"always",compare:"",amount:"con:15",cap:0,rounds:3}:{activity:"bite",event:"hit",target:"target",action:"invert",kind:"necrotic",when:"always",compare:"",amount:"",cap:0,rounds:3};
const incomplete=process.argv.includes("--incomplete");
const answer=v4?stagedProposal:enhanced?{...nativeAbilityProposal,automations:[extra]}:nativeAbilityProposal;
if(incomplete){
  answer.activities[0].damage=[];
  answer.impacts=[
    {activity:"bite",outcome:"damage",formula:"2d8+5",kind:"piercing",reason:"Morso di una creatura con Forza 20",inferred:true},
    {activity:"drain",outcome:"damage",formula:"2d6",kind:"necrotic",reason:"Danno aggiuntivo",inferred:false}
  ];
}
const record={campaignId:campaign,worldId:world,actorId:id,snapshot:{actor:structuredClone(nativeAbilityActor),versions:structuredClone(nativeAbilityVersions)},receivedAt:"now"};
const kv=new Map([[actorKey,"ORIGINAL KV ACTOR"],[`campaign:${campaign}:managed-actor-profile:${world}:${id}`,"ORIGINAL KV DOSSIER"],[`campaign:mago-folle:managed-actor:${world}:${id}`,JSON.stringify({...actor,campaignId:"mago-folle"})],["unrelated-key","ORIGINAL OTHER DATA"]]);
const beforeKV=structuredClone([...kv]),writes=[],objects=new Map(),storage=new Storage();
const runtime=new Miniflare({modules:true,script:"export default {fetch(){return new Response('local test')}}",compatibilityDate:"2026-05-15",d1Databases:["POLL_DB"]});
const originalFetch=globalThis.fetch;let requests=[];
try{
 const db=await runtime.getD1Database("POLL_DB");
 const schema=await readFile(new URL('../workers/main-worker/migrations/0004_managed_actors.sql',import.meta.url),'utf8');await db.batch(schema.replace(/^\s*--.*$/gm,'').split(';').filter(s=>s.trim()).map(s=>db.prepare(s)));
 await db.prepare("INSERT INTO managed_actor_imports(campaign_id,migration_id,state,imported_at,document_count,manifest_sha256) VALUES(?,'test','ready','now',2,'test')").bind(campaign).run();
 async function seed(key,value){const r=managedActorStorageRecord(key,JSON.stringify(value)),d=r.document;assert.equal(d.chunks,0);await db.prepare('INSERT INTO managed_actor_documents(campaign_id,document_key,kind,revision,present,payload,chunk_count,updated_at) VALUES(?,?,?,?,1,?,0,?) ON CONFLICT(campaign_id,document_key) DO UPDATE SET payload=excluded.payload,revision=managed_actor_documents.revision+1').bind(d.campaign,key,d.kind,1,d.payload,d.at).run();}
 await seed(actorKey,actor);await seed(snapshotKey,record);
 const env={JWT_SECRET:secret,GLOBAL_ADMIN_ACCOUNT_IDS:"admin",CAMPAIGN_EDITOR_ACCOUNT_IDS:`${campaign}:dm`,MANAGED_ACTOR_D1_CAMPAIGNS:campaign,MANAGED_ACTOR_NATIVE_SNAPSHOT_CAMPAIGNS:campaign,POLL_DB:db,OPENAI_API_KEY:"fake-no-paid-calls",INVENTORY_SYNC_SECRET:secret,
  SIGILLO_KV:{async get(key){return kv.get(key)??null;},async put(key,value){writes.push(["put",key]);kv.set(key,value);},async delete(key){writes.push(["delete",key]);kv.delete(key);}},
  MEDIA_BUCKET:{async head(key){return objects.has(key)?{size:objects.get(key).length}:null;},async get(){return null;},async put(key,bytes){objects.set(key,bytes);},async delete(){assert.fail("No media deletions");}}};
 const coordinator=new AbilityGenerationStore({storage},env);env.ABILITY_GENERATOR={idFromName:value=>value,get:()=>({fetch:request=>coordinator.fetch(request)})};
 const token=account=>{const data=[Buffer.from(JSON.stringify({alg:"HS256",typ:"JWT"})).toString('base64url'),Buffer.from(JSON.stringify({accountId:account,username:account,exp:Math.floor(Date.now()/1000)+3600})).toString('base64url')].join('.');return data+'.'+createHmac('sha256',secret).update(data).digest('base64url');};
 async function call(action="",body,account="dm",targetCampaign=campaign,modern=true){const response=await worker.fetch(new Request(`https://worker.test/api/managed-actors/${world}/${id}/ability-generation${action}?campaign=${targetCampaign}${modern?'&editor=npc-native-ability-v1':''}`,{headers:{"Content-Type":"application/json",Authorization:`Bearer ${token(account)}`},...(body===undefined?{}:{method:"POST",body:JSON.stringify(body)})}),env,{waitUntil(promise){promise.catch(()=>{});}});return{status:response.status,body:await response.json()};}
 globalThis.fetch=async(url,options)=>{if(String(url)==="https://api.openai.com/v1/responses"){const input=JSON.parse(options.body);requests.push(input);return Response.json({status:"completed",output:[{type:"message",content:[{type:"output_text",text:JSON.stringify(answer)}]}]});}throw new Error(`Unexpected outbound request: ${url}`);};
 eq((await call("",undefined,"player")).status,403,"Players cannot use the private native context");
 const binding=env.ABILITY_GENERATOR;env.ABILITY_GENERATOR={idFromName:value=>value,get:()=>({fetch:async()=>Response.json({ok:true,job:null})})};eq((await call("",{requestId:crypto.randomUUID(),details:"Test deploy",withIcon:false})).status,503,"An old coordinator cannot start a paid native job");eq(storage.values.size,0);env.ABILITY_GENERATOR=binding;
 const oldId=crypto.randomUUID(),oldStart=await call("",{requestId:oldId,details:"Bozza del sito precedente",withIcon:false},"dm",campaign,false);eq(oldStart.status,202);eq(oldStart.body.job.format,undefined,"The deployed old FE keeps the legacy format even with a native snapshot");await call(`/${oldId}/stop`,{attemptId:oldId},"dm",campaign,false);
 const oldDraft={name:"Passo d’ombra",flavor:"Si confonde nelle ombre.",mode:"utility",activation:"bonus",range:0,units:"ft",attackKind:"melee",attackBonus:0,damage:{formula:"",type:"force"},save:{enabled:false,ability:"dex",dc:0,onSave:"none"},extraDamage:{formula:"",type:"force"},healing:{fraction:0,source:"damage"},conditions:[],rounds:0,uses:0,recovery:"lr",balance:"Bozza precedente.",assumptions:[],unsupported:[],iconPrompt:"Ombra"};
 await storage.put(`job:${oldId}`,{...await storage.get(`job:${oldId}`),status:"ready",draft:oldDraft,error:""});eq((await call()).body.job.draft.name,oldDraft.name,"New FE can reopen the previous legacy draft");eq((await call(`/${oldId}/save`,{draft:oldDraft},"dm",campaign,false)).status,200);
 const jobId=crypto.randomUUID(),create={requestId:jobId,...(enhanced?{composerVersion:1,catalogVersion:v4?4:v3?3:v2?2:1}:{}),details:v4?stageRequest:"Un morso con TS e cura dai soli danni necrotici",withIcon:false};
 const starts=await Promise.all([call("",create),call("",create)]);eq(starts.map(value=>value.status).sort(),[200,202]);eq(starts[0].body.job.format,"npc-native-ability-v1");eq(requests.length,0,"Provider runs only from the reserved job");
 await coordinator.alarm();eq(requests.length,1);const request=requests[0];eq(request.text.format.name,"npc_native_ability");eq(request.text.format.strict,true);
 eq(request.text.format.schema.required.includes("automations"),enhanced,"AI contract follows the installed engine");
 if(enhanced){
   eq(request.text.format.schema.properties.automations.items.properties.action.enum.includes("saveEnd"),v2);
   eq(request.instructions.includes("Catalogo Khuzoe 2"),v2&&!v3);
   eq(request.instructions.includes("Catalogo Khuzoe 3"),v3&&!v4);
   eq(request.instructions.includes("Catalogo Khuzoe 4"),v4);
   eq(request.text.format.schema.properties.automations.items.properties.action.enum.includes("progressCurse"),v4);
   eq(request.text.format.schema.properties.automations.items.properties.action.enum.includes("curse"),v3);
   if(v3)ok(!request.text.format.schema.properties.automations.items.properties.action.enum.includes("strike"));
 }
 eq(request.instructions.includes("automazioni Khuzoe v1"),enhanced);eq(request.store,false);eq(JSON.parse(request.input).monster.versions.system.version,"5.3.3");
 for(const value of ["PRIVATE ROLL CONFIG","PRIVATE BIOGRAPHY","PRIVATE FLAGS","PRIVATE MACRO","PRIVATE ORIGIN","privateOwner"])ok(!request.input.includes(value),"Private context is never sent");
 let state=await call();eq(state.body.job.status,"ready",JSON.stringify(state.body));eq(state.body.job.format,"npc-native-ability-v1");const draft=structuredClone(state.body.job.draft),[attack,save]=Object.values(draft.item.system.activities);
 if(incomplete){
   ok(request.text.format.schema.required.includes("impacts"));
   ok(request.instructions.includes("Nessun danno implicito"));
   eq(attack.damage.parts[0].types,["piercing"]);
   eq(attack.damage.parts[0].bonus,"5");
   ok(draft.assumptions.some(note=>note.includes("2d8+5")));
   ok(!Object.hasOwn(draft,"impacts"));
 }
 eq(state.body.job.channel,"native");const oldView=await call("",undefined,"dm",campaign,false);eq(oldView.body.job.id,oldId);eq(oldView.body.job.format,undefined,"A legacy client never receives a native draft");eq((await call(`/${jobId}/save`,{draft},"dm",campaign,false)).status,404);
 draft.item.name="Morso rivisto";attack.attack.type.classification="spell";attack.attack.bonus="9";if(!v4){save.damage.parts[0].number=3;draft.item.flags["khuzoe-automations"].npcRules.activities[save._id].healing=0.5;}
 draft.unsupported=['Il GM applica manualmente il vantaggio ai tiri salvezza contro incantesimi.'];draft.item.system.description.value+='<p>Il mostro ha vantaggio ai tiri salvezza contro incantesimi: applicazione manuale del GM.</p>';
 eq((await call(`/${jobId}/save`,{draft})).status,200);eq(requests.length,1,"Manual draft saves do not call AI");state=await call();eq(state.body.job.draft.item.name,"Morso rivisto");
 const bad=structuredClone(draft);bad.item.flags["khuzoe-automations"].midiRollConfig={};eq((await call(`/${jobId}/save`,{draft:bad})).status,400);eq((await call()).body.job.draft.item.name,"Morso rivisto");
 const changed=structuredClone(record);changed.snapshot.actor.system.details.cr=8;await seed(snapshotKey,changed);eq((await call(`/${jobId}/confirm`,{draft})).status,409,"Changed balance context blocks confirmation");eq((await db.prepare('SELECT count(*) AS n FROM managed_actor_commands').first()).n,0);
 changed.snapshot.actor.system.details.cr=7;changed.snapshot.actor.system.attributes.hp.value=10;await seed(snapshotKey,changed);
 const confirmed=await call(`/${jobId}/confirm`,{draft});eq(confirmed.status,200,JSON.stringify(confirmed.body));eq(confirmed.body.command.nativeAbilityVersion,1);eq(confirmed.body.command.campaignId,campaign,"Foundry receives the pilot scope");eq(confirmed.body.command.worldId,world);eq(confirmed.body.command.document.system.activities[attack._id].attack.type.classification,"spell");
 const stored=JSON.parse((await db.prepare('SELECT payload FROM managed_actor_commands').first()).payload);eq(stored.document.name,"Morso rivisto");
 eq(stored.document.flags["khuzoe-automations"].composition,enhanced?{version:1,rules:[v4?{...Object.fromEntries(Object.entries(step).filter(([k])=>!["ask","once"].includes(k))),activity:save._id}:{...extra,activity:attack._id}]}:undefined,"AI plan survives queue and IDs map to Foundry");if(v4){
    eq(stored.document.system.activities[save._id].damage.parts,[]);
    eq(stored.document.system.activities[attack._id].midiProperties.triggeredActivityId,save._id);
    eq(stored.document.flags["khuzoe-automations"].npcRules.activities,{});
  }else{eq(stored.document.flags["khuzoe-automations"].npcRules.activities[save._id].healing,0.5);eq(stored.document.system.activities[save._id].damage.parts[0].number,3);}ok(stored.document.system.description.value.includes('applicazione manuale del GM'));eq((await call()).body.job.draft.unsupported,draft.unsupported,'The notice remains visible after confirmation without another AI request');
 const again=await call(`/${jobId}/confirm`,{draft});eq(again.body.command.id,confirmed.body.command.id);eq((await db.prepare('SELECT count(*) AS n FROM managed_actor_commands').first()).n,1,"Duplicate confirmation queues only once");
 eq([...kv],beforeKV,"All original KV values remain byte for byte unchanged");eq(writes,[],"No fallback writes or deletes to KV");eq(JSON.parse((await db.prepare('SELECT payload FROM managed_actor_documents WHERE document_key=?').bind(snapshotKey).first()).payload),changed,"AI never replaces its native snapshot");
 const legacyId=crypto.randomUUID();const legacy=await call("",{requestId:legacyId,details:"Una capacità",withIcon:false},"admin","mago-folle");eq(legacy.status,202);eq(legacy.body.job.format,undefined,"Other campaigns keep their existing generator");await call(`/${legacyId}/stop`,{attemptId:legacyId},"admin","mago-folle");
 const previous=structuredClone(record);previous.snapshot.versions.nativeAbilityCreate=0;await seed(snapshotKey,previous);eq((await call("",{...create,requestId:crypto.randomUUID()})).status,409,"Old Wiki Sync is detected before spending a call");eq(requests.length,1);
 const simple=crypto.randomUUID(),fallback=await call("",{requestId:simple,details:"Una capacità semplice",withIcon:false,allowBasic:true});
 eq(fallback.status,202,"Compatible older receivers still accept new simple abilities");
 eq(fallback.body.job.format,undefined);await call(`/${simple}/stop`,{attemptId:simple});
 eq(requests.length,1,"Compatibility check does not spend another generation");
 const adoptedId=crypto.randomUUID(),stranded={...await storage.get(`job:${jobId}`),id:adoptedId,context:{campaignId:campaign,worldId:world,actorId:id},status:"ready",prepared:undefined,command:undefined};await storage.put(`job:${adoptedId}`,stranded);await storage.put(`latest:${campaign}:${world}:${id}`,adoptedId);await storage.delete(`latest:${campaign}:${world}:${id}:native`);
 eq((await call("",undefined,"dm",campaign,false)).body.job,null,"The first rollout's native draft is hidden from legacy clients");eq((await call()).body.job.id,adoptedId,"Native drafts from the first rollout are recovered without regeneration");eq((await storage.get(`job:${adoptedId}`)).draft.item.name,"Morso rivisto");
 eq([...kv],beforeKV);eq(writes,[]);
 console.log(`Native AI Worker: ${checks} checks passed; real Worker routes and D1 queue, provider schema/context, private data, manual editor drafts, conflicts, deduplication, legacy campaigns and unchanged KV; no paid calls.`);
}finally{globalThis.fetch=originalFetch;await runtime.dispose();}
