import { catalog } from './index.mjs';

// Presentazione soltanto. Non risolve gli argomenti e non esegue il programma.
// I nomi tecnici rimangono nel documento, mai usati come testo di ripiego.
const labels = new Map([...catalog.operations,...catalog.instructions].map(o => [o.id,o.label]));
const get = (table,key) => typeof key === 'string' && Object.hasOwn(table,key) ? table[key] : undefined;
const upper = s => s.charAt(0).toUpperCase() + s.slice(1);
const lower = s => /^[A-ZÀ-Ü][A-ZÀ-Ü]/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1);
const join = (...parts) => parts.filter(Boolean).join(' ');
const plural = (n,one,many) => (n === 1 ? one : many);
const short = (s,max=110) => s.length <= max ? s : s.slice(0,max-1).replace(/\s+\S*$/,'') + '…';
function readable(text,fallback = '') {
  if (typeof text !== 'string') return fallback;
  const s = text.trim().replace(/\s+/g,' ');
  if (!s || /[{}<>$]|[\w-]\.[a-zA-Z]|\b[\da-f]{8}-|^[0-9A-Za-z]{16,}$|^(?:khuzoe|module)-/i.test(s)) return fallback;
  return short(s.replace(/([a-z])([A-Z])/g,'$1 $2').replace(/_/g,' '));
}

const terms = {
  str:'Forza',dex:'Destrezza',con:'Costituzione',int:'Intelligenza',wis:'Saggezza',cha:'Carisma',
  acid:'Acido',bludgeoning:'Contundente',cold:'Freddo',fire:'Fuoco',force:'Forza',lightning:'Fulmine',
  necrotic:'Necrotico',piercing:'Perforante',poison:'Veleno',psychic:'Psichico',radiant:'Radioso',
  slashing:'Tagliente',thunder:'Tuono',healing:'Cura',temphp:'PF temporanei',temporary:'PF temporanei',
  prone:'Prono',blinded:'Accecato',charmed:'Affascinato',deafened:'Assordato',frightened:'Spaventato',
  grappled:'Afferrato',incapacitated:'Incapacitato',invisible:'Invisibile',paralyzed:'Paralizzato',
  petrified:'Pietrificato',poisoned:'Avvelenato',restrained:'Trattenuto',stunned:'Stordito',
  unconscious:'Privo di sensi',exhaustion:'Indebolimento',dead:'Morto',stable:'Stabile',sleeping:'Addormentato',
  concentrating:'In concentrazione',dodging:'In schivata',bleeding:'Sanguinante',burning:'In fiamme',
  save:'Tiro salvezza',skill:'Prova di abilità',tool:'Prova con strumenti',check:'Prova di caratteristica',
  attack:'Attacco',action:'Azione',bonus:'Bonus',reaction:'Reazione',spell:'Incantesimo',weapon:'Arma',
  melee:'In mischia',ranged:'A distanza',unarmed:'Senz’armi',advantage:'Vantaggio',disadvantage:'Svantaggio',
  normal:'Normale',critical:'Colpo critico',success:'Successo',failure:'Fallimento',hit:'Colpo a segno',
  mobile:'Mobile',defensive:'Difensivo',free:'Dado gratuito',inspiration:'Ispirazione bardica',
  hold:'Tentare di trattenerlo',drop:'Lasciarlo cadere',unable:'Impossibile rimuoverlo',
  'heat-metal-held':'Oggetto trattenuto',undead:'Non morto',humanoid:'Umanoide',beast:'Bestia',
  construct:'Costrutto',dragon:'Drago',fiend:'Immondo',elemental:'Elementale',fey:'Folletto',
  target:'Bersaglio',targets:'Bersagli selezionati',caster:'Incantatore',self:'Chi usa la capacità',
  source:'Autore',owner:'Possessore',allies:'Alleati',ally:'Alleato',enemy:'Nemico',enemies:'Nemici',
  turnEnd:'Fine turno',turnStart:'Inizio turno',sourceStart:'Inizio del turno dell’autore',
  turnStartSource:'Inizio del turno dell’autore',attacks:'Tiri per colpire',allSaves:'Tiri salvezza',
  hitDice:'Dadi Vita',restore:'Ripristina',report:'Segnala in chat',skip:'Salta',cancel:'Annulla',
  true:'Sì',false:'No',none:'Nessuno',bless:'Benedizione'
};

export function termText(v) {
  if (v == null) return 'Nessuno';
  if (typeof v === 'object') return valueText(v);
  return get(terms,String(v)) ?? upper(readable(String(v),'Altra opzione'));
}

