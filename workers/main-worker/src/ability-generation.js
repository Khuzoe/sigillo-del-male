import {gameplaySchema,gameplayInstructions,blockInstructions,finishNewAbility,finishEditedItem} from "./npc-playability.js";
import {TEXT_MODEL as ABILITY_MODEL} from './ai-catalog.js';
import {readAiSettings, renderConfiguredPrompt, resolveImageQuality} from './ai-settings.js';
import {validArtDirection} from './art-direction.js';
import {GENERATION_WAIT_MS, GENERATION_PENDING_MS, generationDeadline, recoverGeneration, ownsGeneration, generationStopResponse} from "./generation-lifecycle.js";
import {avatarReferenceKey, webpHasAlpha, webpSize} from "./avatar-generation.js";
import { callActorCard } from "./actor-card.js";
import {ABILITY_SCHEMA, validateAbility, compileAbility} from "../../../assets/js/shared/npc-ability-schema.mjs";
import {generateNpcSuggestions} from "./npc-suggestions.js";
import {buildAbilityIconPrompt,abilityIconQuality,ABILITY_ICON_PROMPT_VERSION,ABILITY_ICON_MODEL} from './ability-icon-prompt.js';
export {ABILITY_ICON_STYLE,ABILITY_ICON_MODEL} from './ability-icon-prompt.js';
import {npcVisualReferenceInput,NPC_SHEET_VISUAL_INPUT_VERSION} from './npc-visual-reference.js';
import {GenerationError, fetchGeneration, readGenerationResponse, readStructuredGeneration, responseMetadata, generationFailure} from "./ai-generation-errors.js";
import {generationContext,withAutomations,compileComposedProposal,catalogMessage,supportsComposition,levelOf,checkProposal,checkProgressionRequest} from "../../../assets/js/shared/khuzoe-ai.mjs";
import {NATIVE_ABILITY_FORMAT, NATIVE_ABILITY_SCHEMA, compileNativeAbilityProposal, validateNativeAbilityDraft, nativeAbilitySummary} from "../../../assets/js/shared/npc-native-ability.mjs";
import {nativeAbilityContext, nativeAbilityFingerprint} from "./npc-native-ability-context.js";

import {NATIVE_ABILITY_EDIT_FORMAT, NATIVE_ABILITY_EDIT_SCHEMA, NATIVE_ABILITY_EDIT_COMPILER_VERSION, compileNativeAbilityEdit, validateNativeAbilityEditDraft, nativeAbilityEditChanges, nativeAbilityEditSummary} from "../../../assets/js/shared/npc-native-ability-edit.mjs";
import {nativeAbilityEditSource, nativeAbilityEditContext, nativeAbilityEditCapabilities, nativeAbilityEditFingerprint} from "./npc-native-ability-edit-context.js";
import {NPC_SHEET_AI_FORMAT,NPC_SHEET_AI_COMPILER,NPC_SHEET_AI_SCHEMA,NPC_SHEET_AUTOMATION_SCHEMA,NPC_SHEET_AI_STATBLOCK_SCHEMA,NPC_SHEET_AI_TRANSLATION_SCHEMA,npcSheetProtectedEffects,compileNpcSheetProposal,validateNpcSheetDraft} from "../../../assets/js/shared/npc-sheet-ai-model.mjs";
import {NPC_AUTOMATION_INSTRUCTIONS,NPC_STATBLOCK_INSTRUCTIONS,NPC_LEGENDARY_INSTRUCTIONS} from './npc-sheet-ai-context.js';
import {decodeNpcAiValue,NpcAiJsonError} from "../../../assets/js/shared/npc-ai-values.mjs";
import {NpcAiFieldConflict} from "../../../assets/js/shared/npc-ai-field-changes.mjs";
import {handleNpcSheetAi} from "./npc-sheet-ai-service.js";
import {npcSheetJobStorage,MAX_SHEET_JOB_BYTES} from "./npc-sheet-job-storage.js";
import {generateAbilityTranslation} from './ability-translations.js';
import {reviewSkillTree, rewriteSkillNode} from './skill-node-generation.js';
import {lastSkillNodePreview, listSkillNodePreviews, saveGenerationResult} from './skill-node-previews.js';
import {catalogReviewGroups, proposeCatalogMechanics, reviewCatalogItem} from './catalog-item-review.js';
import {writeDossier, dossierArtInput, organizeDossier} from './dossier-generation.js';
import {reviseDossier} from './dossier-revision.js';
import {validateAbilityTranslation} from '../../../assets/js/shared/ability-translation.mjs';

export {ABILITY_MODEL};
const PRIVATE = "_private/ai-abilities/";
function generationIconQuality(job) {
  if (job.kind === 'ability-icon') return job.iconQuality || 'medium';
  const {item, itemType} = job.draft;
  return abilityIconQuality(item?.type || itemType, item?.system || job.draft);
}

function rejectedJsonFields(job) {
  const fields = [];
  const operations=job.rejectedProposal?.operations;
  if(!Array.isArray(operations))return fields;
  for (const [opIndex, operation] of operations.entries()) {
    if(!Array.isArray(operation?.changes))continue;
    for (const [changeIndex, change] of operation.changes.entries()) {
      const encoded=change?.valueJson ?? change?.value;
      if (typeof encoded !== 'string' || typeof change.path !== 'string') continue;
      const original = operation.targetType === 'Actor' ? job.actorSource : job.actorSource.items?.find(item => item._id === operation.targetId);
      try { decodeNpcAiValue(change, original); } catch (error) {
        if (error instanceof NpcAiJsonError) fields.push({opIndex,changeIndex,name:operation.name || operation.targetId,path:change.path,valueJson:encoded});
      }
    }
  }
  return fields;
}
function missingAbilityBonuses(job){
  const needed=new Set();
  if(!Array.isArray(job.rejectedProposal.operations))return [];
  for(const op of job.rejectedProposal.operations){
    if(op?.targetType!=='Actor'||op.targetId!==job.actorSource._id||!Array.isArray(op.changes))continue;
    for(const change of op.changes){
      const key=/^system\.abilities\.(str|dex|con|int|wis|cha)\.bonuses(?:\.|$)/.exec(change?.path)?.[1];
      if(key && !Object.hasOwn(job.actorSource.system?.abilities?.[key]||{},'bonuses'))needed.add(key);
    }
  }
  return [...needed];
}
function compileStoredSheet(job,candidate=job.rejectedProposal,selections=job.fieldSelections||[]){
  let step=0;
  const choose=(opIndex,issue)=>{
    const saved=selections[step];
    if(!saved)return undefined;
    if(saved.opIndex!==opIndex||saved.path!==issue.path||!Number.isInteger(saved.option)||!issue.choices[saved.option])throw new Error('La scelta del campo non corrisponde più alla proposta.');
    step++;
    return saved.option;
  };
  try{
    const draft=compileNpcSheetProposal(candidate,job.actorSource,job.options,true,choose,sheetCompletion(job,candidate));
    if(step!==selections.length)throw new Error('La proposta contiene una scelta superata.');
    return {draft};
  }catch(error){
    if(!(error instanceof NpcAiFieldConflict))throw error;
    return {overlap:{step,opIndex:error.opIndex,name:error.targetName,path:error.path,choices:error.choices,...(error.kind&&{kind:error.kind})}};
  }
}
function finishSheetRecovery(job,draft){
  job.draft=draft;job.status='ready';job.error='';job.recoveredAt=new Date().toISOString();
  delete job.errorDetail;delete job.rejectedProposal;delete job.hasFieldConflict;delete job.fieldSelections;
}
function fieldConflictMessage(overlap){
  if(overlap.kind==='legendary-source')return `Operazione ${overlap.opIndex+1} · ${overlap.name}. Premi «Correggi proposta senza AI» per scegliere l’attività da usare come leggendaria.`;
  if(overlap.path==='flags.cripta-wiki-sync.legendaryUse.activityId')return `Operazione ${overlap.opIndex+1} · ${overlap.name}. L’AI ha indicato più attività per lo stesso uso leggendario. Premi «Correggi proposta senza AI» per scegliere l’attività.`;
  return `Operazione ${overlap.opIndex+1} · ${overlap.name}: campi sovrapposti su ${overlap.path}. Premi «Correggi proposta senza AI» per scegliere il valore.`;
}
const pending = job => ["pending", "running", "icon-pending", "icon-running"].includes(job?.status);
const reply = (data, status = 200) => Response.json(data, {status, headers: {"Cache-Control": "private, no-store"}});
const fail = (error, status = 400) => reply({ok: false, error}, status);
const sheetCapabilities={nativeSheetFormat:NPC_SHEET_AI_FORMAT, nativeSheetEditor:NPC_SHEET_AI_COMPILER, nativeSheetVisualInput:NPC_SHEET_VISUAL_INPUT_VERSION, nativeSheetStatblock:1,nativeSheetAutomate:1};
const scope = context => ['skill-node', 'catalog-item', 'dossier'].includes(context.purpose) ? JSON.stringify([context.purpose, context.campaignId, context.accountId, context.tree])
  : `${context.campaignId}:${context.worldId}:${context.actorId}${context.purpose === 'ability-translations' ? `:translations:${context.itemId || ''}` : context.purpose === "ability-icons" ? `:icons:${context.itemId || ""}` : context.purpose === "native-sheet" ? ":sheet" : context.purpose === "suggestions" ? ":suggestions" : context.purpose === "native-ability" ? ":native" : context.purpose === "native-ability-edit" ? `:edit:${context.itemId}` : ""}`;
