import {states,batchSize,noteSize,previewAnswer,requestClient} from './npc-requests.mjs';
import {asset,loadArchive} from './archive.mjs';
import {eventText,stepText} from '../game-text.mjs';
import {readScenario} from '../simulator/session.mjs';
import {simulation} from './model.mjs';
import {askAstra} from './astra.mjs';
import {npcConnection} from './npc-connection.mjs';
import {describeClassic} from './npc-classic.mjs';
import {receiveProposal,proposed,createAnalysis,review,requestFor,generateRows,reuse,acceptTrial,labels,approvals,readyForBatch,tryProject} from './npc-session.mjs?v=3';

const root = new URL('../../../../../',import.meta.url);
const sessions = new WeakMap();
function el(tag,cls='',text) {
  const node=document.createElement(tag);
  if (cls) node.className=cls;
  if (text!==undefined) node.textContent=text;
  return node;
}
function btn(text,fn,cls='') {
  const b=el('button',cls,text);
  b.type='button';
  b.onclick=fn;
  return b;
}
const p = (text,cls) => el('p',cls,text);
const slug = row => row.ability.name;
const option = (name,value) => new Option(name,value);
function fold(title,content,expanded=false) {
  const d=el('details');
  d.open=expanded;
  d.append(el('summary','',title),...content);
  return d;
}
function section(label) {return el('h3','',label);}
// Keep the signed-off values intact. Format a separate, readable preview.
export function setupText(value) {
  const [field,body='',period]=value.split(' · ');
  const label=(dictionary,key)=>Object.hasOwn(dictionary,key)?dictionary[key]:key;
  if(field==='Attività')return value.replace(/\((attack|cast|save|utility|heal|damage)\)$/,(_,type)=>
    '('+label({attack:'attacco',cast:'lancio',save:'tiro salvezza',utility:'azione',heal:'cura',damage:'danni'},type)+')');
  if(field==='Scuola')return 'Scuola · '+label({abj:'Abiurazione',con:'Evocazione',div:'Divinazione',enc:'Ammaliamento',
    evo:'Invocazione',ill:'Illusione',nec:'Necromanzia',trs:'Trasmutazione'},body);
  if(field==='Proprietà')return value.replace(/\bconcentration\b/g,'concentrazione').replace(/\bmgc\b/g,'magico');
  if(field==='Durata')return value.replace(/(\d+) (hour|minute|day|round|second)\b/,(_,n,u)=>n+' '+
    ({hour:['ora','ore'],minute:['minuto','minuti'],day:['giorno','giorni'],round:['round','round'],second:['secondo','secondi']}[u][Number(n)===1?0:1]));
  if(field==='Usi'){
    const when=period?.split(', ').map(s=>label({sr:'riposo breve',lr:'riposo lungo',dawn:'alba',dusk:'tramonto',day:'giornaliero',turn:'turno'},s)).join(', ');
    const amount=body==='@prof'?'pari al bonus di competenza':body.includes('@')?'calcolati dalla scheda':body;
    return 'Usi · '+amount+(when?' · recupero al '+when:'');
  }
  if(field!=='Effetto')return value;
  const [,path,mode,amount]=body.match(/^(\S+) (\S+) (.+)$/)??[];
  if(!path)return value;
  const bonus=mode==='add'&&Number(amount)>0?'+'+amount:amount;
  const stat=path.match(/^system\.abilities\.(str|dex|con|int|wis|cha)\.(value|max|proficient)$/);
  if(stat){
    const name=label({str:'Forza',dex:'Destrezza',con:'Costituzione',int:'Intelligenza',wis:'Saggezza',cha:'Carisma'},stat[1]);
    return stat[2]==='proficient'?'Competenza nei TS su '+name:name+(stat[2]==='max'?' · limite '+amount:' '+bonus);
  }
  const labels={'system.attributes.ac.bonus':'Classe Armatura','system.attributes.init.bonus':'Iniziativa',
    'system.attributes.movement.walk':'Velocità a piedi','system.attributes.hp.bonuses.level':'PF per livello',
    'system.attributes.attunement.max':'Limite di sintonia','system.skills.prc.bonuses.passive':'Percezione passiva',
    'system.skills.inv.bonuses.passive':'Indagare passivo','system.traits.di.value':'Immunità ai danni',
    'system.traits.ci.value':'Immunità alla condizione','system.attributes.senses.special':'Sensi',
    'system.traits.languages.value':'Linguaggio','flags.dnd5e.weaponCriticalThreshold':'Soglia di critico con armi'};
  if(Object.hasOwn(labels,path))return labels[path]+' · '+label({poison:'veleno',poisoned:'avvelenato',diseased:'malato'},bonus);
  if(path==='system.attributes.init.roll.mode'&&bonus==='+1')return 'Vantaggio all’iniziativa';
  return 'Effetto passivo · '+amount+' (vedi dettagli)';
}
function stateLabel(row) {
  if(row.connection==='connected') return 'Collegata a Foundry';
  if(row.connection==='queued') return 'In coda';
  if(row.connection==='managed') return 'Gestita da Khuzoe';
  if(row.request)return row.stale?'Da aggiornare':states[row.request.state];
  if(row.connection && row.status==='missing')return 'Da richiedere';
  if(row.profile?.state==='protected')return 'Protetta in Foundry';
  if(row.profile?.choices?.length&&!row.setup&&!proposed(row))return 'Scegli una caratteristica';
  if(row.profile?.state==='review'||row.connection==='blocked'&&proposed(row))return row.saved?'Approvata · verifica Foundry':'Da verificare in Foundry';
  if(row.setup)return row.saved?'Preparazione approvata':'Completa la scheda';
  if(row.manual?.length&&proposed(row)&&['saved','generated','catalog'].includes(row.status))return row.saved?'Assistita · approvata':'Con intervento del DM';
  if(row.composition&&['catalog','generated'].includes(row.status))return 'Regola Khuzoe';
  if (row.saved && row.candidate?.partial) return 'Una fase approvata';
  if (row.candidate?.partial && row.status==='catalog') return 'Solo una fase';
  return labels[row.status];
}
const isReady=r=>proposed(r) && ['catalog','generated'].includes(r.status);