const fields = {
  level:'Livello di lancio',slot:'Slot incantesimo',dc:'CD del tiro salvezza',hit:'Attacco a segno',hits:'Bersagli colpiti',
  critical:'Colpo critico',success:'Esito positivo',amount:'Quantità',value:'Valore',type:'Tipo di danno',
  bonus:'Bonus',damage:'Danni',danni:'Danni',modifier:'Modificatore',uses:'Usi disponibili',kind:'Tipo',
  save:'Tiro salvezza',ability:'Caratteristica',target:'Bersaglio',targets:'Bersagli',attacker:'Attaccante',
  source:'Autore',caster:'Incantatore',targetCount:'Numero di bersagli',recipients:'Destinatari',
  sequence:'Serie di attacchi',previous:'Attacchi precedenti',event:'Attacco',turn:'Turno',round:'Round',
  formula:'Formula del tiro',remaining:'Usi rimasti',master:'Master’s Flourish disponibile',style:'Stile scelto',
  proficiency:'Bonus di competenza',intelligence:'Modificatore di Intelligenza',melee:'Attacco in mischia',
  thrown:'Arma lanciata',ready:'Capacità disponibile',inCombat:'Combattimento in corso',ownTurn:'Turno dell’attaccante',
  rolled:'Tiro già risolto',assigned:'Personaggio assegnato',assignedOnline:'Giocatori assegnati online',
  explicit:'Proprietà esplicita',explicitOnline:'Proprietari espliciti online',playerOwned:'Controllato dai giocatori',
  ownersOnline:'Proprietari online',gm:'Game Master',feet:'Distanza in piedi',distance:'Distanza percorsa',
  dice:'Numero di dadi',sides:'Facce del dado',count:'Quantità',total:'Totale',hp:'Punti ferita',maxHp:'PF massimi',
  temporary:'PF temporanei',speed:'Velocità',duration:'Durata',seconds:'Durata in secondi',threshold:'Soglia',
  held:'Oggetto trattenuto',free:'Dado gratuito',paid:'Costo pagato',up:'Livelli aggiuntivi',cost:'Costo',
  reduction:'Riduzione dei danni',choice:'Scelta',result:'Risultato',score:'Punteggio',size:'Taglia',immune:'Immunità',
  concentration:'Concentrazione',attacks:'Tiri per colpire',allSaves:'Tiri salvezza',benedizione:'Benedizione',
  roll:'Tiro',pool:'Riserva',die:'Dado scelto',active:'Attivo',skip:'Rinuncia',name:'Nome',label:'Nome',text:'Testo'
};

export function inputText(key) {
  const parts = String(key ?? '').replace(/^input\.?/,'').split('.');
  const index = /^\d+$/.test(parts.at(-1)) ? Number(parts.pop()) : null;
  const field = parts.at(-1);
  const title = get(fields,field) ?? get(terms,field) ?? upper(readable(field,'Dato di gioco'));
  return index == null ? title : title + ' · ' + (index + 1);
}

const events = {
  use:'Quando usi la capacità','recipe.use':'Quando usi la capacità','feature.use':'Quando usi la capacità',
  'activity.use':'Quando usi l’azione','action.use':'Quando usi l’azione','action.activate':'Quando attivi l’azione',
  'recipe.prepare':'Prima di usare la capacità','recipe.resolve':'Quando si risolve la capacità',
  'recipe.recipient':'Per ogni destinatario della capacità','recipe.variant':'Quando scegli una variante',
  'recipe.command':'Quando impartisci un comando','sheet.configure':'Quando configuri la scheda',
  'sheet.prepare':'Quando si prepara la scheda','actor.prepare':'Quando si prepara il personaggio',
  'attack.start':'Quando inizi un attacco','attack.before':'Prima dell’attacco','attack.prepare':'Prima dell’attacco',
  'attack.hit':'Quando un attacco va a segno','attack.beforeDamage':'Dopo il colpo, prima dei danni',
  'attack.after':'Dopo l’attacco','attack.complete':'Quando si conclude l’attacco',
  'damage.applied':'Dopo aver applicato i danni','damage.before':'Prima di applicare i danni',
  'damage.after':'Dopo aver subito danni','damage.rolled':'Dopo il tiro dei danni','damage.roll':'Al tiro dei danni',
  'damage.prepare':'Prima del tiro dei danni','roll.check':'Quando si verifica un tiro','roll.complete':'Dopo un tiro',
  'roll.before':'Prima del tiro','save.prepare':'Prima del tiro salvezza','save.resolve':'Dopo il tiro salvezza',
  'reaction.inspect.recipient':'Quando si sceglie chi riceve la proposta di reazione',
  'spell.cast':'Quando lanci l’incantesimo','cast.finish':'Alla fine del lancio','spell.prepare':'Prima del lancio',
  'spell.resolve':'Quando si risolve l’incantesimo','spell.finish':'Alla fine dell’incantesimo',
  'spell.target':'Per ogni bersaglio dell’incantesimo','spell.damage':'Al tiro dei danni dell’incantesimo',
  'turn.start':'All’inizio del turno','turn.end':'Alla fine del turno','combat.start':'All’inizio del combattimento',
  'rest.complete':'Alla fine del riposo','hp.changed':'Quando cambiano i punti ferita',
  'movement.authorize':'Prima di muoversi','token.move':'Quando il personaggio si muove',
  'area.enter':'Quando si entra nell’area','area.event':'Quando si attiva l’area',
  'effect.prepare':'Prima di applicare l’effetto','effect.remove':'Quando termina l’effetto',
  'summon.prepare':'Prima dell’evocazione','choice.configure':'Quando si preparano le opzioni'
};
export const eventText = on => get(events,on) ?? 'Quando si attiva la regola';

