import {catalog} from '../index.mjs';
import {createSimulator} from '../simulator/session.mjs';
import {storyOf} from '../simulator/scene.mjs';
import {projectFrom,readProject,errorsFor,simulation} from './model.mjs';
import {draftStore} from './drafts.mjs';
import {makeRequest,previewFor} from './astra-contract.mjs';
import {findExamples} from './astra-examples.mjs';
import {readNpc,npcInstruction} from './npc-sheet.mjs';
import {makeNpcCatalog,campaignReference} from './npc-catalog.mjs';
import {classicContext,classicCandidates,validateClassic,attackRefs,activityRefs} from './npc-classic.mjs';
import {programReferences} from './npc-resolve.mjs';
import {prepareTrial,interactions} from './npc-checks.mjs';

export const labels = {
  existing:'Già configurata', catalog:'Dal catalogo', compare:'Da confrontare',
  missing:'Da generare', question:'Da chiarire', generated:'Proposta di Astra',
  unsupported:'Da gestire al tavolo', error:'Da riprovare', saved:'Approvata', skipped:'Al tavolo'
};
const sources=new WeakMap();
export const proposed=row=>!!(row.project||row.composition||row.setup);
export const setupOffers=profile=>profile?.state!=='setup'?[]:profile.offer?[{label:'Completa con il profilo Khuzoe',offer:profile.offer}]:
  Array.isArray(profile.choices)?profile.choices:[];
function references(row,source=sources.get(row)) {
  const {ability,composition,project}=row;
  if(!source)return [];
  if(project)return programReferences(project,source,ability);
  if(!composition)return [];
  const ids=attackRefs(source,ability);
  const keys=activityRefs(source,ability);
  return composition.rules.flatMap(r=>[
    ...(r.activity?[[r.activity,keys.get(r.activity)]]:[]),
    ...(r.action==='strike'?[[r.kind,ids.get(r.kind)]]:[])
  ]);
}
const cleanPlan={project:null,composition:null,setup:null,destination:'',trialNotes:[],manual:[]};
export const readyForBatch = row => !row.ability.existing && !row.profile && !['queued','connected','managed'].includes(row.connection) &&
  !row.saved && !proposed(row) && ['missing','compare','error'].includes(row.status);
export function createAnalysis(source,archive) {
  const sheet = readNpc(source);
  const match = makeNpcCatalog(archive);
  const rows = sheet.abilities.map(ability => {
    const row = {ability,candidates:[],status:'missing',notes:[],manual:[],extra:'',selected:false};
    sources.set(row,source);
    try {
      const item=source.definition?.items?.find(i=>ability.itemId&&i.itemId===ability.itemId);
      row.profile=item?.definition?.khuzoeProfile;
      row.campaign=campaignReference(archive,ability);
      row.context=classicContext(source,ability);
      const classic=ability.existing?[]:classicCandidates(source,ability,row.context);
      row.candidates = [...classic,...match(ability,sheet)];
      if(!ability.existing)row.candidates.unshift(...setupOffers(row.profile).map(({label,offer})=>({
        id:'native.setup'+(offer.choice?'.'+offer.choice:''),setup:offer,exact:!offer.choice,name:label,reason:row.profile.message
      })));
      const full = row.candidates.find(c=>c.exact && !c.partial && (row.profile?.state!=='setup'||c.setup));
      if (ability.existing) {
        row.status='existing';
        if(ability.linked && source.permissions?.isEditor===true){
          const item=source.definition?.items?.find(i=>i.itemId===ability.itemId);
          const program=item?.definition?.flags?.['khuzoe-automations']?.program;
          if(program?.sdk===catalog.moduleVersion) {
            const {entry,manifest}=program;
            Object.assign(row,prepared(row,projectFrom({title:ability.name,entry,manifest})));
          }
        }
      }
      else if (full) reuse(row,full);
      else if (row.candidates.length) row.status = 'compare';
      else if (!ability.hasDetails && !ability.description) {
        row.status='question';
        row.summary='La scheda contiene solo il nome. Indica cosa succede al tavolo.';
      }
    } catch (e) {
      row.status=ability.existing?'existing':'error';
      row.error='Confronto con il catalogo non riuscito. '+e.message;
    }
    row.selected = readyForBatch(row) && !!(ability.hasDetails || ability.description);
    return row;
  });
  return {sheet,rows};
}
function verified(value) {
  const project = readProject(value);
  const errors = errorsFor(project);
  if (errors.length) throw Error(errors[0].message);
  return project;
}
function prepared(row,project) {
  const trial = prepareTrial(project,row.ability);
  return {project:verified(trial.project),trialNotes:trial.notes};
}
// A revision is always a new proposal. Never carry the sign-off of the
// previous program over to different blocks, even in a second browser.
export function receiveProposal(row,preview,receipt) {
  const {answer,project,composition,manual}=preview;
  if(row.saved&&row.receipt===receipt)return;
  const next=composition?{composition}:prepared(row,project);
  Object.assign(row,cleanPlan,next,{receipt,notes:answer.notes,summary:answer.summary,
    status:'generated',error:'',selected:false,origin:'queue',candidate:null,
    saved:null,savedRevision:null,manual:manual??[]});
}