export async function openNpcPanel({app,anchor,actor,bridge}) {
  if (actor && (actor.actorType!=='npc'||actor.permissions?.isEditor!==true)) return;
  const managed=!!actor;
  if(managed&&!bridge)throw Error('Apri la scheda dalla wiki.');
  const heading=managed?'Richiedi automazione':'Automatizza NPC con Astra';
  let queue=null;
  const campaign = document.documentElement.dataset.campaign || 'default';
  const host=el('div');
  host.setAttribute('data-npc-workbench','');
  document.body.append(host);
  const dom=host.attachShadow({mode:'open'});
  const css=el('link');
  css.rel='stylesheet';css.href=new URL('./npc-panel.css',import.meta.url).href;
  const dialog=el('dialog');
  dialog.setAttribute('aria-label',heading);
  const styled = new Promise(resolve=>{css.onload=()=>resolve(true);css.onerror=()=>resolve(false);});
  dom.append(css,dialog);
  const header=el('header');
  const identity=el('div','identity');
  const name=el('h2','',heading);
  identity.append(el('small','overline',managed?'Automazioni NPC   /   Richieste':'✦  Astra   /   Automazioni NPC'),name);
  const close=btn('×',()=>dialog.close(),'close');
  close.setAttribute('aria-label','Chiudi');
  const file=el('input'); file.type='file';file.accept='.json,application/json';file.hidden=true;
  const upload=btn('Importa JSON',()=>file.click(),'quiet');
  const status=el('p','notice');
  status.setAttribute('role','status');
  const mode=el('small','local','Bozze nel browser');
  const refresh=btn('Aggiorna',()=>refreshRequests(),'quiet');
  if(managed){refresh.disabled=true;header.append(identity,refresh,mode,close);}
  else header.append(identity,upload,mode,close,file);
  const body=el('div','body');
  const foot=el('footer');
  const overlay=el('section','overlay'); overlay.hidden=true;
  dialog.append(header,status,body,foot,overlay);
  const ready=await styled;
  if (!ready || !anchor.isConnected) {
    host.remove();
    if(!ready) throw Error('Stile della revisione NPC non disponibile.');
    return;
  }
  dialog.showModal();
  const controller = new AbortController();
  const signal=controller.signal;
  let analysis,store,index,selected,focus,filter='all',search='',task,running,trial,view,issues=[],wait=false;
  const alive=()=>!signal.aborted && dialog.open && anchor.isConnected;
  let connection,linking=false;
  const unwatch=bridge?.watch(()=>{
    if(!alive() || !connection || !view || linking) return;
    const input=dom.activeElement;
    const range=input?.tagName==='TEXTAREA'?[input.selectionStart,input.selectionEnd]:null;
    const queued=analysis.rows.filter(r=>r.connection==='queued');
    redraw();
    const confirmed=queued.filter(r=>r.connection==='connected');
    if(confirmed.length)notice('Collegamento confermato da Foundry · '+confirmed.map(slug).join(', '));
    else if(queued.some(r=>r.connection==='blocked'))notice('Controlla la sincronizzazione della scheda. Foundry non ha confermato la modifica.',true);
    if(range){
      const field=view.pane.querySelector('textarea');
      field?.focus({preventScroll:true});field?.setSelectionRange(...range);
    }
  });
  const updater = new MutationObserver(()=>{if (!anchor.isConnected) dialog.close();});
  updater.observe(document.body,{childList:true,subtree:true});
  dialog.onclose=()=>{
    controller.abort(); task?.abort(); updater.disconnect(); host.remove();
    unwatch?.();
    if(anchor.isConnected) anchor.focus();
  };
  dialog.oncancel=e=>{if (!overlay.hidden) { e.preventDefault(); if(!wait)hideOverlay(); }};
  function notice(text='',bad=false) {
    status.textContent=text;
    status.classList.toggle('bad',bad);
    status.hidden=!text;
  }
  function error(e) { notice(e.message || 'Impossibile completare l’operazione.',true); }
  function guard(fn) {
    return async () => { try { await fn(); } catch(e) {error(e);} };
  }
  function editorLink(row) {
    const a=el('a','primary','Apri nell’editor ↗');
    const url=new URL('pages/automazioni.html',root);
    url.searchParams.set('bozza',row.saved);
    if (campaign!=='default') url.searchParams.set('campaign',campaign);
    url.hash='editor';
    a.href=url.href;
    a.target='_blank'; a.rel='noopener';
    return a;
  }
  function empty() {
    const box=el('div','empty');
    box.append(el('span','symbol','✧'),el('h2','','Scegli una scheda da analizzare'),
      p('Apri un NPC della wiki oppure importa il file JSON di una creatura da Foundry. Il confronto con il catalogo avviene nel browser.'),
      btn('Scegli file JSON',()=>file.click(),'primary'));
    const link=el('a','','Vai agli NPC ↗');
    const url=new URL('pages/npcs.html',root);
    if (campaign!=='default') url.searchParams.set('campaign',campaign);
    link.href=url.href; link.target='_blank'; link.rel='noopener';
    box.append(link);
    body.replaceChildren(box);
  }
  const eligible=row=>managed ? !!queue && row.ability.source==='actor' && !!row.ability.itemId &&
    !row.request && !row.ability.existing && !row.saved && !row.setup &&
    !['queued','connected','managed'].includes(row.connection) && row.status!=='skipped' && !proposed(row)
    :readyForBatch(row);

  async function refreshRequests(initial=false){
    if(wait && !initial || !alive() || linking)return;
    const client=requestClient({app,actor,campaign,bridge});
    wait=true;
    body.inert=foot.inert=refresh.disabled=true;
    try{
      const records=await client.list();
      if(!alive())return;
      const before=selected?.ability.itemId;
      const notes=new Map(analysis.rows.map(r=>[r.ability.itemId,{text:r.extra,tick:r.selected}]));
      const next=createAnalysis(actor,index);
      const lost=new Map(records.map(rec=>[rec.item,rec]));
      for(const row of next.rows){
        const {itemId}=row.ability,record=lost.get(itemId);
        row.selected=!initial && !!notes.get(itemId)?.tick && !record;
        row.extra=notes.get(itemId)?.text||'';
        if(!record)continue;
        lost.delete(itemId);
        if(row.ability.existing && record.state==='approved')continue;
        row.request=record;
        try{
          const {fingerprint,packet}=await client.snapshot(itemId);
          if(fingerprint!==record.fingerprint)throw Error('La scheda è cambiata.');
          if(['ready','approved'].includes(record.state))row.review=previewAnswer(record.answer,packet);
        }catch(e){row.stale=true;row.warning=e.message+' Verifica la capacità e aggiorna la richiesta.';}
      }
      if(!alive())return;
      queue=client;
      analysis=next;
      setup();
      const wanted=new URLSearchParams(location.search).get('richiesta');
      selected=(!initial&&next.rows.find(r=>r.ability.itemId===before)) ||
        next.rows.find(r=>r.request?.id===wanted && wanted) ||
        next.rows.find(r=>['question','ready'].includes(r.request?.state)) ||
        next.rows.find(r=>r.request) || next.rows.find(eligible) || selected;
      redraw();
      if(lost.size)notice('Una capacità richiesta non è più in scheda. Puoi annullarla in Automazioni → Richieste.',true);
    }catch(e){
      if(!alive())return;
      if(initial)setup();
      notice('Coda non disponibile. '+e.message+' Puoi comunque consultare il catalogo.',true);
    }finally{
      wait=false;
      body.inert=foot.inert=refresh.disabled=false;
    }
  }

  function requestInfo(row,pane){
    const record=row.request;
    const box=el('div','foundry-link');
    if(record.history.length)box.append(section(record.state==='question'?'Domanda per il DM':'Indicazioni del DM'));
    if(record.history.length){
      const last=record.history.at(-1);
      const text=m=>p((m.role==='dm'?'DM · ':'Chiarimento · ')+m.text,'description');
      box.append(text(last));
      if(record.history.length>1)box.append(fold('Indicazioni precedenti',record.history.slice(0,-1).map(text)));
    }
    const actions=el('div','actions');
    if(!row.ability.existing && (row.stale || ['ready','question','approved'].includes(record.state)) &&
        !['connected','managed','queued'].includes(row.connection)) {
      const title=row.stale?'Aggiorna richiesta':record.state==='question'?'Rispondi':'Chiedi revisione';
      actions.append(btn(title,()=>confirmRequest([row],'revise',title),'secondary'));
    }
    if(record.state!=='approved'||row.stale)
      actions.append(btn('Annulla richiesta',()=>confirmRequest([row],'cancel','Annulla richiesta'),'quiet'));
    box.append(actions);
    pane.append(box);
  }

  function confirmRequest(rows,action='submit',title='Invia richiesta'){
    if(!queue||wait||linking||!rows.length)return;
    const box=el('div','confirm'),list=el('div','requests');
    const cancel=action==='cancel';
    box.append(el('small','overline',analysis.sheet.name+' · '+rows.length+' capacità'),el('h2','',title),
      p(cancel?'La richiesta sarà chiusa. Le bozze salvate e la scheda resteranno invariate.':
        'L’amministratore riceverà le indicazioni e i dati di gioco necessari. Potrai provare la proposta e decidere se collegarla a Foundry.'));
    for(const row of rows)list.append(p(slug(row)+(action==='submit'&&row.extra.trim()?' · '+row.extra.trim():''),'description'));
    const note=el('textarea');
    note.maxLength=noteSize;
    note.placeholder=action==='revise'?'Cosa occorre precisare o cambiare?':'Indicazioni comuni facoltative…';
    note.setAttribute('aria-label',note.placeholder);
    const feedback=p('','bad'),controls=el('div','actions');
    const go=btn(title,async()=>{
      if(wait)return;
      if(action==='revise'&&!note.value.trim()){feedback.textContent='Scrivi una precisazione per proseguire.';note.focus();return;}
      wait=true;
      go.disabled=back.disabled=true;
      try{
        if(action==='submit')await queue.submit(rows,note.value.trim());
        else await queue.update(action,rows[0].request,note.value.trim());
        for(const row of rows){row.extra='';row.selected=false;}
        if(!alive())return;
        hideOverlay();
        wait=false;
        await refreshRequests();
        if(status.hidden)notice(cancel?'Richiesta annullata.':'Richiesta in coda. Premi Aggiorna per controllare le risposte.');
      }catch(e){feedback.textContent=e.message;}
      finally{wait=false;go.disabled=back.disabled=false;}
    },cancel?'danger':'primary');
    const back=btn('Indietro',hideOverlay,'quiet');
    controls.append(back,go);
    box.append(list);
    if(!cancel)box.append(note);
    box.append(feedback,controls);
    showOverlay(box);
    (cancel?back:note).focus();
  }

  async function signOff(row){
    if(!row.saved)store.approve(row);
    store.checkSaved(row);
    if(row.origin!=='queue')return;
    if(!queue||!row.request||row.stale)throw Error('Aggiorna la coda prima di collegare la proposta.');
    if(row.request.state==='ready')row.request=await queue.update('approve',row.request);
    else {
      const current=(await queue.list()).find(r=>r.id===row.request.id);
      if(current?.state!=='approved'||current.version!==row.request.version)
        throw Error('Richiesta modificata. Aggiorna la coda.');
    }
  }

  async function load(source) {
    wait=true; upload.disabled=true;
    notice('Confronto delle capacità con il catalogo Khuzoe…');
    try {
      index=await loadArchive();
      if(!alive()) return;
      const result=createAnalysis(source,index);
      if(!result.rows.length) throw Error('La scheda non contiene capacità leggibili. Importa il JSON completo dell’NPC con le sue azioni, i tratti e gli incantesimi.');
      connection=bridge && source===actor ? npcConnection({actor,app,campaign,bridge}) : null;
      analysis=result;
      if(managed)await refreshRequests(true);
      else {sessions.set(anchor,{analysis,index,campaign,actor});setup();}
    } finally { wait=false; upload.disabled=false; }
  }
  file.onchange=async()=>{
    if(managed)return;
    const source=file.files[0];file.value='';
    if(!source || task || wait) return;
    try {
      if(source.size>12*1024*1024) throw Error('Scegli il JSON di una singola creatura, fino a 12 MB.');
      if(analysis?.rows.some(r=>r.previous && !r.saved) &&
        !confirm('Sostituire la scheda aperta? Le proposte non approvate andranno perse.')) return;
      let value;
      try { value=JSON.parse((await source.text()).replace(/^\uFEFF/,'')); }
      catch {throw Error('Il file non è un JSON leggibile.');}
      if(!alive()) return;
      if(!value || Array.isArray(value) || typeof value !== 'object' ||
        (value.actorType && value.actorType!=='npc') || (value.type && value.type!=='npc' && !value.foundry))
        throw Error('Scegli il file di un singolo NPC.');
      await load(value);
    } catch (e) {error(e);}
  };
  function setup() {
    const {sheet,rows}=analysis;
    notice();
    mode.textContent=connection?'Foundry · '+actor.worldId:'Bozze nel browser';
    store=null;
    name.textContent=sheet.name;
    try {store=approvals(localStorage,campaign,sheet);}
    catch {notice('Archivio locale non disponibile. Abilita lo spazio di archiviazione per approvare le bozze.',true);}
    for(const row of rows) {
      try {if(!row.request||row.review)store?.restore(row);}
      catch {row.warning='La bozza locale non è leggibile. Verificala nell’editor.';}
      if(!row.review)continue;
      const {id,version,state}=row.request;
      try {receiveProposal(row,row.review,id+'-'+(state==='approved'?version-1:version));}
      catch(e){row.review=null;row.stale=true;row.warning='Proposta da verificare. '+e.message;}
    }
    selected=rows.find(r=>!r.saved && !r.ability.existing) ?? rows[0];
    filter='all';search='';
    const nav=el('aside');
    const tools=el('div','tools');
    const query=el('input');
    query.type='search';query.placeholder='Cerca una capacità';
    query.setAttribute('aria-label',query.placeholder);
    const menu=el('select');
    menu.setAttribute('aria-label','Filtra capacità');
    for (const [id,label] of [['all','Tutte'],['pending',managed?'Da richiedere':'Da generare'],['review','Da approvare'],
      ['assisted','Intervento del DM'],['classic','Regole Khuzoe'],['questions','Da chiarire'],['check','Interazioni'],['done','Approvate']]) menu.add(option(label,id));
    if(managed)menu.add(option('Richieste','requests'));
    if(connection){menu.add(option('Collegate','connected'));menu.add(option('Da verificare in Foundry','blocked'));}
    query.oninput=()=>{search=query.value.trim().toLowerCase();drawList();};
    menu.onchange=()=>{filter=menu.value;drawList();};
    const tally=el('div','tally');
    const list=el('div','list');
    const selectAll=el('input');selectAll.type='checkbox';
    const bulk=el('label','bulk');
    bulk.append(selectAll,el('span','','Seleziona le mancanti'));
    selectAll.onchange=()=>{
      for(const r of rows.filter(eligible)) r.selected=selectAll.checked;
      drawList();drawFooter();
    };
    tools.append(tally,query,menu,bulk);
    nav.append(tools,list);
    const pane=el('article');
    body.replaceChildren(nav,pane);
    view={list,pane,tally,selectAll,menu,query};
    redraw();
    // Scagliona le prove di schede grandi per lasciare la pagina interattiva.
    const pending=rows.filter(row=>row.project);
    async function checkNext() {
      if(!alive() || analysis.rows!==rows || !pending.length)return;
      const row=pending.shift();
      await tryProject(row.project);
      if(pending.length) setTimeout(checkNext,16);
    }
    checkNext();
  }
  function match(row) {
    if(![row.ability.name,row.ability.kind].join(' ').toLowerCase().includes(search))return false;
    switch(filter) {
      case 'requests':return !!row.request;
      case 'pending':return eligible(row);
      case 'review':return isReady(row);
      case 'assisted':return !!row.manual?.length;
      case 'classic':return !!(row.composition||row.setup);
      case 'questions':return row.request?.state==='question'||['question','unsupported','error','compare'].includes(row.status);
      case 'check':return issues.some(i=>i.keys.includes(row.ability.key));
      case 'done':return row.saved;
      case 'connected':return ['connected','managed'].includes(row.connection);
      case 'blocked':return row.connection==='blocked';
      default:return true;
    }
  }
  function drawList() {
    const {list,tally,selectAll}=view;
    const {rows}=analysis;
    const all=rows.filter(eligible), chosen=all.filter(r=>r.selected);
    selectAll.indeterminate=chosen.length>0&&chosen.length<all.length;
    selectAll.checked=!!chosen.length&&chosen.length===all.length;
    selectAll.disabled=!!task || !all.length;
    const approved=rows.filter(r=>r.saved).length;
    tally.replaceChildren(el('strong','',rows.length+' capacità'),el('span','',approved+(approved===1?' approvata':' approvate')));
    const pos=list.scrollTop;
    list.replaceChildren();
    for(const row of rows.filter(match)){
      const wrap=el('div','item'+(selected===row?' active':''));
      if(eligible(row)){
        const chk=el('input');chk.type='checkbox';chk.checked=row.selected;chk.disabled=!!task;
        chk.setAttribute('aria-label',(managed?'Richiedi ':'Genera ')+slug(row));
        chk.onchange=()=>{row.selected=chk.checked;drawList(); drawFooter();};
        wrap.append(chk);
      } else wrap.append(el('span','glyph',row.saved?'✓':row.ability.existing?'◆':'◇'));
      const b=btn('',()=>{selected=row;notice();redraw();view.pane.scrollTop=0;},'row');
      const heading=el('strong','',slug(row));
      if(issues.some(i=>i.keys.includes(row.ability.key)))heading.append(el('span','flag',' · !'));
      b.setAttribute('aria-current',String(row===selected));
      b.append(heading,el('small',row.status+' '+(row.connection??''),running===row?'Astra sta lavorando…':stateLabel(row)));
      wrap.append(b);list.append(wrap);
    }
    if(!list.childElementCount)list.append(p('Nessuna capacità con questi filtri.','muted'));
    list.scrollTop=pos;
  }
  function drawFooter() {
    const batch = analysis.rows.filter(r=>eligible(r)&&r.selected);
    upload.disabled=!!task;
    if(task) {
      foot.replaceChildren(p(focus,'running'),btn('Interrompi',()=>task.abort(),'danger'));
      return;
    }
    if(managed){
      if(!batch.length && selected.review){
        const action=btn('Vai alle azioni',()=>{
          const actions=view.pane.querySelector('.plan .actions');
          actions?.scrollIntoView({block:'nearest'});
          actions?.querySelector('button:not(:disabled)')?.focus({preventScroll:true});
        },'secondary');
        foot.replaceChildren(p(selected.project?'Prova il risultato sulla mappa prima di collegarlo alla scheda.':
          'Controlla i passaggi della regola. La verifica in partita richiede Foundry.'),action);
        if(selected.project)foot.insertBefore(btn('Prova sulla mappa',()=>test(selected),'primary'),action);
        return;
      }
      if(!batch.length&&!analysis.rows.some(eligible)){
        foot.replaceChildren(p('Solo il comando di collegamento invia una modifica a Foundry.'));
        return;
      }
      const next=btn('Richiedi selezionate · '+batch.length,()=>confirmRequest(batch),'primary');
      next.disabled=!queue||!batch.length||batch.length>batchSize;
      foot.replaceChildren(p(batch.length>batchSize?'Scegli al massimo '+batchSize+' capacità alla volta.':
        'Seleziona le capacità da richiedere. Solo tu potrai approvare il collegamento a Foundry.'),next);
      return;
    }
    const next=btn('Genera selezionate · '+batch.length,()=>confirmSend(batch),'primary');
    next.disabled=!batch.length;
    foot.replaceChildren(p(connection?'Generare una proposta non modifica la scheda. Solo «Collega» invia il programma a Foundry.':'Solo le bozze approvate vengono salvate in questo browser. Nessun invio a Foundry.'),next);
  }
  function redraw() {
    const y=view.pane.scrollTop;
    if(connection)for(const r of analysis.rows) {
      const state=connection.state(r);
      r.connection=state;
      if(['connected','queued','managed'].includes(state))r.selected=false;
    }
    issues=review(analysis.rows);
    drawList();drawFooter();detail(selected);
    view.pane.scrollTop=y;
  }
  function detail(row) {
    const {pane}=view;
    const {sheet}=analysis;
    const ability=row.ability;
    const title=el('div','title');
    const kind=ability.kind==='Passiva'&&/\butility\b/i.test(ability.description)?'Utilità':ability.kind;
    title.append(el('small','overline',kind),el('h2','',ability.name),el('span','pill '+row.status+' '+(row.connection??''),stateLabel(row)));
    const lead=el('div','lead');
    lead.append(title);
    if(ability.description) lead.append(p(ability.description.replace(/\butility\b/g,'utilità'),'description'));
    const facts=[p(sheet.summary),...sheet.warnings.map(x=>p(x,'warning'))];
    lead.append(fold('Dati di '+sheet.name,facts));
    pane.replaceChildren(lead);
    if(row.request)requestInfo(row,pane);
    if(row.warning) pane.append(p(row.warning,'warning'));
    if(row.error) pane.append(p(row.error,'bad'));
    if(row.request && !row.review && !ability.existing)return;
    if(row.campaign&&!ability.existing){
      const {events,operations,phases}=row.campaign;
      const hints=[p('Questa capacità ha un omonimo nel catalogo di campagna. Le sue regole dipendono da altri eventi o capacità. Verifica i requisiti prima di aggiungere effetti.')];
      for(const label of new Set(events.map(eventText)))if(label!=='Quando si attiva la regola')hints.push(p(label));
      hints.push(fold('Eventi e blocchi collegati',[p([...events,...operations].join(' · '))]));
      pane.append(fold('Regole di campagna correlate · '+phases,hints));
    }
    if(row.profile?.message && !ability.managed && !row.setup)pane.append(p(row.profile.message,'warning'));
    if(ability.existing && !ability.linked && !ability.managed && !row.profile) {
      pane.append(section('Automazione in scheda'),p('Questa capacità ha già regole configurate. Le trovi nella scheda in Modifica → Automazioni. Il generatore la esclude dal gruppo.'));
    }
    if(!proposed(row) && connection && ['queued','connected','managed'].includes(row.connection))
      pane.append(section('Foundry'),p(connection.inspect(row).text,'trigger'));
    else if(!connection && (ability.linked||ability.managed))pane.append(p('Il file importato indica che questa capacità è già gestita da Khuzoe.'));
    const related=issues.filter(i=>i.keys.includes(ability.key));
    if(related.length) {
      const checks = related.map(i=>p(i.text,i.level));
      pane.append(fold('Interazioni da verificare · '+checks.length,checks,true));
    }
    if(row.summary && (row.composition||row.setup||!(row.status==='catalog' && row.candidate?.exact)))pane.append(p(row.summary,'summary'));
    for(const text of row.notes) pane.append(p(text,'note'));
    if(row.manual?.length){
      const manual=el('section','manual');
      manual.append(section('Al tavolo · intervento del DM'));
      for(const instruction of row.manual)manual.append(p(instruction));
      pane.append(manual);
    }
    if(proposed(row)) {
      const group=el('section','plan');
      const controls=el('div','actions');
      if(row.composition||row.setup){
        group.append(section(row.setup?'Aggiunte proposte da Foundry':'Cosa fa Khuzoe'));
        const steps=el('ol');
        const lines=row.setup?.choice?[row.candidate?.name,...row.setup.changes.filter(x=>!x.includes('system.abilities.'+row.setup.choice+'.'))].filter(Boolean)
          :row.setup?.changes??describeClassic(row.composition,row.context);
        for(const line of lines)steps.append(el('li','',row.setup?setupText(line):line));
        group.append(steps);
        if(row.setup)group.append(fold('Dettagli della scheda',row.setup.changes.map(line=>p(line))),
          p('Foundry ricalcola le aggiunte sulla voce originale al momento del collegamento.'));
        else group.append(p('Regole del compositore verificate. Gli eventi di gioco vanno provati in Foundry.','auto-test'));
      } else {
      const main=row.project.manifest.rules.find(r=>r.id===row.project.entry);
      group.append(section('Come funziona'),el('small','trigger',eventText(main.on)));
      const flow=rule=>{
        const list=el('ol');
        rule.steps.forEach(step=>list.append(el('li','',stepText(step,rule))));
        return list;
      };
      const steps=flow(main);
      group.append(steps);
      for(const rule of row.project.manifest.rules.filter(r=>r!==main)) group.append(fold(eventText(rule.on),[flow(rule)]));
      if(row.candidate?.partial) group.append(p('Questo programma copre solo una fase della capacità. Verifica le parti mancanti.','warning'));
      if(row.trialNotes?.length)group.append(fold('Dati della prova',row.trialNotes.map(text=>p(text))));
      const run=p('Prova automatica in corso…','auto-test');
      group.append(run);
      tryProject(row.project).then(result=>{
        run.textContent=result.text;
        if(result.state!=='done')run.classList.add('warning');
        if(result.lines?.length) {
          const preview=el('div','results');
          for(const text of result.lines) preview.append(p(text));
          if(result.other)preview.append(p('Altri passaggi nella prova completa · '+result.other));
          run.after(preview);
          if(main.steps.some(step=>step.op==='set')){
            const details=fold('Vedi tutti i passaggi e i calcoli',[]);
            steps.replaceWith(details);
            details.append(steps);
          }
        }
      });
      const simulate=btn('Prova',guard(()=>test(row)),'secondary');
      simulate.disabled=!!task;
      controls.append(simulate);
      }
      const link=connection && (row.saved||isReady(row)||ability.linked) ? connection.inspect(row) : null;
      if(link){
        const box=el('div','foundry-link '+link.state);
        if(link.state==='blocked'&&/Khuzoe Blocks|Evento non disponibile|Variante non disponibile|Dato non fornito|Troppi programmi/.test(link.text)){
          box.append(p('Questa proposta si può provare nel simulatore. Per giocarla serve una funzione che la scheda non mette a disposizione.'),
            p('Controlla se Foundry gestisce già la capacità, oppure richiedi di automatizzare solo i passaggi compatibili.'),
            fold('Dettagli tecnici',[p(link.text)]));
        }else box.append(p(link.text));
        if(link.choices?.length>1) {
          const menu=el('select');
          menu.setAttribute('aria-label','Attività di Foundry');
          menu.add(option('Scegli un’attività',''));
          for(const c of link.choices)menu.add(option(c.name,c.activity));
          menu.value=link.selected?.activity??'';
          menu.onchange=()=>{row.destination=menu.value;redraw();};
          box.append(menu);
        }
        group.append(box);
      }
      if(link?.state==='ready'){
        const connect=btn(row.saved?'Collega a Foundry':'Approva e collega a Foundry',guard(()=>connectRow(row)),'primary');
        connect.disabled=!link.selected||!!task||!store;
        controls.append(connect);
      }
      if(row.saved&&row.project)controls.append(editorLink(row));
      else if(row.saved&&!(link&&['connected','managed','queued'].includes(link.state))){
        const revise=btn('Rivedi la proposta',guard(()=>{
          store.reopen(row);
          redraw();
        }),'quiet');
        revise.disabled=!!task||!store;
        controls.append(revise);
      }
      else if(isReady(row)){
        const save=btn(row.candidate?.partial?'Approva solo questa fase':link?.state==='ready'&&row.origin!=='queue'?'Salva solo bozza':'Approva e salva bozza',guard(async()=>{
          await signOff(row);
          notice(row.project?'Salvata in Automazioni → Editor → Apri. La scheda è invariata.':'Approvata in questo browser. Puoi riaprirla dalla stessa scheda.');
          redraw();
        }),link?.state==='ready'?'quiet':'primary');
        save.disabled=!store || !!task; controls.append(save);
      }
      if(['question','unsupported'].includes(row.status))group.prepend(p('Resta visibile la proposta precedente. Rispondi ad Astra per rivederla.','warning'));
      group.append(controls);pane.append(group);
    }
    if(row.request || row.saved || ability.existing || ['queued','connected','managed'].includes(row.connection)) return;
    if(row.status==='skipped'){
      pane.append(p('La risoluzione rimane al tavolo.'),btn('Riconsidera',()=>{row.status=row.was;redraw();}));
      return;
    }
    if(row.candidates.length) {
      const choices=row.candidates.map(c=>{
        const line=el('div','candidate');
        const text=el('div');
        text.append(el('strong','',c.name+(c.edition?' · '+c.edition:'')));
        if(!c.setup?.choice)text.append(p(c.reason));
        const active=row.candidate===c && row.status==='catalog';
        const use=btn(active?'In uso':'Usa',guard(()=>{reuse(row,c);redraw();view.pane.scrollTop=0;}),'secondary');
        use.disabled=active||!!task;
        line.append(text,use); return line;
      });
      pane.append(fold('Confronta con il catalogo · '+choices.length,choices,!proposed(row)));
    }
    if(managed){
      if(!queue || row.ability.source!=='actor'|| !ability.itemId || row.setup)return;
      const note=el('textarea');
      note.maxLength=noteSize;
      note.placeholder='Come vuoi che funzioni al tavolo?';
      note.setAttribute('aria-label','Indicazioni per '+ability.name);
      note.value=row.extra;
      note.oninput=()=>{row.extra=note.value;};
      pane.append(section('Indicazioni facoltative'),note,btn(proposed(row)?'Richiedi una variante':'Richiedi automazione',()=>confirmRequest([row]),'secondary'));
      return;
    }
    if(!proposed(row) && row.status==='missing')pane.append(p('Nessun abbinamento sicuro. Puoi chiedere una proposta ad Astra oppure gestire la capacità al tavolo.'));
    const note=el('textarea');
    note.rows=2;note.maxLength=3000;
    note.placeholder='Aggiungi dettagli o rispondi alla domanda di Astra…';
    note.setAttribute('aria-label','Indicazioni per '+ability.name);
    note.value=row.extra;
    note.oninput=()=>{row.extra=note.value;};
    const controls=el('div','actions');
    controls.append(btn(row.previous?'Rivedi con Astra':'Genera con Astra',()=>confirmSend([row]),'secondary'),
      btn('Gestisci al tavolo',()=>{row.was=row.status;row.status='skipped';row.selected=false;redraw();},'quiet'));
    if(task){note.disabled=true;for(const b of controls.children)b.disabled=true;}
    pane.append(section('Indicazioni per Astra'),note,controls);
  }
  async function connectRow(row) {
    if(!connection || task || linking || !alive())return;
    linking=true;
    body.inert=foot.inert=upload.disabled=true;
    try {
      await signOff(row);
      notice('Verifica della scheda e invio a Foundry…');
      const approved=connection.inspect(row).selected;
      const status=await connection.send(row);
      try {store.remember(row,approved);} catch {row.warning='Annotazioni disponibili solo fino alla chiusura del pannello.';}
      if(alive())notice(status.text);
    } catch(e) {
      if(alive())notice((row.saved?'La bozza resta nel browser. ':'')+e.message,true);
    } finally {
      linking=false;
      if(alive()) {
        body.inert=foot.inert=upload.disabled=false;
        redraw();
      }
    }
  }
  function showOverlay(child) {
    overlay.replaceChildren(child);overlay.hidden=false;
    for(const sibling of [header,body,foot])sibling.inert=true;
  }
  function hideOverlay() {
    trial=null;
    overlay.hidden=true;overlay.replaceChildren();
    for(const sibling of [header,body,foot])sibling.inert=false;
  }
  function confirmSend(rows) {
    if(managed || task || !rows.length) return;
    const box=el('div','confirm');
    box.append(el('small','overline','Astra · '+rows.length+' capacità'),el('h2','','Controlla la richiesta'),
      p('Una proposta per capacità, in ordine. Ogni generazione usa il budget API. Puoi interrompere e conservare le proposte già ricevute.'),
      p('Astra riceve le informazioni di gioco, le attività e gli attacchi disponibili con riferimenti locali, esempi del catalogo e l’eventuale proposta precedente. Nessuna modifica viene inviata alla scheda.'));
    const list=el('div','requests');
    const valid=[];
    for(const row of rows){
      try {
        const {instruction,npc}=requestFor(analysis.sheet,row,{});
        const fields=[p(instruction,'description')];
        if(npc){
          const entries=[...npc.activities,...npc.attacks];
          if(entries.length)fields.push(p('Attività e attacchi · '+entries.map(a=>a.name).join(' · ')));
        }
        list.append(fold(slug(row),fields,rows.length===1));valid.push(row);
      } catch(e){ list.append(p(slug(row)+' · '+e.message,'bad')); }
    }
    const buttons=el('div','actions');
    const go=btn('Invia ad Astra · '+valid.length,()=>{hideOverlay();generate(valid);},'primary');
    go.disabled=!valid.length;
    buttons.append(btn('Indietro',hideOverlay,'quiet'),go);
    box.append(list,buttons);
    showOverlay(box);go.focus();
  }
  async function generate(rows) {
    if(managed)return;
    if(task) return;
    task=new AbortController();
    const runSignal=AbortSignal.any([signal,task.signal]);
    let processed=0;
    notice();
    try {
      await generateRows({analysis,rows,archive:index,signal:runSignal,
        ask:(request,s)=>askAstra(app,request,s),
        progress:({row,index,count,finished})=>{
          if(!alive())return;
          if(finished) {
            processed++;
            if(row.project) tryProject(row.project);
          }
          running=finished?null:row;
          focus='Astra · '+(index+1)+' di '+count+' · '+slug(row);
          redraw();
        }
      });
      if(alive()){
        const errors=rows.filter(r=>r.error);
        const n=rows.filter(r=>r.status==='generated').length;
        const scanned=rows.length===1 && n===1?'Proposta pronta. ':'Capacità esaminate · '+processed+' di '+rows.length+' · Proposte · '+n+'. ';
        notice((runSignal.aborted?'Generazione interrotta. ':'')+scanned+
          (errors.length?errors[0].error:n===1?'Controlla la capacità prima di approvarla.':'Controlla le singole capacità prima di approvarle.'),!!errors.length);
      }
    } catch(e) {if(alive())error(e);}
    finally {task=running=null;if(alive())redraw();}
  }
  function test(row) {
    const wrap=el('div','trial');
    const bar=el('div','testbar');
    const note=el('span','',slug(row));
    bar.append(btn('← Torna alla revisione',hideOverlay,'secondary'),note);
    const frame=el('iframe');
    frame.title='Simula '+slug(row);
    frame.src=asset('simulatore.html?wiki=1&npc='+(row.saved||row.ability.linked?'readonly':'1')).href;
    wrap.append(bar,frame);showOverlay(wrap);
    trial={frame,note,row};
  }
  window.addEventListener('message',e=>{
    if(!trial || e.source!==trial.frame.contentWindow || e.origin!==location.origin)return;
    const {row,frame,note}=trial;
    try {
      if(e.data?.type==='khuzoe:sim-ready')frame.contentWindow.postMessage({
        type:'khuzoe:simulate',scenario:simulation(row.project),title:slug(row)
      },location.origin);
      if(e.data?.type==='khuzoe:sim-error')note.textContent=e.data.message;
      if(e.data?.type==='khuzoe:open-editor'){
        if(!row.saved)acceptTrial(row,readScenario(e.data.scenario));
        hideOverlay();redraw();
        notice(row.saved?'Simulazione conclusa. La bozza approvata resta invariata.':'Dati della prova acquisiti. Approva per conservarli nella bozza.');
      }
    } catch(err){note.textContent=err.message;}
  },{signal});
  empty();
  const cached=sessions.get(anchor);
  if(!managed && cached && cached.campaign===campaign && cached.actor===actor){
    if(bridge && actor)connection=npcConnection({actor,app,campaign,bridge});
    ({analysis,index}=cached);
    setup();
  } else if(actor) {
    try {await load(actor);} catch(e){if(alive())error(e);}
  } else notice();
}