const blocks = {
  guard:'Controlla se puoi proseguire',set:'Tieni a mente un valore',return:'Concludi e indica l’esito',
  'program.run':'Esegui una regola collegata','dice.roll':'Tira i dadi','hp.give':'Concedi punti ferita',
  'damage.apply':'Infliggi danni','effect.apply':'Applica un effetto','save.roll':'Richiedi un tiro salvezza',
  'reaction.offer':'Proponi una reazione al possessore','choice.confirm':'Chiedi conferma',
  'movement.push':'Spingi il bersaglio','token.within':'Verifica la distanza','range.check':'Verifica la portata',
  'resource.pay':'Paga il costo della capacità','number.request':'Chiedi una quantità','attack.roll':'Tira per colpire',
  'counter.streak':'Conta i colpi consecutivi','counter.advance':'Conta i colpi sul bersaglio nel turno',
  'turn.valid':'Verifica che il turno sia ancora valido','flow.active':'Verifica che l’azione sia ancora in corso',
  'flow.commit':'Conferma la spesa','state.current':'Ricontrolla i requisiti della capacità',
  'target.resolve':'Individua i bersagli','roll.execute':'Esegui il tiro modificato','turn.mark':'Segna l’uso in questo turno',
  'turn.skip':'Salta la proposta per questo turno','reaction.ready':'Verifica se il possessore può ancora reagire',
  'damage.prevent':'Riduci i danni in arrivo','reaction.reserve':'Riserva la reazione'
};
export const blockText = id => get(blocks,id) ?? labels.get(id) ?? 'Azione da definire';


