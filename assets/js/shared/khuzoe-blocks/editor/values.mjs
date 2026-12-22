// Campi per espressioni del formato SDK. Ogni modifica sostituisce un solo
// valore e risale la struttura senza mutare i blocchi della libreria.
import { catalog } from '../index.mjs';
import { typeOf, accepts } from '../values.mjs';
import { compile } from '../runtime/core.mjs';
import { termText, valueText, stepText } from '../game-text.mjs';

const free = {types:['json']};
const scalarTypes = ['string','number','boolean','array','object','null'];
const typesOf = spec => spec.types?.includes('json') || !spec.types?.length ? scalarTypes : spec.types;
const names = {string:'Testo',number:'Numero',integer:'Intero',boolean:'Sì / No',null:'Nullo',
  array:'Elenco',object:'Oggetto',ref:'Collega',calc:'Calcolo',json:'JSON avanzato'};
const units = {ft:'piedi',ms:'ms',s:'secondi',d:'giorni',hp:'PF',dice:'dadi',faces:'facce',
  items:'oggetti',turns:'turni',targets:'bersagli',uses:'usi'};
const labels = {
  if:['Se','Allora','Altrimenti'],fold:['Elenco','Valore iniziale','Aggiorna il totale'],
  includes:['Elenco o testo','Contiene'],startsWith:['Testo','Prefisso'],
  div:['Dividendo','Divisore'],sub:['Primo numero','Sottrai'],not:['Condizione']
};
const operators = new Map(catalog.operators.map(op => [op.id,op]));
const forbidden = new Set(['__proto__','constructor','prototype']);
// Utilizziamo gli stessi limiti JSON del motore. I riferimenti rimangono
// semplici dati, da verificare insieme al programma quando il campo è salvato.
const copy = compile([{id:'copy',on:'copy',steps:[{op:'return',args:{value:{$ref:'input'}}}]}]);

