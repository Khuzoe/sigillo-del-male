import {aiCatalog, IMAGE_MODEL as ABILITY_ICON_MODEL, ABILITY_ICON_STYLE} from './ai-catalog.js';
import {renderConfiguredPrompt} from './ai-settings.js';
export const ABILITY_ICON_PROMPT_VERSION=2;
export {ABILITY_ICON_MODEL, ABILITY_ICON_STYLE};
const plain=value=>String(value||'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();
export const abilityIconSubject=item=>({name:item.name,description:plain(item.system?.description?.value)});

const activeActivations = new Set(['action', 'attack', 'bonus', 'bonusaction', 'reaction', 'legendary', 'mythic', 'lair', 'crew', 'minute', 'hour', 'day']);
const attackTypes = new Set(['attack', 'mwak', 'rwak', 'msak', 'rsak']);

// Foundry also stores passive triggers (turnStart, shortRest, special, etc.) as activities.
export function abilityIconQuality(itemType, system = {}) {
 const itemActivation = typeof system.activation === 'string' ? system.activation : system.activation?.type;
 if (system.mode === 'attack' || attackTypes.has(system.actionType)) return 'high';
 const activities = Object.values(system.activities || {}).filter(Boolean);
 if (!activities.length) {
   const weaponAttack = itemType === 'weapon' && !itemActivation;
   return weaponAttack || activeActivations.has(itemActivation) ? 'high' : 'medium';
 }
 const active = activities.some(activity => {
   if (attackTypes.has(activity.type) || attackTypes.has(activity.actionType)) return true;
   const activation = activity.activation;
   if (activation?.override === true) return activeActivations.has(activation.type);
   if (activation?.override === false && itemActivation) return activeActivations.has(itemActivation);
   return activeActivations.has(activation?.type || itemActivation);
 });
 return active ? 'high' : 'medium';
}

export function abilityIconContext(item,items){
 const seen=new Set(),peers=items.filter(other=>other._id!==item._id).map(abilityIconSubject)
  .sort((a,b)=>String(a.name).localeCompare(String(b.name))||a.description.localeCompare(b.description))
  .filter(subject=>{const key=JSON.stringify(subject);if(seen.has(key))return false;seen.add(key);return true;})
  .slice(0,24).map(subject=>({name:String(subject.name).slice(0,160),description:subject.description.slice(0,180)}));
 return {...abilityIconSubject(item),otherAbilities:peers};
}

export function buildAbilityIconPrompt({name,visualDirection='',context,hasReference=true,hasConcept=false,optionalImages=[]}, config = aiCatalog["ability-icon"]){
 // Older pending jobs stored the subject as a serialized JSON string. Decode
 // it once so its description is readable instead of a doubly escaped string.
 if(typeof context==='string'){try{context=JSON.parse(context);}catch{context={description:context};}}
 const {otherAbilities=[],...subject}=context&&typeof context==='object'&&!Array.isArray(context)?context:{mechanics:context};
 const data={ability:{...subject,name:name||subject.name||'Capacità'},...(visualDirection?{visualDirection}:{}),...(otherAbilities.length?{otherAbilitiesForContrastOnly:otherAbilities}: {})};
 if (optionalImages.length) data.optionalReferenceImages = optionalImages;
 return renderConfiguredPrompt(config, {concept:hasConcept, portrait:hasReference, optional:optionalImages.length, data:JSON.stringify(data)});
}