const descriptions = {
  'choice.pick':'scelta', 'choice.confirm':'conferma', 'dice.roll':'totale del tiro', 'save.roll':'tiro salvezza',
  'attack.roll':'attacco', 'counter.streak':'soglia di colpi consecutivi raggiunta',
  'counter.advance':'soglia di colpi raggiunta', 'reaction.offer':'reazione accettata',
  'reaction.reserve':'reazione riservata','reaction.ready':'reazione disponibile','reaction.available':'reazione disponibile',
  'resource.reserve':'costo riservato','resource.pay':'costo pagato','roll.add':'bonus applicato',
  'state.current':'requisiti ancora validi','turn.valid':'turno ancora valido','roll.execute':'tiro eseguito',
  'flow.active':'azione ancora in corso','flow.commit':'spesa confermata','program.run':'esito della regola collegata',
  'movement.request':'movimento dichiarato','target.resolve':'numero di bersagli','damage.roll':'danni tirati'
};
const at = (rule,name) => Array.isArray(rule?.steps) ? rule.steps.find(s => s?.as === name) : null;
function reference(path,rule) {
  const [name,key,sub] = path.split('.');
  if (name === 'input') {
    if (!key) return 'dati iniziali';
    if (key === 'kind' && rule?.on === 'roll.complete') return 'tipo di tiro';
    if (key === 'kind' && rule?.on === 'spell.target') return 'tipo di creatura';
    if (key === 'amount' && rule?.on === 'damage.before') return 'danni in arrivo';
    if (key === 'amount' && rule?.on === 'damage.rolled') return 'risultato del dado extra';
    if (sub === '0') return 'primo fra ' + lower(inputText(key));
    return lower(inputText(path));
  }
  const local = get({$row:'elemento corrente',$memo:'totale parziale',$index:'posizione corrente'},name);
  if (local) return key ? lower(inputText(key)) + ' · ' + local : local;
  const source = at(rule,name);
  if (key) {
    if (key === 'success' && source?.op === 'save.roll') return 'tiro salvezza superato';
    if (key === 'skip') return 'rinuncia per questo turno';
    if (key === 'feet') return 'distanza percorsa';
    if (key === 'amount' && name === 'cost') return 'costo';
    return lower(get(fields,key) ?? 'dettaglio del risultato');
  }
  if (['token.within','range.check'].includes(source?.op)) return typeof source.args?.feet === 'number'
    ? 'bersaglio entro ' + source.args.feet + ' piedi' : 'bersaglio a portata';
  if (source?.op === 'target.read') return lower(termText(source.args?.key)) + ' del bersaglio';
  if (source?.op === 'counter.streak' && Number.isInteger(source.args?.threshold))
    return 'raggiunti ' + source.args.threshold + ' colpi consecutivi';
  if (source?.op === 'choice.pick' && name === 'style') return 'stile scelto';
  if (source?.op === 'dice.roll' && ['danni','damage'].includes(name)) return 'danni tirati';
  const position = source && rule.steps.indexOf(source) + 1;
  return get(descriptions,source?.op) ?? lower(get(fields,name) ?? get(terms,name)
    ?? (position ? 'risultato del passaggio ' + position : 'risultato precedente'));
}

function expression(value,rule,depth = 0) {
  const show = v => expression(v,rule,depth+1);
  if (value === undefined) return 'da scegliere';
  if (value === null) return 'nessun valore';
  if (typeof value !== 'object') return termText(value);
  if (typeof value.$ref === 'string') return reference(value.$ref,rule);
  if (depth >= 6) return 'valore calcolato';
  if (Array.isArray(value)) {
    if (!value.length) return 'nessuna opzione';
    return short(value.slice(0,4).map(show).join(', ') + (value.length > 4 ? ' e altre opzioni' : ''));
  }
  if (!value.$calc) {
    if (typeof value.selection === 'string') return lower(termText(value.selection));
    if (typeof value.hit === 'boolean') return !value.hit ? 'colpo mancato' : value.critical ? 'colpo critico' : 'colpo a segno';
    if (typeof value.success === 'boolean') return value.success ? 'successo' : 'fallimento';
    if (Object.hasOwn(value,'feet')) return show(value.feet) + ' piedi';
    const pairs = Object.entries(value);
    if (!pairs.length) return 'nessun dettaglio';
    return short(pairs.slice(0,3).map(([k,v]) => lower(inputText(k)) + ' ' + show(v)).join(', '));
  }
  const op = value.$calc;
  const args = Array.isArray(value.args) ? value.args : [];
  const [a,b,c] = args;
  const left = show(a);
  const right = show(b);
  const all = separator => short([left,right,...args.slice(2,5).map(show)].slice(0,args.length).join(separator)
    + (args.length > 5 ? '…' : ''));
  switch (op) {
    case 'eq': case 'ne': {
      const match = op === 'eq';
      if (b === null) return left + (match ? ' assente' : ' disponibile');
      if (typeof b === 'boolean') {
        const yes = b === match;
        const path = a?.$calc === 'coalesce' ? a.args?.[0]?.$ref : a?.$ref;
        if (typeof path === 'string' && at(rule,path.split('.')[0])?.op === 'save.roll')
          return 'tiro salvezza ' + (yes ? 'superato' : 'fallito');
        return yes ? left : 'non risulta ' + left;
      }
      return left + (match ? ' è ' : ' non è ') + right;
    }
    case 'gt': return left + ' oltre ' + right;
    case 'gte': return left + ' almeno ' + right;
    case 'lt': return left + ' sotto ' + right;
    case 'lte': return left + ' al massimo ' + right;
    case 'not': return a?.$calc === 'eq' ? show({$calc:'ne',args:a.args}) : 'non (' + left + ')';
    case 'and': case 'or': {
      const nested = (text,i) => args[i]?.$calc === (op === 'and' ? 'or' : 'and') ? '('+text+')' : text;
      return short([left,right,...args.slice(2,5).map(show)].slice(0,args.length).map(nested)
        .join(op === 'and' ? ' e ' : ' oppure ') + (args.length > 5 ? '…' : ''));
    }
    case 'if': return left === 'colpo critico' ? right + ' sul critico, altrimenti ' + show(c)
      : right + ' se ' + left + ', altrimenti ' + show(c);
    case 'includes':
      if (Array.isArray(a) && a.length === 2 && a.includes(true) && a.includes(false) && b?.$ref?.endsWith?.('.hit'))
        return 'attacco risolto, anche se mancato';
      return Array.isArray(a) ? right + ' tra ' + left : left + ' contiene ' + right;
    case 'startsWith': return left + ' inizia con ' + right;
    case 'length': return 'numero di ' + left;
    case 'coalesce': return all(' o, se manca, ');
    case 'fold': return 'accumula i risultati di ' + left + ' partendo da ' + right;
    case 'add': return all(' + ');
    case 'sub': return all(' − ');
    case 'mul': return all(' × ');
    case 'div': return all(' ÷ ');
    case 'min': return 'il minore tra ' + all(' e ');
    case 'max': return 'il maggiore tra ' + all(' e ');
    case 'floor': return left + ' arrotondato per difetto';
    case 'ceil': return left + ' arrotondato per eccesso';
    case 'round': return left + ' arrotondato';
    case 'abs': return 'valore assoluto di ' + left;
    default: return 'valore calcolato';
  }
}
export function valueText(value,rule) {
  return short(expression(value,rule));
}

