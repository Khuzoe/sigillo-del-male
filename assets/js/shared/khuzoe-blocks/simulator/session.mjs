import { catalog, checkManifest, operation, contractFor, validateArgs, validateResult } from '../index.mjs';
import { compose } from '../runtime/compose.mjs';
import { compile } from '../runtime/core.mjs';
import { simulateStreak } from './streak.mjs';
import { readMap, spatialHost } from './spatial.mjs';

export const FORMAT = 'khuzoe.simulation/1';
export const LIMITS = Object.freeze({ steps:1200, rows:40, characters:750000, draftRules:192 });
const copy = compile([{id:'copy',on:'copy',steps:[{op:'return',args:{value:{$ref:'input'}}}]}]);
const json = value => copy.runSync('copy',value);
const record = value => !!value && typeof value === 'object' && !Array.isArray(value);
const own = (o,k) => Object.hasOwn(o,k);
function requireValue(ok, message) { if (!ok) throw TypeError(message); }

export function rowsFor(value) {
  requireValue(Array.isArray(value) && value.length <= LIMITS.rows && value.every(record),
    'Inserisci un elenco di massimo ' + LIMITS.rows + ' oggetti con i dati dei singoli destinatari.');
  return json(value);
}

// Importa unicamente fatti e risposte. La cronologia visualizzata viene sempre
// ricostruita dal motore, mai interpretata come istruzioni.
export function readScenario(source) {
  const data = json(source);
  requireValue(record(data) && data.format === FORMAT && data.sdk === catalog.moduleVersion
    && data.contracts === catalog.source,'Scenario o versione SDK incompatibile.');
  requireValue(JSON.stringify(data).length <= LIMITS.characters,'Scenario troppo grande.');
  const {id,input,replies = {},iterations = {},draft} = data;
  requireValue(typeof id === 'string' && record(input) && record(replies) && record(iterations),'Dati dello scenario non validi.');
  for (const [name,answers] of Object.entries(replies)) {
    operation(name);
    requireValue(name !== 'counter.streak','counter.streak si calcola da input.sequence e dagli attacchi, senza risposte preimpostate.');
    requireValue(Array.isArray(answers),'Serve un elenco di risposte per ' + name);
  }
  for (const [name,groups] of Object.entries(iterations)) {
    operation(name);
    requireValue(Array.isArray(groups),'Gruppi non validi per ' + name);
    groups.forEach(rowsFor);
  }
  if (draft !== undefined) {
    requireValue(draft?.version === catalog.formatVersion && Array.isArray(draft.rules)
      && draft.rules.length <= LIMITS.draftRules,'Bozza non valida o troppo grande.');
    if (draft.rules.some(rule => Array.isArray(rule?.steps) && rule.steps.some(s => s?.op === 'counter.streak')))
      simulateStreak(input.sequence);
  }
  return {format:FORMAT,sdk:data.sdk,contracts:data.contracts,id,input,replies,iterations,...(draft && {draft}),
    ...(data.map !== undefined && {map:readMap(data.map)})};
}
export function scenario({id,input = {},replies = {},iterations = {},draft,map}) {
  return readScenario({format:FORMAT,sdk:catalog.moduleVersion,contracts:catalog.source,
    id,input,replies,iterations,...(draft !== undefined && {draft}),...(map !== undefined && {map})});
}

