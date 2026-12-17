import {nativeEqual} from './npc-native-model.mjs';

export const STATBLOCK_TEXT_LIMIT = 32000;
export const STATBLOCK_ITEM_TYPES = ['feat', 'weapon', 'spell'];
export const isStatblockAbility = row => STATBLOCK_ITEM_TYPES.includes(row.type)
  || ['equipment', 'consumable', 'tool'].includes(row.type) && Object.keys(row.data.system?.activities || {}).length > 0;

const nameKey = name => String(name || '').normalize('NFKD').replace(/\p{M}/gu, '')
  .toLocaleLowerCase('it').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function validateStatblockDraft(draft) {
  const {base} = draft;
  if (!nativeEqual(base.actor, draft.actor) || !nativeEqual(base.effects, draft.effects) || draft.createdEffects.length
      || draft.items.length !== base.items.length) {
    throw new Error('La conversione dello statblock può aggiornare o aggiungere capacità del mostro.');
  }
  const names = new Set(base.items.map(row => nameKey(row.data.name)));
  for (const row of draft.createdItems) {
    if (!STATBLOCK_ITEM_TYPES.includes(row.type)) throw new Error('Tipo di capacità assente dallo statblock.');
    const name = nameKey(row.data.name);
    if (names.has(name)) throw new Error(`«${row.data.name}» è già nella scheda. Aggiorna la capacità esistente.`);
    names.add(name);
  }
  for (const row of draft.items) {
    const original = base.items.find(item => item.id === row.id);
    if (!original) throw new Error('La capacità originale dello statblock non è disponibile.');
    if (nativeEqual(original.data, row.data)) continue;
    if (!isStatblockAbility(original) || original.data.name !== row.data.name) {
      throw new Error('La conversione deve conservare il nome e l’identità di ogni capacità esistente.');
    }
    const before = original.data.system, after = row.data.system;
    if ((before.uses?.spent??0) !== (after.uses?.spent??0) || before.quantity !== after.quantity
        || Object.entries(before.activities || {}).some(([id, activity]) =>
          !after.activities?.[id] || (activity.uses?.spent??0) !== (after.activities[id].uses?.spent??0))) {
      throw new Error(`«${row.data.name}» deve conservare le attività esistenti, le quantità e gli utilizzi consumati.`);
    }
  }
}

// Account for every ability the model received, including already-working and manual traits.
// The review stores manual rules alongside the usual warnings, using the Item's actual name.
export function collectStatblockWarnings(coverage, draft, aliases) {
  const audit=draft.mode==='automate';
  const abilities = [...draft.items.filter(audit?isAutomationItem:isStatblockAbility), ...draft.createdItems];
  const remaining = new Map(abilities.map(row => [row.id, row]));
  if (!Array.isArray(coverage)) throw new Error('Manca la verifica delle capacità dello statblock.');
  const warnings = [];
  for (const entry of coverage) {
    const id = aliases.get(entry?.targetId) ?? entry?.targetId;
    const row = remaining.get(id);
    if (!row || !Array.isArray(entry.manualRules) || entry.manualRules.some(rule =>
      typeof rule !== 'string' || !rule.trim() || rule.length > 1800)) {
      throw new Error('La verifica dello statblock contiene una capacità sconosciuta, ripetuta o una regola manuale non valida.');
    }
    const {system, effects, flags} = row.data;
    const activities = Object.values(system.activities || {});
    const hasMechanics = activities.some(activity => activity.type !== 'utility' || activity.roll?.formula
      || activity.effects?.length || activity.consumption?.targets?.length || activity.uses?.max)
      || effects?.length || system.uses?.max || Object.keys(flags?.['khuzoe-automations']?.npcRules?.activities||{}).length
      || flags?.['khuzoe-automations']?.composition?.rules?.length;
    if(audit&&manualSequence(row)){
      warnings.push(row.data.name+' — Sequenza e bersagli a scelta del DM.');
      remaining.delete(id);continue;
    }
    if(audit&&!hasMechanics&&!entry.manualRules.length){
      warnings.push(row.data.name+' — Solo testo, nessun tiro o effetto configurato.');
      remaining.delete(id);continue;
    }
    if (!hasMechanics && !entry.manualRules.length) {
      throw new Error(`«${row.data.name}» ha solo testo. Indica la regola da gestire al tavolo.`);
    }
    for (const rule of entry.manualRules) warnings.push(`${row.data.name} — ${rule.trim()}`);
    remaining.delete(id);
  }
  if(audit){
    for(const row of remaining.values())warnings.push(row.data.name+(manualSequence(row)
      ? ' — Sequenza e bersagli a scelta del DM.' : ' — Verifica incompleta. Controlla la capacità al tavolo.'));
    return warnings;
  }
  if (remaining.size) throw new Error('Manca la verifica di queste capacità dello statblock: '
    + [...remaining.values()].map(row => row.data.name).join(', '));
  return warnings;
}

