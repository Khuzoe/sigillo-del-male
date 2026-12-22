import { checkManifest } from '../index.mjs';
import { inputText, termText } from '../game-text.mjs';
import { affected, FEET, initialBoard, readBoard } from '../simulator/geometry.mjs';
import { mapProfile } from '../simulator/spatial.mjs';
import { examples } from '../simulator/examples.mjs';

const words = text => String(text ?? '').toLowerCase().normalize('NFD')
  .replace(/\p{M}/gu,'').replace(/[^\p{L}\d]+/gu,' ').trim();
const literal = value => typeof value === 'string' && value.trim().length && value.length <= 80;
const list = names => names.slice(0,3).join(', ') + (names.length > 3 ? ' e altre ' + (names.length-3) : '');

// Le singole proposte possono avere condizioni o momenti diversi. Raggruppiamo
// soltanto indizi verificabili per il DM, senza fondere o eseguire le regole.
export function interactions(rows) {
  const groups = new Map(), findings = [];
  function track(ability,kind,label = '') {
    const id = kind + '/' + label;
    if (!groups.has(id)) groups.set(id,{kind,label,abilities:new Map()});
    groups.get(id).abilities.set(ability.key,ability);
  }
  const names = rows.map(r => [r.ability,words(r.ability.name)]);
  const generic = new Set(['attacco','attack','azione','action','reazione','reaction','capacita','ability','spell','incantesimo']);
  for (const {ability,project} of rows) {
    const text = ' ' + words(ability.description) + ' ';
    const ownName = words(ability.name);
    const mentioned = names.filter(([other,name]) => other.key !== ability.key && name.length >= 4 &&
      !generic.has(name) && name !== ownName && text.includes(' '+name+' ')).map(([other]) => other);
    if (mentioned.length) findings.push({level:'info',keys:[ability.key,...mentioned.map(a=>a.key)],
      text:ability.name+' cita '+list([...new Set(mentioned.map(a=>a.name))])+'. Verifica la sequenza e il numero di utilizzi.'});
    if (['reazione','reaction'].includes(words(ability.kind))) track(ability,'reaction');
    if (!project) continue;
    track(ability,'entry',project.entry);
    const rules = new Map(project.manifest.rules.map(r=>[r.id,r]));
    const active = new Set([project.entry]);
    for (const id of active) for (const {op,args:a={}} of rules.get(id)?.steps ?? []) {
      if (literal(a.program)) active.add(a.program);
      if (Array.isArray(a.programs)) for (const child of a.programs) if (literal(child)) active.add(child);
      if (['reaction.reserve','reaction.claim','reaction.offer'].includes(op) ||
          (op==='resource.reserve' && a.reaction===true)) track(ability,'reaction');
      if (['damage.prevent','damage.negate','damage.transfer','damage.defer'].includes(op)) track(ability,'defense');
      if ((op==='effect.apply' && a.concentration === true) || (op==='area.create' && a.focus===true))
        track(ability,'focus');
      if (['resource.pay','resource.reserve'].includes(op) && literal(a.pool) &&
          !['item','self','own','activity'].includes(a.pool)) track(ability,'pool',a.pool);
      if (['counter.streak','counter.advance'].includes(op) && literal(a.family)) track(ability,'counter',a.family);
      if (['condition.apply','status.apply','effect.apply'].includes(op)) {
        const states = [a.status,a.condition,...(Array.isArray(a.statuses) ? a.statuses : [])];
        for (const state of states) if (literal(state)) track(ability,'condition',state);
      }
    }
  }
  for (const {kind,label,abilities} of groups.values()) {
    if (abilities.size<2) continue;
    const subjects = list([...abilities.values()].map(a=>a.name));
    const advice = {
      reaction:'Prova a usare la seconda reazione dopo aver speso la prima.',
      defense:'Prova entrambe le difese sullo stesso colpo e verifica quanti danni restano.',
      focus:'Verifica quale effetto termina se cambia la concentrazione.',
      pool:'Controlla se gli usi della riserva «'+termText(label)+'» vanno scalati una sola volta.',
      condition:'Verifica la durata di «'+termText(label)+'» se più capacità la applicano.',
      counter:'Controlla se i colpi di queste capacità devono far avanzare la stessa serie.',
      entry:'Le capacità usano la stessa regola iniziale. Verifica che il collegamento sia voluto.'
    };
    findings.push({keys:[...abilities.keys()],level:['defense','counter','entry'].includes(kind)?'warning':'info',
      text:subjects+'. '+advice[kind]});
  }
  return findings.sort((a,b) => Number(b.level==='warning') - Number(a.level==='warning'));
}

