import { catalog } from '../index.mjs';
import { validId,projectFrom,readProject,errorsFor,simulation } from './model.mjs';
import { validateClassicContext, validateClassic } from './npc-classic.mjs';
import { checkAttackAliases } from './npc-resolve.mjs';
import { SDK, validateBinding } from '../binding.mjs';

// Il confine condiviso fra Worker ed editor non accetta documenti, script o
// aggiornamenti a Foundry. Le proposte NPC possono includere un piano classico
// in alternativa a un programma SDK. Le istruzioni al DM restano solo testo.
export const ASTRA = 'khuzoe.astra/2';
export const INSTRUCTION_MAX = 4000;
export const MAX_BODY = 128000;
const version = {format:ASTRA,sdk:catalog.moduleVersion,contracts:catalog.source};
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const requireThat = (ok,msg) => { if (!ok) throw TypeError(msg); };
const text = (value,max) => typeof value === 'string' && value.trim().length && value.length <= max;
const fields = (obj,keys) => object(obj) && Object.keys(obj).every(k => keys.includes(k));
const checkVersion = data => requireThat(Object.entries(version).every(([k,v]) => data?.[k] === v),
  'Versioni di Astra e del catalogo incompatibili. Aggiorna la wiki e il Worker insieme.');

function checkRule(rule) {
  requireThat(fields(rule,['id','on','steps']) && validId(rule.id) && validId(rule.on)
    && Array.isArray(rule.steps) && rule.steps.length <= catalog.limits.stepsPerRule,'Programma non valido.');
  for (const step of rule.steps) {
    requireThat(fields(step,['op','args','as','when','rollback','commit']) && text(step.op,140)
      && (!('args' in step) || object(step.args)), 'Usa soltanto blocchi SDK con argomenti strutturati.');
  }
}
function checkTree(obj,depth = 0) {
  requireThat(depth <= catalog.limits.dataDepth,'Dati troppo annidati.');
  if (obj && typeof obj === 'object') for (const [k,v] of Object.entries(obj)) {
    requireThat(!['__proto__','constructor','prototype'].includes(k),'Nome di campo non ammesso.');
    checkTree(v,depth+1);
  }
}
export function linkedIds(rule) {
  const links = new Set();
  for (const {args} of rule?.steps ?? []) {
    if (typeof args?.program === 'string' && args.program) links.add(args.program);
    if (Array.isArray(args?.programs)) for (const id of args.programs) if (validId(id)) links.add(id);
  }
  return [...links];
}
export function makeRequest({mode,instruction,rule,selected=-1,examples=[],previous=null,npc}) {
  const edit = mode === 'edit';
  return readRequest({...version,mode,instruction:instruction.trim(),rule:edit ? rule : null,
    selected:edit ? selected : -1,examples,previous,...(npc!=null ? {npc} : {})});
}
export function readRequest(data) {
  checkVersion(data);
  checkTree(data);
  requireThat(fields(data,[...Object.keys(version),'mode','instruction','rule','selected','examples','previous','npc'])
    && ['create','edit'].includes(data.mode) && text(data.instruction,INSTRUCTION_MAX),
    'Descrivi cosa vuoi ottenere in un massimo di 4.000 caratteri.');
  if (Object.hasOwn(data,'npc')) {
    requireThat(data.mode==='create' && object(data.npc),'Il contesto PNG richiede una nuova proposta.');
    validateClassicContext(data.npc);
  }
  if (data.mode === 'edit') checkRule(data.rule);
  else requireThat(data.rule === null,'La creazione non richiede un programma esistente.');
  requireThat(Number.isInteger(data.selected) && data.selected >= -1
    && data.selected < (data.rule?.steps.length ?? 0),'Selezione del blocco non valida.');
  requireThat(Array.isArray(data.examples) && data.examples.length <= 3 &&
    JSON.stringify(data.examples).length <= 12000,'Esempi troppo lunghi.');
  for (const rule of data.examples) checkRule(rule);
  if (data.previous !== null) {
    checkAnswer(data.previous,data);
    if (data.npc) checkAttackAliases({manifest:{rules:data.previous.rules}},data.npc);
  }
  requireThat(JSON.stringify(data).length <= 63000,'Richiesta troppo grande. Prova con un programma più breve.');
  return data;
}

