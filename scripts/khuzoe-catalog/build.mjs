import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { strict as assert } from 'node:assert';
import { parameterRules, variantRules, transactions } from './constraints.mjs';
import { nestedRules } from './nested.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const read = file => readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const lock = JSON.parse(read(resolve(here, 'sdk.lock.json')));
const args = process.argv.slice(2);
const check = args.includes('--check');
const sources = args.filter(x => x !== '--check');
assert(sources.length <= 1, 'Uso: node build.mjs [--check] [cartella-sdk]');
const source = resolve(sources[0] ?? resolve(root, 'output/khuzoe-blocks', lock.moduleVersion));
const target = resolve(root, 'assets/js/shared/khuzoe-blocks');

// Legge soltanto l'export fissato. Nessun import di codice dalla cartella indicata.
const files = {};
for (const [file, hash] of Object.entries(lock.sha256)) {
  const text = read(resolve(source, file));
  assert.equal(createHash('sha256').update(text).digest('hex'), hash, 'SDK diverso da quello revisionato · ' + file);
  files[file] = text;
}
const sdk = JSON.parse(files['khuzoe-blocks.json']);
const { version, ports, operators, rules } = JSON.parse(files['contracts.json']);
for (const key of ['moduleVersion', 'formatVersion', 'programs', 'ports']) assert.equal(sdk[key], lock[key], key);
assert.equal(version, lock.formatVersion);
assert.equal(rules.length, lock.programs);
assert.equal(Object.keys(ports).length, lock.ports);
assert.equal(Object.values(ports).flat().length, lock.variants);

const rows = file => read(resolve(here, file + '.txt')).split('\n').map(l => l.trim()).filter(Boolean);
const names = new Map();
for (const row of rows('fields')) {
  const [name, label, extra] = row.split('=');
  assert(name && label && !extra && !names.has(name), row);
  names.set(name, label);
}
const used = new Set();
// Elenca soltanto i percorsi effettivamente letti da un chiamante della firma.
// Un percorso letto in un ramo non è obbligatorio per tutte le risposte.
const paths = new Map();
for (const rule of JSON.parse(files['manifest.json']).rules) {
  const bindings = new Map();
  function collect(value) {
    if (!value || typeof value !== 'object') return;
    if (value.$ref) {
      const [name,...path] = value.$ref.split('.');
      if (path.length) bindings.get(name)?.add(path.join('.'));
    } else for (const child of Object.values(value)) collect(child);
  }
  for (const {op,as,args = {},when} of rule.steps) {
    collect(args);
    collect(when);
    if (as && Object.hasOwn(ports,op)) {
      const key = op + ':' + Object.keys(args).sort().join(',');
      if (!paths.has(key)) paths.set(key,new Set());
      bindings.set(as,paths.get(key));
    }
  }
}
const kinds = ['read', 'choice', 'roll', 'write', 'control', 'notify'];
const values = ['boolean', 'integer', 'number', 'string', 'array', 'object', 'null'];
function types(text, result, id) {
  const list = text.split(',');
  assert(list.every(k => values.includes(k) || (result && k === 'void')), id + ' · tipo ' + text);
  assert.equal(new Set(list).size, list.length, id);
  return list;
}
const definitions = new Map();
for (const line of ['a','b','c'].flatMap(x => rows('operations-' + x))) {
  const [id, kind, output, label, description, fields, extra] = line.split('|').map(s => s.trim());
  assert(Object.hasOwn(ports, id) && !definitions.has(id) && kinds.includes(kind)
    && label && description && fields !== undefined && extra === undefined, line);
  const returns = types(output, true, id);
  const params = new Map();
  for (const pair of fields.split(/\s+/).filter(Boolean)) {
    const [key, spec, rest] = pair.split(':');
    assert(names.has(key) && spec && !rest && !params.has(key), id + ' · ' + pair);
    used.add(key);
    const allowed = types(spec, false, id);
    const nested = nestedRules(id,key);
    if (nested?.types) assert.deepEqual(nested.types,allowed,id + '.' + key);
    params.set(key, { label: names.get(key), types: allowed, ...parameterRules(id,key,allowed), ...nested });
  }
  const keys = [...new Set(ports[id].flatMap(v => v.fields))].sort();
  assert.deepEqual([...params.keys()].sort(), keys, id);
  const parameters = Object.fromEntries(keys.map(key => [key, params.get(key)]));
  const variants = ports[id].map(({fields, readsResult}) => {
    const refinement = variantRules(id, fields);
    for (const [k,p] of Object.entries(refinement.parameters ?? {})) {
      assert(fields.includes(k) && p.types.every(t => parameters[k].types.includes(t)), id + '.' + k);
    }
    const result = refinement.returns ?? returns;
    assert(result.every(t => returns.includes(t)), id + ' · risultato variante ' + result);
    assert(!readsResult || result.some(t => t !== 'void'), id + ' · risultato letto');
    const resultPaths = [...(paths.get(id + ':' + fields.join(',')) ?? [])].sort();
    return { fields, readsResult, ...(resultPaths.length && {resultPaths}), ...refinement };
  });
  assert.equal(new Set(variants.map(v => v.fields.join(','))).size, variants.length, id);
  definitions.set(id, { id, kind, label, description, returns, parameters, variants, ...transactions(id) });
}
assert.deepEqual([...definitions.keys()].sort(), Object.keys(ports).sort());
assert.deepEqual([...used].sort(), [...names.keys()].sort());
const operations = Object.keys(ports).map(id => definitions.get(id));
const info = { catalogVersion: 2, moduleVersion: sdk.moduleVersion, formatVersion: version,
  source: lock.sha256['contracts.json'], operators };
const catalog = '// Generato da scripts/khuzoe-catalog/build.mjs\nexport const info = ' + JSON.stringify(info)
  + ';\nexport const operations = [\n' + operations.map(o => JSON.stringify(o)).join(',\n') + '\n];\n';
function emit(name, contents) {
  const dest = resolve(target, name);
  if (existsSync(dest) && read(dest) === contents) return;
  assert(!check, 'File mancante o non aggiornato · ' + name);
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, contents);
}
for (const file of ['core.mjs','compose.mjs','client.mjs']) emit('runtime/' + file, files[file]);
emit('catalog.generated.mjs', catalog);
console.log('Khuzoe ' + sdk.moduleVersion + ' · ' + operations.length + ' operazioni · ' + lock.variants
  + ' firme · ' + used.size + ' nomi di parametro · ' + operators.length + ' operatori');
