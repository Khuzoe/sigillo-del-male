import { compile } from './runtime/core.mjs';
import { operation, parameter, signature } from './catalog.mjs';

// Stessa frontiera JSON del motore anche quando l'editor verifica un singolo campo.
// Non leggiamo proprietà dell'input prima di aver escluso gli accessori.
const identity = compile([{id:'copy',on:'copy',steps:[{op:'return',args:{value:{$ref:'input'}}}]}]);
function json(value) {
  if (value === undefined) throw new TypeError('Valore JSON richiesto');
  return identity.runSync('copy', value);
}
export function requireThat(ok, where, reason) {
  if (!ok) throw new TypeError(where + ' · ' + reason);
}
export function typeOf(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (Number.isInteger(value)) return 'integer';
  return typeof value;
}
export function accepts(types, actual) {
  return types.includes(actual) || (actual === 'integer' && types.includes('number'));
}
export function checkValue(spec, value, where) {
  const actual = typeOf(value);
  requireThat(accepts(spec.types,actual), where, 'atteso ' + spec.types.join(' o ') + ', ricevuto ' + actual);
  if (spec.enum) requireThat(spec.enum.includes(value),where,'valore non ammesso');
  if (typeof value === 'number') {
    if (spec.minimum !== undefined) requireThat(value >= spec.minimum,where,'minimo ' + spec.minimum);
    if (spec.maximum !== undefined) requireThat(value <= spec.maximum,where,'massimo ' + spec.maximum);
    if (spec.exclusiveMinimum !== undefined)
      requireThat(value > spec.exclusiveMinimum,where,'deve superare ' + spec.exclusiveMinimum);
  }
  if (typeof value === 'string') {
    if (spec.minLength) requireThat(value.length >= spec.minLength, where, 'testo mancante');
    if (spec.pattern) requireThat(new RegExp(spec.pattern).test(value), where, 'formato non valido');
    if (spec.format === 'program-id')
      requireThat(/^[a-z][A-Za-z0-9._-]{0,159}$/.test(value) &&
        value.split('.').every(k => k && !['__proto__','prototype','constructor'].includes(k)), where, 'id programma non valido');
  }
  checkStructure(spec,value,where,checkValue);
}
export function checkStructure(spec,value,where,visit) {
  if (Array.isArray(value)) {
    if (spec.minItems) requireThat(value.length >= spec.minItems,where,'elenco incompleto');
    if (spec.items) value.forEach((v,i) => visit(spec.items,v,where + '[' + i + ']'));
  }
  if (spec.properties && typeOf(value) === 'object') {
    if (spec.additionalProperties === false)
      requireThat(Object.keys(value).every(k => Object.hasOwn(spec.properties,k)),where,'campo non previsto');
    if (spec.exactlyOne)
      requireThat(spec.exactlyOne.filter(k => Object.hasOwn(value,k)).length === 1,where,'alternative incompatibili');
    for (const [key,child] of Object.entries(spec.properties)) {
      if (spec.optional?.includes(key) && !Object.hasOwn(value,key)) continue;
      requireThat(Object.hasOwn(value,key),where,'campo mancante · ' + key);
      visit(child,value[key],where + '.' + key);
    }
  }
}
export function checkRelations(id, args) {
  if (id === 'number.request' && args.minimum !== undefined && args.maximum !== undefined)
    requireThat(args.minimum <= args.maximum,id,'minimo superiore al massimo');
  if (id === 'choice.index' && args.indices && args.labels)
    requireThat(args.indices.every(i => i < args.labels.length),id,'indice fuori elenco');
}
function resolve(id, args) {
  const entry = operation(id);
  const values = json(args);
  requireThat(typeOf(values) === 'object', id, 'argomenti non validi');
  const variant = signature(entry,values);
  for (const [k,v] of Object.entries(values)) checkValue(parameter(entry,variant,k),v,id + '.' + k);
  checkRelations(id,values);
  return { values, variant, entry };
}
export function validateArgs(id, args = {}) {
  return resolve(id,args).values;
}
export function validateResult(id, args, result) {
  const { values, variant, entry } = resolve(id,args);
  const allowed = variant.returns ?? entry.returns;
  // Con "as" il motore traduce undefined in null, per esempio alla chiusura di un menu.
  if (result === undefined && allowed.includes('void')) return undefined;
  const value = result === undefined ? null : json(result);
  checkValue({types:allowed,enum:variant.resultEnum},value,id + '.result');
  if (value === null) return null;
  switch (variant.resultRule) {
    case 'distance': {
      const distance = Number.isFinite(value.feet) && value.feet >= 0 && !Object.hasOwn(value,'dice');
      const count = Number.isInteger(value.dice) && value.dice >= -1 && value.dice <= values.maximum
        && !Object.hasOwn(value,'feet') && (value.dice === -1 ? value.skip === true : !value.skip);
      requireThat(distance || count,id,'distanza o conteggio di dadi non valido');
      break;
    }
    case 'index':
      requireThat(values.indices ? values.indices.includes(value) : value >= 0 && value < values.labels.length,
        id, 'indice non selezionabile');
      break;
    case 'choice':
      requireThat(values.choices.includes(value),id,'opzione non prevista');
      break;
    case 'range':
      requireThat(value >= values.minimum && (values.maximum === undefined || value <= values.maximum),
        id,'risultato fuori intervallo');
      break;
    case 'slot':
      requireThat(values.slots.some(row => row.slot === value),id,'slot non offerto');
      break;
    case 'limited':
      requireThat(typeof value.limited === 'boolean',id,'manca il flag limited');
      break;
  }
  return value;
}