// A noun phrase is useful in a field. In a "se" branch, the same value
// needs a verb, and an unavailable roll must stay distinct from a failure.
const clauses = {
  'attacco a segno':'l’attacco va a segno','colpo critico':'il colpo è critico',
  'attacco risolto, anche se mancato':'l’attacco è stato risolto, anche se mancato',
  'tiro salvezza fallito':'il tiro salvezza è fallito','tiro salvezza superato':'il tiro salvezza è superato',
  'danni tirati disponibile':'il tiro dei danni è completato','danni tirati assente':'manca il tiro dei danni',
  'reazione accettata':'il possessore accetta la reazione','reazione disponibile':'la reazione è disponibile',
  'reazione riservata':'la reazione è stata riservata','costo riservato':'il costo è stato riservato',
  'costo pagato':'il costo è stato pagato','costo':'è previsto un costo',
  'turno ancora valido':'il turno è ancora valido','azione ancora in corso':'l’azione è ancora in corso',
  'combattimento in corso':'è in corso un combattimento','tiro eseguito':'il tiro è stato eseguito',
  'requisiti ancora validi':'i requisiti sono ancora soddisfatti','non (tiro già risolto)':'il tiro non è già risolto',
  'movimento dichiarato disponibile':'è stato indicato il movimento','oggetto trattenuto':'il bersaglio trattiene l’oggetto',
  'non (oggetto trattenuto)':'il bersaglio non trattiene l’oggetto','danni oltre 0':'il bersaglio subisce danni',
  'danni in arrivo oltre 0':'ci sono danni in arrivo','usi rimasti oltre 0':'restano usi disponibili',
  'riduzione dei danni oltre 0':'la riduzione è positiva','tipo di creatura è Non morto':'la creatura è un non morto',
  'non (dado gratuito)':'non si usa il dado gratuito','non (arma lanciata)':'l’arma non viene lanciata'
};
export function conditionText(value,rule) {
  const phrase = valueText(value,rule);
  return get(clauses,phrase) ?? phrase.replace(/^bersaglio (entro|a portata)/,'il bersaglio è $1')
    .replace(/^raggiunti /,'sono stati raggiunti ').replace(/^scelta /,'la scelta ')
    .replace(/^stile scelto /,'lo stile scelto ').replace(/^bersagli colpiti è 1\b/,'è stato colpito un solo bersaglio');
}

