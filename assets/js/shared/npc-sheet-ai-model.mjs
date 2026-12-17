import {nativeGet,nativeSet,nativeHas,nativeEqual,nativeDiff,nativeValidateChanges,nativeEditorSource,nativeEntityData,nativePatchConflict,nativeNormalizeEffect,nativeActivitiesAmbiguous,nativeNormalizeActorRanges} from './npc-native-model.mjs?v=20261215-npc';
import {nativeAbilityEditProjection,compileNativeAbilityEdit,validateNativeAbilityEditDraft,nativeAbilityEditChanges,nativeAiAssertData,nativeAiMergeFields} from './npc-native-ability-edit.mjs?v=20261215-npc';
import {requireLegendaryReceiver} from './npc-legendary-use.mjs';
export {draftChangesLegendaryUse,LEGENDARY_SYNC_HINT} from './npc-legendary-use.mjs';
import {combineNpcAiFields,NpcAiFieldConflict} from './npc-ai-field-changes.mjs';
import {decodeNpcAiValue,NPC_AI_VALUE_SCHEMA,NPC_AI_ACTIVITY_TYPES,validateNpcDomainFields} from './npc-ai-values.mjs';
import {normalizeNpcEffectChanges} from './npc-item-mechanics.mjs';
import {NPC_SHEET_ITEM_TYPES,NPC_SHEET_ACTIVITY_ITEMS,NPC_SHEET_FORM_TARGETS,npcSheetChangeSchema,npcSheetFormChanges} from './npc-sheet-ai-forms.mjs?v=20261205-statblock';
import {nativeAbilityAutomationWarnings,nativeEffectsAmbiguous,nativeEquivalentActivityReference,nativePreserveActivityReferences} from './npc-native-automation.mjs';
import {collectStatblockWarnings,isStatblockAbility,isAutomationItem,manualSequence,validateAutomationItem,validateAutomationDraft,STATBLOCK_ITEM_TYPES,validateStatblockDraft} from './npc-statblock.mjs?v=20261215-automation';
export {STATBLOCK_TEXT_LIMIT} from './npc-statblock.mjs?v=20261215-automation';