export function reuse(row,candidate) {
  if (!row.candidates.includes(candidate)) throw Error('Scegli una voce del catalogo.');
  const plan=candidate.setup?{setup:candidate.setup}:candidate.composition?
    {composition:validateClassic(candidate.composition,row.context)}:prepared(row,candidate.project);
  Object.assign(row,cleanPlan,plan,{
    status:'catalog',origin:'catalog',candidate,summary:candidate.reason,notes:candidate.notes??[],previous:null,manual:candidate.manual??[],
    error:'',saved:null,selected:false
  });
}
export function review(rows) {
  return interactions(rows.filter(row=>row.status!=='skipped'));
}
// Una sola esecuzione per versione della proposta. Se mancano risposte
// passa il controllo al DM senza inventare tiri o scegliere per lui.
const previews = new WeakMap();
export function tryProject(project) {
  if (!previews.has(project)) previews.set(project,(async()=>{
    try {
      let choice = false;
      const report = await createSimulator(project.manifest).run(simulation(project),{
        mode:'auto',decide(){choice=true;throw Error('Scelta richiesta.');}
      });
      if (choice) return {state:'pending',text:'Per terminare la prova serve una tua scelta. Premi Prova.'};
      if (report.status==='done') {
        const story=storyOf(report.events,project.trial?.map?.board);
        return {state:'done',text:'Prova automatica conclusa con i dati di esempio.',
          lines:story.slice(0,6).map(frame=>frame.text),other:Math.max(0,story.length-6)};
      }
      return {state:'error',text:'Prova da controllare. '+report.error};
    } catch (e) {return {state:'error',text:'Prova da controllare. '+e.message};}
  })());
  return previews.get(project);
}
export function requestFor(sheet,row,archive) {
  const instruction = npcInstruction(sheet,row.ability,row.extra.trim(),row.campaign);
  const examples = archive.library && archive.rules ?
    findExamples(archive,{instruction:row.ability.name+' '+row.ability.description}) : [];
  return makeRequest({mode:'create',instruction,examples,previous:row.previous ?? null,npc:row.context});
}
// Una richiesta per capacità indipendente. Ogni risposta attraversa gli
// stessi controlli dell'editor, incluso il riesame completo dei blocchi.
export async function generateRows({analysis,rows,archive,ask,signal,progress=()=>{}}) {
  const jobs = [...new Set(rows)].filter(r=>analysis.rows.includes(r) && !r.saved && !r.ability.existing && r.status!=='skipped');
  for (const [index,row] of jobs.entries()) {
    if (signal.aborted) break;
    progress({row,index,count:jobs.length});
    try {
      const request = requestFor(analysis.sheet,row,archive);
      const data = await ask(request,signal);
      if (signal.aborted) break;
      const {answer,project,composition,manual} = previewFor(data,request);
      if(data.legacyNpc)row.warning='Il Worker attivo usa ancora la versione precedente. Per le regole del compositore e le proposte assistite occorre il nuovo Worker.';
      // Se una revisione chiede una precisazione, mantieni l'ultima
      // proposta valida finché il DM non ne sceglie una nuova.
      const next = composition?{composition}:project?prepared(row,project):null;
      Object.assign(row,next&&cleanPlan,next,{previous:answer,notes:answer.notes,summary:answer.summary,
        status:next?'generated':answer.status,error:'',selected:false,
        ...(next && {origin:'astra',candidate:null,manual:manual??answer.manual??[]})});
    } catch (e) {
      if (signal.aborted) break;
      row.error = e.message || 'Proposta non valida.';
      if (!proposed(row)) row.status='error';
      row.selected=false;
      // Non reiterare un problema di accesso, quota o connettività per ogni voce.
      if (/accedi|sessione scaduta|raggiungibile|non è disponibile|quota|budget|attesa esaurito|tropp[ei] richiest|incompatibil|autorizza|permess/i.test(row.error))
        break;
    } finally { progress({row,index,count:jobs.length,finished:true}); }
  }
}
export function acceptTrial(row,raw) {
  if (!row.project || row.saved) throw Error('La proposta non è modificabile.');
  const current = simulation(row.project);
  if (raw.id !== current.id || JSON.stringify(raw.draft)!==JSON.stringify(current.draft))
    throw Error('Questa prova appartiene a un’altra automazione.');
  row.project = verified(projectFrom({...row.project,trial:raw}));
  row.trialNotes = ['Esiti e posizioni ripresi dalla prova nel simulatore.'];
}

