import { errorsFor, projectFrom, readProject, subset } from './model.mjs';
import { demoBoard } from '../simulator/map-view.mjs';
import { eventText } from '../game-text.mjs';

// Cerca nomi interi. Una citazione di un altro incantesimo nel testo o un
// frammento come "fuoco" non attribuisce al mostro un potere del catalogo.
const compact = value => String(value ?? '').normalize('NFD').toLowerCase().replace(/[^\p{L}\d]/gu,'');
const aliases = new Map([
  ['artificer-infusions','infuse-item'],['ki-points','ki'],['song-of-rest-d4','song-of-rest'],
  ['focus-points','monks-focus'],['eldritch-cannon','create-eldritch-cannon'],['cannone-mistico','create-eldritch-cannon'],
  ['palla di fuoco','fireball'],['mani brucianti','burning hands'],['mani ardenti','burning hands'],
  ['immagine speculare','mirror image'],['immagini speculari','mirror image'],
  ['scaldare il metallo','heat metal'],['riscaldare il metallo','heat metal'],['riscaldare metallo','heat metal'],
  ['scalda metallo','heat metal'],['rigenerazione','regeneration'],['attacco furtivo','sneak attack'],
  ['azione impetuosa','action surge'],['recuperare energie','second wind'],['attacco irruento','reckless attack'],
  ['ira','rage'],['ispirazione bardica','bardic inspiration'],['resistenza della pietra','stones endurance'],
  ['schivata prodigiosa','uncanny dodge'],['virtuosismo della lama','blade flourish'],
  ['fioritura della lama','blade flourish'],['lampo di genio','flash of genius'],['scintilla di genio','flash of genius'],
  ['scudo della fede','shield of faith'],['passo velato','misty step'],['dardo incantato','magic missile'],
  ['cura ferite','cure wounds'],['parola guaritrice','healing word'],['benedizione','bless'],
  ['onda tonante','thunderwave'],['controincantesimo','counterspell'],['pozione di guarigione','potion of healing'],
  ['fulmine','lightning bolt'],['catena di fulmini','chain lightning'],['cono di freddo','cone of cold'],
  ['invisibilità','invisibility'],['invisibilità superiore','greater invisibility'],['velocità','haste'],
  ['lentezza','slow'],['blocca persone','hold person'],['blocca mostri','hold monster'],
  ['paura','fear'],['oscurità','darkness'],['scudo','shield'],['armatura magica','mage armor'],
  ['volare','fly'],['vita falsata','false life'],['scurovisione','darkvision'],['visione del vero','true seeing'],
  ['raggio di gelo','ray of frost'],['fiamma sacra','sacred flame'],['frantumare','shatter'],
  ['disintegrazione','disintegrate'],['dito della morte','finger of death'],['soffio del drago','dragons breath']
].map(([it,en]) => [compact(it),compact(en)]));
const title = name => name.replace(/([a-z])([A-Z])/g,'$1 $2').replace(/[-_]+/g,' ')
  .replace(/(^| )\p{L}/gu,s => s.toUpperCase());
const editionOf = value => [2014,2024].includes(Number(value)) ? Number(value) : null;
const kinds = {spell:'Incantesimo',feat:'Capacità',weapon:'Arma',consumable:'Consumabile',campaign:'Campagna'};

// A campaign profile may have several independent listeners and no single
// executable entry. Show the related mechanics without assigning them by name.
const campaignIndexes=new WeakMap();
export function campaignReference(archive,ability) {
  let index=campaignIndexes.get(archive);
  if(!index){
    index=new Map();
    const rules=archive.rules??new Map(archive.manifest.rules.map(r=>[r.id,r]));
    for(const row of archive.directory.rows){
      if(row.group!=='campaign')continue;
      const roots=(row.roots??[]).map(id=>rules.get(id)).filter(Boolean);
      if(!roots.length)continue;
      const operations=[...new Set(roots.flatMap(r=>r.steps.map(s=>s.op)))].filter(op=>!['set','return','guard','program.run'].includes(op));
      const events=[...new Set(roots.map(r=>r.on))];
      index.set(compact(row.identifier),{events,operations,phases:roots.length});
    }
    campaignIndexes.set(archive,index);
  }
  const found=new Set([ability.identifier,ability.name].map(k=>index.get(compact(k))).filter(Boolean));
  if(found.size===1)return [...found][0];
}

// I profili senza ingresso unico possono contenere decine di funzioni comuni.
// Espone una fase effettiva e identificabile, mai una policy scelta per posizione.
function pickProgram(row,rules,samples) {
  const entry = rules.get(row.entry);
  if (entry && entry.on !== 'sheet.configure') return entry;
  const key = compact(row.identifier);
  const score = rule => {
    if (!rule || /^(policy|response|scaling)\./.test(rule.id) || rule.on === 'sheet.configure') return 0;
    const named = rule.id.split('.').some(segment=>compact(segment)===key);
    const example = compact(samples.get(rule.id)?.title) === key;
    if (!named && !example) return 0;
    return 1 + (example ? 2 : 0) + (named ? 1 : 0) + (rule.on==='spell.cast' ? 3 : 0) +
      (['activity.use','spell.cast','spell.finish','feature.use','cast.finish'].includes(rule.on) ? 5 : 0);
  };
  return (row.roots ?? []).map(id=>rules.get(id)).filter(r=>score(r)>0).sort((a,b)=>score(b)-score(a))[0];
}