export const NPC_SHEET_AI_FORMAT='npc-native-sheet-edit-v1';
export const NPC_SHEET_AI_VERSION=1;
export const NPC_SHEET_AI_COMPILER=15;
export {isAutomationItem,manualSequence};
const clone=structuredClone,object=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false}),string={type:'string'};
const nativeChange=object({path:string,op:{type:'string',enum:['set','delete']},value:{$ref:'#/$defs/fieldValue'}});
const operationSchema=object({
 targetType:{type:'string',enum:['Actor','Item','ActiveEffect']},targetId:string,parentItemId:string,
 operation:{type:'string',enum:['update','create','delete']},itemType:{type:'string',enum:['',...NPC_SHEET_ITEM_TYPES]},
 name:string,changes:{type:'array',items:npcSheetChangeSchema(nativeChange)}
});
const schemaFor=operation=>object({
 summary:string,balance:string,assumptions:{type:'array',items:string},unsupported:{type:'array',items:string},
 operations:{type:'array',items:operation}
});
export const NPC_SHEET_AI_SCHEMA={$defs:{fieldValue:NPC_AI_VALUE_SCHEMA},...schemaFor(operationSchema)};
const statblockSchema=schemaFor(object({...operationSchema.properties,
 targetType:{type:'string',enum:['Item']},parentItemId:{type:'string',enum:['']},
 operation:{type:'string',enum:['update','create']},itemType:{type:'string',enum:['',...STATBLOCK_ITEM_TYPES]}
}));
export const NPC_SHEET_AI_STATBLOCK_SCHEMA={$defs:{fieldValue:NPC_AI_VALUE_SCHEMA},...object({...statblockSchema.properties,
 coverage:{type:'array',items:object({targetId:string,manualRules:{type:'array',items:string}})}
})};
// Restrict the provider contract too. No top-level creates, deletes, Actor
// changes, inventory changes or replacement of existing Khuzoe plans.
const autoChanges=operationSchema.properties.changes.items.anyOf.filter(variant=>{
 const [key]=Object.keys(variant.properties);
 return variant===nativeChange||NPC_SHEET_FORM_TARGETS[key]==='activity';
}).map(form=>form===nativeChange?object({...nativeChange.properties,op:{type:'string',enum:['set']}}):form);
export const NPC_SHEET_AUTOMATION_SCHEMA={
 ...NPC_SHEET_AI_STATBLOCK_SCHEMA,
 properties:{...NPC_SHEET_AI_STATBLOCK_SCHEMA.properties,operations:{type:'array',items:object({
   ...statblockSchema.properties.operations.items.properties,
   operation:{type:'string',enum:['update']}, itemType:{type:'string',enum:['']},name:{type:'string',enum:['']},
   changes:{type:'array',items:{anyOf:autoChanges}}
 })}}
};
const translatable={
 Actor:/^(?:name|system\.details\.(?:alignment|biography\.(?:value|public)))$/,
 Item:/^(?:name|system\.(?:description\.(?:value|chat|unidentified)|activities\.[^.]+\.(?:name|description\.(?:value|chatFlavor))))$/,
 ActiveEffect:/^(?:name|description)$/
};
const textPath={type:'string',pattern:Object.values(translatable).map(pattern=>pattern.source).join('|')};
export const NPC_SHEET_AI_TRANSLATION_SCHEMA=schemaFor(object({
 ...operationSchema.properties,operation:{type:'string',enum:['update']},itemType:{type:'string',enum:['']},
 changes:{type:'array',items:object({path:textPath,op:{type:'string',enum:['set']},value:string})}
}));
const allowedTypes=new Set(NPC_SHEET_ITEM_TYPES);
const plain=value=>String(value||'').replace(/<[^>]*>/g,' ');
const fakeItem=effects=>({_id:'KhzActorEffects1',name:'Effetti del personaggio',type:'feat',system:{activities:{}},effects,flags:{}});
const effectData=effect=>Object.fromEntries(Object.entries(effect).filter(([key])=>!['_id','type','_stats','ownership','origin'].includes(key)));
const mainData=value=>({name:value.name,system:value.system,flags:value.flags||{}});
const meta=()=>({summary:'',balance:'',assumptions:[],unsupported:[],iconPrompt:''});
const itemDraft=(base,row)=>({version:1,format:'npc-native-ability-edit-v1',itemId:row.id,itemType:row.type,base:nativeAbilityEditProjection(base),item:row.data,...meta()});
export function npcSheetItemTemplate(type,name,id){
 if(!allowedTypes.has(type)||typeof name!=='string'||!name.trim())throw new Error('Tipo o nome del nuovo elemento non valido.');
 const system={description:{value:''}};
 if(NPC_SHEET_ACTIVITY_ITEMS.includes(type))Object.assign(system,{activities:{},uses:{spent:0,max:'',recovery:[]}});
 if(type==='feat')system.type={value:'monster',subtype:''};
 if(type==='spell')Object.assign(system,{level:1,school:'abj',method:'spell',prepared:0});
 if(['equipment','consumable','tool','loot','container'].includes(type))system.quantity=1;
 return {_id:id,name,type,system,flags:{},effects:[]};
}
export function npcSheetEffectTemplate(name,id){return nativeNormalizeEffect({_id:id,name,type:'base',disabled:false,transfer:false,statuses:[],duration:{value:null,units:'seconds',expiry:null},system:{changes:[]},flags:{'khuzoe-automations':{}}});}
function safeEffects(effects){
 const publicEffects=nativeAbilityEditProjection(fakeItem(effects)).effects;
 const visible=new Set(publicEffects.map(effect=>effect._id));
 return (effects||[]).map(effect=>{
  if(!visible.has(effect._id))return{_id:effect._id,name:effect.name,type:effect.type||'base',system:{changes:[{key:'macro.readonly',type:'custom',value:'preserved'}]},flags:{}};
  const safe=clone(publicEffects.find(value=>value._id===effect._id));
  if(effect.flags?.['khuzoe-automations']?.npcRule){safe.flags['khuzoe-automations']??={};safe.flags['khuzoe-automations'].npcRule=clone(effect.flags['khuzoe-automations'].npcRule);}
  return safe;
 });
}
export function npcSheetAiSource(raw,permissions={}){
 const actor=mainData(nativeAbilityEditProjection({...raw,effects:[]}));
 const items=(raw.items||[]).map(item=>{
  const data=mainData(nativeAbilityEditProjection(item)),riders=item.flags?.dnd5e?.riders?.activity;
  if(Array.isArray(riders)){
   const ids=riders.filter(id=>typeof id==='string'&&Object.hasOwn(data.system.activities||{},id));
   if(ids.length)data.flags.dnd5e={riders:{activity:ids}};
  }
  return {_id:item._id,type:item.type,...data,effects:safeEffects(item.effects||[])};
 });
 return {_id:raw._id,type:'npc',...actor,prototypeToken:{actorLink:permissions.sharedRuntime!==false},
  items,effects:safeEffects(raw.effects||[])};
}
export function npcSheetAiProjection(source){return{actor:mainData(nativeAbilityEditProjection({...source,effects:[]})),items:(source.items||[]).map(item=>({id:item._id,type:item.type,data:nativeAbilityEditProjection(item)})),effects:nativeAbilityEditProjection(fakeItem(source.effects||[])).effects.map(effect=>({id:effect._id,type:effect.type||'base',data:effectData(effect)}))};}
function changeFields(original,changes,type,permissions,chooseField){
 const next=clone(original);
 if(!Array.isArray(changes)||changes.length>512)throw new Error('Elenco di modifiche non valido.');
 const decoded=changes.map(change=>{
  if(!change||typeof change.path!=='string'||!['set','delete'].includes(change.op)||!Object.hasOwn(change,'value')&&typeof change.valueJson!=='string')throw new Error('Campo della proposta non valido.');
  let value=decodeNpcAiValue(change,original);
  if(type==='Actor'&&Number.isFinite(value)&&/^system\.abilities\.(?:str|dex|con|int|wis|cha)\.bonuses\.(?:check|save)$/.test(change.path))value=String(value);
  if(change.op==='set')nativeAiAssertData(value,change.path);
  return {path:change.path,op:change.op,value};
 });
 for(const change of combineNpcAiFields(decoded,original,chooseField)){
  const {value}=change;
  nativeSet(next,change.path,value,change.op==='delete');
  // Public projections include an empty automation namespace even when the
  // source has none. Omitting that placeholder isn't a module deletion.
  if(change.path==='flags'&&change.op==='set'&&value&&typeof value==='object'&&!Array.isArray(value)
   &&!Object.hasOwn(value,'khuzoe-automations')&&nativeEqual(original.flags?.['khuzoe-automations'],{})){
   next.flags['khuzoe-automations']={};
  }
 }
 nativeDiff(original,next,type,permissions);return next;
}
function notes(input,mode=input.mode){
 for(const key of ['summary','balance'])if(typeof input[key]!=='string'||input[key].length>8000)throw new Error('Riepilogo della proposta non valido.');
 for(const key of ['assumptions','unsupported']){
  const limit=['statblock','automate'].includes(mode)&&key==='unsupported'?1024:64;
  if(!Array.isArray(input[key])||input[key].length>limit||input[key].some(value=>typeof value!=='string'||value.length>2000))throw new Error('Note della proposta non valide.');
 }
}
function validateOperationOverlaps(operations){
 const parents=new Map(operations.filter(op=>op.targetType==='Item').map(op=>[op.targetId,op]));
 for(const op of operations)if(op.targetType==='ActiveEffect'&&op.parentItemId){
  const parent=parents.get(op.parentItemId);
  if(parent&&(parent.operation!=='update'||parent.changes?.some(change=>change.path==='effects'||change.path.startsWith('effects.')||op.operation==='delete'&&change.path.startsWith('system.activities'))))throw new Error(`Effetto ${op.targetId}: modifica sovrapposta alla capacità ${op.parentItemId}. Raggruppa gli effetti nell’operazione della capacità.`);
 }
}
export function compileNpcSheetProposal(proposal,source,options={},allowItemCorrection=false,chooseField,complete){
 notes(proposal,options.mode);if(!Array.isArray(proposal.operations)||proposal.operations.length>256)throw new Error('Operazioni della scheda non valide.');
 const itemTypes=new Map((source.items||[]).map(item=>[item._id,item.type]));
 const audit=options.mode==='automate';
 const base=npcSheetAiProjection(source);
 const eligible=audit?new Map(base.items.filter(isAutomationItem).map(r=>[r.id,r])):null;
 const operations=proposal.operations.map((operation,index)=>{
  try{
   if(!operation||typeof operation!=='object')throw new Error('Operazione non valida.');
   if(audit&&(operation.targetType!=='Item'||operation.parentItemId||operation.operation!=='update'||
       !eligible.has(operation.targetId)||operation.itemType||operation.blocks&&!['keep','append'].includes(operation.blocks.mode))){
     throw new Error('Seleziona un elemento esistente e aggiungi soltanto le automazioni mancanti.');
   }
   if(options.mode==='statblock'&&(operation.targetType!=='Item'||operation.parentItemId||!['create','update'].includes(operation.operation)))throw new Error('Lo statblock può agire soltanto sulle capacità.');
   const type=operation.operation==='create'?operation.itemType:itemTypes.get(operation.targetId);
   return audit?operation:{...operation,changes:npcSheetFormChanges(operation,type)};
  }catch(error){throw new Error(`Operazione ${index+1} · ${operation?.name||operation?.targetId||'elemento'}: ${error.message}`);}
 });
 validateOperationOverlaps(operations);
 const draft={version:1,format:NPC_SHEET_AI_FORMAT,mode:options.mode||'general',base,actor:clone(base.actor),items:clone(base.items),effects:clone(base.effects),createdItems:[],createdEffects:[],summary:proposal.summary,balance:proposal.balance,assumptions:clone(proposal.assumptions),unsupported:clone(proposal.unsupported)};
 const permissions={isAdmin:false,embeddedEffects:true,sharedRuntime:options.sharedRuntime!==false},used=new Set([source._id,...(source.items||[]).map(item=>item._id),...(source.effects||[]).map(effect=>effect._id)]),aliases=new Map(),seen=new Set();let sequence=0;
 const allocate=kind=>{let id;do{id=`KhzNpc${kind}${String(++sequence).padStart(8,'0')}`;}while(used.has(id));used.add(id);return id;};
 for(const [operationIndex,operation] of operations.entries()){
  if(audit&&manualSequence(eligible.get(operation.targetId)))continue;
  const beforeNotes=audit?[draft.assumptions.length,draft.unsupported.length]:null;
  try {
  const {targetType,targetId,parentItemId,blocks}=operation;
  const changes=audit?npcSheetFormChanges(operation,itemTypes.get(targetId)):operation.changes;
  if(audit&&changes.some(c=>c.op==='delete'))throw new Error('Sono possibili soltanto aggiunte.');
   if(blocks?.mode&&blocks.mode!=='keep'&&(options.mode==='translate'||targetType!=='Item'||operation.operation==='delete'))throw new Error("Le automazioni richiedono una capacità modificabile.");
  const choose=issue=>chooseField?.(operationIndex,issue);
  if(!['Actor','Item','ActiveEffect'].includes(targetType)||!['create','update','delete'].includes(operation.operation)||typeof targetId!=='string'||typeof parentItemId!=='string')throw new Error('Destinazione della proposta non valida.');
  const key=`${targetType}:${parentItemId}:${targetId}`;if(seen.has(key))throw new Error('Più operazioni si sovrappongono sullo stesso elemento.');seen.add(key);
  if(targetType==='Actor'){
   if(operation.operation!=='update'||targetId!==source._id||parentItemId)throw new Error('L’AI può modificare soltanto questo NPC.');
   draft.actor=changeFields(draft.actor,changes,'Actor',permissions,choose);continue;
  }
  if(targetType==='Item'){
   const finish=complete&&((item,original)=>complete(item,original,operation,draft));
   if(parentItemId)throw new Error('Un oggetto deve appartenere al personaggio selezionato.');
   if(operation.operation==='create'){
    if(!targetId||aliases.has(targetId)||used.has(targetId))throw new Error('Alias del nuovo elemento non valido o duplicato.');
    const id=allocate('It'),template=npcSheetItemTemplate(operation.itemType,operation.name,id);aliases.set(targetId,id);
    const edited=compileNativeAbilityEdit({...meta(),changes,blocks},template,options.capabilities||{},allowItemCorrection,choose,finish);
    draft.createdItems.push({id,type:template.type,base:nativeAbilityEditProjection(template),data:edited.item});continue;
   }
   const row=draft.items.find(item=>item.id===targetId),original=(source.items||[]).find(item=>item._id===targetId);if(!row||!original)throw new Error('La capacità o l’oggetto selezionato non esiste.');
   if(operation.operation==='delete'){if(changes.length)throw new Error('Una rimozione non deve includere modifiche.');draft.items=draft.items.filter(item=>item.id!==targetId);continue;}
   const candidate=compileNativeAbilityEdit({...meta(),changes,blocks},nativeAiMergeFields(original,nativeAbilityEditProjection(original),row.data),options.capabilities||{},audit?false:allowItemCorrection,choose,finish).item;
   if(audit)validateAutomationItem(eligible.get(targetId),candidate);
   row.data=candidate;continue;
  }
  const rows=parentItemId?(draft.items.find(item=>item.id===parentItemId)?.data.effects):draft.effects;
  if(parentItemId){
   const item=draft.items.find(item=>item.id===parentItemId),original=source.items.find(item=>item._id===parentItemId),effect=item?.data.effects.find(effect=>effect._id===targetId);
   if(operation.operation==='create')throw new Error('Aggiungi nuovi effetti di capacità tramite l’elenco effetti della capacità.');
   if(!effect||!original)throw new Error('L’effetto selezionato non è modificabile.');
   const next=clone(item.data.effects);
   if(operation.operation==='delete')next.splice(next.findIndex(value=>value._id===targetId),1);
   else {const index=next.findIndex(value=>value._id===targetId);next[index]={_id:effect._id,type:effect.type,...changeFields(effectData(effect),changes,'ActiveEffect',permissions,choose)};}
   const itemChanges=[{path:'effects',op:'set',valueJson:JSON.stringify(next)}];
   if(operation.operation==='delete')for(const [id,activity]of Object.entries(item.data.system.activities||{}))if(activity.effects?.some(link=>link._id===targetId))itemChanges.push({path:`system.activities.${id}.effects`,op:'set',valueJson:JSON.stringify(activity.effects.filter(link=>link._id!==targetId))});
   // Apply over the current public draft, then validate over its original base.
   item.data=compileNativeAbilityEdit({...meta(),changes:itemChanges},nativeAiMergeFields(original,nativeAbilityEditProjection(original),item.data),options.capabilities||{},allowItemCorrection,choose).item;continue;
  }
  if(operation.operation==='create'){
   if(!targetId||aliases.has(targetId)||used.has(targetId))throw new Error('Alias del nuovo effetto non valido o duplicato.');
   const id=allocate('Ef'),template=npcSheetEffectTemplate(operation.name||'Nuovo effetto',id);aliases.set(targetId,id);const data=changeFields(effectData(template),changes,'ActiveEffect',permissions,choose);draft.createdEffects.push({id,type:'base',base:effectData(template),data});continue;
  }
  const row=rows?.find(effect=>effect.id===targetId);if(!row)throw new Error('L’effetto selezionato non è modificabile.');
  if(operation.operation==='delete'){if(changes.length)throw new Error('Una rimozione non deve includere modifiche.');draft.effects=draft.effects.filter(effect=>effect.id!==targetId);}else row.data=changeFields(row.data,changes,'ActiveEffect',permissions,choose);
  }catch(error){
   // A bad suggestion for one Item must never erase the rest of the audit.
   // Nothing is assigned to the row before its complete validation above.
   if(audit){
    draft.assumptions.length=beforeNotes[0];
    draft.unsupported.length=beforeNotes[1];
    const row=eligible.get(operation.targetId);
    draft.unsupported.push(row.data.name+' — Proposta esclusa. Verifica questa voce con Modifica abilità.');
    continue;
   }
   const name=operation.name||operation.targetId||'elemento',message=`Operazione ${operationIndex+1} · ${name}: ${error.message}`;
   if(error instanceof NpcAiFieldConflict){error.opIndex=operationIndex;error.targetName=name;error.message=message;throw error;}
   throw new Error(message);
  }
 }
 for(const row of [...draft.items,...draft.createdItems])for(const activity of Object.values(row.data.system.activities||{}))for(const target of activity.consumption?.targets||[])if(aliases.has(target.target))target.target=aliases.get(target.target);
 if(audit||options.mode==='statblock')draft.unsupported=[...new Set([...draft.unsupported,...collectStatblockWarnings(proposal.coverage,draft,aliases)])];
 return validateNpcSheetDraft(draft,source,options,allowItemCorrection);
}
function checkRows(rows,types=false){if(!Array.isArray(rows)||rows.length>256||new Set(rows.map(row=>row.id)).size!==rows.length)throw new Error('Elementi della bozza non validi o duplicati.');for(const row of rows)if(!/^[A-Za-z0-9]{16}$/.test(row.id)||!row.data||types&&typeof row.type!=='string')throw new Error('Elemento della bozza non valido.');}
export function validateNpcSheetDraft(input,source,options={},allowItemCorrection=false){
 return validateSheetFields(input,source,npcSheetAiProjection(source),options,allowItemCorrection);
}
function validateSheetFields(input,source,base,options,allowItemCorrection){
 notes(input);if(input.version!==1||input.format!==NPC_SHEET_AI_FORMAT||!['general','translate','statblock','automate'].includes(input.mode)||input.mode!==(options.mode||'general'))throw new Error('Bozza della scheda non valida.');
 if(Object.keys(input).some(key=>!['version','format','mode','base','actor','items','effects','createdItems','createdEffects','summary','balance','assumptions','unsupported'].includes(key)))throw new Error('La bozza contiene dati non previsti.');
 if(!nativeEqual(input.base,base))throw new Error('La sorgente della proposta non corrisponde alla scheda selezionata.');
 const permissions={isAdmin:false,embeddedEffects:true,sharedRuntime:options.sharedRuntime!==false},draft=clone(input);
 nativeNormalizeActorRanges(base.actor,draft.actor);validateNpcDomainFields(base.actor,draft.actor,'Actor');
 const actorPatches=nativeDiff(base.actor,draft.actor,'Actor',permissions);for(const patch of actorPatches)if(patch.op==='set')nativeAiAssertData(patch.value,patch.path);if(actorPatches.length)nativeValidateChanges(source,{type:'Actor',id:source._id},actorPatches,permissions);
 for(const key of ['items','effects','createdItems','createdEffects'])checkRows(draft[key],key.includes('Items')||key==='items');
 const ids=new Set([...base.items.map(row=>row.id),...base.effects.map(row=>row.id),source._id]);
 for(const row of draft.items){const original=source.items.find(item=>item._id===row.id);if(!original||original.type!==row.type)throw new Error('L’identità o il tipo di una capacità esistente non può cambiare.');if(!nativeEqual(base.items.find(item=>item.id===row.id).data,row.data))row.data=validateNativeAbilityEditDraft(itemDraft(original,row),original,options.capabilities||{},allowItemCorrection).item;}
 for(const row of draft.createdItems){if(ids.has(row.id))throw new Error('Il nuovo elemento usa un identificativo già presente.');ids.add(row.id);const template=npcSheetItemTemplate(row.type,row.base?.name,row.id);if(!nativeEqual(row.base,nativeAbilityEditProjection(template)))throw new Error('Sorgente del nuovo elemento non valida.');row.data=validateNativeAbilityEditDraft(itemDraft(template,row),template,options.capabilities||{},allowItemCorrection).item;}
 const validateEffect=(row,original)=>{const before=effectData(nativeAbilityEditProjection(fakeItem([original])).effects[0]||{});if(!before.name)throw new Error('L’effetto gestito da codice non può essere modificato dall’AI.');normalizeNpcEffectChanges(row.data,before);const patches=nativeDiff(before,row.data,'ActiveEffect',permissions);for(const patch of patches)if(patch.op==='set')nativeAiAssertData(patch.value,patch.path);if(patches.length){
  for(const change of row.data.system?.changes||[])if(!/^system\.[A-Za-z0-9_.-]+$/.test(change.key)||!['multiply','add','subtract','downgrade','upgrade','override'].includes(change.type))throw new Error('Gli effetti AI possono modificare dati di gioco, senza macro o operazioni personalizzate.');
  nativeValidateChanges(original,{type:'ActiveEffect',id:row.id},patches,permissions);
 }};
 for(const row of draft.effects){const original=source.effects.find(effect=>effect._id===row.id);if(!original||row.type!==(original.type||'base'))throw new Error('L’effetto esistente non è valido.');validateEffect(row,original);}
 for(const row of draft.createdEffects){if(ids.has(row.id)||row.type!=='base')throw new Error('Il nuovo effetto usa un identificativo o tipo non valido.');ids.add(row.id);const template=npcSheetEffectTemplate(row.base?.name,row.id);if(!nativeEqual(row.base,effectData(template)))throw new Error('Sorgente del nuovo effetto non valida.');validateEffect(row,template);}
 if(draft.mode==='translate')validateTranslation(draft,permissions);
 if(draft.mode==='automate')validateAutomationDraft(draft);
 if(draft.mode==='statblock')validateStatblockDraft(draft);
 if(new TextEncoder().encode(JSON.stringify(draft)).length>1500000)throw new Error('La proposta è troppo grande per essere inviata integralmente. Nessun dato è stato troncato.');
 return draft;
}
function validateTranslation(draft,permissions){
 if(draft.createdItems.length||draft.createdEffects.length||!nativeEqual(draft.base.items.map(row=>row.id).sort(),draft.items.map(row=>row.id).sort())||!nativeEqual(draft.base.effects.map(row=>row.id).sort(),draft.effects.map(row=>row.id).sort()))throw new Error('La modalità traduzione conserva tutti gli elementi e le loro meccaniche.');
 const textChange=(patch,allowed)=>{if(!allowed(patch.path)||patch.op!=='set'||typeof patch.value!=='string'||typeof patch.baseValue!=='string')throw new Error('La traduzione può cambiare soltanto nomi e testi.');
  const tokens=value=>(value.match(/@(?:UUID|Compendium|Embed)\[[^\]]+\]|\[\[[\s\S]*?\]\]|&Reference\[[^\]]+\]/g)||[]).sort();
  const numbers=value=>(plain(value).match(/\d+(?:[.,]\d+)?/g)||[]).map(value=>value.replace(',','.'));
  const dice=value=>(plain(value).match(/\b\d*d\d+(?:\s*[+-]\s*\d+)?\b/gi)||[]).map(value=>value.replace(/\s/g,'').toLowerCase());
  const roles=value=>{
   const text=plain(value),result={};
   for(const [key,pattern]of [['dc',/\b(?:DC|CD)\s*(\d+)/gi],['ac',/\b(?:AC|CA)\s*(\d+)/gi],['feet',/(\d+(?:[.,]\d+)?)\s*(?:feet|foot|ft\b|piedi|piede)/gi],['meters',/(\d+(?:[.,]\d+)?)\s*(?:meters?|metri|metro)\b/gi]])result[key]=[...text.matchAll(pattern)].map(match=>match[1].replace(',','.')).sort();
   return result;
  };
  if(!nativeEqual(roles(patch.baseValue),roles(patch.value)))throw new Error('La traduzione ha cambiato CD, CA o distanze: conserva i valori nel loro contesto.');
  if(!nativeEqual(tokens(patch.baseValue),tokens(patch.value))||!nativeEqual(numbers(patch.baseValue),numbers(patch.value))||!nativeEqual(dice(patch.baseValue),dice(patch.value)))throw new Error('La traduzione deve conservare numeri, formule e collegamenti.');};
 for(const patch of nativeDiff(draft.base.actor,draft.actor,'Actor',permissions))textChange(patch,path=>translatable.Actor.test(path));
 const effectTexts=(before,after)=>{for(const patch of nativeDiff(before,after,'ActiveEffect',permissions))textChange(patch,path=>translatable.ActiveEffect.test(path));};
 for(const row of draft.items){const before=draft.base.items.find(item=>item.id===row.id).data;for(const patch of nativeDiff(mainData(before),mainData(row.data),'Item',permissions)){if(nativeEquivalentActivityReference(before,row.data,patch))continue;textChange(patch,path=>translatable.Item.test(path));}if(!nativeEqual(before.effects.map(effect=>effect._id).sort(),row.data.effects.map(effect=>effect._id).sort()))throw new Error('La traduzione conserva gli effetti esistenti.');for(const effect of row.data.effects)effectTexts(effectData(before.effects.find(value=>value._id===effect._id)),effectData(effect));}
 for(const row of draft.effects)effectTexts(draft.base.effects.find(effect=>effect.id===row.id).data,row.data);
}
// The full draft stays editable when only a subset is selected for Foundry.
export function selectNpcAutomations(draft,excluded){
 if(draft.mode!=='automate')return draft;
 const original=new Map(draft.base.items.map(row=>[row.id,row]));
 const items=draft.items.map(row=>excluded.has(row.id)?original.get(row.id):row);
 const count=items.filter(row=>!nativeEqual(row.data,original.get(row.id)?.data)).length;
 return {...draft,items,summary:'Automazioni selezionate per '+count+(count===1?' voce.':' voci.')};
}
export function npcSheetDraftChanges(draft){
 const permissions={isAdmin:false,embeddedEffects:true,sharedRuntime:true},changes=[];
 const add=(type,id,name,before,after,extra={})=>{const patches=nativeDiff(before,after,type,permissions);if(patches.length)changes.push({operation:'update',target:{type,id,...extra},name,patches});};
 add('Actor','actor',draft.actor.name,draft.base.actor,draft.actor);
 for(const row of draft.items){const before=draft.base.items.find(value=>value.id===row.id);add('Item',row.id,row.data.name,before.data,row.data);}
 for(const row of draft.effects){const before=draft.base.effects.find(value=>value.id===row.id);add('ActiveEffect',row.id,row.data.name,before.data,row.data);}
 for(const row of draft.createdItems)changes.push({operation:'create',target:{type:'Item',id:row.id},name:row.data.name});
 for(const row of draft.createdEffects)changes.push({operation:'create',target:{type:'ActiveEffect',id:row.id},name:row.data.name});
 for(const row of draft.base.items)if(!draft.items.some(value=>value.id===row.id))changes.push({operation:'delete',target:{type:'Item',id:row.id},name:row.data.name});
 for(const row of draft.base.effects)if(!draft.effects.some(value=>value.id===row.id))changes.push({operation:'delete',target:{type:'ActiveEffect',id:row.id},name:row.data.name});return changes;
}
export function npcSheetAutomationWarnings(draft){
 const rows=[...draft.items,...draft.createdItems],ids=new Set(rows.map(row=>row.id)),warnings=rows.flatMap(row=>nativeAbilityAutomationWarnings(row.data));
 for(const row of rows)for(const activity of Object.values(row.data.system?.activities||{}))for(const target of activity.consumption?.targets||[])if(target.type==='itemUses'&&target.target&&!ids.has(target.target)&&!String(target.target).includes('.'))warnings.push(`${row.data.name}: la risorsa collegata non è presente nella proposta. Gli utilizzi richiedono gestione manuale del GM.`);
 return [...new Set(warnings)];
}
// UI adapter: the same typed controls as the manual editor, including effects
// under their owning Item. Only the public projection enters the browser.
export function npcSheetProtectedEffects(source){return(source?.items||[]).flatMap(item=>(item.effects||[]).filter(effect=>effect.flags?.['khuzoe-automations']?.npcRule).map(effect=>({itemId:item._id,id:effect._id})));}
export function npcSheetProposalEditor(draft,actorId,options={}){
 const lockedItem=item=>draft.mode==='automate'?(!item||!isAutomationItem(item)||manualSequence(item)):draft.mode==='statblock'&&(!item||!isStatblockAbility(item));
 const entities=[],effectEntity=(row,before,item)=>({key:`ActiveEffect:${item?.id||''}:${row.id}`,target:{type:'ActiveEffect',id:row.id,...(item?{itemId:item.id}:{})},type:'ActiveEffect',effectType:row.type||'base',name:row.data.name,parentName:item?.data.name,readOnly:lockedItem(item)||Boolean(item&&nativeEffectsAmbiguous(item.data))||(options.protectedEffects||[]).some(effect=>effect.itemId===item?.id&&effect.id===row.id),category:'effects',data:clone(before),initialDraft:clone(row.data)});
 entities.push({key:`Actor::${actorId}`,target:{type:'Actor',id:actorId},type:'Actor',name:draft.actor.name,category:'stats',readOnly:['statblock','automate'].includes(draft.mode),data:clone(draft.base.actor),initialDraft:clone(draft.actor)});
 for(const row of [...draft.items,...draft.createdItems]){
  const before=draft.base.items.find(value=>value.id===row.id)?.data||row.base,withoutEffects=value=>{const result=clone(value);delete result.effects;return result;},category=row.type==='spell'?'spells':['feat','weapon'].includes(row.type)?'abilities':'inventory';
  const selectedActivity=Object.keys(row.data.system?.activities||{}).find(id=>!before.system?.activities?.[id]&&!NPC_AI_ACTIVITY_TYPES.includes(row.data.system.activities[id].type));
  entities.push({key:`Item::${row.id}`,target:{type:'Item',id:row.id},type:'Item',itemType:row.type,selectedActivity,activityRiders:options.activityRiders?.[row.id],activityReadOnly:nativeActivitiesAmbiguous(row.data),readOnly:lockedItem(row),name:row.data.name,category,data:withoutEffects(before),initialDraft:withoutEffects(row.data)});
  for(const effect of row.data.effects||[]){const old=before.effects?.find(value=>value._id===effect._id);entities.push(effectEntity({id:effect._id,type:effect.type,data:effectData(effect)},old?effectData(old):effectData(effect),row));}
 }
 for(const row of [...draft.effects,...draft.createdEffects])entities.push(effectEntity(row,draft.base.effects.find(value=>value.id===row.id)?.data||row.base));
 return{version:1,canApply:true,canDraftLegendaryUse:true,capabilities:options.capabilities||{},permissions:{isAdmin:false,embeddedEffects:true,sharedRuntime:options.sharedRuntime!==false},entities,commands:[]};
}
export function npcSheetReadProposalEditor(draft,entities){
 const next=clone(draft),actor=entities.find(entity=>entity.type==='Actor');next.actor=clone(actor.draft);
 for(const row of [...next.items,...next.createdItems]){const item=entities.find(entity=>entity.type==='Item'&&entity.target.id===row.id);const before=next.base.items.find(value=>value.id===row.id)?.data||row.base;row.data={...clone(item.draft),effects:nativeEffectsAmbiguous(before)?clone(row.data.effects):entities.filter(entity=>entity.type==='ActiveEffect'&&entity.target.itemId===row.id).map(entity=>({_id:entity.target.id,type:entity.effectType||'base',...clone(entity.draft)}))};nativePreserveActivityReferences(before,row.data);}
 for(const row of [...next.effects,...next.createdEffects])row.data=clone(entities.find(entity=>entity.type==='ActiveEffect'&&!entity.target.itemId&&entity.target.id===row.id).draft);
 return next;
}
// Expand only the user's intent over the current raw snapshot. Unseen module
// fields remain current, and each changed field keeps its original base value.
export function npcSheetCommandPlan(draft,baseline,current,options={},{forDelivery=true}={}){
 draft=validateNpcSheetDraft(draft,baseline,options);const permissions={isAdmin:false,embeddedEffects:true,npcCatalog:options.capabilities?.npcCatalog,sharedRuntime:options.sharedRuntime!==false},plan=[];
 const actorBaseRaw=nativeAiMergeFields(current,mainData(nativeAbilityEditProjection({...current,effects:[]})),draft.base.actor),actorNext=nativeAiMergeFields(actorBaseRaw,draft.base.actor,draft.actor);
 const actorPatches=nativeDiff(nativeEntityData(actorBaseRaw,'Actor',permissions),nativeEntityData(actorNext,'Actor',permissions),'Actor',permissions);if(actorPatches.length)plan.push({operation:'update',target:{type:'Actor',id:current._id},patches:actorPatches});
 for(const row of draft.items){if(nativeEqual(draft.base.items.find(item=>item.id===row.id).data,row.data))continue;const now=current.items.find(item=>item._id===row.id),old=baseline.items.find(item=>item._id===row.id);if(!now||!old||now.type!==row.type)throw new Error('Una capacità è stata rimossa o sostituita. La bozza è conservata.');const raw=nativeAiMergeFields(now,nativeAbilityEditProjection(now),nativeAbilityEditProjection(old));const patches=nativeAbilityEditChanges(itemDraft(raw,row),raw,options.capabilities||{});if(patches.length)plan.push({operation:'update',target:{type:'Item',id:row.id},patches});}
 for(const row of draft.effects){if(nativeEqual(draft.base.effects.find(effect=>effect.id===row.id).data,row.data))continue;const now=current.effects.find(effect=>effect._id===row.id),old=baseline.effects.find(effect=>effect._id===row.id);if(!now||!old)throw new Error('Un effetto è stato rimosso. La bozza è conservata.');const pub=effectData(nativeAbilityEditProjection(fakeItem([now])).effects[0]||{}),oldPub=effectData(nativeAbilityEditProjection(fakeItem([old])).effects[0]||{}),raw=nativeAiMergeFields(now,pub,oldPub),next=nativeAiMergeFields(raw,oldPub,row.data);const patches=nativeDiff(nativeEntityData(raw,'ActiveEffect',permissions),nativeEntityData(next,'ActiveEffect',permissions),'ActiveEffect',permissions);if(patches.length)plan.push({operation:'update',target:{type:'ActiveEffect',id:row.id},patches});}
 for(const row of draft.createdItems){const template=npcSheetItemTemplate(row.type,row.base.name,row.id),doc=nativeApplyItem(template,row,options);plan.push({operation:'create',target:{type:'Item',id:row.id},document:doc});}
 for(const row of draft.createdEffects)plan.push({operation:'create',target:{type:'ActiveEffect',id:row.id},document:{_id:row.id,type:'base',...clone(row.data)}});
 for(const before of draft.base.items)if(!draft.items.some(row=>row.id===before.id)){const now=current.items.find(item=>item._id===before.id);if(!now||!nativeEqual(nativeAbilityEditProjection(now),before.data))throw new Error('L’elemento da eliminare è cambiato. Aggiorna la proposta.');plan.push({operation:'delete',target:{type:'Item',id:before.id},baseValue:nativeEditorSource(now,'Item')});}
 for(const before of draft.base.effects)if(!draft.effects.some(row=>row.id===before.id)){const now=current.effects.find(effect=>effect._id===before.id);if(!now||!nativeEqual(effectData(nativeAbilityEditProjection(fakeItem([now])).effects[0]),before.data))throw new Error('L’effetto da eliminare è cambiato.');plan.push({operation:'delete',target:{type:'ActiveEffect',id:before.id},baseValue:clone(now)});}
 for(const operation of plan)if(operation.operation==='update'){const raw=operation.target.type==='Actor'?current:operation.target.type==='Item'?current.items.find(item=>item._id===operation.target.id):current.effects.find(effect=>effect._id===operation.target.id);if(operation.patches.some(patch=>nativePatchConflict(nativeEditorSource(raw,operation.target.type),patch)))throw new Error('Alcuni campi sono cambiati dopo la proposta. Nessuna modifica è stata inviata.');nativeValidateChanges(raw,operation.target,operation.patches,permissions);}
 if(forDelivery)requireLegendaryReceiver(plan,options.capabilities?.legendaryUse);
 if(!plan.length&&(forDelivery||draft.mode!=='automate'))throw new Error('La proposta non contiene modifiche.');if(new TextEncoder().encode(JSON.stringify(plan)).length>1500000)throw new Error('Le modifiche superano il limite di un invio: nessun dato è stato troncato.');return plan;
}
function nativeApplyItem(template,row,options){const draft=itemDraft(template,row),patches=nativeAbilityEditChanges(draft,template,options.capabilities||{}),result=clone(template);for(const patch of patches)nativeSet(result,patch.path,patch.value,patch.op==='delete');return result;}

