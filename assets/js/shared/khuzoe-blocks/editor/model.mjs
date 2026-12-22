import { catalog, checkManifest, operation, contractFor } from '../index.mjs';
import { LIMITS, scenario } from '../simulator/session.mjs';
import { compile } from '../runtime/core.mjs';

export const clone = structuredClone;
export const FORMAT = 'khuzoe.editor/1';
export const instructions = new Map(catalog.instructions.map(op => [op.id,op]));
export function block(id) { return instructions.get(id) ?? operation(id); }
const builtins = {
  guard:[['test'],['otherwise','test']],set:[['value']],return:[['value']]
};
export function shapes(op) {
  return instructions.has(op) ? builtins[op].map(fields => ({fields})) : operation(op).variants;
}
export function description(op, fields) {
  if (!instructions.has(op)) return contractFor(op,fields);
  if (!builtins[op].some(required => fields.length === required.length && required.every(k => fields.includes(k))))
    throw Error('Parametri non validi per ' + op);
  const names = {test:'Condizione',otherwise:'Esito in caso di uscita',value:'Valore'};
  return {fields,returns:op === 'set' ? ['inferred'] : ['void'],
    parameters:Object.fromEntries(fields.map(k => [k,{label:names[k],types:['json']}]))};
}
export function unique(name, names, max = 64) {
  if (!names.has(name)) return name;
  for (let i=2;;i++) {
    const candidate = name.slice(0,max-String(i).length) + i;
    if (!names.has(candidate)) return candidate;
  }
}
export function variable(rule,op) {
  const name = op === 'set' ? 'valore' : op.replace(/\.(.)/g,(_,s) => s.toUpperCase()).replace(/[^a-zA-Z0-9_]/g,'');
  return unique(name,new Set(rule.steps.map(s => s.as)));
}
export function createStep(rule,op,initialValue,fields=shapes(op)[0].fields,index=rule.steps.length) {
  const spec = description(op,fields);
  const args = Object.fromEntries(fields.map(k => [k,initialValue(spec.parameters[k])]));
  if (op === 'guard') args.test = true;
  if (op === 'return' || op === 'set') args.value = true;
  if (op === 'dice.roll' && Object.hasOwn(args,'formula')) args.formula = '1d6';
  if (op === 'counter.streak') {
    const attack = rule.steps.slice(0,index).findLast(s => s.op === 'attack.roll' && s.as);
    args.family = rule.id;
    args.threshold = 2;
    args.hit = {$ref:(attack?.as ?? 'input') + '.hit'};
  }
  const step = {op,args};
  if (op === 'set' || spec.readsResult) step.as = variable(rule,op);
  return step;
}
export function changeShape(step,fields,initialValue) {
  const spec = description(step.op,fields);
  const args = step.args ?? {};
  step.args = Object.fromEntries(fields.map(k => [k,Object.hasOwn(args,k) ? args[k] : initialValue(spec.parameters[k])]));
  if (spec.returns.every(t => t === 'void')) delete step.as;
}
export const validVariable = name => typeof name === 'string' && /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(name) &&
  !catalog.syntax.as.reserved.includes(name);