function present(input,path) {
  for (const key of path.split('.').slice(1)) {
    if (input == null || !Object.hasOwn(input,key)) return false;
    input = input[key];
  }
  return true;
}

const shapes = {circle:'Cerchio',cone:'Cono',line:'Linea',square:'Quadrato'};
function trialBoard(profile,ability,preset,notes) {
  const board = initialBoard();
  const actor = board.tokens[0];
  const name = String(ability.actorName ?? '').replace(/[<>\p{Cc}]/gu,' ').trim();
  actor.name = name && name.length <= 26 ? name : 'PNG';
  const area = ability.area ?? preset;
  if (area && profile.multi && Object.hasOwn(shapes,area.shape) && Number.isInteger(area.size)
      && area.size >= FEET && area.size <= 60 && area.size % FEET === 0) {
    const {size,shape} = area;
    board.shape = shape;
    board.size = size;
    if (shape==='cone' || shape==='line') {
      Object.assign(board.tokens[1],{x:4,y:5});
      Object.assign(board.tokens[2],{x:5,y:shape==='line' ? 5 : 4});
    } else Object.assign(board.tokens[2],board.aim);
    notes.push(shapes[shape]+' di '+size+' piedi '+(ability.area ? 'dalla scheda.' : 'come esempio.'));
  } else {
    if (area && profile.multi) notes.push('Regola l’area a mano per rispettare le misure della capacità.');
    if (profile.multi) board.selected.push('t3');
    const range = profile.range ?? ability.range;
    if (range > 0 && range < 10) board.tokens[1].x = actor.x + 1;
  }
  const count = affected(board).length;
  notes.push('Mappa con '+count+(count===1 ? ' bersaglio.' : ' bersagli.')+
    (profile.range != null ? ' Riprova oltre '+profile.range+' piedi.' : ''));
  return readBoard(board);
}

// Prepara una copia per il simulatore. Solo dati dello scenario: nessun
// cambiamento ai blocchi, ai costi, ai tiri scelti o alla scheda di origine.
export function prepareTrial(source,ability) {
  const project = structuredClone(source);
  const notes = [];
  const {manifest,entry} = project;
  const {inputs,ports,on} = checkManifest(manifest).describe(entry);
  const rules = new Map(manifest.rules.map(r=>[r.id,r]));
  const profile = mapProfile(rules.get(entry),id=>rules.get(id));
  const trial = project.trial ??= {};
  const input = trial.input ??= {};
  trial.replies ??= {};
  trial.iterations ??= {};
  function fill(key,value,note) {
    if (!inputs.includes('input.'+key) || Object.hasOwn(input,key)) return;
    input[key] = value;
    notes.push(note);
  }
  for (const [key,label,min] of [['dc','CD',1],['level','Livello',0]]) {
    const value = ability[key];
    if (!Number.isInteger(value) || value<min || !inputs.includes('input.'+key)) continue;
    fill(key,value,label+' '+value+' dalla scheda.');
    if (input[key]!==value) notes.push(label+' '+value+' nella scheda. Verifica il valore già impostato nella prova.');
  }
  if (on==='damage.before') {
    for (const key of ['amount','damage']) fill(key,17,'Esempio con 17 danni in arrivo.');
  }
  if (on==='attack.hit') fill('hit',true,'La prova parte da un colpo a segno.');
  if (ports.includes('counter.streak') && !Object.hasOwn(input,'sequence')) {
    input.sequence = {previous:[]};
    notes.push('Prova il primo attacco e poi quello dopo un colpo a segno.');
  }
  if (!trial.map && (profile.spatial || profile.needsOne || profile.multi)) {
    const preset = examples.find(e=>e.id===entry)?.mapPreset;
    const customRows = trial.iterations['target.each']?.some(rows =>
      rows.length!==2 || rows.some(row=>Object.keys(row).length>0));
    const customRange = profile.hidden.some(op=>trial.replies[op]?.some(v=>
      (op==='token.within' || op==='range.check') ? v!==true : op!=='target.resolve' || v!==1));
    if (customRange || customRows)
      notes.push('Conservati gli esiti e i destinatari già impostati. Passa a Mappa per ricalcolarli.');
    else trial.map = {board:trialBoard(profile,ability,preset,notes)};
  }
  const missing = inputs.filter(path=>!present(input,path)).map(inputText);
  if (missing.length) notes.push('Dati da verificare nella prova · '+list([...new Set(missing)]));
  if (ports.includes('reaction.offer')) notes.push('Prova sia la conferma sia la rinuncia alla reazione.');
  return {project,notes:[...new Set(notes)]};
}