function node(tag,text,cls) {
  const item = document.createElement(tag);
  if (cls) item.className = 'kv-' + cls;
  if (text !== undefined) item.textContent = text;
  return item;
}
function control(tag,label) {
  const item = node(tag);
  item.setAttribute('aria-label',label);
  return item;
}
function button(text,label,action) {
  const b = node('button',text,'action');
  b.type = 'button';
  b.title = label;
  b.setAttribute('aria-label',label);
  b.onclick = action;
  return b;
}
function select(label,entries,value,change) {
  const list = control('select',label);
  for (const [k,v] of entries) {
    const option = node('option',v);
    option.value = k;
    list.append(option);
  }
  list.value = value;
  list.onchange = () => change(list.value);
  return list;
}
function modeOf(value,spec) {
  if (value && typeof value === 'object') {
    if (Object.hasOwn(value,'$ref')) return 'ref';
    if (Object.hasOwn(value,'$calc')) return 'calc';
  }
  const type = typeOf(value);
  if (type === 'integer' && typesOf(spec).includes('number')) return 'number';
  return type;
}
function requiredKeys(spec) {
  return Object.keys(spec.properties ?? {}).filter(k => !spec.optional?.includes(k) || k === spec.exactlyOne?.[0]);
}
export function initialValue(spec = free, type = typesOf(spec)[0]) {
  const choices = spec.enum?.filter(v => accepts([type],typeOf(v)));
  if (choices?.length) return choices[0];
  switch (type) {
    case 'null': return null;
    case 'boolean': return true;
    case 'integer':
    case 'number': return spec.minimum ?? (spec.exclusiveMinimum !== undefined ? spec.exclusiveMinimum + 1 : 0);
    case 'array': return Array.from({length:spec.minItems ?? 0},() => initialValue(spec.items));
    case 'object': return Object.fromEntries(requiredKeys(spec).map(k => [k,initialValue(spec.properties[k])]));
    default: return '';
  }
}
function argSpec(op,i,spec) {
  if ((op.id === 'if' && i > 0) || op.id === 'coalesce') return spec;
  return {types:[op.operands[op.variadic ? 0 : i]]};
}
function calculation(id,previous,spec) {
  const op = operators.get(id);
  const length = Math.min(op.maxArgs,Math.max(op.minArgs,previous.length,op.variadic ? 2 : 1));
  const args = Array.from({length},(_,i) => {
    const expected = argSpec(op,i,spec);
    if (previous[i] !== undefined) {
      const mode = modeOf(previous[i],expected);
      if (mode === 'calc' || mode === 'ref' || accepts(typesOf(expected),mode)) return previous[i];
    }
    if ((id === 'if' && !i) || ['and','or','not'].includes(id)) return true;
    if ((id === 'div' && i) || id === 'mul') return 1;
    return initialValue(expected);
  });
  return {$calc:id,args};
}
function modeValue(mode,value,spec,refs) {
  if (mode === 'ref') return {$ref:refs[0] ?? 'input'};
  if (mode !== 'calc') return initialValue(spec,mode);
  const types = typesOf(spec);
  const id = spec.types?.includes('json') && typeof value !== 'number' ? 'eq' :
    types.includes('number') || types.includes('integer') ? 'add' : types.includes('boolean') ? 'eq' : 'if';
  return calculation(id,id === 'if' ? [true,value] : [value],spec);
}
function literal(box,label,mode,spec,value,send,issue) {
  const choices = spec.enum?.filter(v => accepts([mode],typeOf(v)));
  if (mode === 'null') {
    box.append(node('small','Nessun valore esplicito.'));
  } else if (choices?.length) {
    box.append(select(label,choices.map((v,i) => [String(i),String(v)]),String(choices.indexOf(value)),
      key => send(choices[Number(key)])));
  } else if (mode === 'boolean') {
    box.append(select(label,[['true','Sì'],['false','No']],String(value),v => send(v === 'true')));
  } else {
    const numeric = ['integer','number'].includes(mode);
    const field = control(!numeric && /[\r\n]/.test(value) ? 'textarea' : 'input',label);
    if (numeric) {
      field.type = 'number';
      field.step = mode === 'integer' ? '1' : 'any';
      if (spec.minimum !== undefined) field.min = String(spec.minimum);
      if (spec.maximum !== undefined) field.max = String(spec.maximum);
    } else {
      field.maxLength = catalog.limits.textLength;
      if (spec.minLength) field.minLength = spec.minLength;
      if (spec.pattern) field.pattern = spec.pattern;
    }
    field.value = value;
    field.onchange = () => {
      if (numeric && !Number.isFinite(field.valueAsNumber)) return issue('Inserisci un numero valido.');
      send(numeric ? field.valueAsNumber : field.value);
    };
    box.append(field);
  }
}
function reference(box,label,ref,refs,send) {
  const known = [...new Set([...refs,'input'])];
  const field = control('input','Percorso per ' + label);
  field.maxLength = catalog.syntax.$ref.maxLength;
  field.placeholder = 'input.livello';
  field.value = ref;
  const list = select('Collega ' + label,[['','Percorso personalizzato'],...known.map(v => [v,v])],
    known.includes(ref) ? ref : '',value => {
      if (value) send({$ref:value});
      else { field.hidden = false; field.focus(); field.select(); }
    });
  field.hidden = known.includes(ref);
  field.onchange = () => send({$ref:field.value.trim()});
  box.append(list,field);
}

