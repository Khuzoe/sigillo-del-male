import { compose } from './runtime/compose.mjs';
import { compile } from './runtime/core.mjs';
import { catalog, freeze, operation, parameter, signature } from './catalog.mjs';
import { typeOf, accepts, checkValue, checkStructure, checkRelations, requireThat } from './values.mjs';

const allow = catalog.operations.map(o => o.id);
const language = new Map(catalog.operators.map(op => [op.id,op]));
const unknown = { dynamic:true, types:null };
const literal = value => ({ value, types:[typeOf(value)], dynamic:false });
const dynamic = types => ({ dynamic:true, types });
const possible = (allowed, actual) => !actual || actual.some(t =>
  accepts(allowed,t) || (t === 'number' && allowed.includes('integer')));

// Le espressioni chiuse sono valutate dal motore stesso. Nessuna porta è ammessa.
// I cicli e le espressioni che dipendono da un input rimangono differiti.
function closed(value) {
  if (!value || typeof value !== 'object') return true;
  return !value.$ref && value.$calc !== 'fold' && Object.values(value).every(closed);
}
function expression(value, env, where, evaluate = true) {
  if (!value || typeof value !== 'object') return literal(value);
  if (value.$ref) {
    const [root,...path] = value.$ref.split('.');
    const found = env.get(root) ?? unknown;
    if (!path.length) return found;
    if (found.dynamic) return unknown;
    let node = found.value;
    for (const key of path) {
      if (!node || typeof node !== 'object' || !Object.hasOwn(node,key)) return literal(null);
      node = node[key];
    }
    return literal(node);
  }
  if (value.$calc) {
    const op = language.get(value.$calc);
    if (evaluate && closed(value)) {
      const rule = {id:'constant',on:'constant',steps:[{op:'return',args:{value}}]};
      return literal(compile([rule],{allow:[]}).runSync('constant'));
    }
    const lazy = ['if','coalesce','and','or','fold'].includes(op.id);
    const args = value.args.map((x,i) => expression(x,env,where + '.' + op.id + '[' + i + ']',
      evaluate && (!lazy || i === 0)));
    for (const [i, arg] of args.entries()) {
      const expected = op.operands[op.variadic ? 0 : i];
      if (expected !== 'json') requireThat(possible([expected],arg.types),where,op.id + ' richiede ' + expected);
    }
    if (op.result !== 'inferred') return dynamic([op.result]);
    if (op.id === 'fold') return unknown;
    const branches = op.id === 'if' ? args.slice(1) : args;
    return branches.every(x => x.types) ? dynamic([...new Set(branches.flatMap(x => x.types))]) : unknown;
  }
  const children = Object.entries(value).map(([k,v]) => [k,expression(v,env,where + '.' + k,evaluate)]);
  if (children.some(([,child]) => child.dynamic)) return dynamic([typeOf(value)]);
  return literal(Array.isArray(value) ? children.map(([,child]) => child.value)
    : Object.fromEntries(children.map(([k,child]) => [k,child.value])));
}

function inspectValue(spec, expr, path, env) {
  const info = expression(expr,env,path);
  if (!info.dynamic) checkValue(spec,info.value,path);
  else {
    requireThat(possible(spec.types,info.types),path,'tipo incompatibile con ' + spec.types.join(', '));
    if (!expr.$ref && !expr.$calc) checkStructure(spec,expr,path,
      (child,value,where) => inspectValue(child,value,where,env));
  }
  return info;
}

function validateCall(entry, args, env, location, engine, stats) {
  const shape = signature(entry,args);
  const known = {};
  for (const [key,expr] of Object.entries(args)) {
    const spec = parameter(entry,shape,key);
    const path = location + '.' + key;
    const info = inspectValue(spec,expr,path,env);
    if (info.dynamic) {
      stats.deferred++;
    } else {
      known[key] = info.value;
      stats.resolved++;
    }
    if (spec.format === 'program-id' || spec.items?.format === 'program-id') {
      requireThat(!info.dynamic,path,'riferimento statico richiesto');
      for (const id of spec.items ? info.value : [info.value]) engine.describe(id);
    }
  }
  checkRelations(entry.id,known);
  return shape;
}

// Un pagamento fallito non deve far proseguire il flusso. Il motore gestisce
// la ricevuta, la guardia nel programma decide se si può continuare.
function requireGuard(step, next) {
  const test = next?.args?.test;
  const ref = x => Boolean(step.as) && x?.$ref === step.as;
  const direct = ref(test);
  const accepted = step.commit && test?.$calc === 'ne' && ref(test.args[0]) && test.args[1] === false;
  const optional = step.rollback && Object.hasOwn(step,'when') && test?.$calc === 'or'
    && test.args.length === 2 && test.args[0]?.$calc === 'not'
    && JSON.stringify(test.args[0].args[0]) === JSON.stringify(step.when) && ref(test.args[1]);
  requireThat(next?.op === 'guard' && !Object.hasOwn(next,'when') && (direct || accepted || optional),
    step.op,'guardia sul risultato della transazione richiesta');
}

// Compila e ispeziona il grafo senza eseguire le regole del manifesto.
export function checkManifest(source) {
  const engine = compose(source,{allow});
  const variants = new Set(), events = new Set();
  const stats = { programs:engine.manifest.rules.length, steps:0, transactions:0, resolved:0, deferred:0 };
  for (const rule of engine.manifest.rules) {
    events.add(rule.on);
    const env = new Map();
    let pending;
    for (const [i,step] of rule.steps.entries()) {
      stats.steps++;
      const location = rule.id + ' #' + (i + 1) + ' · ' + step.op;
      const args = step.args ?? {};
      try {
        if (Object.hasOwn(step,'when')) expression(step.when,env,'when');
        if (step.op === 'set') {
          const info = expression(args.value,env,'value');
          env.set(step.as,Object.hasOwn(step,'when') ? unknown : info);
          continue;
        }
        if (step.op === 'return' || step.op === 'guard') {
          for (const [k,v] of Object.entries(args)) expression(v,env,k);
          continue;
        }
        const entry = operation(step.op);
        const shape = validateCall(entry,args,env,step.op,engine,stats);
        variants.add(shape);
        if (step.rollback) {
          requireThat(entry.compensation === step.rollback,step.op,'compensazione non compatibile');
          requireGuard(step,rule.steps[i + 1]);
          stats.transactions++;
          variants.add(validateCall(operation(step.rollback),args,env,step.rollback,engine,stats));
          pending = entry.confirmation;
        }
        if (step.commit) {
          requireThat(pending === step.op,step.op,'conferma non compatibile');
          requireGuard(step,rule.steps[i + 1]);
          pending = undefined;
        }
        if (step.as) {
          const result = shape.returns ?? entry.returns;
          requireThat(result.some(t => t !== 'void'),step.op,'nessun risultato da memorizzare');
          const possible = result.map(t => t === 'void' ? 'null' : t);
          if (Object.hasOwn(step,'when')) possible.push('null');
          env.set(step.as,dynamic(possible));
        }
      } catch (error) {
        throw new TypeError(location + ' · ' + error.message, {cause:error});
      }
    }
  }
  return freeze({ ...stats, variants:variants.size, events:events.size, manifest:engine.manifest,
    describe:engine.describe, forEvent:engine.forEvent });
}
