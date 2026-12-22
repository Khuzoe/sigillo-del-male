import { catalog } from '../index.mjs';
import { bindingCapabilities } from '../binding.mjs';

// The selector passes catalog data only. Rule values, labels and user text are
// used solely to choose entries, never interpolated into the DSL reference.
const MAX_CHARS = 45000;
const TARGET_CHARS = 30000;
const {moduleVersion,formatVersion,catalogVersion,instructions,operators,syntax,limits,operations} = catalog;
const grammar = Object.freeze({
  rule: 'Solo id, on, steps. id e on rispettano ^[a-z][A-Za-z0-9._-]{0,159}$ senza segmenti vuoti. steps è una sequenza non vuota.',
  step: 'Solo op, args (oggetto, predefinito {}), as, when, rollback, commit. op è un id di instructions o contracts. otherOperations è solo un indice prefisso → suffissi senza firme.',
  args: 'Per un contratto usa esattamente tutti e soli i campi di UNA variante in fields. Niente unione di varianti. variants[].parameters sovrascrive i singoli attributi di parameters. Rispetta tipi, unità e vincoli dopo la risoluzione. program-id è un ID letterale esistente.',
  result: 'returns della variante prevale su returns del contratto. Nessun as per un risultato solo void. resultPaths indica percorsi relativi. Un risultato non prodotto vale null. Gestisci annullamento e rifiuto prima degli effetti successivi.',
  values: 'JSON con espressioni annidate nei valori. {"$ref":"input.level"} o {"$ref":"nomeAs.campo"} da un passo precedente, senza interpolazione. Vietati __proto__, constructor, prototype. {"$calc":"gte","args":[{"$ref":"input.level"},5]} usa un operatore della tabella con arità e tipi indicati.',
  conditions: 'when è un valore o una espressione sul passo. Per uscire se il test fallisce usa {"op":"guard","args":{"test":{"$ref":"ok"},"otherwise":false}}. Per assegnare usa {"op":"set","as":"ok","args":{"value":true}}.',
  transaction: 'Una sola prenotazione pendente. resource.pay con as e rollback:"resource.refund" richiede subito guard su quel risultato. Se condizionale, test = or(not(condizione when), risultato). Poi flow.commit con commit:true e as seguito subito da guard sul risultato o ne(risultato,false). Entrambe le guardie senza when. Il motore compensa in caso di uscita prima della conferma.',
  relations: 'number.request richiede minimum <= maximum se presente. choice.index richiede indici entro labels.'
});
const reference = {moduleVersion,formatVersion,catalogVersion,instructions,operators,syntax,limits,grammar};
const byId = new Map(operations.map(entry => [entry.id,entry]));
const foldedIds = new Map(operations.map(({id}) => [id.toLowerCase(),id]));
const transaction = ['resource.pay','resource.refund','flow.commit'];

