import { catalog } from '../index.mjs';
import { conditionText, eventText, stepText } from '../game-text.mjs';

const blocks = new Map([...catalog.operations, ...catalog.instructions].map(item => [item.id,item]));
const operators = new Map(catalog.operators.map(item => [item.id,item.label]));
const symbols = new Map(Object.entries({
  eq:'=', ne:'≠', lt:'<', lte:'≤', gt:'>', gte:'≥', add:'+', sub:'−', mul:'×', div:'÷', and:'e', or:'o'
}));
const units = new Map(Object.entries({ft:'piedi',hp:'PF',s:'s',d:'giorni',ms:'ms'}));
const stepData = 'application/x-khuzoe-step';
const paletteData = 'application/x-khuzoe-block';
const paths = {
  event:'M14 2 4 14h7l-1 8L20 9h-7Z',
  read:'M2 12Q12 -3 22 12 12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  choice:'M12 21v-8L4 5m0 6V5h6M12 13l8-8h-6m6 0v6',
  roll:'M12 2 22 8 21 18 12 22 3 18 2 8ZM2 8 12 5 22 8 12 19 2 8ZM12 5 7 14H17ZM3 18l4-4M21 18l-4-4M12 19v3',
  write:'M10 3 8 9 2 11l6 2 2 7 2-7 6-2-6-2ZM19 2v5m-2.5-2.5h5M19 16v5m-2.5-2.5h5',
  control:'M2 6h4v4H2ZM18 3h4v4h-4Zm0 14h4v4h-4ZM6 8h6V5h6M12 8v11h6',
  notify:'M4 17h16l-2-3V9a6 6 0 0 0-12 0v5Zm6 4h4',
  guard:'M12 2 22 12 12 22 2 12ZM8 12l3 3 5-6',
  set:'M20 5H8L2 12l6 7h12zM9 10h7M9 14h7',
  return:'M21 4v8a3 3 0 0 1-3 3H4m5-5-5 5 5 5',
  grip:'M9 6h.1M15 6h.1M9 12h.1M15 12h.1M9 18h.1M15 18h.1',
  up:'M6 14l6-6 6 6', down:'M6 10l6 6 6-6',
  duplicate:'M9 9h12v12H9zM15 6V3H3v12h3',
  remove:'M3 6h18M10 3h4M6 6l1 15h10l1-15M10 10v7m4-7v7',
  add:'M4 12h16M12 4v16',
  error:'M12 2 23 21H1ZM12 9v5m0 3v.1'
};

function glyph(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns,'svg');
  const path = document.createElementNS(ns,'path');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('aria-hidden','true');
  svg.setAttribute('fill','none');
  svg.setAttribute('stroke','currentColor');
  svg.setAttribute('stroke-width',name === 'grip' ? '3' : '1.7');
  svg.setAttribute('stroke-linecap','round');
  svg.setAttribute('stroke-linejoin','round');
  path.setAttribute('d',Object.hasOwn(paths,name) ? paths[name] : paths.control);
  svg.append(path);
  return svg;
}

const clip = (value,max = 120) => value.length > max ? value.slice(0,max-1) + '…' : value;
const object = value => value !== null && typeof value === 'object';