function trialFor(rule,ability,sample,related,sheet) {
  const source = sample ?? (rule.steps.some(s => s.op === 'roll.saveDamage') ? related : undefined);
  const input = {...sample?.input};
  const text = JSON.stringify(rule.steps);
  for (const key of ['level','dc','range']) {
    if (!text.includes('"input.'+key+'"')) continue;
    if (key==='range' && !Number.isFinite(source?.input?.range)) continue;
    const value = ability[key] ?? source?.input?.[key];
    if (Number.isFinite(value)) input[key] = value;
  }
  const trial = {input,replies:sample?.replies ?? {},iterations:sample?.iterations ?? {}};
  const preset = ability.area ?? source?.mapPreset;
  if (preset && ['circle','cone','line','square'].includes(preset.shape) &&
      Number.isInteger(preset.size) && preset.size >= 5 && preset.size <= 60 && preset.size%5 === 0) {
    const board = demoBoard({shape:preset.shape,size:preset.size});
    const actor = String(ability.actorName || sheet.name || '').trim();
    if (actor && actor.length<=26 && !/[<>\p{Cc}]/u.test(actor)) board.tokens[0].name = actor;
    trial.map = {board};
  }
  return trial;
}

export function makeNpcCatalog({manifest,directory,examples=[]}) {
  if (!Array.isArray(manifest?.rules) || !Array.isArray(directory?.rows) || directory.version !== manifest.version)
    throw TypeError('Catalogo delle automazioni incompatibile.');
  const rules = new Map(manifest.rules.map(r=>[r.id,r]));
  const samples = new Map(examples.map(e=>[e.id,e]));
  const byName = new Map(examples.map(e=>[compact(e.title),e]));
  const index = new Map();
  for (const row of directory.rows) {
    if (!compact(row.identifier)) continue;
    for (const name of [row.identifier,...(row.aliases ?? [])]) {
      const key = compact(name);
      if (!key) continue;
      if (!index.has(key)) index.set(key,new Set());
      index.get(key).add(row);
    }
  }
  return (ability,sheet={}) => {
    const year = editionOf(ability.edition) ?? editionOf(sheet.edition);
    const name = String(ability.name ?? '').trim();
    const base = name.replace(/\s*\((?:ricarica|recharge|\d+\s*\/)[^()]*\)\s*$/i,'').trim();
    const byId = compact(ability.identifier), byTitle = compact(base);
    const keys = new Set([byId,byTitle].filter(Boolean));
    for (const key of keys) if (aliases.has(key)) keys.add(aliases.get(key));
    const matches = new Set([...keys].flatMap(k=>[...(index.get(k) ?? [])]));
    const type = ability.type ?? (ability.kind==='Incantesimo' ? 'spell' : null);
    const found = [];
    for (const row of matches) {
      const edition = editionOf(row.edition);
      if (year === 2014 && edition === 2024) continue;
      if (type === 'spell' && row.type !== 'spell') continue;
      if (row.type === 'spell' && (type === 'weapon' || ['Tratto','Passiva','Aura'].includes(ability.kind))) continue;
      const rule = pickProgram(row,rules,samples);
      if (!rule) continue;
      const names = [row.identifier,...(row.aliases ?? [])].map(compact);
      const direct = names.includes(byId);
      const conflict = (byId && !direct && !names.includes(aliases.get(byId))) ||
        (byTitle && !names.includes(byTitle) && !names.includes(aliases.get(byTitle)));
      const partial = row.status !== 'program' || row.entry !== rule.id || row.type === 'campaign';
      const compatible = !type || type === row.type;
      const sample = samples.get(rule.id);
      const label = sample?.title ?? title(row.identifier);
      const weight = (direct ? 32 : 0) + (compatible ? 16 : 0) +
        (edition === 2024 ? 8 : edition === 2014 ? 4 : 0) + (partial ? 0 : 2) + (sample ? 1 : 0);
      const family = [row.type,row.identifier,row.class,row.subclass].join('/');
      found.push({row,rule,partial,edition,label,weight,compatible,conflict,sample,family});
    }
    found.sort((a,b)=>b.weight-a.weight);
    const candidates = [];
    const modern = new Set();
    for (const hit of found) {
      if (candidates.length === 6) break;
      const {row,rule,edition,partial,label,compatible,conflict,sample} = hit;
      if (candidates.some(c=>c.id === rule.id) || (edition===2014 && modern.has(hit.family))) continue;
      const fallback = year===2024 && edition===2014;
      const ambiguous = found.some(other=>other.rule.id!==rule.id && other.compatible===compatible &&
        (other.family!==hit.family || (other.edition===edition && !other.partial)));
      const exact = !candidates.length && !partial && !ambiguous && compatible && !conflict && !fallback && name===base;
      const detail = [kinds[row.type],row.subclass,row.class,eventText(rule.on)].filter(Boolean).join(' · ');
      const reason = [detail,fallback ? 'Alternativa 2014' : '', partial ? 'Solo una fase' : '',
        ambiguous ? 'Più profili omonimi' : '',!compatible ? 'Tipo diverso' : '',
        conflict || name!==base ? 'Verifica la variante' : ''].filter(Boolean).join(' · ');
      try {
        const project = readProject(projectFrom({
          title:[sheet.name,name || label].filter(Boolean).join(' · '),
          entry:rule.id,manifest:subset(rules,rule.id),
          trial:trialFor(rule,ability,sample,byName.get(compact(row.identifier)),sheet)
        }));
        if (errorsFor(project).length) continue;
        candidates.push({id:rule.id,name:label,edition,partial,reason,project,exact});
        if (edition===2024 && !partial) modern.add(hit.family);
      } catch { /* Non proporre programmi incompleti o incompatibili con l’editor. */ }
    }
    return candidates;
  };
}