export function validId(id) {
  return typeof id === 'string' && /^[a-z][A-Za-z0-9._-]{0,159}$/.test(id) &&
    id.split('.').every(k => k && !['__proto__','constructor','prototype'].includes(k));
}
function visitRefs(value,visit) {
  if (!value || typeof value !== 'object') return;
  if (typeof value.$ref === 'string') visit(value);
  else for (const v of Object.values(value)) visitRefs(v,visit);
}
export function refsFor(rule,index,input={}) {
  const refs = new Set(Object.keys(input).map(key => 'input.' + key));
  visitRefs(rule.steps,node => { if (node.$ref.startsWith('input.')) refs.add(node.$ref); });
  for (const s of rule.steps.slice(0,index)) if (s.as) {
    refs.add(s.as);
    try {
      const spec = description(s.op,Object.keys(s.args ?? {}));
      for (const path of spec.resultPaths ?? []) refs.add(s.as + '.' + path);
    } catch { /* Il blocco incompleto è segnalato dalla verifica della bozza. */ }
  }
  return [...refs];
}
export function renameResult(rule,index,name) {
  const step = rule.steps[index], old = step.as;
  if (!name && step.op !== 'set') { delete step.as; return; }
  if (!validVariable(name) || rule.steps.some((s,i) => i !== index && s.as === name))
    throw Error('Scegli un nome univoco. Usa lettere, numeri e trattini bassi, iniziando con una lettera.');
  step.as = name;
  if (old && old !== name) visitRefs(rule.steps.slice(index+1),ref => {
    if (ref.$ref.split('.')[0] === old) ref.$ref = name + ref.$ref.slice(old.length);
  });
}
export function renameRule(project,old,name) {
  if (old === name) return;
  if (!validId(name) || project.manifest.rules.some(rule => rule.id === name))
    throw Error('ID programma non valido o già utilizzato. Inizia con una lettera minuscola.');
  if (project.entry === old) project.entry = name;
  for (const rule of project.manifest.rules) {
    if (rule.id === old) rule.id = name;
    for (const {args} of rule.steps) {
      if (args?.program === old) args.program = name;
      if (Array.isArray(args?.programs)) args.programs = args.programs.map(id => id === old ? name : id);
    }
  }
}
export function reorder(rule,action,index,to) {
  if (!Number.isInteger(index) || !rule.steps[index]) throw Error('Seleziona un blocco.');
  const steps = rule.steps;
  if (action === 'duplicate') {
    const next = clone(steps[index]);
    if (next.as) next.as = unique(next.as,new Set(steps.map(s => s.as)));
    steps.splice(index+1,0,next);
    return index+1;
  }
  if (action === 'remove') {
    steps.splice(index,1);
    return Math.min(index,steps.length-1);
  }
  const dest = action === 'up' ? index-1 : action === 'down' ? index+1 : to;
  if (!Number.isInteger(dest) || dest < 0 || dest >= steps.length) return index;
  steps.splice(dest,0,steps.splice(index,1)[0]);
  return dest;
}
export function subset(rules,id) {
  const ids = new Set([id]);
  for (const key of ids) {
    const rule = rules.get(key);
    if (!rule) throw Error('Programma assente · ' + key);
    for (const {args} of rule.steps) {
      if (typeof args?.program === 'string') ids.add(args.program);
      if (Array.isArray(args?.programs)) for (const name of args.programs) ids.add(name);
    }
  }
  return {version:catalog.formatVersion,rules:clone([...ids].map(key => rules.get(key)))};
}

