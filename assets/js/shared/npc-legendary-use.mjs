import {LEGENDARY_USE_PATH,nativeEqual,nativeGet} from './npc-native-model.mjs?v=20261205-legendary';

export const LEGENDARY_SYNC_HINT='Puoi salvare la bozza. Per inviare l’uso leggendario, apri il mondo come GM con Wiki Sync 0.11.37 o successivo e attendi la sincronizzazione del PNG.';

export function draftChangesLegendaryUse(draft){
  if(draft.createdItems.some(row=>nativeGet(row.data,LEGENDARY_USE_PATH)!==undefined))return true;
  const original=new Map(draft.base.items.map(row=>[row.id,nativeGet(row.data,LEGENDARY_USE_PATH)]));
  return draft.items.some(row=>!nativeEqual(nativeGet(row.data,LEGENDARY_USE_PATH),original.get(row.id)));
}

export function requireLegendaryReceiver(operations,supported){
  if(supported===1)return;
  const changesUse=operations.some(op=>op.target?.type==='Item' && (
    op.operation==='create' && nativeGet(op.document,LEGENDARY_USE_PATH)!==undefined
    || op.operation==='update' && op.patches?.some(patch=>patch.path===LEGENDARY_USE_PATH)
  ));
  if(changesUse)throw Object.assign(new Error(LEGENDARY_SYNC_HINT),{status:409});
}
