import { blockText, resultText, stepText, termText, valueText, damageAmount } from '../game-text.mjs';
import { icon } from './icons.mjs';

const sign = n => (n > 0 ? '+' : '') + n;
const status = s => typeof s === 'string' ? termText(s) : '';
const success = e => e.result !== false && e.result !== null;
const simple = s => typeof s === 'string' && !/[{}]/.test(s) && s.length <= 60;
const amount = n => Number.isFinite(n) ? String(n) : '';
const badge = (side, text, tone='gold', key) => ({side,text,tone,key});
const audience = a => a.recipients?.selection === 'self' || a.self === true || a.target === 'self' ? 'actor' : 'target';
const byKind = {roll:'gem',choice:'choice',read:'eye',write:'spark',notify:'notify',control:'next'};

export function sceneRoles(steps) {
  const has = op => steps.some(s => s.op === op);
  if (has('attack.roll')) return ['Chi attacca','Bersaglio'];
  if (has('reaction.offer')) return ['Chi reagisce',has('roll.add') ? 'Chi tira' :
    has('damage.apply') || has('condition.apply') || has('movement.push') ? 'Bersaglio' : ''];
  if (has('hp.give') || has('hp.heal') || has('healing.grant')) return ['Chi cura','Chi riceve'];
  if (has('roll.saveDamage') || has('target.each')) return ['Chi agisce','Bersagli'];
  if (steps.some(s => /^(?:target\.|token\.|damage\.|condition\.|range\.|hp\.|movement\.push|save\.|effect\.)/.test(s.op) ||
    s.args?.owner === 'target')) return ['Chi agisce','Bersaglio'];
  return ['Chi agisce',''];
}

// Una traccia è una sequenza di richieste simulate. Nessuna lettura della
// scheda, nessuna deduzione di PF rimanenti, di tiri o di risorse non forniti.
export function describeCall(e) {
  const {op,args:a={},result:r} = e;
  const out = {icon:byKind[e.kind] ?? 'spark',text:resultText(e),metric:'',focus:'',effects:[]};
  if (out.text === 'Sì' || out.text === 'No') out.text = stepText(e) + ' · ' + out.text;
  const add = (...args) => out.effects.push(badge(...args));
  const n = amount(damageAmount(a));
  const target = audience(a);
  if (e.refund || op === 'resource.refund') {
    out.icon = 'reset';
    if (success(e)) add('actor','Uso restituito','good','resource');
    return out;
  }
  switch (op) {
    case 'range.check': case 'token.within':
      out.metric = r === true ? 'In portata' : r === false ? 'Fuori portata' : '';
      out.icon = 'range'; break;
    case 'target.each':
      if (e.subjects) out.text = !e.subjects.length ? 'Nessun bersaglio nell’area.' :
        'Prova completata per '+e.subjects.map(t => t.name).join(', ')+'.';
      break;
    case 'attack.roll':
      out.metric = r?.hit === false ? 'Mancato' : r?.hit ? r.critical ? 'Critico' : 'Colpito' : '';
      out.focus = 'actor'; out.icon = 'sword'; break;
    case 'save.roll': {
      const passed = typeof r === 'boolean' ? r : r?.success ?? (typeof r?.failed === 'boolean' ? !r.failed : null);
      out.metric = passed === true ? 'Superato' : passed === false ? 'Fallito' : '';
      out.focus = target; out.icon = 'shield'; break;
    }
    case 'dice.roll': out.metric = amount(r); out.icon = 'gem'; break;
    case 'counter.streak':
      out.focus = 'actor'; out.icon = 'bolt';
      out.metric = r === true ? a.threshold + ' di fila' : a.hit === false ? 'Serie persa' : 'Nessun bonus';
      break;
    case 'condition.apply': case 'status.apply':
      out.focus = target; out.icon = 'wind';
      if (success(e)) add(target,status(a.status ?? a.condition) || 'Condizione','bad');
      break;
    case 'effect.apply': case 'effect.self': {
      out.focus = op === 'effect.self' ? 'actor' : target;
      const bonus = Array.isArray(a.changes) ? a.changes.filter(x => Array.isArray(x) &&
        ['attacks','allSaves'].includes(x[0]) && simple(x[1])) : [];
      const both = bonus.some(x => x[0] === 'attacks') && bonus.some(x => x[0] === 'allSaves') &&
        bonus.every(x => x[1] === bonus[0][1]);
      const name = simple(a.label) ? a.label : both ? '+' + bonus[0][1] + ' attacchi e TS' : 'Effetto';
      if (success(e)) add(out.focus,name,both ? 'good' : 'gold');
      out.icon = 'spark'; break;
    }
    case 'damage.capped': case 'damage.apply': case 'damage.deal':
      out.focus = target; out.icon = 'sword';
      if (success(e) && n) add(target,n + ' danni' + (a.minimum ? ' · min. ' + a.minimum + ' PF' : ''),'bad');
      break;
    case 'hp.give': case 'hp.heal': case 'healing.grant': case 'hp.temporary':
      out.focus = target; out.icon = 'heal';
      if (success(e) && n) add(target,sign(a.amount) + (op === 'hp.temporary' || ['temporary','temphp'].includes(a.type) ?
        ' PF temporanei' : ' PF'),'good');
      break;
    case 'damage.prevent':
      out.icon = 'shield';
      if (success(e) && n) add('actor',n + ' danni evitati','good');
      break;
    case 'damage.addDice':
      if (success(e) && a.count && a.sides) add('actor','+' + a.count + 'd' + a.sides + ' danni','good');
      break;
    case 'movement.push':
      out.icon = 'wind'; out.focus = target;
      if (success(e) && a.feet) add(target,'Spinta di ' + a.feet + ' piedi');
      break;
    case 'reaction.offer':
      out.focus = 'actor'; out.icon = 'bolt';
      out.metric = r === true ? 'Accetta' : r === false ? 'Rinuncia' : ''; break;
    case 'resource.pay': case 'resource.reserve': case 'reaction.reserve':
      out.focus = 'actor';
      if (success(e)) add('actor',a.reaction || op === 'reaction.reserve' ? 'Reazione usata' :
        (n || '1') + (op === 'resource.pay' ? (a.amount > 1 ? ' usi spesi' : ' uso speso') :
          (a.amount > 1 ? ' usi riservati' : ' uso riservato')),
        'gold','resource');
      break;
    case 'roll.add':
      out.focus = 'target'; out.icon = 'bolt';
      if (success(e) && Number.isFinite(a.value ?? a.amount)) add('target',sign(a.value ?? a.amount) + ' al tiro','good');
      break;
  }
  return out;
}

