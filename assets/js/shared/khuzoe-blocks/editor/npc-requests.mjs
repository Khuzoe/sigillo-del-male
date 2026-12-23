import {catalog} from '../index.mjs';
import {readNpc} from './npc-sheet.mjs';
import {classicContext,attackRefs,activityRefs} from './npc-classic.mjs';
import {makeRequest,envelope,checkPortable,previewFor} from './astra-contract.mjs';

export const states={
  pending:'In attesa', working:'In elaborazione', question:'Chiarimenti richiesti',
  ready:'Da approvare', approved:'Approvata', cancelled:'Annullata'
};
export const batchSize=40;
export const noteSize=2000;
export const address='api/automation-requests';

// Build the same mechanical snapshot in the Worker and in the review panel.
// Private notes and actor data never go into the queue. Bind aliases to their
// targets in the fingerprint, even when two attacks have identical labels.
export function sheetFor(actor) {
  const sheet=readNpc(actor);
  return async itemId=>{
    const candidates=sheet.abilities.filter(a=>a.source==='actor' && a.itemId===itemId);
    const items=actor.definition?.items?.filter(i=>i.itemId===itemId);
    if(!itemId || candidates.length!==1 || items?.length!==1 || candidates[0].existing)
      throw Error('Capacità non disponibile, già gestita o priva di un identificativo univoco.');
    const ability=candidates[0],npc=classicContext(actor,ability);
    const {name,summary}=sheet;
    const {key,itemId:localId,actorName,...mechanics}=ability;
    const packet={sdk:catalog.moduleVersion,name,summary,ability:mechanics,npc,
      related:sheet.abilities.filter(a=>a!==ability).map(a=>a.name)};
    const refs=[[...activityRefs(actor,ability)],[...attackRefs(actor,ability)],items[0].transferId||''];
    const bytes=new TextEncoder().encode(JSON.stringify([packet,refs]));
    const digest=await crypto.subtle.digest('SHA-256',bytes);
    const fingerprint=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
    return {packet,fingerprint};
  };
}

export function previewAnswer(answer,packet) {
  if(packet.sdk!==catalog.moduleVersion)throw Error('Aggiorna il catalogo prima di continuare.');
  if(answer?.status!=='proposal')throw Error('Serve una proposta. Per chiedere dettagli usa il comando di chiarimento.');
  const request=makeRequest({mode:'create',instruction:packet.ability.name.slice(0,160),npc:packet.npc});
  checkPortable(answer,request);
  return previewFor(envelope(answer),request);
}

export function requestClient({app,actor,campaign,bridge}) {
  const {worldId:world,actorId:id}=actor;
  const snapshot=sheetFor(actor);
  function session(){
    const doc=bridge.current();
    const token=bridge.token?.()||app.auth?.getToken?.();
    if(!token || !bridge.active() || bridge.campaign()!==campaign || doc?.actorId!==id ||
      doc.worldId!==world || !doc.permissions?.isEditor)
      throw Error('Riapri la scheda come DM della campagna.');
    return {token,campaignId:campaign,cache:false};
  }
  async function call(data) {
    const options=session();
    const result=data ? await app.api.post(address,{...data,world,actor:id},options)
      : await app.api.get(address,{...options,query:{world,actor:id}});
    if(session().token!==options.token || result?.ok!==true || result.campaignId!==campaign)
      throw Error('Sessione o campagna cambiata. Riapri la scheda.');
    return result;
  }
  return {
    snapshot,
    async list(){return (await call()).requests;},
    async submit(rows,note){
      const items=await Promise.all(rows.map(async row=>{
        const item=row.ability.itemId;
        return {item,fingerprint:(await snapshot(item)).fingerprint,note:row.extra.trim()};
      }));
      return call({action:'submit',items,note});
    },
    async update(action,record,note=''){
      const {id,version,item}=record;
      const fingerprint=action==='revise' ? (await snapshot(item)).fingerprint : undefined;
      return (await call({action,id,version,note,fingerprint})).request;
    }
  };
}
