import { inputText,termText } from '../game-text.mjs';
import { node,button } from './view.mjs';

const selectors = {
  kind:[['save','attack','check','skill'],['undead','humanoid','construct','beast']],
  style:[['mobile','defensive','slashing']],
  type:[['acid','bludgeoning','cold','fire','force','lightning','necrotic','piercing','poison','psychic','radiant','slashing','thunder']],
  ability:[['str','dex','con','int','wis','cha']]
};
const boolKeys = new Set('hit critical success held paid free ready active master thrown melee rolled inCombat ownTurn assigned explicit playerOwned concentration immune'.split(' '));
const numericKeys = new Set('level damage bonus dc hits remaining amount modifier uses proficiency intelligence feet speed hp total targetCount distance dice count sides'.split(' '));

function options(entries,initial) {
  const box = node('select');
  for (const [k,v] of entries) box.add(new Option(v,k));
  box.value = initial;
  return box;
}

export function drawInputs(box,plan,record,labels,onChange,edit) {
  const keys = new Set(Object.keys(plan.input));
  const nested = new Set();
  for (const path of record.inputs) {
    const [,root,sub] = path.split('.');
    if (!root || ['constructor','prototype','__proto__'].includes(root)) continue;
    if (sub) nested.add(root);
    keys.add(root);
  }
  let complex = 0, visible = 0;
  for (const key of keys) {
    if (record.streak && key === 'sequence') continue;
    const value = Object.hasOwn(plan.input,key) ? plan.input[key] : undefined;
    const initial = value === undefined;
    const name = Object.hasOwn(labels,key) ? labels[key] : inputText(key);
    const label = node('label',name);
    let field, type = typeof value;
    const values = Object.hasOwn(selectors,key) ? selectors[key].find(list => list.includes(value)) : null;
    if (values) {
      field = options(values.map(item => [item,termText(item)]),value);
    } else if (type === 'boolean' || (initial && boolKeys.has(key))) {
      field = options([...(initial ? [['','Da definire']] : []),['true','Sì'],['false','No']],initial ? '' : String(value));
      type = 'boolean';
    } else if (Array.isArray(value) && value.every(item => typeof item === 'string' && !item.includes(',') && item.trim() === item && item)) {
      field = node('input');
      field.value = value.join(', ');
      field.placeholder = 'Separa i nomi con una virgola';
      type = 'list';
    } else if (type === 'object' || (initial && nested.has(key)) || visible >= 20) {
      complex++;
      continue;
    } else {
      field = node('input');
      if (type === 'number' || (initial && numericKeys.has(key))) {
        field.type = 'number'; field.step = 'any'; type = 'number';
      }
      field.value = initial ? '' : String(value);
      if (initial) field.placeholder = 'Da definire';
    }
    field.dataset.key = key;
    field.dataset.type = type;
    if (initial) field.dataset.optional = '1';
    field.oninput = onChange;
    label.append(field);
    box.append(label);
    visible++;
  }
  if (complex) box.append(button('Modifica dati complessi (' + complex + ')',edit,'bare full','edit'));
}

export function readInputs(box,plan) {
  const input = structuredClone(plan.input);
  for (const field of box.querySelectorAll('[data-key]')) {
    const {key,type,optional} = field.dataset;
    const raw = field.value;
    if (!raw && optional) { delete input[key]; continue; }
    let value = raw;
    if (type === 'number') {
      if (!Number.isFinite(field.valueAsNumber)) throw Error('Inserisci un numero per ' + inputText(key));
      value = field.valueAsNumber;
    } else if (type === 'boolean') value = raw === 'true';
    else if (type === 'list') value = raw.split(',').map(s => s.trim()).filter(Boolean);
    else if (type === 'undefined' && raw.trim()) {
      if (/^-?\d+(?:\.\d+)?$/.test(raw.trim())) value = Number(raw);
      else if (/^(?:true|sì|si|false|no)$/i.test(raw.trim())) value = /^(?:true|sì|si)$/i.test(raw.trim());
    }
    Object.defineProperty(input,key,{value,enumerable:true,configurable:true,writable:true});
  }
  return input;
}