export function storyOf(events,board) {
  const frames = [];
  let tags = [], points = board?.tokens;
  function push(frame,e) {
    for (const tag of frame.effects) {
      const ids = !board ? [null] : tag.side==='actor' ? [board.actor] :
        e.subject ? [e.subject.id] : e.subjects?.map(t => t.id) ?? [];
      for (const id of ids) {
        const same = t => t.side === tag.side && t.id === (id ?? undefined);
        tags = [...tags.filter(t => !same(t) || (t.text !== tag.text && (!tag.key || t.key !== tag.key))),
          id ? {...tag,id} : tag].slice(-30);
      }
    }
    frames.push({...frame,tags,event:e,...(points && {points})});
  }
  for (const e of events) {
    if (e.skip || e.type !== 'call') continue;
    const frame = describeCall(e);
    if (e.move) points = e.move.points;
    if (e.area) {
      push({...frame,text:e.area.outcomes.length ? e.area.total+' danni prima delle salvezze' :
        'Nessun bersaglio nell’area.'},e);
      for (const t of e.area.outcomes) push({...frame,icon:'shield',
        text:t.name+' · Tiro salvezza '+(t.success?'superato':'fallito')+' · '+t.damage+' danni',
        effects:[badge('target',t.damage+' danni',t.damage?'bad':'good')]},{...e,subject:t});
      continue;
    }
    if (e.subject) frame.text = e.subject.name+' · '+(e.measured ? e.subject.distance+' piedi · ' : '')+frame.text;
    push(frame,e);
  }
  return frames;
}

const create = (tag,cls,content) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (content !== undefined) el.textContent = content;
  return el;
};

function portrait(side,role,frame) {
  const box = create('div','participant ' + side + (frame.focus === side ? ' active' : ''));
  const token = create('div','medallion');
  token.setAttribute('aria-hidden','true');
  token.append(create('i','portrait'));
  box.append(token,create('strong','role',role));
  return box;
}

