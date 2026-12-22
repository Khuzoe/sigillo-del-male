import { info, operations as sdkOperations } from './catalog.generated.mjs';
import { streakContract } from './streak.mjs';
import { instructions, operators, syntax, limits } from './language.mjs';

export function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}
// Le estensioni locali non cambiano l’impronta dell’esportazione SDK originale.
const extensions = [streakContract];
const operations = [...sdkOperations,...extensions];
export const catalog = freeze({ ...info, extensions:extensions.map(o => o.id),
  operations, operators, instructions, syntax, limits });
const byId = new Map(operations.map(entry => [entry.id, entry]));
if (byId.size !== operations.length) throw Error('ID duplicato nel catalogo delle operazioni.');
const normalize = text => text.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
const index = operations.map(entry => [
  entry, normalize([entry.id,entry.label,entry.description,...Object.keys(entry.parameters),
    ...Object.values(entry.parameters).map(p => p.label)].join(' '))
]);
export function search(query = '', {kind} = {}) {
  const tokens = normalize(query).trim().split(/\s+/);
  return index.filter(([entry,text]) => (!kind || kind === entry.kind) && tokens.every(t => text.includes(t)))
    .map(([entry]) => entry);
}
export function operation(id) {
  if (!byId.has(id)) throw new TypeError('Operazione sconosciuta · ' + String(id));
  return byId.get(id);
}
export function signature(entry, args) {
  const count = Object.keys(args).length;
  const variant = entry.variants.find(v => v.fields.length === count && v.fields.every(k => Object.hasOwn(args,k)));
  if (!variant) throw new TypeError(entry.id + ' · combinazione di parametri non ammessa (' + Object.keys(args).join(', ') + ')');
  return variant;
}
export function parameter(entry, variant, key) {
  const override = variant.parameters?.[key];
  return override ? { ...entry.parameters[key], ...override } : entry.parameters[key];
}
export function contractFor(id, fields) {
  const entry = operation(id);
  if (!Array.isArray(fields) || !fields.every(k => typeof k === 'string') || new Set(fields).size !== fields.length)
    throw new TypeError('Elenco di campi non valido');
  const variant = signature(entry,Object.fromEntries(fields.map(k => [k,true])));
  return freeze({ id, ...variant, returns:variant.returns ?? entry.returns,
    parameters:Object.fromEntries(variant.fields.map(k => [k,parameter(entry,variant,k)])) });
}
function property({ types, label, unit, items, format, properties, optional = [], exactlyOne, ...limits }) {
  return { type:types.length === 1 ? types[0] : types, ...limits, ...(label && {title:label}),
    ...(exactlyOne && {oneOf:exactlyOne.map(k => ({required:[k]}))}),
    ...(properties && {required:Object.keys(properties).filter(k => !optional.includes(k)),
      properties:Object.fromEntries(Object.entries(properties).map(([k,p]) => [k,property(p)]))}),
    ...(items && {items:property(items)}), ...(unit && {'x-unit':unit}), ...(format && {'x-format':format}) };
}
// Schema per argomenti risolti. La sintassi delle espressioni è verificata dal compilatore.
export function schemaFor(id) {
  const entry = operation(id);
  return freeze({
    $schema:'https://json-schema.org/draft/2020-12/schema',
    title:entry.label, description:entry.description,
    oneOf:entry.variants.map(v => ({
      type:'object', additionalProperties:false, required:v.fields,
      properties:Object.fromEntries(v.fields.map(k => [k,property(parameter(entry,v,k))]))
    }))
  });
}
