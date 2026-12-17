import {PATH as PLAN,describe as describeRule,validatePlan} from "./khuzoe-rules.mjs";
import {nativeGet, nativeSet, nativeEqual, nativeDiff, nativeValidateChanges, nativeEditorSource, nativeValidateValue, nativeActivitiesAmbiguous, nativeLegendaryUse, canUseAsLegendary, LEGENDARY_USE_PATH} from "./npc-native-model.mjs?v=20261215-npc";
import {decodeNpcAiValue,validateNpcDomainFields,NPC_AI_ACTIVITY_TYPES} from './npc-ai-values.mjs';
import {combineNpcAiFields,NpcAiFieldConflict} from './npc-ai-field-changes.mjs';
import {normalizeNpcItemMechanics, NpcItemMechanicsError} from './npc-item-mechanics.mjs';
import {nativePreserveActivityReferences,nativeEffectsAmbiguous} from './npc-native-automation.mjs';
export {nativeAbilityAutomationWarnings,nativeEffectsAmbiguous} from './npc-native-automation.mjs';

export const NATIVE_ABILITY_EDIT_FORMAT = "npc-native-ability-edit-v1";
export const NATIVE_ABILITY_EDIT_COMPILER_VERSION = 11;
const clone = value => value === undefined ? undefined : structuredClone(value);
const object = properties => ({type:"object",properties,required:Object.keys(properties),additionalProperties:false});
const string = {type:"string"};
export const NATIVE_ABILITY_EDIT_SCHEMA = object({
  changes:{type:"array",items:object({path:string,op:{type:"string",enum:["set","delete"]},valueJson:string})},
  summary:string, balance:string, assumptions:{type:"array",items:string}, unsupported:{type:"array",items:string}, iconPrompt:string
});
const damageTypes = new Set(["acid","bludgeoning","cold","fire","force","lightning","necrotic","piercing","poison","psychic","radiant","slashing","thunder"]);
const conditions = new Set(["blinded","charmed","deafened","frightened","grappled","incapacitated","invisible","paralyzed","petrified","poisoned","prone","restrained","stunned","unconscious"]);
const blocked = (path,legacyBonuses=false) => path.split(".").some(key => ["__proto__","prototype","constructor","_stats","ownership","midiRollConfig"].includes(key) || /macro|^script|^command/i.test(key) || (/onUse/i.test(key) && (legacyBonuses || key !== "bonuses" || !path.startsWith("system."))));
const safeFlag = path => path === LEGENDARY_USE_PATH || /^flags\.(?:khuzoe-automations\.npcRules|midi-qol|dae)(?:\.|$)/.test(path);
const allowed = path => !blocked(path) && (path === "name" || /^system\./.test(path) && !/^system\.(?:source|sourceItem|advancement)(?:\.|$)/.test(path) || safeFlag(path) || path === "effects");
function project(value,path="",legacyBonuses=false) {
  if (blocked(path,legacyBonuses)) return undefined;
  if (Array.isArray(value)) return value.map((child,index)=>project(child,`${path}.${index}`,legacyBonuses));
  if (!value || typeof value !== "object") return clone(value);
  return Object.fromEntries(Object.entries(value).filter(([key])=>!blocked(path?`${path}.${key}`:key,legacyBonuses)).map(([key,child])=>[key,key==="flags"?flags(child,legacyBonuses):project(child,path?`${path}.${key}`:key,legacyBonuses)]));
}
function flags(value={},legacyBonuses=false) {
  const result={"khuzoe-automations":{}};
  for(const [module,data] of Object.entries(value)) {
    if(module==="khuzoe-automations" && data.npcRules)result[module]={npcRules:project(data.npcRules,"",legacyBonuses)};
    else if(["midi-qol","dae"].includes(module))result[module]=project(data,"",legacyBonuses);
  }
  return result;
}
export function nativeAbilityEditProjection(item,legacyBonuses=false) {
  const source=nativeEditorSource(item,"Item"),system=project(source.system||{},"system",legacyBonuses);
  for(const key of ["source","sourceItem","advancement"])delete system[key];
  const publicFlags=flags(source.flags,legacyBonuses), use=source.type!=='npc'&&nativeLegendaryUse(source.flags);
  const plan=nativeGet(source,PLAN);
  if(plan && ["feat","weapon","equipment","tool","consumable","spell"].includes(source.type)){
    // Project only recognized rules. Private/older module data stays on the original.
    try{validatePlan(plan,system.activities||{});publicFlags["khuzoe-automations"].composition=clone(plan);}catch{}
  }
  if(use)publicFlags['cripta-wiki-sync']={legendaryUse:use};
  return {name:source.name,system,flags:publicFlags,effects:(source.effects||[]).filter(effect=>(effect.system?.changes||[]).every(change=>/^system\./.test(change.key||"")&&!blocked(change.key,legacyBonuses)&&change.type!=="custom")).map(effect=>{
    const result={};
    for(const key of ["_id","name","img","type","description","disabled","transfer","duration","statuses","changes","system","tint","showIcon"])if(Object.hasOwn(effect,key))result[key]=project(effect[key],key,legacyBonuses);
    result.flags=flags(effect.flags,legacyBonuses);return result;
  })};
}
// Apply the changed, visible fields over the archived source. Opaque module
// settings and private flags never travel through the model or the browser.
function reconcile(original,base,next,path="") {
  if(nativeEqual(base,next))return clone(original);
  if(Array.isArray(next)) {
    const byId=next.every(value=>value&&typeof value==="object"&&value._id) && (base||[]).every(value=>value&&typeof value==="object"&&value._id);
    const result=next.map((value,index)=>{const previous=byId?(base||[]).find(entry=>entry._id===value._id):base?.[index],raw=byId?(original||[]).find(entry=>entry._id===value._id):original?.[index];return reconcile(raw,previous,value,`${path}.${index}`);});
    if(byId)for(const hidden of original||[])if(!(base||[]).some(value=>value._id===hidden._id)&&!next.some(value=>value._id===hidden._id))result.push(clone(hidden));
    return result;
  }
  if(next && typeof next==="object") {
    const result=clone(original&&typeof original==="object"&&!Array.isArray(original)?original:{});
    for(const key of new Set([...Object.keys(base||{}),...Object.keys(next)])) {
      // Leave unchanged projected fields as they were, including absent ones.
      if(Object.hasOwn(next,key)&&Object.hasOwn(base||{},key)&&nativeEqual(base[key],next[key]))continue;
      if(!Object.hasOwn(next,key)){
        if(!Object.hasOwn(result,key))continue;
        if(path.split('.').includes('flags')&&base?.[key]&&typeof base[key]==="object"&&!Array.isArray(base[key])){const retained=reconcile(original?.[key],base[key],{},`${path}.${key}`);if(Object.keys(retained).length)result[key]=retained;else delete result[key];}
        else delete result[key];
      }
      else result[key]=reconcile(original?.[key],base?.[key],next[key],path?`${path}.${key}`:key);
    }
    return result;
  }
  return clone(next);
}
function assertData(value,path="") {
  nativeValidateValue(value);
  const visit=(entry,prefix)=>{
    if(blocked(prefix))throw new Error(`Campo non disponibile all’AI: ${prefix}`);
    if(entry&&typeof entry==="object")for(const [key,child]of Object.entries(entry))visit(child,prefix?`${prefix}.${key}`:key);
    else if(typeof entry==="string") {
      if(/<\s*(?:script|iframe|object|embed|style)\b|\bon\w+\s*=|javascript\s*:|\b(?:eval|Function)\s*\(|\b(?:game|canvas|globalThis|window|document)\s*[.[]/i.test(entry))throw new Error(`Questo campo deve contenere dati, senza codice: ${prefix}`);
      if(/(?:formula|bonus|\.max|\.bonuses\.(?:check|save))$/.test(prefix) && /[;{}]|=>/.test(entry))throw new Error(`Formula non valida: ${prefix}`);
    }
  };visit(value,path);
}
// IDs are transport details, not game mechanics. Resolve aliases for NEW
// documents on the server, then rewrite every supported reference together.
// Existing identities, duplicate aliases and ambiguous links are never guessed.
function assignCreatedIds(item,baseline) {
  const original=nativeEditorSource(baseline,"Item"),activities=item.system?.activities||{},oldActivities=original.system?.activities||{};
  if(nativeActivitiesAmbiguous(original)){
    const visible=nativeAbilityEditProjection(original);
    if(!nativeEqual(item.system?.activities,visible.system?.activities)||!nativeEqual(item.flags?.['khuzoe-automations']?.npcRules,visible.flags?.['khuzoe-automations']?.npcRules))throw new Error('Questa capacità contiene attività con identificativi duplicati: conserva le meccaniche e correggile prima in Foundry.');
    return item;
  }
  const oldEffects=new Set((original.effects||[]).map(effect=>effect._id));
  const valid=id=>typeof id==="string"&&/^[A-Za-z0-9]{16}$/.test(id);
  const reserved=new Set([...Object.keys(oldActivities),...oldEffects,...Object.keys(activities).filter(valid),...Object.values(activities).flatMap(activity=>[activity?._id,activity?.id]).filter(valid),...(item.effects||[]).map(effect=>effect?._id||effect?.id).filter(valid)]);
  const counters={A:0,E:0},maps={A:new Map(),E:new Map()};
  const allocate=type=>{let id;do{id=`KhzEdit${type}${String(++counters[type]).padStart(8,"0")}`;}while(reserved.has(id));reserved.add(id);return id;};
  const alias=(type,from,to)=>{if(from===undefined||from===null||from==="")return;if(typeof from!=="string")throw new Error("L’identificativo generato deve essere un testo.");const previous=maps[type].get(from);if(previous&&previous!==to)throw new Error("La proposta contiene riferimenti ambigui a nuovi elementi.");maps[type].set(from,to);};
  const nextActivities={};
  for(const [key,activity]of Object.entries(activities)) {
    if(!activity||typeof activity!=="object"||Array.isArray(activity))throw new Error("Attività generata non valida.");
    let id;
    if(Object.hasOwn(oldActivities,key)) {
      if(activity._id&&activity._id!==key||activity.id&&activity.id!==key&&activity.id!==oldActivities[key].id)throw new Error("L’AI non può cambiare l’identificativo di un’attività esistente.");
      id=key;
    } else {
      if([activity._id,activity.id].some(value=>Object.hasOwn(oldActivities,value)))throw new Error("L’attività generata riutilizza l’identificativo di un’altra attività.");
      id=valid(key)?key:valid(activity._id)?activity._id:valid(activity.id)?activity.id:allocate('A');
      // D&D5e owns the insertion order of a new activity. A copied sort value
      // must not make a successful create look like a failed persistence.
      delete activity.sort;
    }
    if(Object.hasOwn(nextActivities,id))throw new Error("La proposta contiene attività duplicate.");
    for(const value of [key,activity._id,activity.id])alias('A',value,id);
    activity._id=id;if(!Object.hasOwn(oldActivities[key]||{},'id'))delete activity.id;nextActivities[id]=activity;
  }
  if(item.system?.activities)item.system.activities=nextActivities;
  const effectAliases=new Set();
  if(!Array.isArray(item.effects))throw new Error("L’elenco degli effetti generato non è valido.");
  for(const effect of nativeEqual(item.effects,nativeAbilityEditProjection(original).effects)?[]:item.effects) {
    if(!effect||typeof effect!=="object"||Array.isArray(effect))throw new Error("Effetto generato non valido.");
    if(effect.statuses!==undefined&&!Array.isArray(effect.statuses))throw new Error("Le condizioni dell’effetto devono essere un elenco.");
    if((effect.statuses||[]).some(value=>typeof value!=="string"||!value.trim()))throw new Error("Ogni condizione dell’effetto deve avere un identificativo testuale.");
    const provided=effect._id||effect.id;
    if(effect._id&&effect.id&&effect._id!==effect.id)throw new Error("Un effetto contiene due identificativi diversi.");
    if(provided&&effectAliases.has(provided))throw new Error("La proposta contiene effetti duplicati.");
    if(provided)effectAliases.add(provided);
    const id=oldEffects.has(provided)||valid(provided)?provided:allocate('E');
    alias('E',provided,id);effect._id=id;delete effect.id;
    if(!oldEffects.has(id)&&(!effect.name||typeof effect.name!=="string"||!effect.name.trim())){
      const names={grappled:"Afferrato",prone:"Prono",restrained:"Trattenuto",poisoned:"Avvelenato",stunned:"Stordito"};
      effect.name=typeof effect.label==="string"&&effect.label.trim()?effect.label.trim():(effect.statuses||[]).map(value=>names[value]||value).join(", ")||`Effetto di ${item.name||baseline.name}`;
    }
    if(Object.hasOwn(effect,'label')&&!Object.hasOwn((original.effects||[]).find(value=>value._id===id)||{},'label'))delete effect.label;
  }
  const activityId=id=>maps.A.get(id)||id,effectId=id=>maps.E.get(id)||id;
  const plan=nativeGet(item,PLAN);
  if(plan?.rules)for(const r of plan.rules)if(r?.activity)r.activity=activityId(r.activity);
  const alternate=nativeGet(item,LEGENDARY_USE_PATH);
  if(alternate && typeof alternate==='object')alternate.activityId=activityId(alternate.activityId);
  for(const [id,activity]of Object.entries(nextActivities)) {
    const activityChanged=!nativeEqual(activity,oldActivities[id]);
    if(activity.otherActivityId)activity.otherActivityId=activityId(activity.otherActivityId);
    if(activity.midiProperties?.triggeredActivityId)activity.midiProperties.triggeredActivityId=activityId(activity.midiProperties.triggeredActivityId);
    for(const link of activity.effects||[])if(link&&typeof link==="object"){
      if(link._id&&link.id&&link._id!==link.id)throw new Error("Un collegamento effetto contiene due identificativi diversi.");
      const reference=link._id||link.id,nextReference=effectId(reference);
      if(activityChanged||nextReference!==reference){link._id=nextReference;delete link.id;}
    }
  }
  const rules=item.flags?.['khuzoe-automations']?.npcRules;
  if(rules?.activities){const result={};for(const [key,rule]of Object.entries(rules.activities)){const id=activityId(key);if(Object.hasOwn(result,id))throw new Error("Regole duplicate per la stessa attività.");result[id]=rule;}rules.activities=result;}
  return item;
}
function normalizeNewActivityTypes(item,baseline,allowItemCorrection) {
  const unresolvedTypes=new Set();
  for(const [id,activity] of Object.entries(item.system?.activities||{})){
    if(baseline.system?.activities?.[id])continue;
    const value=activity?.type;
    if(typeof value!=='string'||!value.trim()||value.length>128)throw new Error(`«${item.name}» contiene un tipo di attività non valido.`);
    const type=value.trim().toLowerCase();
    if(NPC_AI_ACTIVITY_TYPES.includes(type))activity.type=type;
    else {
      if(!allowItemCorrection)throw new Error(`«${item.name}» · ${activity.name||id} richiede un tipo di attività supportato. Il valore proposto è «${value}». Scegli il tipo nell’editor della proposta.`);
      unresolvedTypes.add(id);
    }
  }
  return unresolvedTypes;
}
function validateMechanics(item,baseline,capabilities,unresolvedTypes) {
  const activities=item.system?.activities||{},ids=new Set(Object.keys(activities));
  if(ids.size>32&&!nativeEqual(activities,baseline.system?.activities))throw new Error("Una capacità può contenere al massimo 32 attività.");
  for(const [id,activity]of Object.entries(activities)) {
    if(nativeEqual(activity,baseline.system?.activities?.[id]))continue;
    if(!/^[A-Za-z0-9]{16}$/.test(id)||activity._id!==id||!activity.type)throw new Error("Identificativo di attività non valido.");
    if(!nativeEqual(activity.effects,baseline.system?.activities?.[id]?.effects))for(const link of activity.effects||[])if(!link||!/^[A-Za-z0-9]{16}$/.test(link._id||''))throw new Error('Il collegamento effetto richiede un identificativo Foundry valido.');
  }
  const effects=item.effects||[];
  const effectsChanged=!nativeEqual(effects,baseline.effects||[]);
  if(!Array.isArray(effects)||effectsChanged&&(effects.length>64||nativeEffectsAmbiguous(item)))throw new Error("Effetti non validi o duplicati.");
  for(const effect of effectsChanged?effects:[]) {
    if(nativeEqual(effect,(baseline.effects||[]).find(value=>value._id===effect._id)))continue;
    if(!/^[A-Za-z0-9]{16}$/.test(effect._id)||typeof effect.name!=="string"||!effect.name.trim())throw new Error("Ogni effetto deve avere un nome e un identificativo valido.");
    for(const change of effect.system?.changes||effect.changes||[])if(!/^system\.[A-Za-z0-9_.-]+$/.test(change.key)||!['multiply','add','subtract','downgrade','upgrade','override'].includes(change.type))throw new Error("Gli effetti AI possono modificare campi di gioco, senza macro o operazioni personalizzate.");
  }
  const rules=item.flags?.['khuzoe-automations']?.npcRules;
  if(rules && !nativeEqual(rules,baseline.flags?.['khuzoe-automations']?.npcRules)) {
    if(rules.version!==1||!rules.activities||Array.isArray(rules.activities)||Object.keys(rules).some(key=>!['version','activities'].includes(key)))throw new Error("Regole della capacità non valide.");
    for(const [id,rule]of Object.entries(rules.activities)) {
      if(!ids.has(id)||Object.keys(rule).some(key=>!['healing','healingTypes','conditions','rounds','expiry'].includes(key))||![0,.5,1].includes(rule.healing??0)||!Array.isArray(rule.conditions??[])||(rule.conditions||[]).some(value=>!conditions.has(value))||!Number.isInteger(rule.rounds??1)||(rule.rounds??1)<0||(rule.rounds??1)>100||!['turnStart','turnEnd'].includes(rule.expiry??'turnEnd'))throw new Error("Effetto dell’attività non valido.");
      if(rule.healingTypes!==undefined&&(!Array.isArray(rule.healingTypes)||rule.healingTypes.length>13||rule.healingTypes.some(type=>!damageTypes.has(type))))throw new Error("Tipi di danno per la cura non validi.");
      if(rule.healingTypes?.length&&capabilities.healingTypes!==1)throw new Error("Aggiorna Khuzoe Automations e sincronizza l’NPC per usare la cura da un tipo di danno.");
      if(rule.healing&&!unresolvedTypes.has(id)&&!['attack','save','damage'].includes(activities[id].type))throw new Error("La cura dai danni richiede un attacco, un danno o un tiro salvezza.");
    }
  }
}
// D&D5e stores long range on weapons. An activity has one range formula and
// a special-range text field. Repair only ranges introduced by this proposal.
function normalizeActivityLongRanges(item,baseline) {
  const activities=Object.values(item.system?.activities||{});
  const rangesToRepair=activities.filter(activity=>activity.range&&Object.hasOwn(activity.range,'long')
    &&!nativeEqual(baseline.system?.activities?.[activity._id]?.range?.long,activity.range.long));
  const numeric=v=>(typeof v==='number'||typeof v==='string'&&v.trim()!=='')&&Number.isFinite(Number(v))&&Number(v)>=0;
  const compatible=(a,b)=>a==null||a===''||numeric(a)&&Number(a)===Number(b);
  for(const activity of rangesToRepair){
    const range=activity.range;
    const long=range.long;
    delete range.long;
    if(long===null||long==='')continue;
    if(!['number','string'].includes(typeof long)||!String(long).trim())throw new Error(`${item.name}: gittata lunga non valida.`);
    if(typeof range.value==='number')range.value=String(range.value);
    const weaponRange=item.system.range||{};
    const units=range.units||weaponRange.units;
    const short=range.value??weaponRange.value;
    // An item-level change must not alter the range of another activity.
    const otherInherits=activities.some(other=>other!==activity&&!other.range?.override);
    const sameRange=numeric(weaponRange.value)&&numeric(weaponRange.long)&&Number(weaponRange.value)===Number(short)&&Number(weaponRange.long)===Number(long)&&weaponRange.units===units;
    if(item.type==='weapon'&&numeric(short)&&numeric(long)&&['ft','m','mi','km'].includes(units)&&(!weaponRange.units||weaponRange.units===units)
      &&compatible(weaponRange.value,short)&&compatible(weaponRange.long,long)&&(sameRange||!otherInherits&&rangesToRepair.length===1)){
      item.system.range={...weaponRange,value:Number(short),long:Number(long),units};
      const rangedWeapon=['simpleR','martialR','siege','natural'].includes(item.system.type?.value)||Array.isArray(item.system.properties)&&item.system.properties.includes('thr');
      if(rangedWeapon){range.override=false;continue;}
    }
    const note=`Gittata lunga: ${long}${units?' '+units:''}`;
    if(!range.override&&item.system.range){
      if(short!=null)range.value=String(short);
      if(units)range.units=units;
      range.override=true;
    }
    range.special=[range.special,note].filter(Boolean).join(' · ');
  }
}
export function validateNativeAbilityEditDraft(draft,baseline,capabilities={},allowItemCorrection=false,proposalPaths) {
  if(draft?.version!==1||draft.format!==NATIVE_ABILITY_EDIT_FORMAT||!draft.item||typeof draft.itemId!=="string")throw new Error("Bozza di modifica non valida.");
  if(Object.keys(draft).some(key=>!["version","format","itemId","itemType","base","item","summary","balance","assumptions","unsupported","iconPrompt","capabilities","generatedEffects"].includes(key)))throw new Error("La bozza contiene campi non previsti.");
  if(baseline && (draft.itemId!==baseline._id||draft.itemType!==baseline.type))throw new Error("La bozza riguarda un’altra capacità.");
  for(const key of ["summary","balance","iconPrompt"])if(typeof draft[key]!=="string"||draft[key].length>6000)throw new Error("Descrizione della proposta non valida.");
  for(const key of ["assumptions","unsupported"])if(!Array.isArray(draft[key])||draft[key].length>24||draft[key].some(value=>typeof value!=="string"||value.length>2000))throw new Error("Note della proposta non valide.");
  const base=baseline?nativeAbilityEditProjection(baseline):draft.base;
  if(!base)throw new Error("Manca la capacità originale.");
  if(baseline&&!nativeEqual(draft.base,base)){
    // Old reviews omitted native bonuses and effects which target them.
    // Reapply their visible edits only if the historical baseline still matches.
    const legacy=nativeAbilityEditProjection(baseline,true);
    const hiddenIds=new Set(base.effects.filter(effect=>!legacy.effects.some(old=>old._id===effect._id)).map(effect=>effect._id));
    if(!nativeEqual(draft.base,legacy)||draft.item.effects?.some(effect=>hiddenIds.has(effect._id))||!nativeEqual(nativeAbilityEditProjection(draft.item,true),draft.item))throw new Error("La capacità è cambiata. Conserva la bozza o riparti dalla scheda attuale con una nuova richiesta.");
    draft={...draft,base,item:reconcile(base,legacy,draft.item)};
  }
  const patches=nativeDiff(base,draft.item,"Item",{isAdmin:false,embeddedEffects:true});
  for(const patch of patches) {
    if(!allowed(patch.path)&&!(patch.path===PLAN&&[3,4].includes(capabilities?.npcCatalog)))throw new Error(`L’AI non può modificare questo campo: ${patch.path}`);
    if(patch.op==="set")assertData(patch.value,patch.path);
  }
  const original=baseline?nativeEditorSource(baseline,"Item"):{_id:draft.itemId,type:draft.itemType,...base},next=nativeEditorSource(reconcile(original,base,draft.item),"Item");
  const unresolvedTypes=normalizeNewActivityTypes(next,original,allowItemCorrection);
  // Moving shared damage or range can depend on which activity will own it.
  if (!unresolvedTypes.size) normalizeActivityLongRanges(next,original);
  if (!allowItemCorrection) normalizeNpcItemMechanics(next,original,proposalPaths);
  else if (!unresolvedTypes.size) {
    const candidate = {...next, system: clone(next.system), effects: clone(next.effects)};
    try {
      normalizeNpcItemMechanics(candidate, original,proposalPaths);
      next.system = candidate.system;
      next.effects = candidate.effects;
    } catch (error) {
      // Keep the original, editable mechanics. Saving and confirming validate strictly.
      if (!(error instanceof NpcItemMechanicsError)) throw error;
    }
  }
  nativePreserveActivityReferences(original,next);
  const visibleEffects=new Set(base.effects.map(effect=>effect._id));
  for(const effect of original.effects||[])if(!visibleEffects.has(effect._id)&&!nativeEqual(effect,(next.effects||[]).find(value=>value._id===effect._id)))throw new Error("Un effetto gestito da codice deve essere preservato.");
  validateMechanics(next,original,capabilities,unresolvedTypes);
  validateNpcDomainFields(original,next,'Item');
  const actual=nativeDiff({name:original.name,system:original.system,flags:original.flags||{},effects:original.effects||[]},{name:next.name,system:next.system,flags:next.flags||{},effects:next.effects||[]},"Item",{isAdmin:false,embeddedEffects:true});
  if(actual.length)nativeValidateChanges(original,{type:"Item",id:draft.itemId},actual,{isAdmin:false,embeddedEffects:true,npcCatalog:capabilities.npcCatalog});
  for(const effect of original.effects||[])if(effect.flags?.['khuzoe-automations']?.npcRule&&!nativeEqual(effect,(next.effects||[]).find(value=>value._id===effect._id)))throw new Error("Modifica le condizioni dagli effetti dell’attività: questo effetto è generato automaticamente.");
  if(new TextEncoder().encode(JSON.stringify(draft)).length>320*1024)throw new Error("Bozza troppo grande.");
  return {...clone(draft),capabilities:clone(capabilities),generatedEffects:(original.effects||[]).filter(effect=>effect.flags?.["khuzoe-automations"]?.npcRule).map(effect=>effect._id),base:clone(base),item:nativeAbilityEditProjection(next)};
}
const legendaryActivityTypes={attack:'Attacco',save:'Tiro salvezza',damage:'Danno',utility:'Utilità',heal:'Cura',check:'Prova'};
function legendaryActivityLabel(activity,id){
  const type=legendaryActivityTypes[activity.type]||activity.type;
  return [activity.name||id,type].filter(Boolean).join(' · ');
}
function describeLegendaryChoices(issue,base,changes){
  if(issue.path!==LEGENDARY_USE_PATH+'.activityId')return;
  const preview={system:{activities:clone(base.system?.activities||{})}};
  const activities=changes.filter(c=>c.path==='system.activities'||c.path.startsWith('system.activities.'));
  try{
    for(const c of combineNpcAiFields(activities,base))nativeSet(preview,c.path,c.value,c.op==='delete');
  }catch{return;} // Labels are optional. The actual edits are validated during compilation.
  for(const choice of issue.choices){
    const match=Object.entries(preview.system.activities||{}).find(([key,a])=>choice.op==='set'&&[key,a?._id,a?.id].includes(choice.value));
    if(match?.[1])choice.label=legendaryActivityLabel(match[1],choice.value);
  }
}
// A model may refer to a follow-up or a native legendary activity. Retain
// the mechanics and let the GM select an ordinary activity on this Item.
function repairLegendaryActivity(item,baseline,choose){
  const use=nativeLegendaryUse(item.flags);
  if(!use||!nativeEqual(use,nativeGet(item,LEGENDARY_USE_PATH))||nativeActivitiesAmbiguous(baseline))return;
  if(nativeEqual(use,nativeGet(baseline,LEGENDARY_USE_PATH))&&nativeEqual(item.system.activities,baseline.system?.activities))return;
  const riders=baseline.flags?.dnd5e?.riders?.activity||[];
  const eligible=Object.entries(item.system?.activities||{}).filter(([id,a])=>canUseAsLegendary(a,item.system)&&!riders.includes(id));
  if(eligible.some(([id])=>id===use.activityId))return;
  const issue=new NpcAiFieldConflict(LEGENDARY_USE_PATH,[]);
  issue.kind='legendary-source';
  issue.message='Scegli un’attività ordinaria di questa capacità per l’uso leggendario.';
  issue.choices=eligible.map(([id,a])=>({op:'set',value:{activityId:id,cost:use.cost},label:legendaryActivityLabel(a,id)}));
  const previous=nativeLegendaryUse(baseline.flags);
  const existing=previous&&eligible.find(([id])=>id===previous.activityId);
  if(existing&&previous.cost!==use.cost){
    issue.choices.push({op:'set',value:previous,label:`Mantieni l’uso attuale · ${legendaryActivityLabel(existing[1],existing[0])} (${previous.cost} punti)`});
  }
  issue.choices.push({op:'delete',label:previous?'Disattiva l’uso leggendario aggiuntivo':'Mantieni le attività senza un uso leggendario aggiuntivo'});
  const index=choose(issue);
  if(!Number.isInteger(index)||!issue.choices[index])throw issue;
  const choice=issue.choices[index];nativeSet(item,LEGENDARY_USE_PATH,choice.value,choice.op==='delete');
}
// AI proposals use a typed operation. Raw changes never grant access to module flags.
function applyBlockChange(item,change,capabilities) {
  if(change==null)return;
  const {mode,rules}=change;
  if(!Array.isArray(rules)||!["keep","append","replace","remove"].includes(mode)||
      (["append","replace"].includes(mode)!==Boolean(rules.length)))throw new Error("Operazione sulle automazioni non valida.");
  if(mode==="keep")return;
  if(![3,4].includes(capabilities?.npcCatalog))throw new Error("Questa scheda non accetta blocchi Khuzoe. Sincronizzala con Wiki Sync aggiornato.");
  if(mode==="remove"){nativeSet(item,PLAN,undefined,true);return;}
  const rows=mode==="append"?clone(nativeGet(item,PLAN)?.rules||[]):[];
  const canonical=rule=>{
    const row=clone(rule);
    if(row?.once===false)delete row.once;
    if(row?.ask===false)delete row.ask;
    return row;
  };
  for(const rule of rules){
    const row=canonical(rule);
    if(!rows.some(old=>nativeEqual(canonical(old),row)))rows.push(row);
  }
  nativeSet(item,PLAN,{version:1,rules:rows});
}
export function compileNativeAbilityEdit(proposal,baseline,capabilities={},allowItemCorrection=false,chooseField,complete) {
  if(!Array.isArray(proposal?.changes)||proposal.changes.length>256)throw new Error("Modifiche generate non valide.");
  const base=nativeAbilityEditProjection(baseline),item=clone(base);
  const decoded=proposal.changes.map(change=>{
    if(!change||typeof change.path!=='string'||!allowed(change.path)||!['set','delete'].includes(change.op)||!Object.hasOwn(change,'value')&&typeof change.valueJson!=="string")throw new Error(`Modifica non valida: ${change?.path||""}`);
    const value=decodeNpcAiValue(change,baseline);
    if(change.op==="set")assertData(value,change.path);
    return {path:change.path,op:change.op,value};
  });
  const choose=issue=>{describeLegendaryChoices(issue,base,decoded);return chooseField?.(issue);};
  for(const change of combineNpcAiFields(decoded,base,choose))nativeSet(item,change.path,change.value,change.op==='delete');
  applyBlockChange(item,proposal.blocks,capabilities);
  if(proposal.blocks && proposal.blocks.mode!=="keep" && (nativeActivitiesAmbiguous(baseline)||
    (nativeGet(baseline,PLAN)!==undefined&&!nativeGet(base,PLAN))))throw new Error("I blocchi esistenti richiedono una verifica manuale. Nessuna sostituzione automatica.");
  complete?.(item,baseline,proposal);
  assignCreatedIds(item,baseline);
  if(allowItemCorrection&&chooseField&&decoded.some(c=>c.path===LEGENDARY_USE_PATH))repairLegendaryActivity(item,baseline,chooseField);
  return validateNativeAbilityEditDraft({version:1,format:NATIVE_ABILITY_EDIT_FORMAT,itemId:baseline._id,itemType:baseline.type,base,item,
    summary:proposal.summary,balance:proposal.balance,assumptions:proposal.assumptions,unsupported:proposal.unsupported,iconPrompt:proposal.iconPrompt},baseline,capabilities,allowItemCorrection,decoded.map(change=>change.path));
}
export function nativeAbilityEditChanges(draft,baseline,capabilities={}) {
  baseline=nativeEditorSource(baseline,"Item");
  const checked=validateNativeAbilityEditDraft(draft,baseline,capabilities),base=nativeAbilityEditProjection(baseline),next=reconcile(baseline,base,checked.item);
  return nativeDiff({name:baseline.name,system:baseline.system,flags:baseline.flags||{},effects:baseline.effects||[]},{name:next.name,system:next.system,flags:next.flags||{},effects:next.effects||[]},"Item",{isAdmin:false,embeddedEffects:true});
}
export function nativeAbilityEditSummary(draft) {
  const patches=nativeDiff(draft.base,draft.item,"Item",{isAdmin:false,embeddedEffects:true});
  return [draft.summary,`${patches.length} ${patches.length===1?"campo modificato":"campi modificati"} nella capacità esistente.`,...(nativeGet(draft.item,PLAN)?.rules||[]).map(r=>describeRule(r))].filter(Boolean);
}

export const nativeAbilityEditDiff = draft => nativeDiff(draft.base,draft.item,"Item",{isAdmin:false,embeddedEffects:true});
// Shared by the whole-NPC editor: the same data-only policy and preservation
// of opaque fields apply to manual drafts and AI changes.
export const nativeAiAssertData=assertData;
export const nativeAiMergeFields=reconcile;