export function createScene(root) {
  let timer;
  function stop() { clearTimeout(timer); timer = null; }
  function show({rule,events,question,report,busy,board,onFrame}) {
    stop();
    const frames = storyOf(events,board);
    const [left,right] = sceneRoles([...rule.steps,...events,...(question ? [question] : [])]);
    const opening = rule.steps.find(s => !['set','return','guard'].includes(s.op));
    const empty = {tags:[],icon:'gem',metric:'',text:opening ? stepText(opening,rule) : 'Segui il risultato della prova.'};
    const last = frames.length;
    const canReview = last > 1 && !!report;
    let at = last;
    const stage = create('div','encounter');
    const strip = create('div','story-nav');
    const shown = create('div','story-events');
    const nav = (label,shape,action) => {
      const b = create('button','story-btn');
      b.type = 'button'; b.title = label;
      b.setAttribute('aria-label',label);
      b.append(icon(shape));
      b.onclick = action;
      return b;
    };
    const position = create('span','story-position');
    const previous = nav('Passaggio precedente','prev',() => seek(at-1));
    const next = nav('Passaggio successivo','next',() => seek(at+1));
    const play = nav('Rivedi la prova','play',() => {
      if (timer) { stop(); draw(); return; }
      if (at === last) at = 1;
      tick();
    });
    const slider = create('input');
    slider.type = 'range'; slider.min = '1'; slider.max = String(Math.max(1,last));
    slider.setAttribute('aria-label','Momento della prova');
    slider.oninput = () => seek(Number(slider.value));
    if (canReview) strip.append(previous,play,next,slider,position);
    function tick() {
      if (at < last) timer = setTimeout(() => { at++; tick(); },2250);
      else stop();
      draw();
    }
    function seek(index) {
      stop();
      at = Math.max(1,Math.min(last,index));
      draw();
    }
    function draw() {
      const frame = frames[at-1] ?? empty;
      const now = question ? {icon:byKind[question.kind],text:at ? frame.text : stepText(question,rule),metric:'',tags:frame.tags,
        focus:question.op === 'save.roll' || question.args?.owner === 'target' ? 'target' : 'actor'} : frame;
      const center = create('div','moment');
      center.append(icon(now.icon ?? 'gem'));
      if (now.metric) center.append(create('strong','',now.metric));
      const lineup = create('div','duel' + (!right ? ' solo' : ''));
      lineup.append(portrait('actor',left,now),center);
      if (right) lineup.append(portrait('target',right,now));
      const tags = create('div','signals');
      for (const side of ['actor','target']) {
        const signals = frame.tags.filter(t => t.side === side);
        if (!signals.length) continue;
        const group = create('div','signals-' + side);
        group.append(create('span','signal-name',side === 'actor' ? left : right || 'Destinatario'));
        for (const t of signals) group.append(create('span','signal ' + t.tone,t.text));
        tags.append(group);
      }
      const title = question ? at ? 'Appena successo' : 'A te la scelta' : !report && !busy ? 'Prima della prova' :
        frame.event?.op === 'target.each' && frame.event.subjects ? 'Bersagli coinvolti' :
        !at ? 'Risultato' : blockText(frame.event.op);
      const text = !at && report ? (report.status !== 'done' ? 'La prova si è fermata.' :
        report.value === undefined ? 'Nessuna azione eseguita.' : valueText(report.value,rule)) : now.text;
      const caption = create('div','caption');
      caption.append(create('span','',title),create('p','',text));
      if (board) {
        onFrame(frame);
        shown.replaceChildren(caption);
      } else shown.replaceChildren(lineup,...(tags.childElementCount || canReview ? [tags] : []),caption);
      if (canReview) {
        position.textContent = at + ' / ' + last;
        previous.disabled = at === 1; next.disabled = at === last;
        slider.value = String(at);
        play.title = timer ? 'Pausa' : at === last ? 'Rivedi la prova' : 'Riprendi';
        play.setAttribute('aria-label',play.title);
        play.replaceChildren(icon(timer ? 'pause' : 'play'),create('span','',timer ? 'Pausa' : at === last ? 'Rivedi' : 'Riprendi'));
      }
    }
    stage.append(shown);
    if (canReview) stage.append(strip);
    root.replaceChildren(stage);
    draw();
  }
  return {show,stop};
}
