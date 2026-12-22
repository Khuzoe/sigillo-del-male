'use strict';
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const view=$('#view'), token=location.hash.slice(1)||sessionStorage.localKey;
if(token)sessionStorage.localKey=token;
history.replaceState(null,'','/');
const escapeMap={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
const e=s=>String(s??'').replace(/[&<>"']/g,c=>escapeMap[c]);
const icon=name=>`<i data-lucide="${name}"></i>`;
const btn=(a,t,i='',cls='',v='')=>`<button class="${cls}" data-a="${a}" data-v="${e(v)}">${i?icon(i):''}${e(t)}</button>`;
const field=(key,label,value='',attrs='')=>`<label>${e(label)}<input id="${key}" value="${e(value)}" ${attrs}></label>`;
const check=(key,label,value)=>`<label class="check"><input type="checkbox" id="${key}" ${value?'checked':''}>${e(label)}</label>`;
const opt=(k,t,selected)=>`<option value="${e(k)}" ${k===selected?'selected':''}>${e(t)}</option>`;
const badge=(label,cls='')=>`<span class="badge ${cls}">${e(label)}</span>`;
const notice=(s,ok=false)=>s?`<div class="notice ${ok?'ok':''}">${e(s)}</div>`:'';
const heading=(label,title,action='')=>`<header><div><span class="tag">${e(label)}</span><h1>${e(title)}</h1></div><div class="actions">${action}</div></header>`;
const empty=(title,text,ico='book-open')=>`<div class="empty">${icon(ico)}<h3>${e(title)}</h3><p>${e(text)}</p></div>`;
const formatDate=d=>d?.match(/^\d{4}-\d\d-\d\d$/)?new Date(d+'T12:00:00').toLocaleDateString('it-IT',{dateStyle:'long'}):d||'';
const today=()=>new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,10);
const timer=sec=>new Date(Math.floor(sec||0)*1000).toISOString().slice(11,19);
const split=s=>s.split(/[,\n;]/).map(v=>v.trim()).filter(Boolean);
const val=id=>$('#'+id)?.value.trim()||'';
const read=k=>$('#'+k)?.checked||false;
const icons=()=>window.lucide?.createIcons();
let data,campaign,job,tab,screen='home',dirty=false,files=[],toastId,busy=false,editPage=0,memoryPage=0,requestNo=0;
const nav={home:['Tavolo','audio-lines'],import:['Importa','file-up'],archive:['Sessioni','book-open'],memory:['Memoria','library-big'],names:['Glossario','book-a'],settings:['Impostazioni','settings-2']};
const stateLabels={approved:'In memoria',review:'Bozza',new:'Nuova',published:'Pubblicata',interrupted:'Interrotta',transcript:'Da analizzare',error:'Da controllare',queued:'In coda',transcribing:'Trascrizione',analyzing:'Analisi',publishing:'Pubblicazione'};
const busyStates=['queued','transcribing','analyzing','publishing'];
const kinds={fact:'Fatto',report:'Testimonianza',hypothesis:'Ipotesi',decision:'Decisione',promise:'Promessa',open:'Mistero',past:'Antefatto',resolution:'Soluzione'};
const types={npc:'PNG',player:'Personaggio',session:'Sessione',scene:'Scena',location:'Luogo',mission:'Missione',item:'Oggetto',deadline:'Scadenza',...kinds};
const state=x=>badge(stateLabels[x]||x,['error','interrupted'].includes(x)?'err':['published','approved'].includes(x)?'':'warn');
const name=()=>data.campaigns.find(c=>c.id===campaign)?.name||campaign;
async function request(path,body,headers={},binary=false){
  const res=await fetch(path,{method:'POST',headers:{Authorization:'Bearer '+token,...headers},body});
  if(!res.ok)throw Error((await res.json()).error||'Operazione non riuscita.');
  return binary?res.blob():res.json();
}
const post=(path,p,binary=false)=>request(path,JSON.stringify({campaignId:campaign,...p}),{'Content-Type':'application/json'},binary);
const api=(action,p={})=>post('/api',{action,...p});
function message(text,error=false){
  const node=$('#toast');
  node.textContent=text;node.className=error?'error':'';node.hidden=false;
  clearTimeout(toastId);toastId=setTimeout(()=>node.hidden=true,error?9500:5200);
}
function confirmLeave(){
  return !dirty||confirm('Ci sono modifiche non salvate. Uscire senza salvarle?');
}
function sidebar(){
  $('#campaign').innerHTML=data.campaigns.map(c=>opt(c.id,c.name,campaign)).join('')+opt('+','+ Nuova campagna');
  $('#players').innerHTML=data.players.map(n=>opt(n,n)).join('');
  $('#nav').innerHTML=Object.entries(nav).map(([id,[label,i]])=>btn('go',label,i,(screen==='job'?'archive':screen)===id?'active':'',id)).join('');
  $('#connection').textContent=data.recorder.connected?'Discord collegato':'Archivio locale';
}
function list(jobs){
  return `<div class="list">${jobs.map(j=>`<button class="entry" data-a="job" data-v="${e(j.id)}"><span class="glyph">${icon(j.draftTitle?'book-open':'audio-lines')}</span><div class="grow">${e(j.draftTitle||j.title)}<small>${e(formatDate(j.playedOn))}${busyStates.includes(j.state)?' · '+e(j.message):''}</small></div>${state(j.state)}${icon('chevron-right')}</button>`).join('')||empty('Nessuna sessione in archivio','Le registrazioni e i diari importati per questa campagna compariranno qui.')}</div>`;
}
function landscape(){
  const stars=Array.from({length:54},(_,i)=>`<circle cx="${(i*379)%660}" cy="${7+(i*137)%169}" r="${.5+i%3*.27}" fill="#f3deb7" opacity="${.28+i%5*.1}"/>`).join('');
  const pines=Array.from({length:36},(_,i)=>`<use href="#pine" transform="translate(${210+i*14} ${265-93*Math.pow((i-12)/23,2)+Math.sin(i)*10}) scale(${.16+((i*73)%50)/100})"/>`).join('');
  return `<svg class="art" viewBox="0 0 680 300" preserveAspectRatio="xMaxYMid slice" aria-hidden="true">
  <defs><radialGradient id="l"><stop stop-color="#dfbd77" stop-opacity=".42"/><stop offset="1" stop-color="#82af9b" stop-opacity="0"/></radialGradient>
  <g id="pine" fill="#0b2228"><path d="M0 -88 -12 -56 -6 -59 -18 -34 -9 -38 -24 -8 -2 -12 -2 0 2 0 2 -12 23 -8 10 -38 17 -34 5 -59 12 -56Z"/></g></defs>
  <circle cx="488" cy="122" r="220" fill="url(#l)"/>${stars}
  <g fill="none" stroke="#f6db9c" stroke-width=".8" opacity=".6"><circle cx="488" cy="122" r="82"/><circle cx="488" cy="122" r="91"/><path d="M488 8v213M382 122h216M410 44l156 156M410 200 566 44"/></g>
  <circle cx="488" cy="122" r="66" fill="#f5d399"/><path d="m0 237 180-84 47 20 128-72 36 42 21-9 37 26 76-53 34 31 98-57 50 54v190H0Z" fill="#48716b"/>
  <path d="m355 101-26 57 29-20 33 5-9-2ZM525 107l-45 63 48-36 29 5Z" fill="#83a393"/>
  <path d="m0 200 190-66 37 5 71-45 65 65 22-4 38 38 50-37 33 12 95-71 85 51v162H0Z" fill="#264e4e"/>
  <path d="m298 94 19 53 24 10-7-13 29 15ZM601 97l-54 74 42-29 13 10 12-10 48 32Z" fill="#376561"/>
  <path fill="#142f34" d="M0 177 160 148 280 201 345 194 455 225 593 166 680 92V310H0Z"/>
  <path fill="#0b2228" d="M0 202 Q320 250 400 251T680 143V310H0Z"/>${pines}<use href="#pine" transform="translate(642 237) scale(1.6)"/><use href="#pine" transform="translate(586 253)"/></svg>`;
}
function home(){
  const r=data.recorder,live=!!r.id,paused=r.state==='paused';
  if(r.campaignId&&r.campaignId!==campaign){
    const active=data.campaigns.find(c=>c.id===r.campaignId)?.name||r.campaignId;
    return heading(name(),'Tavolo')+`<section><h2>Discord · ${e(active)}</h2><p>Il bot è collegato a questa campagna. Apri il suo tavolo per controllare la registrazione.</p>${btn('activeTable','Apri '+active,'audio-lines','primary',r.campaignId)}</section>`;
  }
  const actions=live?btn('discord',paused?'Riprendi':'Pausa',paused?'play':'pause','primary',paused?'resume':'pause')+btn('discord','Termina','square','danger','stop'):
    (r.connected?btn('discord','Avvia registrazione','mic','primary','start'):data.bot?btn('discord','Collega Discord','plug','primary','connect'):btn('go','Configura Discord','audio-lines','primary','settings'))+btn('go','Importa file','file-up','','import');
  return heading('Tavolo di gioco',name(),badge(r.connected?'Discord collegato':'Discord scollegato',r.connected?'':'warn'))+
  `<section class="hero">${landscape()}<div class="tag">${icon('radio')}${live?(paused?'In pausa':'In registrazione'):'Registratore Discord'}</div>
  <h2>${live?timer(r.elapsed):'Nuova sessione'}</h2><p>${live?`${r.tracks.length} tracce · ${r.notes} note<br>${r.tracks.map(t=>e(t.character||t.name)).join(' · ')}`:r.connected?'Il bot è pronto. Verifica che il gruppo sia d’accordo prima di registrare.':'Registra una traccia per ogni voce o riparti da un audio, un video o un diario.'}</p>
  <div class="actions">${actions}</div></section>`+
  (live?`<div class="inline"><input id="note" placeholder="Indizio, nome o momento da ricordare">${btn('discord','Annota','bookmark','','note')}</div>`:'')+
  (r.connected&&!live?`<div class="actions">${btn('discord','Invia pannello a Discord','panels-top-left','','panel')}${btn('discord','Disconnetti','unplug','ghost','disconnect')}</div>`:'')+notice(r.error||r.warning)+
  data.recoveries.map(rec=>`<section class="spread">Registrazione interrotta · ${e(rec.id)}${btn('recover','Recupera','rotate-ccw','',rec.id)}</section>`).join('')+
  `<div class="spread gap"><h2>Sessioni recenti</h2>${btn('go','Tutte le sessioni','arrow-right','ghost','archive')}</div>`+list(data.jobs.slice(0,5));
}
function importPage(){
  return heading(name(),'Importa una sessione')+`<label class="drop" id="drop">${icon('upload-cloud')}<h3>Trascina i file o sceglili dal PC</h3>
  <p>Audio o video, tracce separate, PDF, TXT, MD, SRT, VTT o diario JSON</p><input type="file" id="files" multiple></label>
  <div id="tracks"></div><section><h2>Dettagli della partita</h2>
  <div class="grid">${field('title','Titolo facoltativo','','placeholder="Nome della registrazione"')}${field('played','Data reale',today(),'type="date"')}${gameDate('')}</div>
  <p>Per un file con più voci lascia vuoto il nome. Potrai assegnare i dialoghi dopo la trascrizione. Gli originali rimangono al loro posto.</p>
  ${data.profile.autoAnalyze?notice('Analisi automatica attiva. Le trascrizioni idonee e i riferimenti saranno inviati a Codex con il tuo account ChatGPT.'):''}
  ${btn('ingest','Avvia importazione','arrow-right','primary')} <span id="transfer" role="status"></span></section>`;
}
const gameDate=v=>field('gameDate','Data di gioco · anno-mese-giorno',v,`placeholder="${e(data.clock?'Ultima data nota '+data.clock:'Facoltativa')}"`);
function fileList(items){
  files=Array.from(items);
  $('#tracks').innerHTML=files.map((f,i)=>`<div class="inline"><div><b>${e(f.name)}</b><br><small>${(f.size/1048576).toFixed(1)} MB</small></div>${field('speaker'+i,'Voce o personaggio','','list="players"')}${field('offset'+i,'Ritardo in secondi',0,'type="number" min="0" step="0.1"')}</div>`).join('');
  if(files.length&&!val('title'))$('#title').value=files[0].name.replace(/\.\w+$/,'');
  dirty=true;
}
async function ingest(){
  if(!files.length)throw Error('Scegli un file prima di importare.');
  if(!val('played'))throw Error('Seleziona la data della sessione.');
  if(files.length>1&&files.some(f=>/\.json$/i.test(f.name)))throw Error('Importa un diario JSON per volta.');
  const sources=[];
  for(const [i,f] of files.entries()){
    $('#transfer').textContent=`Copia locale · ${i+1} di ${files.length}`;
    const out=await request('/upload',f,{'X-Ext':f.name.slice(f.name.lastIndexOf('.')),'X-Campaign':campaign});
    sources.push({key:out.key,name:val('speaker'+i),offset:Number(val('offset'+i))});
  }
  $('#transfer').textContent='Verifica dei file…';
  const out=await api('ingest',{files:sources,title:val('title')||files[0].name,playedOn:val('played'),gameDate:val('gameDate')});
  files=[];dirty=false;
  if(out.duplicate)message('File già presente. Ho aperto la sessione originale.');
  await openJob(out.id);
}
function aliasRow(a='',b=''){
  return `<div class="inline alias">${field('','Variante',a)}${field('','Nome nella wiki',b,'list="players"')}${btn('remove','Rimuovi','x','ghost')}</div>`.replaceAll(' id=""','');
}
function glossary(){
  return heading(name(),'Glossario')+`<section><h2>Nomi e soprannomi</h2><p>Unisci le varianti di uno stesso nome. Il glossario aiuta la trascrizione, la ricerca e i collegamenti ai dossier di questa campagna.</p><div id="aliases">${Object.entries(data.aliases).map(([k,v])=>aliasRow(k,v)).join('')||aliasRow()}</div><div class="actions">${btn('addAlias','Nuovo nome','plus')}${btn('saveAliases','Salva glossario','check','primary')}</div></section>`;
}
function member({discordId='',name='',character=''}={}){
  return `<div class="inline member">${field('','ID Discord',discordId)}${field('','Giocatore',name)}${field('','PG o ruolo',character,'list="players"')}${btn('remove','Rimuovi','x','ghost')}</div>`.replaceAll(' id=""','');
}
const forget=(which,title)=>btn('forget',title,'unlink','ghost',which);
const mediaKeys={ffmpeg:'FFmpeg',whisper:'Whisper CLI',model:'Modello Whisper',python:'Python per pyannote',diarizationModel:'Modello locale pyannote'};
function playerPanel(){
  if(!Array.isArray(data.playerOptions)){
    return '<h2>Foundry · Giocatore</h2>'+notice('È ancora attiva la versione precedente. Quando il registratore è libero, fai clic destro sull’icona di Chronicle accanto all’orologio, scegli Arresta ed esci e riapri Khuzoe Chronicle.exe.');
  }
  const rows=data.playerOptions;
  const options=rows.filter(c=>!c.link).flatMap(c=>c.operators.map(op=>opt(c.id+'/'+op.id,c.name+' · '+op.name))).join('');
  const links=rows.filter(c=>c.link).map(c=>{
    const operator=c.operators.find(op=>op.id===c.link.operatorId)?.name||'Operatore rimosso';
    return `<div class="spread gap"><div><b>${e(c.name)} · ${e(operator)}</b><br><small>Mondo ${e(c.link.worldId)} · Utente ${e(c.link.userId)}</small></div>${btn('revokePlayer','Revoca','unlink','',c.id)}</div>`;
  }).join('');
  return `<div class="spread"><h2>Foundry · Giocatore</h2>${btn('refreshPlayers','Aggiorna','refresh-cw','ghost')}</div>
    <p>Scegli il tuo nome nella campagna del DM. Apri il microfono in Foundry e inserisci il codice solo nella finestra di <b>127.0.0.1:47842</b>. Il collegamento resta valido anche se cambia l’IP del DM.</p>
    ${options?`<div class="inline"><label>Campagna e operatore<select id="playerOperator">${opt('','Scegli il tuo profilo')}${options}</select></label>${btn('playerCode','Genera codice','key-round')}</div>`:
      '<small>Puoi abbinare una volta ciascuna campagna che ha un operatore tra i partecipanti autorizzati.</small>'}
    <div id="playerTicket" role="status"></div>${links}`;
}
async function updatePlayers(){
  data.playerOptions=(await api('info')).playerOptions;
  $('#playerPanel').innerHTML=playerPanel();icons();
}
function settings(){
  const p=data.profile,m=data.media;
  return heading(name(),'Impostazioni',btn('diagnose','Verifica installazione','stethoscope'))+`<div id="test"></div>
  <section><div class="spread"><h2>Bot Discord</h2>${badge(data.bot?'Token salvato':'Da configurare',data.bot?'':'warn')}</div>
  <p>Usa un bot dedicato, invitato nel server. Copia gli ID dalla modalità sviluppatore di Discord. Per modificare i partecipanti, scollega prima il bot dal tavolo.</p>
  <div class="grid">${field('token','Token del bot','','type="password" autocomplete="new-password" placeholder="'+(data.bot?'Lascia vuoto per mantenere il token':'Incolla qui il token')+'"')}${field('guildId','ID server',p.guildId)}${field('voiceId','ID canale vocale',p.voiceId)}${field('textId','ID canale di testo',p.textId)}${field('operators','ID degli operatori, separati da virgola',p.operators.join(', '))}</div>
  <h3>Partecipanti che hanno dato il consenso</h3>
  <p>Il bot registra solo le persone elencate qui. Informa il gruppo anche dell’eventuale invio dei testi a ChatGPT.</p><div id="members">${p.members.map(member).join('')||member()}</div>
  <div class="actions">${btn('addMember','Aggiungi partecipante','user-plus')}${data.bot?forget('bot','Rimuovi il token'):''}</div>
  <div class="gap">${check('autoConnect','Collega il bot all’apertura di Chronicle',p.autoConnect)}${check('notify','Annuncia l’esito dell’elaborazione nel canale di testo',p.notify)}</div></section>
  <section><div class="spread"><h2>Wiki</h2>${badge(data.wiki?'Accesso salvato':'Solo dati locali',data.wiki?'':'warn')}</div>
  <p>Usa il codice dispositivo della wiki. La sincronizzazione legge il catalogo, il diario e il calendario della campagna.</p>
  <div class="inline">${data.wiki?btn('sync','Sincronizza','refresh-cw')+forget('wiki','Disconnetti la wiki'):field('code','Codice dispositivo','','type="password" autocomplete="off"')+btn('login','Accedi','log-in')}</div>
  <div class="gap" id="sync">${syncStatus()}</div></section>
  <section><h2>Automazione</h2>
  <p>La trascrizione si svolge sul PC. Astra riceve la trascrizione, le note e i riferimenti selezionati tramite Codex CLI con il tuo account ChatGPT. Consuma quota dell’abbonamento. Puoi anche scrivere la bozza a mano.</p>
  ${check('autoAnalyze','Analizza automaticamente le trascrizioni senza avvisi',p.autoAnalyze)}
  ${check('autoPublish','Approva e pubblica solo le nuove registrazioni Discord senza dubbi',p.autoPublish)}
  <small>La pubblicazione automatica richiede accesso editoriale, sincronizzazione riuscita e analisi automatica. Per una risoluzione di mistero viene sempre richiesta la revisione.</small></section>
  <section id="playerPanel">${playerPanel()}</section>
  <section><div class="spread"><h2>Foundry · DM</h2>${badge(data.paired?'Chiave creata':'Facoltativo')}</div>
  <p>Per il tuo mondo da DM, salva l’origine, genera una chiave e inseriscila nel modulo con l’ID campagna <b>${e(campaign)}</b>.</p>
  ${field('origin','Origine della pagina di Foundry',p.origin,'placeholder="http://localhost:30000"')}
  <div class="actions">${btn('pair',data.paired?'Rigenera chiave':'Genera chiave','key-round')}${data.paired?forget('pair','Revoca chiave'):''}</div><div id="pairing"></div></section>
  <section><h2>Archivio e copie di sicurezza</h2><p><code>${e(data.root)}</code></p>
  ${field('backupDir','Cartella facoltativa per i backup della memoria',data.backupDir)}
  <p>I backup SQLite includono trascrizioni, bozze e memoria. Conserva separatamente registrazioni e allegati.</p>
  ${btn('backup','Crea backup','database-backup')}</section>
  <details class="card"><summary>Trascrizione e percorsi avanzati</summary>
  <p>Lascia vuoti i percorsi per usare i componenti installati. La separazione delle voci in un file misto richiede l’installazione locale di pyannote.</p>
  ${check('diarization','Prova a distinguere le voci nei file misti',m.diarization)}
  <div class="grid">${Object.entries(mediaKeys).map(([k,v])=>field(k,v,m[k])).join('')}</div></details>
  <div class="actions sticky">${btn('saveSettings','Salva impostazioni','save','primary')}${btn('go','Torna al tavolo','arrow-left','ghost','home')}</div>`;
}
function syncStatus(){
  return data.sync?`<small>Ultima sincronizzazione · ${new Date(data.sync.stamp).toLocaleString('it-IT')}</small>${notice(data.sync.warnings.join(' · '))}`:'';
}
async function saveSettings(){
  const members=$$('.member').map(row=>{
    const [discordId,name,character]=[...row.querySelectorAll('input')].map(x=>x.value.trim());
    return {discordId,name,character};
  }).filter(m=>m.discordId||m.name||m.character);
  if(members.some(m=>!m.discordId||!m.name))throw Error('Indica ID e nome di ciascun partecipante.');
  const settings={guildId:val('guildId'),voiceId:val('voiceId'),textId:val('textId'),operators:split(val('operators')),members,origin:val('origin')};
  for(const k of ['autoConnect','autoPublish','autoAnalyze','notify'])settings[k]=read(k);
  if(settings.autoAnalyze&&!data.profile.autoAnalyze&&!confirm('Autorizzi l’invio automatico a Codex delle trascrizioni e dei riferimenti di questa campagna?'))return;
  if(settings.autoPublish&&!data.profile.autoPublish&&!confirm('Pubblicare le cronache idonee del bot sulla wiki senza un ulteriore clic?'))return;
  const media=Object.fromEntries(Object.keys(mediaKeys).map(k=>[k,val(k)]));
  media.diarization=read('diarization');
  data=await api('settings',{settings,media,backupDir:val('backupDir'),token:val('token')});
  dirty=false;message('Impostazioni salvate.');render();
}
function memory(){
  return heading('Archivio narrativo','Memoria',data.wiki?btn('sync','Sincronizza','refresh-cw'):'')+`<p>${e(name())} · Cerca nomi, luoghi e indizi. Il collegamento alla scena ti riporta al diario approvato.</p>
  <form class="inline" id="search"><input id="query" placeholder="Cerca nella campagna" aria-label="Cerca nella campagna"><select aria-label="Tipo di voce" id="type">${opt('','Tutte le voci')+Object.entries(types).map(([k,v])=>opt(k,v)).join('')}</select><button>${icon('search')}Cerca</button></form>
  ${syncStatus()}<div id="hits" class="gap"></div>`;
}
function pager(page,count,limit,a){
  return `<div class="spread gap"><span class="muted">${count?`${page*limit+1}–${Math.min(count,(page+1)*limit)} di ${count}`:'Nessun risultato'}</span><div class="actions">${page?btn(a,'Precedenti','chevron-left','',page-1):''}${(page+1)*limit<count?btn(a,'Successivi','chevron-right','',page+1):''}</div></div>`;
}
async function search(page=0){
  memoryPage=page;
  const {hits,total}=await api('memory',{query:val('query'),type:val('type'),offset:page*50});
  if(!$('#hits'))return;
  $('#hits').innerHTML=pager(page,total,50,'page')+hits.map(x=>`<details class="card"><summary>${e(x.name)} · <span class="muted">${e(types[x.type]||x.type)} ${e(formatDate(x.date))}</span></summary>${x.status?badge(({resolved:'Risolto',partial:'Parziale',open:'Aperto'})[x.status]):''}<p>${e(x.text||'Nessuna descrizione disponibile.')}</p>
  ${x.by?`<p>Fonte · ${e(x.by)}</p>`:''}<div class="actions">${(x.about||[]).map(n=>btn('query',n,'link','',''+n)).join('')}${data.jobs.some(j=>j.id===x.sessionId)?btn('job','Apri sessione','book-open','',x.sessionId):''}</div></details>`).join('');
  icons();
}
const previewLinks=()=>job.record.links.map(l=>badge((types[l.type]||l.type)+' · '+l.name)).join(' ');
const issues=()=>job.issues?.length?`<div class="notice"><b>Da verificare</b><ul>${job.issues.map(x=>`<li>${e(x)}</li>`).join('')}</ul></div>`:'';
function session(){
  const running=busyStates.includes(job.state);
  const title=job.draft?.title||job.title;
  let html=heading(name()+'   /   '+formatDate(job.playedOn),title,btn('go','Sessioni','arrow-left','ghost','archive'))+
  `<div class="row">${state(job.state)}<span class="grow">${e(job.message)}</span>${running&&job.state!=='publishing'?btn('cancel','Interrompi','square'):''}</div>`;
  if(running)return html+`<section>${empty('Elaborazione in corso','Puoi tornare al tavolo. Lascia Chronicle in esecuzione sul PC.','loader-circle')}</section>`;
  const tabs={};
  if(job.segments?.length)tabs.transcript='Trascrizione';
  if(job.draft)Object.assign(tabs,{draft:'Diario',threads:'Piste e scadenze',review:'Conferma e wiki'});
  if(!Object.keys(tabs).length)return html+`<section>${btn('transcribe','Riprova la trascrizione','refresh-cw')}</section>`;
  if(!tabs[tab])tab=job.draft?'review':'transcript';
  html+=`<div class="tabs">${Object.entries(tabs).map(([v,t])=>btn('tab',t,'',tab===v?'active':'',v)).join('')}</div>`;
  return html+({transcript,draft:editDiary,threads:editThreads,review})[tab]();
}
function transcript(){
  const items=job.segments;
  const voices=[...new Set(items.map(x=>x.speaker))].filter(s=>!/^Pagina \d+$/.test(s));
  const map=voices.map((s,i)=>field('who'+i,s,job.speakers[s],`data-speaker="${e(s)}" list="players" placeholder="PG, narratore o voce incerta"`)).join('');
  return (job.warnings||[]).map(x=>notice(x)).join('')+
  `<section><div class="spread"><h2>Voci e contesto</h2>${btn('context','Mostra ricordi','network')}</div><div class="grid">${gameDate(job.gameDate)}${map}</div>
  ${job.notes?.length?`<details><summary>Note della registrazione</summary>${job.notes.map(n=>`<p>${timer(n.start)} · ${e(n.text)}</p>`).join('')}</details>`:''}
  <p>Correggi una singola battuta o assegna un nome a tutte le battute di una voce. Una voce del narratore può rappresentare più PNG.</p>
  <div class="actions">${btn('export','Testo','download','','txt')}${btn('manual','Scrivi a mano','pen-line')}${btn('transcribe','Trascrivi di nuovo','refresh-cw','ghost')}</div><details class="gap"><summary>Usa Astra manualmente</summary>
  <p>Scarica il pacchetto con testo, ricordi e istruzioni. Puoi allegarlo alla tua chat e poi importare qui il JSON restituito. Il pacchetto contiene dialoghi privati.</p>
  ${btn('export','Prepara pacchetto Astra','file-down','','astra')}
  <label class="gap">Associa una bozza a questa sessione<input id="attach" type="file" accept=".json"></label>
  </details><div id="context"></div></section>
  ${pager(editPage,items.length,25,'segments')}
  <section>${items.slice(editPage*25,(editPage+1)*25).map((s,i)=>`<div class="inline" data-index="${i+editPage*25}">
    ${s.end>s.start?btn('listen',timer(s.start),'play','ghost',i+editPage*25):`<small class="time">${i+editPage*25+1}</small>`}
    <input class="name" list="players" aria-label="Voce" value="${e(s.speaker)}"><textarea rows="${Math.min(14,Math.max(2,Math.ceil(s.text.length/80)))}" aria-label="Testo">${e(s.text)}</textarea></div>`).join('')}</section>
  <div class="actions sticky">${btn('saveTranscript','Salva correzioni','save')}${btn('analyze','Analizza con Astra','sparkles','primary')}${editPage+1<items.length/25?btn('segments','Avanti','arrow-right','ghost',editPage+1):''}</div>`;
}
function draftField(path,label,value,mode='input',choices){
  const v=e(Array.isArray(value)?value.join(', '):value);
  const key=`data-path="${e(path)}" data-kind="${mode}"`;
  const field=mode==='area'?`<textarea ${key} rows="4">${v}</textarea>`:mode==='select'?`<select ${key}>${Object.entries(choices).map(([k,t])=>opt(k,t,value)).join('')}</select>`:`<input ${key} value="${v}" ${mode==='number'?'type="number" min="0" max="10000"':mode==='list'?'placeholder="Separa i nomi con una virgola"':''}>`;
  return `<label class="${mode==='area'?'wide':''}">${e(label)}${field}</label>`;
}
const saveBar=()=>`<div class="actions sticky">${btn('saveDraft','Salva bozza','save','primary')}${btn('tab','Vai alla conferma','arrow-right','','review')}</div>`;
const rowHeader=(label,path)=>`<div class="spread"><h3>${e(label)}</h3>${btn('delRow','Rimuovi','x','ghost',path)}</div>`;
function editDiary(){
  const d=job.draft,f=draftField;
  return `<section><div class="grid">${f('title','Titolo',d.title)}${gameDate(job.gameDate)}${f('party','Personaggi presenti',d.party,'list')}${f('teaser','Anteprima · massimo 220 caratteri',d.teaser,'area')}</div></section>
  <section><h2>Racconto</h2>${d.scenes.map((s,i)=>{
    const p='scenes.'+i;
    return `<div class="editor">${rowHeader(s.id,p)}<div class="grid">${f(p+'.title','Scena',s.title)}${f(p+'.type','Tipo',s.type,'select',{event:'Evento',decision:'Decisione',discovery:'Scoperta',encounter:'Incontro',consequence:'Conseguenza'})}${f(p+'.text','Racconto',s.text,'area')}${f(p+'.present','PNG presenti',s.present,'list')}${f(p+'.mentioned','PNG citati',s.mentioned,'list')}</div></div>`;
  }).join('')}${btn('addRow','Aggiungi scena','plus','','scenes')}</section>
  <section><h2>Da dove ripartiamo</h2><div class="grid">${f('resume.where','Luogo',d.resume.where)}${f('resume.situation','Situazione',d.resume.situation,'area')}</div></section>
  <section><h2>Dubbi di revisione</h2><p>Restano nella bozza locale. Elimina una riga quando hai risolto il dubbio.</p><textarea data-path="questions" data-kind="lines">${e(d.questions.join('\n'))}</textarea></section>${saveBar()}`;
}
function editThreads(){
  const d=job.draft,f=draftField;
  const refs={resume:'Ripresa',...Object.fromEntries(d.scenes.map(s=>[s.id,s.id+' · '+s.title]))};
  return `<section><h2>Piste e conseguenze</h2><p>Riprendi lo stesso titolo del mistero per collegare sessioni lontane. Per chiuderlo, indica la soluzione e la prova nella scena.</p>
  ${d.threads.map((t,i)=>{
    const p='threads.'+i;
    return `<div class="editor">${rowHeader(t.id+' · '+(t.topic||kinds[t.kind]),p)}<div class="grid">${f(p+'.kind','Categoria',t.kind,'select',kinds)}${f(p+'.ref','Scena',t.ref,'select',refs)}${f(p+'.by','Fonte o soggetto',t.by)}${f(p+'.about','Persone, oggetti e luoghi',t.about,'list')}${f(p+'.topic','Titolo del mistero',t.topic)}${f(p+'.status','Evoluzione',t.status,'select',{'':'Nessuna',open:'Aperto',partial:'Parziale',resolved:'Risolto'})}${f(p+'.text','Cosa abbiamo scoperto',t.text,'area')}</div></div>`;
  }).join('')}${btn('addRow','Aggiungi pista','plus','','threads')}</section>
  <section><h2>Scadenze nel mondo di gioco</h2>${d.deadlines.map((t,i)=>{
    const p='deadlines.'+i;
    return `<div class="editor">${rowHeader('Appuntamento '+(i+1),p)}<div class="grid">${f(p+'.title','Titolo',t.title)}${f(p+'.ref','Scena',t.ref,'select',refs)}${f(p+'.when','Quando',t.when)}${f(p+'.dayOffset','Giorni dalla fine della sessione',t.dayOffset,'number')}${f(p+'.time','Ora · HH:MM',t.time)}${f(p+'.text','Dettagli',t.text,'area')}</div></div>`;
  }).join('')}${btn('addRow','Aggiungi scadenza','plus','','deadlines')}</section>${saveBar()}`;
}
function review(){
  const d=job.draft;
  return issues()+`<section><div class="spread"><h2>Anteprima del diario</h2><div class="actions">${['pdf','md','json'].map(k=>btn('export',k.toUpperCase(),'download','',k)).join('')}</div></div>
  <p>${e(d.teaser)}</p><div class="actions">${d.party.map(k=>badge(k)).join('')}</div>
  <div class="stack">${d.scenes.map(s=>`<details><summary>${e(s.title)}</summary><p>${e(s.text)}</p></details>`).join('')}</div>
  <h3>Da dove ripartiamo</h3><p>${e([d.resume.where,d.resume.situation].filter(Boolean).join(' · '))}</p>
  ${btn('tab','Modifica diario','pencil','','draft')}</section>
  <section><h2>Proposta per la wiki</h2>
  <p>${d.scenes.length} scene · ${d.threads.length} piste e fatti · ${d.deadlines.length} scadenze</p>
  <div class="actions">${previewLinks()||'<small>Nessuna corrispondenza certa con le schede disponibili.</small>'}</div>
  <p>Le nuove informazioni si collegano ai dossier secondo le regole dei capitoli. I testi manuali restano intatti.</p>
  ${d.threads.map(t=>`<details><summary>${e(t.topic||t.about.join(' · ')||t.by||t.id)} · ${e(kinds[t.kind])}</summary><p>${e(t.text)} · ${e(t.ref)}</p></details>`).join('')}
  ${d.deadlines.map(t=>`<p>${e(t.when)} · ${e(t.title)}</p>`).join('')}
  <div class="actions">${btn('tab','Controlla piste e date','calendar-days','','threads')}</div></section>
  ${job.remote?`<section><h2>Confronto con la wiki</h2>
  <p>Revisione ${job.remote.revision} · ${job.remote.active?'Visibile':'Ritirata'}. La tua copia usa la revisione ${job.revision}.</p>
  ${job.remote.record?`<details><summary>Testo online</summary><pre>${e(JSON.stringify(job.remote.record,null,2))}</pre></details>`:''}
  <div class="actions">${btn('baseRevision','Usa questa revisione come base','git-compare')}</div></section>`:''}
  <section><h2>Versioni</h2><p>${job.history.length} conferme locali · ${job.revision?'Revisione wiki '+job.revision:'Nessuna pubblicazione da questo PC'}</p>
  ${job.history.length?btn('undo','Annulla conferma locale','undo-2','ghost'):''}${job.revision&&job.wikiActive!==false?btn('undoWiki','Annulla pubblicazione','history','ghost'):''}
  ${!data.wiki?notice('Per pubblicare, collega la wiki nelle impostazioni.'):''}</section>
  <div class="actions sticky">${btn('approve','Conferma in memoria','book-check','primary')}${data.wiki?btn('publish','Pubblica sulla wiki','cloud-upload'):btn('go','Collega wiki','plug','','settings')}</div>`;
}
function capture(){
  for(const field of $$('[data-path]')){
    const parts=field.dataset.path.split('.'),key=parts.pop();
    const obj=parts.reduce((o,k)=>o[k],job.draft);
    const kind=field.dataset.kind,v=field.value.trim();
    obj[key]=kind==='list'?split(v):kind==='lines'?v.split('\n').map(s=>s.trim()).filter(Boolean):kind==='number'?(v===''?null:Number(v)):v;
  }
  if($('#gameDate'))job.gameDate=val('gameDate');
}
function changeRows(action,value){
  capture();
  const [key,index]=value.split('.'),arr=job.draft[key];
  if(action==='delRow'){
    if(key==='scenes'&&[...job.draft.threads,...job.draft.deadlines].some(t=>t.ref===arr[index].id))throw Error('Sposta prima le piste e le scadenze collegate alla scena.');
    if(!confirm('Rimuovere questo elemento dalla bozza?'))return;
    arr.splice(+index,1);
  }else{
    const id=key[0]+crypto.randomUUID().slice(0,8);
    arr.push(({scenes:{id,title:'',text:'',type:'event',present:[],mentioned:[]},threads:{id,ref:'resume',by:'',about:[],topic:'',text:'',kind:'fact',status:''},deadlines:{title:'',text:'',ref:'resume',when:'',time:'',dayOffset:null}})[key]);
  }
  dirty=true;render();
  if(action==='addRow')$(`[data-path^="${key}.${arr.length-1}."]`)?.focus();
}
const operate=(action,p={})=>api(action,{id:job.id,version:job.updatedAt,...p});
async function saveTranscript(){
  const speakers=Object.fromEntries($$('[data-speaker]').map(n=>[n.dataset.speaker,n.value]));
  const edits=$$('[data-index]').map(row=>({index:Number(row.dataset.index),speaker:row.querySelector('input').value,text:row.querySelector('textarea').value}));
  job=await operate('transcript',{speakers,edits,gameDate:val('gameDate')});dirty=false;
}
async function saveDraft(){
  capture();
  job=await operate('draft',{draft:job.draft,gameDate:job.gameDate});dirty=false;
}
async function openJob(id){
  job=await api('detail',{id});screen='job';tab='';dirty=false;editPage=0;render(true);
}
function render(top=false){
  sidebar();
  view.innerHTML=({home,settings,import:importPage,archive:()=>heading(name(),'Sessioni',btn('go','Importa','file-up','primary','import'))+list(data.jobs),names:glossary,memory,job:session})[screen]();
  icons();
  if(top)scrollTo(0,0);
}
async function go(where){
  if(!confirmLeave())return;
  data=await api('info');
  if(where==='home'&&data.recorder.campaignId&&data.recorder.campaignId!==campaign){
    data=await api('info',{campaignId:data.recorder.campaignId});campaign=data.selected;
  }
  screen=where;dirty=false;files=[];job=null;render(true);
  if(where==='memory')await search();
}
async function switchCampaign(id){
  if(!confirmLeave())return;
  if(id==='+'){
    const title=prompt('Nome della nuova campagna locale');
    if(!title)return;
    id=(await api('newCampaign',{name:title})).selected;
  }
  data=await api('select',{campaignId:id});campaign=id;dirty=false;screen='home';files=[];job=null;render(true);
}
const confirmations={
  approve:'Confermare la versione nella memoria della campagna e generare il diario? Verifica di aver controllato gli eventuali avvisi.',
  publish:'Pubblicare il diario confermato e i collegamenti sulla wiki condivisa? Le registrazioni e le trascrizioni resteranno sul PC.',
  undoWiki:'Annullare l’ultima pubblicazione online di questa sessione? La memoria locale rimarrà invariata.',
  undo:'Ripristinare la versione locale precedente? La wiki e i file già esportati restano invariati.',
  analyze:'Inviare il testo corretto e i riferimenti di campagna a Codex con il tuo account ChatGPT? La nuova analisi sostituirà la bozza. Consuma quota dell’abbonamento.',
  transcribe:'Ricreare la trascrizione dagli originali? Sostituirà le correzioni delle battute. Se abilitata, potrà partire anche l’analisi automatica.'
};
let clipUrl;
async function click(a,v){
  if(a==='go')return go(v);
  if(a==='activeTable')return switchCampaign(v);
  if(a==='job'&&confirmLeave())return openJob(v);
  if(a==='page')return search(+v);
  if(a==='query'){$('#query').value=v;$('#type').value='';return search()}
  if(a==='ingest')return ingest();
  if(a==='addMember'||a==='addAlias'){
    $(a==='addMember'?'#members':'#aliases').insertAdjacentHTML('beforeend',a==='addMember'?member():aliasRow());
    dirty=true;icons();return;
  }
  if(a==='saveAliases'){
    const pairs=$$('.alias').map(row=>[...row.querySelectorAll('input')].map(n=>n.value.trim())).filter(p=>p.some(Boolean));
    if(pairs.some(p=>!p.every(Boolean)))throw Error('Completa le due colonne di ciascuna variante.');
    data.aliases=await api('alias',{aliases:Object.fromEntries(pairs)});dirty=false;render();message('Glossario aggiornato.');return;
  }
  if(a==='saveSettings')return saveSettings();
  if(a==='refreshPlayers')return updatePlayers();
  if(a==='playerCode'){
    const [campaignId,operatorId]=val('playerOperator').split('/');
    if(!operatorId)throw Error('Scegli la campagna e il tuo nome.');
    const {code,expires}=await api('playerCode',{campaignId,operatorId});
    const label=$('#playerOperator').selectedOptions[0].textContent;
    $('#playerTicket').innerHTML=notice(label+' · Codice monouso valido fino alle '+new Date(expires).toLocaleTimeString('it-IT'),true)+
      `<div class="inline">${field('oneTime','Codice giocatore',code,'readonly autocomplete="off"')}${btn('copyPlayer','Copia','copy')}</div>`;
    icons();$('#oneTime').select();return;
  }
  if(a==='copyPlayer'){
    $('#oneTime').select();
    try{await navigator.clipboard.writeText(val('oneTime'));message('Codice copiato.')}catch{message('Premi Ctrl+C per copiare il codice selezionato.')}
    return;
  }
  if(a==='revokePlayer'){
    const c=data.playerOptions.find(c=>c.id===v);
    if(!c||!confirm('Scollegare il giocatore da '+c.name+'? Per ricollegarlo servirà un nuovo codice.'))return;
    await api('revokePlayer',{campaignId:v});await updatePlayers();message('Collegamento revocato.');return;
  }
  if(a==='diagnose'){
    $('#test').innerHTML=notice('Controllo dei componenti salvati in corso…');
    const d=await api('diagnose');
    const labels={ffmpeg:'FFmpeg',whisper:'Whisper',model:'Modello italiano',vad:'Filtro del silenzio',semantic:'Ricerca semantica',diarization:'Voci miste (opzionale)',codex:'Accesso ChatGPT'};
    $('#test').innerHTML='<div class="actions">'+Object.entries(labels).map(([k,t])=>badge(t+' · '+(d[k]?'OK':'assente'),d[k]?'':'warn')).join('')+'</div>';return;
  }
  if(a==='pair'){
    if(val('origin')!==data.profile.origin)throw Error('Salva prima l’origine del mondo.');
    if(data.paired&&!confirm('Sostituire la chiave attuale? Dovrai aggiornare il modulo.'))return;
    const {secret}=await api('pair');
    $('#pairing').innerHTML=notice('Copia la chiave nel modulo. Scompare quando lasci la pagina.',true)+field('secret','Chiave di abbinamento',secret,'readonly');
    $('#secret').select();return;
  }
  if(a==='backup'){const {file}=await api('backup');message('Backup creato in '+file);return}
  if(a==='login'||a==='forget'||a==='sync'){
    if(a==='forget'&&!confirm('Rimuovere questa credenziale dal PC?'))return;
    if(a==='login'){await api('wikiLogin',{code:val('code')});$('#code').value=''}
    if(a==='forget')await api('forget',{which:v});
    if(a==='sync'){const result=await api('sync');message(result.warnings.length?'Aggiornamento parziale. Controlla gli avvisi.':'Memoria allineata alla wiki.')}
    data=await api('info');
    if(dirty){$('#sync').innerHTML=syncStatus();message('Operazione completata. Salva le altre modifiche per aggiornare la schermata.');return}
    render();
    if(screen==='memory')await search();return;
  }
  if(a==='discord'||a==='recover'){
    if(v==='start'&&!confirm('Il gruppo ha dato il consenso? Il bot avviserà il canale e inizierà a registrare.'))return;
    if(v==='stop'&&!confirm('Terminare la registrazione e avviare la trascrizione locale?'))return;
    await api('discord',{command:a==='recover'?'recover':v,id:a==='recover'?v:undefined,text:val('note')});
    data=await api('info');render();return;
  }
  if(a==='segments'){if(dirty)await saveTranscript();editPage=+v;render(true);return}
  if(a==='tab'||a==='manual'){
    if(dirty){if(tab==='transcript')await saveTranscript();else await saveDraft()}
    if(a==='manual'&&!job.draft){
      job.draft={title:job.title,teaser:'',party:[],scenes:[{id:'s01',type:'event',title:'',text:'',present:[],mentioned:[]}],threads:[],deadlines:[],resume:{where:'',situation:''},questions:[]};dirty=true;
    }
    tab=a==='manual'?'draft':v;render(true);return;
  }
  if(a==='addRow'||a==='delRow')return changeRows(a,v);
  if(a==='saveTranscript'||a==='saveDraft'){
    if(a==='saveDraft')await saveDraft();else await saveTranscript();
    message('Modifiche salvate.');render();return;
  }
  if(a==='listen'||a==='export'){
    if(a==='export'&&dirty&&tab==='transcript')await saveTranscript();
    const blob=await post(a==='export'?'/export':'/voice',{id:job.id,format:v,index:+v},true);
    const url=URL.createObjectURL(blob);
    if(a==='listen'){
      if(clipUrl)URL.revokeObjectURL(clipUrl);
      $('#clip').src=clipUrl=url;await $('#clip').play();
    }else{
      const link=document.createElement('a');link.href=url;link.download=name()+' - '+job.playedOn+(v==='astra'?' - Astra.txt':'.'+v);link.click();setTimeout(()=>URL.revokeObjectURL(url),5000);
    }
    return;
  }
  if(a==='context'){
    if(dirty)await saveTranscript();
    $('#context').innerHTML=notice('Cerco nella memoria di questa campagna…');
    const c=await operate('context');
    $('#context').innerHTML='<details open class="gap"><summary>Contesto per Astra</summary><pre>'+e(JSON.stringify(c,null,2))+'</pre></details>';return;
  }
  if(a==='baseRevision'){
    if(confirm('Hai confrontato le versioni? Il prossimo aggiornamento partirà dalla revisione online attuale. Il tuo diario resta invariato.')){
      job=await operate('baseRevision',{revision:job.remote.revision});render();
    }
    return;
  }
  if(a==='cancel'){await operate('cancel');message('Interruzione richiesta.');return}
  if(Object.hasOwn(confirmations,a)&&confirm(confirmations[a])){
    if(a==='analyze'&&dirty)await saveTranscript();
    job=await operate(a);dirty=false;tab='';render(true);
  }
}
async function run(fn){
  if(busy)return;
  busy=true;requestNo++;view.classList.add('busy');$('#campaign').disabled=true;
  try{await fn()}catch(err){message(err.message,true)}
  finally{busy=false;view.classList.remove('busy');$('#campaign').disabled=false;if(campaign)$('#campaign').value=campaign}
}
document.addEventListener('click',ev=>{
  const b=ev.target.closest('button[data-a]');
  if(!b||busy)return;
  const {a,v}=b.dataset;
  if(a==='remove'){b.closest('.inline').remove();dirty=true;return}
  run(()=>click(a,v));
});
document.addEventListener('submit',ev=>{ev.preventDefault();if(ev.target.id==='search')run(()=>search())});
$('#campaign').addEventListener('change',ev=>run(()=>switchCampaign(ev.target.value)));
view.addEventListener('input',ev=>{
  if(ev.target.id==='playerOperator'){$('#playerTicket').replaceChildren();return}
  if(['settings','names','import','job'].includes(screen)&&!['code','attach'].includes(ev.target.id))dirty=true;
});
view.addEventListener('change',ev=>{
  if(ev.target.id==='files')fileList(ev.target.files);
  if(ev.target.id==='attach'&&ev.target.files.length)run(async()=>{
    const file=ev.target.files[0];ev.target.value='';
    if(file.size>2*1024*1024)throw Error('Bozza JSON troppo grande.');
    const input=JSON.parse((await file.text()).replace(/^\uFEFF/,''));
    if(input.campaignId&&input.campaignId!==campaign)throw Error('Campagna della bozza non corrispondente.');
    if(input.playedOn&&input.playedOn!==job.playedOn)throw Error('La bozza ha una data diversa.');
    if(job.draft&&!confirm('Sostituire la bozza attuale con il diario importato?'))return;
    if(dirty)await saveTranscript();
    job=await operate('draft',{draft:input.draft||input,gameDate:input.gameDate||job.gameDate});
    tab='review';render(true);
  });
});
for(const type of ['dragover','drop','dragleave'])document.addEventListener(type,ev=>{
  ev.preventDefault();const drop=$('#drop');
  if(!drop||busy)return;
  drop.classList.toggle('over',type==='dragover');
  if(type==='drop')fileList(ev.dataTransfer.files);
});
window.addEventListener('beforeunload',event=>{if(dirty){event.preventDefault();event.returnValue=true}});
let polling=false;
setInterval(async()=>{
  if(polling||busy||dirty||!data||!['home','archive','job','settings'].includes(screen)||document.hidden)return;
  const n=requestNo;
  polling=true;
  try{
    const next=await api('info');
    if(n!==requestNo||dirty)return;
    if(screen==='settings'){
      if(JSON.stringify(data.playerOptions)!==JSON.stringify(next.playerOptions)){
        data.playerOptions=next.playerOptions;$('#playerPanel').innerHTML=playerPanel();icons();
      }
      return;
    }
    if(screen==='home'&&next.recorder.campaignId&&next.recorder.campaignId!==campaign){
      const active=await api('info',{campaignId:next.recorder.campaignId});
      if(n!==requestNo||dirty)return;
      data=active;campaign=data.selected;render();return;
    }
    const updated=JSON.stringify(next.jobs)!==JSON.stringify(data.jobs)||JSON.stringify(next.recorder)!==JSON.stringify(data.recorder);
    data=next;
    if(screen==='job'){
      const change=data.jobs.find(j=>j.id===job.id);
      if(change&&change.stamp!==job.updatedAt){
        const nextJob=await api('detail',{id:job.id});
        if(n===requestNo&&!dirty){job=nextJob;render()}
      }
    }else if(updated&&!$('#note')?.value&&document.activeElement?.id!=='note')render();
  }catch{ $('#connection').textContent='Servizio non raggiungibile' }
  finally{polling=false}
},1800);
run(async()=>{
  try{
    data=await api('info');campaign=data.selected;render();
  }catch(err){
    view.innerHTML=heading('Khuzoe Chronicle','Archivio non raggiungibile')+notice(err.message);
  }
});
