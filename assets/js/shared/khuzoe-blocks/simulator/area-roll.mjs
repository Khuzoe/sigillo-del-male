import { validateArgs } from '../index.mjs';
import { MAX_TOKENS, validTokenId } from './geometry.mjs';

export const MAX_DAMAGE = 1_000_000;
const inRange = (v,min,max) => Number.isSafeInteger(v) && v >= min && v <= max;
function plain(v) {
  return !!v && typeof v === 'object' && [null,Object.prototype].includes(Object.getPrototypeOf(v)) &&
    Reflect.ownKeys(v).every(key => {
      const field = Object.getOwnPropertyDescriptor(v,key);
      return typeof key === 'string' && field?.enumerable && Object.hasOwn(field,'value');
    });
}

// Il tiro è unico per l'area. Solo le salvezze variano da una creatura all'altra.
// Il risultato resta nella simulazione perché il blocco SDK non restituisce valori.
export function readAreaRoll(raw) {
  if (!plain(raw) || Object.keys(raw).length !== 2 || !Object.hasOwn(raw,'total') ||
      !Object.hasOwn(raw,'saves') || !inRange(raw.total,0,MAX_DAMAGE) || !plain(raw.saves))
    throw TypeError('Controlla il totale dei danni e gli esiti delle salvezze.');
  const entries = Object.entries(raw.saves);
  if (entries.length > MAX_TOKENS || entries.some(([id,ok]) => !validTokenId(id) || typeof ok !== 'boolean'))
    throw TypeError('Esito del tiro salvezza non valido.');
  return {total:raw.total,saves:Object.fromEntries(entries)};
}

export function formula({number,faces,bonus = 0}) {
  if (!inRange(number,1,100) || !inRange(faces,2,MAX_DAMAGE) || !inRange(bonus,-MAX_DAMAGE,MAX_DAMAGE)
      || number * faces + bonus > MAX_DAMAGE)
    throw TypeError('Controlla numero, facce e bonus dei dadi di danno.');
  return number + 'd' + faces + (bonus ? (bonus > 0 ? '+' : '') + bonus : '');
}

function check(args,targets) {
  const values = validateArgs('roll.saveDamage',args);
  formula(values);
  if (!Number.isSafeInteger(values.dc) || !values.save.trim() || !values.type.trim())
    throw TypeError('Controlla il tipo di danno, la caratteristica e la difficoltà del tiro salvezza.');
  if (!Array.isArray(targets) || targets.length > MAX_TOKENS ||
      targets.some(t => !validTokenId(t?.id) || typeof t.name !== 'string' || !t.name.trim()) ||
      new Set(targets.map(t => t.id)).size !== targets.length)
    throw TypeError('Controlla i bersagli sulla mappa.');
}

export function defaultAreaRoll(args,targets) {
  check(args,targets);
  const mean = args.number * (args.faces + 1) / 2 + args.bonus;
  return {total:Math.max(0,Math.floor(mean)),saves:Object.fromEntries(targets.map(({id},i) => [id,i % 2 === 1]))};
}

export function resolveAreaRoll(args,targets,raw) {
  check(args,targets);
  const {total,saves} = readAreaRoll(raw);
  if (Object.keys(saves).length !== targets.length || targets.some(t => !Object.hasOwn(saves,t.id)))
    throw TypeError('Indica un tiro salvezza per ogni bersaglio dell’area.');
  const reduced = args.half ? Math.floor(total / 2) : 0;
  return targets.map(({id,name}) => ({id,name,success:saves[id],damage:saves[id] ? reduced : total}));
}
