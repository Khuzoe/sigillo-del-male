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
  const abilities = [...draft.items.filter(isStatblockAbility), ...draft.createdItems];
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
      || effects?.length || system.uses?.max || flags?.['khuzoe-automations']?.npcRules;
    if (!hasMechanics && !entry.manualRules.length) {
      throw new Error(`«${row.data.name}» ha solo testo. Indica la regola da gestire al tavolo.`);
    }
    for (const rule of entry.manualRules) warnings.push(`${row.data.name} — ${rule.trim()}`);
    remaining.delete(id);
  }
  if (remaining.size) throw new Error('Manca la verifica di queste capacità dello statblock: '
    + [...remaining.values()].map(row => row.data.name).join(', '));
  return warnings;
}