// Il Worker /2 precedente rifiuta il campo npc prima di interrogare il modello.
// Non eliminare una parte della proposta durante una revisione assistita.
export function legacyRequest(request) {
  if (!request.npc || request.previous?.manual?.length || request.previous?.composition) return null;
  const {npc,...body}=request;
  if (body.previous) {
    const {manual,composition,...previous}=body.previous;
    body.previous=previous;
  }
  return readRequest(body);
}

function checkAnswer(answer,request) {
  requireThat(fields(answer,['status','title','summary','notes','rules','trial',...(request.npc?['manual','composition']:[])])
    && ['proposal','question','unsupported'].includes(answer.status) && text(answer.summary,1500)
    && Array.isArray(answer.notes) && answer.notes.length <= 10 && answer.notes.every(n => text(n,800))
    && Array.isArray(answer.rules) && answer.rules.length <= 6 && typeof answer.title === 'string'
    && answer.title.length <= 160,'Formato della proposta non valido.');
  if (Object.hasOwn(answer,'manual')) {
    requireThat(Array.isArray(answer.manual) && answer.manual.length<=10 &&
      answer.manual.every(n=>text(n,600)),'Indica al massimo dieci istruzioni brevi da gestire al tavolo.');
  }
  if (answer.status !== 'proposal') {
    requireThat(!answer.rules.length && answer.trial === null && !answer.manual?.length && answer.composition==null,
      'Una richiesta di chiarimento deve essere priva di programmi.');
    return;
  }
  if (answer.composition!=null) {
    requireThat(!answer.rules.length && answer.trial===null && answer.title.trim(),
      'Usa una sola composizione classica con titolo, senza programmi SDK o prove inventate.');
    validateClassic(answer.composition,request.npc);
    return;
  }
  requireThat(answer.rules.length && (request.mode === 'edit' || answer.title.trim()),'Mancano il titolo o i blocchi della proposta.');
  const ids = new Set();
  for (const rule of answer.rules) {
    checkRule(rule);
    for (const [index,step] of rule.steps.entries()) {
      if (step.op !== 'counter.streak') continue;
      const hit = step.args?.hit?.$ref;
      const before = rule.steps.slice(0,index);
      const gated = hit && (step.when?.$ref === hit || before.some(s =>
        s.op === 'guard' && s.when === undefined && s.args?.test?.$ref === hit));
      requireThat(!gated && (rule.on !== 'attack.hit' || before.some(s => s.op === 'attack.roll')),
        'counter.streak deve ricevere anche i mancati. Registra l’esito di ogni attacco risolto prima della guardia sul colpo a segno.');
    }
    requireThat(rule.steps.length && !ids.has(rule.id),'Programma vuoto o ID duplicato.');
    ids.add(rule.id);
  }
  const first = answer.rules[0];
  if (request.mode === 'edit') requireThat(first.id === request.rule.id,'In modifica conserva l’ID del programma selezionato.');
  const seen = new Set([first.id]);
  for (const id of seen) {
    const rule = answer.rules.find(r => r.id === id);
    if (rule) for (const link of linkedIds(rule)) seen.add(link);
  }
  requireThat([...ids].every(id => seen.has(id)),'Sottoprogramma scollegato dalla proposta.');
  requireThat(answer.trial === null || fields(answer.trial,['input','replies','iterations']),
    'I dati di prova devono contenere soltanto input, replies e iterations.');
}
export function envelope(answer) { return {...version,answer}; }
export function readAnswer(data,request) {
  checkVersion(data);
  checkTree(data.answer);
  checkAnswer(data.answer,request);
  return data.answer;
}
function validate(p) {
  const checked = readProject(p);
  const errors = errorsFor(checked);
  if (errors.length) throw Error(errors.slice(0,3).map(e => e.message).join(' · '));
  return checked;
}

