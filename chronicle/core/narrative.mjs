import Ajv from 'ajv';
import {createHash} from 'node:crypto';

const str={type:'string'};
const arr=items=>({type:'array',items});
const obj=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const choice=(...values)=>({type:'string',enum:values});
const names=arr(str);
export const schema=obj({
  title:str,teaser:str,party:names,
  scenes:arr(obj({id:str,type:choice('event','decision','discovery','encounter','consequence'),title:str,text:str,present:names,mentioned:names})),
  threads:arr(obj({id:str,ref:str,kind:choice('fact','report','hypothesis','decision','promise','open','past','resolution'),
    by:str,about:names,text:str,topic:str,status:choice('open','partial','resolved','')})),
  deadlines:arr(obj({ref:str,when:str,dayOffset:{type:['integer','null']},time:str,title:str,text:str})),
  resume:obj({where:str,situation:str}),questions:names
});
const check=new Ajv({allowUnionTypes:true}).compile(schema);
export const hash=value=>createHash('sha256').update(value).digest('hex').slice(0,24);
export const fold=s=>String(s??'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
export const clean=s=>String(s??'').replace(/%%[\s\S]*?(?:%%|$)/g,' ').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();
export const technical=/(?:\b\d+\s*(?:danni|punti ferita|pf\b|hp\b|d\d+\b|cariche?\b|punti esperienza)|\b(?:danni|iniziativa|tiro per colpire|punti ferita|xp)\b.{0,17}\d|\b(?:ho tirato|tiro salvezza|tira un)\b.{0,8}\d)/i;

export function narrative(input){
  if (input?.format==='wiki-session/1'){
    // Import the original Astra diary exchange format. Whitelist narrative fields only.
    const {title,teaser,party,scenes,threads,deadlines,resume,uncertainNames}=input;
    input={title,teaser,party,scenes:scenes.map(({id,type,title,text,present,mentioned})=>({id,type,title,text,present,mentioned})),
      threads:threads.map(({id,ref,kind,by,about,text,topic,status})=>({id,ref,kind,by:by||'',about,text,topic:topic||(kind==='open'?text.slice(0,500):''),status:status||(kind==='open'?'open':'')})),
      deadlines:deadlines.map(({ref,when,dayOffset,time,title,text})=>({ref,when,dayOffset,time:time||'',title,text})),
      resume:{where:resume.where||'',situation:(resume.situation||'').replace(/^L[’']iniziativa è già stata tirata\.\s*/i,'')},questions:(uncertainNames||[]).map(n=>'Verifica la grafia di '+n.name)};
  }
  if(!check(input))throw Error('Struttura non valida. '+check.errors[0].instancePath+' '+check.errors[0].message);
  const {title,teaser,party,scenes,threads,deadlines,resume,questions}=input;
  if(!title.trim()||title.length>200||teaser.length>220||!scenes.length||scenes.length>60||threads.length>200||deadlines.length>50||party.length>50)
    throw Error('Verifica titolo, anteprima (220 caratteri), scene (1–60), piste (200) e scadenze (50). '+(questions[0]||''));
  const ids=new Set(['resume']);
  for(const item of [...scenes,...threads]){
    if(!/^[a-zA-Z0-9_-]{1,60}$/.test(item.id)||ids.has(item.id)||!item.text.trim())throw Error('ID duplicato o testo mancante. Controlla '+item.id);
    ids.add(item.id);
  }
  if(scenes.some(s=>!s.title.trim()||s.title.length>250||s.text.length>12000)||threads.some(t=>t.text.length>6000||t.topic.length>500||t.by.length>250)||resume.situation.length>6000||resume.where.length>500)
    throw Error('Verifica titoli e lunghezza dei testi delle scene, delle piste e del punto di ripresa.');
  for(const set of [party,...scenes.flatMap(s=>[s.present,s.mentioned]),...threads.map(t=>t.about)])
    if(set.length>128||set.some(n=>!n.trim()||n.length>200))throw Error('Controlla la lunghezza dei nomi e rimuovi i nomi vuoti.');
  for(const item of [...threads,...deadlines]){
    if(item.ref!=='resume'&&!scenes.some(s=>s.id===item.ref))throw Error('Scena mancante per '+item.ref);
  }
  for(const d of deadlines){
    if(!d.title.trim()||d.title.length>250||d.text.length>3000||d.when.length>500)throw Error('Controlla titolo e testo della scadenza.');
    if((d.time&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(d.time))||d.dayOffset!==null&&(d.dayOffset<0||d.dayOffset>10000))throw Error('Scadenza non valida per '+d.title);
  }
  if(threads.some(t=>t.status==='resolved'&&(!t.topic.trim()||t.kind!=='resolution')))throw Error('Una chiusura richiede la prova e il nome della pista risolta.');
  if(JSON.stringify(input).length>210000)throw Error('Cronaca troppo lunga. Dividi il materiale.');
  return structuredClone({title,teaser,party,scenes,threads,deadlines,resume,questions});
}

export function linkRecord(job,catalog,aliases={}){
  const {questions,...body}=narrative(job.draft);
  const names=new Set([...body.party,...body.scenes.flatMap(s=>[...s.present,...s.mentioned]),...body.threads.flatMap(t=>[t.by,...t.about])].filter(Boolean));
  const links=[], issues=[...questions];
  const known=catalog.filter(e=>['npc','player','mission','location','item'].includes(e.type));
  for (const name of names) {
    const target=fold(aliases[fold(name)]||name);
    const matches=known.filter(e=>fold(e.name)===target);
    if(matches.length>1)issues.push('Omonimia da verificare per '+name);
    if(matches.length===1){
      const {id,name,type,actorId,worldId}=matches[0];
      if(!links.some(l=>l.type===type&&l.id===id))links.push({id,name,type,actorId,worldId,aliases:[...names].filter(n=>fold(n)!==target&&fold(aliases[fold(n)])===target)});
    }
  }
  if(!job.gameDate&&body.deadlines.length)issues.push('Scadenze relative. Completa la data di gioco per collocarle sul calendario.');
  if(body.threads.some(t=>t.status==='resolved'))issues.push('Controlla la prova che chiude il mistero.');
  const fields=[body.title,body.teaser,...body.scenes.flatMap(x=>[x.title,x.text]),...body.threads.map(x=>x.text),...body.deadlines.map(d=>d.text),body.resume.situation];
  if(fields.some(t=>technical.test(t)))issues.push('Rilevati possibili dati di combattimento. Rivedi il testo narrativo.');
  return {record:{id:job.id,campaignId:job.campaignId,playedOn:job.playedOn,gameDate:job.gameDate||'',...body,links},issues:[...new Set(issues)]};
}

export function sourceText(job){
  const parts=(job.segments||[]).map((seg,i)=>({start:seg.start,index:i,voice:job.speakers?.[seg.speaker]||seg.speaker,text:seg.text}));
  for(const note of job.notes||[])parts.push({start:note.start,voice:'Annotazione',text:note.text});
  return parts.sort((a,b)=>(a.start??0)-(b.start??0)).map(s=>'['+(s.start==null?'testo':Math.floor(s.start)+'s')+' | '+(s.voice||'voce incerta')+'] '+s.text).join('\n');
}
