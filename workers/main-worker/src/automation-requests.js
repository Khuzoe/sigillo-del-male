import {sheetFor,previewAnswer,batchSize,noteSize} from '../../../assets/js/shared/khuzoe-blocks/editor/npc-requests.mjs';

const key=v=>typeof v==='string' && /^[a-z0-9_-]{1,96}$/.test(v);
function check(ok,msg,status=400) {
  if(!ok)throw Object.assign(new Error(msg),{queueStatus:status});
}
const note=(s='',required=false)=>{
  check(typeof s==='string' && s.length<=noteSize && (!required||s.trim()),'Controlla la lunghezza delle indicazioni.');
  return s.trim();
};
const unchanged='La richiesta è cambiata. Aggiorna la coda prima di continuare.';
const obsolete='La capacità è cambiata. Riapri la scheda e aggiorna la richiesta.';
const adminActions=['take','release','ask','deliver'];
const select='id, world, actor, item, npc, ability, state, version, created, updated';
const full=select+', fingerprint, history, answer';
const read=({owner,processor,history,answer,...row})=>({...row,history:JSON.parse(history),answer:JSON.parse(answer)});
const entry=(role,text)=>({role,text,at:new Date().toISOString()});
const deny='Operazione non autorizzata.';
const missing='Richiesta non trovata.';

