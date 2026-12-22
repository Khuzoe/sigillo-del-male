import { catalog, checkManifest } from '../index.mjs';
import { examples } from './examples.mjs';
import { createLibrary } from './library.mjs';
import { scenario, readScenario, LIMITS } from './session.mjs';
import { presets } from './streak.mjs';
import { createScene } from './scene.mjs';
import { createMap, demoBoard } from './map-view.mjs';
import { affected } from './geometry.mjs';
import { mapProfile } from './spatial.mjs';
import { areaAnswer } from './area-answer.mjs';
import { eventText, inputText } from '../game-text.mjs';
import { drawInputs, readInputs } from './fields.mjs';
import { localExamples } from '../local-examples.mjs';
import { icon, emblem } from './icons.mjs';
import { $, node, button, badge, disclosure, pretty, timeline, isInternal,
  initialPanel, waitingPanel, questionPanel, finishPanel } from './view.mjs';

function wikiParent() {
  if (new URLSearchParams(location.search).get('wiki') !== '1' ||
      !['http:','https:'].includes(location.protocol) ||
      !['localhost','127.0.0.1','[::1]'].includes(location.hostname)) return null;
  try {
    return window.parent !== window && window.parent.location.origin === location.origin ? window.parent : null;
  } catch { return null; }
}
const wiki = wikiParent();
function sendToWiki(type,fields = {}) {
  wiki?.postMessage({type:'khuzoe:' + type,...fields},location.origin);
}
if (wiki) {
  document.body.classList.add('in-wiki');
  const npc = new URLSearchParams(location.search).get('npc');
  $('openEditor').hidden = npc === 'readonly';
  if (npc === '1') {
    $('openEditor').setAttribute('aria-label','Usa questa prova');
    $('openEditor').querySelector('span').textContent = 'Usa questa prova';
  }
  $('localCatalog').hidden = true;
}
for (const el of document.querySelectorAll('[data-icon]')) el.prepend(icon(el.dataset.icon));
const data = JSON.parse($('payload').textContent);
$('payload').remove();
const workerText = $('runner').textContent;
$('runner').remove();
const library = createLibrary({...data,examples});
const rules = new Map(data.manifest.rules.map(r => [r.id,r]));
const samples = new Map(examples.map(v => [v.id,v]));
let record, plan, original, example, currentRule, runner, ready = false, busy = false, inspectorMode = 'setup';
let events = [], question, report, saved, timeout, modalAction;
let all = false, limit = 45;
let reportedBusy = false, loadRevision = 0;
const blockIds = new Set([...catalog.operations,...catalog.instructions].map(item => item.id));
let using = new URLSearchParams(location.search).get('blocco');
if (!blockIds.has(using)) using = null;
const numbers = n => n.toLocaleString('it-IT',{useGrouping:true});
$('exampleCount').textContent = examples.length + localExamples.length;
$('total').textContent = numbers(library.stats.programs + localExamples.length);
const main = document.querySelector('main');
const scene = createScene($('scene'));
const mapLink = new URLSearchParams(location.search).get('mappa');
let preferMap = mapLink ? true : undefined, lastMap, profile;
const table = createMap({change:board => {
  if (busy) return;
  plan.map = {board};
  notify();
  setup();
}});
function useMap(enable) {
  if (busy || enable === !!plan.map) return;
  preferMap = enable;
  if (enable) plan.map = lastMap ?? {board:demoBoard(example?.mapPreset)};
  else { lastMap = plan.map; delete plan.map; }
  notify();
  setup();
}
$('mapView').onclick = () => useMap(true);
$('classicView').onclick = () => useMap(false);
function drawMap() {
  const active = !!plan.map;
  $('tactics').hidden = $('mapScale').hidden = !active;
  $('mapView').setAttribute('aria-pressed',String(active));
  $('classicView').setAttribute('aria-pressed',String(!active));
  $('layout').classList.toggle('map-mode',active);
  main.classList.toggle('with-map',active);
  const controls = active ? $('mapRun') : $('config');
  controls.append($('actions'),$('modeHint'));
  $('scene').hidden = active && !busy && !report;
  if (active) table.show({board:plan.map.board,profile,preset:example?.mapPreset,busy,
    moving:question?.op === 'reaction.offer'});
}
function notify(error) {
  $('notice').textContent = error?.message ?? error ?? '';
  $('notice').hidden = !error;
  if (error) main.scrollTop = 0;
}
function toggleLibrary(open) {
  $('layout').classList.toggle('open',open);
  $('shade').hidden = !open;
  if (open) $('query').focus();
}
$('openLib').onclick = () => toggleLibrary(true);
$('closeLib').onclick = $('shade').onclick = () => toggleLibrary(false);
document.addEventListener('keydown',e => {
  if (e.key === 'Escape' && !$('modal').open) toggleLibrary(false);
});
function drawResults() {
  $('featured').classList.toggle('chosen',!all);
  $('all').classList.toggle('chosen',all);
  $('filter').hidden = !all;
  const rows = all ? library.search($('query').value,{edition:$('edition').value,limit:limit+1,using}) :
    examples.map(item => library.get(item.id));
  const box = $('results');
  box.replaceChildren();
  const search = $('query').value.trim().toLowerCase();
  const local = localExamples.filter(p => !using && (!all || !$('edition').value) &&
    (p.title + ' ' + p.entry + ' ' + p.manifest.rules.flatMap(r => r.steps.map(s => s.op)).join(' ')).toLowerCase().includes(search));
  for (const sample of local) {
    const active = sample.entry === record?.id && !!plan?.draft;
    const b = button('',() => { if (!busy) openExample(sample); },'row' + (active ? ' current' : ''));
    const copy = node('span');
    const [name,subtitle] = sample.title.split(' · ');
    copy.append(node('strong',name),node('small',subtitle ?? 'Esempio locale'));
    b.append(badge('sword'),copy);
    b.setAttribute('aria-current',String(active));
    box.append(b);
  }
  if (!rows.length && !local.length) box.append(node('p','Nessun risultato. Prova con un altro nome o cambia edizione.'));
  for (const row of rows.slice(0,limit)) {
    const active = row.id === record?.id && !plan?.draft;
    const b = button('',() => { if (!busy) select(row); },'row' + (active ? ' current' : ''));
    const copy = node('span');
    const subtitle = !all ? samples.get(row.id).subtitle : row.subtitle;
    copy.append(node('strong',row.title),node('small',subtitle));
    b.append(badge(emblem(row.id)),copy);
    b.title = row.title;
    b.setAttribute('aria-current',String(active));
    box.append(b);
  }
  if (rows.length > limit) box.append(button('Mostra altri',() => {
    const pos = box.scrollTop;
    limit += 50;
    drawResults();
    box.scrollTop = pos;
  },'outline','more'));
}
function filter(showAll) {
  all = showAll;
  limit = 45;
  if (!all) { $('query').value = ''; $('edition').value = ''; using = null; }
  $('results').scrollTop = 0;
  drawResults();
}
$('featured').onclick = () => filter(false);
$('all').onclick = $('edition').onchange = () => filter(true);
$('query').oninput = () => { using = null; filter(true); };
function selectedPlan(row) {
  const sample = samples.get(row.id);
  return scenario(sample ?? {id:row.id});
}
function select(row,config,autoMap = !config) {
  if (busy) return;
  loadRevision++;
  toggleLibrary(false);
  record = row;
  plan = structuredClone(config ?? selectedPlan(row));
  example = !plan.draft && samples.get(record.id);
  currentRule = plan.draft ? plan.draft.rules.find(r => r.id === row.id) : rules.get(row.id);
  profile = mapProfile(currentRule,id => plan.draft ? plan.draft.rules.find(r => r.id===id) : rules.get(id));
  lastMap = undefined;
  if (!plan.map && autoMap && (preferMap ?? profile.spatial))
    plan.map = {board:demoBoard(example?.mapPreset)};
  original = structuredClone(plan);
  $('phase').textContent = example?.subtitle ?? eventText(row.event);
  $('partial').hidden = !row.partial;
  $('title').textContent = row.title;
  $('description').textContent = example?.description ?? (row.streak ?
    'Cambia l’attacco precedente e osserva se la serie continua.' :
    'Scegli gli esiti durante la prova. Le schede di gioco restano invariate.');
  $('program').open = false;
  $('programId').textContent = 'Mostra il programma completo';
  $('programBody').replaceChildren(node('pre',pretty(currentRule)));
  if (row.profiles?.length) $('programBody').append(disclosure('Profili associati · ' + row.profiles.length,
    row.profiles.map(p => [p.identifier,p.edition,p.group,p.status].filter(Boolean).join(' · ')).join('\n')));
  if (row.partial) $('programBody').prepend(node('p','La prova copre solo i passaggi disponibili per questa capacità.'));
  main.scrollTop = 0;
  $('inspector').scrollTop = 0;
  notify();
  drawResults();
  drawControls();
  setup();
}
const hint = {
  guided:'Decidi come agire e scegli il risultato dei tiri.',
  step:'Conferma ogni passaggio e osserva cosa cambia.',
  auto:'Usa gli esiti già pronti. Ti chiede solo ciò che manca.'
};
$('mode').onchange = () => { $('modeHint').textContent = hint[$('mode').value]; };
$('mode').onchange();
function setup() {
  events = []; question = null; report = null; saved = null;
  inspectorMode = 'setup';
  initialPanel({record,plan,rule:currentRule,edit:editPlan,refresh:setup,profile});
  syncButtons();
  drawFlow();
}
function syncButtons() {
  main.classList.toggle('is-running',busy);
  main.classList.toggle('has-report',!!report);
  $('run').hidden = busy;
  $('run').disabled = !ready;
  $('run').lastChild.textContent = !ready ? 'Caricamento…' : report ? 'Nuova prova' : 'Avvia prova';
  $('stop').hidden = !busy;
  for (const id of ['mode','reset','json','custom','import','export','openLib','openEditor','mapView','classicView']) $(id).disabled = busy;
  if (busy !== reportedBusy) {
    reportedBusy = busy;
    sendToWiki('busy',{busy});
  }
  $('library').inert = busy;
  for (const field of $('controls').querySelectorAll('input,select,textarea,button')) field.disabled = busy;
}
function drawControls() {
  const box = $('controls');
  box.replaceChildren();
  if (record.streak) {
    const label = node('label','Prima di questo attacco','full');
    const select = node('select');
    for (const [index,[name]] of presets.entries()) select.add(new Option(name,String(index)));
    const seq = plan.input.sequence ?? {};
    const preset = Object.keys(seq).every(k => k === 'previous') ?
      presets.findIndex(([,rows]) => JSON.stringify(rows) === JSON.stringify(seq.previous ?? [])) : -1;
    if (preset === -1) select.add(new Option('Sequenza personalizzata','-1'));
    select.value = String(preset);
    select.onchange = () => {
      try {
        capture();
        plan.input.sequence = {previous:structuredClone(presets[Number(select.value)][1])};
        drawControls(); setup(); notify();
      } catch (e) { select.value = String(preset); notify(e); }
    };
    label.append(select);
    box.append(label);
  }
  drawInputs(box,plan,record,example?.labels ?? {},() => { if (report) setup(); },editPlan);
}
function capture() {
  plan = structuredClone(scenario({...plan,input:readInputs($('controls'),plan)}));
}
function drawFlow() {
  const box = $('flow');
  box.replaceChildren();
  const preview = inspectorMode === 'setup';
  $('flowTitle').textContent = preview ? 'Come funziona' : 'Cosa è successo';
  drawMap();
  scene.show({rule:currentRule,events,question,report,busy,board:plan.map?.board,onFrame:table.seek});
  let items = preview ? currentRule.steps.map((s,i) => ({...s,step:i+1})) : events;
  if (!$('logic').checked) items = items.filter(e => !isInternal(e.op) && !e.skip);
  for (const item of items) box.append(timeline(item,preview ? 'next' : 'done',currentRule,$('logic').checked));
  if (question) box.append(timeline(question,'pause',currentRule,$('logic').checked));
  if (!box.childElementCount) box.append(node('p',busy ? 'Esecuzione in corso…' :
    preview ? 'Il risultato dipende dai dati di partenza.' : 'La prova non ha richiesto altre azioni.'));
}
$('logic').onchange = drawFlow;
$('reset').onclick = () => select(record,original);