// La vista di gioco cambia i valori familiari senza riscrivere la formula che
// li contiene. Le altre strutture restano accessibili dalla vista avanzata.
const abilities = ['str','dex','con','int','wis','cha'];
const damage = ['acid','bludgeoning','cold','fire','force','lightning','necrotic','piercing','poison','psychic','radiant','slashing','thunder'];
const statuses = ['blinded','charmed','deafened','frightened','grappled','incapacitated','invisible','paralyzed','petrified','poisoned','prone','restrained','stunned','unconscious'];
const recipientNames = new Map([
  ['self','Chi usa la capacità'],['targets','Bersagli selezionati'],
  ['hitTargets','Bersagli colpiti'],['failedSaves','Chi fallisce il tiro salvezza']
]);
const strings = new Set(['label','text','prompt','message','formula','bonus','title','messageText']);
const labelsForPlay = {
  dc:'Classe difficoltà (CD)', feet:'Distanza in piedi', seconds:'Durata in secondi',
  threshold:'Colpi consecutivi richiesti', ability:'Caratteristica', sides:'Facce del dado',
  faces:'Facce del dado', status:'Condizione', concentration:'Richiede concentrazione'
};
function playField(title) {
  const field = node('div',undefined,'field');
  field.append(node('span',title,'label'));
  return field;
}
function playLiteral(title,value,spec,change) {
  const field = playField(title);
  const body = node('div',undefined,'body');
  const warning = node('small',undefined,'error');
  warning.setAttribute('role','alert');
  literal(body,title,modeOf(value,spec),spec,value,change,message => { warning.textContent = message; });
  field.append(body,warning);
  return field;
}
function pickValue(title,options,value,change) {
  const field = playField(title);
  field.append(select(title,options,value,change));
  return field;
}
function termOptions(keys) {
  return keys.map(k => [k,termText(k)]);
}
function playFormula(title,value,spec,rule,onChange) {
  const args = value.args;
  if (!Array.isArray(args)) return;
  const conditional = value.$calc === 'if' && args.length === 3;
  const addition = value.$calc === 'add' && args.length === 2;
  const field = playField(title);
  field.append(node('div',valueText(value,rule),'cue'));
  if (conditional || addition) {
    const pair = node('div',undefined,'split');
    let editable = 0;
    for (const [i,v] of args.entries()) {
      if (typeof v !== 'number' || (conditional && !i)) continue;
      const critico = args[0]?.$ref?.endsWith?.('.critical');
      const caption = conditional
        ? (critico ? (i === 1 ? 'Con un critico' : 'Senza critico') : (i === 1 ? 'Se sì' : 'Altrimenti'))
        : (typeof args[1-i] === 'number' ? 'Valore ' + (i+1) : 'Bonus fisso');
      pair.append(playLiteral(caption,v,conditional ? spec : {types:['number']},n => {
        const next = args.slice();
        next[i] = n;
        onChange({...value,args:next});
      }));
      editable++;
    }
    if (editable) field.append(pair);
  }
  return field;
}

function amountField(rule,index,spec,value,onChange) {
  const options = [['','Un valore fisso']];
  rule.steps.slice(0,index).forEach((step,i) => {
    if (step.as && step.op === 'dice.roll')
      options.push([step.as,'Passaggio ' + (i+1) + ' · ' + stepText(step,rule,{includeWhen:false})]);
  });
  if (options.length === 1 || (value?.$ref && !options.some(([k]) => k === value.$ref))) return;
  const field = pickValue('Quantità da applicare',options,value?.$ref ?? '',source =>
    onChange(source ? {$ref:source} : Math.max(1,spec.minimum ?? 0)));
  if (typeof value === 'number') field.append(playLiteral('Quantità',value,spec,onChange));
  return field;
}