async function run(request,{db,who,admin,campaignId,loadActor}) {
  check(who,deny,403);
  check(db?.prepare,'La coda richiede la migrazione D1 0010.',503);
  const query=new URL(request.url).searchParams;
  const sql=(q,...values)=>db.prepare(q).bind(...values);
  const get=async id=>{
    check(typeof id==='string' && /^[a-f0-9-]{36}$/.test(id),missing,404);
    const row=await sql('SELECT '+full+', owner, processor FROM automation_requests WHERE campaign=? AND id=?',campaignId,id).first();
    check(row&&(row.owner===who||admin),missing,404);
    return row;
  };
  async function source(world,actor) {
    check(key(world)&&key(actor),'Scheda non valida.');
    const doc=await loadActor(world,actor);
    check(doc?.actorType==='npc' && doc.worldId===world && doc.actorId===actor &&
      (!doc.campaignId || doc.campaignId===campaignId),'NPC non disponibile in questa campagna.',404);
    const snapshot=sheetFor(doc);
    return async (item,expected)=>{
      let result;
      try{result=await snapshot(item);}catch{check(false,obsolete,409);}
      check(result.fingerprint===expected,obsolete,409);
      return result.packet;
    };
  }
  async function packet(row){
    return (await source(row.world,row.actor))(row.item,row.fingerprint);
  }
  if(request.method==='GET'){
    const scope=query.get('scope')||'mine';
    check(['mine','admin','summary'].includes(scope),'Filtro non valido.');
    check(scope==='mine'||admin,deny,403);
    if(scope==='summary'){
      // Stable IDs plus revision allow a watcher to deduplicate without reading any NPC content.
      const {results}=await sql("SELECT id, notice_version AS version FROM automation_requests WHERE campaign=? AND state='pending' ORDER BY updated,id",campaignId).all();
      return {pending:results};
    }
    if(query.has('id')){
      const row=await get(query.get('id'));
      check(admin&&scope==='admin',deny,403);
      return {request:read(row),packet:await packet(row)};
    }
    if(query.has('actor')||query.has('world')){
      const world=query.get('world'),actor=query.get('actor');
      check(key(world)&&key(actor)&&scope==='mine','Seleziona un NPC della campagna.');
      const {results}=await sql('SELECT '+full+" FROM automation_requests WHERE campaign=? AND owner=? AND world=? AND actor=? AND state<>'cancelled' ORDER BY updated DESC",campaignId,who,world,actor).all();
      return {requests:results.map(read)};
    }
    const mine=scope==='mine';
    const {results}=await sql('SELECT '+select+", owner=? AS mine FROM automation_requests WHERE campaign=? AND state NOT IN ('cancelled','approved')"+
      (mine?' AND owner=?':'')+' ORDER BY updated,id',who,campaignId,...(mine?[who]:[])).all();
    return {requests:results};
  }

  check(request.method==='POST','Metodo non consentito.',405);
  check(request.headers.get('content-type')?.split(';')[0].trim()==='application/json','Serve un documento JSON.',415);
  const maxBytes=192000;
  check(Number(request.headers.get('content-length')||0)<=maxBytes,'Richiesta troppo grande.',413);
  const raw=await request.text();
  check(new TextEncoder().encode(raw).length<=maxBytes,'Richiesta troppo grande.',413);
  let body;
  try{body=JSON.parse(raw);}catch{check(false,'JSON non valido.');}
  check(body && typeof body==='object' && (!Object.hasOwn(body,'campaignId')||body.campaignId===campaignId),'Campagna errata.');
  const {action,world,actor,id,version}=body;
  const now=new Date().toISOString();
  if(action==='submit'){
    const {items}=body;
    check(Array.isArray(items)&&items.length>0&&items.length<=batchSize,'Scegli da 1 a '+batchSize+' capacità.');
    const make=await source(world,actor);
    const common=note(body.note), seen=new Set(),rows=[];
    for(const choice of items){
      const item=choice?.item;
      check(typeof item==='string'&&!seen.has(item),'Capacità non valida o duplicata.');
      seen.add(item);
      const data=await make(item,choice.fingerprint);
      const text=[common,note(choice.note)].filter(Boolean).join('\n');
      rows.push({id:crypto.randomUUID(),item,npc:data.name.slice(0,200),ability:data.ability.name.slice(0,200),
        fingerprint:choice.fingerprint,history:JSON.stringify(text?[entry('dm',text)]:[])});
    }
    // A single SQLite statement rolls back the entire selection on duplicate requests.
    await sql(`INSERT INTO automation_requests (id,campaign,owner,world,actor,item,npc,ability,fingerprint,state,history,created,updated)
      SELECT value->>'id',?,?,?, ?,value->>'item',value->>'npc',value->>'ability',value->>'fingerprint','pending',value->>'history',?,?
      FROM json_each(?)`,campaignId,who,world,actor,now,now,JSON.stringify(rows)).run();
    return {submitted:rows.length};
  }

  const worker=adminActions.includes(action);
  check(worker?admin:['cancel','revise','approve'].includes(action),deny,403);
  const row=await get(id);
  if(!worker)check(row.owner===who && row.world===world && row.actor===actor,missing,404);
  check(Number.isSafeInteger(version)&&version===row.version&&row.state!=='cancelled',unchanged,409);
  let state,processor=null,answer=row.answer,fingerprint=row.fingerprint,npc=row.npc,ability=row.ability;
  const history=JSON.parse(row.history);
  let data;
  if(action==='cancel')state='cancelled';
  else if(action==='revise'){
    check(['question','ready','approved','pending','working'].includes(row.state),unchanged,409);
    data=await (await source(world,actor))(row.item,body.fingerprint);
    const changed=fingerprint!==body.fingerprint;
    check(changed||!['pending','working'].includes(row.state),unchanged,409);
    if(changed)answer=null;
    fingerprint=body.fingerprint;npc=data.name.slice(0,200);ability=data.ability.name.slice(0,200);
    history.push(entry('dm',note(body.note,true)));
    state='pending';
  } else if(action==='approve'){
    check(row.state==='ready'&&answer,unchanged,409);
    await packet(row);
    state='approved';
  } else if(action==='take'){
    check(row.state==='pending',unchanged,409);
    data=await packet(row);
    processor=who;state='working';
  } else {
    check(row.state==='working'&&row.processor===who,unchanged,409);
    if(action==='release')state='pending';
    if(action==='ask'){
      history.push(entry('editor',note(body.note,true)));
      state='question';
    }
    if(action==='deliver'){
      data=await packet(row);
      try{previewAnswer(body.answer,data);}catch(e){check(false,'Proposta non valida. '+e.message,422);}
      answer=JSON.stringify(body.answer);
      check(new TextEncoder().encode(answer).length<=64000,'Proposta troppo grande.',413);
      state='ready';
    }
  }
  const updated=await sql(`UPDATE automation_requests SET state=?, processor=?, answer=?, history=?, fingerprint=?, npc=?, ability=?, updated=?,
    notice_version=CASE WHEN ?='revise' THEN version+1 ELSE notice_version END, version=version+1
    WHERE campaign=? AND id=? AND version=? RETURNING `+full,
    state,processor,answer,JSON.stringify(history.slice(-24)),fingerprint,npc,ability,now,action,campaignId,id,version).first();
  check(updated,unchanged,409);
  return {request:read(updated),...(action==='take'?{packet:data}:{})};
}

export async function automationRequests(request,context,respond){
  try{
    const result=await run(request,context);
    return respond({ok:true,campaignId:context.campaignId,...result},200);
  }catch(e){
    if(e.queueStatus)return respond({ok:false,error:e.message},e.queueStatus);
    if(/UNIQUE constraint failed/i.test(e.message))return respond({ok:false,error:'Una capacità è già in coda. Aggiorna l’elenco e riprova.'},409);
    if(/no such table.*automation_requests/i.test(e.message))return respond({ok:false,error:'Applica la migrazione D1 0010 per attivare la coda.'},503);
    return respond({ok:false,error:'Coda temporaneamente non disponibile. Riprova.'},503);
  }
}
