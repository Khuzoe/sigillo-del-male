import {catalogEntries,rows} from './memory.mjs';
import {fold} from './narrative.mjs';
const origin='https://sigillo-api.khuzoe.workers.dev';
export async function call(campaignId,route,token,body){
  const url=new URL(route,origin);
  url.searchParams.set('campaign',campaignId);
  const response=await fetch(url,{headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},method:body?'POST':'GET',body:body?JSON.stringify({...body,campaignId}):undefined,signal:AbortSignal.timeout(30000),redirect:'error'});
  const data=await response.json().catch(()=>null);
  if(!response.ok||!data||data.ok===false)throw Error(response.status===409?'La versione online è cambiata. Sincronizza e confronta prima di salvare.':response.status===404?'Servizio wiki non disponibile. Verifica la distribuzione del Worker.':data?.error||'Errore wiki '+response.status);
  if(data.campaignId&&data.campaignId!==campaignId)throw Error('Risposta relativa a una campagna diversa.');
  return data;
}
export async function sync(db,token){
  const get=route=>call(db.id,route,token);
  const tasks=[['npc','/api/managed-actors?view=search'],['player','/api/directory/players'],['item','/api/data/items'],['mission','/api/missions'],['session','/api/session-journal'],['legacy','/api/data/characters'],['calendar','/api/calendar'],['chronicle','/api/chronicle']];
  const results=await Promise.allSettled(tasks.map(([,route])=>get(route)));
  const warnings=[],live=[],stamp=new Date().toISOString();
  if(results.every(r=>r.status==='rejected'))throw Error('Wiki non disponibile. Verifica la connessione e il codice di accesso.');
  db.atomic(()=>{
    for(const [i,[type,route]] of tasks.entries()){
      const result=results[i];
      if(result.status==='rejected')warnings.push(route+' · '+result.reason.message);
      const data=result.value;
      if(type==='calendar'){
        const d=data?.calendar?.clock?.date;
        const month=data?.calendar?.definition?.months?.findIndex(m=>m.id===d?.monthId)??-1;
        if(d?.year!=null&&month>=0)db.set('clock',[d.year,month+1,d.day].join('-'));
      }else if(type==='chronicle'){
        if(data){
          db.set('published',rows(data).filter(x=>x.campaignId===db.id));
          db.set('heads',data.history||[]);
        }
        db.set('canEdit',!!data?.permissions?.canEdit);
      }else{
        // Cache only the narrative projection. Do not retain account, XP or stat payloads.
        if(type==='npc'&&data)db.set('retired',[...data.managedLegacyCharacterIds||[],...data.archivedLegacyCharacterIds||[]]);
        if(data)db.set('catalog:'+type,catalogEntries(type==='legacy'?'npc':type,rows(data).filter(row=>!row.campaignId||row.campaignId===db.id)));
        const retired=new Set(db.get('retired',[]));
        live.push(...db.get('catalog:'+type,[]).filter(row=>type!=='legacy'||!retired.has(row.id)));
      }
    }
    db.set('online',live);
    db.set('sync',{stamp,warnings});
  });
  return {stamp,warnings};
}
export async function fetchProfiles(db,token,text){
  const selected=db.get('online',[]).filter(e=>e.worldId&&e.actorId&&text.includes(fold(e.name))).slice(0,20);
  for(const group of Array.from({length:Math.ceil(selected.length/4)},(_,i)=>selected.slice(i*4,i*4+4))){
    await Promise.all(group.map(async e=>{
      const path='/api/managed-actors/'+encodeURIComponent(e.worldId)+'/'+encodeURIComponent(e.actorId)+'/profile';
      const profile=(await call(db.id,path,token)).data;
      if(profile&&(!profile.campaignId||profile.campaignId===db.id))e.text=catalogEntries(e.type,[{...e,profile}])[0]?.text||e.text;
    }));
  }
  const live=db.get('online',[]);
  for(const e of selected){
    const target=live.find(a=>a.worldId===e.worldId&&a.actorId===e.actorId);
    if(target)target.text=e.text;
  }
  db.set('online',live);
}
export async function publish(db,token,job,record){
  const expectedRevision=job.revision||0;
  const data=await call(db.id,'/api/chronicle/'+(record?'publish':'undo'),token,record?{record,expectedRevision}:{id:job.id,expectedRevision});
  if(data.id!==job.id||!Number.isInteger(data.revision))throw Error('Risposta della wiki inattesa, verifica il registro.');
  job.wikiActive=!!data.active;
  return data.revision;
}