export function projectFrom({title,entry,manifest,trial={}}) {
  return clone({format:FORMAT,sdk:catalog.moduleVersion,contracts:catalog.source,title,entry,manifest,
    trial:{input:trial.input ?? {},replies:trial.replies ?? {},iterations:trial.iterations ?? {},
      ...(trial.map && {map:trial.map})}});
}
export function emptyProject(title,id,on) {
  if (!title.trim() || !validId(id) || !validId(on)) throw Error('Controlla il titolo, l’ID e l’evento iniziale.');
  return projectFrom({title:title.trim(),entry:id,manifest:{version:1,rules:[{id,on,steps:[]}]}});
}
export function duplicateProject(project) {
  const next = clone(project);
  const entry = unique(next.entry.slice(0,151) + '-copia',new Set(next.manifest.rules.map(r => r.id)),160);
  renameRule(next,next.entry,entry);
  next.title += ' · Copia';
  return next;
}
export function errorsFor(project) {
  const errors = [];
  if (!project.title.trim()) errors.push({id:project.entry,index:-1,message:'Manca il nome della bozza.'});
  for (const rule of project.manifest.rules) {
    const known = new Set(['input']);
    const issue = (index,message) => errors.push({id:rule.id,index,message});
    if (!rule.steps.length) issue(-1,'Aggiungi almeno un blocco.');
    if (rule.steps.length > catalog.limits.stepsPerRule) issue(-1,'Troppi passaggi nel programma.');
    if (!validId(rule.on)) issue(-1,'Evento iniziale non valido.');
    for (const [index,s] of rule.steps.entries()) {
      visitRefs(s,ref => {
        const name = ref.$ref.split('.')[0];
        if (!known.has(name) && !catalog.syntax.$ref.foldLocals.includes(name))
          issue(index,'Risultato non disponibile · ' + ref.$ref);
      });
      if (s.as) {
        if (!validVariable(s.as) || known.has(s.as)) issue(index,'Nome già usato o non valido · ' + s.as);
        known.add(s.as);
      }
    }
  }
  if (!errors.length) try {
    checkManifest(project.manifest);
    simulation(project);
  } catch (e) {
    const match = e.message.match(/([a-z][\w.-]*) #(\d+)/);
    const rule = project.manifest.rules.find(r => r.id === match?.[1]) ??
      project.manifest.rules.find(r => e.message.endsWith(' · ' + r.id));
    errors.push({id:rule?.id ?? project.entry,index:match ? Number(match[2])-1 : -1,message:e.message});
  }
  return errors;
}
export function simulation(project) {
  return scenario({...project.trial,id:project.entry,draft:project.manifest});
}
// Un manifesto SDK autonomo non ha un campo entry. La prima regola è
// l'ingresso usato in importazione, anche se la bozza lo ha cambiato.
export function exportManifest({entry,manifest}) {
  const first = manifest.rules.find(r => r.id === entry);
  if (!first) throw Error('Programma di ingresso assente.');
  checkManifest(manifest);
  return {...manifest,rules:[first,...manifest.rules.filter(r => r !== first)]};
}

// Anche una bozza incompleta può essere ripresa. I soli dati importabili
// sono documenti JSON con operazioni e firme note, mai funzioni o macro.
const identity = compile([{id:'copy',on:'copy',steps:[{op:'return',args:{value:{$ref:'input'}}}]}]);
export function readProject(value) {
  const p = identity.runSync('copy',value);
  if (!p || p.format !== FORMAT || p.sdk !== catalog.moduleVersion || p.contracts !== catalog.source ||
      typeof p.title !== 'string' || !validId(p.entry) || !p.trial || typeof p.trial !== 'object' || Array.isArray(p.trial))
    throw Error('Formato o versione della bozza incompatibile.');
  simulation(p);
  const ids = new Set();
  if (p.manifest?.version !== 1 || !Array.isArray(p.manifest.rules)) throw Error('Bozza senza programmi.');
  for (const rule of p.manifest.rules) {
    if (!rule || !validId(rule.id) || ids.has(rule.id) || typeof rule.on !== 'string' ||
      !Array.isArray(rule.steps) || rule.steps.length > catalog.limits.stepsPerRule) throw Error('Programma non valido.');
    ids.add(rule.id);
    for (const s of rule.steps) {
      if (typeof s?.op !== 'string' || ('as' in s && typeof s.as !== 'string') ||
        ('args' in s && (!s.args || typeof s.args !== 'object' || Array.isArray(s.args))) ||
        Object.keys(s).some(k => !['op','args','as','when','rollback','commit'].includes(k)))
        throw Error('Blocco non valido.');
      description(s.op,Object.keys(s.args ?? {}));
    }
  }
  if (!ids.has(p.entry)) throw Error('Programma di ingresso assente.');
  return projectFrom(p);
}
export function makeHistory(value) {
  const past = [], future = [];
  let state = value;
  return {
    get value() { return state; },
    get canUndo() { return past.length > 0; },
    get canRedo() { return future.length > 0; },
    change(edit) {
      const next = clone(state);
      edit(next);
      if (JSON.stringify(next) === JSON.stringify(state)) return false;
      past.push(state);
      if (past.length > 40) past.shift();
      future.length = 0;
      state = next;
      return true;
    },
    undo() { if (past.length) { future.push(state); state = past.pop(); } },
    redo() { if (future.length) { past.push(state); state = future.pop(); } }
  };
}