// Le approvazioni creano bozze distinte. L'identità tiene separate campagne,
// mondi, forme e abilità omonime. Un cambio di scheda richiede nuova verifica.
export function approvals(storage,campaign,sheet) {
  const drafts = draftStore(storage,campaign);
  const key = row => 'khuzoe.npc.1.'+JSON.stringify([catalog.moduleVersion,campaign,sheet.worldId??'',
    sheet.id||sheet.name,row.ability.key]);
  // Impronta per invalidare l'abbinamento senza duplicare i dati della scheda in locale.
  // Linking one program leaves the other local approvals valid.
  function fingerprint(abilities) {
    const text=JSON.stringify([sheet.name,sheet.summary,abilities]);
    let mark = 2166136261;
    for (let i=0;i<text.length;i++) mark = Math.imul(mark ^ text.charCodeAt(i),16777619);
    return text.length+'-'+(mark>>>0);
  }
  const source = fingerprint(sheet.abilities.map(({linked,existing,managed,...a})=>a));
  const previous = fingerprint(sheet.abilities.map(({linked,...a})=>linked?{...a,existing:false}:a));
  // Keep the DM's table instructions in this browser, and only show them
  // with the exact program or composition whose approval they accompanied.
  function remember(row,selected) {
    if(!row.saved||!row.manual?.length||!selected)return;
    const raw=JSON.parse(storage.getItem(key(row))??'null');
    if(raw?.id!==row.saved)return;
    raw.bound=fingerprint(selected.value);
    storage.setItem(key(row),JSON.stringify(raw));
  }
  function restore(row) {
    const raw = storage.getItem(key(row));
    if (!raw) return;
    const link = JSON.parse(raw);
    if (row.ability.existing) {
      const doc=sources.get(row)?.definition?.items?.find(i=>i.itemId===row.ability.itemId);
      const flags=doc?.definition?.flags?.['khuzoe-automations'];
      const bound=flags?.program??flags?.composition;
      if(bound&&link.bound===fingerprint(bound)&&Array.isArray(link.manual))row.manual=link.manual;
      return;
    }
    if (link.source !== source && link.source !== previous) {
      row.warning='La scheda è cambiata. Ricontrolla la proposta prima di approvarla.';
      return;
    }
    row.receipt=link.receipt;
    const notes=Array.isArray(link.notes)?link.notes:[];
    const manual=Array.isArray(link.manual)?link.manual:[];
    const candidate=row.candidates.find(c=>c.id===link.candidateId) ?? null;
    if(link.composition||link.setup){
      const composition=link.composition?validateClassic(link.composition,row.context):null;
      if(link.setup&&!setupOffers(row.profile).some(c=>JSON.stringify(link.setup)===JSON.stringify(c.offer)))return;
      const next={...cleanPlan,composition,setup:link.setup,manual,notes,summary:link.summary,status:'saved',selected:false,
        saved:link.id,savedRevision:link.revision,origin:link.origin,candidate};
      if(JSON.stringify(link.references)!==JSON.stringify(references({...row,...next},sources.get(row)))) {
        row.warning='Le attività o gli attacchi sono cambiati. Verifica di nuovo i riferimenti.';return;
      }
      Object.assign(row,next);
      return;
    }
    const origin = drafts.load(link.id);
    if (!origin) return;
    const project = verified(origin.project);
    if(!row.ability.linked && JSON.stringify(link.references??[])!==JSON.stringify(references({ability:row.ability,project},sources.get(row)))){
      row.warning='I riferimenti agli attacchi sono cambiati. Rivedi la proposta.';return;
    }
    Object.assign(row,cleanPlan,{status:'saved',selected:false,project,saved:origin.id,savedRevision:origin.revision,origin:link.origin,
      summary:link.revision===origin.revision?'Bozza salvata in questo browser.':'Bozza aggiornata nell’editor dopo l’approvazione.',
      manual,notes,trialNotes:[],candidate});
  }
  function approve(row) {
    if (row.saved || !proposed(row) || !['catalog','generated'].includes(row.status))
      throw Error('Rivedi una proposta valida prima di approvarla.');
    const meta={source,receipt:row.receipt,origin:row.origin,candidateId:row.candidate?.id,notes:row.notes,manual:row.manual,
      summary:row.summary,references:references(row)};
    if(row.composition||row.setup){
      const composition=row.composition?validateClassic(row.composition,row.context):null;
      const result={id:'npc-'+crypto.randomUUID(),revision:1};
      storage.setItem(key(row),JSON.stringify({...meta,...result,composition,setup:row.setup}));
      Object.assign(row,{saved:result.id,savedRevision:result.revision,status:'saved',selected:false,error:''});
      return result;
    }
    const project = verified({...row.project,title:sheet.name+' · '+row.ability.name+(row.candidate?.partial?' · Una fase':'')});
    const result = drafts.save(project,null,{activate:false});
    Object.assign(row,{saved:result.id,savedRevision:result.revision,project,status:'saved',selected:false,error:''});
    try {
      storage.setItem(key(row),JSON.stringify({id:result.id,revision:result.revision,...meta}));
    } catch {
      row.warning='Bozza salvata. Spazio insufficiente per ricordare il collegamento alla scheda.';
    }
    return result;
  }
  function checkSaved(row) {
    if(row.composition||row.setup){
      const saved=JSON.parse(storage.getItem(key(row))??'null');
      if(!row.saved||saved?.id!==row.saved||JSON.stringify(saved.composition||saved.setup)!==JSON.stringify(row.composition||row.setup))
        throw Error('Proposta modificata. Riapri la scheda.');
      return;
    }
    if(!row.saved || drafts.load(row.saved)?.revision!==row.savedRevision)
      throw Error('Bozza cambiata in un’altra finestra. Riapri la revisione per vedere la nuova versione.');
  }
  function reopen(row){
    checkSaved(row);
    if(row.project||row.ability.existing||['queued','managed','connected'].includes(row.connection))throw Error('Proposta già collegata o in coda.');
    storage.removeItem(key(row));
    Object.assign(row,{status:['astra','queue'].includes(row.origin)?'generated':'catalog',saved:null,savedRevision:null});
  }
  return {restore,approve,checkSaved,reopen,remember};
}