function sheetActivityRiders(source){
  return Object.fromEntries((source?.items||[]).flatMap(item=>{
    const ids=item.flags?.dnd5e?.riders?.activity;
    return Array.isArray(ids)&&ids.length?[[item._id,ids]]:[];
  }));
}
const publicJob = job => job ? {id: job.id, status: job.status, details: job.details, ...(job.cardWarning && {cardWarning:job.cardWarning}), ...(job.kind==="ability-translation"?{channel:"translations",itemId:job.context.itemId}:job.kind==="ability-icon"?{channel:"icons",itemId:job.context.itemId}:{}), ...(job.context?.purpose==="native-ability"?{channel:"native"}:job.context?.purpose==="native-ability-edit"?{channel:"edit",itemId:job.context.itemId}:{}), ...(job.format===NPC_SHEET_AI_FORMAT?{channel:'sheet',...(job.status==='uncertain'&&job.hasFieldConflict&&{canResolveOverlap:true}),canRepairJson:job.status==='uncertain'&&rejectedJsonFields(job).length>0,usesAvatar:Boolean(job.referenceKey),sheetOptions:{mode:job.options.mode,sharedRuntime:job.options.sharedRuntime,capabilities:job.options.capabilities,activityRiders:sheetActivityRiders(job.actorSource),protectedEffects:npcSheetProtectedEffects(job.actorSource)}}:{}), ...(job.format ? {format:job.format} : {}), ...(job.recoveredAt?{recoveredAt:job.recoveredAt}:{}), draft: job.draft || null, report: job.report || null, iconId: job.iconId || "", iconAttempt: job.iconAttempt || "", iconError: job.iconError || "", error: job.error || "", errorDetail: job.errorDetail || null, iconErrorDetail: job.iconErrorDetail || null, command: job.command || null, createdAt: job.createdAt, startedAt: job.startedAt || null, deadlineAt: generationDeadline(job)} : null;
const preparedDocument=job=>job.format===NPC_SHEET_AI_FORMAT&&job.prepared?{...job.prepared,draft:job.prepared.draft||job.draft}:job.prepared;
const validateDraft=(input,format,job)=>format===NPC_SHEET_AI_FORMAT?validateNpcSheetDraft(input,job.actorSource,job.options):format===NATIVE_ABILITY_EDIT_FORMAT?validateNativeAbilityEditDraft(input,job?.itemSource,job?.capabilities||input?.capabilities||{}):format===NATIVE_ABILITY_FORMAT?validateNativeAbilityDraft(input):validateAbility(input);
// Keep rejected edits privately so a corrected compiler can recover them
// without another provider call. Raw candidates never appear in publicJob.
function keepRejectedEdit(job,proposal) {
  const compact={...job,sheet:undefined,rejectedProposal:proposal,rejectedCompilerVersion:NATIVE_ABILITY_EDIT_COMPILER_VERSION};
  if(new TextEncoder().encode(JSON.stringify(compact)).length>118000)return;
  job.rejectedProposal=structuredClone(proposal);job.rejectedCompilerVersion=NATIVE_ABILITY_EDIT_COMPILER_VERSION;
  delete job.sheet;
}
function sheetCompletion(job,proposal) {
  if(job.options.mode==="translate")return;
  const scoped=job.options.mode==="general"&&proposal?.operations?.filter(op=>op.targetType==="Item").length===1;
  return (item,original,op,notes)=>finishEditedItem(item,original,op,{actor:job.actorSource,notes,request:scoped?job.details:""});
}
function compileEditedAbility(job,proposal) {
  const data=structuredClone(proposal);
  return compileNativeAbilityEdit(data,job.itemSource,job.capabilities,false,undefined,(item,original,op)=>
    finishEditedItem(item,original,op,{actor:job.sheet?.monster?.actor,notes:data,request:job.details}));
}
function compileGeneratedSheet(job,proposal){
  try{return compileNpcSheetProposal(proposal,job.actorSource,job.options,true,undefined,sheetCompletion(job,proposal));}
  catch(error){
    const compact={...job,sheet:undefined,rejectedProposal:proposal,rejectedSheetCompiler:NPC_SHEET_AI_COMPILER};
    if(new TextEncoder().encode(JSON.stringify(compact)).length<MAX_SHEET_JOB_BYTES){
      job.rejectedProposal=proposal;job.rejectedSheetCompiler=NPC_SHEET_AI_COMPILER;delete job.sheet;
      if(error instanceof NpcAiFieldConflict){
        job.hasFieldConflict=true;error.message=fieldConflictMessage({opIndex:error.opIndex,name:error.targetName,path:error.path,kind:error.kind});
      }
    }
    throw error;
  }
}
const plain = value => String(value || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

function buildCatalogItemPrompt(job, hasConcept, config) {
  const data = {[job.iconSubject === 'effect' ? 'effect' : 'item']:job.iconContext.name, description:job.iconContext.description,
    referenceName:job.iconContext.visualReferenceName, artDirection:job.draft.iconPrompt};
  return renderConfiguredPrompt(config, {concept:hasConcept, optional:job.optionalReferences?.length, data:JSON.stringify(data)});
}

// Send the entire mechanical sheet, not account IDs, dossiers, arbitrary flags or macros.
export function abilityContext(actor) {
  const d = actor.definition || {};
  const pick = (source, keys) => Object.fromEntries(keys.filter(key => source?.[key] !== undefined).map(key => [key, source[key]]));
  const result = {name: actor.name, type: actor.actorType,
    ...pick(d, ["abilities", "attributes", "details", "traits", "skills", "spellSlots", "resources", "bonuses", "size"]),
    items: (d.items || []).map(item => ({name: item.name, type: item.type,
      ...pick(item.definition || {}, ["activation", "range", "target", "uses", "damage", "attack", "save", "level", "properties", "effectiveRolls"]),
      description: plain(item.definition?.description?.value ?? item.definition?.description ?? item.description),
      activities: Object.values(item.definition?.activities || {}).map(activity => pick(activity, ["name", "type", "activation", "range", "target", "attack", "save", "damage", "healing", "uses", "consumption"])),
      rules: item.definition?.flags?.["khuzoe-automations"]?.npcRules || null,
      effects: (item.definition?.effects || []).map(effect => pick(effect, ["name", "disabled", "statuses", "duration", "changes", "system"]))
    })), effects: (d.effects || []).map(effect => pick(effect, ["name", "disabled", "statuses", "duration", "changes", "system"]))};
  // Some exports put biography in details. It is irrelevant to mechanical balance.
  if (result.details) { result.details = {...result.details}; delete result.details.biography; }
  if (new TextEncoder().encode(JSON.stringify(result)).length > 80000) throw new Error("Scheda troppo estesa per la generazione: nessun dato è stato inviato.");
  return result;
}
async function fingerprint(actor) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(abilityContext(actor))))), n => n.toString(16).padStart(2, "0")).join("");
}
async function suggestionFingerprint(actor) {
  const avatar = actor.media?.avatar || {};
  return JSON.stringify([await fingerprint(actor), avatar.path || "", avatar.revision || 0, avatar.hash || ""]);
}