function diceText(args,v) {
  const count = args.count ?? args.number;
  const sides = args.sides ?? args.faces;
  if (count?.$calc === 'if' && Array.isArray(count.args) && sides != null) {
    const [test,yes,no] = count.args;
    const when = v(test) === 'colpo critico' ? 'in caso di critico' : 'se ' + v(test);
    return v(yes) + 'd' + v(sides) + ' ' + when + ', altrimenti ' + v(no) + 'd' + v(sides);
  }
  const formula = args.formula != null ? v(args.formula) : count == null || sides == null ? 'i dadi'
    : typeof count === 'number' ? v(count)+'d'+v(sides) : 'd'+v(sides)+' in base al valore di «'+v(count)+'»';
  if (args.bonus == null || args.bonus === 0) return formula;
  return formula + (args.bonus < 0 ? ' − ' + Math.abs(args.bonus) : ' + ' + v(args.bonus));
}
export function damageAmount(args) {
  const raw = args.amount ?? args.value;
  return Number.isFinite(raw) && Number.isFinite(args.multiplier) ? Math.floor(raw * args.multiplier) : raw;
}
function damageText(args,v) {
  const type = get({slashing:'taglienti',bludgeoning:'contundenti',piercing:'perforanti',necrotic:'necrotici',
    psychic:'psichici',radiant:'radiosi',acid:'da acido',force:'da forza',cold:'da freddo',fire:'da fuoco',
    lightning:'da fulmine',poison:'da veleno',thunder:'da tuono'},args.type);
  const amount = damageAmount(args);
  const qty = amount == null ? diceText(args,v) : v(amount);
  if (qty === 'danni tirati' || qty === 'totale del tiro' || qty === 'risultato del dado extra')
    return join('il totale del tiro come danni',type);
  if (args.count?.$ref || args.number?.$ref) return join(qty,'· danni',type);
  return join(qty,'danni',type);
}
const signed = (n,v) => (typeof n === 'number' && n >= 0 ? '+' : '') + v(n);
function savingThrow(args,v) {
  const ability = args.ability ?? args.save;
  return join('tiro salvezza',ability && 'su ' + v(ability),args.dc != null && 'con CD ' + v(args.dc).replace(/^CD /,''),
    args.disadvantage === true && 'con svantaggio');
}
function effectText(args,v,self) {
  const target = self || args.recipients?.selection === 'self' ? 'a chi usa la capacità' :
    args.recipients?.selection === 'targets' ? 'ai bersagli' : '';
  const time = args.seconds;
  const duration = Number.isInteger(time) && time > 0 && time % 60 === 0
    ? (time/60) + plural(time/60,' minuto',' minuti') : time != null ? v(time) + ' secondi' : '';
  const changes = Array.isArray(args.changes) ? args.changes : [];
  const rollBonus = changes.find(row => Array.isArray(row) && row[0] === 'attacks')?.[1];
  const saveBonus = changes.find(row => Array.isArray(row) && row[0] === 'allSaves')?.[1];
  let what = args.label ? readable(args.label,'un effetto') : 'un effetto';
  if (rollBonus && saveBonus === rollBonus) {
    const bonus = v(rollBonus);
    what = (/^\d/.test(bonus) ? '+' : '') + bonus + ' ai tiri per colpire e ai tiri salvezza';
  }
  return join(what,target,duration && 'per '+duration,args.concentration === true && 'con concentrazione');
}