// Audit every supported Item, including passive equipment that currently has
// only a description. The archive and the delivery plan use the same IDs.
export function isAutomationItem(row) {
  return ['feat','spell','weapon','equipment','consumable','tool'].includes(row?.type);
}
export function manualSequence(row) {
  const name=nameKey(row.data.name);
  return /^(multiattacco|multiattack|attacco multiplo|attacchi multipli)(?: |$)/.test(name.replace(/^multi /,'multi'));
}
const subset=(before,after)=>{
  if(nativeEqual(before,after)||before==null||before==='')return true;
  if(Array.isArray(before))return Array.isArray(after)&&before.every((value,i)=>nativeEqual(value,after[i]));
  if(typeof before!=='object'||!after||typeof after!=='object'||Array.isArray(after))return false;
  return Object.entries(before).every(([key,v])=>Object.hasOwn(after,key)&&subset(v,after[key]));
};
const omit=(obj,names)=>Object.fromEntries(Object.entries(obj??{}).filter(([k])=>!names.includes(k)));
const spent=uses=>Number(uses?.spent??0);
const identifier=row=>nameKey(row?.name);
function preserveActivities(before,after,require){
  const known=new Set(Object.values(before).map(a=>a.type+'|'+identifier(a)));
  for(const [id,old] of Object.entries(before)){
    const activity=after[id];
    require(activity&&activity._id===old._id&&activity.type===old.type&&activity.name===old.name);
    require(nativeEqual(activity.description,old.description)&&spent(activity.uses)===spent(old.uses));
    require(subset(old,activity));
  }
  for(const [id,activity] of Object.entries(after)){
    if(Object.hasOwn(before,id))continue;
    const key=activity.type+'|'+identifier(activity);
    require(!spent(activity.uses)&&!known.has(key));
    known.add(key);
  }
}
export function validateAutomationItem(original,data){
  if(nativeEqual(original.data,data))return;
  const before=original.data;
  const require=ok=>{
    if(!ok)throw new Error('«'+before.name+'» richiede una modifica a dati già configurati o non pertinenti. Usa Modifica abilità per cambiarli.');
  };
  require(isAutomationItem(original)&&!manualSequence(original));
  require(nativeEqual(omit(before,['system','flags','effects']),omit(data,['system','flags','effects'])));
  const old=before.system, next=data.system;
  const editable=['activities','uses','damage','range'];
  require(nativeEqual(omit(old,editable),omit(next,editable)));
  require(spent(old.uses)===spent(next.uses)&&subset(old.uses,next.uses));
  require(subset(old.damage,next.damage)&&subset(old.range,next.range));
  preserveActivities(old.activities??{},next.activities??{},require);
  const oldEffects=before.effects||[], newEffects=data.effects||[];
  require(oldEffects.every(oldEffect=>newEffects.some(e=>e._id===oldEffect._id&&nativeEqual(e,oldEffect))));
  const names=new Set(oldEffects.map(identifier));
  for(const effect of newEffects)if(!oldEffects.some(e=>e._id===effect._id)){
    require(!names.has(identifier(effect)));
    names.add(identifier(effect));
  }
  const modules=['khuzoe-automations','cripta-wiki-sync'];
  require(nativeEqual(omit(before.flags,modules),omit(data.flags,modules)));
  for(const id of modules){
    const from=before.flags?.[id]??{},to=data.flags?.[id]??{};
    const allowed=id==='khuzoe-automations'?['composition','npcRules']:['legendaryUse'];
    require(nativeEqual(omit(from,allowed),omit(to,allowed))&&subset(from,to));
  }
}
export function validateAutomationDraft(draft){
  const {base}=draft;
  if(draft.createdItems.length||draft.createdEffects.length||!nativeEqual(draft.actor,base.actor)||
    !nativeEqual(draft.effects,base.effects)||!nativeEqual(draft.items.map(r=>r.id),base.items.map(r=>r.id))){
    throw new Error('Automatizza scheda può completare solo le voci esistenti. Conserva statistiche, inventario ed effetti del personaggio.');
  }
  draft.items.forEach((row,i)=>validateAutomationItem(base.items[i],row.data));
}
