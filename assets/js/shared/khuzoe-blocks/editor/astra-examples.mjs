import { catalog } from '../index.mjs';
import { hitCounterFor } from './astra-context.mjs';

// Le traduzioni aiutano solo la ricerca. Le meccaniche e gli argomenti degli
// esempi provengono sempre e per intero dalle regole dell'export installato.
const translations = new Map([
  ['lampo di genio','flash of genius'], ['scintilla di genio','flash of genius'],
  ['scaldare il metallo','heat metal'], ['riscaldare il metallo','heat metal'],
  ['scalda metallo','heat metal'], ['riscaldare metallo','heat metal'],
  ['fioritura della lama','blade flourish'], ['virtuosismo della lama','blade flourish'],
  ['attacco furtivo','sneak attack'], ['schivata prodigiosa','uncanny dodge'],
  ['colpo psichico','psychic strike'],
  ['palla di fuoco','fireball'], ['dardo incantato','magic missile'],
  ['onda tonante','thunderwave'], ['passo velato','misty step'],
  ['cura ferite','cure wounds'], ['parola guaritrice','healing word'],
  ['pozione di guarigione','potion of healing'], ['controincantesimo','counterspell'],
  ['benedizione','bless'], ['scudo della fede','shield of faith']
]);

// In ogni gruppo vale la migliore corrispondenza. Ripetere una parola o
// un blocco decine di volte non aumenta il punteggio.
const mechanics = [
  [/\b(?:reazion[ei]|reaction|reagisc\w*)\b/,'reaction.offer reaction.reserve reaction.claim',32],
  [/\b(?:possessore|proprietari[oa]|giocatore assegnato|destinatario della reazione)\b/,'reaction.inspect.recipient',46],
  [/\b(?:cura\w*|guari\w*|rigener\w*|healing|recuper\w* (?:\d+d\d+ )?(?:punti ferita|pf))\b/,'hp.give healing.grant hp.restore hp.heal roll.health',36],
  [/\b(?:pf|punti ferita) temporane\w*\b/,'hp.temporary hp.temporaryFromDamage'],
  [/\b(?:sping\w*|spint\w*|respinge\w*|allontan\w*|movimento forzato|push)\b/,'movement.push token.push movement.force',36],
  [/\b(?:teletrasport\w*|teleport)\b/,'movement.teleport'],
  [/\b(?:movimento|si e mosso|percors\w*|spostamento)\b/,'movement.request movement.report'],
  [/\b(?:entro|distanza|portata|gittata|piedi|feet)\b/,'token.within range.check',6],
  [/\b(?:bonus|modificatore|aggiung\w* al tiro|intelligenza)\b/,'roll.add roll.bonus',12],
  [/\b(?:dimezz\w*|previen\w*|riduc\w*|riduzione|assorb\w*)\b/,'damage.prevent damage.negate damage.capped'],
  [/\b(?:dann[oi]|damage)\b/,'damage.apply damage.deal damage.roll roll.saveDamage damage.addDice',14],
  [/\b(?:dado|dadi|tirare|tira|[0-9]*d[0-9]+)\b/,'dice.roll damage.addDice',7],
  [/\b(?:ts|salvezza|saving throw|save)\b/,'save.roll roll.saveDamage'],
  [/\b(?:condizion\w*|pron[oaie]|avvelenat\w*|stordit\w*|paralizzat\w*)\b/,'condition.apply status.apply'],
  [/\b(?:effett[oi]|durata|concentrazione)\b/,'effect.apply effect.grant effect.start'],
  [/\b(?:rimbors\w*|compensazion\w*|rollback|addebito)\b/,'resource.refund flow.commit'],
  [/\b(?:risors\w*|consum\w*|spend\w*|caric[ah]\w*)\b/,'resource.pay resource.reserve resource.spend',12],
  [/\b(?:scegl\w*|scelta|opzion\w*|chied\w*)\b/,'choice.pick choice.one choice.index choice.confirm'],
  [/\b(?:inizio|inizia|iniziare) (?:del |il |di )?turno\b/,'turn.start'],
  [/\b(?:fine|finisce) (?:del |il |di )?turno\b/,'turn.end'],
  [/\b(?:colpisc\w*|colpit\w*|colpo a segno|hits?|strikes?|punch\w*)\b/,'attack.hit'],
  [/\b(?:critic[oi]|critical|crit|crits)\b/,'attack.roll',12],
  [/\b(?:contator[ei]|counter|conteggio)\b/,'counter.read counter.set counter.write'],
  [/\bprima (?:di |del |dei )?(?:tirare i )?dann\w*\b/,'attack.beforeDamage damage.before'],
  [/\b(?:(?:subisc\w*|ricev\w*) (?:un |dei )?dann\w*|dann[oi] subit\w*)\b/,'damage.before damage.applied damage.after',32],
  [/\b(?:attivazion\w*|utilizzo|alluso)\b/,'activity.use action.use feature.use'],
  [/\b(?:tiro|prova) (?:di |fallit\w*)/,'roll.complete roll.check']
];
const normalize = text => String(text ?? '').normalize('NFD').replace(/\p{M}/gu,'')
  .toLowerCase().replace(/[’']/g,'').replace(/[^a-z0-9]+/g,' ').trim();
const terms = mechanics.map(([re,keys,weight=24]) => ({re,keys:keys.split(' '),weight}));
const valid = new Set([...catalog.instructions,...catalog.operations].map(o => o.id));
const omit = new Set(['set','guard','return','program.run']);
const indexByArchive = new WeakMap();
const MAX = 8500;
const sensitive = /(?:https?:\/\/|@UUID\[|(?:Actor|Scene|Token|Item|User)\.[a-z\d]{16}\b|[^\s"]+@[a-z\d.-]+\.[a-z]{2,}\b)/i;
function indexFor(archive) {
  if (indexByArchive.has(archive)) return indexByArchive.get(archive);
  const index = new Map();
  for (const row of archive.library.search('',{limit:Infinity})) {
    const source = archive.rules.get(row.id);
    if (!source || !source.steps?.length || source.steps.some(s => !valid.has(s.op))) continue;
    const {id,on,steps} = source;
    const profiles = row.profiles.filter(p => p.type !== 'campaign' && p.group !== 'campaign');
    if (!row.example && !profiles.length && (row.profiles.length || /^(campaign|party|npc|gear|form)\./.test(id))) continue;
    const json = JSON.stringify({id,on,steps});
    if (json.length > 3600 || sensitive.test(json)) continue;
    const names = new Set();
    if (row.example) names.add(normalize(row.title));
    // I programmi condivisi come policy.finish non identificano una singola capacità.
    if (profiles.length <= 3 && !id.startsWith('policy.')) for (const p of profiles) {
      const name = normalize(p.identifier);
      names.add(name);
      // Some weapons have separate melee/ranged profiles sharing a single
      // named attack. Avoid attributing its name to unrelated helper rules.
      const base = name.replace(/ (?:melee|ranged)$/,'');
      if (base !== name && base.endsWith(' ' + id.split('.').at(-1))) names.add(base);
      for (const alias of p.aliases) names.add(normalize(alias));
    }
    const calls = new Set(steps.flatMap(s => s.rollback ? [s.op,s.rollback] : [s.op]));
    const deps = [...new Set(steps.flatMap(s => [s.args?.program,...(s.args?.programs ?? [])]).filter(Boolean))];
    const ports = [...calls].filter(op => !omit.has(op));
    const edition = row.edition ?? null;
    index.set(id,{id,on,json,edition,names,calls,ports,deps,example:row.example,entry:row.entry});
  }
  indexByArchive.set(archive,index);
  return index;
}

// Un chiamante è utile solo se si possono includere anche i suoi figli.
// Non si tagliano mai i passaggi né si inviano riferimenti incompleti.
function includeFamily(entry,index,out) {
  if (out.has(entry.id)) return true;
  if (out.size >= 3) return false;
  out.set(entry.id,entry.json);
  return entry.deps.every(id => index.has(id) && includeFamily(index.get(id),index,out));
}

export function findExamples(archive,{instruction,rule = null} = {}) {
  if (!archive?.library || !(archive.rules instanceof Map)) return [];
  const text = String(instruction ?? '').slice(0,12000);
  // Gli ID puntati hanno un significato preciso. Ad esempio hp.heal non
  // equivale al nome dell'incantesimo Heal e actor.choose non richiede Actor.
  const identifier = /[a-z][a-z0-9_-]*(?:\.[a-z0-9_-]+)+/gi;
  const keys = new Set(text.toLowerCase().match(identifier) ?? []);
  // La capacità che cambia un TS fallito non è l'incantesimo Resistance.
  const phrase=normalize(text.replace(identifier,' '));
  if (!rule && /^(?:legendary resistance|resistenza leggendaria)\b/.test(phrase)) return [];
  let words = ' ' + phrase.replace(/\b(?:legendary resistance|resistenza leggendaria)\b/g,' ') + ' ';
  for (const [it,en] of translations) if (words.includes(' ' + it + ' ')) words += en + ' ';
  const year = /\b2024\b/.test(words) ? 2024 : /\b2014\b/.test(words) ? 2014 : null;
  const requested = terms.filter(t => t.re.test(words));
  const counter = hitCounterFor(text);
  if (counter) {
    // Older archives may contain only an example of a cumulative counter.
    // Never manufacture a streak example or rewrite a published program.
    requested.push({keys:['counter.advance','counter.streak'],weight:100,callsOnly:true});
    requested.push({keys:[counter],weight:36,callsOnly:true});
  }
  const existing = new Set((rule?.steps ?? []).map(s => s.op).filter(op => !omit.has(op)));
  const index = indexFor(archive);
  const ranked = [];
  for (const item of index.values()) {
    if (year && item.edition && item.edition !== year) continue;
    const direct = keys.has(item.id.toLowerCase());
    const named = [...item.names].filter(name => name.length >= 4 && words.includes(' ' + name + ' '));
    const event = keys.has(item.on.toLowerCase());
    const exact = item.ports.filter(op => keys.has(op.toLowerCase()));
    const matches = requested.filter(t => t.keys.some(id => (!t.callsOnly && id === item.on) || item.calls.has(id)));
    const same = item.ports.filter(op => existing.has(op));
    if (!direct && !named.length && !event && !exact.length && !matches.length &&
        !(same.length && rule?.on === item.on)) continue;
    const namePoints = named.length ? 120 + Math.min(24,Math.max(...named.map(n => n.length))) : 0;
    // A counter can share its ID with a low-level event. Prefer callers
    // whose other steps actually match the request over unrelated effects.
    const unrelated = counter ? item.ports.filter(op => !matches.some(t => t.keys.includes(op))).length : 0;
    const score = (direct ? 500 : 0) + namePoints + (event ? 80 : 0) +
      exact.length * 60 + matches.reduce((n,t) => n+t.weight,0) + Math.min(3,same.length)*6 +
      (rule?.on === item.on ? 9 : 0) + (item.example ? 10 : 0) + (item.entry ? 4 : 0) +
      (item.edition === 2024 ? 1 : 0) + Math.min(item.ports.length,5) -
      (item.ports.length || event || direct ? 0 : 13) - item.json.length/1200 - unrelated*2;
    const signals = [...named,...exact,...(direct ? [item.id] : []),...(event ? [item.on] : [])];
    ranked.push({item,score,signals:[...signals,...matches.filter(t => t.weight >= 24)]});
  }
  ranked.sort((a,b) => b.score-a.score);
  const covered = new Set();
  let selected = new Map(), best = 0;
  for (const {item,score,signals} of ranked) {
    if (selected.size === 3) break;
    if (selected.size && score < best*0.55) break;
    if (selected.size && signals.every(key => covered.has(key))) continue;
    if (selected.size && !signals.some(key => typeof key === 'string' || covered.has(key) || key.weight >= 32)) continue;
    const family = new Map(selected);
    if (!includeFamily(item,index,family) || [...family.values()].join(',').length + 2 > MAX) continue;
    selected = family;
    best = Math.max(best,score);
    for (const key of signals) covered.add(key);
  }
  return [...selected.values()].map(text => JSON.parse(text));
}