// Prefixes cover inflections in Italian and English. They select existing
// operations only, and never prescribe a sequence or game-specific policy.
const topics = [
  [/\b(?:cur[aeio]|curar|guari|risana|recuper\w* (?:pf|punti ferita)|heal|restore (?:hp|hit point))/, 'hp.heal healing.grant hp.restore hp.current dice.roll hp.give'],
  [/\b(?:temporane|temp\b|temporary|thp\b)/, 'hp.temporary hp.temporaryFromDamage hp.current'],
  [/\b(?:pf|hp|punti ferita|hit points?)\b/, 'hp.current hp.apply hp.restore hp.heal hp.temporary healing.grant'],
  [/\b(?:dann|damag|dmg\b|infligg|ferisc|fuoco|fire\b)/, 'damage.apply damage.deal damage.roll dice.roll damage.addDice damage.addFlat damage.total'],
  [/\b(?:trasfer|transfer|riduc|riduz|prevent|previen|mitig|assorb|absorb|dimezz|halv)/, 'damage.prevent damage.transfer damage.defer damage.restore damage.negate damage.capped'],
  [/\b(?:reazion|reagir|reagisc|reaction|react\b|intercept|flash of genius|lampo di genio)/, 'reaction.offer reaction.available reaction.ready reaction.reserve reaction.validate reaction.pay reaction.spend token.within flow.active'],
  [/\b(?:flash of genius|lampo di genio|scintilla di genio)/, 'reaction.offer token.within roll.add resource.reserve'],
  [/\b(?:bonus|aggiung|aggiuntiv|extra\b|add\b|modificator|modifier|flash of genius)/, 'roll.add roll.bonus modifier.add damage.addDice damage.addFlat roll.dice'],
  [/\b(?:vantagg|advantage|svantagg|disadvantage)/, 'roll.advantage roll.disadvantage save.advantage roll.mode'],
  [/\b(?:salvezz|ts\b|sav(?:e|ing)|cd\b|dc\b)/, 'save.roll save.check save.setDC roll.saveDamage save.filter'],
  [/\b(?:abilita|skill|prov[ae]\b|check|caratteristic)/, 'check.roll skill.roll skill.check ability.roll skill.bonus'],
  [/\b(?:dadi|dado|dice|roll|tir[io]\b|[0-9]*d[0-9])/, 'dice.roll damage.roll roll.add roll.execute'],
  [/\b(?:attacc|attack|colp|hit\b|hits\b|weapon|arm[ai]\b|pugn[oi]\b|punch|fist|unarmed|strike)/, 'attack.roll attack.weapon attack.execute attack.after damage.addDice damage.bonus'],
  [/\b(?:critic[oi]|critical|crit|crits)\b/, 'attack.roll damage.apply damage.deal'],
  [/\b(?:soglia|threshold|minimo|da [0-9]+|on (?:a )?[0-9]+)\b.*\b(?:critic[oi]|critical|crit)\b/, 'roll.critical'],
  [/\b(?:benedizion[ei]|bless|effetto su di se|su se stess[oa]|sul lanciatore|self buff|on (?:the )?(?:attacker|caster|source))\b/, 'effect.self effect.apply effect.grant'],
  [/\b(?:contator[ei]|counter|conteggio|azzera\w* il conteggio)\b/, 'counter.read counter.set counter.write'],
  [/\b(?:ca\b|ac\b|armatur|armou?r\b|difesa|defen[cs]e)/, 'armor.read armor.bonus defence.raise'],
  [/\b(?:punti\b(?! ferita)|risors|resource|pool|spend|pag[ao]|cost[io]?\b|utilizz|usi\b|uses\b|consum|rimbors|refund|rollback|transaz|caric[ha])/, 'resource.pay resource.refund flow.commit resource.read resource.spend resource.reserve resource.restore'],
  [/\b(?:pied|metr|ft\b|feet|foot|distan|entro\b|range|within|vicin|near|alleat|all(?:y|ies)\b|aura)/, 'token.within range.check target.nearby target.distance target.visible target.adjacent aura.refresh'],
  [/\b(?:bersagl|target|destinatar|recipient)/, 'target.valid target.select target.each target.choose target.filter target.visible'],
  [/\b(?:turn|round|volta per|once per)/, 'turn.available turn.claim turn.mark turn.valid turn.consume turn.reserve turn.commit turn.rollback'],
  [/\b(?:condizion|condition|stato\b|status|prone|pron[oi]|avvelen|poison|ciec|blind|stord|stun|paral|restrain)/, 'condition.apply condition.test condition.remove status.apply effect.apply'],
  [/\b(?:rimuov|elimin|rimoz|remove|dispel|clear\b)/, 'condition.remove effect.remove condition.clear effect.dispel'],
  [/\b(?:effett|effect|durata|duration|buff|concentra)/, 'effect.apply effect.add effect.active effect.remove concentration.active concentration.link'],
  [/\b(?:sping|spint|push|muov|moviment|move|forzat|forced|knock)/, 'movement.push movement.force movement.request token.push movement.confirm movement.direction'],
  [/\b(?:teleport|teletrasport|scambia|swap)/, 'movement.teleport position.free position.swap token.relocate'],
  [/\b(?:scegl|scelt|chied|richied|conferm|choos|choice|ask\b|confirm|prompt|dialog)/, 'choice.confirm choice.pick choice.index choice.one number.request'],
  [/\b(?:numer[oi]|number|quant[ioa]\b)/, 'number.request choice.index'],
  [/\b(?:slot|incantesim|spell|lancia)/, 'slot.available slot.choose spell.use spell.choose activity.use'],
  [/\b(?:area|raggio|radius|sfera|cone\b|cono\b|region)/, 'area.create area.contains area.active region.resolve'],
  [/\b(?:evoc|summon)/, 'summon.create summon.spawn summon.place summon.dismissPrevious']
];
function words(text) {
  return text.replace(/([a-z])([A-Z])/g,'$1 $2').normalize('NFD').replace(/\p{M}/gu,'')
    .toLowerCase().match(/[a-z0-9]+/g) ?? [];
}

