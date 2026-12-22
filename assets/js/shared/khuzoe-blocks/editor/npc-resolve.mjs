import {attackRefs} from './npc-classic.mjs';

// Gli alias valgono solo per la proiezione della scheda consegnata ad Astra.
// Non sostituire ricorsivamente stringhe arbitrarie, prove, descrizioni o etichette.
function resolve(project,available) {
  const refs = new Map(), copy = structuredClone(project);
  const mapId = alias => {
    if (typeof alias !== 'string' || !available.has(alias) || !available.get(alias))
      throw TypeError('Seleziona un attacco ordinario presente nella scheda corrente del PNG.');
    refs.set(alias,available.get(alias));
    return available.get(alias);
  };
  for (const rule of copy.manifest.rules) {
    const choices = new Map(), resolved = new Set();
    for (const step of rule.steps) {
      if (step.op === 'activity.select') {
        const id = step.args?.id;
        if (typeof id === 'string') step.args.id = mapId(id);
        else {
          // Non accettare ID da input, espressioni o altre sorgenti dinamiche.
          const choice = choices.get(id?.$ref);
          if (!choice || Object.keys(id).length!==1 || !Array.isArray(choice.args?.options) || !choice.args.options.length)
            throw TypeError('Il riferimento all’attacco deve provenire direttamente da choice.pick con opzioni note.');
          if (!resolved.has(choice)) {
            choice.args.options = choice.args.options.map(mapId);
            resolved.add(choice);
          }
        }
      }
      if (step.as) {
        if (step.op==='choice.pick') choices.set(step.as,step);
        else choices.delete(step.as);
      }
    }
    // Rifiuta confronti che dipendono dall'alias anziché dal valore logico
    // della scelta. Altrimenti la sostituzione delle opzioni cambierebbe i rami.
    if (resolved.size) {
      const variables=new Set([...resolved].map(choice=>choice.as));
      const checks=v=>{
        if (!v || typeof v!=='object') return;
        if (typeof v.$ref==='string' && variables.has(v.$ref.split('.')[0]))
          throw TypeError('Per confrontare un attacco scegli un valore simbolico e usa activity.select con un ID letterale per ramo.');
        for (const x of Object.values(v)) checks(x);
      };
      for (const step of rule.steps) {
        checks(step.when);
        if (step.op!=='activity.select' && step.op!=='guard') checks(step.args);
        if (step.op==='guard' && !variables.has(step.args?.test?.$ref)) checks(step.args);
      }
    }
  }
  return {copy,refs:[...refs].sort(([a],[b])=>a<b?-1:a>b?1:0)};
}

export function checkAttackAliases(project,npc) {
  return resolve(project,new Map(npc.attacks.map(({id})=>[id,id]))).refs;
}
const needsRefs = project => project?.manifest?.rules?.some(rule=>rule.steps.some(s=>s.op==='activity.select'));
export function programReferences(project,doc,ability) {
  return needsRefs(project) ? resolve(project,attackRefs(doc,ability)).refs : [];
}
export function bindProgram(project,doc,ability) {
  return needsRefs(project) ? resolve(project,attackRefs(doc,ability)).copy : project;
}