// Il Worker riceve la sola regola corrente. I riferimenti già esistenti sono
// interfacce opache nella verifica statica. L’editor verifica il grafo reale.
export function checkPortable(answer,request) {
  readAnswer(envelope(answer),request);
  if (answer.status !== 'proposal' || answer.composition!=null) return;
  const rules = [...answer.rules];
  const references = linkedIds(request.rule);
  for (const id of references) {
    if (!validId(id) || id === request.rule.id) continue;
    if (rules.some(r => r.id === id)) throw Error('Non sostituire i sottoprogrammi esistenti.');
    rules.push({id,on:'external',steps:[{op:'return',args:{value:null}}]});
  }
  const project=validate(projectFrom({title:answer.title.trim() || 'Anteprima',entry:rules[0].id,
    manifest:{version:1,rules},trial:answer.trial ?? {}}));
  if (request.npc) checkNpcProgram(project,request.npc);
}

// Prova preventiva con i soli metadati non identificativi. Lato client e
// Foundry il controllo viene ripetuto sulla scheda e sui suoi veri consumi.
function checkNpcProgram(project,npc) {
  checkAttackAliases(project,npc);
  const {entry,manifest}=project;
  const operations=manifest.rules.flatMap(r=>r.steps.map(s=>s.op));
  requireThat(operations.some(op=>!['guard','return','set','program.run','target.each','activity.select','attack.roll',
    'target.choose','target.clear','target.confirm','target.resolve','target.identifiers','target.distance',
    'range.check','token.within','hp.current','resource.info','number.request','movement.confirm'].includes(op)
    && !op.startsWith('choice.')),'La proposta non esegue alcuna parte della capacità. Proponi un effetto reale o indica il limite.');
  const on=manifest.rules[0].on;
  const turn=on==='turn.start'||on==='turn.end';
  const activities=Object.fromEntries(npc.activities.map(a=>[a.id,{
    _id:a.id,type:a.type,...(a.hasDamage&&{damage:{parts:[{}]}}),
    ...(a.hasEffects&&{effects:[{}]}),...(a.hasHealing&&{healing:{number:1}})
  }]));
  // Per un'importazione ancora priva di attività è possibile preparare la
  // bozza per un tasto di utilità. Il collegamento richiederà l’attività vera.
  if (!npc.activities.length && !turn) activities.draft={_id:'draft',type:'utility'};
  const errors=new Set();
  for (const activity of turn?['']:Object.keys(activities)) {
    try {
      validateBinding({version:1,sdk:SDK,activity,entry,manifest},activities);
      return;
    } catch (e) { errors.add(e.message); }
  }
  throw TypeError('Nessuna attività compatibile. '+[...errors].slice(0,3).join(' '));
}

export function previewFor(data,request,source) {
  const answer = readAnswer(data,request);
  requireThat(answer.status !== 'unsupported' || data.catalogReviewed === true,
    'Verifica del catalogo incompleta. Aggiorna il Worker prima di riprovare.');
  if (answer.status !== 'proposal') return {answer};
  const manual=request.npc ? answer.manual??[] : undefined;
  if (answer.composition!=null) {
    const composition=validateClassic(answer.composition,request.npc);
    return {answer:{...answer,composition},composition,manual};
  }
  const [main,...additional] = answer.rules;
  let candidate;
  if (request.mode === 'edit') {
    candidate = structuredClone(source);
    const rules = candidate.manifest.rules;
    const pos = rules.findIndex(r => r.id === main.id);
    requireThat(pos >= 0 && JSON.stringify(rules[pos]) === JSON.stringify(request.rule),
      'Il programma è cambiato. Ripeti la richiesta sulla versione corrente.');
    requireThat(!additional.some(newRule => rules.some(current => current.id === newRule.id)),
      'Un nuovo sottoprogramma ha lo stesso ID di un programma esistente.');
    rules.splice(pos,1,main);
    rules.push(...additional);
  } else {
    candidate = projectFrom({title:answer.title.trim(),entry:main.id,
      manifest:{version:1,rules:answer.rules},trial:answer.trial ?? {}});
  }
  const project = validate(candidate);
  if (request.npc) checkAttackAliases(project,request.npc);
  const trial = answer.trial ?? (main.id === project.entry ? project.trial : {});
  const plan = simulation({...project,entry:main.id,trial});
  return {answer,project,plan,...(request.npc?{manual}:{})};
}
