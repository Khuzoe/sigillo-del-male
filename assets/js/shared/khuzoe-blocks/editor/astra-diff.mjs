import { catalog } from '../index.mjs';
import { eventText,stepText,valueText } from '../game-text.mjs';

const blocks = new Map([...catalog.operations,...catalog.instructions].map(item => [item.id,item]));
const operators = new Map(catalog.operators.map(item => [item.id,item.label]));
const names = {when:'Esegui se',as:'Salva in',commit:'Conferma',rollback:'Compensazione',
  test:'Condizione',otherwise:'Se falsa restituisci',value:'Valore'};
const statuses = {add:'Aggiunto',remove:'Rimosso',edit:'Modificato'};
const keyOf = value => JSON.stringify(value,(_,v) => v && typeof v === 'object' && !Array.isArray(v)
  ? Object.fromEntries(Object.keys(v).sort().map(k => [k,v[k]])) : v);

// Allinea le due sequenze privilegiando i blocchi identici anche tra operazioni ripetute.
// Inserire o togliere costa 2, correggere la stessa operazione costa 3. Al massimo 128 × 128.
export function diffSteps(before,after) {
  const stepKey = step => keyOf({args:{},...step});
  const a = before.map(stepKey), b = after.map(stepKey);
  const cost = Array.from({length:a.length+1},() => new Uint16Array(b.length+1));
  function pair(i,j) {
    if (before[i].op !== after[j].op) return Infinity;
    return cost[i+1][j+1] + (a[i] === b[j] ? 0 : 3);
  }
  for (let i=a.length;i>=0;i--) {
    for (let j=b.length;j>=0;j--) {
      if (i === a.length) cost[i][j] = (b.length-j)*2;
      else if (j === b.length) cost[i][j] = (a.length-i)*2;
      else cost[i][j] = Math.min(pair(i,j),2+cost[i+1][j],2+cost[i][j+1]);
    }
  }
  const rows = [];
  let i = 0, j = 0;
  while (i<a.length || j<b.length) {
    if (i<a.length && j<b.length && cost[i][j] === pair(i,j)) {
      rows.push({kind:a[i] === b[j] ? 'same' : 'edit',index:j,before:before[i++],after:after[j++]});
    } else if (i<a.length && cost[i][j] === 2+cost[i+1][j]) {
      rows.push({kind:'remove',index:i,before:before[i++]});
    } else rows.push({kind:'add',index:j,after:after[j++]});
  }
  return rows;
}

function el(tag,text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}
const clip = (s,n=120) => s.length <= n ? s : s.slice(0,n-1)+'…';
function show(value,depth=0) {
  if (value === undefined) return 'assente';
  if (value === null) return 'nessun valore';
  if (typeof value === 'boolean') return value ? 'vero' : 'falso';
  if (typeof value === 'string') return '“'+clip(value)+'”';
  if (typeof value !== 'object') return String(value);
  if (depth > 3) return '…';
  if (typeof value.$ref === 'string') return clip(value.$ref);
  if (typeof value.$calc === 'string' && Array.isArray(value.args)) {
    const parts = value.args.slice(0,4).map(v => show(v,depth+1));
    if (value.args.length > 4) parts.push('…');
    return clip((operators.get(value.$calc) ?? value.$calc)+'('+parts.join(', ')+')');
  }
  return clip(JSON.stringify(value));
}

function change(label,oldValue,newValue) {
  const line = el('div');
  let oldText = show(oldValue), newText = show(newValue);
  if (oldText === newText) { // Due riassunti uguali possono nascondere la modifica.
    oldText = JSON.stringify(oldValue);
    newText = JSON.stringify(newValue);
  }
  line.append(el('b',label+' '),el('del',oldText),el('span',' → '),el('ins',newText));
  return line;
}