export async function handleAbilityGeneration(request, route, campaignId, env, services) {
  if(new URL(request.url).searchParams.get('editor')===NPC_SHEET_AI_FORMAT)return handleNpcSheetAi(request,route,campaignId,env,services);
  const user = await services.requireUser(request);
  if (user instanceof Response) return user;
  if (!await services.isEditor(user, campaignId)) return fail("Solo il DM della campagna o l’admin può creare abilità con AI.", 403);
  if (!env.ABILITY_GENERATOR || !env.MEDIA_BUCKET) return fail("Aggiorna il Worker per attivare il generatore di abilità.", 503);
  const actor = await services.readActor(campaignId, route);
  if (!actor || actor.actorType !== "npc") return fail("NPC non trovato.", 404);
  const suggestions = route.purpose === "suggestions";
  const params=new URL(request.url).searchParams, editChannel=!suggestions&&params.get("editor")===NATIVE_ABILITY_EDIT_FORMAT;
  if(editChannel&&services.nativeGenerationEnabled!==true)return fail("L’archivio completo NPC non è ancora attivo per questa campagna.",409);
  const itemId=editChannel?params.get("item"):null;
  if(editChannel&&!/^[A-Za-z0-9]{16}$/.test(itemId||""))return fail("Seleziona una capacità esistente da modificare.");
  const nativeChannel=!suggestions&&services.nativeGenerationEnabled===true&&new URL(request.url).searchParams.get("editor")===NATIVE_ABILITY_FORMAT;
  const legacyContext={campaignId,worldId:route.worldId,actorId:route.actorId};
  const context = {...legacyContext, ...(suggestions ? {purpose: "suggestions"} : editChannel?{purpose:"native-ability-edit",itemId}:nativeChannel?{purpose:"native-ability"}:{})};
  const stub = env.ABILITY_GENERATOR.get(env.ABILITY_GENERATOR.idFromName("ability-generations-v1"));
  const call = (action, data = {}, channel=context) => stub.fetch(new Request(`https://ability.internal/${action}`, {method: "POST", body: JSON.stringify({...data, context:channel})}));
  // An older, still-running coordinator does not understand per-Item scopes.
  // Never let its legacy draft be interpreted as an edit of an existing Item.
  let editLatest;
  if(editChannel){
    try{
      const response=await call("latest");editLatest=await response.json();
      if(!response.ok||editLatest.nativeAbilityEditing!==1)return fail("Il generatore si sta aggiornando. Nessuna nuova chiamata AI è stata avviata. Riprova tra poco.",503);
      if(editLatest.job&&editLatest.job.format!==NATIVE_ABILITY_EDIT_FORMAT)return fail("La proposta non appartiene alla modifica di questa capacità.",409);
      if(route.jobId){const response=await call("job",{id:route.jobId});if(!response.ok)return response;const payload=await response.json();if(payload.job?.format!==NATIVE_ABILITY_EDIT_FORMAT||payload.job?.context?.itemId!==itemId)return fail("Proposta di modifica non trovata.",404);}
    }catch{return fail("Il generatore non è disponibile. Nessuna nuova chiamata AI è stata avviata.",503);}
  }
  if (request.method === "GET" && !route.action) {
    try {
      const response = editChannel?reply(editLatest):await call("latest", suggestions ? {fingerprint: await suggestionFingerprint(actor)} : {});
      const payload = await response.json();
      if(nativeChannel&&!payload.job){const old=await call("latest",{},legacyContext),previous=await old.json();if(previous.adoptedNative){const restored=await call("latest");payload.job=(await restored.json()).job;}else if(old.ok)payload.job=previous.job;}
      return reply({...payload, enabled: Boolean(env.OPENAI_API_KEY), canStop: payload.canStop === true, hasAvatar: Boolean(avatarReferenceKey(actor.media?.avatar?.path, campaignId)), canSync: editChannel ? (await services.readNativeActor?.(campaignId,route))?.snapshot?.versions?.nativeAbilityEdit===1 : actor.definition?.editor?.generatedAbilities === 1, version: 1});
    } catch (error) { return fail(error.message || "Analisi non disponibile."); }
  }
  if (request.method === "GET" && route.action === "preview") return call("preview", {id: route.jobId});
  if (request.method !== "POST") return fail("Operazione non supportata.", 405);
  let body;
  try {
    const text = await request.text();
    if (text.length > 3 * 1024 * 1024) return fail("Richiesta troppo grande.", 413);
    body = JSON.parse(text);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
  } catch { return fail("Richiesta non valida."); }
  try {
    if (route.action === "stop") return generationStopResponse(await call("stop", {id: route.jobId, attemptId: body.attemptId}));
    if (suggestions) {
      if (route.action === "discard") return call("discard-suggestions", {id: route.jobId});
      if (route.action) return fail("L’analisi non può modificare l’NPC.", 405);
      if (!env.OPENAI_API_KEY) return fail("Il generatore deve essere attivato dall’amministratore.", 503);
      if (!/^[a-f0-9-]{36}$/i.test(body.requestId || "") || typeof body.details !== "string" || body.details.length > 2000) return fail("Richiesta non valida: massimo 2000 caratteri.");
      const referenceKey = avatarReferenceKey(actor.media?.avatar?.path, campaignId);
      const reference = referenceKey && await env.MEDIA_BUCKET.head(referenceKey);
      if (!reference || reference.size > 12 * 1024 * 1024) return fail("Carica e salva un avatar sulla wiki prima dell’analisi (massimo 12 MB).");
      return call("create", {id: body.requestId, kind: "suggestions", details: body.details.trim(), referenceKey, referenceEtag: reference.etag || "",
        withIcon: false, sheet: abilityContext(actor), fingerprint: await suggestionFingerprint(actor)});
    }
    if (!validArtDirection(body.iconDirection)) return fail("Prompt dell’icona non valido.");
    if (!route.action) {
      if (!env.OPENAI_API_KEY) return fail("Il generatore deve essere attivato dall’amministratore.", 503);
      if (!/^[a-f0-9-]{36}$/i.test(body.requestId || "") || typeof body.details !== "string" || !body.details.trim() || body.details.length > 2000 || typeof body.withIcon !== "boolean") return fail("Descrivi l’abilità entro 2000 caratteri.");
      const referenceKey = avatarReferenceKey(actor.media?.avatar?.path, campaignId);
      if (body.withIcon) {
        const ref = referenceKey && await env.MEDIA_BUCKET.head(referenceKey);
        if (!ref || ref.size > 12 * 1024 * 1024) return fail("Per generare l’icona, carica e salva prima un avatar sulla wiki (massimo 12 MB).");
      }
      // Only a new creation can opt into the simple format on an older receiver.
      // Never downgrade a revision, an existing native draft or an Item edit.
      const source = (nativeChannel||editChannel)&&(!body.baseDraft || body.baseDraft.version === 1) ? await services.readNativeActor?.(campaignId,route) : null;
      const basic=nativeChannel&&!editChannel&&!body.baseDraft&&body.allowBasic===true&&actor.definition?.editor?.generatedAbilities===1;
      const native=basic&&source?.snapshot?.versions?.nativeAbilityCreate!==1?null:source;
      if(services.nativeGenerationEnabled&&(await services.readNativeCommands?.(campaignId,route)||[]).some(command=>command.status==='pending'&&command.nativeSheetVersion))return fail('Attendi il completamento della modifica completa di questo NPC prima di avviare un’altra proposta.',409);
      if(editChannel&&!native)return fail("La scheda completa non è ancora arrivata da Foundry.",409);
      let itemSource,capabilities;
      if(editChannel){
        itemSource=nativeAbilityEditSource(native,itemId);capabilities=nativeAbilityEditCapabilities(native);
        const commands=await services.readNativeCommands?.(campaignId,route)||[];
        if(commands.some(command=>command.status==="pending"&&(command.kind.startsWith('actor-link.')||command.target?.id===itemId||command.target?.itemId===itemId||command.target?.transferId&&command.target.transferId===itemSource.flags?.['cripta-wiki-sync']?.transferId)))return fail("Questa capacità ha modifiche in attesa. Attendi la sincronizzazione con Foundry prima di avviare una nuova richiesta AI.",409);
      }
      if(native && !editChannel && native.snapshot.versions.nativeAbilityCreate !== 1) return fail("Ricarica Foundry con Wiki Sync aggiornato e sincronizza la scheda prima di generare la nuova capacità.",409);
      if(native){const response=await call("latest"),available=await response.json();if(!response.ok||((editChannel?available.nativeAbilityEditing:available.nativeAbilityEditor)!==1||editChannel&&available.abilityEditCompiler!==NATIVE_ABILITY_EDIT_COMPILER_VERSION))return fail("Il generatore si sta aggiornando. La proposta non è stata avviata e non è stata prenotata una nuova chiamata AI. Riprova tra poco.",503);}
      const format=editChannel?NATIVE_ABILITY_EDIT_FORMAT:native?NATIVE_ABILITY_FORMAT:undefined;
      const composition=editChannel?{}:generationContext(actor,body);
      return call("create", {id: body.requestId, details: body.details.trim(), withIcon: body.withIcon, iconDirection:body.iconDirection, referenceKey,...(format?{format}:{}),
        ...(editChannel?{itemSource,capabilities}:{}),
        sheet:editChannel?nativeAbilityEditContext(native,actor,itemSource):{...(native?nativeAbilityContext(native,actor):abilityContext(actor)),...composition}, fingerprint:editChannel?await nativeAbilityEditFingerprint(native,actor,itemSource):native?await nativeAbilityFingerprint(native,actor):await fingerprint(actor), baseDraft:body.baseDraft?validateDraft(body.baseDraft,format,{itemSource,capabilities}):null});
    }
    if (["save", "icon"].includes(route.action)) {
      if (route.action === "icon" && !env.OPENAI_API_KEY) return fail("Generazione immagini non attiva.", 503);
      if (route.action === "icon" && !/^[a-f0-9-]{36}$/i.test(body.requestId || "")) return fail("Identificativo richiesta non valido.");
      return call(route.action, {id: route.jobId, draft:body.draft, requestId:body.requestId, iconDirection:body.iconDirection});
    }
    if (route.action !== "confirm") return fail("Operazione non supportata.", 405);
    const response = await call("job", {id: route.jobId});
    if (!response.ok) return response;
    const {job} = await response.json();
    if(editChannel&&job.format!==NATIVE_ABILITY_EDIT_FORMAT)return fail("La proposta non appartiene alla modifica di questa capacità.",409);
    if (job.status === "accepted") return reply({ok: true, command: job.command});
    const editing=job.format===NATIVE_ABILITY_EDIT_FORMAT;
    if(editing&&(!editChannel||job.context.itemId!==itemId))return fail("La proposta riguarda un’altra capacità.",409);
    if (!editing && actor.definition?.editor?.generatedAbilities !== 1) return fail("Aggiorna e ricarica Khuzoe Wiki Sync in Foundry, poi sincronizza questo NPC prima di aggiungere l’abilità.", 409);
    const chosen=job.prepared ? job.draft : body.draft;
    if(!editing&&supportsComposition(actor)){
      try{checkProposal(chosen,generationContext(actor,{composerVersion:1,catalogVersion:4}));}
      catch(error){return fail(error.message,409);}
    }
    const native=[NATIVE_ABILITY_FORMAT,NATIVE_ABILITY_EDIT_FORMAT].includes(job.format)?await services.readNativeActor?.(campaignId,route):null;
    if(job.format===NATIVE_ABILITY_FORMAT&&native?.snapshot?.versions?.nativeAbilityCreate!==1)return fail("Ricarica Foundry con Wiki Sync aggiornato prima di aggiungere questa capacità.",409);
    const currentItem=editing?nativeAbilityEditSource(native,itemId):null;
    if (!job.prepared && job.fingerprint !== (editing?await nativeAbilityEditFingerprint(native,actor,currentItem):native?await nativeAbilityFingerprint(native,actor):await fingerprint(actor))) return fail("Le statistiche dell’NPC sono cambiate. La bozza è conservata: aggiornala sulla scheda attuale prima di confermare.", 409);
    if(!editing && !supportsComposition(actor) && (chosen?.automations?.length || chosen?.item?.flags?.["khuzoe-automations"]?.composition))
      return fail("Il mondo non supporta le automazioni della bozza. Sincronizza la scheda prima di confermare.",409);
    const preparedResponse = await call("prepare", {id: route.jobId, draft: body.draft, icon: body.icon || "",mediaOrigin:new URL(request.url).origin});
    if (!preparedResponse.ok) return preparedResponse;
    const {document} = await preparedResponse.json();
    const queued = editing?await services.enqueueNativeEditor(document):await services.enqueue({kind: "item.create",...(native?{nativeAbilityVersion:1}:{}), expectedRevision: actor.revision, target: {transferId: document.transferId}, document});
    if (!queued.ok) return queued;
    const payload = await queued.json();
    if(editing)payload.command=payload.commands?.[0];
    const accepted = await call("accepted", {id: route.jobId, command: payload.command});
    if (!accepted.ok) return accepted;
    return reply(payload);
  } catch (error) {
    return fail(error.message || "Impossibile preparare l’abilità.",error.status||400);
  }
}