function stepPhrase(step,rule) {
  const {op,as} = step;
  const a = step.args ?? {};
  const v = value => valueText(value,rule);
  const uses = n => join(v(n),plural(n,'uso','usi'));
  switch (op) {
    case 'guard': return 'Prosegui solo se ' + conditionText(a.test,rule);
    case 'set': {
      if (as === 'recipients' && a.value?.selection === 'targets') return 'Considera i bersagli selezionati' +
        (a.value.distinct === true ? ' una sola volta ciascuno' : '');
      const name = get(fields,as);
      return name ? 'Determina ' + lower(name) + ' · ' + v(a.value) : 'Ricorda ' + v(a.value);
    }
    case 'return':
      if (a.value === true) return 'Concludi con successo';
      if (a.value === false) return 'Concludi con esito negativo';
      if (a.value == null) return 'Concludi senza un risultato';
      if (rule?.on === 'reaction.inspect.recipient' && a.value?.$calc === 'if')
        return 'Indica chi può rispondere alla reazione in base ai giocatori connessi';
      if (a.value && typeof a.value === 'object' && !a.value.$calc && !a.value.$ref && !Array.isArray(a.value))
        return 'Concludi e indica ' + Object.keys(a.value).slice(0,4).map(k => lower(inputText(k))).join(', ');
      return 'Concludi · ' + v(a.value);
    case 'program.run': return 'Prosegui con la regola collegata';
    case 'range.check': case 'token.within': return join('Controlla se il bersaglio è entro',v(a.feet),'piedi',
      a.wallsBlock === true && 'senza muri in mezzo');
    case 'attack.roll': return join('Tira per colpire',a.mode && lower(v(a.mode)),a.spell === true && 'con un incantesimo');
    case 'counter.streak': return 'Conta fino a ' + v(a.threshold) + ' colpi consecutivi sullo stesso bersaglio nel turno. Un mancato azzera la serie';
    case 'counter.advance': return 'Conta fino a ' + v(a.threshold) + ' colpi sullo stesso bersaglio nel turno';
    case 'dice.roll': return 'Tira ' + diceText(a,v);
    case 'roll.saveDamage': return join('Tira',damageText(a,v),'·',savingThrow(a,v),a.half && 'per dimezzare i danni');
    case 'save.roll': return 'Chiedi un ' + savingThrow(a,v);
    case 'roll.cast': return a.save ? 'Risolvi l’incantesimo con un ' + savingThrow(a,v) : 'Risolvi il tiro dell’incantesimo';
    case 'condition.apply': return 'Applica la condizione ' + v(a.status ?? a.condition);
    case 'condition.remove': return a.allowed ? 'Rimuovi le condizioni ammesse · ' + v(a.allowed)
      : a.status ? 'Rimuovi la condizione ' + v(a.status) : blockText(op);
    case 'effect.apply': case 'effect.self': return 'Applica ' + effectText(a,v,op === 'effect.self');
    case 'effect.remove': return a.kind ? 'Rimuovi l’effetto ' + v(a.kind) : 'Rimuovi l’effetto';
    case 'damage.apply': case 'damage.deal': return 'Infliggi ' + damageText(a,v);
    case 'damage.capped': return 'Infliggi ' + damageText(a,v) + ', lasciando almeno ' + v(a.minimum) + ' PF';
    case 'damage.addFlat': case 'damage.addDice': return 'Aggiungi ' + damageText(a,v);
    case 'damage.prevent': return v(a.amount) === 'riduzione dei danni' ? 'Applica la riduzione calcolata' : 'Riduci i danni di ' + v(a.amount);
    case 'damage.secondary': return 'Infliggi ' + damageText(a,v) + ' al bersaglio secondario';
    case 'hp.temporary': return 'Concedi PF temporanei pari a ' + v(a.amount);
    case 'hp.give': case 'hp.heal': case 'healing.grant': return join('Concedi',
      ['temphp','temporary'].includes(a.type) ? 'PF temporanei' : 'PF di cura',a.self === true && 'a chi usa la capacità',
      '·',a.amount != null ? v(a.amount) : diceText(a,v));
    case 'reaction.offer': return join('Proponi',readable(a.label,'una reazione'),'al possessore',
      a.bonus != null && '· bonus ' + signed(a.bonus,v));
    case 'reaction.reserve': return 'Riserva la reazione' + (a.item ? ' e un uso della capacità' : '');
    case 'roll.add': return 'Applica ' + signed(a.value ?? a.amount,v) + ' al tiro';
    case 'defence.raise': return 'Aumenta la Classe Armatura di ' + v(a.amount);
    case 'choice.pick': {
      const options = Array.isArray(a.labels) ? a.labels : a.options;
      const ask = a.owner === 'target' ? 'Chiedi al bersaglio di scegliere' : 'Scegli';
      return join(ask,Array.isArray(options) && options.length ? 'tra ' + v(options) : 'una delle opzioni');
    }
    case 'choice.confirm': return join('Chiedi conferma',a.label && '· '+v(a.label));
    case 'number.request': return join('Chiedi una quantità',a.minimum != null && 'da '+v(a.minimum),
      a.maximum != null && 'fino a '+v(a.maximum));
    case 'movement.push': return (a.optional ? 'Proponi di spingere' : 'Spingi') + ' il bersaglio di ' + v(a.feet) + ' piedi';
    case 'movement.request': return 'Chiedi quanti piedi sono stati percorsi · 1d' + v(a.sides) + ' ogni ' + v(a.step) + ' piedi';
    case 'target.read': return 'Controlla ' + v(a.key) + ' del bersaglio';
    case 'dice.publish': return 'Mostra in chat i danni iniziali e la riduzione';
    case 'notice.show': case 'message.send': return join('Mostra un messaggio',readable(a.text) && '· ' + readable(a.text));
    case 'resource.pay': case 'resource.reserve': case 'resource.refund': {
      const verb = op === 'resource.pay' ? 'Spendi' : op === 'resource.refund' ? 'Restituisci' : 'Riserva';
      const what = a.amount != null && v(a.amount) !== 'costo' ? uses(a.amount) : a.slot ? 'lo slot' : a.item ? 'un uso della capacità' : 'il costo';
      return join(verb,what,a.reaction === true && 'e la reazione',step.rollback && 'con rimborso se annullato');
    }
    default: return blockText(op);
  }
}