// Shared by the contract and example selectors. Two hits in one turn do
// not imply two *consecutive* hits. Keep both contracts available, but
// prefer the one matching the request. A number of dice is not a hit count.
export function hitCounterFor(text) {
  const phrase = words(text).join(' ');
  if (/\bcounter streak\b/.test(phrase)) return 'counter.streak';
  if (/\bcounter advance\b/.test(phrase)) return 'counter.advance';
  const attack = /\b(?:colp\w*|attacc\w*|pugn[oi]|a segno|attack\w*|hits?|hitting|punch\w*|strik\w*|fists?|unarmed)\b/.test(phrase);
  if (!attack) return null;
  const sequence = /\b(?:consecutiv\w*|di fila|di seguito|in successione|in sequenza|in serie|uno dopo l altro|streaks?|back to back|in a row|successive|in succession|combo)\b/;
  const reset = /\b(?:azzera\w*|ripart\w*|reset\w*|interromp\w*|breaks?)\b/;
  if (/\b(?:non (?:necessariamente )?(?:consecutiv\w*|di fila)|non consecutive|not (?:necessarily )?(?:consecutive|in a row)|cumulativ\w*)\b/.test(phrase))
    return 'counter.advance';
  if (sequence.test(phrase) || reset.test(phrase)) return 'counter.streak';
  const count = /\b(?:cont(?:a|are|atore|eggio)|count(?:s|er|ing)?|soglia|threshold|twice|thrice)\b/;
  const quantity = /\b(?:[0-9]+|due|tre|quattro|cinque|two|three|four|five) (?:successful )?(?:volte|attacchi|colpi|pugni|times|attacks|hits|punches|strikes)\b/;
  const ordinal = /\b(?:second[oa]|terz[oa]|second|third|[0-9]+(?:nd|rd|th)) (?:volta|colpo|pugno|attacco|hit|strike|time|attack)\b/;
  const sameTarget = /\b(?:stess[oa] (?:bersaglio|nemico|creatura|avversario)|same (?:target|creature|enemy|opponent))\b/;
  return [count,quantity,ordinal,sameTarget,/\b(?:psychic strikes?|colp[oi] psichic[oi])\b/].some(pattern => pattern.test(phrase))
    ? 'counter.advance' : null;
}

const stop = new Set('delle degli dalla dallo alla alle dello questa questi quello quando come ogni anche solo dopo prima della aggiungi crea modifica cambia with from this that then each when create change'.split(' '));
const terms = text => new Set(words(text).filter(w => w.length >= 4 && !stop.has(w)));
const index = operations.map(entry => ({
  id:entry.id, primary:terms(entry.id + ' ' + entry.label),
  secondary:terms(entry.description + ' ' + Object.keys(entry.parameters).join(' '))
}));
function rank(text,rule,examples,extraOps) {
  const ranks = new Map();
  const signatures = new Map();
  const prefer = (id,score) => {
    if (byId.has(id)) ranks.set(id,Math.max(score,ranks.get(id) ?? 0));
  };
  function include(source,score) {
    if (!Array.isArray(source?.steps)) return;
    for (const step of source.steps.slice(0,limits.stepsPerRule)) {
      if (!byId.has(step?.op)) continue;
      prefer(step.op,score);
      if (step.rollback) prefer(step.rollback,score);
      if (!signatures.has(step.op)) signatures.set(step.op,new Set());
      signatures.get(step.op).add(Object.keys(step.args ?? {}).sort().join(','));
    }
  }
  include(rule,500);
  if (Array.isArray(extraOps)) for (const id of extraOps) prefer(id,450);
  for (const id of text.match(/[a-z]+\.[a-z0-9]+/gi) ?? []) prefer(foldedIds.get(id.toLowerCase()),400);
  if (Array.isArray(examples)) for (const sample of examples.slice(0,3)) include(sample,300);

  const normalized = words(text).join(' ');
  const counter = hitCounterFor(normalized);
  if (counter) {
    prefer(counter,340);
    prefer(counter === 'counter.advance' ? 'counter.streak' : 'counter.advance',330);
    prefer('attack.roll',290);
  }
  for (const [pattern,list] of topics) {
    if (pattern.test(normalized)) list.split(' ').forEach((id,i) => prefer(id,180-i*10));
  }
  const keywords = terms(normalized);
  for (const {id,primary,secondary} of index) {
    let hits = 0;
    for (const word of primary) if (keywords.has(word)) hits += 5;
    for (const word of secondary) if (keywords.has(word)) hits++;
    if (hits > 1) prefer(id,Math.min(90,hits));
  }
  // General utilities for a blank project, below all positive matches.
  for (const id of ['dice.roll','choice.confirm','number.request','target.valid','target.each','message.send','effect.apply','damage.apply','healing.grant','save.roll']) prefer(id,0);
  return {ranks,signatures,keywords,counter};
}

