import { $, node, button } from './view.mjs';
import { icon } from './icons.mjs';
import { addToken, removeToken, moveToken, affected, distanceFeet, readBoard, initialBoard, areaOrigin,
  MAX_TOKENS, COLS, ROWS, FEET } from './geometry.mjs';
import { paintLayer } from './map-layer.mjs';
import { reposition } from './spatial.mjs';

const same = (a,b) => a.x === b.x && a.y === b.y;
const atCell = (board,p) => board.tokens.find(t => same(t,p));
const clamp = (n,max) => Math.min(max-1,Math.max(0,n));
const arrows = {ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]};
const sizes = {circle:'Raggio',square:'Lato',cone:'Lunghezza',line:'Lunghezza'};
const count = n => !n ? 'Nessun bersaglio' : n + (n===1 ? ' bersaglio' : ' bersagli');

export function demoBoard(preset) {
  const b = initialBoard();
  if (preset?.shape === 'cone') Object.assign(b.tokens[2],{x:5,y:3});
  return readBoard({...b,...preset});
}
function hintText(mode,shape,moving,locked) {
  if (moving) return 'Puoi spostare i token prima di rispondere alla reazione.';
  if (locked) return 'La mappa segue la prova. Termina o interrompi per modificarla.';
  if (mode === 'add') return 'Scegli una casella libera per la nuova creatura.';
  if (mode === 'remove') return 'Clicca sul token da rimuovere.';
  if (shape === 'manual') return 'Trascina per spostare. Clicca un token per sceglierlo o toglierlo.';
  return ['line','cone'].includes(shape) ? 'Clicca per mirare da chi agisce. Trascina i token per spostarli.' :
    'Clicca per posizionare il centro. Trascina i token per spostarli.';
}
export function createMap({change}) {
  const grid = $('grid'), pieces = $('pieces'), layer = $('mapLayer'), hint = $('mapHint');
  const buttons = new Map();
  let board, profile, preset, busy, moving, cursor, drag, mode, frame;
  let latest;
  for (let n=FEET;n<=60;n+=FEET) $('mapSize').add(new Option(n+' piedi',String(n)));
  const message = (text,error=false) => {
    hint.textContent = text;
    hint.classList.toggle('warn',error);
  };
  const reportError = e => message(e.message,true);
  function paint(value=board) {
    const actor = value.tokens.find(t => t.id === value.actor);
    const targets = affected(value);
    const range = profile.range;
    const listed = new Set(targets.map(t => t.id));
    paintLayer(layer,value,targets,range,cursor);
    for (const [id,b] of buttons) if (!value.tokens.some(t => t.id === id)) { b.remove(); buttons.delete(id); }
    for (const t of value.tokens) {
      let b = buttons.get(t.id);
      if (!b) {
        b = button('',e => { if (!e.detail) activate(t.id); },'piece');
        b.dataset.token = t.id;
        b.onkeydown = e => tokenKey(e,t.id);
        buttons.set(t.id,b);
        pieces.append(b);
      }
      const self = value.actor === t.id, hit = listed.has(t.id), distance = distanceFeet(t,actor);
      const far = range != null && distance > range;
      const label = t.name+' · '+(self?'Chi agisce':distance+' piedi') + (hit?' · Bersaglio':'');
      b.title = label;
      b.setAttribute('aria-label',label);
      b.setAttribute('aria-pressed',String(hit));
      b.setAttribute('style','left:'+((t.x+.5)*100/COLS)+'%;top:'+((t.y+.5)*100/ROWS)+'%');
      const north = t.y===ROWS-1 || !!atCell(value,{x:t.x,y:t.y+1});
      const crowded = north && atCell(value,{x:t.x,y:t.y-1});
      b.className = 'piece'+(self?' source':'')+(hit?' marked':'')+(far?' far':'')+
        (t.y===0?' first-row':'')+(north?' north':'')+(crowded?' crowded':'')+
        (t.x===0?' west':t.x===COLS-1?' east':'')+
        (drag?.id===t.id?' lifted':'')+(frame?.event?.subject?.id===t.id?' featured':'');
      b.disabled = busy && !moving;
      const face = node('span',undefined,'map-face');
      if (!['t1','t2','t3','t4'].includes(t.id)) face.append(icon('skull'));
      b.replaceChildren(face);
      if (self) b.append(icon('crown'));
      const labelBox = node('span',t.name,'piece-label');
      const tags = frame?.tags.filter(tag => tag.id === t.id) ?? [];
      if (tags.length) {
        const tag = tags[tags.length-1];
        labelBox.textContent = tag.text;
        labelBox.className += ' tagged ' + tag.tone;
        b.setAttribute('aria-label',label + ' · ' + tags.map(a => a.text).join(', '));
      }
      b.append(labelBox);
    }
    const summary = $('mapSummary');
    const info = node('span',count(targets.length),'number-hit');
    info.prepend(icon('cross'));
    summary.replaceChildren(info);
    if (range!=null) {
      const bad = targets.some(t => distanceFeet(t,actor) > range);
      summary.append(node('span','Portata '+range+' piedi'+(bad?' · Fuori portata':''),bad?'warn':''));
    } else if (value.shape !== 'manual') {
      summary.append(node('span',value.shape==='cone' ? 'Cono a 90° · '+value.size+' piedi' :
        value.shape==='line' ? 'Larghezza 5 piedi' : 'Centro a '+distanceFeet(actor,areaOrigin(value)).toLocaleString('it-IT')+' piedi'));
    }
    const chips = $('mapTargets');
    chips.replaceChildren();
    for (const t of targets) {
      const dist = distanceFeet(t,actor);
      const chip = node('span',t.name,'target-chip'+(dist>range?' too-far':''));
      chip.append(node('strong',t.id===actor.id?'Tu':dist+' piedi'));
      for (const tag of frame?.tags.filter(a=>a.id===t.id) ?? [])
        chip.append(node('span',tag.text,'map-status '+tag.tone));
      chips.append(chip);
    }
    if (!targets.length) chips.append(node('span',value.shape==='manual'?'Clicca un token sulla mappa.':'Nessun token nell’area.'));
    if (!profile.multi && targets.length>1) chips.append(node('b','Per questa prova scegli un solo bersaglio.','warn'));
  }
  function draw() {
    $('mapActor').replaceChildren();
    for (const t of board.tokens) $('mapActor').add(new Option(t.name,t.id));
    $('mapActor').value = board.actor;
    $('mapShape').value = board.shape;
    $('mapSize').value = String(board.size);
    $('sizeField').hidden = board.shape === 'manual';
    $('sizeLabel').textContent = sizes[board.shape] ?? 'Misura';
    for (const id of ['mapActor','mapShape','mapSize','mapAdd','mapRemove','mapReset']) $(id).disabled = busy;
    $('mapAdd').disabled ||= board.tokens.length >= MAX_TOKENS;
    $('mapRemove').disabled ||= board.tokens.length <= 2;
    $('mapAdd').setAttribute('aria-pressed',String(mode==='add'));
    $('mapRemove').setAttribute('aria-pressed',String(mode==='remove'));
    grid.classList.toggle('aim',!!mode || board.shape!=='manual');
    message(hintText(mode,board.shape,moving,busy));
    paint();
  }
  function update(transform) {
    if (busy && !moving) return;
    try {
      const next = readBoard(transform(board));
      mode = cursor = drag = null;
      if (moving) {
        board = next;
        latest = next.tokens.map(({x,y})=>({x,y}));
        draw();
      } else change(next);
    } catch (e) { draw(); reportError(e); }
  }
  $('mapActor').onchange = e => update(b => {
    const actor = e.target.value;
    return {...b,actor,selected:b.selected.map(id => id===actor?b.actor:id)};
  });
  $('mapShape').onchange = e => update(b => ({...b,shape:e.target.value}));
  $('mapSize').onchange = e => update(b => ({...b,size:Number(e.target.value)}));
  $('mapReset').onclick = () => update(() => demoBoard(preset));
  for (const [id,key] of [['mapAdd','add'],['mapRemove','remove']])
    $(id).onclick = () => { if (!busy) { mode = mode===key?null:key; draw(); } };
  function activate(id,cell) {
    if (busy) return;
    const point = cell ?? board.tokens.find(t => t.id===id);
    if (!point) return;
    if (mode==='add') return update(b => addToken(b,point));
    if (mode==='remove') return update(b => removeToken(b,id));
    if (board.shape!=='manual') return update(b => ({...b,aim:point}));
    if (id && id!==board.actor) update(b => ({...b,selected:b.selected.includes(id) ?
      b.selected.filter(i => i!==id) : profile.multi ? [...b.selected,id] : [id]}));
    else message('Trascina chi agisce o scegli un altro token come bersaglio.');
  }
  const position = e => {
    const rect = grid.getBoundingClientRect();
    const x = Math.floor((e.clientX-rect.left)*COLS/rect.width);
    const y = Math.floor((e.clientY-rect.top)*ROWS/rect.height);
    return x<0 || y<0 || x>=COLS || y>=ROWS ? null : {x,y};
  };
  grid.onpointerdown = e => {
    if ((busy && !moving) || e.button !== 0 || drag) return;
    const start = position(e);
    if (!start) return;
    const id = e.target.closest?.('[data-token]')?.dataset.token ?? atCell(board,start)?.id;
    if (!id && moving) return;
    drag = {pointer:e.pointerId,id,start};
    grid.setPointerCapture(e.pointerId);
  };
  grid.onpointermove = e => {
    if (!drag || drag.pointer!==e.pointerId || mode) return;
    const p = position(e);
    if (!p || (cursor && same(p,cursor))) return;
    cursor = p;
    if (drag.id && !atCell(board,p)) paint(moveToken(board,drag.id,p));
    else if (!drag.id && board.shape!=='manual') paint({...board,aim:p});
    else paint();
  };
  function cancel() {
    drag = cursor = mode = null;
    draw();
  }
  grid.onlostpointercapture = grid.onpointercancel = e => { if (drag?.pointer===e.pointerId) cancel(); };
  grid.onpointerup = e => {
    if (e.pointerId!==drag?.pointer) return;
    const {id,start} = drag, p = position(e);
    drag = cursor = null;
    if (!p) return cancel();
    if (id && !mode && !same(start,p)) return update(b => moveToken(b,id,p));
    draw();
    activate(id ?? atCell(board,p)?.id,p);
  };
  function tokenKey(e,id) {
    if (!Object.hasOwn(arrows,e.key)) return;
    e.preventDefault(); e.stopPropagation();
    const t = board.tokens.find(t => t.id===id), [dx,dy] = arrows[e.key];
    update(b => moveToken(b,id,{x:t.x+dx,y:t.y+dy}));
  }
  grid.onkeydown = e => {
    if (e.key==='Escape') return cancel();
    if (busy || e.target!==grid) return;
    if (Object.hasOwn(arrows,e.key)) {
      e.preventDefault();
      const p = cursor ?? board.aim, [dx,dy] = arrows[e.key];
      cursor = {x:clamp(p.x+dx,COLS),y:clamp(p.y+dy,ROWS)};
      paint();
    } else if (['Enter',' '].includes(e.key)) {
      e.preventDefault();
      const p = cursor ?? board.aim;
      activate(atCell(board,p)?.id,p);
    }
  };
  function show(state) {
    ({board,profile,preset,busy,moving} = state);
    frame = drag = cursor = mode = null;
    if (!moving) latest = null;
    draw();
  }
  function seek(next) {
    frame = next;
    if (moving && latest) board = reposition(board,latest);
    else if (frame?.points) board = reposition(board,frame.points);
    paint();
  }
  return {show,seek,points:()=>latest};
}