export function gameField({rule,index,op,key,spec,value,onChange}) {
  const title = Object.hasOwn(labelsForPlay,key) ? labelsForPlay[key]
    : ((key === 'count' || key === 'number') && spec.unit === 'dice') ? 'Numero di dadi'
    : spec.label || 'Valore';
  if (value?.$calc) return playFormula(title,value,spec,rule,onChange);
  if (key === 'amount' && ['damage.apply','hp.give','hp.heal','hp.temporary'].includes(op) &&
      (typeof value === 'number' || value?.$ref)) {
    const control = amountField(rule,index,spec,value,onChange);
    if (control) return control;
  }
  if (value?.$ref) {
    const field = playField(title);
    const source = rule.steps.findIndex(s => s.as === value.$ref.split('.')[0]);
    field.append(node('div',(source >= 0 ? 'Passaggio ' + (source+1) + ' · ' : '') + valueText(value,rule),'cue'));
    return field;
  }
  if (key === 'recipients' && recipientNames.has(value?.selection)) {
    return pickValue('Chi riceve l’effetto',[...recipientNames],value.selection,selection => onChange({...value,selection}));
  }
  if (key === 'changes' && Array.isArray(value) && value.length &&
      value.every(row => Array.isArray(row) && row.length === 2 && ['attacks','allSaves'].includes(row[0]) &&
        ['number','string'].includes(typeof row[1]))) {
    const group = node('div',undefined,'split');
    value.forEach(([kind,bonus],i) => group.append(playLiteral(
      kind === 'attacks' ? 'Bonus agli attacchi' : 'Bonus ai tiri salvezza',bonus,free,next =>
        onChange(value.map((row,j) => i === j ? [kind,next] : row)))));
    return group;
  }
  if (key === 'mode' && op === 'attack.roll' && ['','melee','ranged'].includes(value))
    return pickValue('Tipo di attacco',termOptions(['melee','ranged']),value,onChange);
  if (key === 'ability' && (value === '' || abilities.includes(value)))
    return pickValue(title,termOptions(abilities),value,onChange);
  if (key === 'ability' && Array.isArray(value) && !value.length && spec.types.includes('string'))
    return pickValue(title,termOptions(abilities),'',onChange);
  if (key === 'status' && (value === '' || statuses.includes(value)))
    return pickValue(title,termOptions(statuses),value,onChange);
  if (key === 'type' && (damage.includes(value) || (value === '' && op.startsWith('damage.'))))
    return pickValue('Tipo di danno',termOptions(damage),value,onChange);
  if (key === 'type' && op === 'hp.give' && ['','healing','temphp'].includes(value))
    return pickValue('Tipo di cura',termOptions(['healing','temphp']),value,onChange);
  if (typeof value === 'string' && Array.isArray(spec.enum) && spec.enum.every(v => typeof v === 'string'))
    return pickValue(title,termOptions(spec.enum),value,onChange);
  if (typeof value === 'boolean' || typeof value === 'number' || (strings.has(key) && typeof value === 'string'))
    return playLiteral(title,value,spec,onChange);
  return null;
}
function expression(box,label,spec,value,refs,send,child) {
  const op = operators.get(value.$calc);
  const menu = select('Operazione per ' + label,catalog.operators.map(o => [o.id,o.label]),value.$calc,
    id => send(calculation(id,Array.isArray(value.args) ? value.args : [],spec)));
  box.append(menu);
  if (!op || !Array.isArray(value.args)) {
    box.append(node('small','Scegli un operatore valido.','error'));
    return;
  }
  box.append(node('small',op.description));
  const args = value.args;
  const update = next => send({$calc:op.id,args:next});
  const count = Math.max(op.minArgs,args.length);
  for (let i=0;i<count && i<op.maxArgs;i++) {
    const title = labels[op.id]?.[i] ?? (count === 1 ? 'Valore' : 'Valore ' + (i+1));
    const local = op.id === 'fold' && i === 2 ? [...catalog.syntax.$ref.foldLocals,...refs] : refs;
    const element = child(title,argSpec(op,i,spec),args[i],next => {
      const copy = calculation(op.id,args,spec).args;
      const updated = Array.from({length:count},(_,index) => index < args.length ? args[index] : copy[index]);
      updated[i] = next;
      update(updated);
    },local);
    if (op.variadic && count > op.minArgs) element.append(button('Rimuovi','Rimuovi ' + title,() => update(args.filter((_,index) => index !== i))));
    box.append(element);
  }
  if (count < op.maxArgs) box.append(button('+ Valore','Aggiungi valore a ' + op.label,
    () => update([...args,initialValue(argSpec(op,count,spec))])));
}
function listEditor(box,label,spec,value,send,child) {
  value.forEach((v,i) => {
    const row = child('Elemento ' + (i+1),spec.items,v,next => send(value.map((item,k) => i === k ? next : item)));
    const shift = delta => {
      const updated = value.slice();
      [updated[i],updated[i+delta]] = [updated[i+delta],updated[i]];
      send(updated);
    };
    if (i) row.append(button('↑','Sposta su elemento ' + (i+1),() => shift(-1)));
    if (i < value.length - 1) row.append(button('↓','Sposta giù elemento ' + (i+1),() => shift(1)));
    if (value.length > (spec.minItems ?? 0))
      row.append(button('Rimuovi','Rimuovi elemento ' + (i+1),() => send(value.filter((_,k) => i !== k))));
    box.append(row);
  });
  box.append(button('+ Elemento','Aggiungi elemento a ' + label,() => send([...value,initialValue(spec.items)])));
}
function objectEditor(box,label,spec,value,send,child,issue) {
  const properties = spec.properties ?? {};
  const required = Object.keys(properties).filter(k => !spec.optional?.includes(k));
  const keys = new Set([...Object.keys(value),...required]);
  const assign = (k,next) => {
    const copy = {...value,[k]:next};
    if (spec.exactlyOne?.includes(k)) for (const other of spec.exactlyOne) if (other !== k) delete copy[other];
    send(copy);
  };
  for (const k of keys) {
    const p = Object.hasOwn(properties,k) ? properties[k] : free;
    const element = child(p.label ?? k,p,Object.hasOwn(value,k) ? value[k] : undefined,next => assign(k,next));
    if (!required.includes(k)) element.append(button('Rimuovi','Rimuovi ' + k,() => {
      const copy = {...value}; delete copy[k]; send(copy);
    }));
    box.append(element);
  }
  const available = Object.keys(properties).filter(k => !keys.has(k));
  if (available.length) box.append(select('Aggiungi campo a ' + label,
    [['','+ Campo facoltativo'],...available.map(k => [k,properties[k].label ?? k])],'',
    k => { if (k) assign(k,initialValue(properties[k])); }));
  if (spec.additionalProperties === false) {
    if (keys.size === 0 && !available.length) box.append(node('small','Nessun campo richiesto.'));
    return;
  }
  const input = control('input','Nome del campo in ' + label);
  input.placeholder = 'Nome del campo';
  const add = () => {
    const k = input.value.trim();
    if (!k || forbidden.has(k) || k.startsWith('$')) return issue('Scegli un nome di campo valido.');
    if (keys.has(k)) return issue('Campo già presente.');
    assign(k,'');
  };
  input.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); add(); } };
  const pair = node('div',undefined,'pair');
  pair.append(input,button('+','Aggiungi campo a ' + label,add));
  box.append(pair);
}
function raw(box,label,value,send,issue) {
  const field = control('textarea','JSON di ' + label);
  field.value = JSON.stringify(value,null,2) ?? '';
  field.rows = Math.min(12,Math.max(3,field.value.split('\n').length));
  field.spellcheck = false;
  box.append(field,button('Applica JSON','Applica JSON a ' + label,() => {
    let next;
    try {
      next = copy.runSync('copy',JSON.parse(field.value,(key,item) => {
        if (key === '$ref' && typeof item !== 'string') throw TypeError('Riferimento non valido');
        if (item && typeof item === 'object' && Object.hasOwn(item,'$calc') &&
          (!operators.has(item.$calc) || !Array.isArray(item.args))) throw TypeError('Calcolo non valido');
        return item;
      }));
    } catch { issue('Verifica la sintassi JSON, i nomi dei campi e i valori numerici.'); return; }
    send(structuredClone(next));
  }));
}

