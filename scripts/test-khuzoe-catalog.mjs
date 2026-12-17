import assert from "node:assert/strict";
import {catalogMessage,generationContext,checkProposal,withAutomations,compileComposedProposal} from "../assets/js/shared/khuzoe-ai.mjs";
import {actions,events,conditions,statuses,elements,validatePlan,templates,attackOptions,rule} from "../assets/js/shared/khuzoe-rules.mjs";
import {lookupCatalog} from "../assets/js/shared/khuzoe-lookup.mjs";
import {libraryInfo,names} from "../assets/js/shared/khuzoe-reference.mjs";
import {nativeAbilityProposal} from "./fixtures/npc-native-ability.mjs";
const arm={type:"weapon",itemId:"weapon",name:"Artiglio",definition:{activities:{slash:{type:"attack",name:"Artiglio"},other:{type:"utility"}}}};
const actor={definition:{editor:{automation:{composition:1,catalog:2}},items:[arm]}};
const context=generationContext(actor,{composerVersion:1,catalogVersion:2});
assert.deepEqual(context.linkedAttacks,{"weapon:slash":"Artiglio"});
assert.deepEqual(generationContext(actor,{}),{});
assert.deepEqual(generationContext(actor,{composerVersion:1}),{composition:1});
assert.deepEqual(generationContext({}, {composerVersion:1,catalogVersion:2}),{});
const ctx3=generationContext({definition:{...actor.definition,editor:{automation:{composition:1,catalog:3}}}},{composerVersion:1,catalogVersion:3});
assert.deepEqual(ctx3,{composition:1,catalogVersion:3});
assert.deepEqual(generationContext(actor,{composerVersion:1,catalogVersion:3}),context);
for(const channel of ["ability","item","creature"]){
 const text=catalogMessage(channel,2);
 const msg=catalogMessage(channel,3);
 for(const fields of [events,conditions,actions,statuses,elements])for(const key of Object.keys(fields)){
   const v4=key==="progress"||key==="progressCurse",v3=key!=="strike"&&!v4,v2=!v4&&!["pulse","hazard","leech","living","echo","curse","push","pull","regenerate","legendary","enter","leave","aura","ally","enemy"].includes(key);
   assert.equal(text.includes('"'+key+'"'),v2,key);
   assert.equal(msg.includes('"'+key+'"'),v3,key);
 }
 assert(!text.includes("weapon:slash"));
 assert(!text.includes("Artiglio"));
}
const shape=(n,attacks={})=>withAutomations({properties:{},required:[]},n,attacks).properties.automations.items;
assert(!shape(1).properties.action.enum.includes("magicWard"));
assert(!shape(2).properties.action.enum.includes("strike"));
const expanded=shape(2,context.linkedAttacks);
assert.equal(expanded.properties.action.enum.length,21);
assert.equal(expanded.properties.event.enum.length,11);
assert.equal(expanded.properties.when.enum.length,9);
assert.equal(expanded.additionalProperties,false);
assert.deepEqual(expanded.required,Object.keys(expanded.properties));
const v3=shape(3,context.linkedAttacks);
assert(!v3.properties.action.enum.includes("strike"));
assert.deepEqual(v3.required,Object.keys(v3.properties));
for(const [field,choices] of [["action",actions],["event",events],["when",conditions]])assert.deepEqual(new Set(v3.properties[field].enum),new Set(Object.keys(choices).filter(k=>!["strike","progress","progressCurse"].includes(k))));
for(const t of ["blood","decay","vampire","legendary","ward","repulse","ezzat","vitality"]){
 const data={...nativeAbilityProposal,automations:templates[t].rules.map(r=>({...r,once:false,ask:false}))};
 assert.throws(()=>checkProposal(data,context));
 const built=compileComposedProposal(checkProposal(data,ctx3));
 assert.deepEqual(built.item.flags["khuzoe-automations"].composition.rules,templates[t].rules);
}
const row=rule({action:"strike",kind:"weapon:slash",amount:"2",activity:"bite"});
assert.throws(()=>checkProposal({automations:[row]},{}));
assert.throws(()=>checkProposal({automations:[{...row,kind:"weapon:other"}]},context));
const data={...nativeAbilityProposal,automations:[row]};
const compiled=compileComposedProposal(checkProposal(data,context));
const plan=compiled.item.flags["khuzoe-automations"].composition;
assert.equal(plan.rules[0].kind,"weapon:slash");
validatePlan(plan,compiled.item.system.activities,{items:[arm]});
assert.throws(()=>validatePlan(plan,compiled.item.system.activities,{items:[]}));
for(const t of Object.values(templates))validatePlan({version:1,rules:t.rules});
assert.equal(names.split("\n").length,libraryInfo.entries);
assert(lookupCatalog("Aiuto").some(h=>h.name.toLowerCase()==="aid"&&h.edition===2014));
assert(lookupCatalog("Wild Shape").some(h=>h.name.toLowerCase()==="wild shape"));
assert.equal(lookupCatalog("QQIXZ").length,0);
import {step,stagedProposal,request} from "./fixtures/khuzoe-progression.mjs";
import {checkProgressionRequest} from "../assets/js/shared/khuzoe-ai.mjs";
import {ABILITY_SCHEMA,compileAbility,abilitySummary} from "../assets/js/shared/npc-ability-schema.mjs";
const ctx4=generationContext({definition:{editor:{automation:{composition:1,catalog:4}}}},{composerVersion:1,catalogVersion:4});
assert.deepEqual(ctx4,{composition:1,catalogVersion:4});
for(const version of [1,2,3,4]){
  for(const name of ["progress","progressCurse"]){
    assert.equal(shape(version).properties.action.enum.includes(name),version===4);
    assert.equal(catalogMessage("ability",version).includes('"'+name+'"'),version===4);
  }
  assert.equal(!!withAutomations(ABILITY_SCHEMA,version).properties.attackClassification,version===4);
}
assert.throws(()=>checkProposal(stagedProposal,ctx3));
checkProgressionRequest(request,stagedProposal);
assert.throws(()=>checkProgressionRequest(request,{...stagedProposal,automations:[]}),/due stadi/);
assert.throws(()=>checkProgressionRequest(request,{...stagedProposal,automations:[{...step,action:"progress"}]}),/maledizione/);
assert.throws(()=>checkProgressionRequest(request,{...stagedProposal,activities:[]}),/Collega/);
const incomplete=structuredClone(stagedProposal);
incomplete.automations=[];
incomplete.activities[1].rules.conditions=["restrained"];
const recovered=checkProgressionRequest(request+" La pietrificazione sostituisce la precedente condizione fino alla rimozione.",incomplete);
assert.deepEqual(recovered.automations,[step]);
assert.equal(incomplete.automations.length,0);
assert.deepEqual(compileComposedProposal(recovered).item.flags["khuzoe-automations"].npcRules.activities,{});
assert.throws(()=>checkProgressionRequest(request+" Sostituisce per 2 round fino alla rimozione.",incomplete));
const generated=compileComposedProposal(checkProposal(stagedProposal,ctx4)).item;
const [attack,save]=Object.values(generated.system.activities);
assert.equal(attack.attack.type.classification,"spell");
assert.equal(attack.attack.bonus,"9");
assert.equal(attack.range.value,"60");
assert.equal(attack.midiProperties.triggeredActivityId,save._id);
assert.equal(save.save.dc.formula,"17");assert.deepEqual(save.save.ability,["wis"]);
assert.equal(generated.system.uses.max,"");
for(const a of [attack,save]){assert.deepEqual(a.damage.parts,[]);assert.deepEqual(a.consumption.targets,[]);}
assert.equal(generated.flags["khuzoe-automations"].composition.rules[0].activity,save._id);
const repeated=structuredClone(stagedProposal);
repeated.activities[1].rules.conditions=["restrained","petrified","prone"];
assert.deepEqual(compileComposedProposal(repeated).item.flags["khuzoe-automations"].npcRules.activities[save._id].conditions,["prone"]);
for(const invalid of [{activity:"coin"},{activity:""},{activity:"invalid"},{kind:"petrified"},{amount:"not-a-condition"},{event:"hit"},{when:"critical"},{rounds:2},{target:"self"},{ask:true},{once:true},{cap:1}]){
  assert.throws(()=>compileComposedProposal({...stagedProposal,automations:[{...step,...invalid}]}),JSON.stringify(invalid));
}
assert.throws(()=>compileComposedProposal({...stagedProposal,automations:[step,step]}));
const {activities,...seed}=stagedProposal;
const simple={...seed,mode:"attack",activation:"action",units:"ft",range:60,attackKind:"ranged",attackBonus:9,attackClassification:"spell",save:{enabled:true,ability:"wis",dc:17,onSave:"none"},damage:{formula:"",type:"force"},extraDamage:{formula:"",type:"force"},conditions:[],rounds:0,healing:{fraction:0,source:"damage"},automations:[{...step,activity:"extra"}]};
const item=compileAbility(simple,"simple");
assert.equal(item.system.activities.KhzAiPrimary0001.attack.type.classification,"spell");
assert.equal(item.system.activities.KhzAiPrimary0001.midiProperties.triggeredActivityId,"KhzAiFollowup001");
assert.deepEqual(item.system.activities.KhzAiFollowup001.damage.parts,[]);
assert.equal(item.flags["khuzoe-automations"].composition.rules[0].activity,"KhzAiFollowup001");
assert(abilitySummary(simple).join(" ").includes("Pietrificato"));
assert.throws(()=>compileAbility({...simple,automations:[]}));
assert.throws(()=>compileAbility({...simple,attackClassification:"invalid"}));
console.log("OK · catalogo 4, trasformazioni, attività collegate, danni assenti e compatibilità v1–3");