// Un'anteprima leggibile, senza valutare espressioni o creare nuovi riferimenti.
function describe(value, bindings, depth = 0) {
  if (depth > 4) return '…';
  if (value === undefined) return 'da definire';
  if (value === null) return 'nessun valore';
  if (typeof value === 'boolean') return value ? 'vero' : 'falso';
  if (typeof value === 'string') return '“' + clip(value,64) + '”';
  if (!object(value)) return String(value);
  const next = entry => describe(entry,bindings,depth + 1);
  if (Array.isArray(value)) {
    const list = value.slice(0,4).map(next);
    if (value.length > 4) list.push('…');
    return '[' + list.join(', ') + ']';
  }
  if (typeof value.$ref === 'string') {
    const root = value.$ref.split('.')[0];
    const origin = bindings.get(root);
    return (origin == null ? '' : '#' + (origin + 1) + ' ') + clip(value.$ref,72);
  }
  if (typeof value.$calc === 'string') {
    const { $calc:op } = value;
    const args = Array.isArray(value.args) ? value.args : [];
    const parts = args.slice(0,4).map(next);
    if (args.length > 4) parts.push('…');
    if (symbols.has(op) && parts.length > 1) {
      const phrase = parts.join(' ' + symbols.get(op) + ' ');
      return clip(depth ? '(' + phrase + ')' : phrase,180);
    }
    if (op === 'not' && parts.length) return 'non ' + parts[0];
    if (op === 'includes' && parts.length === 2) return parts[1] + ' in ' + parts[0];
    if (op === 'if' && parts.length === 3) return 'se ' + parts[0] + ' → ' + parts[1] + ', altrimenti ' + parts[2];
    return (operators.get(op) ?? op) + '(' + parts.join(', ') + ')';
  }
  const fields = Object.keys(value);
  if (!fields.length) return '{}';
  return fields.slice(0,2).map(key => clip(key,36) + ' = ' + next(value[key])).join(', ') +
    (fields.length > 2 ? ' e altri ' + (fields.length - 2) : '');
}

function summarize(step, meta, bindings) {
  const args = object(step.args) ? step.args : {};
  if (step.op === 'guard') return describe(args.test,bindings);
  if (step.op === 'set' || step.op === 'return') return describe(args.value,bindings);
  const fields = Object.keys(args);
  const primary = ['label','prompt','formula','text','ability','amount','feet','level','program'];
  const keys = [...new Set([...primary.filter(key => Object.hasOwn(args,key)),...fields])];
  const parts = keys.slice(0,3).map(key => {
    const spec = meta?.parameters?.[key];
    const unit = units.get(spec?.unit);
    const value = describe(args[key],bindings);
    if (['label','prompt','text'].includes(key) && typeof args[key] === 'string') return value;
    if (key === 'feet' && unit && args[key] !== null) return value + ' ' + unit;
    return (spec?.label ?? key) + ' ' + value + (unit && args[key] != null ? ' ' + unit : '');
  });
  if (keys.length > 3) parts.push('+' + (keys.length-3));
  if (step.rollback) parts.push('Rimborso previsto');
  if (step.commit) parts.push('Conferma addebito');
  return parts.join(' · ');
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  node.className = 'kf-' + cls;
  if (text !== undefined) node.textContent = text;
  return node;
}
function action(cls,label,click,icon) {
  const btn = el('button',cls);
  btn.type = 'button';
  btn.setAttribute('aria-label',label);
  btn.addEventListener('click',click);
  if (icon) btn.append(glyph(icon));
  return btn;
}
function details(cls,text) {
  const node = el('span',cls,clip(text,220));
  node.title = text;
  return node;
}
function appendProblems(parent,messages) {
  for (const message of messages ?? []) {
    const problem = el('div','problem');
    problem.append(glyph('error'),el('span','message',message));
    parent.append(problem);
  }
}

export function problemText(message) {
  if (/riferimento non disponibile|risultato non disponibile/i.test(message))
    return 'Questo passaggio usa un risultato che manca. Controlla se hai spostato o eliminato un passaggio precedente.';
  if (/nome già usato|variabile/i.test(message))
    return 'Controlla il nome del risultato nelle impostazioni avanzate.';
  if (/conferma|transazione|rimborso|rollback/i.test(message))
    return 'Controlla la prenotazione della risorsa e la sua conferma nelle impostazioni avanzate.';
  if (/argoment|parametr|\.|\$/.test(message.replace(/\.$/,'')))
    return 'Controlla i valori di questo passaggio. I dettagli sono nelle impostazioni avanzate.';
  return message;
}

function sources(step,bindings) {
  const found = new Set();
  function collect(val) {
    if (!object(val)) return;
    if (typeof val.$ref === 'string') {
      const source = bindings.get(val.$ref.split('.')[0]);
      if (source !== undefined) found.add(source);
    } else for (const child of Object.values(val)) collect(child);
  }
  collect(step);
  return [...found].sort((a,b) => a-b);
}