export function valueEditor({label,key,spec = free,value,refs = [],onChange,depth = 0}) {
  const title = label ?? spec.label ?? key ?? 'Valore';
  const field = node('div',undefined,'field');
  const head = node('div',undefined,'head');
  const box = node('div',undefined,'body');
  const warning = node('small',undefined,'error');
  warning.setAttribute('role','alert');
  const issue = message => { warning.textContent = message; };
  const child = (label,spec,value,onChange,local = refs) =>
    valueEditor({label,spec,value,refs:local,onChange,depth:depth+1});
  const modes = [...typesOf(spec)];
  if (spec.format !== 'program-id') modes.push('ref','calc');
  modes.push('json');
  const actual = modeOf(value,spec);
  const large = value && typeof value === 'object' && (depth > 5 || Object.keys(value).length > 32);
  const missing = value === undefined;
  const current = large || !modes.includes(actual) ? 'json' : actual;
  const labelNode = node('span',title,'label');
  if (spec.unit) labelNode.append(node('small',units[spec.unit] ?? spec.unit));
  const options = modes.map(k => [k,names[k]]);
  if (missing) options.unshift(['','Scegli…']);
  const mode = select('Tipo di ' + title,options,missing ? '' : current,next => {
    if (!next) return;
    if (next === 'json' || next === actual) render(next);
    else onChange(modeValue(next,value,spec,refs));
  });
  head.append(labelNode,mode);
  field.append(head,box,warning);
  function render(next) {
    warning.textContent = '';
    box.replaceChildren();
    if (next === 'json') raw(box,title,value,onChange,issue);
    else if (next === 'ref') reference(box,title,value.$ref,refs,onChange);
    else if (next === 'calc') expression(box,title,spec,value,refs,onChange,child);
    else if (next === 'array') listEditor(box,title,spec,value,onChange,child);
    else if (next === 'object') objectEditor(box,title,spec,value,onChange,child,issue);
    else literal(box,title,next,spec,value,onChange,issue);
  }
  if (!missing) render(current);
  if (!modes.includes(actual) && !missing) issue('Il tipo del valore non corrisponde al parametro.');
  return field;
}
