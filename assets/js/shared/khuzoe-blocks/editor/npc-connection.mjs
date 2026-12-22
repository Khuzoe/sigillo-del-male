import {SDK,PROGRAM_PATH,validateBinding} from '../binding.mjs';
import {checkManifest} from '../index.mjs';
import {CLASSIC_PATH,bindClassic} from './npc-classic.mjs';
import {bindProgram} from './npc-resolve.mjs';
import {readNpc} from './npc-sheet.mjs';
const SETUP_PATH='flags.khuzoe-automations.profileSetup';
const links=[PROGRAM_PATH,CLASSIC_PATH,SETUP_PATH];

const same=(a,b)=>a===b || (a!==null && b!==null && typeof a==='object' && typeof b==='object' &&
  Array.isArray(a)===Array.isArray(b) && Object.keys(a).length===Object.keys(b).length &&
  Object.keys(a).every(k=>Object.hasOwn(b,k)&&same(a[k],b[k])));
const requireOk=(ok,msg)=>{if(!ok)throw Error(msg);};
const flags=item=>item?.definition?.flags?.['khuzoe-automations'];
const reason=e=>e.message || 'Impossibile collegare questa proposta.';
const live=actor=>actor?.permissions?.isEditor===true &&
  (actor.permissions.canEdit===true||actor.permissions.canEditStats===true) && actor.actorType==='npc';
const entity=(actor,id)=>{
  const rows=actor.definition?.items?.filter(item=>item.itemId===id);
  requireOk(rows?.length===1 && id,'Manca un identificativo univoco della capacità. Sincronizza la scheda da Foundry.');
  return rows[0];
};
function pendingFor(actor,item) {
  return actor.sync?.commands?.find(c=>c.status!=='applied'&&
    (c.target?.itemId===item.itemId || (item.transferId && c.target?.transferId===item.transferId) ||
      (c.target?.type==='Item' && c.target?.id===item.itemId)));
}
function validateSource(actor) {
  requireOk(live(actor),'Servono i permessi del DM sulla scheda NPC.');
  requireOk(actor.worldId && actor.actorId && Number.isSafeInteger(actor.revision),'Riapri la scheda sincronizzata da Foundry.');
}
function options(row,item,doc,original) {
  if(row.setup) {
    const info=item.definition.khuzoeProfile;
    const offer=info?.offer??info?.choices?.find(c=>same(c.offer,row.setup))?.offer;
    requireOk(doc.definition?.editor?.automation?.programRevision===2&&info?.state==='setup'&&same(offer,row.setup),
      'Le aggiunte del profilo sono cambiate. Sincronizza di nuovo la scheda.');
    return [{path:SETUP_PATH,baseValue:null,value:offer,name:row.candidate?.name||'profilo Khuzoe'}];
  }
  if(row.composition) {
    const value=bindClassic(row.composition,doc,row.ability);
    requireOk(same(value,bindClassic(row.composition,original,row.ability)),'Gli attacchi collegati sono cambiati. Riapri la scheda.');
    return [{path:CLASSIC_PATH,baseValue:flags(item)?.composition??{version:1,rules:[]},value,name:'regole di '+item.name}];
  }
  requireOk(row.project && !row.candidate?.partial,'Una sola fase non può essere collegata come capacità intera.');
  const {entry,manifest,sdk}=bindProgram(row.project,doc,row.ability);
  requireOk(same(manifest,bindProgram(row.project,original,row.ability).manifest),'La scelta degli attacchi è cambiata. Riapri la scheda.');
  requireOk(sdk===SDK,'Apri la bozza con il catalogo aggiornato.');
  checkManifest(manifest);
  const event=manifest.rules.find(r=>r.id===entry)?.on;
  const activities=item.definition.activities??{};
  const all=['turn.start','turn.end'].includes(event) ? [['',{name:'Turno del portatore'}]] : Object.entries(activities);
  const choices=[],failures=[];
  requireOk(all.length,'Manca un’attività sulla capacità. Creala sulla scheda per poterla collegare.');
  for(const [activity,a] of all){
    try{
      const value=validateBinding({version:1,sdk,entry,activity,manifest},activities,{item,revision:doc.definition.editor.automation.programRevision??1});
      choices.push({path:PROGRAM_PATH,baseValue:null,activity,name:(a.name||a.type||'Attività')+(all.length>1?' · '+activity:''),value});
    }catch(e){failures.push(reason(e));}
  }
  requireOk(choices.length,[...new Set(failures)].join(' '));
  return choices;
}

