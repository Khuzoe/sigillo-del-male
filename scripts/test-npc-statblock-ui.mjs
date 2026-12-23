import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {nativeEntities} from '../assets/js/shared/npc-native-model.mjs';
import {NPC_SHEET_AI_FORMAT,npcSheetAiSource,compileNpcSheetProposal} from '../assets/js/shared/npc-sheet-ai-model.mjs';
import {editAbilityItem,itemId,attackId} from './fixtures/npc-native-ability-edit.mjs';

const browser=await createRequire(import.meta.url)('puppeteer').launch({headless:true,pipe:true});
try {
 const page=await browser.newPage(), requests=[];
 let repairReply=null;
 await page.setRequestInterception(true);
 page.on('request',async request=>{
  const url=new URL(request.url()), p=url.pathname;
  if(p==='/')return request.respond({contentType:'text/html; charset=utf-8',body:'<meta charset="utf-8"><main id="root"><section id="items"></section></main>'});
  if(/^\/assets\/js\/shared\/[\w-]+\.m?js$/.test(p))return request.respond({contentType:'text/javascript; charset=utf-8',body:await readFile(new URL('..'+p,import.meta.url))});
  if(p.startsWith('/api/')){
   const body=request.method()==='POST'?JSON.parse(request.postData()):null;
   if(body)requests.push(body);
   if(repairReply)return request.respond({contentType:'application/json',body:JSON.stringify(repairReply(p,body))});
   return request.respond({contentType:'application/json',body:JSON.stringify({ok:true,job:null,enabled:true,canGenerate:true,canSync:true,nativeSheetStatblock:1,supportsVisualInput:true,hasAvatar:true,sharedRuntime:true})});
  }
  return request.abort();
 });
 await page.goto('https://wiki.test/');
 const actor={_id:'KarlaVonT0000001',name:'Karla',type:'npc',system:{},items:[editAbilityItem],effects:[]};
 const permissions={isAdmin:false,sharedRuntime:true,embeddedEffects:true};
 const source={version:1,canApply:true,permissions,capabilities:{legendaryUse:1},entities:nativeEntities(actor,permissions),commands:[]};
 const saved=await page.evaluate(async({source,itemId,attackId})=>{
  const {mountNpcSheetEditor}=await import('/assets/js/shared/npc-sheet-editor.mjs');
  let posted;
  const editor=mountNpcSheetEditor({root:document.querySelector('#root'),source,initialTarget:itemId,
   panes:[{node:document.querySelector('#items'),categories:['abilities'],label:'Capacità'}],
   resolveMedia:v=>v,descriptionHtml:v=>v||'',descriptionValue:el=>el.innerHTML,
   post:async body=>{posted=body;return {commands:[]};}});
  const field=(tag,label)=>[...document.querySelectorAll('label')].find(el=>el.querySelector(':scope > span')?.textContent===label)?.querySelector(tag);
  const choose=id=>{const select=field('select','Attività da usare');select.value=id;select.dispatchEvent(new Event('change'));};
  choose(attackId);choose('');
  if(editor.dirty())throw new Error('Disattivare un uso appena selezionato deve annullare la modifica.');
  choose(attackId);
  const cost=field('input','Costo in azioni leggendarie');cost.value='2';cost.dispatchEvent(new Event('change'));
  await editor.save();
  return posted.changes;
 },{source,itemId,attackId});
 assert.deepEqual(saved,[{target:{type:'Item',id:itemId},patches:[{path:'flags.cripta-wiki-sync.legendaryUse',op:'set',baseExists:false,value:{activityId:attackId,cost:2}}]}]);
 const reloaded=structuredClone(actor);reloaded.items[0].flags['cripta-wiki-sync'].legendaryUse={activityId:attackId,cost:2};
 const disabled=await page.evaluate(async({source,itemId})=>{
  const root=document.createElement('main'),pane=document.createElement('section');
  document.body.replaceChildren(root);root.append(pane);let posted;
  const {mountNpcSheetEditor}=await import('/assets/js/shared/npc-sheet-editor.mjs');
  const editor=mountNpcSheetEditor({root,source,initialTarget:itemId,panes:[{node:pane,categories:['abilities'],label:'Capacità'}],
   resolveMedia:v=>v,descriptionHtml:v=>v||'',descriptionValue:el=>el.innerHTML,post:async body=>{posted=body;return {commands:[]};}});
  const select=[...root.querySelectorAll('label')].find(el=>el.querySelector(':scope > span')?.textContent==='Attività da usare').querySelector('select');
  select.value='';select.dispatchEvent(new Event('change'));await editor.save();return posted.changes;
 },{source:{...source,entities:nativeEntities(reloaded,permissions)},itemId});
 assert.deepEqual(disabled,[{target:{type:'Item',id:itemId},patches:[{path:'flags.cripta-wiki-sync.legendaryUse',op:'delete',baseExists:true,baseValue:{activityId:attackId,cost:2}}]}]);
 await page.evaluate(()=>{window.CriptaApp={urls:{api:path=>'/'+path},campaigns:{currentId:()=> 'cripta-di-sangue'}};});
 await page.addScriptTag({url:'https://wiki.test/assets/js/shared/npc-sheet-ai.js'});
 await page.evaluate(()=>window.CriptaNpcSheetAi.open({actor:{name:'Karla',worldId:'world',actorId:'karla'},token:'test'}));
 await page.select('[data-mode]','statblock');
 assert.equal(await page.$eval('[data-prompt]',el=>el.maxLength),32000);
 assert.equal(await page.$eval('[data-visual-reference]',el=>el.hidden),true);
 assert.equal(await page.$eval('[data-prompt-label]',el=>el.textContent),'Statblock del mostro (facoltativo)');
 await Promise.all([page.waitForResponse(resp=>resp.request().method()==='POST',{timeout:5000}),page.click('[data-generate]')]);
 assert.equal(requests[0]?.mode,'statblock');assert.equal(requests[0].details,'');
 await page.click('[data-close]');
 const jobId='test-field-choice',path='system.description.value',options={mode:'general',sharedRuntime:true,capabilities:{}};
 const job={id:jobId,format:NPC_SHEET_AI_FORMAT,status:'uncertain',details:'Modifica la scheda',canResolveOverlap:true,error:'Operazione 6 · Laccio ematico',sheetOptions:options};
 const draft=compileNpcSheetProposal({operations:[{targetType:'Item',parentItemId:'',targetId:itemId,operation:'update',itemType:'',name:'',changes:[{path,op:'set',value:'Entro 6 metri.'}]}],summary:'Laccio ematico',balance:'',assumptions:[],unsupported:[]},npcSheetAiSource(actor,options),options);
 repairReply=(url,body)=>{
  if(!body)return {ok:true,job,enabled:true,canGenerate:true,canSync:true,sharedRuntime:true};
  assert.ok(url.endsWith('/'+jobId+'/reopen'));
  if(!body.resolution)return {ok:true,overlap:{step:0,opIndex:5,name:'Laccio ematico',path,choices:[{op:'set',value:'Entro 3 metri.'},{op:'set',value:'Entro 6 metri.'}]}};
  assert.deepEqual(body.resolution,{step:0,opIndex:5,path,option:1});
  return {ok:true,job:{...job,status:'ready',draft,recoveredAt:'now'}};
 };
 const openReview=id=>window.CriptaNpcSheetAi.open({actor:{name:'Karla',worldId:'world',actorId:'recovery',foundryActorId:id},token:'test',
  editorAdapters:{descriptionHtml:value=>value||'',descriptionValue:el=>el.innerHTML,resolveMedia:value=>value}});
 await page.evaluate(openReview,actor._id);
 assert.equal(await page.$eval('[data-reopen]',el=>el.textContent),'Correggi proposta senza AI');
 await page.click('[data-reopen]');await page.waitForSelector('[data-json-fields] input[type=radio]',{visible:true});
 assert.equal(await page.$eval('[data-prepare-repair]',el=>el.disabled),true);
 assert.equal(await page.$eval('[data-json-fields] legend',el=>el.textContent),'Operazione 6 · Laccio ematico');
 await page.click('[data-json-fields] input[value="1"]');await page.click('[data-prepare-repair]');
 await page.waitForFunction(()=>!document.querySelector('[data-confirm]').disabled,{timeout:5000});
 assert.equal(requests.length,3,'Recovering choices only posts to reopen and never submits the draft');
 await page.click('[data-close]');
 const usePath='flags.cripta-wiki-sync.legendaryUse.activityId',legendaryId='karla-legendary-repair';
 const legendaryDraft=compileNpcSheetProposal({operations:[{targetType:'Item',parentItemId:'',targetId:itemId,operation:'update',itemType:'',name:'',changes:[{legendaryUse:{activity:attackId,cost:1}}]}],summary:'Laccio ematico',balance:'',assumptions:[],unsupported:[]},npcSheetAiSource(actor,options),options);
 let legendaryJob={...job,id:legendaryId},supported=false;
 repairReply=(url,body)=>{
  if(!body)return {ok:true,job:legendaryJob,enabled:true,canGenerate:true,canSync:true,canSyncLegendaryUse:supported};
  if(url.endsWith('/save')){assert.deepEqual(body.draft.items[0].data.flags['cripta-wiki-sync'].legendaryUse,{activityId:attackId,cost:1});return {ok:true,job:legendaryJob};}
  assert.ok(url.endsWith('/'+legendaryId+'/reopen'));
  if(!body.resolution)return {ok:true,overlap:{step:0,opIndex:5,name:'Laccio ematico',path:usePath,choices:[
   {op:'set',value:'laccioLeggendario',label:'Laccio ematico · Attacco'},{op:'set',value:'trascinaLeggendario',label:'Trascina · Utilità'}]}};
  assert.deepEqual(body.resolution,{step:0,opIndex:5,path:usePath,option:0});
  legendaryJob={...legendaryJob,status:'ready',draft:legendaryDraft,recoveredAt:'now'};
  return {ok:true,job:legendaryJob};
 };
 await page.evaluate(openReview,actor._id);
 await page.click('[data-reopen]');await page.waitForSelector('[data-json-fields] input[type=radio]',{visible:true});
 assert.match(await page.$eval('[data-json-fields] label',el=>el.textContent),/Laccio ematico · Attacco/);
 assert.match(await page.$eval('[data-repair-hint]',el=>el.textContent),/scegli l’attacco/);
 await page.click('[data-json-fields] input[value="0"]');await page.click('[data-prepare-repair]');
 await page.waitForFunction(()=>!document.querySelector('[data-save]').disabled,{timeout:5000});
 assert.equal(await page.$eval('[data-confirm]',el=>el.disabled),true);
 assert.match(await page.$eval('[data-sync-state]',el=>!el.hidden&&el.textContent),/Wiki Sync 0\.11\.37/);
 await page.click('[data-save]');await page.waitForFunction(()=>document.querySelector('[data-status]').textContent.includes('Bozza salvata'));
 supported=true;
 await page.waitForFunction(()=>!document.querySelector('[data-confirm]').disabled,{timeout:15000});
 assert.equal(await page.$eval('[data-sync-state]',el=>el.hidden),true);
 assert.equal(requests.length,6,'Only the two free repair requests and one draft save were posted');
 await page.click('[data-close]');
 {
  const count=requests.length;
  const opts={mode:'automate',sharedRuntime:true,capabilities:{legendaryUse:1}};
  const newId='PassiveTrait0001';
  const base=npcSheetAiSource({...actor,items:[editAbilityItem,{_id:newId,name:'Sguardo',type:'feat',system:{description:{value:'TS CD 16'},activities:{}},effects:[]}]},opts);
  const op=(targetId,changes)=>({operation:'update',targetType:'Item',parentItemId:'',targetId,changes,name:'',itemType:''});
  const data={summary:'Revisione',balance:'',assumptions:[],unsupported:[],coverage:[{targetId:itemId,manualRules:[]},{targetId:newId,manualRules:['Il DM valuta le eccezioni.']}],
    operations:[op(itemId,[{legendaryUse:{activity:attackId,cost:1}}]),op(newId,[{activityType:{activity:'test',type:'save'}},{activitySave:{activity:'test',ability:'dex',dc:16}}])]};
  const audit=compileNpcSheetProposal(data,base,opts);
  const response={ok:true,job:null,enabled:true,canGenerate:true,canSync:true,canSyncLegendaryUse:true,sharedRuntime:true,nativeSheetAutomate:1};
  const ready={status:'ready',id:'whole-audit',format:NPC_SHEET_AI_FORMAT,sheetOptions:opts,details:'',draft:audit};
  repairReply=(url,body)=>{
   if(!body)return response;
   if(url.endsWith('/confirm')){response.job={...response.job,draft:body.draft,status:'accepted'};return {ok:true,command:{id:'queued'}};}
   if(url.endsWith('/save'))return {...response,job:{...response.job,draft:body.draft}};
   throw Error('Una vecchia analisi non deve avviare generazioni');
  };
  const openAudit=id=>window.CriptaNpcSheetAi.open({actor:{name:'Karla',worldId:'world',actorId:'auto',foundryActorId:id},token:'test',initialMode:'automate',
    editorAdapters:{descriptionHtml:value=>value||'',descriptionValue:el=>el.innerHTML,resolveMedia:value=>value}});
  await page.evaluate(openAudit,actor._id);
  assert.equal(await page.$eval('[data-mode]',el=>el.value),'general');
  assert.equal(await page.$eval('[data-mode]',el=>Array.from(el.options).some(o=>o.value==='automate'&&!o.hidden&&!o.disabled)),false);
  await page.click('[data-close]');
  response.job=ready;
  await page.evaluate(openAudit,actor._id);
  await page.waitForFunction(()=>document.querySelectorAll('[data-audit-item]').length===2,{timeout:4000});
  assert.equal(await page.$eval('[data-generate]',b=>b.hidden&&b.disabled),true);
  assert.equal(requests.length,count);
  await page.click('[data-audit-all]');
  assert.equal(await page.$eval('[data-confirm]',b=>b.disabled),true);
  await page.click('[data-audit-item="'+newId+'"]');
  assert.equal(await page.$eval('[data-confirm]',b=>b.disabled),false);
  assert.equal(await page.$eval('[data-audit-all]',c=>c.indeterminate),true);
  await page.click('[data-save]');
  await page.waitForFunction(()=>document.querySelector('[data-status]').textContent.includes('Bozza salvata'),{timeout:4000});
  assert.equal(requests.at(-1).draft.items[0].data.flags['cripta-wiki-sync']?.legendaryUse?.cost,1);
  await page.click('[data-close]');
  await page.evaluate(openAudit,actor._id);
  assert.equal(await page.$eval('[data-audit-item="'+itemId+'"]',b=>b.checked),false);
  assert.equal(await page.$eval('[data-audit-item="'+newId+'"]',b=>b.checked),true);
  await page.click('[data-confirm]');
  await page.waitForFunction(()=>document.querySelector('[data-confirm]').hidden,{timeout:5000});
  assert.equal(requests.length,count+2);assert.equal(requests.at(-1).draft.items[0].data.flags['cripta-wiki-sync']?.legendaryUse,undefined);
  assert.equal(Object.values(requests.at(-1).draft.items[1].data.system.activities)[0].save.dc.formula,'16');
  await page.click('[data-close]');
  response.job={...ready,id:'empty',draft:compileNpcSheetProposal({...data,operations:[]},base,opts)};
  await page.evaluate(openAudit,actor._id);
  assert.equal(await page.$eval('[data-confirm]',b=>b.hidden),true);
  assert.equal(await page.$eval('[data-review-title]',el=>el.textContent),'Nessuna modifica proposta');
  await page.click('[data-new]');
  assert.equal(await page.$eval('[data-mode]',el=>el.value),'general');
  assert.equal(await page.$eval('[data-generate]',b=>b.hidden||b.disabled),false);
  assert.equal(requests.length,count+2);
 }
 console.log('Verified whole-sheet selection, reopening, confirmation, empty reviews, the legendary-use editor, statblock dialog, free repair of attack choices, draft saving and live synchronization on the same proposal.');
} finally { await browser.close(); }