function modal(title,message,value,apply,entry) {
  modalAction = apply;
  $('dlgTitle').textContent = title;
  $('explain').textContent = message;
  $('source').value = pretty(value);
  $('dlgError').textContent = '';
  $('entryLabel').hidden = !entry;
  $('entry').value = entry ?? '';
  $('modal').showModal();
}
$('close').onclick = () => $('modal').close();
$('format').onclick = () => {
  try { $('source').value = pretty(JSON.parse($('source').value)); $('dlgError').textContent = ''; }
  catch { $('dlgError').textContent = 'JSON non valido.'; }
};
$('save').onclick = () => {
  try {
    if ($('source').value.length > LIMITS.characters) throw Error('Dati troppo grandi.');
    modalAction(JSON.parse($('source').value));
    $('modal').close();
  } catch (e) { $('dlgError').textContent = e.message; }
};
function editPlan() {
  try {
    capture();
    const {input,replies,iterations} = plan;
    modal('Dati dello scenario','Le risposte sono elenchi in ordine di chiamata. Ogni iterazione riceve un elenco di destinatari.',
      {input,replies,iterations},value => {
        if (!value || !Object.hasOwn(value,'input')) throw Error('Indica almeno il campo input.');
        const changed = scenario({id:plan.id,draft:plan.draft,map:plan.map,input:value.input,replies:value.replies,iterations:value.iterations});
        select(record,changed);
      });
  } catch (e) { notify(e); }
}
$('json').onclick = editPlan;
function openExample(sample) {
  loadPlan(scenario({id:sample.entry,draft:sample.manifest,...sample.trial}),sample.title,true);
}
function loadExtension(op) {
  if (!catalog.extensions.includes(op)) return false;
  const sample = localExamples.find(p => p.manifest.rules.some(rule => rule.steps.some(s => s.op === op)));
  if (!sample) return false;
  using = null;
  $('query').value = '';
  openExample(sample);
  return true;
}
function loadPlan(config,title,autoMap = false) {
  const {id,draft} = config;
  let row;
  if (draft) {
    const checked = checkManifest(draft);
    const info = checked.describe(id);
    row = {id,title:typeof title === 'string' && title.trim() ? title : id,
      subtitle:'Bozza locale',event:info.on,inputs:info.inputs,streak:info.ports.includes('counter.streak')};
  } else row = library.get(id);
  if (!row) throw Error('Programma assente nel catalogo locale.');
  select(row,config,autoMap);
}
if (wiki) {
  $('openEditor').onclick = () => {
    if (busy) return;
    try {
      capture();
      sendToWiki('open-editor',{id:plan.id,scenario:saved ?? plan,title:record.title});
    } catch (e) { notify('Verifica i dati iniziali. ' + e.message); }
  };
  window.addEventListener('message',event => {
    if (event.source !== wiki || event.origin !== location.origin) return;
    const request = event.data;
    if (!['khuzoe:simulate','khuzoe:lookup'].includes(request?.type)) return;
    try {
      if (busy) throw Error('Concludi o interrompi la prova in corso prima di cambiare programma.');
      if ($('modal').open) throw Error('Applica o chiudi la modifica JSON nel simulatore prima di cambiare programma.');
      if (request.type === 'khuzoe:simulate') {
        const config = readScenario(request.scenario);
        loadPlan(config,request.title,true);
        sendToWiki('sim-loaded',{id:config.id});
      } else {
        const op = request.op;
        if (!blockIds.has(op)) throw Error('Blocco assente dal catalogo.');
        if (loadExtension(op)) return;
        const row = library.search(op,{using:op,limit:1})[0];
        if (!row) throw Error('Nessun programma usa il blocco ' + op + '.');
        using = op;
        $('query').value = op;
        $('edition').value = '';
        all = true;
        limit = 45;
        $('results').scrollTop = 0;
        select(row);
        if (matchMedia('(max-width:1040px)').matches) toggleLibrary(true);
      }
    } catch (e) { sendToWiki('sim-error',{message:e.message}); }
  });
}
$('custom').onclick = () => {
  const draft = plan.draft ?? {version:1,rules:[{id:'prova',on:'use',steps:[
    {op:'dice.roll',args:{formula:'2d6'},as:'danno'},
    {op:'return',args:{value:{$ref:'danno'}}}
  ]}]};
  modal('Prova una bozza','Incolla un manifesto di massimo ' + LIMITS.draftRules + ' regole, incluse le dipendenze. I dati restano locali.',
    draft,source => {
      const id = $('entry').value.trim();
      loadPlan(scenario({id,draft:source,...(plan.draft && plan.id === id ?
        {input:plan.input,replies:plan.replies,iterations:plan.iterations,map:plan.map} : {})}));
    },plan.draft ? plan.id : 'prova');
};
function download(text,data) {
  const blob = new Blob([pretty(data)],{type:'application/json'});
  const a = node('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'khuzoe-' + text + '-' + plan.id + '.json';
  document.body.append(a);
  a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href),30000);
}
$('export').onclick = () => {
  try { capture(); download('scenario',saved ?? plan); } catch (e) { notify(e); }
};
$('import').onclick = () => $('file').click();
$('file').onchange = async () => {
  const file = $('file').files[0];
  const revision = ++loadRevision;
  $('file').value = '';
  if (!file) return;
  try {
    if (file.size > 4*LIMITS.characters) throw Error('Il file è troppo grande.');
    const data = JSON.parse(await file.text());
    if (busy || revision !== loadRevision) return;
    loadPlan(readScenario(data.scenario ?? data));
  } catch (e) { notify('Importazione non riuscita. ' + e.message); }
};