// The bridge is provided exclusively by the live, managed NPC view. An import
// cannot pick a server, campaign or document, even with matching JSON IDs.
export function npcConnection({app,actor,campaign,bridge}) {
  const {worldId,actorId}=actor;
  const endpoint='api/managed-actors/'+encodeURIComponent(worldId)+'/'+encodeURIComponent(actorId);
  let busy=false;
  const checkSession=doc=>{
    validateSource(doc);
    requireOk(bridge.active() && bridge.campaign()===campaign && doc.worldId===worldId && doc.actorId===actorId,
      'Scheda o campagna cambiata. Riapri la revisione.');
    return doc;
  };
  const expected=new Map();
  function inspect(row,doc=bridge.current()) {
    try {
      checkSession(doc);
      const ability=row.ability;
      requireOk(ability.source==='actor','Questa voce non è collegata a un oggetto di Foundry.');
      const item=entity(doc,ability.itemId);
      const original=entity(actor,ability.itemId);
      requireOk((item.transferId||'')===(original.transferId||'')&&item.type===original.type&&item.name===original.name,
        'La capacità è cambiata. Riapri la revisione.');
      const current=flags(item)?.program, composed=flags(item)?.composition, receipt=flags(item)?.profileSetup;
      const saved=expected.get(ability.key);
      if(saved){
        const found=saved.path===PROGRAM_PATH?current:saved.path===CLASSIC_PATH?composed:receipt;
        if(same(found,saved.value)&& (saved.path!==SETUP_PATH||item.definition.programManaged))
          return {state:'connected',text:'Foundry ha confermato il collegamento sulla scheda.'};
      }
      if(receipt && !item.definition.programManaged)
        return {state:'blocked',text: item.definition.khuzoeProfile?.message||'Verifica la preparazione già registrata in Foundry.'};
      if(composed?.rules?.length||Object.keys(flags(item)?.npcRules?.activities??{}).length)
        return {state:'managed',text:'La scheda ha già regole o una preparazione Khuzoe. Controllala prima di procedere.'};
      if(current){
        const identical=saved ? saved.path===PROGRAM_PATH&&same(saved.value,current) : !row.composition&&!row.setup&&(!row.project ||
          (current.entry===row.project.entry && same(current.manifest,row.project.manifest)));
        return identical ? {state:'connected',text:'Collegata · Foundry ha confermato il programma sulla scheda.'} :
          {state:'blocked',text:'Foundry ha un programma diverso. È stato conservato.'};
      }
      const pending=pendingFor(doc,item);
      if(pending){
        const patch=pending.patches?.find(p=>links.includes(p.path));
        if(pending.status==='pending'&&patch) {
          requireOk(!saved||saved.path===patch.path&&same(patch.value,saved.value),
            'È già in coda un altro programma per questa capacità.');
          return {state:'queued',text:'In coda · In attesa della conferma del GM in Foundry.'};
        }
        throw Error(pending.error||'C’è già una modifica su questa capacità. Controlla la sincronizzazione della scheda.');
      }
      const info=item.definition?.khuzoeProfile;
      if(item.definition?.programManaged) return {state:'managed',text:info?.message||'Khuzoe gestisce già questa capacità in Foundry.'};
      if(info?.state==='protected'||info?.state==='review') return {state:'blocked',text:info.message};
      if(info?.state==='setup'&&!row.setup)return row.project||row.composition?
        {state:'blocked',text:'È disponibile un profilo nativo. Sceglilo nel catalogo prima di collegare la capacità.'}:{state:'idle'};
      const meta=doc.definition?.editor?.automation;
      if(!row.composition)requireOk(meta?.program===1 && meta.sdk===SDK,'La scheda sincronizzata non conferma il catalogo richiesto. Verifica Khuzoe Automations e Wiki Sync, poi sincronizza la scheda.');
      requireOk(same(item.definition,original.definition),'I dati della capacità sono cambiati. Riapri la scheda prima di riprovare.');
      if(!(row.project||row.composition||row.setup))return {state:'idle'};
      const choices=options(row,item,doc,actor);
      const selected=choices.find(c=>c.activity===row.destination)??(choices.length===1?choices[0]:null);
      return {state:'ready',choices,selected,item,text:selected?'Collega a '+selected.name+' · '+doc.name:'Scegli l’attività di Foundry prima di collegare la proposta.'};
    } catch(e) {return {state:'blocked',text:reason(e)};}
  }
  async function send(row) {
    requireOk(!busy && row.saved && row.status==='saved','Approva la proposta prima di collegarla.');
    const saved=inspect(row);
    requireOk(saved.selected,saved.text);
    const getToken=()=>bridge.token?.()||app.auth?.getToken?.();
    const token=getToken();
    requireOk(token,'Accedi alla wiki con l’account del DM.');
    const {path,baseValue,value:wanted}=structuredClone(saved.selected);
    busy=true;
    try {
      const latest=await app.api.get(endpoint,{cache:false,token,campaignId:campaign});
      const doc=checkSession(latest.data);
      const now=inspect(row,doc);
      if(now.state==='connected'||now.state==='queued'){
        bridge.accept(doc);
        return now;
      }
      requireOk(now.selected && now.selected.path===path && same(now.selected.baseValue,baseValue) && same(now.selected.value,wanted),now.state==="blocked"?now.text:'La proposta è cambiata.');
      requireOk(readNpc(doc).summary===readNpc(actor).summary,'Le statistiche dell’NPC sono cambiate. Riapri la scheda.');
      requireOk(token===getToken(),'Account cambiato. Riapri la scheda.');
      const {itemId,transferId=''}=now.item;
      const body={kind:'item.update',target:{itemId,transferId},expectedRevision:doc.revision,
        ...(path!==PROGRAM_PATH||doc.definition.editor.automation.programRevision===2?{npcLink:1}:{}),
        patches:[{path,baseValue,value:wanted}]};
      // One write only. Never replay a stale approval on a newer item.
      const response=await app.api.post(endpoint+'/commands',body,{token,campaignId:campaign});
      const command=response?.command;
      requireOk(command?.id && command.status==='pending' && command.target?.itemId===itemId &&
        command.patches?.some(p=>p.path===path&&same(p.value,wanted)),
        'La coda non ha confermato l’invio. Controlla la sincronizzazione prima di riprovare.');
      expected.set(row.ability.key,{path,value:wanted});
      bridge.accept(doc,command);
      return {state:'queued',text:'Bozza salvata e inviata. Foundry deve ancora confermare il collegamento.'};
    } finally {busy=false;}
  }
  // Cache only the list badge. Approval and send always re-run all checks,
  // even for a document that still reports the same revision.
  const badges=new WeakMap();
  function state(row){
    const doc=bridge.current();
    const inputs=[doc,doc?.revision,doc?.sync?.commands,row.project,row.composition,row.setup,row.candidate,
      expected.get(row.ability.key),bridge.campaign(),bridge.active()];
    const prior=badges.get(row);
    if(prior&&inputs.every((v,i)=>v===prior.inputs[i]))return prior.state;
    const value=inspect(row,doc).state;
    badges.set(row,{inputs,state:value});
    return value;
  }
  return {inspect,send,state};
}
