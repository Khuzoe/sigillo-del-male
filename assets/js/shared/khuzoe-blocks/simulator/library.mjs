// Indice locale per programmi. Un programma può appartenere a molti profili,
// anche di edizioni diverse. I riferimenti mantengono sempre l'ID del motore.
const words = text => String(text ?? '').replace(/([a-z])([A-Z])/g,'$1 $2')
  .replace(/[’']/g,'').replace(/[^\p{L}\d]+/gu,' ').trim();
const normalize = text => words(String(text ?? '').normalize('NFD').replace(/\p{M}/gu,'')).toLowerCase();
const compact = text => normalize(text).replaceAll(' ','');
const title = text => words(text).replace(/(^| )\p{L}/gu,x => x.toUpperCase());
const join = (...parts) => parts.filter(Boolean).join(' · ');
const categories = new Map(Object.entries({
  spell:'Incantesimo', feat:'Capacità', weapon:'Arma', consumable:'Consumabile', campaign:'Campagna'
}));
const phases = new Map(Object.entries({
  'recipe.use':'Attivazione', 'recipe.prepare':'Preparazione', 'recipe.resolve':'Risoluzione',
  'recipe.command':'Comando', 'recipe.variant':'Variante', 'recipe.recipient':'Destinatario',
  'cast.finish':'Fine lancio', 'spell.finish':'Fine incantesimo', 'spell.cast':'Lancio',
  'spell.resolve':'Risoluzione', 'spell.pulse':'Impulso', 'spell.target':'Bersaglio',
  'spell.prepare':'Preparazione del lancio', 'sheet.configure':'Configurazione scheda',
  'sheet.prepare':'Preparazione scheda', 'action.activate':'Attivazione', 'action.use':'Azione',
  'actor.prepare':'Preparazione personaggio', 'area.event':'Evento di area',
  'summon.prepare':'Preparazione evocazione', 'feature.use':'Uso della capacità',
  'movement.authorize':'Verifica movimento', 'attack.hit':'Colpo a segno',
  'attack.beforeDamage':'Prima del danno', 'attack.prepare':'Preparazione attacco',
  'effect.prepare':'Preparazione effetto', 'activity.rider':'Effetto aggiuntivo',
  'activity.use':'Uso attività', 'damage.before':'Prima del danno', 'damage.after':'Dopo il danno',
  'damage.applied':'Danno applicato', 'damage.rolled':'Danno tirato',
  'choice.configure':'Opzioni', 'turn.start':'Inizio turno', 'turn.end':'Fine turno',
  'damage.prepare':'Preparazione danno', 'roll.check':'Verifica tiro', 'roll.complete':'Tiro completato',
  'activity.visible':'Visibilità azione', 'grant.visible':'Visibilità concessione',
  'activity.inspect':'Disponibilità', 'activity.complete':'Completamento', 'target.prepare':'Preparazione bersaglio',
  'target.source':'Origine bersaglio', 'feature.prepare':'Preparazione capacità',
  'movement.preview':'Anteprima movimento', 'attack.inspect':'Verifica attacco', 'attack.start':'Avvio attacco',
  'attack.window':'Finestra di attacco', 'target.secondary':'Bersaglio secondario',
  'effect.configure':'Configurazione effetto', 'damage.roll':'Tiro dei danni'
}));
function phase(id, event) {
  const name = phases.get(event) ?? title(event);
  // I suffissi distinguono più rami che rispondono allo stesso evento.
  const recipe = /^recipe\.(?:prepare\.)?(?:subclass|talent)\.\d+\.(.+)$/.exec(id);
  if (recipe) return join(name,recipe[1].split('.').map(x => x.replace(/^level/,'Liv. ')
    .replace(/^pick(\d+)$/,(_,n) => 'Opz. ' + (Number(n) + 1))).join(' · '));
  const suffix = id.split('.').at(-1);
  if (event === 'recipe.use' || suffix === event.split('.').at(-1)) return name;
  return join(name,title(suffix));
}

// Stesso ordine di visita del compilatore. L'indice lavora sull'export già
// verificato e può così evitare una seconda compilazione per leggere gli input.
function inputsFor(steps) {
  const reads = new Set();
  function visit(value) {
    if (!value || typeof value !== 'object') return;
    if (typeof value.$ref === 'string') {
      if (value.$ref === 'input' || value.$ref.startsWith('input.')) reads.add(value.$ref);
      return;
    }
    for (const child of Object.values(value)) visit(child);
  }
  for (const {op,when,args} of steps) {
    visit(when);
    if (op === 'guard') {
      visit(args.test);
      visit(args.otherwise);
    } else visit(args);
  }
  return Object.freeze([...reads]);
}

function makeProfile(row,index,labels) {
  const {identifier,type,group,source,subclass,edition,status} = row;
  const aliases = Object.freeze([...(row.aliases ?? [])]);
  const category = join(categories.get(type) ?? title(type), title(row.class), title(subclass));
  const label = labels.get(compact(identifier)) ?? title(identifier);
  const profile = Object.freeze({index,identifier,label,type,group,source,subclass,class:row.class,aliases,
    edition:edition ?? null,status,category});
  const names = [identifier,...aliases].map(compact);
  const text = normalize([identifier,label,...aliases,type,group,category,edition,source].join(' '));
  return {profile,names,text};
}

function record(program,links) {
  const {id,event,example,inputs,phase} = program;
  const profiles = Object.freeze(links.map(link => link.profile));
  const first = profiles[0];
  const singleName = first && profiles.every(x => x.identifier === first.identifier);
  const edition = first && profiles.every(x => x.edition === first.edition) ? first.edition : null;
  const category = first && profiles.every(x => x.category === first.category)
    ? first.category : profiles.length ? 'Programma condiviso' : 'Programma';
  const label = example?.title || (singleName ? first.label : title(id));
  const detail = example?.subtitle || (links.some(link => link.entry) ? phases.get(event) ?? title(event) : phase);
  const years = [...new Set(profiles.map(x => x.edition).filter(Boolean))].sort().join(' / ');
  const version = years && !detail.includes(years) ? years : '';
  return Object.freeze({
    id, title:label, subtitle:join(version,category,detail), event, edition, inputs, phase,
    entry:links.some(link => link.entry), root:links.some(link => link.root),
    profile:profiles.length === 1 ? first : null, profiles, example:Boolean(example),
    partial:profiles.some(p => p.status === 'partial')
  });
}

function yearFilter(edition) {
  if (edition === '' || edition == null) return null;
  if (['2014','2024',2014,2024].includes(edition)) return Number(edition);
  throw TypeError('Edizione non valida');
}

export function createLibrary({manifest,directory,examples = []}) {
  if (!Array.isArray(manifest?.rules) || !Array.isArray(directory?.rows) || directory.version !== manifest.version)
    throw TypeError('Indice incompatibile con il manifesto');
  const presets = new Map(examples.map(x => [x.id,x]));
  const operations = new Set();
  const programs = new Map();
  for (const {id,on,steps} of manifest.rules) {
    if (programs.has(id)) throw TypeError('Programma duplicato · ' + id);
    const example = presets.get(id);
    const detail = phase(id,on);
    const calls = new Set(steps.flatMap(s => s.rollback ? [s.op,s.rollback] : [s.op]));
    for (const op of calls) operations.add(op);
    const text = normalize([id,on,detail,example?.title,example?.subtitle,example?.description,...calls].join(' '));
    programs.set(id,{id,key:normalize(id),event:on,phase:detail,example,inputs:inputsFor(steps),text,links:[],calls});
  }
  const labels = new Map(examples.map(x => [compact(x.title),x.title]));
  const profiles = directory.rows.map((row,i) => makeProfile(row,i,labels));
  directory.rows.forEach((row,i) => {
    const roots = new Set(row.roots);
    for (const id of row.programs) {
      const program = programs.get(id);
      if (!program) throw TypeError('Programma mancante · ' + id);
      program.links.push({profile:profiles[i].profile,entry:row.entry === id,root:roots.has(id),first:row.roots[0] === id});
    }
  });
  const ordered = [...presets.keys()].map(id => programs.get(id)).filter(Boolean);
  for (const program of programs.values()) if (!program.example) ordered.push(program);

  function get(id,{edition = '',profile} = {}) {
    const p = programs.get(id);
    if (!p) return null;
    const year = yearFilter(edition);
    if (!year && profile == null) return record(p,p.links);
    const links = p.links.filter(link => (!year || link.profile.edition === year) &&
      (profile == null || link.profile.index === (profile.index ?? profile)));
    return links.length ? record(p,links) : null;
  }

  function search(query = '',{edition = '',limit = 40,using} = {}) {
    if (using && !operations.has(using)) return [];
    const year = yearFilter(edition);
    const size = limit === Infinity ? programs.size : Math.min(Math.floor(limit),programs.size);
    if (!(size > 0)) return [];
    const phrase = normalize(query);
    const terms = phrase ? phrase.split(' ') : [];
    const joined = phrase.replaceAll(' ','');
    // Calcola le corrispondenze del profilo una volta sola. Alcuni programmi
    // condivisi sono collegati a più di mille profili.
    const scores = profiles.map(({profile,text,names}) => {
      if (year && profile.edition !== year) return -1;
      if (!phrase) return 1;
      if (names.includes(joined)) return 80;
      if (names.some(name => name.startsWith(joined))) return 60;
      return terms.every(t => text.includes(t)) ? 40 : 0;
    });
    const buckets = [];
    for (const program of ordered) {
      if (using && !program.calls.has(using)) continue;
      const missing = terms.filter(t => !program.text.includes(t));
      let best = -1;
      let selected = [];
      for (const link of program.links) {
        const {index} = link.profile;
        const score = scores[index];
        if (score < 0 || (score === 0 && !missing.every(t => profiles[index].text.includes(t)))) continue;
        if (score > best) { best = score; selected = [link]; }
        else if (score === best) selected.push(link);
      }
      if (program.links.length ? best < 0 : year || missing.length) continue;
      const dedicated = program.links.length === 1;
      const rank = selected.some(x => x.entry) ? 12 : selected.some(x => x.first) ? 8 :
        selected.some(x => x.root) ? (dedicated ? 6 : 4) : 0;
      const exact = phrase && program.key === phrase;
      const score = exact ? 200 : program.example ? 100 + Math.max(0,best) : Math.max(0,best) + rank;
      (buckets[score] ??= []).push({program,selected});
    }
    // Numero fisso di priorità. Non riordiniamo tutti i programmi a ogni tasto.
    const rows = [];
    for (let score = buckets.length - 1; score >= 0; score--) {
      for (const {program,selected} of buckets[score] ?? []) {
        rows.push(record(program,selected));
        if (rows.length === size) return rows;
      }
    }
    return rows;
  }
  return Object.freeze({search,get,stats:Object.freeze({profiles:profiles.length,programs:programs.size})});
}
