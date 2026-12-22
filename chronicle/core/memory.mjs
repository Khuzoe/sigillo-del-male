import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,existsSync,readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {clean,fold,hash,technical} from './narrative.mjs';

export const readJson=(path,fallback)=>existsSync(path)?JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,'')):fallback;
const words=text=>new Set(fold(text).split(' ').filter(w=>w.length>=4&&!stop.has(w)));
const stop=new Set('alle alla dalle dalla nelle nella allo dagli dello della delle degli come loro sono ancora prima dopo questa questo stato quando hanno cosa anche ogni solo tutti tutta senza aveva viene gruppo sempre degli volta quindi tutti sotto quel dalle alla dagli mentre stato stesso sulle dagli agli altro trova'.split(' '));
const sections={player:'players',npc:'characters',item:'items',location:'locations',mission:'quests',session:'sessions'};
const plain=v=>typeof v==='string'?clean(v).split(/(?<=[.!?])\s+/).filter(s=>!technical.test(s)).join(' '):'';
const restricted=v=>['dm','hidden','private','draft','archived'].includes(v?.state||v);
// The relevant clue may be at the end of a much longer session or dossier.
function excerpt(text,query){
  if(text.length<=1700)return text;
  let at=0,best=0;
  for(let i=0;i<text.length;i+=1250){
    let score=0;
    for(const word of words(text.slice(i,i+1698)))if(query.has(word))score+=Math.min(word.length,12);
    if(score>best){at=i;best=score}
  }
  return (at?'…':'')+text.slice(at,at+1698)+(text.length>at+1698?'…':'');
}
export function rows(payload){
  if(Array.isArray(payload))return payload;
  return ['data','players','characters','items','missions','locations','sessions','actors','quests'].map(k=>payload?.[k]).find(Array.isArray)||[];
}
export function catalogEntries(type,source,dir=''){
  return rows(source).flatMap(e=>{
    const title=clean(e.name||e.title||e.profile?.name||(type==='session'?'Sessione '+(e.number||e.id):''));
    if(!title||e.hidden||e.permissions?.canReadProfile===false||restricted(e.profile?.visibility??e.visibility)||restricted(e.status)||e.profile?.lifecycle?.state==='archived')return [];
    const blocks=e.blocks||e.content_blocks||e.profile?.blocks||e.events||e.objectives||e.quests||[];
    const texts=[e.role,e.summary,e.description,e.teaser,e.desc,e.contentMarkdown,...(Array.isArray(blocks)?blocks:[]).filter(b=>!b.hidden&&!restricted(b.visibility)&&!restricted(b.status)&&b.type!=='secret_dossier').map(b=>{
      let value=b.text||b.content;
      if(dir&&typeof b.markdown==='string'&&/^[\w./-]+\.md$/.test(b.markdown)&&!b.markdown.includes('..')){
        const filename=resolve(dir,'content',b.markdown.replace(/^.*?content\//,''));
        if(existsSync(filename))value=readFileSync(filename,'utf8');
      }
      return [b.title,value,b.description].map(plain).filter(Boolean).join(' ');
    })].map(plain).filter(Boolean);
    const owner=e.relationshipType==='companion'?'':e.ownerCharacterId;
    return [{type:owner?'player':type,id:String(owner||e.id||e.actorId||hash(title)),name:title,date:String(e.dateIso||e.date||'').slice(0,10),actorId:e.actorId||'',worldId:e.worldId||'',text:[...new Set(texts)].join(' ').slice(0,12000)}];
  });
}
export function localCatalog(dir){
  return Object.entries(sections).flatMap(([type,file])=>catalogEntries(type,readJson(join(dir,file+'.json'),[]),dir));
}
function entries(rec){
  return [
    {type:'session',name:rec.title,text:[rec.teaser,...rec.scenes.map(s=>s.title+' '+s.text),rec.resume.situation].join(' ')},
    ...rec.threads.map(t=>({type:t.kind,name:t.topic||t.about.join(' · ')||rec.title,text:t.text,topic:t.topic,status:t.status,by:t.by,ref:t.ref,about:t.about})),
    ...rec.deadlines.map(d=>({type:'deadline',name:d.title,text:d.when+' · '+d.text})),
    ...rec.scenes.map(s=>({type:'scene',name:s.title,text:s.text,about:[...s.present,...s.mentioned],ref:s.id}))
  ].map((e,i)=>({...e,id:rec.id+'-'+i,sessionId:rec.id,date:rec.playedOn}));
}
export class Memory{
  constructor(path,campaignId,dir){
    this.id=campaignId; this.path=path;
    mkdirSync(path,{recursive:true});
    this.db=new DatabaseSync(join(path,'memoria.db'));
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,stamp TEXT, body TEXT); CREATE TABLE IF NOT EXISTS memory(id TEXT PRIMARY KEY, body TEXT); CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT); CREATE TABLE IF NOT EXISTS revisions(id INTEGER PRIMARY KEY, job TEXT, stamp TEXT, body TEXT)');
    this.static=localCatalog(dir);
    if(!this.static.length)this.static=this.get('seed',[]);
    for(const job of this.jobs())if(['transcribing','analyzing','publishing','queued'].includes(job.state))this.save({...job,state:'interrupted',message:'Operazione interrotta. Verifica lo stato prima di riprovare.'});
  }
  get(key,fallback){const row=this.db.prepare('select value from meta where key=?').get(key);return row?JSON.parse(row.value):fallback}
  set(key,value){this.db.prepare('insert or replace into meta values(?,?)').run(key,JSON.stringify(value))}
  atomic(fn){this.db.exec('BEGIN IMMEDIATE');try{const v=fn();this.db.exec('COMMIT');return v}catch(e){this.db.exec('ROLLBACK');throw e}}
  save(job){
    if(job.campaignId!==this.id)throw Error('Campagna non corrispondente.');
    job.updatedAt=new Date(Math.max(Date.now(),(Date.parse(job.updatedAt)||0)+1)).toISOString();
    this.db.prepare('insert or replace into jobs values(?,?,?)').run(job.id,job.updatedAt,JSON.stringify(job));
    return job;
  }
  job(id){const row=this.db.prepare('select body from jobs where id=?').get(id);return row?JSON.parse(row.body):null}
  jobs(){return this.db.prepare('select body from jobs order by stamp desc').all().map(row=>JSON.parse(row.body))}
  summaries(){return this.db.prepare("select id,stamp, json_extract(body,'$.playedOn') playedOn,json_extract(body,'$.title') title, json_extract(body,'$.draft.title') draftTitle, json_extract(body,'$.message') message, json_extract(body,'$.state') state from jobs order by stamp desc").all()}
  records(){return this.db.prepare('select body from memory').all().map(x=>JSON.parse(x.body)).sort((a,b)=>a.playedOn.localeCompare(b.playedOn))}
  put(rec){if(rec.campaignId!==this.id)throw Error('Campagna non corrispondente.');this.db.prepare('insert or replace into memory values(?,?)').run(rec.id,JSON.stringify(rec))}
  approve(job,rec){
    this.atomic(()=>{
      const previous=this.db.prepare('select body from memory where id=?').get(job.id);
      this.db.prepare('insert into revisions(job,stamp,body) values(?,?,?)').run(job.id,new Date().toISOString(),previous?.body||'null');
      this.put(rec);this.save({...job,state:'approved',message:'Salvata nella memoria locale.'});
    });
  }
  history(id){return this.db.prepare('select id,stamp from revisions where job=? order by id desc').all(id)}
  undo(job){
    this.atomic(()=>{
      const row=this.db.prepare('select id,body from revisions where job=? order by id desc limit 1').get(job.id);
      if(!row)throw Error('Nessuna versione precedente disponibile.');
      const rec=JSON.parse(row.body);
      if(rec)this.put(rec);else this.db.prepare('delete from memory where id=?').run(job.id);
      if(rec){
        const {id,campaignId,playedOn,gameDate,links,revision,...draft}=rec;
        job.draft={...draft,questions:[]};job.gameDate=gameDate;
      }
      this.db.prepare('delete from revisions where id=?').run(row.id);
      this.save({...job,state:rec?'approved':'review',message:'Ultimo aggiornamento locale annullato.'});
    });
  }
  backup(dest=join(this.path,'Backup')){
    mkdirSync(dest,{recursive:true});
    const file=join(dest,this.id+'-'+new Date().toISOString().replace(/[:.]/g,'-')+'.db');
    this.db.prepare('VACUUM INTO ?').run(file);return file;
  }
  catalog(){
    const remote=this.get('online',[]),remoteRecords=this.get('published',[]);
    const duplicateKeys=new Set(remote.flatMap(x=>[x.type+'/'+x.id,x.type+' '+fold(x.name)]));
    const retired=new Set(this.get('retired',[]));
    const local=this.static.filter(x=>!(x.type==='npc'&&retired.has(x.id))&&!duplicateKeys.has(x.type+'/'+x.id)&&!duplicateKeys.has(x.type+' '+fold(x.name)));
    const map=new Map(),actors=new Set();
    for(const e of [...local,...remote,...this.get('foundry',[])]){
      if(!e.text&&actors.has(e.type+'/'+e.id))continue;
      if(e.actorId)actors.add(e.type+'/'+e.actorId);
      const key=e.type+'/'+e.id;
      if(!map.has(key)||e.actorId||e.text&&!map.get(key).actorId)map.set(key,e);
    }
    const records=new Map([...remoteRecords,...this.records()].map(r=>[r.id,r]));
    return [...map.values(),...[...records.values()].sort((a,b)=>a.playedOn.localeCompare(b.playedOn)).flatMap(entries)];
  }
  aliases(){return this.get('aliases',{})}
  search(q='',limit=100,exclude=''){
    const query=fold(q);const tokens=words(query);
    for(const [alias,name] of Object.entries(this.aliases()))if(query.includes(alias))for(const word of words(name))tokens.add(word);
    const docs=this.catalog().filter(d=>!exclude||d.sessionId!==exclude);
    if(!query)return docs.reverse().slice(0,limit);
    const df=new Map();
    const ranked=docs.map(d=>{
      const label=fold(d.name+' '+(d.about||[]).join(' '));
      const body=fold(d.text);
      const hits=[...words(label+' '+body)].filter(w=>tokens.has(w));
      for(const w of hits)df.set(w,(df.get(w)||0)+1);
      const exact=label.includes(query)||query.includes(label)&&label.length>3;
      return {d,hits,label,boost:exact?36:body.includes(query)?8:0};
    });
    for(const item of ranked)item.score=item.boost+item.hits.reduce((v,w)=>v+(item.label.includes(w)?3:0.4)*Math.log(1+docs.length/df.get(w)),0);
    return ranked.filter(i=>i.score>0).sort((a,b)=>b.score-a.score).slice(0,limit).map(i=>i.d);
  }
  context(text,exclude){
    const all=this.catalog().filter(d=>d.sessionId!==exclude);
    const topics=new Map();
    for(const e of all)if(e.topic&&e.status)topics.set(fold(e.topic),e);
    const query=words(text);
    const summary=e=>({nome:e.name,tipo:e.type,testo:excerpt(e.text,query),data:e.date,stato:e.status,fonte:e.by,scena:e.ref});
    return {
      ultime:all.filter(d=>d.type==='session').slice(-3).map(summary),
      piste:[...topics.values()].filter(x=>x.status!=='resolved').slice(-80).map(x=>({nome:x.name,stato:x.status,ultimo:x.text.slice(0,240)})),
      missioni:all.filter(e=>e.type==='mission').slice(0,40).map(summary),
      glossario:this.aliases(),riferimenti:this.search(text,24,exclude).map(summary)
    };
  }
  close(){this.db.close()}
}
