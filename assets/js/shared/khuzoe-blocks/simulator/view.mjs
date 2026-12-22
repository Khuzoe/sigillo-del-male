import { catalog, operation, contractFor } from '../index.mjs';
import { optionsFor, rollDice, saveUsesObject } from './choices.mjs';
import { icon } from './icons.mjs';
import { termText, blockText, resultText, stepText, valueText } from '../game-text.mjs';

export const $ = id => document.getElementById(id);
export const pretty = value => JSON.stringify(value,null,2);
export function node(tag,text,cls) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}
export function button(text,click,cls,shape) {
  const b = node('button',text,cls);
  b.type = 'button';
  b.onclick = click;
  if (shape) b.prepend(icon(shape));
  return b;
}
export function badge(name,cls='seal') {
  const el = node('span',undefined,cls);
  el.append(icon(name));
  return el;
}
export function disclosure(label,value) {
  const d = node('details');
  d.append(node('summary',label),node('pre',typeof value === 'string' ? value : pretty(value)));
  return d;
}
export function compact(v) {
  if (v === true) return 'Sì';
  if (v === false) return 'No';
  if (v === null) return 'Nessuna scelta';
  const text = typeof v === 'string' ? v : JSON.stringify(v) ?? '';
  return text.length > 52 ? text.slice(0,49) + '…' : text;
}
const builtin = new Map(catalog.instructions.map(op => [op.id,op.label]));
const title = op => builtin.get(op) ?? operation(op).label;
function choiceName(label,value) {
  return typeof value === 'string' && label === value ? termText(value) : label;
}
function matches(op,value,option) {
  if (op === 'save.roll' && value != null && option != null) {
    const passed = v => typeof v === 'boolean' ? v : v?.success ?? (typeof v?.failed === 'boolean' ? !v.failed : null);
    return passed(value) === passed(option);
  }
  if (op === 'attack.roll' && value != null && option != null)
    return value.hit === option.hit && !!value.critical === !!option.critical;
  return JSON.stringify(value) === JSON.stringify(option);
}
export function isInternal(op) { return builtin.has(op) || op === 'program.run'; }
export function timeline(item,state,rule,advanced) {
  const {op} = item;
  const kind = builtin.has(op) ? op : operation(op).kind;
  const bad = item.passed === false || (item.result === false && !['counter.streak','counter.advance'].includes(op)) ||
    item.result?.hit === false || item.result?.success === false;
  const status = item.skip ? 'skip' : bad ? 'fail' : state;
  const card = node('div',undefined,'event ' + status);
  if (!advanced) {
    const body = node('div',undefined,'event-body');
    const label = state === 'done' ? resultText(item) : stepText(item,rule);
    const text = label === 'Sì' || label === 'No' ? blockText(op) + ' · ' + label : label;
    body.append(node('span',(item.subject ? item.subject.name + ' · ' : '') + text,'event-label'));
    if (item.measured && item.subject) body.append(node('small',item.subject.distance+' piedi sulla mappa'));
    if (item.area) for (const t of item.area.outcomes) body.append(node('small',
      t.name+' · '+(t.success?'Salvezza superata':'Salvezza fallita')+' · '+t.damage+' danni'));
    if (state === 'pause') body.append(node('small','In attesa della tua scelta'));
    card.append(badge(state === 'done' && !bad ? 'check' : kind),body);
    return card;
  }
  const main = node('div');
  const label = item.refund ? 'Rimborso automatico' : title(op);
  const details = disclosure(label,item);
  main.append(details,node('small',(item.step ? item.step + ' · ' : '') + op + (item.child ? ' → ' + item.child : '')));
  card.append(badge(state === 'done' && !item.skip && !bad ? 'check' : kind),main);
  const indicator = state === 'pause' ? 'In attesa' : item.skip ? 'Saltato' :
    item.passed === false ? 'Uscita' : item.passed ? 'Verificata' :
    item.result !== undefined ? compact(item.result) : item.value !== undefined ? compact(item.value) :
    item.type === 'iteration' ? item.count + ' voci' : state === 'done' ? 'Eseguito' : '';
  if (indicator) card.append(node('span',indicator,'tag'));
  return card;
}
function datum(key,content) {
  const div = node('div',undefined,'datum');
  div.append(node('span',key),content);
  return div;
}
const inspector = () => $('inspector');
export function initialPanel({plan,rule,edit,refresh,profile}) {
  const panel = inspector();
  panel.className = '';
  panel.replaceChildren(node('div','Prima di iniziare','eyebrow'));
  panel.append(node('h3','Esiti di prova'));
  const entries = Object.entries(plan.replies).filter(([op]) => !plan.map || !profile?.hidden.includes(op));
  if (plan.map) {
    const text = profile.multi ? 'I bersagli evidenziati partecipano alla prova. Puoi cambiare forma e dimensioni dell’area.' :
      profile.spatial ? 'La distanza viene misurata dalla mappa a ogni controllo, anche dopo una reazione.' :
      'Puoi scegliere le posizioni. Questa fase non verifica la distanza e non ripete le azioni su più bersagli.';
    panel.append(node('p',text,'step-tip'));
    const help = node('details');
    help.append(node('summary','Come funziona la griglia'),
      node('p','Una casella vale 5 piedi, anche in diagonale. Le aree includono le pedine il cui centro cade nella sagoma, compreso chi agisce. Il cono e la linea partono dalla pedina dorata.'),
      node('p','Le sagome sono impostazioni di prova. Il campo è piano e libero da ostacoli. Per spostare un token puoi anche selezionarlo con Tab e usare le frecce. Con Invio scegli il bersaglio.'));
    panel.append(help);
  }
  panel.append(node('p',entries.length ? 'Cambia un esito qui o scegli durante la prova guidata.' :
    'Scegli come proseguire quando la prova si ferma per un tiro o una decisione.'));
  let total = 0;
  for (const [op,values] of entries) {
    const steps = rule.steps.filter(s => s.op === op);
    for (const [i,value] of values.entries()) {
      if (++total > 18) continue;
      const name = blockText(op) + (values.length > 1 ? ' · ' + (i+1) : '');
      const args = steps[i]?.args ?? steps[0]?.args ?? {};
      const options = optionsFor(op,args,op === 'save.roll' ? saveUsesObject(rule,(steps[i] ?? steps[0])?.as) : undefined);
      const index = options.findIndex(item => matches(op,value,item.value));
      let field;
      if (index >= 0) {
        field = node('select');
        for (const [n,row] of options.entries()) field.add(new Option(choiceName(row.label,row.value),String(n)));
        field.value = String(index);
        field.onchange = () => { values[i] = options[Number(field.value)].value; };
      } else if (typeof value === 'boolean') {
        field = button(value ? 'Sì' : 'No',() => { values[i] = !value; refresh(); },value ? 'yes' : 'no');
      } else if (typeof value === 'number' || (op === 'movement.request' && Number.isFinite(value?.feet))) {
        const feet = typeof value === 'object';
        field = node('input');
        field.type = 'number';
        field.step = 'any';
        field.value = String(feet ? value.feet : value);
        field.onchange = () => {
          if (!Number.isFinite(field.valueAsNumber)) { field.value = String(feet ? values[i].feet : values[i]); return; }
          values[i] = feet ? {...value,feet:field.valueAsNumber} : field.valueAsNumber;
        };
      } else field = button(valueText(value),edit,'bare');
      field.setAttribute('aria-label',name);
      panel.append(datum(name,field));
    }
  }
  if (total > 18) panel.append(button('Altri esiti (' + (total-18) + ')',edit,'bare'));
  panel.append(node('p','Questa prova usa solo dati locali. Non consuma risorse in partita.','foot'));
}
export function waitingPanel(text) {
  const panel = inspector();
  panel.className = '';
  panel.replaceChildren(node('div','Simulazione','eyebrow'),node('h3',text));
}
export function questionPanel(q,send,rule) {
  const panel = inspector();
  const entry = operation(q.op);
  panel.className = 'wait';
  const actor = q.args.owner === 'target' || q.op === 'save.roll' ? 'Bersaglio' :
    q.op === 'reaction.offer' ? 'Chi possiede la reazione' : q.op === 'attack.roll' ? 'Chi attacca' : 'A te la scelta';
  const ask = {
    'attack.roll':'L’attacco colpisce?', 'save.roll':'Come va il tiro salvezza?',
    'dice.roll':'Quanto hai tirato?', 'reaction.offer':'Usi la reazione?',
    'movement.request':'Quanto ti sei mosso?', 'choice.pick':'Cosa vuoi fare?',
    'range.check':'Il bersaglio è a portata?', 'token.within':'È ancora a portata?'
  };
  panel.replaceChildren(badge(q.kind === 'rows' ? 'people' : q.kind,'hero'),
    node('div',q.kind === 'rows' ? 'Destinatari' : q.subject?.name ?? actor,'eyebrow'),
    node('h3',q.needsReply && Object.hasOwn(ask,q.op) ? ask[q.op] : blockText(q.op)));
  const detail = stepText(q);
  if (detail && detail !== blockText(q.op)) panel.append(node('p',detail,'step-tip'));
  else if (entry.description && !entry.description.includes('ID ')) panel.append(node('p',entry.description));
  const result = contractFor(q.op,Object.keys(q.args));
  const answer = node('div',undefined,'answer');
  const error = node('div',undefined,'warn');
  error.id = 'answerError';
  error.setAttribute('role','alert');
  function act(value) {
    error.textContent = '';
    for (const el of panel.querySelectorAll('button')) el.disabled = true;
    send(value);
  }
  if (q.kind === 'rows') {
    const count = node('input');
    count.type = 'number'; count.min = '0'; count.max = '40'; count.step = '1';
    count.value = String(q.suggested?.length ?? 1);
    const lab = node('label','Numero di destinatari');
    lab.append(count);
    answer.append(lab,button('Conferma destinatari',() => {
      if (!count.value || !count.checkValidity()) { error.textContent = 'Scegli da 0 a 40 destinatari.'; return; }
      act(Array.from({length:count.valueAsNumber},(_,i) => q.suggested?.[i] ?? {}));
    },'suggested'));
    manual(q.suggested ?? [{}],false);
  } else if (!q.needsReply) {
    answer.append(button('Prosegui',() => act(undefined),'suggested','next'));
  } else {
    const choices = optionsFor(q.op,q.args,q.op === 'save.roll' ? saveUsesObject(rule,q.as) : undefined);
    for (const {label,value} of choices) {
      const expected = q.available && matches(q.op,value,q.suggested);
      const b = button(choiceName(label,value),() => act(value),expected ? 'suggested' : '');
      answer.append(b);
    }
    const distance = result.resultRule === 'distance';
    const numeric = result.returns.some(t => ['integer','number'].includes(t)) &&
      result.returns.every(t => ['integer','number','null'].includes(t));
    if (distance || (numeric && !choices.length)) {
      const label = node('label',distance ? 'Movimento in piedi' : 'Risultato');
      const field = node('input');
      field.type = 'number';
      if (distance) field.min = '0';
      field.step = result.returns.includes('integer') ? '1' : 'any';
      field.value = (distance ? q.suggested?.feet : q.suggested) ?? '';
      label.append(field);
      answer.append(label);
      const dice = rollDice(q.op,q.args,() => 0);
      const log = node('small');
      if (dice) answer.append(button('Tira ' + dice.formula,() => {
        const rolled = rollDice(q.op,q.args);
        field.value = rolled.value;
        log.textContent = rolled.dice.join(' + ') + (rolled.bonus ? ' · bonus ' + rolled.bonus : '') + ' = ' + rolled.value;
      },'','gem'),log);
      const submit = () => {
        if (!field.value || !field.checkValidity()) { error.textContent = 'Inserisci un numero valido.'; return; }
        act(distance ? {feet:field.valueAsNumber} : field.valueAsNumber);
      };
      field.onkeydown = e => { if (e.key === 'Enter') submit(); };
      answer.append(button('Conferma',submit,'suggested'));
      if (distance) answer.append(button('Salta per questo turno',() => act({dice:-1,skip:true})));
      if (result.returns.includes('null')) answer.append(button('Annulla scelta',() => act(null)));
    } else if (!choices.length) {
      const text = result.returns.includes('string') && result.returns.every(t => t === 'string' || t === 'null');
      if (text) {
        const field = node('input');
        field.type = 'text'; field.value = q.suggested ?? '';
        field.setAttribute('aria-label','Risposta');
        answer.append(field,button('Conferma',() => act(field.value),'suggested'));
        if (result.returns.includes('null')) answer.append(button('Salta',() => act(null)));
      } else if (q.available) answer.append(button('Usa l’esito di prova',() => act(q.suggested),'suggested'));
      else answer.append(node('p','Per questa scelta servono dati specifici della scheda. Puoi inserirli nelle opzioni avanzate.'));
      manual(q.suggested,false);
    }
    if (q.kind !== 'rows' && (choices.length || numeric || distance)) manual(q.suggested,false);
  }
  function manual(suggested,open) {
    const d = node('details');
    d.open = open;
    const field = node('textarea');
    field.spellcheck = false;
    field.rows = 4;
    field.setAttribute('aria-label','Risposta JSON');
    field.value = pretty(suggested) ?? '';
    d.append(node('summary','Opzioni avanzate'),
      field,button(q.kind === 'rows' ? 'Esegui sui destinatari' : 'Usa risposta',() => {
        try { act(JSON.parse(field.value)); } catch { error.textContent = 'Risposta JSON non valida. Inserisci il testo tra virgolette.'; }
      },'block'));
    answer.append(d);
  }
  panel.append(answer,error);
  if (q.children) panel.append(disclosure('Esiti per destinatario',q.children));
  panel.append(disclosure('Dettagli tecnici',{args:q.args,contratto:result}));
}
export function finishPanel({report,events,replay,reset,save}) {
  const panel = inspector();
  panel.className = '';
  const ended = report.status === 'done';
  const calls = events.filter(e => e.type === 'call');
  const changes = calls.filter(e => (e.kind === 'write' || e.refund || e.commit || e.op === 'roll.saveDamage') && e.op !== 'turn.mark');
  const stop = events.findLast(e => e.op === 'guard' && e.passed === false);
  panel.replaceChildren(node('div',ended ? 'Prova conclusa' : report.status === 'stopped' ? 'Prova interrotta' : 'Verifica necessaria','eyebrow'),
    node('h3',ended ? 'Al tavolo' : 'Prova sospesa'));
  if (report.error) {
    panel.append(node('p','Controlla i valori e le scelte del passaggio in cui la prova si è fermata.','warn'),
      disclosure('Dettagli dell’errore',report.error));
  }
  if (ended) {
    if (stop && !calls.some(e => e.type === 'call' && e.program === stop.program && e.step > stop.step)) {
      const previous = events.slice(0,events.lastIndexOf(stop)).findLast(e => e.type === 'call');
      panel.append(node('p',previous?.measured && previous.subject && previous.result===false ?
        previous.subject.name+' è a '+previous.subject.distance+' piedi. La portata è di '+previous.args.feet+' piedi. La prova si ferma qui.' :
        previous ? resultText(previous) + '. La sequenza si ferma qui.' :
        'Manca un requisito per proseguire.','step-tip'));
    } else if (report.value != null && typeof report.value !== 'boolean') {
      const summary = node('div',valueText(report.value),'result');
      if (changes.length && typeof report.value === 'object') {
        const more = node('details');
        more.append(node('summary','Mostra il risultato completo'),summary);
        panel.append(more);
      } else panel.append(summary);
    } else if (!changes.length) {
      panel.append(node('p',calls.length ? resultText(calls.at(-1)) :
        report.value === true ? 'Condizione soddisfatta.' : report.value === false ? 'Condizione non soddisfatta.' : 'Nessuna azione prevista.'));
    }
  }
  for (const e of changes.slice(0,15)) {
    if (e.area) {
      panel.append(node('p',e.area.outcomes.length ? 'Danni prima delle salvezze · '+e.area.total :
        'Nessun bersaglio nell’area.','step-tip'));
      for (const t of e.area.outcomes) {
        const row = node('div',undefined,'outcome area-result');
        const body = node('span',t.name);
        body.append(node('small',t.success?'Salvezza superata':'Salvezza fallita'));
        row.append(badge(t.success?'shield':'flame'),body,node('strong',t.damage+' danni'));
        panel.append(row);
      }
      continue;
    }
    const row = node('div',undefined,'outcome');
    const text = resultText(e);
    const neutral = e.op === 'counter.advance' || e.op === 'counter.streak';
    row.append(badge(e.op.includes('refund') ? 'reset' : e.result === false ? neutral ? 'next' : 'close' : 'check'),
      node('span',(e.subject ? e.subject.name + ' · ' : e.subjects?.length ?
        e.subjects.map(t => t.name).join(', ')+' · ' : '') +
        (text === 'Sì' || text === 'No' ? stepText(e) + ' · ' + text : text)));
    panel.append(row);
  }
  if (changes.length > 15) panel.append(node('p','Altre modifiche nel riepilogo dei passaggi.'));
  if (ended && (calls.length > 1 || calls[0]?.area?.outcomes.length))
    panel.append(node('p','Usa le frecce per rivedere la prova un passaggio alla volta.','foot'));
  if (ended && replay) panel.append(button('Ripeti con gli stessi esiti',replay,'block outline','reset'));
  panel.append(button('Modifica la prova',reset,'block bare','edit'));
  const details = disclosure('Dettagli tecnici',{esito:report.value,passaggi:report.steps});
  details.append(button('Scarica il resoconto JSON',save,'block bare','download'));
  panel.append(details);
}