function compact(entry,requested,keywords) {
  if (entry.variants.length <= 18) return entry;
  const priority = variant => {
    if (requested?.has([...variant.fields].sort().join(','))) return Number.MAX_SAFE_INTEGER;
    let score = -variant.fields.length;
    for (const word of words(variant.fields.join(' '))) if (keywords.has(word)) score += 12;
    return score;
  };
  const sorted = [...entry.variants].sort((a,b) => priority(b) - priority(a));
  const variants = sorted.filter((v,i) => i < 10 || priority(v) === Number.MAX_SAFE_INTEGER);
  const fields = new Set(variants.flatMap(v => v.fields));
  const parameters = Object.fromEntries(Object.entries(entry.parameters).filter(([k]) => fields.has(k)));
  return {...entry,parameters,variants,omittedVariants:entry.variants.length-variants.length};
}

function otherOperations(included) {
  const result = {};
  for (const {id} of operations) {
    if (included.has(id)) continue;
    const [prefix,suffix] = id.split('.');
    (result[prefix] ??= []).push(suffix);
  }
  return result;
}
const size = value => JSON.stringify(value).length;
// Initially count the *entire* ID index. Dropping selected IDs at the end
// can only lower this bound, even for an unusually large repair request.
const overhead = size({...reference,contracts:[],otherOperations:otherOperations(new Set())});

export function fullContext() {
  return {...reference,contracts:operations,complete:true,otherOperations:{}};
}

// Primo passaggio PNG. Tutte le firme disponibili nel collegamento della
// scheda, anche se il titolo non contiene parole chiave del selettore testuale.
// In caso di limite il secondo passaggio conserva anche le firme non collegabili.
const tableContracts=operations.flatMap(entry=>{
  if (!Object.hasOwn(bindingCapabilities.signatures,entry.id)) return [];
  const allowed=new Set(bindingCapabilities.signatures[entry.id].map(s=>s.split(' ').sort().join(',')));
  const variants=entry.variants.filter(v=>allowed.has([...v.fields].sort().join(',')));
  if (!variants.length) return [];
  const keys=new Set(variants.flatMap(v=>v.fields));
  const parameters=Object.fromEntries(Object.entries(entry.parameters).filter(([id])=>keys.has(id)));
  return [{...entry,variants,parameters}];
});
const tableIndex=otherOperations(new Set(tableContracts.map(x=>x.id)));
export function npcSdkContext(complete=false) {
  const sdk=complete?fullContext():{...reference,contracts:tableContracts,otherOperations:tableIndex};
  return {...sdk,foundry:bindingCapabilities};
}

export function contextFor({instruction='',rule=null,examples=[],extraOps=[]}={}) {
  const text = typeof instruction === 'string' ? instruction.slice(0,limits.textLength) : '';
  const {ranks,signatures,keywords,counter} = rank(text,rule,examples,extraOps);
  const selected = new Set();
  const contracts = [];
  let used = overhead;
  for (const [id,score] of [...ranks].sort((a,b) => b[1]-a[1])) {
    if (selected.has(id)) continue;
    // A hit sequence can mention many secondary topics in one request.
    // Keep their two leading contracts before considering less likely ones.
    if ((used >= TARGET_CHARS && score < (counter ? 170 : 100)) || (used >= 22500 && score === 0)) break;
    const ids = transaction.includes(id) ? transaction : [id];
    const group = ids.map(key => {
      const entry = byId.get(key);
      // A repair may need a rare signature missing from the first proposal.
      return score === 450 || score === 400 || (Array.isArray(extraOps) && extraOps.includes(key))
        ? entry : compact(entry,signatures.get(key),keywords);
    });
    const cost = group.reduce((n,entry) => n + size(entry) + 1,0);
    if (used + cost > MAX_CHARS) continue;
    used += cost;
    for (const entry of group) {
      selected.add(entry.id);
      contracts.push(entry);
    }
  }
  return {...reference,contracts,otherOperations:otherOperations(selected)};
}
