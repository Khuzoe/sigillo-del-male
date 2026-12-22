import { contractFor, validateArgs, validateResult } from '../index.mjs';

const maxChoices = 100;
const option = (label, value, tone = 'neutral') => ({label, value, tone});
const list = values => Array.isArray(values) && values.length <= maxChoices;
const text = value => typeof value === 'string' && value.trim().length > 0;
const scalar = value => text(value) || Number.isSafeInteger(value) || typeof value === 'boolean';

const yesNo = {
  'choice.confirm':['Conferma','Rifiuta'],
  'movement.confirm':['Conferma','Rifiuta'],
  'target.consent':['Acconsente','Rifiuta'],
  'reaction.offer':['Accetta','Rinuncia'],
  'token.within':['Entro portata','Fuori portata'],
  'range.check':['Entro portata','Fuori portata'],
  'target.valid':['Valido','Non valido'],
  'target.visible':['Visibile','Non visibile'],
  'flow.active':['In corso','Interrotta'],
  'flow.commit':['Conferma','Rifiuta'],
  'resource.pay':['Pagato','Pagamento fallito'],
  'resource.reserve':['Prenotata','Non disponibile'],
  'roll.add':['Bonus applicato','Tiro invariato'],
  'save.roll':['Superato','Fallito']
};

function explicitChoices(args) {
  const {options,labels,preferred} = args;
  if (!list(options) || !options.every(scalar) || args.multipleTokens) return [];
  const named = Array.isArray(labels);
  if (named && (labels.length !== options.length || !labels.every(text))) return [];
  const rows = options.map((value,i) => option(named ? labels[i] : String(value),value));
  const first = rows.findIndex(row => row.value === preferred);
  if (first > 0) rows.unshift(...rows.splice(first,1));
  return rows;
}

// Una risposta sintetica è proponibile solo se la firma e le opzioni risolte
// ne determinano il significato. Un oggetto esterno resta a carico dello scenario.
function candidates(op, args, rule) {
  switch (rule.resultRule) {
    case 'index': {
      const indices = args.indices ?? (list(args.labels) ? args.labels.map((_,i) => i) : []);
      if (!list(indices)) return [];
      return indices.map(i => option(text(args.labels[i]) ? args.labels[i] : 'Indice ' + i,i));
    }
    case 'choice': return explicitChoices({options:args.choices});
    case 'slot':
      if (!list(args.slots)) return [];
      return args.slots.map(({slot,level}) => option(
        (slot === 'pact' ? 'Patto' : 'Slot ' + slot) + ' · livello ' + level,slot));
    case 'range': {
      const n = args.suggested ?? args.start;
      return Number.isSafeInteger(n) ? [option('Usa ' + n,n)] : [];
    }
  }
  switch (op) {
    case 'attack.roll':
      if (rule.resultPaths?.includes('hit')) return [
        option('Colpito',{hit:true,critical:false},'positive'),
        option('Critico',{hit:true,critical:true},'positive'),
        option('Mancato',{hit:false,critical:false},'negative')
      ];
      return [];
    case 'save.roll':
      if (rule.resultPaths?.includes('success') || rule.resultPaths?.includes('failed'))
        return [option('Superato',{success:true,failed:false},'positive'),
          option('Fallito',{success:false,failed:true},'negative')];
      break;
    case 'hp.confirm':
      return [option('Restituisci i PF','restore'),option('Segnala in chat','report')];
    case 'choice.pick': return explicitChoices(args);
    case 'choice.offer':
      if (args.options) return explicitChoices(args);
      if (!list(args.entries) || !args.entries.every(e => text(e?.title) && scalar(e.value))) return [];
      return args.entries.map(e => option(e.title,e.value));
    case 'choice.key': {
      const entries = Object.entries(args.options);
      if (!list(entries) || !entries.every(([key,label]) => text(key) && text(label))) return [];
      return entries.map(([key,label]) => option(label,key));
    }
    case 'ability.select': return explicitChoices({options:args.allowed,preferred:args.preferred});
    case 'skill.choose': return explicitChoices({options:args.skills});
    case 'dice.choose':
      if (!list(args.sides) || !args.sides.every(n => Number.isSafeInteger(n) && n >= 2)) return [];
      return args.sides.map(n => option('d' + n,n));
  }
  const binary = rule.returns.includes('boolean') && rule.returns.every(t => t === 'boolean' || t === 'null');
  // Alcuni TS restituiscono un oggetto con proprietà lette dai blocchi successivi.
  if (!binary && !(op === 'save.roll' && !rule.resultPaths)) return [];
  const [yes,no] = yesNo[op] ?? ['Sì','No'];
  return [option(yes,true,'positive'),option(no,false,'negative')];
}

// Alcune regole leggono direttamente sì/no, altre leggono l'esito del tiro
// da una proprietà. Un oggetto con success:false sarebbe comunque vero in una guardia.
export function saveUsesObject(rule,as) {
  if (!rule || !as) return undefined;
  const reads = value => value !== null && typeof value === 'object' &&
    (value.$ref === as + '.success' || value.$ref === as + '.failed' || Object.values(value).some(reads));
  return rule.steps.some(reads);
}
export function optionsFor(op, args = {},structuredSave) {
  let payload;
  try { payload = validateArgs(op,args); }
  catch { return []; }
  const rule = contractFor(op,Object.keys(payload));
  const rows = op === 'save.roll' && structuredSave !== undefined ?
    [true,false].map(success => option(success ? 'Superato' : 'Fallito',
      structuredSave ? {success,failed:!success} : success,success ? 'positive' : 'negative')) :
    candidates(op,payload,rule);
  if (!rows.length) return [];
  if (rule.returns.includes('null')) rows.push(option('Salta',null));
  const seen = new Set();
  return rows.filter(row => {
    if (seen.has(row.value)) return false;
    try { validateResult(op,payload,row.value); }
    catch { return false; }
    seen.add(row.value);
    return true;
  });
}

// Un solo termine NdM, con al massimo un modificatore intero. Formule dinamiche,
// critici e combinazioni fuori limite restano disponibili come risposta manuale.
const simpleDice = /^([1-9]\d{0,2})[dD]([1-9]\d{0,6})(?: *([+-]) *(\d{1,16}))?$/;
export function rollDice(op, args, random = Math.random) {
  if (op !== 'dice.roll' || typeof random !== 'function') return null;
  let data;
  try { data = validateArgs(op,args); }
  catch { return null; }
  if (data.critical) return null;
  let count = data.count ?? data.number;
  let faces = data.sides ?? data.faces;
  let bonus = data.bonus ?? 0;
  if (data.formula !== undefined) {
    const match = simpleDice.exec(data.formula.trim());
    if (!match || (match[3] && data.bonus !== undefined)) return null;
    count = Number(match[1]);
    faces = Number(match[2]);
    if (match[3]) bonus = Number(match[3] + match[4]);
  }
  if (count < 1 || count > 100 || faces < 2 || faces > 1_000_000 ||
      !Number.isSafeInteger(count * faces + Math.abs(bonus))) return null;
  const dice = [];
  let value = bonus;
  for (let i = 0; i < count; i++) {
    const sample = random();
    if (!Number.isFinite(sample) || sample < 0 || sample >= 1) return null;
    const die = 1 + Math.floor(sample * faces);
    dice.push(die);
    value += die;
  }
  const formula = count + 'd' + faces + (bonus ? (bonus > 0 ? '+' : '') + bonus : '');
  return {value,formula,dice,bonus};
}
