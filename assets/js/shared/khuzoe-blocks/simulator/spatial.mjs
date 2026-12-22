import { affected, distanceFeet, readBoard } from './geometry.mjs';
import { readAreaRoll, resolveAreaRoll, defaultAreaRoll } from './area-roll.mjs';

const rangeOps = ['range.check','token.within','target.distance'];
const targetOps = ['target.each','target.resolve','target.identifiers','roll.saveDamage'];
const fits = (op,args) => op === 'target.resolve' ? !args.group && args.type == null && args.option == null :
  op === 'target.each' ? !['group','allocations','targets','selection'].some(k => Object.hasOwn(args,k)) :
  op === 'roll.saveDamage' ? ['targets','self'].includes(args.recipients?.selection) :
  rangeOps.includes(op) || op === 'target.identifiers';

export function mapProfile(rule,lookup) {
  const seen = new Set([rule]);
  for (const r of seen) for (const step of r.steps) {
    if (!['program.run','target.each'].includes(step.op)) continue;
    const sub = lookup(step.args?.program);
    if (sub) seen.add(sub);
  }
  const steps = [...seen].flatMap(r => r.steps);
  const check = steps.find(s => rangeOps.includes(s.op) && Number.isFinite(s.args?.feet));
  const spatial = steps.some(s => (rangeOps.includes(s.op) || targetOps.includes(s.op))
    && (s.op==='roll.saveDamage' || fits(s.op,s.args ?? {})));
  const multi = steps.some(s => (s.op==='target.each' && fits(s.op,s.args)) ||
    s.op==='roll.saveDamage' || s.op==='target.identifiers' || s.args?.recipients?.selection === 'targets');
  return {range:check?.args.feet,spatial,multi,
    needsOne:!multi && steps.some(s => rangeOps.includes(s.op) || ['attack.roll','save.roll','damage.apply',
      'damage.capped','target.read','hp.give','target.resolve','movement.push'].includes(s.op)),
    hidden:steps.filter(s => fits(s.op,s.args ?? {})).map(s => s.op)};
}

// A una richiesta di reazione si possono spostare pedine esistenti, senza
// sostituire i destinatari, l'origine o i parametri della prova in corso.
export function reposition(board,points) {
  if (!Array.isArray(points) || points.length !== board.tokens.length) throw TypeError('Posizioni non valide.');
  return readBoard({...board,tokens:board.tokens.map((t,i) => ({...t,x:points[i]?.x,y:points[i]?.y}))});
}
const positions = board => board.tokens.map(({x,y}) => ({x,y}));
export function readMap(value) {
  const board = readBoard(value?.board);
  const {moves=[],rolls=[]} = value;
  if (![moves,rolls].every(v => Array.isArray(v) && v.length <= 1200))
    throw TypeError('Troppi passaggi nella prova su mappa.');
  let last = 0;
  const path = moves.map(m => {
    if (!Number.isInteger(m?.n) || m.n <= last || m.n > 1200) throw TypeError('Ordine degli spostamenti non valido.');
    last = m.n;
    return {n:m.n,points:positions(reposition(board,m.points))};
  });
  return {board,...(path.length && {moves:path}),...(rolls.length && {rolls:rolls.map(readAreaRoll)})};
}

export function spatialHost(map) {
  let board = map.board;
  const moves = [], rolls = [];
  const find = id => board.tokens.find(t => t.id === id);
  const source = () => find(board.actor);
  const target = context => context?.tokenId ? find(context.tokenId) : affected(board)[0];
  const info = t => t ? {id:t.id,name:t.name,distance:distanceFeet(source(),t)} : undefined;
  function describe(op,args,context) {
    const self = args.self === true || args.target === 'self' || args.recipients?.selection === 'self' || op === 'effect.self';
    const group = args.recipients?.selection === 'targets' && !context?.tokenId;
    if (self) return {subject:info(source())};
    if (op === 'target.each') return fits(op,args) ? {subjects:affected(board).slice(0,args.limit ?? board.tokens.length).map(info)} : {};
    if (group) return {subjects:affected(board).map(info)};
    if (context?.tokenId || rangeOps.includes(op) || ['save.roll','attack.roll','damage.apply','damage.deal',
      'damage.capped','condition.apply','effect.apply','hp.give','hp.heal','healing.grant','status.apply',
      'hp.temporary','movement.push','roll.add'].includes(op)) return {subject:info(target(context))};
    return {};
  }
  function measure(op,args,context) {
    if (!fits(op,args)) return;
    if (rangeOps.includes(op)) {
      const t = target(context);
      if (!t) throw TypeError('Scegli un bersaglio sulla mappa per misurare la distanza.');
      const feet = distanceFeet(source(),t);
      return op === 'target.distance' ? feet : feet <= args.feet;
    }
    const group = affected(board);
    if (op === 'target.identifiers') return group.map(t => t.id);
    if (op === 'target.resolve') {
      if ('minimum' in args) return group.length >= args.minimum;
      return group.length || (args.fallback === 'caster' ? 1 : 0);
    }
  }
  function rows(op,args,preset) {
    if (op !== 'target.each' || !fits(op,args)) return;
    const group = affected(board).slice(0,args.limit ?? board.tokens.length);
    return group.map((token,i) => {
      const details = preset?.find(v => v.tokenId === token.id) ?? (!preset?.[i]?.tokenId ? preset?.[i] : undefined);
      return {...details,tokenId:token.id};
    });
  }
  function reaction(n,points) {
    const move = points ?? map.moves?.find(m => m.n === n)?.points;
    if (!move) return;
    board = reposition(board,move);
    const item = {n,points:positions(board)};
    moves.push(item);
    return item;
  }
  async function area(question,mode,prompt,context) {
    const {args} = question;
    if (!fits(question.op,args)) return;
    const targets = args.recipients.selection === 'self' ? [source()] :
      context?.tokenId ? [target(context)] : affected(board);
    if (!targets.length) return {outcomes:[]};
    const preset = map.rolls?.[rolls.length];
    const suggested = preset && targets.length === Object.keys(preset.saves).length &&
      targets.every(t => Object.hasOwn(preset.saves,t.id)) ? preset : defaultAreaRoll(args,targets);
    const chosen = mode === 'auto' ? suggested :
      await prompt({...question,kind:'area-roll',targets,suggested,available:suggested === preset});
    const outcomes = resolveAreaRoll(args,targets,chosen);
    rolls.push(readAreaRoll(chosen));
    return {outcomes,total:chosen.total};
  }
  return {describe,measure,rows,reaction,area,
    answers:() => ({map:{board:map.board,...(moves.length && {moves}),...(rolls.length && {rolls})}})};
}