export function createSimulator(source) {
  const checked = checkManifest(source);
  const runtime = compose(checked.manifest);
  return Object.freeze({ describe:runtime.describe, async run(plan, {
    mode = 'guided', decide, emit = () => {}, signal
  } = {}) {
    const {id,input,replies,iterations,map} = readScenario(plan);
    const spatial = map && spatialHost(map);
    const contract = runtime.describe(id);
    const host = Object.create(null);
    const observed = Object.create(null), groups = Object.create(null);
    const calls = new Map(), iterationCalls = new Map();
    const events = [];
    let streak;
    let marker, spent = 0, steps = 0;
    function log(event) {
      spent += JSON.stringify(event).length;
      requireValue(spent <= LIMITS.characters,'Traccia troppo grande. Riduci i dati di prova.');
      events.push(event);
      emit(event);
    }
    function count() {
      requireValue(++steps <= LIMITS.steps,'Limite di passaggi della simulazione raggiunto.');
    }
    // Nel pacchetto locale l'osservatore riceve i risultati dei passaggi già
    // calcolati. Non esegue espressioni e non determina quali rami seguire.
    function observe(frame) {
      marker = frame;
      if (!frame.refund) count();
      if (frame.skip || ['guard','return','set','program.run'].includes(frame.op))
        log({type:'step',...frame});
    }
    async function prompt(question,onMove) {
      signal?.throwIfAborted();
      requireValue(typeof decide === 'function','Risposta mancante per ' + question.op + ' #' + question.n);
      const answer = await decide(question,onMove);
      signal?.throwIfAborted();
      return answer;
    }
    for (const op of contract.ports) {
      host[op] = async (raw, context, child) => {
        const frame = marker?.op === op ? marker : {};
        if (!frame.op) count();
        const args = validateArgs(op,raw);
        const shape = contractFor(op,Object.keys(args));
        const meta = operation(op);
        const n = (calls.get(op) ?? 0) + 1;
        calls.set(op,n);
        const point = {op,n,program:frame.program ?? id,step:frame.step,as:frame.as,
          ...spatial?.describe(op,args,context)};
        const refund = Boolean(frame.refund);
        if (op === 'counter.streak') {
          streak ??= simulateStreak(input.sequence);
          const result = validateResult(op,args,streak(args));
          log({type:'call',...point,args,kind:meta.kind,refund,result});
          return result;
        }
        const required = frame.op ? !!(frame.as || frame.rollback || frame.commit) : shape.readsResult;
        const supplied = replies[op] ?? [];
        const suggested = supplied[n-1];
        const available = own(supplied,n-1) && !(suggested === null && !required && !shape.returns.includes('null'));
        const needsReply = (required || available) && !shape.returns.every(t => t === 'void');
        const question = { ...point,args,kind:meta.kind,needsReply,suggested,available };
        if (spatial && !refund) {
          const measured = spatial.measure(op,args,context);
          if (measured !== undefined) {
            const result = validateResult(op,args,measured);
            log({type:'call',...point,args,kind:meta.kind,refund,result,measured:true});
            return result;
          }
          if (op === 'roll.saveDamage') {
            const area = await spatial.area(question,mode,prompt,context);
            if (area) {
              log({type:'call',...point,args,kind:meta.kind,refund,area});
              return;
            }
          }
        }
        if (child) {
          const index = iterationCalls.get(op) ?? 0;
          iterationCalls.set(op,index + 1);
          const preset = iterations[op]?.[index];
          const mapped = spatial?.rows(op,args,preset);
          const rows = rowsFor(mapped ?? (preset !== undefined && mode !== 'step' ? preset :
            await prompt({...question,kind:'rows',suggested:preset,available:preset !== undefined})));
          (groups[op] ??= []).push(rows);
          log({type:'iteration',...point,child:args.program,count:rows.length});
          const results = [];
          for (const row of rows) {
            signal?.throwIfAborted();
            results.push(await child(row,mapped ? {tokenId:row.tokenId} : context));
          }
          question.children = results;
        }
        let result;
        if (!refund) {
          const interactive = ['roll','choice'].includes(meta.kind) || frame.commit;
          const ask = mode === 'step' || (needsReply && (!available || (mode === 'guided' && interactive)));
          let points;
          const moving = spatial && op === 'reaction.offer';
          const chosen = ask ? await prompt(question,moving ? value => { points = value; } : undefined) : suggested;
          if (moving) {
            const move = spatial.reaction(n,points);
            if (move) point.move = move;
          }
          if (needsReply) {
            result = validateResult(op,args,chosen);
            const logged = observed[op] ??= [];
            while (logged.length < n) logged.push(null);
            logged[n-1] = result;
          }
        }
        log({type:'call',...point,args,kind:meta.kind,refund,commit:!!frame.commit,rollback:frame.rollback,
          ...(result !== undefined && {result})});
        return result;
      };
    }
    let status = 'done', value, error;
    try {
      value = await runtime.run(id,input,host,{signal,observe});
    } catch (e) {
      status = signal?.aborted ? 'stopped' : 'error';
      if (status === 'error') {
        const location = marker ? marker.program + ' · ' + marker.op + ' #' + marker.step + ' · ' : '';
        error = location + (e?.message ?? String(e));
      }
    }
    return {status,value,error,events,steps,answers:{replies:observed,iterations:groups,...spatial?.answers()}};
  }});
}