function cardFor(step,index,count,selected,bindings,messages,onAction,rule,advanced) {
  const op = typeof step.op === 'string' ? step.op : '';
  const meta = blocks.get(op);
  const name = advanced ? meta?.label ?? (op || 'Scegli un blocco')
    : meta ? stepText(step,rule,{includeWhen:false}) : 'Scegli un blocco';
  const kind = meta?.kind ?? (meta ? op : 'control');
  const card = el('div','card');
  card.dataset.step = String(index);
  card.dataset.kind = kind;
  card.dataset.selected = String(selected);
  card.setAttribute('role','group');
  card.setAttribute('aria-label','Passaggio ' + (index + 1) + ' · ' + name);
  if (messages?.length) card.dataset.error = 'true';

  const header = el('div','header');
  const drag = el('span','grip');
  drag.title = 'Trascina per spostare il blocco';
  drag.append(glyph('grip'));
  const info = el('span','info');
  const title = el('span','heading');
  title.append(el('span','num',String(index+1).padStart(2,'0')), el('span','label',name));
  const summary = advanced && summarize(step,meta,bindings);
  if (Object.hasOwn(step,'when')) {
    const condition = el('span','when');
    const phrase = advanced ? 'Se ' + describe(step.when,bindings) : 'Solo se ' + conditionText(step.when,rule);
    condition.append(details('test',phrase),el('span','skip',advanced ? 'Altrimenti salta' : 'Altrimenti vai oltre'));
    info.append(condition);
  }
  info.append(title);
  if (summary) info.append(details('summary',summary));
  if (advanced && typeof step.as === 'string' && step.as) info.append(details('binding','→ ' + step.as));

  const select = action('select','Modifica il passaggio ' + (index+1) + ' · ' + name,() => onAction('select',{index}));
  select.setAttribute('aria-pressed',String(selected));
  if (summary) select.setAttribute('aria-description',summary);
  const emblem = el('span','emblem');
  emblem.append(glyph(kind));
  select.append(drag,emblem,info);
  header.append(select);
  const tools = el('div','tools');
  const commands = [
    ['up','Sposta su',index === 0],
    ['down','Sposta giù',index === count-1],
    ['duplicate','Duplica',count >= catalog.limits.stepsPerRule],
    ['remove','Elimina',false]
  ];
  for (const [command,label,disabled] of commands) {
    const b = action('tool',label + ' · ' + name,() => onAction(command,{index}),command);
    b.title = label;
    b.dataset.command = command;
    b.disabled = disabled;
    tools.append(b);
  }
  header.append(tools);
  card.append(header);
  if (op === 'guard') {
    const branch = el('div','branch');
    const result = advanced && Object.hasOwn(step.args ?? {},'otherwise')
      ? 'No · Restituisci ' + describe(step.args.otherwise,bindings) : 'No · Termina';
    branch.append(el('span','yes','Sì · Prosegui'),details('no',result));
    card.append(branch);
  }
  if (!advanced && selected) {
    const origins = sources(step,bindings);
    if (origins.length) {
      const links = el('div','sources');
      links.append(el('span','from',origins.length === 1 ? 'Usa il risultato di' : 'Usa i risultati di'));
      for (const source of origins) {
        const label = 'Passaggio ' + (source+1);
        const link = action('source','Vai al passaggio ' + (source+1),() => onAction('select',{index:source}),'up');
        link.title = stepText(rule.steps[source],rule);
        link.append(el('span','origin',label));
        links.append(link);
      }
      card.append(links);
    }
  }
  appendProblems(card,messages);
  return card;
}

