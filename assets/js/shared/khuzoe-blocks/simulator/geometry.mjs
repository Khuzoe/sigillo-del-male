export const COLS = 16, ROWS = 10, FEET = 5, MAX_TOKENS = 10;

const shapes = ['manual','circle','cone','line','square'];
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const sameCell = (a,b) => a.x === b.x && a.y === b.y;

export function validTokenId(id) {
  return typeof id === 'string' && /^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/.test(id)
    && id !== 'prototype' && !Object.hasOwn(Object.prototype,id);
}

function cell(point) {
  if (!record(point) || !Number.isInteger(point.x) || !Number.isInteger(point.y)
      || point.x < 0 || point.x >= COLS || point.y < 0 || point.y >= ROWS)
    throw TypeError('Scegli una casella all’interno della mappa.');
  return {x:point.x,y:point.y};
}

// Importazione ed esportazione conservano solo i dati della griglia di prova.
export function readBoard(board) {
  if (!record(board) || !Array.isArray(board.tokens) || board.tokens.length < 2 || board.tokens.length > MAX_TOKENS)
    throw TypeError('La mappa deve contenere da 2 a ' + MAX_TOKENS + ' pedine.');
  const {actor,shape,size} = board;
  const ids = new Set(), tokens = [];
  for (const token of board.tokens) {
    const point = cell(token);
    const {id,name} = token;
    if (!validTokenId(id) || ids.has(id))
      throw TypeError('Ogni pedina deve avere un identificativo valido e diverso dalle altre.');
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 26 || /[<>\p{Cc}]/u.test(name))
      throw TypeError('Scegli un nome leggibile di massimo 26 caratteri per ogni pedina.');
    if (tokens.some(other => sameCell(other,point))) throw TypeError('Questa casella è già occupata.');
    ids.add(id);
    tokens.push({id,name:name.trim(),...point});
  }
  if (!ids.has(actor)) throw TypeError('Scegli chi agisce sulla mappa.');
  if (!Array.isArray(board.selected) || board.selected.length >= tokens.length
      || [...board.selected].some(id => !ids.has(id) || id === actor) || new Set(board.selected).size !== board.selected.length)
    throw TypeError('Scegli come bersagli pedine diverse da chi agisce.');
  if (!shapes.includes(shape)) throw TypeError('Scegli una forma per l’area.');
  if (!Number.isInteger(size) || size < FEET || size > 60 || size % FEET)
    throw TypeError('Scegli una misura da 5 a 60 piedi, in multipli di 5.');
  return {tokens,actor,selected:[...board.selected],shape,aim:cell(board.aim),size};
}

export function initialBoard() {
  return {
    tokens:[
      {id:'t1',name:'Valdor',x:3,y:5},
      {id:'t2',name:'Theldarion',x:5,y:5},
      {id:'t3',name:'Velkarya',x:8,y:3},
      {id:'t4',name:'Ran’Dra',x:10,y:6}
    ],
    actor:'t1',selected:['t2'],shape:'manual',aim:{x:8,y:5},size:15
  };
}

// La portata conta caselle, anche in diagonale. Le sagome continue usano
// invece il centro della pedina e includono i punti esattamente sul bordo.
export function distanceFeet(a,b) {
  return Math.max(Math.abs(a.x-b.x),Math.abs(a.y-b.y))*FEET;
}

// Lati di un numero pari di caselle hanno il centro su un incrocio.
export function areaOrigin({shape,size,aim}) {
  const offset = shape === 'square' && size % (2*FEET) === 0 ? .5 : 0;
  return {x:aim.x+offset,y:aim.y+offset};
}

export function inArea(point,board) {
  const {aim,shape,tokens,actor,selected} = board;
  if (shape === 'manual')
    return tokens.some(t => t.id !== actor && selected.includes(t.id) && sameCell(t,point));
  const size = board.size / FEET;
  if (shape === 'circle') return (point.x-aim.x)**2 + (point.y-aim.y)**2 <= size**2;
  if (shape === 'square') return distanceFeet(point,areaOrigin(board)) <= board.size/2;

  const origin = tokens.find(t => t.id === actor);
  const x = point.x-origin.x, y = point.y-origin.y;
  const dx = aim.x-origin.x, dy = aim.y-origin.y;
  const dot = x*dx + y*dy;
  if (dot <= 0) return false; // Esclude origine, direzione nulla e punti dietro a chi agisce.
  const cross = Math.abs(x*dy - y*dx);
  if (shape === 'cone') return cross <= dot && x*x + y*y <= size*size;
  const length2 = dx*dx + dy*dy;
  return shape === 'line' && dot*dot <= size*size*length2 && 4*cross*cross <= length2;
}

export function affected(board) {
  return board.tokens.filter(token => inArea(token,board));
}

export function moveToken(board,id,point) {
  if (!board.tokens.some(t => t.id === id)) throw TypeError('Scegli una pedina da spostare.');
  return readBoard({...board,tokens:board.tokens.map(t => t.id === id ? {...t,...cell(point)} : t)});
}

export function addToken(board,point) {
  let number = 1;
  while (board.tokens.some(t => t.id === 't' + number)) number++;
  const token = {id:'t' + number,name:'Creatura ' + number,...cell(point)};
  return readBoard({...board,tokens:[...board.tokens,token]});
}

export function removeToken(board,id) {
  if (id === board.actor) throw TypeError('Prima scegli un’altra pedina che agisca.');
  if (!board.tokens.some(t => t.id === id)) throw TypeError('Scegli una pedina da togliere.');
  return readBoard({...board,tokens:board.tokens.filter(t => t.id !== id),selected:board.selected.filter(s => s !== id)});
}