function renderRow({kind,index,before,after},isNew) {
  const step = after ?? before, meta = blocks.get(step.op);
  const row = el('div');
  row.className = 'kad-row kad-'+kind;
  const title = el('strong',(index+1)+'. '+(meta?.label ?? step.op));
  if (statuses[kind] && !isNew) title.append(el('small',statuses[kind]));
  row.append(title);
  const label = k => meta?.parameters?.[k]?.label ?? names[k] ?? k;
  if (kind === 'edit') {
    function compare(previous,next,keys) {
      for (const key of keys) {
        if (keyOf(previous[key]) !== keyOf(next[key])) row.append(change(label(key),previous[key],next[key]));
      }
    }
    compare(before,after,['when','as','commit','rollback']);
    compare(before.args ?? {},after.args ?? {},new Set([...Object.keys(before.args ?? {}),...Object.keys(after.args ?? {})]));
  } else {
    const parts = [];
    if ('when' in step) parts.push('Se '+show(step.when));
    const args = Object.entries(step.args ?? {});
    for (const [k,v] of args.slice(0,3)) parts.push(label(k)+' '+show(v));
    if (args.length > 3) parts.push('+'+(args.length-3));
    if (step.rollback) parts.push('Compensazione '+step.rollback);
    if (step.commit) parts.push('Conferma');
    if (step.as) parts.push('→ '+step.as);
    if (parts.length) row.append(el('div',parts.join(' · ')));
  }
  const details = el('details');
  details.append(el('summary',step.op+' · Dettagli'));
  if (kind === 'edit') details.append(el('b','Prima'),el('pre',JSON.stringify(before,null,2)),el('b','Dopo'));
  details.append(el('pre',JSON.stringify(step,null,2)));
  row.append(details);
  return row;
}

function gameRow(row,before,after) {
  const {kind,index} = row;
  const box = el('div');
  box.className = 'kad-row kad-'+kind;
  const oldText = row.before && stepText(row.before,before);
  const newText = row.after && stepText(row.after,after);
  const title = el('strong',(index+1)+'. '+(newText ?? oldText));
  if (statuses[kind] && before) title.append(el('small',statuses[kind]));
  box.append(title);
  if (kind !== 'edit') return box;
  if (oldText !== newText) box.append(el('div','Prima · '+oldText));
  else {
    const from = row.before.args ?? {}, to = row.after.args ?? {};
    for (const key of new Set([...Object.keys(from),...Object.keys(to)])) {
      if (keyOf(from[key]) === keyOf(to[key])) continue;
      const oldValue = from[key] === undefined ? 'assente' : valueText(from[key],before);
      const newValue = to[key] === undefined ? 'assente' : valueText(to[key],after);
      if (oldValue === newValue) continue;
      const label = blocks.get(row.after.op)?.parameters?.[key]?.label ?? names[key] ?? 'Valore';
      box.append(el('div',label+' · '+oldValue+' → '+newValue));
    }
    if (box.children.length === 1) box.append(el('div','Sono cambiate le impostazioni di questo passaggio.'));
  }
  const more = el('details');
  more.append(el('summary','Mostra le differenze tecniche'));
  more.ontoggle = () => {
    if (more.open && more.children.length === 1) more.append(renderRow(row,false));
  };
  box.append(more);
  return box;
}

export function renderAstraDiff(before,after,{advanced=false,part=0}={}) {
  const root = el('section');
  root.className = 'ka-astra-diff';
  const rows = diffSteps(before?.steps ?? [],after.steps);
  const total = after.steps.length;
  const name = advanced ? after.id : part ? 'Ramo '+part : 'In gioco';
  root.append(el('strong',name+' · '+total+(total === 1 ? ' passaggio' : ' passaggi')));
  if (advanced && before && before.id !== after.id) root.append(change('Programma',before.id,after.id));
  if (before && before.on !== after.on) {
    if (advanced) root.append(change('Evento',before.on,after.on));
    else root.append(el('div','Prima · '+eventText(before.on)),el('div','Ora · '+eventText(after.on)));
  } else root.append(el('div',advanced ? 'Evento · '+after.on : eventText(after.on)));
  const rowFor = row => advanced ? renderRow(row,!before) : gameRow(row,before,after);
  for (let i=0;i<rows.length;) {
    if (rows[i].kind !== 'same') {
      root.append(rowFor(rows[i++]));
      continue;
    }
    const group = el('details'), start = i;
    const summary = el('summary');
    group.append(summary);
    while (rows[i]?.kind === 'same') group.append(rowFor(rows[i++]));
    const count = i-start;
    summary.textContent = count+(count === 1 ? ' passaggio invariato' : ' passaggi invariati');
    root.append(group);
  }
  return root;
}
