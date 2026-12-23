import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {Miniflare} from '../../workers/main-worker/node_modules/miniflare/dist/src/index.js';
import {build} from '../../workers/main-worker/node_modules/esbuild/lib/main.js';
import {previewAnswer,sheetFor,requestClient} from '../../assets/js/shared/khuzoe-blocks/editor/npc-requests.mjs';
import {receiveProposal} from '../../assets/js/shared/khuzoe-blocks/editor/npc-session.mjs';
import {classicOptions} from '../../assets/js/shared/khuzoe-blocks/editor/npc-classic.mjs';
import {blocks,details,examplesFor,localPacket,verify,sdk} from './queue-tools.mjs';

const npc=()=>({actorType:'npc',worldId:'vulcano',actorId:'idra',name:'Idra di Cenere',revision:7,
  permissions:{isEditor:true,canEdit:true},definition:{
    details:{privateNotes:'Mai inviare il segreto'},editor:{automation:{program:1,sdk,programRevision:2,composition:1,catalog:4}},
    items:['braci','freddo','fuoco'].map(itemId=>({itemId,type:'feat',name:'Braci',definition:{
      description:{value:'Applica otto danni. <section class="secret">Nascosto</section>'},
      activities:{soffio:{_id:'soffio',type:'utility',name:'Soffio'}}}}))}});
const answer={status:'proposal',title:'Braci',summary:'Applica 8 danni da fuoco.',notes:[],trial:null,
  rules:[{id:'braci.danno',on:'activity.use',steps:[{op:'damage.apply',args:{amount:8,type:'fire'}}]}]};

test('catalogo locale, accesso per ID, prova e nuova revisione senza approvazione ereditata',async()=>{
  const actor=npc();
  assert.ok(blocks().length>400);
  assert.equal(details('damage.apply').kind,'write');
  assert.ok((await examplesFor('Heat Metal')).length);
  assert.equal(localPacket(actor).length,3);
  const {packet}=await sheetFor(actor)('braci');
  assert.doesNotMatch(JSON.stringify(packet),/Mai inviare|Nascosto/);
  const checked=await verify(packet,answer);
  assert.equal(checked.simulation.state,'done');
  assert.match(JSON.stringify(checked.simulation),/8/);
  await assert.rejects(verify(packet,{...answer,rules:[]}));
  const row={ability:packet.ability,notes:[],manual:[]};
  const preview=previewAnswer(answer,packet);
  receiveProposal(row,preview,'same');
  row.saved='draft';row.status='saved';
  receiveProposal(row,preview,'same');
  assert.equal(row.saved,'draft');
  receiveProposal(row,preview,'revised');
  assert.equal(row.saved,null);
  assert.equal(row.status,'generated');
  const template=classicOptions(packet.npc).templates.legendary;
  assert.ok(template);
  const classic=await verify(packet,{...answer,rules:[],composition:{version:1,rules:template.rules}});
  assert.equal(classic.type,'compositore');
});

test('la scheda rifiuta cambio campagna, token e risposte estranee',async()=>{
  const actor=npc();
  let active=true,campaign='test',token='demo',count=0;
  const bridge={active:()=>active,current:()=>actor,campaign:()=>campaign,token:()=>token};
  const app={api:{get:async()=>{count++;return {ok:true,campaignId:'other',requests:[]};}}};
  const queue=requestClient({app,actor,campaign,bridge});
  await assert.rejects(queue.list(),/campagna/);
  campaign='other';
  await assert.rejects(queue.list());
  campaign='test';active=false;
  await assert.rejects(queue.list());
  active=true;token='';
  await assert.rejects(queue.list());
  assert.equal(count,1);
});

const bindings={JWT_SECRET:'requests-test-only',GLOBAL_ADMIN_ACCOUNT_IDS:'admin,second',CAMPAIGN_EDITOR_ACCOUNT_IDS:'test:dm,other:another'};
function token(accountId){
  const payload=[{alg:'HS256',typ:'JWT'},{accountId,exp:Math.floor(Date.now()/1000)+3600}];
  const raw=payload.map(x=>Buffer.from(JSON.stringify(x)).toString('base64url')).join('.');
  return raw+'.'+createHmac('sha256',bindings.JWT_SECRET).update(raw).digest('base64url');
}