// Il drop usa intervalli fra le schede. L'indice inviato per "move" è già
// corretto per la rimozione dell'originale, anche scendendo di più posizioni.
export function renderFlow({rule,selected = -1,errors = [],onAction,advanced = false}) {
  const flow = el('div','flow');
  flow.dataset.mode = advanced ? 'advanced' : 'game';
  const steps = Array.isArray(rule?.steps) ? rule.steps : [];
  const count = steps.length;
  const full = count >= catalog.limits.stepsPerRule;
  const messages = new Map();
  for (const {index,message} of errors) {
    const key = Number.isInteger(index) && index >= 0 && index < count ? index : -1;
    if (!messages.has(key)) messages.set(key,[]);
    messages.get(key).push(advanced ? message : problemText(message));
  }
  const trigger = action('event','Modifica evento iniziale',() => onAction('event'),'event');
  trigger.dataset.flowEvent = '';
  trigger.setAttribute('aria-pressed',String(selected === -1));
  if (advanced) trigger.append(el('span','trigger-label','Evento'));
  trigger.append(el('span','trigger-name',rule?.on ? (advanced ? rule.on : eventText(rule.on)) : 'Scegli un evento'));
  flow.append(trigger);
  appendProblems(flow,messages.get(-1));
  const slots = [];
  let active;
  function highlight(slot) {
    if (active === slot) return;
    if (active) delete active.dataset.active;
    active = slot;
    if (active) active.dataset.active = 'true';
  }
  function handleDrop(node,position) {
    const slotIndex = e => typeof position === 'function' ? position(e) : position;
    node.addEventListener('dragover',e => {
      const types = Array.from(e.dataTransfer?.types ?? []);
      const move = types.includes(stepData);
      if (!move && (!types.includes(paletteData) || full)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = move ? 'move' : 'copy';
      highlight(slots[slotIndex(e)]);
    });
    node.addEventListener('drop',e => {
      const transfer = e.dataTransfer;
      if (!transfer) return;
      const source = transfer.getData(stepData);
      const id = transfer.getData(paletteData);
      const index = slotIndex(e);
      highlight(null);
      if (!source && !id) return;
      e.preventDefault();
      if (source !== '') {
        const from = Number(source);
        if (!Number.isInteger(from) || from < 0 || from >= count) return;
        const to = index - Number(from < index);
        if (to !== from) onAction('move',{index:from,to});
      } else if (blocks.has(id) && !full) onAction('add',{id,index});
    });
  }
  function gap(index) {
    const last = index === count;
    const empty = count === 0;
    const label = empty ? (advanced ? 'Scegli il primo blocco' : 'Scegli il primo passaggio')
      : last ? (advanced ? 'Aggiungi blocco' : 'Aggiungi un passaggio') : 'Inserisci prima del passaggio ' + (index+1);
    const slot = el('div','gap');
    const button = action('insert',label,() => onAction('insert',{index}),'add');
    button.disabled = full;
    button.title = full ? 'Numero massimo di passaggi raggiunto' : label;
    if (last) {
      slot.dataset.end = empty ? 'empty' : 'last';
      button.append(el('span','add-label',full ? 'Limite di passaggi raggiunto' : label));
      if (empty) button.append(el('span','help',advanced
        ? 'Trascina qui un blocco oppure fai clic per sceglierlo.'
        : 'Aggiungi un tiro, una cura o un altro effetto. Poi scegli Prova per vedere cosa succede.'));
    }
    slot.append(button);
    slots.push(slot);
    handleDrop(slot,index);
    flow.append(slot);
  }
  handleDrop(trigger,0);
  const bindings = new Map();
  steps.forEach((value,index) => {
    gap(index);
    const step = object(value) ? value : {};
    const card = cardFor(step,index,count,index === selected,bindings,messages.get(index),onAction,rule,advanced);
    if (typeof step.as === 'string' && step.as) bindings.set(step.as,index);
    card.draggable = true;
    card.addEventListener('dragstart',e => {
      if (!e.dataTransfer || e.target.closest?.('.kf-tools')) { e.preventDefault(); return; }
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData(stepData,String(index));
      card.dataset.dragging = 'true';
    });
    card.addEventListener('dragend',() => {
      delete card.dataset.dragging;
      highlight(null);
    });
    handleDrop(card,e => {
      const {top,height} = card.getBoundingClientRect();
      return index + Number(e.clientY >= top + height/2);
    });
    flow.append(card);
  });
  gap(count);
  flow.addEventListener('dragleave',e => {
    if (!flow.contains(e.relatedTarget)) highlight(null);
  });
  return flow;
}
