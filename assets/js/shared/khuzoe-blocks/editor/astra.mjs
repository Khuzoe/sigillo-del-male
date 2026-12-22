import {btn,node} from './inspector.mjs';
import {findExamples} from './astra-examples.mjs';
import {makeRequest,previewFor,INSTRUCTION_MAX,MAX_BODY,legacyRequest} from './astra-contract.mjs';
import {renderAstraDiff} from './astra-diff.mjs';
import {eventText,stepText} from '../game-text.mjs';

const examples = {
  create:[
    ['Cura','All’uso, tira 2d8 + 3 e cura il bersaglio di altrettanti punti ferita. Se il tiro è annullato, fermati.'],
    ['Reazione','Come Flash of Genius, offri al possessore una reazione quando un alleato entro 30 piedi effettua un tiro salvezza. Aggiungi +3 se accetta e consuma un uso.'],
    ['Danno','All’uso infliggi 3d6 danni da fuoco al bersaglio. Un tiro salvezza su Destrezza con CD 14 dimezza il danno.']
  ],
  edit:[
    ['Cambia un valore','Nel passaggio selezionato cambia il bonus fisso a +5. Mantieni gli altri passaggi.'],
    ['Aggiungi conferma','Chiedi conferma a chi usa la capacità. Se rinuncia, fermati senza spendere risorse.']
  ]
};
export async function askAstra(app,request,signal) {
  const token = app.auth?.getToken?.();
  if (!token) throw Error('Accedi alla wiki con un account che può modificare questa campagna.');
  const url = app.urls.api('api/ai/automations');
  const deadline=AbortSignal.any([signal,AbortSignal.timeout(125000)]);
  async function send(input) {
    const body=JSON.stringify(input);
    if (new TextEncoder().encode(body).length > MAX_BODY) throw Error('Richiesta troppo grande. Prova con un’automazione più breve.');
    try {
      const response = await fetch(url,{method:'POST',cache:'no-store',redirect:'error',
        headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},signal:deadline,body});
      return {response,data:await response.json().catch(() => null)};
    } catch (e) {
      throw Error(e.name === 'TimeoutError' ? 'Tempo di attesa esaurito. Non è stato avviato un altro tentativo.' :
        'Astra non è raggiungibile. Controlla la connessione.');
    }
  }
  let {response,data}=await send(request);
  // Solo il rifiuto del formato precedente avviene certamente PRIMA della
  // generazione. Nessun altro stato (incluse quote e timeout) permette retry.
  if (request.npc && response.status===400 && data?.ok===false && !deadline.aborted &&
      data.error==='Richiesta non valida. Controlla la descrizione e il programma selezionato.') {
    const previous=legacyRequest(request);
    if (!previous) throw Error('Worker incompatibile con questa revisione assistita. Aggiorna il Worker.');
    ({response,data}=await send(previous));
    if (response.ok && data?.ok) data.legacyNpc=true;
  }
  if (response.status === 401) throw Error('Sessione scaduta. Accedi alla wiki e riprova.');
  if (response.status === 404 || response.status === 405 || (response.ok && !data))
    throw Error('Astra per le automazioni non è disponibile su questo server.');
  if (!response.ok || !data?.ok) throw Error(data?.error || 'Astra non è disponibile. La bozza è invariata.');
  return data;
}