test('Worker e D1 isolati, coda privata, lotti atomici, revisioni e conflitti, nessuna uscita o scrittura Foundry',async t=>{
  const worker=path=>new URL('../../workers/main-worker/'+path,import.meta.url);
  const bundle=await build({entryPoints:[fileURLToPath(worker('src/index.js'))],bundle:true,format:'esm',write:false});
  let outgoing=0;
  const runtime=new Miniflare({modules:true,script:bundle.outputFiles[0].text,bindings,compatibilityDate:'2026-05-15',
    kvNamespaces:['SIGILLO_KV'],d1Databases:['POLL_DB'],r2Buckets:['MEDIA_BUCKET'],
    outboundService:async()=>{outgoing++;return new Response('blocked',{status:403});}});
  t.after(()=>runtime.dispose());
  const db=await runtime.getD1Database('POLL_DB');
  const kv=await runtime.getKVNamespace('SIGILLO_KV');
  const actor=npc();
  const address='campaign:test:managed-actor:vulcano:idra';
  const save=()=>kv.put(address,JSON.stringify(actor));
  await save();
  const sheet={world:'vulcano',actor:'idra'};
  async function send(user='dm',body,query={},status=200){
    const headers={'Content-Type':'application/json'};
    if(user)headers.Authorization='Bearer '+token(user);
    const url='https://worker.test/api/automation-requests?'+new URLSearchParams({campaign:'test',...query});
    const reply=await runtime.dispatchFetch(url,{headers,...(body?{method:'POST',body:JSON.stringify(body)}:{})});
    const text=await reply.text();
    assert.equal(reply.status,status,user+' '+(body?.action||'list')+' '+text.slice(0,200));
    if(status===200)assert.match(reply.headers.get('cache-control'),/no-store/);
    return JSON.parse(text);
  }
  await send(null,null,{},401);
  await send('player',null,{},403);
  await send('dm',null,{scope:'admin'},403);
  await send('dm',null,{scope:'summary'},403);
  await send('dm',null,{campaign:'other'},403);
  await send('dm',null,{},503);
  const sql=await readFile(worker('migrations/0010_automation_requests.sql'),'utf8');
  for(const statement of sql.split(';').filter(s=>s.trim()))await db.prepare(statement).run();
  const item=async item=>({item,fingerprint:(await sheetFor(actor)(item)).fingerprint,note:'Danno fisso'});
  const submit={action:'submit',...sheet,items:[await item('braci'),await item('freddo')]};
  await send('dm',{...submit,campaignId:'other'},{},400);
  await send('dm',{...submit,items:[submit.items[0],{item:'missing'}]},{},409);
  assert.equal((await send()).requests.length,0);
  assert.equal((await send('dm',submit)).submitted,2);
  await send('dm',{...submit,items:[await item('fuoco'),submit.items[0]]},{},409);
  assert.equal((await send()).requests.length,2);
  assert.equal((await send('admin')).requests.length,0);
  assert.equal((await send('admin',null,{campaign:'other',scope:'admin'})).requests.length,0);
  const overview=async()=>send('admin',null,{scope:'summary'});
  const summary=await overview();
  assert.deepEqual(Object.keys(summary.pending[0]),['id','version']);
  const list=(await send('admin',null,{scope:'admin'})).requests;
  const {id}=list.find(r=>r.item==='braci');
  const step=(action,version,rest={})=>({id,version,action,...rest});
  await send('dm',step('take',1),{},403);
  const first=await send('admin',step('take',1));
  assert.equal(first.request.state,'working');
  assert.doesNotMatch(JSON.stringify(first),/Mai inviare|Nascosto/);
  await send('second',step('take',1),{},409);
  await send('second',step('deliver',2,{answer}),{},409);
  await send('admin',step('ask',2,{note:'Di quale tipo?'}));
  await send('admin',step('revise',3,{...sheet,...submit.items[0]}),{},404);
  await send('dm',step('revise',3,{...sheet,...submit.items[0],note:'Fuoco'}));
  assert.ok((await overview()).pending.some(r=>r.id===id&&r.version===4));
  await send('admin',step('take',4));
  await send('admin',step('deliver',5,{answer:{...answer,script:'bad'}}),{},422);
  await send('admin',step('deliver',5,{answer}));
  const fresh=(await send('dm',null,sheet)).requests.find(r=>r.id===id);
  assert.equal(fresh.state,'ready');
  assert.deepEqual(fresh.answer,answer);
  assert.equal(fresh.history.at(-1).text,'Fuoco');
  await send('dm',step('approve',6,sheet));
  assert.equal((await send()).requests.length,1);
  await send('dm',step('revise',7,{...sheet,...submit.items[0],note:'Cambia in gelo'}));
  const retake=await send('admin',step('take',8));
  assert.deepEqual(retake.request.answer,answer);
  await send('admin',step('release',9));
  assert.ok((await overview()).pending.some(r=>r.id===id&&r.version===8),'nessun nuovo avviso al rilascio');
  await send('admin',step('take',10));
  actor.definition.items[0].name='Mutata';
  await save();
  await send('admin',step('deliver',11,{answer}),{},409);
  await send('dm',step('revise',11,{...sheet,...await item('braci'),note:'Nuovo testo'}));
  const refreshed=await send('admin',null,{scope:'admin',id});
  assert.equal(refreshed.request.answer,null);
  await send('dm',step('cancel',12,sheet));
  await send('admin',step('take',12),{},409);
  await send('dm',{...submit,items:[await item('braci')]});
  assert.equal((await kv.list()).keys.length,1);
  assert.deepEqual(JSON.parse(await kv.get(address)),actor);
  assert.equal(outgoing,0);
});