export function validateNpcSheetReview(draft,actorId,options={},allowItemCorrection=false,serverBase){
 // The Worker already projected this baseline. Filtering it a second time in
 // another release or locale can remove native fields or reorder effects.
 const base=serverBase??draft.base;
 const source={_id:actorId,type:'npc',...clone(base.actor),prototypeToken:{actorLink:options.sharedRuntime!==false},items:base.items.map(row=>({_id:row.id,type:row.type,...clone(row.data)})),effects:base.effects.map(row=>({_id:row.id,type:row.type,...clone(row.data)}))};
 return serverBase?validateSheetFields(draft,source,serverBase,options,allowItemCorrection):validateNpcSheetDraft(draft,source,options,allowItemCorrection);
}
// Explicitly reopening a failed submission produces a new review against the
// current source. It does not write the world or repeat the model request.
export function rebaseNpcSheetDraft(draft,baseline,current,options={}){
 draft=validateNpcSheetDraft(draft,baseline,options,true);
 const source=npcSheetAiSource(current,options),base=npcSheetAiProjection(source),next={...clone(draft),base,actor:nativeAiMergeFields(base.actor,draft.base.actor,draft.actor),items:clone(base.items),effects:clone(base.effects),createdItems:[],createdEffects:[]};
 for(const key of ['items','effects']){
  for(const old of draft.base[key]){
   const wanted=draft[key].find(row=>row.id===old.id),now=next[key].find(row=>row.id===old.id);
   if(!wanted){next[key]=next[key].filter(row=>row.id!==old.id);continue;}
   if(nativeEqual(old.data,wanted.data))continue;
   if(!now)throw new Error(`${old.data.name}: l’elemento è stato rimosso. Aggiorna prima la proposta.`);
   now.data=nativeAiMergeFields(now.data,old.data,wanted.data);
  }
  const created=key==='items'?'createdItems':'createdEffects';
  for(const row of draft[created]){
   const existing=next[key].find(value=>value.id===row.id);
   if(existing){if(!nativeEqual(existing.data,row.data))throw new Error(`${row.data.name}: identificativo già occupato in Foundry.`);}
   else next[created].push(clone(row));
  }
 }
 next.summary='Proposta riaperta sui dati attuali. Controlla tutte le differenze prima di inviare.';
 return {source,draft:validateNpcSheetDraft(next,source,options,true)};
}