function watchdog() {
  clearTimeout(timeout);
  timeout = setTimeout(() => {
    end({status:'error',error:'Tempo massimo superato. Riduci lo scenario e riprova.'});
    startWorker();
  },15000);
}
function startWorker() {
  runner?.terminate();
  ready = false;
  syncButtons();
  const url = URL.createObjectURL(new Blob([workerText],{type:'text/javascript'}));
  try { runner = new Worker(url); } finally { URL.revokeObjectURL(url); }
  runner.onerror = e => {
    clearTimeout(timeout);
    ready = false;
    const message = 'Avvio del motore non riuscito. ' + (e.message ?? '');
    sendToWiki('sim-error',{message});
    if (busy) end({status:'error',error:message}); else notify(message);
    syncButtons();
  };
  runner.onmessage = ({data}) => {
    if (data.type === 'ready') { ready = true; syncButtons(); sendToWiki('sim-ready'); }
    else if (data.type === 'event') { events.push(data.event); }
    else if (data.type === 'prompt') {
      clearTimeout(timeout);
      question = data.question;
      const panel = question.kind === 'area-roll' ? areaAnswer : questionPanel;
      panel(question,value => {
        const points = plan.map && question.op === 'reaction.offer' ? table.points() : undefined;
        runner.postMessage({type:'answer',key:data.key,value,points});
        watchdog();
      },plan.draft ? plan.draft.rules.find(r => r.id === question.program) : rules.get(question.program));
      $('inspector').scrollTop = 0;
      drawFlow();
      if (matchMedia('(max-width:740px)').matches) main.scrollTop = 0;
    } else if (data.type === 'invalid') {
      clearTimeout(timeout);
      $('answerError').textContent = data.message;
      for (const b of $('inspector').querySelectorAll('button')) b.disabled = false;
    } else if (data.type === 'end') end(data.report);
    else if (data.type === 'failed') {
      if (busy) end({status:'error',error:data.message});
      else { notify(data.message); sendToWiki('sim-error',{message:data.message}); }
    }
  };
  runner.postMessage({type:'init',manifest:data.manifest});
}
function end(result) {
  clearTimeout(timeout);
  report = result; busy = false; question = null; inspectorMode = 'end';
  if (result.status === 'done') {
    try { saved = scenario({...plan,...result.answers}); }
    catch (e) { saved = null; notify('Impossibile salvare la ripetizione. ' + e.message); }
  }
  syncButtons();
  drawFlow();
  $('inspector').scrollTop = 0;
  finishPanel({report,events,replay:saved ? () => start(saved,'auto') : null,reset:setup,
    save:() => download('traccia',{scenario:saved ?? plan,report,events})});
  const missing = record.inputs.filter(path => {
    let node = plan.input;
    for (const key of path.split('.').slice(1)) {
      if (!node || typeof node !== 'object' || !Object.hasOwn(node,key)) return true;
      node = node[key];
    }
    return false;
  });
  if (missing.length) {
    $('inspector').append(node('p','Dati non specificati · ' + missing.map(inputText).join(', '),'foot'));
  }
}
function start(config,mode) {
  if (busy || !ready || !config) return;
  if (config.map && !profile.multi) {
    const count = affected(config.map.board).length;
    if (count > 1 || (profile.needsOne && !count)) {
      notify('Per questa prova scegli un solo bersaglio. Puoi cambiare la forma dell’area o selezionarlo a mano.');
      return;
    }
  }
  loadRevision++;
  events = []; saved = null; report = null; question = null;
  busy = true; inspectorMode = 'run'; main.scrollTop = 0;
  notify(); syncButtons(); drawFlow();
  waitingPanel('Esecuzione…');
  runner.postMessage({type:'run',plan:config,mode});
  watchdog();
}
$('run').onclick = () => {
  try { capture(); start(plan,$('mode').value); }
  catch (e) { notify('Verifica i dati iniziali. ' + e.message); }
};
$('stop').onclick = () => {
  runner.postMessage({type:'stop'});
  waitingPanel('Interruzione…');
  watchdog();
};
if (using) { all = true; $('query').value = using; }
if (!loadExtension(using)) select((using && library.search(using,{using,limit:1})[0]) ||
  library.get(examples.find(e => e.id===mapLink)?.id ?? examples[0].id));
try { startWorker(); } catch (e) { notify(e); sendToWiki('sim-error',{message:e.message}); }