export function mountAstra({$,app,scope,current,simulate,apply,loadArchive,ask=askAstra}) {
  const dialog = $('assistant'), launch = $('astra'), el = key => $('astra-'+key);
  const area = el('text'), result = el('result'), status = el('status');
  const drafts = {create:'',edit:''};
  let mode = 'create', base, preview, previousText = '', pending, trial;
  const proposal = () => !!preview?.project;
  const stale = () => base && (current().project !== base.project || current().rule !== base.rule);
  function message(text='',error=false) {
    status.textContent = text;
    status.classList.toggle('ka-problem',error);
  }
  function controls() {
    const busy = !!pending, has = !!preview, valid = proposal();
    launch.classList.toggle('ka-awaiting',valid);
    launch.title = valid ? 'Riapri la proposta di Astra' : 'Crea o modifica con Astra';
    el('create').disabled = el('edit').disabled = busy || has;
    el('create').setAttribute('aria-pressed',String(mode === 'create'));
    el('edit').setAttribute('aria-pressed',String(mode === 'edit'));
    el('examples').hidden = has || busy;
    el('clear').hidden = !has || busy;
    el('send').hidden = busy;
    el('send').disabled = !area.value.trim() || !!stale();
    el('send').textContent = valid ? 'Chiedi modifiche' : has ? 'Rispondi' : 'Genera proposta';
    el('send').className = valid ? 'ka-link' : 'ka-primary';
    el('stop').hidden = !busy;
    el('try').hidden = el('apply').hidden = !valid || busy;
    el('apply').disabled = el('try').disabled = !!stale();
    el('apply').textContent = mode === 'edit' ? 'Applica modifiche' : 'Crea bozza';
    area.disabled = busy;
    area.rows = has ? 2 : 4;
    el('label').textContent = valid ? 'Vuoi perfezionare la proposta?' : has ? 'Aggiungi dettagli' :
      mode === 'create' ? 'Cosa vuoi ottenere?' : 'Cosa vuoi cambiare?';
    area.placeholder = has ? 'Scrivi una precisazione per Astra…' : examples[mode][0][1];
    if (stale()) message('L’automazione è cambiata. Scarta la proposta prima di riprovare.',true);
  }
  function stop() {
    if (!pending) return;
    pending.abort(); pending = null;
    message('Attesa interrotta. La bozza è invariata.');
    controls();
  }
  function reset() {
    stop();
    base = preview = trial = null;
    previousText = drafts.create = drafts.edit = area.value = '';
    result.hidden = true;
    result.replaceChildren();
    message();
    controls();
  }
  function showTarget() {
    const {project,rule,selected,advanced} = base;
    const step = rule.steps[selected];
    const what = !step ? eventText(rule.on) : 'Passaggio '+(selected+1)+' · '+stepText(step,rule);
    el('target').textContent = mode === 'edit' ?
      [project.title,advanced ? rule.id : '',what].filter(Boolean).join(' · ') :
      'Descrivi quando si attiva, chi coinvolge e che cosa deve succedere. Potrai provare la proposta prima di salvarla.';
  }
  function configure(next) {
    if (mode !== next) {
      drafts[mode] = area.value;
      area.value = drafts[next];
    }
    mode = next;
    base = current();
    showTarget();
    el('examples').replaceChildren(...examples[mode].map(([label,prompt]) => btn(label,() => {
      area.value = prompt; controls(); area.focus();
    },'ka-suggestion')));
    el('hint').textContent = 'Astra riceve la richiesta, gli esempi del catalogo' +
      (mode === 'edit' ? ', i passaggi della parte selezionata' : '') +
      ' e l’eventuale proposta da rivedere. Le altre bozze restano nel browser.';
    message();
    controls();
  }
  function open() {
    if (!preview) configure(mode);
    else if (current().advanced !== base.advanced) {
      base = {...base,advanced:current().advanced};
      showTarget();
      display(preview);
    }
    if (!dialog.open) dialog.showModal();
    controls();
    if (!preview) area.focus();
  }
  function display({corrected,catalogReviewed}) {
    const {answer} = preview;
    result.replaceChildren();
    result.hidden = false;
    const valid = proposal();
    result.append(node('h3',valid ? (mode === 'create' ? answer.title : 'Modifiche proposte') :
      answer.status === 'question' ? 'Un dettaglio da chiarire' : 'Cosa manca per realizzarla'));
    result.append(node('p',answer.summary));
    if (catalogReviewed) result.append(node('small','Astra ha controllato anche il catalogo completo.','ka-checked'));
    if (answer.notes.length) {
      const notes = node('ul');
      notes.append(...answer.notes.map(note => node('li',note)));
      result.append(notes);
    }
    if (valid) {
      result.append(node('small',corrected ? 'Passaggi verificati dopo una correzione' : 'Passaggi verificati','ka-checked'));
      for (const [i,rule] of answer.rules.entries())
        result.append(renderAstraDiff(mode === 'edit' && i === 0 ? base.rule : null,rule,{advanced:base.advanced,part:i}));
      if (answer.trial && base.advanced) {
        const details = node('details');
        details.append(node('summary','Dati suggeriti per la prova'),node('pre',JSON.stringify(answer.trial,null,2)));
        result.append(details);
      }
      result.append(node('p',mode === 'edit' ? 'Scegli Prova per vedere l’esito prima di applicare le modifiche. I dati di prova originali resteranno nella bozza.' :
        'Scegli Prova per vedere l’esito oppure Crea bozza per salvare l’automazione in questo browser.'));
    }
    const question = node('details');
    question.append(node('summary','La tua richiesta'),node('p',previousText));
    result.append(question);
    dialog.scrollTop = 0;
  }
  async function send() {
    const instruction = area.value.trim();
    if (pending || !instruction || stale()) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal,scope.signal]);
    pending = controller;
    controls();
    message('Astra sta preparando la proposta…');
    try {
      const requestText = previousText ? previousText + '\nPrecisazione del DM · ' + instruction : instruction;
      if (requestText.length > INSTRUCTION_MAX) throw Error('La conversazione supera 4.000 caratteri. Scarta la proposta e riassumi la richiesta.');
      const rule = mode === 'edit' ? base.rule : null;
      const archive = await loadArchive().catch(() => null);
      if (signal.aborted) return;
      const examples = archive ? findExamples(archive,{instruction:requestText,rule}) : [];
      const request = makeRequest({mode,instruction:requestText,rule,selected:base.selected,
        examples,previous:preview?.answer ?? null});
      const data = await ask(app,request,signal);
      if (signal.aborted || stale()) return;
      const next = previewFor(data,request,base.project);
      preview = {...next,corrected:data.corrected,catalogReviewed:data.catalogReviewed}; trial = null;
      previousText = requestText;
      area.value = '';
      message();
      display(data);
    } catch (e) {
      if (!signal.aborted) message(e.message || 'Proposta non valida. La bozza è invariata.',true);
    } finally {
      if (pending === controller) { pending = null; controls(); }
    }
  }
  launch.disabled = false;
  launch.onclick = open;
  el('close').onclick = () => { stop(); dialog.close(); };
  dialog.addEventListener('cancel',stop);
  scope.signal.addEventListener('abort',stop,{once:true});
  el('create').onclick = () => configure('create');
  el('edit').onclick = () => configure('edit');
  el('clear').onclick = () => { reset(); configure(mode); area.focus(); };
  el('send').onclick = send;
  el('stop').onclick = stop;
  area.oninput = controls;
  area.onkeydown = event => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); send(); }
  };
  el('try').onclick = () => {
    if (!proposal() || stale() || pending) return;
    dialog.close();
    trial = preview.plan;
    simulate(trial,preview.project.title+' · Anteprima di Astra');
  };
  el('apply').onclick = () => {
    if (!proposal() || pending || stale()) return;
    try {
      apply(mode,preview.project);
      reset(); dialog.close();
    } catch (e) { message(e.message,true); }
  };
  return {reset,returnFromTrial(data) {
    if (!trial || trial.id !== data.id || JSON.stringify(data.draft) !== JSON.stringify(trial.draft)) return false;
    open();
    return true;
  }};
}