export function stepText(step,rule,{includeWhen=true}={}) {
  if (!step || typeof step !== 'object') return 'Azione da definire';
  const phrase = stepPhrase(step,rule);
  return includeWhen && step.when !== undefined ? 'Se ' + conditionText(step.when,rule) + ', ' + lower(phrase) : phrase;
}

const outcomes = {
  'range.check':['Bersaglio a portata','Bersaglio fuori portata'],
  'token.within':['Distanza consentita','Distanza o visuale non valide'],
  'reaction.offer':['Reazione accettata','Reazione non accettata'],
  'reaction.ready':['Reazione disponibile','Reazione non disponibile'],
  'reaction.reserve':['Reazione riservata','Reazione non riservata'],
  'state.current':['Requisiti soddisfatti','Requisiti non più soddisfatti'],
  'turn.valid':['Turno valido','Turno non più valido'],
  'flow.active':['Azione in corso','Azione non più disponibile'],
  'flow.commit':['Spesa confermata','Spesa non confermata'],
  'choice.confirm':['Confermato','Rifiutato'],
  'roll.execute':['Tiro eseguito','Tiro non riuscito'],
  'resource.pay':['Costo pagato','Costo non pagato'],
  'resource.reserve':['Costo riservato','Costo non riservato'],
  'counter.advance':['Soglia di colpi raggiunta','Soglia non attivata']
};
export function resultText(event = {}) {
  const {op,result:r} = event;
  const a = event.args ?? {};
  const v = value => valueText(value);
  if (event.refund || op === 'resource.refund') return 'Costo rimborsato';
  if (r === null) return 'Nessun risultato';
  if (typeof r === 'boolean' && get(outcomes,op)) return outcomes[op][r ? 0 : 1];
  switch (op) {
    case 'attack.roll':
      if (r?.hit === false) return 'Attacco mancato';
      if (r?.critical === true) return 'Colpo critico';
      if (r?.hit === true) return 'Colpo a segno';
      break;
    case 'counter.streak':
      if (a.hit === false) return 'Colpo mancato · serie azzerata';
      if (r === true) return 'Raggiunti ' + v(a.threshold) + ' colpi consecutivi';
      if (r === false) return 'Soglia di colpi consecutivi non attivata';
      break;
    case 'dice.roll': if (typeof r === 'number') return diceText(a,v) + ' · totale ' + v(r); break;
    case 'save.roll': {
      const success = typeof r === 'boolean' ? r : r?.success;
      if (typeof success === 'boolean') return upper(savingThrow(a,v)) + (success ? ' superato' : ' fallito');
      break;
    }
    case 'choice.pick': {
      const index = Array.isArray(a.options) ? a.options.indexOf(r) : -1;
      if (r !== undefined) return 'Scelta · ' + v(a.labels?.[index] ?? r);
      break;
    }
    case 'movement.request': if (r?.skip) return 'Movimento saltato';
      if (r?.feet != null) return r.feet + ' piedi percorsi';
      if (r?.dice != null) return r.dice + ' dadi extra';
      break;
    case 'target.read': if (typeof r === 'number') return join(v(r),v(a.key)); break;
    case 'target.resolve': if (typeof r === 'number') return join(v(r),plural(r,'bersaglio','bersagli')); break;
    case 'roll.add': return r === false ? 'Tiro invariato' : signed(a.value ?? a.amount,v) + ' al tiro';
    case 'damage.apply': case 'damage.deal': return r === false ? 'Danni non applicati' : damageText(a,v);
    case 'damage.addDice': return r === false ? 'Nessun dado aggiunto' : 'Dadi extra · ' + diceText(a,v);
    case 'damage.prevent': return r === false ? 'Nessuna riduzione' : v(a.amount) + ' danni evitati';
    case 'effect.apply': case 'effect.self': return r === false ? 'Effetto non applicato' : upper(effectText(a,v,op === 'effect.self'));
    case 'condition.apply': return r === false ? 'Condizione non applicata' : 'Condizione · ' + v(a.status ?? a.condition);
    case 'movement.push': return r === false ? 'Spinta non eseguita' : 'Spinta di ' + v(a.feet) + ' piedi';
    case 'hp.give': case 'hp.temporary': case 'hp.heal': return r === false ? 'PF invariati' :
      join(signed(a.amount,v),op === 'hp.temporary' || ['temphp','temporary'].includes(a.type) ? 'PF temporanei' : 'PF');
  }
  return r === undefined ? stepText(event) : valueText(r);
}
