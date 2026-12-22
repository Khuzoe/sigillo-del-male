import {createHash} from 'node:crypto';
import {createReadStream,existsSync,mkdirSync,writeFileSync} from 'node:fs';
import {join,basename,extname} from 'node:path';
import {Memory,readJson} from './memory.mjs';
import {narrative,sourceText,linkRecord,fold,technical} from './narrative.mjs';
import {Vault,localConfig,localDate,profile,saveJson,validId} from './config.mjs';
import {playerOptions} from './player-links.mjs';
import {analyze} from './astra.mjs';
import {publish,sync,fetchProfiles} from './wiki.mjs';
import {diary,markdown} from './export.mjs';
import {transcribe} from '../media/index.mjs';
import {createRecorder} from '../discord/index.mjs';
import {fileURLToPath} from 'node:url';

const base=fileURLToPath(new URL('../..',import.meta.url));
const seed=fileURLToPath(new URL('../seed/',import.meta.url));
const repository=existsSync(join(base,'assets/data/campaigns.json'))?base:seed;
const active=new Set(['transcribing','analyzing','queued','publishing']);
async function fileId(tracks){
  const hashes=[];
  for(const t of tracks){
    const sha=createHash('sha256');
    for await(const buf of createReadStream(t.path))sha.update(buf);
    hashes.push(sha.digest('hex'));
  }
  return 'chronicle-'+createHash('sha256').update(hashes.sort().join(':')).digest('hex').slice(0,24);
}
const isDay=day=>/^\d{4}-\d\d-\d\d$/.test(day)&&Number.isFinite(Date.parse(day))&&new Date(day).toISOString().slice(0,10)===day;
export class Engine{
  constructor(root,services={}){
    this.root=root;mkdirSync(root,{recursive:true});
    this.config=localConfig(root,readJson(join(repository,'assets/data/campaigns.json'),{campaigns:[]}).campaigns
      .filter(c=>c.enabled!==false).map(({id,name})=>({id,name})));
    this.vault=new Vault(root);
    this.memory=new Map();
    this.pending=new Map();
    this.queue=Promise.resolve();
    this.api={transcribe,analyze,sync,publish,fetchProfiles,...services};
    this.recorder=createRecorder({directory:join(root,'Registrazioni'),onFinish:async data=>{
      const db=this.db(data.campaignId);
      const gameDate=db.get('recordingDate','');
      await this.ingest({...data,gameDate,title:'Discord · '+data.playedOn,automatic:true});
      db.set('recordingDate','');
    }});
  }
  saveConfig(){saveJson(join(this.root,'config.json'),this.config)}
  db(id){
    if(!this.config.campaigns.some(c=>c.id===id)||!validId(id))throw Error('Campagna non riconosciuta.');
    if(!this.memory.has(id))this.memory.set(id,new Memory(join(this.root,'Campagne',id),id,join(repository,'campaigns',id,'data')));
    return this.memory.get(id);
  }
  info(id){
    const db=this.db(id);
    return {campaigns:this.config.campaigns,selected:id,profile:profile(this.config,id),media:this.config.media,backupDir:this.config.backupDir,root:this.root,
      wiki:this.vault.has('wiki-'+id),bot:this.vault.has('bot-'+id),paired:this.vault.has('pair-'+id),playerOptions:playerOptions(this.config),
      jobs:db.summaries(),aliases:db.aliases(),sync:db.get('sync'),clock:db.get('clock',''),recorder:this.recorder.status(),
      recoveries:this.recorder.recoveries().filter(x=>x.campaignId===id),players:db.catalog().filter(d=>d.type==='player').map(e=>e.name)};
  }
  async connect(id){
    const p=profile(this.config,id);
    return this.recorder.connect({...p,campaignId:id,token:this.vault.get('bot-'+id)});
  }
  async startup(){
    const id=this.config.selected;
    if(id&&profile(this.config,id).autoConnect&&this.vault.has('bot-'+id))await this.connect(id);
  }
  job(db,id){const job=db.job(id);if(!job)throw Error('Sessione non trovata.');return job}
  detail(db,id){
    const job=this.job(db,id);
    const review=job.draft?this.review(db,job):{};
    const head=db.get('heads',[]).find(h=>h.id===id);
    const remote=head&&head.revision>job.revision?{...head,record:db.get('published',[]).find(r=>r.id===id)}:null;
    return {...job,remote,tracks:job.tracks.map(t=>({name:t.name,character:t.character,file:basename(t.path)})),history:db.history(id),...review};
  }
  review(db,job){
    const result=linkRecord(job,db.catalog(),db.aliases());
    const date=job.playedOn.split('-').reverse().join('/');
    if(db.summaries().some(j=>j.id!==job.id&&j.playedOn===job.playedOn)||
      db.get('published',[]).some(j=>j.id!==job.id&&j.playedOn===job.playedOn)||
      [...db.static,...db.get('online',[])].some(e=>e.type==='session'&&[date,job.playedOn].includes(e.date)))
      result.issues.push('Esiste già una sessione in questa data. Verifica possibili doppioni.');
    if(job.warnings?.length)result.issues.push(...job.warnings);
    if(db.get('heads',[]).some(h=>h.id===job.id&&h.revision>job.revision))
      result.issues.push('Una revisione più recente è disponibile sulla wiki. Confronta le versioni prima di pubblicare.');
    return result;
  }
  async ingest({campaignId,tracks,playedOn=localDate(),gameDate='',notes=[],warnings=[],title,automatic=false}){
    if(!isDay(playedOn)||!tracks?.length)throw Error('Scegli una data e almeno un file.');
    const db=this.db(campaignId);
    const id=await fileId(tracks);
    if(db.job(id))return {id,duplicate:true};
    const job={id,campaignId,playedOn,gameDate:gameDate||'',tracks,notes,warnings,speakers:{},title:title||basename(tracks[0].path),state:'new',revision:0,automatic};
    if(tracks.length===1&&extname(tracks[0].path).toLowerCase()==='.json'){
      const input=readJson(tracks[0].path);
      if(input.campaignId&&input.campaignId!==campaignId)throw Error('Il diario appartiene a un’altra campagna.');
      job.draft=narrative(input.draft||input);
      if(isDay(input.playedOn))job.playedOn=input.playedOn;
      job.gameDate=input.gameDate||gameDate||'';
      job.state='review';job.message='Importazione completata. Verifica la bozza.';
      db.save(job);
    }else{
      db.save(job);this.enqueue(db,id,'transcribe');
    }
    return {id,duplicate:false};
  }
  ensureIdle(job){
    if(active.has(job.state)||this.pending.has(job.campaignId+job.id))throw Error('Elaborazione in corso.');
  }
  enqueue(db,id,task){
    const job=this.job(db,id);this.ensureIdle(job);
    const control=new AbortController();
    const key=db.id+id;
    this.pending.set(key,control);
    job.state='queued';job.message='In coda';db.save(job);
    this.queue=this.queue.then(async()=>{
      try{
        control.signal.throwIfAborted();
        await this.process(db,job,task,control.signal);
      }catch(e){
        job.state=control.signal.aborted?'interrupted':'error';
        job.message=control.signal.aborted?'Operazione interrotta. I risultati precedenti sono disponibili.':String(e.message).slice(0,900);
        db.save(job);
      }finally{this.pending.delete(key)}
      if(job.automatic&&this.recorder.status().campaignId===db.id)await this.recorder.notify('Chronicle · '+(job.draft?.title||job.playedOn)+' · '+(job.state==='error'?'Controlla il programma sul PC.':job.message)).catch(()=>{});
    }).catch(()=>{this.pending.delete(key)});
  }
  async context(db,job,signal){
    const text=sourceText(job);
    const context=db.context(text,job.id);
    const semantic=await import('../semantic/index.mjs').catch(()=>null);
    try{if(await semantic?.available()){
      const hits=await semantic.semanticSearch({directory:db.path,docs:db.catalog().filter(e=>e.sessionId!==job.id),query:text,limit:8,signal});
      for(const h of hits)if(!context.riferimenti.some(c=>c.nome===h.name))context.riferimenti.push({tipo:h.type,nome:h.name,testo:h.text.slice(0,1700)});
    }}catch{signal.throwIfAborted();context.avviso='Ricerca per parole e piste. Modello semantico non disponibile.'}
    return context;
  }
  async process(db,job,task,signal){
    const progress=(state,message)=>{job.state=state;job.message=message;db.save(job)};
    const prefs=profile(this.config,db.id);
    const dir=join(db.path,'Sessioni',job.id);
    mkdirSync(dir,{recursive:true});
    if(task==='transcribe'){
      progress('transcribing','Lettura della registrazione');
      const glossary=[...new Set([...Object.values(db.aliases()),...db.catalog().filter(d=>['player','npc','location','item'].includes(d.type)).map(d=>d.name)])];
      const result=await this.api.transcribe({tracks:job.tracks,directory:dir,settings:this.config.media,glossary,signal,onProgress:message=>progress('transcribing',String(message))});
      job.segments=result.segments;job.warnings=[...new Set([...(job.warnings||[]),...result.warnings||[]])];
      if(!job.segments.length)throw Error('Nessun dialogo rilevato.');
      const unmapped=job.segments.some(s=>/^SPEAKER_|^Voce non identificata/i.test(s.speaker));
      if(!prefs.autoAnalyze||unmapped||job.warnings.length||job.draft||job.revision){
        progress('transcript',unmapped?'Associa le voci o mantieni le attribuzioni incerte.':'Trascrizione pronta per la revisione.');
        return;
      }
    }
    if(!job.segments?.length)throw Error('Manca una trascrizione.');
    signal.throwIfAborted();
    progress('analyzing','Ricerca nella memoria della campagna');
    const token=this.vault.get('wiki-'+db.id);
    let wikiReady=false;
    if(token){
      try{
        const result=await this.api.sync(db,token);
        await this.api.fetchProfiles(db,token,fold(sourceText(job)));
        wikiReady=!result.warnings.length&&db.get('canEdit');
        if(!wikiReady)job.warnings.push('Contesto online incompleto. Verifica la sincronizzazione.');
      }catch{job.warnings.push('Wiki non raggiungibile. Contesto locale utilizzato.')}
    }
    const context=await this.context(db,job,signal);
    signal.throwIfAborted();
    progress('analyzing','Astra sta preparando la cronaca');
    const draft=narrative(await this.api.analyze(job,context,signal));
    signal.throwIfAborted();
    job.draft=draft;
    progress('review','Cronaca pronta. Verifica le proposte.');
    const review=this.review(db,job);
    if(task==='transcribe'&&job.automatic&&prefs.autoPublish&&profile(this.config,db.id).autoPublish&&wikiReady&&!review.issues.length&&!job.revision&&!db.history(job.id).length){
      await this.approve(db,job);
      signal.throwIfAborted();
      await this.publish(db,job,true);
    }
  }
  async approve(db,job){
    const {record}=this.review(db,job);
    if([record.title,record.teaser,record.resume.situation,record.resume.where,...record.scenes.flatMap(x=>[x.title,x.text]),...record.threads.flatMap(x=>[x.topic,x.text]),...record.deadlines.flatMap(d=>[d.title,d.text,d.when])].some(t=>technical.test(t)))throw Error('Rimuovi i dati di combattimento prima di confermare la cronaca.');
    const dir=join(db.path,'Sessioni',job.id,'Diari');
    mkdirSync(dir,{recursive:true});
    const pdf=await diary(record,this.config.campaigns.find(c=>c.id===db.id).name);
    db.backup(this.config.backupDir||undefined);
    const file=join(dir,job.playedOn+' - '+new Date().toISOString().replace(/[:.]/g,'-'));
    writeFileSync(file+'.pdf',pdf);
    writeFileSync(file+'.md',markdown(record));
    db.approve(job,record);
    job.state='approved';job.message='Salvata nella memoria locale.';
  }
  async publish(db,job,forward){
    const token=this.vault.get('wiki-'+db.id);
    if(!token)throw Error('Accedi alla wiki nelle impostazioni.');
    const record=forward?db.records().find(r=>r.id===job.id):null;
    if(forward&&(!record||JSON.stringify(record)!==JSON.stringify(this.review(db,job).record)))throw Error('Approva prima questa versione nella memoria locale.');
    const old=job.state;
    job.state='publishing';db.save(job);
    try{
      job.revision=await this.api.publish(db,token,job,record);
      job.state=forward?'published':'approved';
      job.message=forward?'Cronaca pubblicata sulla wiki.':'Ultima pubblicazione annullata. Copia locale invariata.';
      db.atomic(()=>{
        const records=db.get('published',[]).filter(r=>r.id!==job.id);
        if(record)records.push({...record,revision:job.revision});
        db.set('published',records);
        db.set('heads',[...db.get('heads',[]).filter(h=>h.id!==job.id),{id:job.id,revision:job.revision,active:job.wikiActive??forward}]);
        db.save(job);
      });
    }catch(e){job.state=old;job.message=e.message;db.save(job);throw e}
  }
  close(){for(const db of this.memory.values())db.close()}
}
