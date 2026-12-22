import {createServer} from 'node:http';
import {randomBytes,randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {join,resolve,relative,isAbsolute,sep} from 'node:path';
import {homedir} from 'node:os';
import {createWriteStream,mkdirSync,readFileSync,unlinkSync,existsSync} from 'node:fs';
import {pipeline} from 'node:stream/promises';
import {Transform} from 'node:stream';
import {Engine} from './core/engine.mjs';
import {localDate,profile,validId} from './core/config.mjs';
import {issuePlayerCode,playerAccess,revokePlayer} from './core/player-links.mjs';
import {narrative,fold,sourceText,schema} from './core/narrative.mjs';
import {chatgpt,prompt} from './core/astra.mjs';
import {call,sync} from './core/wiki.mjs';
import {diary,markdown} from './core/export.mjs';
import {diagnose,previewClip} from './media/index.mjs';

const here=fileURLToPath(new URL('.',import.meta.url));
const root=join(process.env.LOCALAPPDATA||join(homedir(),'.local','share'),'KhuzoeChronicle');
const random=()=>randomBytes(32).toString('hex');
const assets={'/':['web/index.html','text/html'],'/ui.css':['web/ui.css','text/css'],'/app.js':['web/app.js','text/javascript'],'/icons.js':['node_modules/lucide/dist/umd/lucide.min.js','text/javascript']};
assets['/zoe.ico']=assets['/favicon.ico']=['windows/zoe-chronicle.ico','image/x-icon'];
Object.assign(assets,{'/giocatore':['web/player.html','text/html'],'/player.js':['web/player.js','text/javascript'],'/player.css':['web/player.css','text/css']});
const fail=message=>{throw Error(message)};
const parse=async (req,limit=16*1024*1024)=>{
  const chunks=[];let total=0;
  for await(const buf of req){total+=buf.length;if(total>limit)fail('Richiesta troppo grande.');chunks.push(buf)}
  return JSON.parse(Buffer.concat(chunks).toString()||'{}');
};
const plainMap=obj=>Object.fromEntries(Object.entries(obj||{}).filter(([k,v])=>typeof v==='string'&&k.length<200&&v.trim()).map(([k,v])=>[k,v.trim().slice(0,200)]));
function configure(engine,id,body){
  const cfg=engine.config;
  const p=profile(cfg,id),settings=body.settings||{};
  for(const field of ['guildId','textId','voiceId','origin'])p[field]=String(settings[field]||'').trim();
  if(p.origin){
    const origin=new URL(p.origin);
    if(!['http:','https:'].includes(origin.protocol))fail('Origine Foundry non valida.');
    p.origin=origin.origin;
  }
  for(const field of ['notify','autoConnect','autoAnalyze','autoPublish'])p[field]=settings[field]===true;
  p.members=(settings.members||[]).filter(m=>m.discordId).map(({discordId,name,character})=>({discordId:String(discordId).trim(),name:String(name).trim(),character:String(character).trim()}));
  p.operators=(settings.operators||[]).map(String).filter(Boolean);
  if(p.autoPublish&&!p.autoAnalyze)fail('La pubblicazione automatica richiede l’analisi automatica.');
  const media={diarization:body.media?.diarization===true};
  for(const k of ['ffmpeg','whisper','model','python','diarizationModel']){
    const v=String(body.media?.[k]||'').trim();
    if(v&&!isAbsolute(v))fail('Usa un percorso assoluto per '+k);
    if(v)media[k]=v;
  }
  const backupDir=String(body.backupDir||'').trim();
  if(backupDir&&!isAbsolute(backupDir))fail('Percorso di backup non valido.');
  if(backupDir){
    const sub=relative(resolve(here,'..'),resolve(backupDir));
    if(!isAbsolute(sub)&&sub!=='..'&&!sub.startsWith('..'+sep))fail('Salva il backup fuori dalla cartella della wiki.');
  }
  const live=engine.recorder.status();
  if(live.campaignId===id&&(live.connected||live.id)){
    const old=profile(cfg,id);
    if(body.token||['members','operators','guildId','textId','voiceId','notify'].some(k=>JSON.stringify(p[k])!==JSON.stringify(old[k])))
      fail('Disconnetti il bot prima di modificare canali o partecipanti.');
  }
  if(body.token)engine.vault.set('bot-'+id,body.token.trim());
  cfg.profiles[id]=p;cfg.media=media;cfg.backupDir=backupDir;engine.saveConfig();
}

async function foundry(engine,body,req){
  const id=body.campaignId;
  const p=profile(engine.config,id);
  if(!p.origin||p.origin!==req.headers.origin||!engine.vault.has('pair-'+id)||req.headers.authorization!=='Bearer '+engine.vault.get('pair-'+id))fail('Associa questo mondo sul PC.');
  return remoteCommand(engine,id,body);
}

function remoteStatus(engine,id){
  const s=engine.recorder.status();
  if(s.campaignId && s.campaignId!==id){
    if(s.id||!['ready','error'].includes(s.state))return {ok:true,state:'blocked',connected:false,elapsed:0,error:'Un’altra campagna è in uso. Termina prima la sessione attiva.'};
    return {ok:true,state:'offline',connected:false,elapsed:0,switchOnStart:true};
  }
  return {ok:true,state:s.state,connected:s.connected,elapsed:s.elapsed,error:s.error};
}

function storeContext(engine,id,body){
  const db=engine.db(id);
  if(body.action==='context'||body.action==='start'||body.action==='stop'){
    if(Array.isArray(body.entities))db.set('foundry',body.entities.slice(0,1000).filter(e=>typeof e?.id==='string'&&e.id&&typeof e.name==='string'&&e.name&&['npc','player','location','item'].includes(e.type))
      .map(e=>({id:e.id.slice(0,150),type:e.type,name:e.name.slice(0,200),text:''})));
    if(typeof body.gameDate==='string'&&/^\d{1,8}-\d{1,2}-\d{1,3}$/.test(body.gameDate)){
      db.set('clock',body.gameDate);
      if(body.action!=='context')db.set('recordingDate',body.gameDate);
    }
  }
}

const remoteBusy=new WeakSet();
async function remoteCommand(engine,id,body,operatorId){
  const {action}=body,rec=engine.recorder;
  if(!['context','start','stop','pause','resume','status'].includes(action))fail('Comando non previsto.');
  const status=remoteStatus(engine,id);
  if(action==='status')return status;
  if(status.state==='blocked')fail(status.error);
  if(remoteBusy.has(engine))fail('Operazione Foundry in corso. Aggiorna tra poco.');
  remoteBusy.add(engine);
  try{
    if(action==='start'){
      const current=rec.status();
      if(current.id||!['offline','ready','error'].includes(current.state))fail('Il registratore è occupato.');
      if(!engine.vault.has('bot-'+id)&&!status.connected)fail('Configura il bot della campagna in Chronicle.');
      if(status.switchOnStart || (!status.connected&&current.campaignId))await rec.disconnect();
      if(!status.connected)await engine.connect(id);
      if(engine.config.selected!==id){engine.config.selected=id;engine.saveConfig()}
    }
    if(action!=='context'){
      const current=rec.status();
      if(current.campaignId!==id)fail('La campagna non è collegata.');
      if(operatorId&&['start','resume'].includes(action)){
        if(engine.config.playerLinks[id]?.operatorId!==operatorId)fail('Abbinamento revocato.');
        if(!current.present?.includes(operatorId))fail('Entra nel vocale Discord della campagna con l’account abbinato.');
      }
    }
    if(action==='start')await rec.start();
    if(action==='stop'){
      // An optional calendar or a malformed catalog must never prevent stopping.
      try{if(rec.status().id)storeContext(engine,id,body)}finally{await rec.stop()}
    }else if(action==='start'||action==='context')storeContext(engine,id,body);
    else await rec[action]();
    return remoteStatus(engine,id);
  }finally{remoteBusy.delete(engine)}
}

async function playerControl(engine,body,req,res){
  const grant=playerAccess(engine,body,req,res);
  if(!grant)return {ok:true,paired:false};
  const {id,operatorId}=grant;
  const name=engine.config.campaigns.find(c=>c.id===id).name;
  const operator=profile(engine.config,id).members.find(m=>m.discordId===operatorId).name;
  if(body.action==='start'&&body.consent!==true)fail('Conferma prima il consenso di tutti.');
  const result=await remoteCommand(engine,id,body.action==='pair'?{action:'status'}:body,operatorId);
  return {...result,paired:true,name,operator};
}

async function api(engine,body,uploads){
  const id=body.campaignId||engine.config.selected,action=body.action;
  if(action==='newCampaign'){
    const key=fold(body.name).replaceAll(' ','-');
    if(!validId(key)||engine.config.campaigns.some(c=>c.id===key))fail('Nome non valido o già utilizzato.');
    engine.config.campaigns.push({id:key,name:body.name.trim()});engine.saveConfig();
    return {selected:key};
  }
  const db=engine.db(id);
  const rec=engine.recorder;
  if(action==='playerCode')return issuePlayerCode(engine,id,body.operatorId);
  if(action==='revokePlayer')return revokePlayer(engine,id);
  if(action==='select'){
    if(rec.status().campaignId&&rec.status().campaignId!==id)fail('Disconnetti prima il bot della campagna attiva.');
    engine.config.selected=id;engine.saveConfig();
  }
  if(action==='info'||action==='select')return engine.info(id);
  if(action==='settings'){configure(engine,id,body);return engine.info(id)}
  if(action==='diagnose'){
    const media=await diagnose(engine.config.media);
    const semantic=await import('./semantic/index.mjs').catch(()=>null);
    return {...media,codex:await chatgpt().catch(()=>false),semantic:!!(await semantic?.available())};
  }
  if(action==='wikiLogin'){
    const out=await call(id,'/auth/device/login','',{code:body.code});
    if(!out.token)fail('Accesso non riuscito.');
    engine.vault.set('wiki-'+id,out.token);return {ok:true};
  }
  if(action==='forget'){
    if(!['wiki','bot','pair'].includes(body.which))fail('Credenziale non valida.');
    if(body.which==='bot'&&rec.status().connected)await rec.disconnect();
    engine.vault.set(body.which+'-'+id,'');return {ok:true};
  }
  if(action==='pair'){
    if(!profile(engine.config,id).origin)fail('Salva prima l’origine del mondo Foundry.');
    const secret=random();engine.vault.set('pair-'+id,secret);return {secret};
  }
  if(action==='backup')return {file:db.backup(engine.config.backupDir||undefined)};
  if(action==='sync'){
    const token=engine.vault.get('wiki-'+id);
    if(!token)fail('Accedi alla wiki per aggiornare il contesto.');
    return sync(db,token);
  }
  if(action==='alias'){
    const map=plainMap(body.aliases);
    db.set('aliases',Object.fromEntries(Object.entries(map).map(([k,v])=>[fold(k),v])));
    return db.aliases();
  }
  if(action==='memory'){
    const q=String(body.query||'');
    const all=db.catalog(),docs=body.type?all.filter(x=>x.type===body.type):all;
    const matches=q?db.search(q,all.length).filter(e=>!body.type||e.type===body.type):docs.slice().reverse();
    const counts={};
    for(const d of all)counts[d.type]=(counts[d.type]||0)+1;
    return {counts,total:matches.length,hits:matches.slice(body.offset||0,(body.offset||0)+50)};
  }
  if(action==='discord'){
    if(body.command==='connect')return engine.connect(id);
    if(body.command==='recover'&&rec.recoveries().some(r=>r.id===body.id&&r.campaignId===id))return rec.recover(body.id);
    if(!['disconnect','start','stop','pause','resume','note','panel'].includes(body.command)||rec.status().campaignId!==id)fail('Bot non collegato alla campagna.');
    return rec[body.command](body.text);
  }
  if(action==='ingest'){
    if(!Array.isArray(body.files)||!body.files.length||body.files.length>64||new Set(body.files.map(t=>t.key)).size!==body.files.length)fail('Seleziona le tracce.');
    const tracks=body.files.map(f=>{
      const track=uploads.get(f.key);if(!track||track.campaignId!==id)fail('Sorgente scaduta. Scegli di nuovo il file.');
      return {path:track.path,name:String(f.name||'').slice(0,160),character:String(f.character||'').slice(0,160),offset:Math.max(0,Number(f.offset)||0)};
    });
    const output=await engine.ingest({campaignId:id,tracks,playedOn:body.playedOn||localDate(),gameDate:String(body.gameDate||''),title:String(body.title||'').slice(0,230)});
    for(const f of body.files){
      const file=uploads.get(f.key);
      if(file&&output.duplicate&&existsSync(file.path))unlinkSync(file.path);
      uploads.delete(f.key);
    }
    return output;
  }
  const job=engine.job(db,body.id);
  if(action==='detail')return engine.detail(db,body.id);
  if(action==='cancel'){engine.pending.get(id+job.id)?.abort();return {ok:true}}
  engine.ensureIdle(job);
  if(body.version&&body.version!==job.updatedAt)fail('La sessione è cambiata. Riaprila prima di salvare.');
  if(action==='transcript'){
    if(!job.segments?.length)fail('Nessuna trascrizione.');
    const edits=body.edits||[];
    for(const e of edits){
      const seg=job.segments[e.index];
      if(!Number.isInteger(e.index)||!seg||typeof e.text!=='string')fail('Segmento non valido.');
      seg.text=e.text.trim();seg.speaker=String(e.speaker||seg.speaker).slice(0,160);
    }
    job.speakers=plainMap(body.speakers);
    job.gameDate=String(body.gameDate||'').trim();
    db.save(job);
  }else if(action==='draft'){
    job.draft=narrative(body.draft);job.gameDate=String(body.gameDate||'').trim();
    job.state='review';job.message='Bozza modificata.';db.save(job);
  }else if(action==='baseRevision'){
    const head=db.get('heads',[]).find(h=>h.id===job.id);
    if(!head||head.revision!==body.revision||head.revision<=job.revision)fail('Sincronizza nuovamente la wiki.');
    job.revision=head.revision;job.wikiActive=!!head.active;
    job.state='review';job.message='Confronto completato. La bozza locale non è cambiata.';db.save(job);
  }else if(action==='analyze'||action==='transcribe'){
    engine.enqueue(db,job.id,action);
  }else if(action==='approve'){
    await engine.approve(db,job);
  }else if(action==='publish'||action==='undoWiki'){
    await engine.publish(db,job,action==='publish');
  }else if(action==='undo'){
    db.undo(job);
  }else if(action==='context'){
    return engine.context(db,job,AbortSignal.timeout(60000));
  }else fail('Operazione sconosciuta.');
  return engine.detail(db,body.id);
}

export async function serve({directory=root,port=47842,services={}}={}){
  const engine=new Engine(directory,services);
  const secret=random(),uploads=new Map(),busy=new Set();
  let origin;
  const server=createServer(async(req,res)=>{
    const json=data=>{res.setHeader('Content-Type','application/json; charset=utf-8');res.end(JSON.stringify(data))};
    res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; media-src 'self' blob:; style-src 'self' 'unsafe-inline'");
    try{
      if(!origin||'http://'+req.headers.host!==origin)fail('Host non valido.');
      const path=new URL(req.url,origin).pathname;
      if(path==='/foundry'){
        if(!req.headers.origin||!Object.values(engine.config.profiles).some(p=>p.origin===req.headers.origin))fail('Origine Foundry non configurata.');
        res.setHeader('Access-Control-Allow-Origin',req.headers.origin);
        res.setHeader('Access-Control-Allow-Headers','Content-Type, Authorization');
        res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Private-Network','true');
        if(req.method==='OPTIONS')return res.end();
        if(req.method!=='POST')fail('Usa POST.');
        return json(await foundry(engine,await parse(req),req));
      }
      if(req.headers.origin&&req.headers.origin!==origin)fail('Origine non valida.');
      // Same-origin popup only. Never extend the GM CORS allowlist to a DM's dynamic IP.
      if(path==='/player/control'){
        if(req.method!=='POST'||req.headers.origin!==origin||req.headers['x-chronicle']!=='player'||
          req.headers['content-type']!=='application/json'||(req.headers['sec-fetch-site']&&req.headers['sec-fetch-site']!=='same-origin')){
          res.statusCode=403;return json({error:'Apri il pannello locale dal microfono Foundry.'});
        }
        return json(await playerControl(engine,await parse(req,1024*1024),req,res));
      }
      if(req.method==='GET'&&Object.hasOwn(assets,path)){
        const [file,type]=assets[path];res.setHeader('Content-Type',type.startsWith('text/')?type+'; charset=utf-8':type);
        return res.end(readFileSync(join(here,file)));
      }
      if(req.method!=='POST'||req.headers.authorization!=='Bearer '+secret){res.statusCode=403;return json({error:'Apri Chronicle dall’icona accanto all’orologio.'})}
      if(path==='/upload'){
        const id=req.headers['x-campaign'],db=engine.db(id);
        const dir=join(db.path,'Importazioni');mkdirSync(dir,{recursive:true});
        const ext=String(req.headers['x-ext']||'').toLowerCase();
        if(!/^\.(txt|md|pdf|srt|vtt|json|mp3|wav|flac|ogg|opus|webm|m4a|m4v|mp4|mov|mkv|aac|wma|mka|avi|mpeg|mpg|oga|aiff)$/.test(ext))fail('Formato non supportato.');
        const key=randomUUID(),file=join(dir,key+ext);
        let size=0;
        const max=['.txt','.md','.srt','.vtt','.json','.pdf'].includes(ext)?32*1024**2:32*1024**3;
        const guard=new Transform({transform(chunk,_,cb){size+=chunk.length;cb(size>max?Error('File troppo grande.'):null,chunk)}});
        try{await pipeline(req,guard,createWriteStream(file,{flags:'wx'}))}catch(e){if(existsSync(file))unlinkSync(file);throw e}
        uploads.set(key,{path:file,campaignId:id});return json({key});
      }
      const body=await parse(req);
      if(path==='/export'||path==='/voice'){
        const db=engine.db(body.campaignId),job=engine.job(db,body.id);
        if(path==='/voice'){
          const s=job.segments?.[body.index];
          if(!s||!Number.isInteger(body.index))fail('Segmento assente.');
          const track=job.tracks[s.trackIndex]||job.tracks.find(t=>s.speaker===(t.character||t.name))||job.tracks[0];
          const clip=await previewClip({path:track.path,start:Math.max(0,s.start-(track.offset||0)),end:s.end-(track.offset||0),settings:engine.config.media,signal:AbortSignal.timeout(25000)});
          res.setHeader('Content-Type','audio/wav');return res.end(clip);
        }
        if(['txt','astra'].includes(body.format)){
          if(!job.segments?.length)fail('Nessuna trascrizione disponibile.');
          res.setHeader('Content-Type','text/plain; charset=utf-8');
          if(body.format==='txt')return res.end(sourceText(job));
          const context=await engine.context(db,job,AbortSignal.timeout(90000));
          return res.end('Restituisci un unico file JSON valido che rispetti questo schema.\n'+JSON.stringify(schema)+'\n\n'+prompt(job,context));
        }
        if(body.format==='json')return json({campaignId:db.id,playedOn:job.playedOn,gameDate:job.gameDate,draft:job.draft});
        const {record}=engine.review(db,job);
        if(body.format==='md')return res.end(markdown(record));
        const doc=await diary(record,engine.config.campaigns.find(c=>c.id===db.id).name);
        res.setHeader('Content-Type','application/pdf');return res.end(doc);
      }
      if(path!=='/api')fail('Percorso sconosciuto.');
      const key=body.campaignId+'/'+body.id;
      const lock=body.id&&!['detail','cancel','context'].includes(body.action);
      if(lock&&busy.has(key))fail('Salvataggio in corso.');
      if(lock)busy.add(key);
      try{return json(await api(engine,body,uploads))}finally{if(lock)busy.delete(key)}
    }catch(e){if(!res.headersSent){res.statusCode=400;json({error:String(e.message||'Operazione non riuscita').slice(0,900)})}else res.end()}
  });
  server.requestTimeout=0;
  await new Promise((ok,no)=>{server.once('error',no);server.listen(port,'127.0.0.1',ok)});
  origin='http://127.0.0.1:'+server.address().port;
  const close=async()=>{
    server.close();
    if(engine.recorder.status().id)await engine.recorder.stop().catch(()=>{});
    await engine.recorder.disconnect().catch(()=>{});
    for(const c of engine.pending.values())c.abort();
    await engine.queue;
    server.closeAllConnections();
    for(const {path} of uploads.values())if(existsSync(path))unlinkSync(path);
    engine.close();
  };
  return {url:origin+'/#'+secret,close,engine};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const app=await serve();
  console.log(app.url);
  app.engine.startup().catch(()=>{});
  let closing=false;
  async function stop(){if(!closing){closing=true;await app.close();process.exit(0)}}
  process.once('SIGINT',stop);process.once('SIGTERM',stop);
  if(process.argv.includes('--desktop')){
    process.stdin.once('data',stop);process.stdin.once('end',stop);process.stdin.resume();
  }
}