async function abilityIconReference(job, bucket, concept) {
  const key = concept ? concept.key : job.referenceKey;
  const etag = concept ? concept.etag : job.referenceEtag;
  const source = await bucket.get(key);
  if (!source || source.size > 12 * 1024 * 1024) throw new GenerationError("reference_missing", concept ? "L’immagine di riferimento non è più disponibile." : "L'avatar di riferimento non è più disponibile. Salva un avatar valido prima di rigenerare l'icona.");
  if (etag && source.etag !== etag) throw new GenerationError("reference_changed", concept ? "L’immagine di riferimento è cambiata." : "L'avatar di riferimento è cambiato. Avvia una nuova generazione.");
  const bytes = new Uint8Array(await source.arrayBuffer());
  let raw = "";
  for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
  const mime = /\.png$/i.test(key) ? "image/png" : /\.jpe?g$/i.test(key) ? "image/jpeg" : "image/webp";
  return {image_url: `data:${mime};base64,${btoa(raw)}`};
}

export class AbilityGenerationStore {
  constructor(state, env) { this.state = {storage:npcSheetJobStorage(state.storage)}; this.rawStorage = state.storage; this.env = env; this.queue = Promise.resolve(); }
  serial(fn) { const p = this.queue.then(fn); this.queue = p.catch(() => {}); return p; }
  async fetch(request) {
    const data = await request.json();
    return this.serial(async () => { try { return await this.handle(new URL(request.url).pathname.slice(1), data); } catch (error) { return fail(error.message || "Operazione non riuscita."); } });
  }
  async reserve(tx, kind, count = 1) {
    // Keep historical usage counters; provider credit and rate limits are the
    // only spending constraints. Legacy monthly-limit variables are ignored.
    const key = `usage:${kind}:${new Date().toISOString().slice(0, 7)}`;
    const used = Number(await tx.get(key) || 0);
    await tx.put(key, used + count);
  }
  async handle(action, input) {
    const s = this.state.storage, identity = scope(input.context);
    if (action !== "stop") await recoverGeneration(this.state, job => this.recoverExpired(job));
    if (action === 'last-skill-icon' && input.context.purpose === 'skill-node') {
      if (input.targets) return reply(await listSkillNodePreviews(this.rawStorage, input.context, input.targets));
      return reply(await lastSkillNodePreview(this.rawStorage, input.context, input.slot, input.legacy));
    }
    const latest = await s.get(`latest:${identity}`), id = action === "latest" ? latest : input.id;
    let job = id ? await s.get(`job:${id}`) : null;
    // Adopt native jobs from the first rollout without deleting their drafts.
    // Legacy clients must never receive a document they cannot interpret.
    if(job?.format===NATIVE_ABILITY_FORMAT&&!job.context.purpose&&input.context.purpose!=="suggestions"
      &&job.context.campaignId===input.context.campaignId&&job.context.worldId===input.context.worldId&&job.context.actorId===input.context.actorId){
      const previous=scope(job.context);job.context={...job.context,purpose:"native-ability"};await s.put(`job:${job.id}`,job);const nativeKey=`latest:${scope(job.context)}`,currentId=await s.get(nativeKey),current=currentId?await s.get(`job:${currentId}`):null;if(!current||Date.parse(current.createdAt)<=Date.parse(job.createdAt))await s.put(nativeKey,job.id);if(await s.get(`latest:${previous}`)===job.id)await s.delete(`latest:${previous}`);
      if(action==="latest"&&input.context.purpose!=="native-ability")return reply({ok:true,canStop:true,...sheetCapabilities,nativeAbilityEditor:1,adoptedNative:true,job:null});
    }
    if (job && scope(job.context) !== identity) return fail("Proposta non trovata.", 404);
    if(action==="latest"&&job?.format===NATIVE_ABILITY_EDIT_FORMAT&&job.status==="uncertain"&&job.rejectedProposal&&Number(job.rejectedCompilerVersion||0)<NATIVE_ABILITY_EDIT_COMPILER_VERSION){
      job.rejectedCompilerVersion=NATIVE_ABILITY_EDIT_COMPILER_VERSION;
      try{
        job.draft=compileEditedAbility(job,job.rejectedProposal);job.status="ready";job.error="";delete job.errorDetail;delete job.rejectedProposal;
        job.recoveredAt=new Date().toISOString();
        if(job.withIcon)job.iconError="Bozza recuperata senza nuove chiamate AI. L’icona può essere generata con il suo pulsante.";
      }catch(error){job.error=`La proposta conservata non supera ancora i controlli: ${String(error.message).slice(0,300)} Nessuna nuova chiamata AI è stata eseguita.`;}
      await s.put(`job:${job.id}`,job);
    }
    if(action==='latest'&&job?.format===NPC_SHEET_AI_FORMAT&&job.status==='uncertain'&&job.rejectedProposal&&Number(job.rejectedSheetCompiler||0)<NPC_SHEET_AI_COMPILER){
      const missing=missingAbilityBonuses(job);
      const baseline=input.bonusBaseline;
      if(!missing.length||baseline?.actorId===job.actorSource._id){
        const source=structuredClone(job.actorSource);
        for(const key of missing){
          const ability=source.system?.abilities?.[key];
          if(ability && baseline.abilities?.[key])ability.bonuses=baseline.abilities[key];
        }
        job.actorSource=source;
        job.rejectedSheetCompiler=NPC_SHEET_AI_COMPILER;
        try{
          const result=compileStoredSheet(job);
          if(result.overlap){job.hasFieldConflict=true;job.error=fieldConflictMessage(result.overlap);}
          else finishSheetRecovery(job,result.draft);
        }catch(error){delete job.hasFieldConflict;job.error=`La proposta conservata non supera ancora i controlli: ${String(error.message).slice(0,300)} Nessuna nuova chiamata AI è stata eseguita.`;}
        await s.put(`job:${job.id}`,job);
      }
    }
    if (action === "icon-list") {
      const ids = Array.isArray(input.itemIds) ? input.itemIds : [];
      const jobs = await Promise.all(ids.map(async itemId => {
        const latest = await s.get(`latest:${scope({...input.context,itemId})}`);
        return latest ? publicJob(await s.get(`job:${latest}`)) : null;
      }));
      const used = Number(await s.get(`usage:icon:${new Date().toISOString().slice(0,7)}`) || 0);
      const {model} = await readAiSettings(this.env, "ability-icon");
      return reply({ok:true,abilityIcons:1,optionalIconReferences:1,iconPromptVersion:ABILITY_ICON_PROMPT_VERSION,imageModel:model,canStop:true,jobs:jobs.filter(Boolean),usage:used});
    }
    if (action === 'translation-list') {
      const jobs = await Promise.all((input.itemIds || []).map(async itemId => {
        const latestId = await s.get(`latest:${scope({...input.context, itemId})}`);
        return latestId ? publicJob(await s.get(`job:${latestId}`)) : null;
      }));
      return reply({ok:true, abilityTranslations:1, canStop:true, jobs:jobs.filter(Boolean)});
    }
    if (action === 'translation-existing') return job ? reply({ok:true, job:publicJob(job)}) : fail('Traduzione non trovata.',404);
    if (action === "icon-existing") return job ? reply({ok:true,job:publicJob(job)}) : fail("Generazione non trovata.",404);
    if (action === "latest") return reply({ok: true, canStop: true, canDiscardSuggestions: true, ...sheetCapabilities, nativeAbilityEditor:1, nativeAbilityEditing:1, abilityEditCompiler:NATIVE_ABILITY_EDIT_COMPILER_VERSION, job: publicJob(job), ...(input.fingerprint ? {stale: Boolean(job && job.fingerprint !== input.fingerprint)} : {})});
    if (action === "create" || action === 'create-skill-node') {
      const skillNode = action === 'create-skill-node';
      if (skillNode) {
        const allowed = input.context.purpose === 'catalog-item' ? ['skill-node-text','skill-node-icon','catalog-item-review','catalog-item-mechanics']
          : input.context.purpose === 'dossier' ? ['dossier-text','dossier-organization','dossier-revision','skill-node-icon']
          : input.context.purpose === 'skill-node' ? ['skill-node-text','skill-node-icon','skill-tree-review'] : [];
        if (!allowed.includes(input.kind)) return fail('Richiesta non valida.');
      }
      if (job?.kind === "suggestions" && job.discardedAt) return fail("Questa analisi è stata scartata. Avvia una nuova analisi.", 409);
      if (job) return reply({ok: true, job: publicJob(job)});
      const previous = latest ? await s.get(`job:${latest}`) : null;
      if (skillNode && pending(previous)) return fail('Una generazione è già in corso. Riprova tra poco.', 409);
      if (pending(previous)) return reply({ok: true, job: publicJob(previous)});
      if (input.kind === "ability-icon" && previous?.prepared && previous.status !== "accepted") return fail("Completa prima l’invio dell’icona precedente.",409);
      if (await s.get("active")) return fail("Una generazione è già in corso. Riprova tra poco.", 409);
      const iconOnly = input.kind === "ability-icon" || input.kind === 'skill-node-icon';
      const translation = input.kind === 'ability-translation';
      if (translation && (input.context.purpose !== 'ability-translations' || !input.context.itemId || input.withIcon || !input.translationSource)) return fail('Richiesta traduzione non valida.');
      if (translation) validateAbilityTranslation(input.translationSource, input.translationSource);
      if (input.kind === "ability-icon" && (input.context.purpose !== "ability-icons" || !input.context.itemId || !input.draft || !input.referenceKey)) return fail("Richiesta icona non valida.");
      const next = {...input, imageModel:ABILITY_ICON_MODEL, status: iconOnly ? "icon-pending" : "pending", createdAt: new Date().toISOString(), deadlineAt: Date.now() + GENERATION_PENDING_MS, iconAttempt: input.withIcon ? input.id : ""};
      if(input.format===NPC_SHEET_AI_FORMAT&&(input.context.purpose!=='native-sheet'||input.withIcon||!input.actorSource||!input.options))return fail('Richiesta della scheda non valida.');
      const maxBytes = input.format === NPC_SHEET_AI_FORMAT || input.context.purpose === 'dossier' || ['skill-tree-review','catalog-item-review','catalog-item-mechanics'].includes(input.kind) ? MAX_SHEET_JOB_BYTES : 120000;
      if (new TextEncoder().encode(JSON.stringify(next)).length > maxBytes) return fail("Scheda e proposta troppo estese per la generazione.", 413);
      await s.transaction(async tx => {
        if (!iconOnly) await this.reserve(tx, input.kind === "suggestions" ? "suggestions" : "text",
          input.kind === 'catalog-item-review' ? catalogReviewGroups(input.review, input.field, input.propertyMode).length
          : input.kind === 'dossier-text' ? input.sections.length : input.kind === 'dossier-revision' ? input.review.audiences.length : 1);
        if (input.withIcon) await this.reserve(tx, "icon");
        await tx.put({[`job:${id}`]: next, [`latest:${identity}`]: id, active: id});
        await tx.setAlarm(Date.now() + 100);
      });
      return reply({ok: true, job: publicJob(next)}, 202);
    }
    if (!job) return fail("Proposta non trovata.", 404);
    if (action === "discard-suggestions") {
      if (job.kind !== "suggestions" || input.context.purpose !== "suggestions") return fail("Analisi non trovata.", 404);
      if (pending(job)) return fail("Attendi il termine dell’analisi prima di scartarla.", 409);
      if (latest && latest !== job.id) return fail("L’analisi è cambiata. Controlla il risultato attuale prima di scartarlo.", 409);
      // Keep the job and its usage history; remove only this NPC's current result.
      // A repeated request is safe after a lost response or a coordinator restart.
      await s.transaction(async tx => {
        if (!job.discardedAt) await tx.put(`job:${job.id}`, {...job, discardedAt: new Date().toISOString()});
        if (await tx.get(`latest:${identity}`) === job.id) await tx.delete(`latest:${identity}`);
      });
      return reply({ok: true, canDiscardSuggestions: true, discarded: true, job: null, stale: false});
    }
    if (job.kind === "suggestions") return fail("L’analisi non può modificare l’NPC.", 405);
    if (action === "stop") {
      if (input.attemptId !== (job.iconAttempt || job.id)) return fail("La generazione è cambiata: aggiorna lo stato prima di interrompere l’attesa.", 409);
      if (pending(job)) {
        job.status = job.draft ? "ready" : "uncertain";
        if (job.draft) job.iconErrorDetail = {code: "interrupted", stage: "icon"};
        job.stoppedAt = new Date().toISOString();
        const message = "Attesa interrotta. Il generatore è libero. La chiamata precedente potrebbe avere un costo; nessun nuovo tentativo è stato avviato.";
        if (job.status === "uncertain") job.error = message;
        else if (!job.iconId || job.iconError) job.iconError = ["ability-icon", "skill-node-icon"].includes(job.kind) ? message : `La bozza dell’abilità è conservata e puoi aggiungerla senza icona. ${message}`;
        await s.put(`job:${job.id}`, job);
        if (await s.get("active") === job.id) { await s.delete("active"); await s.deleteAlarm(); }
        if (this.inFlight === job.id && this.inFlightAttempt === job.iconAttempt) this.abortController?.abort();
      }
      return reply({ok: true, job: publicJob(job)});
    }
    if (action === "job") return reply({ok: true, job});
    if (action === "public-job") return reply({ok:true,job:publicJob(job)});
    if (action === "preview") {
      const image = job.iconId && await this.env.MEDIA_BUCKET.get(`${PRIVATE}${job.id}/${job.iconId}.webp`);
      return image ? new Response(image.body, {headers: {"Content-Type": "image/webp", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"}}) : fail("Icona non disponibile.", 404);
    }
    if (action === "accepted") {
      if (!job.prepared) return fail("Conferma non preparata.", 409);
      if (job.status !== "accepted") { job.status = "accepted"; job.command = input.command; await s.put(`job:${id}`, job); }
      return reply({ok: true, job: publicJob(job)});
    }
    if(action==='repair-sheet-json'&&job.format===NPC_SHEET_AI_FORMAT){
      if(job.status!=='uncertain'||!job.rejectedProposal)return reply({ok:true,job:publicJob(job)});
      const fields=rejectedJsonFields(job);
      if(!fields.length&&!job.hasFieldConflict)return fail('Questa proposta non contiene campi da correggere.');
      if(fields.length&&input.repairs===undefined)return input.resolution===undefined?reply({ok:true,fields}):fail('Correggi prima i campi JSON indicati.',409);
      if(fields.length&&(!Array.isArray(input.repairs)||input.repairs.length!==fields.length))return fail('Correggi tutti i campi indicati.');
      const candidate=fields.length?structuredClone(job.rejectedProposal):job.rejectedProposal;
      const selections=fields.length?[]:[...(job.fieldSelections||[])];
      try{
        for(const [i,field] of fields.entries()){
          const fixed=input.repairs[i];
          if(fixed?.opIndex!==field.opIndex||fixed.changeIndex!==field.changeIndex||typeof fixed.valueJson!=='string')throw new Error('Il campo da correggere non corrisponde alla proposta.');
          try{JSON.parse(fixed.valueJson);}catch{throw new Error(`${field.name} · ${field.path}: controlla la sintassi JSON.`);}
          const change=candidate.operations[field.opIndex].changes[field.changeIndex];
          delete change.value;change.valueJson=fixed.valueJson;
        }
        let result=compileStoredSheet(job,candidate,selections);
        if(input.resolution!==undefined){
          const pick=input.resolution,issue=result.overlap;
          const previous=selections[pick?.step];
          if(previous&&previous.step===pick.step&&previous.opIndex===pick.opIndex&&previous.path===pick.path&&previous.option===pick.option&&issue)return reply({ok:true,overlap:issue});
          if(!pick||!issue||pick.step!==issue.step||pick.opIndex!==issue.opIndex||pick.path!==issue.path)return fail('La proposta è cambiata. Riapri la correzione per vedere il campo in attesa.',409);
          if(!Number.isInteger(pick.option)||pick.option<0||pick.option>=issue.choices.length)return fail('Seleziona uno dei valori proposti.');
          selections.push({step:issue.step,opIndex:issue.opIndex,path:issue.path,option:pick.option});
          result=compileStoredSheet(job,candidate,selections);
        }
        if(result.overlap){
          if(fields.length||input.resolution!==undefined){
            job.rejectedProposal=candidate;job.fieldSelections=selections;job.hasFieldConflict=true;job.error=fieldConflictMessage(result.overlap);
            await s.put(`job:${id}`,job);
          }
          return reply({ok:true,overlap:result.overlap});
        }
        finishSheetRecovery(job,result.draft);
      }catch(error){return fail(error.message);}
      await s.put(`job:${id}`,job);return reply({ok:true,job:publicJob(job)});
    }
    if(action==='reopen-sheet'&&job.format===NPC_SHEET_AI_FORMAT){
      if(job.status!=='accepted')return reply({ok:true,job:publicJob(job)});
      const draft=validateNpcSheetDraft(input.draft,input.actorSource,input.options,true);
      job.lastCommand=job.command;delete job.command;delete job.prepared;delete job.errorDetail;
      job.draft=draft;job.actorSource=input.actorSource;job.options=input.options;job.submissionId=input.submissionId;job.status='ready';job.error='';
      await s.put(`job:${id}`,job);return reply({ok:true,job:publicJob(job)});
    }
    if(action==='unprepare'&&job.format===NPC_SHEET_AI_FORMAT){
      if(job.status==='confirming'){delete job.prepared;job.status='ready';await s.put(`job:${id}`,job);}
      return reply({ok:true,job:publicJob(job)});
    }
    if (action === "unprepare-icon" && job.kind === "ability-icon") {
      if (job.status === "confirming") { delete job.prepared; job.status = "ready"; await s.put(`job:${id}`,job); }
      return reply({ok:true,job:publicJob(job)});
    }
    if (action === "prepare" && job.prepared) return reply({ok: true, document: preparedDocument(job)});
    if (action === "prepare-icon" && job.kind === "ability-icon") {
      if (job.prepared) return reply({ok:true,document:job.prepared});
      if (pending(job) || !job.iconId || input.iconId !== job.iconId || typeof input.icon !== "string" || input.icon.length > 2800000 || !/^[A-Za-z0-9+/]+=*$/.test(input.icon)) return fail("Anteprima icona non valida.",409);
      const bytes = Uint8Array.from(atob(input.icon), c => c.charCodeAt(0)), dimensions = webpSize(bytes);
      if (dimensions?.width !== 512 || dimensions?.height !== 512) return fail("L’icona deve essere WebP 512 × 512.");
      const key = `campaigns/${input.context.campaignId}/managed-actors/${input.context.worldId}/${input.context.actorId}/items/ability-icon-${job.id}.webp`;
      await this.env.MEDIA_BUCKET.put(key, bytes, {httpMetadata:{contentType:"image/webp"}});
      job.prepared = {img:new URL(`media/${key}`,input.mediaOrigin+"/").href}; job.status = "confirming";
      await s.put(`job:${id}`,job);
      return reply({ok:true,document:job.prepared});
    }
    if (job.kind === "ability-icon") return fail("Usa i comandi dedicati alle icone.",405);
    if (job.kind === 'ability-translation') {
      if (action !== 'prepare-translation') return fail('Usa i comandi dedicati alle traduzioni.',405);
      if (job.prepared) return reply({ok:true, document:job.prepared});
      if (pending(job) || job.status !== 'ready' || !job.draft) return fail('La traduzione non è pronta.',409);
      const draft = validateAbilityTranslation(job.draft, job.translationSource);
      const patches = [['name','name'],['description','system.description.value']].filter(([key]) => draft[key] !== job.translationSource[key])
        .map(([key,path]) => ({path,op:'set',baseValue:job.translationSource[key],value:draft[key]}));
      if (!patches.length) return fail('Il testo è già in italiano: nessuna modifica da inviare.',409);
      job.prepared = {patches}; job.status = 'confirming'; await s.put(`job:${id}`,job);
      return reply({ok:true, document:job.prepared});
    }
    if (action === "icon" && job.iconAttempt === input.requestId) return reply({ok: true, job: publicJob(job)});
    if (job.status === "accepted" || job.prepared || pending(job) || !job.draft) return fail("La proposta non è modificabile in questo momento.", 409);
    if (action === "prepare") {
      const draft = validateDraft(input.draft,job.format,job);
      let img = "";
      if(job.format===NPC_SHEET_AI_FORMAT){
        job.draft=draft;job.prepared={version:1,requestId:job.submissionId||id,draftReference:true};job.status='confirming';
        await s.put(`job:${id}`,job);return reply({ok:true,document:preparedDocument(job)});
      }
      const editing=job.format===NATIVE_ABILITY_EDIT_FORMAT;
      const doc = editing?{version:1,requestId:id,changes:[{target:{type:"Item",id:job.context.itemId},patches:nativeAbilityEditChanges(draft,job.itemSource,job.capabilities)}]}:job.format===NATIVE_ABILITY_FORMAT?{...draft.item,transferId:`ai-ability-${id}`} : compileAbility(draft, `ai-ability-${id}`);
      if (input.icon) {
        if (!job.iconId || typeof input.icon !== "string" || input.icon.length > 2800000 || !/^[A-Za-z0-9+/]+=*$/.test(input.icon)) return fail("Icona non valida.");
        const bytes = Uint8Array.from(atob(input.icon), c => c.charCodeAt(0));
        const dimensions = webpSize(bytes);
        if (dimensions?.width !== 512 || dimensions?.height !== 512) return fail("L’icona deve essere WebP 512 × 512.");
        const key = `campaigns/${input.context.campaignId}/managed-actors/${input.context.worldId}/${input.context.actorId}/items/ability-ai-${id}.webp`;
        await this.env.MEDIA_BUCKET.put(key, bytes, {httpMetadata: {contentType: "image/webp"}});
        img = `media/${key}`;
      }
      if(editing&&img)doc.changes[0].patches.push({path:"img",op:"set",baseExists:Object.hasOwn(job.itemSource,"img"),...(Object.hasOwn(job.itemSource,"img")?{baseValue:job.itemSource.img}:{}),value:new URL(img,input.mediaOrigin+"/").href});
      if(editing&&!doc.changes[0].patches.length)return fail("La proposta non contiene modifiche da inviare.");
      job.draft = draft; job.prepared = editing?doc:{...doc, img}; job.status = "confirming";
      await s.put(`job:${id}`, job);
      return reply({ok: true, document: job.prepared});
    }
    if (action === "save") {
      job.draft = validateDraft(input.draft,job.format,job); await s.put(`job:${id}`, job);
      return reply({ok: true, job: publicJob(job)});
    }
    if (action === "icon") {
      if(job.format===NPC_SHEET_AI_FORMAT)return fail('Usa i pulsanti dedicati per generare avatar e icone.',405);
      if (!job.referenceKey || !await this.env.MEDIA_BUCKET.head(job.referenceKey)) return fail("Avatar di riferimento non disponibile. Crea una nuova proposta dopo aver salvato l’avatar.");
      if (await s.get("active")) return fail("Una generazione è già in corso.", 409);
      job.draft = validateDraft(input.draft,job.format,job); delete job.recoveredAt; job.iconDirection = input.iconDirection; job.iconAttempt = input.requestId; job.status = "icon-pending"; job.deadlineAt = Date.now() + GENERATION_PENDING_MS; job.iconError = ""; delete job.iconErrorDetail;
      job.imageModel = ABILITY_ICON_MODEL;
      await s.transaction(async tx => { await this.reserve(tx, "icon"); await tx.put({[`job:${id}`]: job, active: id}); await tx.setAlarm(Date.now() + 100); });
      return reply({ok: true, job: publicJob(job)}, 202);
    }
    return fail("Operazione non supportata.");
  }
  async recoverExpired(job) {
    if (job.draft && job.iconAttempt && await this.env.MEDIA_BUCKET.head(`${PRIVATE}${job.id}/${job.iconAttempt}.webp`)) {
      job.status = "ready"; job.iconId = job.iconAttempt; job.iconError = ""; delete job.iconErrorDetail;
      if (job.kind === 'skill-node-icon' && job.context.purpose === 'skill-node') await saveGenerationResult(this.state.storage, job);
      return;
    }
    const detail = {code: "interrupted", stage: job.draft ? "icon" : job.kind === "suggestions" ? "analysis" : "ability"};
    const message = "L’attesa è terminata senza un risultato verificabile. Il generatore è stato sbloccato. Nessun nuovo tentativo automatico; verifica i consumi prima di riprovare.";
    if (job.draft) { job.status = "ready"; job.iconError = ["ability-icon", "skill-node-icon"].includes(job.kind) ? message : `La proposta dell’abilità è conservata e può essere aggiunta senza icona. ${message}`; job.iconErrorDetail = detail; }
    else { job.status = "uncertain"; job.error = message; job.errorDetail = detail; }
  }
  async alarm() {
    const job = await this.serial(async () => {
      await recoverGeneration(this.state, job => this.recoverExpired(job));
      const s = this.state.storage, id = await s.get("active"), current = id && await s.get(`job:${id}`);
      if (!current) return null;
      if (["running", "icon-running"].includes(current.status)) {
        if (this.inFlight === current.id && generationDeadline(current) > Date.now()) {
          await s.setAlarm(generationDeadline(current)); return null;
        }
        await this.recoverExpired(current);
        await s.put(`job:${id}`, current); await s.delete("active"); return null;
      }
      if (!["pending", "icon-pending"].includes(current.status)) { await s.delete("active"); return null; }
      current.status = current.status === "pending" ? "running" : "icon-running";
      current.startedAt = new Date().toISOString(); current.deadlineAt = Date.now() + GENERATION_WAIT_MS;
      this.inFlight = current.id;
      this.inFlightAttempt = current.iconAttempt;
      this.abortController = new AbortController();
      await s.transaction(async tx => { await tx.put(`job:${id}`, current); await tx.setAlarm(current.deadlineAt); });
      return current;
    });
    if (!job) return;
    const abortController = this.abortController;
    const runningStatus = job.status;
    let stage = job.kind === "suggestions" ? "analysis" : job.status === "running" ? "ability" : "icon-reference";
    try {
      if (job.kind === "suggestions") {
        job.report = await generateNpcSuggestions(job, this.env);
        job.status = "ready";
        delete job.sheet;
      } else if (job.kind === 'catalog-item-mechanics') {
        job.draft = await proposeCatalogMechanics(job, this.env, abortController.signal);
        job.status = 'ready';
        delete job.review;
      } else if (job.kind === 'catalog-item-review') {
        const reference = job.concept ? await abilityIconReference(job, this.env.MEDIA_BUCKET, job.concept) : null;
        job.draft = await reviewCatalogItem(job, this.env, abortController.signal, reference);
        job.status = 'ready';
        delete job.review;
      } else if (job.kind === 'dossier-organization' || job.kind === 'dossier-revision') {
        const generate = job.kind === 'dossier-revision' ? reviseDossier : organizeDossier;
        job.draft = await generate(job, this.env, abortController.signal);
        delete job.review;
        job.status = 'ready';
      } else if (job.kind === 'dossier-text') {
        job.draft = await writeDossier(job,this.env,abortController.signal);
        delete job.sections;
        job.status = 'ready';
      } else if (job.kind === 'skill-tree-review') {
        job.draft = await reviewSkillTree(job, this.env, abortController.signal);
        job.status = 'ready';
        delete job.review;
      } else if (job.kind === 'skill-node-text') {
        job.draft = await rewriteSkillNode(job, this.env, abortController.signal);
        job.status = 'ready';
      } else if (job.kind === 'ability-translation') {
        stage = 'translation';
        job.draft = await generateAbilityTranslation(job, this.env, abortController.signal);
        job.status = 'ready';
      } else if (job.status === "running") {
        const sheetEdit = job.format === NPC_SHEET_AI_FORMAT;
        const statblock=sheetEdit&&job.options.mode==='statblock';
        const audit=sheetEdit&&job.options.mode==='automate';
        const sheetSchema=audit?NPC_SHEET_AUTOMATION_SCHEMA:statblock?NPC_SHEET_AI_STATBLOCK_SCHEMA:job.options?.mode==='translate'?NPC_SHEET_AI_TRANSLATION_SCHEMA:NPC_SHEET_AI_SCHEMA;
        const generator = sheetEdit ? 'sheet' : job.format === NATIVE_ABILITY_EDIT_FORMAT ? 'edit-ability'
          : job.format === NATIVE_ABILITY_FORMAT ? 'native-ability' : 'ability';
        const composed = (job.format === NATIVE_ABILITY_FORMAT||!job.format) && job.sheet?.composition === 1;
        const extended = composed && job.format === NATIVE_ABILITY_FORMAT;
        const level=levelOf(job.sheet?.catalogVersion);
        const editing=job.format===NATIVE_ABILITY_EDIT_FORMAT;
        const mechanical=job.format===NATIVE_ABILITY_FORMAT||editing||sheetEdit&&job.options.mode!=="translate";
        const editCatalog=(sheetEdit?job.options?.capabilities:editing?job.capabilities:null)?.npcCatalog;
        const canCompose=mechanical&&[3,4].includes(editCatalog);
        const guide=canCompose?catalogMessage("ability",editCatalog).replaceAll("automations","blocks.rules"):composed?catalogMessage("ability",level):
          sheetEdit&&level>=2&&job.options.mode!=="translate"?catalogMessage("creature",level):"";
        const baseSchema=composed?withAutomations(extended?NATIVE_ABILITY_SCHEMA:ABILITY_SCHEMA,level,job.sheet.linkedAttacks):
          sheetEdit?sheetSchema:editing?NATIVE_ABILITY_EDIT_SCHEMA:job.format===NATIVE_ABILITY_FORMAT?NATIVE_ABILITY_SCHEMA:ABILITY_SCHEMA;
        const schema=mechanical?gameplaySchema(baseSchema,{sheet:sheetEdit,appendOnly:audit,blocks:canCompose?withAutomations(NATIVE_ABILITY_SCHEMA,editCatalog).properties.automations:null}):baseSchema;
        const rulesHint=canCompose?(audit?"In blocks usa solo keep con rules [] oppure append con le nuove regole. Collega ogni blocco all’attività giusta con il suo ID o alias. Non scrivere flag di composizione in changes.":blockInstructions):composed?"Le regole avanzate del catalogo sono utilizzabili anche per i TS a fine turno.":"";
        const contract=mechanical&&!canCompose&&!composed?"Questo formato non accetta blocchi aggiuntivi. Usa soltanto attività, regole ed effetti disponibili. Per ogni parte restante conserva il testo e indica la gestione manuale in unsupported.":"";
        const legacyHint="Completa bonus, CD, tipo e dadi dei danni plausibili omessi per attacchi offensivi. Descrivi le stime in assumptions. Rispetta gli attacchi senza danni e le parti da risolvere al tavolo.";
        const binding = composed && !extended && "Nel generatore semplice indica activity vuota o primary per l’attività principale, extra solo per il TS successivo. Non usare altri identificativi.";
        const config = await readAiSettings(this.env, generator);
        const sourceText=statblock?{statblockText:job.details}:{request:job.details};
        const textInput=JSON.stringify([NATIVE_ABILITY_EDIT_FORMAT,NPC_SHEET_AI_FORMAT].includes(job.format)?{...sourceText,...job.sheet,previousProposal:job.baseDraft}:{request:job.details,monster:job.sheet,previousProposal:job.baseDraft});
        let visualInput=null;
        if(sheetEdit&&job.referenceKey){stage='avatar-reference';visualInput=await npcVisualReferenceInput(job,this.env);stage='ability';}
        const response = await fetchGeneration("https://api.openai.com/v1/responses", {
          method: "POST", headers: {Authorization: `Bearer ${this.env.OPENAI_API_KEY}`, "Content-Type": "application/json"}, signal: AbortSignal.any([abortController.signal, AbortSignal.timeout(180000)]),
          body: JSON.stringify({model:config.model, reasoning:{effort:sheetEdit ? 'medium' : 'low'}, store: false, max_output_tokens: sheetEdit?32000:job.format===NATIVE_ABILITY_EDIT_FORMAT?10000:job.format===NATIVE_ABILITY_FORMAT?8000:6000,
            instructions: [renderConfiguredPrompt(config),guide,binding,statblock&&NPC_STATBLOCK_INSTRUCTIONS,sheetEdit&&job.options.mode!=='translate'&&NPC_LEGENDARY_INSTRUCTIONS,mechanical?gameplayInstructions:!job.format&&legacyHint,contract,rulesHint,audit&&NPC_AUTOMATION_INSTRUCTIONS].filter(Boolean).join('\n\n'),
            input: visualInput?[{role:'user',content:[{type:'input_text',text:textInput},visualInput]}]:textInput,
            text: {format: {type: "json_schema", name: job.format===NPC_SHEET_AI_FORMAT?'npc_sheet_edit':job.format===NATIVE_ABILITY_EDIT_FORMAT?"npc_ability_edit":job.format===NATIVE_ABILITY_FORMAT?"npc_native_ability":"npc_ability", strict: true, schema}}})
        });
        const data = await readGenerationResponse(response);
        const compileBlocks=value=>{
          checkProposal(value,job.sheet);
          const proposal=level>=4?checkProgressionRequest(job.details,value):value;
          return extended?compileComposedProposal(proposal):validateAbility(proposal);
        };
        job.draft = readStructuredGeneration(data,value=>{
          if(sheetEdit)return compileGeneratedSheet(job,value);
          if(editing){
            try{return compileEditedAbility(job,value);}
            catch(error){keepRejectedEdit(job,value);throw error;}
          }
          const complete=job.format===NATIVE_ABILITY_FORMAT?finishNewAbility(value,job.sheet?.actor,job.details):value;
          return composed?compileBlocks(complete):job.format===NATIVE_ABILITY_FORMAT?compileNativeAbilityProposal(complete):validateAbility(complete);
        },responseMetadata(response));
        job.status = job.withIcon ? "icon-pending" : "ready";
        delete job.sheet; delete job.baseDraft;
      } else {
        const withoutAvatar = job.kind === 'skill-node-icon' && !job.referenceKey;
        const reference = withoutAvatar ? null : await abilityIconReference(job, this.env.MEDIA_BUCKET);
        const hasConcept = job.kind === 'skill-node-icon' && Boolean(job.concept);
        const concept = hasConcept ? await abilityIconReference(job, this.env.MEDIA_BUCKET, job.concept) : null;
        const images = [concept, reference].filter(Boolean);
        const optionalImages = [];
        for (const ref of job.optionalReferences || []) {
          images.push(await abilityIconReference(job, this.env.MEDIA_BUCKET, ref));
          optionalImages.push({image: images.length, note: ref.note});
        }
        stage = "icon";
        const dossier = job.context.purpose === 'dossier';
        const engraving = dossier && job.draft.decorationSlot === 'engraving';
        const catalogItem = job.context.purpose === 'catalog-item';
        if (job.context.worldId && job.context.actorId && this.env.ACTOR_CARD_GENERATOR) {
          try {
            const card = await callActorCard(this.env, job.context, "ensure", job.cardBatchId || job.iconAttempt);
            if (!card.ok) throw new Error("Card unavailable");
          } catch {
            job.cardWarning = "Avvio della card non riuscito. Puoi generarla da Strumenti AI.";
          }
        }
        const itemGenerator = job.iconSubject === 'effect' ? 'item-effect-icon' : 'item-art';
        const generator = dossier ? 'dossier-art' : catalogItem ? itemGenerator : job.context.purpose === 'skill-node' ? 'skill-icon' : 'ability-icon';
        const config = await readAiSettings(this.env, generator);
        const artwork = dossier ? dossierArtInput(job, reference, concept, config) : {
          images, prompt: catalogItem ? buildCatalogItemPrompt(job, hasConcept, config)
            : buildAbilityIconPrompt({
              hasReference:Boolean(reference), hasConcept, optionalImages,
              name:job.draft.item?.name || job.draft.name, visualDirection:job.iconDirection?.trim() || job.draft.iconPrompt,
              context:job.iconContext || (job.format === NATIVE_ABILITY_EDIT_FORMAT ? nativeAbilityEditSummary(job.draft)
                : job.format === NATIVE_ABILITY_FORMAT ? nativeAbilitySummary(job.draft)
                : {mode:job.draft.mode, damage:job.draft.damage, extraDamage:job.draft.extraDamage})
            }, config)
        };
        const response = await fetchGeneration(artwork.images.length ? "https://api.openai.com/v1/images/edits" : "https://api.openai.com/v1/images/generations", {
          method: "POST", headers: {Authorization: `Bearer ${this.env.OPENAI_API_KEY}`, "Content-Type": "application/json"}, signal: AbortSignal.any([abortController.signal, AbortSignal.timeout(12 * 60 * 1000)]),
          body: JSON.stringify({model: !config.quality && config.model === config.defaults.model ? job.imageModel || config.model : config.model, ...(artwork.images.length ? {images:artwork.images} : {}), n: 1, size: dossier ? "1536x1024" : "1024x1024",
            quality: resolveImageQuality(config, generator === 'ability-icon' ? generationIconQuality(job) : config.baseQuality), output_format: "webp",
            ...(catalogItem ? {background: 'opaque'} : {}),
            ...(engraving ? {background:'transparent', output_compression:100} : {}),
            prompt: artwork.prompt})
        });
        const data = await readGenerationResponse(response), encoded = data.data?.[0]?.b64_json;
        if (typeof encoded !== "string" || encoded.length > 17 * 1024 * 1024) throw new GenerationError("image_invalid", "Il servizio non ha restituito un’immagine utilizzabile.", responseMetadata(response));
        const image = Uint8Array.from(atob(encoded), c => c.charCodeAt(0)), size = webpSize(image);
        if (size?.width !== (dossier ? 1536 : 1024) || size?.height !== 1024) throw new GenerationError("image_format", "L’immagine ricevuta non rispetta il formato WebP richiesto.", responseMetadata(response));
        if (engraving && !webpHasAlpha(image)) throw new GenerationError("image_format", "Il profilo inciso ricevuto è privo di trasparenza.", responseMetadata(response));
        stage = "icon-save";
        await this.env.MEDIA_BUCKET.put(`${PRIVATE}${job.id}/${job.iconAttempt}.webp`, image, {httpMetadata: {contentType: "image/webp"}});
        job.iconId = job.iconAttempt; job.status = "ready"; job.iconError = ""; delete job.iconErrorDetail;
      }
    } catch (error) {
      const failure = generationFailure(error, stage);
      if (job.draft) { job.status = "ready"; job.iconError = ["ability-icon", "skill-node-icon"].includes(job.kind) ? `Immagine non completata. ${failure.message}` : `Icona non completata. L’abilità è conservata e può essere aggiunta senza icona. ${failure.message}`; job.iconErrorDetail = failure.detail; }
      else { job.status = "uncertain"; job.error = job.hasFieldConflict && failure.detail.code==='validation' ? error.message : failure.message; job.errorDetail = failure.detail; }
    }
    await this.serial(async () => {
      const s = this.state.storage;
      if (!await ownsGeneration(this.state, job, runningStatus)) {
        const current = await s.get(`job:${job.id}`);
        if (current?.status === "uncertain" && (job.report || job.draft)) {
          const recovered = {...current, status: "ready", error: "", finishedAt: new Date().toISOString()};
          if (['skill-tree-review','catalog-item-review','catalog-item-mechanics','dossier-organization','dossier-revision'].includes(job.kind)) delete recovered.review;
          if (job.kind === 'dossier-text') delete recovered.sections;
          delete recovered.errorDetail;
          if (job.report) recovered.report = job.report;
          if (job.draft) {
            recovered.draft = job.draft;
            if (job.withIcon) recovered.iconError = "La proposta è stata recuperata. L’icona non è stata avviata dopo la fine dell’attesa; puoi aggiungere l’abilità senza icona o generarla esplicitamente.";
          }
          await saveGenerationResult(s, recovered);
        } else if (job.iconId && current?.status === "ready" && !current.prepared && current.iconAttempt === job.iconAttempt && current.iconErrorDetail?.code === "interrupted") {
          // Keep manual edits made while the expired image request was finishing.
          const recovered = {...current, iconId: job.iconId, iconError: ""};
          delete recovered.iconErrorDetail;
          await saveGenerationResult(s, recovered);
        }
        return;
      }
      job.finishedAt = new Date().toISOString();
      if (job.status === "icon-pending") job.deadlineAt = Date.now() + GENERATION_PENDING_MS;
      await saveGenerationResult(s, job);
      if (await s.get("active") === job.id) {
        if (job.status === "icon-pending") await s.setAlarm(Date.now() + 100);
        else { await s.delete("active"); await s.deleteAlarm(); }
      }
    });
    if (this.abortController === abortController) { this.inFlight = null; this.inFlightAttempt = null; this.abortController = null; }
  }
}
