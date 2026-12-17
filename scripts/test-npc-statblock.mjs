import assert from 'node:assert/strict';
import test from 'node:test';
import {compileNpcSheetProposal,npcSheetAiSource,npcSheetCommandPlan,draftChangesLegendaryUse,validateNpcSheetDraft} from '../assets/js/shared/npc-sheet-ai-model.mjs';
import {LEGENDARY_USE_PATH,nativeApply,nativeEntityData,nativeGet,nativeValidateChanges} from '../assets/js/shared/npc-native-model.mjs';
import {editAbilityItem,itemId,attackId} from './fixtures/npc-native-ability-edit.mjs';

const options={mode:'statblock',sharedRuntime:true,capabilities:{legendaryUse:1,healingTypes:1}};
const passiveId='PassiveTrait0001';
const raw={_id:'KarlaVonT0000001',type:'npc',name:'Karla',system:{resources:{legact:{max:3,spent:1}}},effects:[],
 items:[structuredClone(editAbilityItem),{_id:passiveId,name:'Debolezze',type:'feat',system:{description:{value:'Soffre la luce del sole.'},activities:{}},effects:[]}]};
const sheet=npcSheetAiSource(raw,options);
const patch=(path,value)=>({path,op:'set',value});
const update=(id,changes)=>({targetType:'Item',parentItemId:'',targetId:id,operation:'update',itemType:'',name:'',changes});
const proposal=()=>({summary:'Morso e debolezze',balance:'',assumptions:[],unsupported:[],
 coverage:[{targetId:itemId,manualRules:[]},{targetId:passiveId,manualRules:['Il GM verifica la luce del sole.']}],
 operations:[update(itemId,[
  {activityAttackRoll:{activity:attackId,kind:'melee',classification:'weapon',bonus:9}},
  {activityDamageParts:{activity:attackId,weaponBase:'exclude',parts:[{number:1,denomination:6,bonus:'4',damageType:'piercing'},{number:3,denomination:6,bonus:'',damageType:'necrotic'}]}},
  {legendaryUse:{activity:attackId,cost:2}}
 ])]});

test('one existing bite gets +9, both damage parts and the optional two-point activation',()=>{
 const draft=compileNpcSheetProposal(proposal(),sheet,options);
 const ops=npcSheetCommandPlan(draft,sheet,raw,options);
 assert.deepEqual(ops.map(op=>[op.operation,op.target.id]),[['update',itemId]]);
 const item=nativeApply(raw.items[0],ops[0].patches),a=item.system.activities[attackId];
 assert.equal(a.attack.bonus,'9');assert.equal(a.attack.flat,true);
 assert.deepEqual(a.damage.parts.map(p=>[p.number,p.denomination,p.bonus,p.types]),[[1,6,'4',['piercing']],[3,6,'',['necrotic']]]);
 assert.equal(a.activation.type,'action');assert.equal(item.system.uses.spent,1);
 assert.deepEqual(item.flags['cripta-wiki-sync'],{transferId:'keep',legendaryUse:{activityId:attackId,cost:2}});
 assert.deepEqual(draft.unsupported,['Debolezze — Il GM verifica la luce del sole.']);
 const projected=nativeEntityData(item,'Item',{});
 assert.deepEqual(projected.flags['cripta-wiki-sync'],{legendaryUse:{activityId:attackId,cost:2}});
 const removal={path:LEGENDARY_USE_PATH,op:'delete',baseExists:true,baseValue:nativeGet(item,LEGENDARY_USE_PATH)};
 assert.deepEqual(nativeValidateChanges(item,{type:'Item',id:itemId},[removal],{}).flags['cripta-wiki-sync'],{transferId:'keep'});
});

test('a natural weapon rolls the printed damage once whether the model reuses or replaces its base damage',()=>{
 const monster=structuredClone(raw),weapon=monster.items[0];
 weapon.type='weapon';
 weapon.system.damage={base:{number:1,denomination:6,bonus:'4',types:['piercing']}};
 weapon.system.activities[attackId].damage.includeBase=true;
 const source=npcSheetAiSource(monster,options);
 for(const keepBase of [false,true]){
  const p=proposal(),form=p.operations[0].changes[1].activityDamageParts;
  if(keepBase){form.weaponBase='include';form.parts.shift();}
  const draft=compileNpcSheetProposal(p,source,options),[op]=npcSheetCommandPlan(draft,source,monster,options);
  const result=nativeApply(weapon,op.patches), damage=result.system.activities[attackId].damage;
  const rolled=damage.includeBase?[result.system.damage.base,...damage.parts]:damage.parts;
  assert.deepEqual(rolled.map(p=>[p.number,p.denomination,p.bonus,p.types]),[[1,6,'4',['piercing']],[3,6,'',['necrotic']]]);
  assert.deepEqual(result.system.damage.base,weapon.system.damage.base);
 }
});

test('new activities resolve aliases on the same item and keep native save values',()=>{
 const response=proposal(),create={...update('charme',[
  {activityType:{activity:'charmeSave',type:'save'}},{activitySave:{activity:'charmeSave',ability:'wis',dc:17}},
  {legendaryUse:{activity:'charmeSave',cost:1}},patch('system.description.value','Tiro salvezza su Saggezza.')
 ]),operation:'create',itemType:'feat',name:'Charme'};
 response.operations.push(create);response.coverage.push({targetId:'charme',manualRules:['Il GM sceglie il bersaglio.']});
 const draft=compileNpcSheetProposal(response,sheet,options);
 const created=npcSheetCommandPlan(draft,sheet,raw,options).find(op=>op.operation==='create').document;
 const id=Object.keys(created.system.activities)[0];
 assert.match(id,/^[a-zA-Z0-9]{16}$/);assert.equal(nativeGet(created,LEGENDARY_USE_PATH).activityId,id);
 assert.deepEqual(created.system.activities[id].save.ability,['wis']);assert.equal(created.system.activities[id].save.dc.formula,'17');
 create.name=' MORSO ';assert.throws(()=>compileNpcSheetProposal(response,sheet,options),/già nella scheda/);
});

test('unreviewed or text-only traits, actor edits, resets of spent uses and invalid legendary links are rejected',()=>{
 const build=change=>{const p=proposal();change(p);return ()=>compileNpcSheetProposal(p,sheet,options);};
 assert.throws(build(p=>p.coverage.pop()),/Manca la verifica/);
 assert.throws(build(p=>p.coverage[1].manualRules=[]),/solo testo/);
 assert.throws(build(p=>p.operations[0].targetType='Actor'),/soltanto sulle capacità/);
 assert.throws(build(p=>p.operations[0].changes.push(patch('system.uses.spent',0))),/utilizzi consumati/);
 assert.throws(build(p=>p.operations[0].changes[2].legendaryUse.activity='Missing000000001'),/attività ordinaria/);
 assert.throws(build(p=>p.operations[0].changes[2].legendaryUse.cost=0),/legendaryUse.cost/);
 const draft=compileNpcSheetProposal(proposal(),sheet,options);draft.actor.name='Altra creatura';
 assert.throws(()=>validateNpcSheetDraft(draft,sheet,options),/conversione dello statblock/);
 assert.throws(()=>nativeValidateChanges(raw.items[0],{type:'Item',id:itemId},[{path:'flags.cripta-wiki-sync.transferId',op:'set',value:'altro',baseExists:true,baseValue:'keep'}],{}));
});

test('a legendary draft from an older snapshot stays editable and waits for support only on submission',()=>{
 const old={...options,capabilities:{}},draft=compileNpcSheetProposal(proposal(),sheet,old);
 assert.ok(draftChangesLegendaryUse(draft));
 assert.deepEqual(nativeGet(validateNpcSheetDraft(draft,sheet,old).items[0].data,LEGENDARY_USE_PATH),{activityId:attackId,cost:2});
 assert.throws(()=>npcSheetCommandPlan(draft,sheet,raw,old),error=>error.status===409&&/0\.11\.37/.test(error.message));
 const [op]=npcSheetCommandPlan(draft,sheet,raw,options),updated=nativeApply(raw.items[0],op.patches);
 assert.deepEqual(nativeGet(updated,LEGENDARY_USE_PATH),{activityId:attackId,cost:2});
 const current={...raw,items:[updated,raw.items[1]]},source=npcSheetAiSource(current,old);
 const general={...old,mode:'general'},p={...proposal(),operations:[update(itemId,[patch('name','Morso di Karla')])]};
 const rename=compileNpcSheetProposal(p,source,general);
 assert.equal(draftChangesLegendaryUse(rename),false);
 assert.deepEqual(npcSheetCommandPlan(rename,source,current,general)[0].patches.map(p=>p.path),['name']);
 const remove=compileNpcSheetProposal({...p,operations:[update(itemId,[{path:LEGENDARY_USE_PATH,op:'delete',value:null}])]},source,general);
 assert.ok(draftChangesLegendaryUse(remove));
 assert.throws(()=>npcSheetCommandPlan(remove,source,current,general),error=>error.status===409);
});

test('a link to a legendary activity can be redirected to the ordinary attack of the same item',()=>{
 const mode={...options,mode:'general'},source=structuredClone(raw),item=source.items[0];
 const legendaryId='LegendaryAct0001';
 item.system.activities[legendaryId]={...structuredClone(item.system.activities[attackId]),_id:legendaryId,name:'Attacco leggendario',activation:{type:'legendary',value:1,override:true}};
 const riderId='FollowupAct00001';
 item.system.activities[riderId]={...structuredClone(item.system.activities[attackId]),_id:riderId,name:'Seguito'};
 item.flags.dnd5e={riders:{activity:[riderId]},privateSetting:'Sorgente privata'};
 assert.deepEqual(npcSheetAiSource(source,mode).items[0].flags.dnd5e,{riders:{activity:[riderId]}});
 const p={...proposal(),operations:[update(itemId,[patch('system.description.value','Effettua un Morso.'),{legendaryUse:{activity:legendaryId,cost:2}}])]};
 const review=(choose)=>compileNpcSheetProposal(p,npcSheetAiSource(source,mode),mode,true,choose);
 assert.throws(()=>review(),e=>e.kind==='legendary-source'&&e.choices.length===2&&e.choices[0].value.activityId===attackId&&e.choices[1].op==='delete');
 const selected=review(()=>0).items[0].data;
 assert.deepEqual(nativeGet(selected,LEGENDARY_USE_PATH),{activityId:attackId,cost:2});
 assert.equal(selected.system.activities[attackId].activation.type,'action');
 assert.equal(selected.system.activities[legendaryId].activation.type,'legendary');
 const skipped=review(()=>1).items[0].data;
 assert.equal(nativeGet(skipped,LEGENDARY_USE_PATH),undefined);
 assert.equal(skipped.system.description.value,'Effettua un Morso.');
 item.flags['cripta-wiki-sync'].legendaryUse={activityId:attackId,cost:1};
 const kept=review((_,issue)=>issue.choices.findIndex(choice=>choice.value?.cost===1)).items[0].data;
 assert.deepEqual(nativeGet(kept,LEGENDARY_USE_PATH),{activityId:attackId,cost:1});
});

import {selectNpcAutomations,npcSheetDraftChanges,NPC_SHEET_AUTOMATION_SCHEMA} from '../assets/js/shared/npc-sheet-ai-model.mjs';
import {normalizeRule,PATH} from '../assets/js/shared/khuzoe-rules.mjs';

const auditOptions={mode:'automate',sharedRuntime:true,capabilities:{npcCatalog:4,legendaryUse:1,healingTypes:1}};
const head={...proposal(),operations:[]};
const goldRule=normalizeRule({activity:'abbaglio',event:'failedSave',action:'progressCurse',kind:'restrained',amount:'petrified'});
const extra=normalizeRule({activity:attackId,event:'hit',action:'condition',kind:'poisoned',rounds:1});
const automate=(id,rule,changes=[])=>({...update(id,changes),blocks:{mode:'append',rules:[rule]}});
const addSave=()=>automate(passiveId,goldRule,[{activityType:{activity:'abbaglio',type:'save'}},{activitySave:{activity:'abbaglio',ability:'wis',dc:17}}]);
const audit=(ops,source=sheet,coverage=head.coverage)=>compileNpcSheetProposal({...head,operations:ops,coverage},source,auditOptions);
test('whole-sheet pass adds missing blocks, links new rolls and submits only the selected original Items',()=>{
 const contract=NPC_SHEET_AUTOMATION_SCHEMA.properties.operations.items.properties;
 assert.deepEqual(contract.operation.enum,['update']);assert.deepEqual(contract.targetType.enum,['Item']);
 const draft=audit([automate(itemId,extra),addSave()]);
 assert.equal(draft.createdItems.length,0);
 assert.equal(npcSheetDraftChanges(draft).length,2,JSON.stringify(draft.unsupported));
 assert.equal(draft.items[1].data.system.description.value,raw.items[1].system.description.value);
 const id=Object.keys(draft.items[1].data.system.activities)[0];
 assert.equal(id.length,16);assert.equal(nativeGet(draft.items[1].data,PATH).rules[0].activity,id);
 const selected=selectNpcAutomations(draft,new Set([itemId]));
 assert.deepEqual(npcSheetCommandPlan(selected,sheet,raw,auditOptions).map(op=>op.target.id),[passiveId]);
 assert.equal(npcSheetDraftChanges(draft).length,2);
 const revised=structuredClone(raw);revised.items[0].system.uses.spent=2;
 const plan=npcSheetCommandPlan(draft,sheet,revised,auditOptions);
 assert.deepEqual(plan[0].patches.map(p=>p.path),[PATH]);
 const applied=nativeApply(revised.items[0],plan[0].patches);
 assert.equal(applied.system.uses.spent,2);
 assert.deepEqual(applied.flags['khuzoe-automations'].midiRollConfig,editAbilityItem.flags['khuzoe-automations'].midiRollConfig);
 revised.items[0]=applied;
 const source=npcSheetAiSource(revised,auditOptions);
 assert.equal(npcSheetDraftChanges(audit([automate(itemId,extra)],source)).length,0);
 assert.throws(()=>npcSheetCommandPlan(selectNpcAutomations(draft,new Set([itemId,passiveId])),sheet,raw,auditOptions),/non contiene/);
});
test('existing character data, costs, text and attacks are protected at generation and at confirmation',()=>{
 for(const bad of [{...update(itemId,[]),operation:'create'},{...update(itemId,[]),operation:'delete'},
  {...update(raw._id,[]),targetType:'Actor'},update('Nonexistent00001',[]),{...update(itemId,[]),blocks:{mode:'remove',rules:[]}}]){
  assert.throws(()=>audit([bad]));
 }
 const original=audit([automate(itemId,extra)]);
 for(const mutate of [d=>d.actor.name='Re',d=>d.items.pop(),d=>d.items[0].data.system.uses.spent=0,d=>d.items[0].data.name='Altro',d=>d.items[0].data.effects=[],
   d=>d.items[0].data.system.activities[attackId].attack.bonus='12',d=>d.items[1].data.system.description.value='Riscritta',d=>d.items[0].data.system.quantity=9]){
  const edited=structuredClone(original);mutate(edited);
  assert.throws(()=>npcSheetCommandPlan(edited,sheet,raw,auditOptions));
 }
 const partial=audit([update(itemId,[patch('system.uses.spent',0)]),addSave()]);
 assert.deepEqual(npcSheetDraftChanges(partial).map(c=>c.target.id),[passiveId]);
 assert.ok(partial.unsupported.some(note=>note.includes('esclusa')));
 const none=audit([]);
 assert.deepEqual(npcSheetCommandPlan(none,sheet,raw,auditOptions,{forDelivery:false}),[]);
 assert.throws(()=>npcSheetCommandPlan(none,sheet,raw,auditOptions));
});
test('an incomplete attack can gain missing damage without touching a configured roll or duplicating a complete attack',()=>{
 const incomplete=structuredClone(raw);
 const attack=incomplete.items[0].system.activities[attackId];
 attack.damage.parts=[];
 const src=npcSheetAiSource(incomplete,auditOptions);
 const [roll,damage]=proposal().operations[0].changes;
 const draft=audit([update(itemId,[damage])],src);
 const [change]=npcSheetCommandPlan(draft,src,incomplete,auditOptions);
 const result=nativeApply(incomplete.items[0],change.patches).system.activities[attackId];
 assert.equal(result.damage.parts.length,2);
 assert.deepEqual(result.damage.parts.map(p=>p.types[0]),['piercing','necrotic']);
 assert.deepEqual(result.attack,attack.attack);
 assert.equal(result.damage.critical.bonus,'1d6');
 for(const bad of [damage,roll]){
  const other=audit([update(itemId,[bad])]);
  assert.equal(npcSheetDraftChanges(other).length,0);
  assert.ok(other.unsupported.some(note=>note.includes('esclusa')));
 }
});
test('audit covers equipment without previous activities and keeps multiattack a manual decision',()=>{
 const monster=structuredClone(raw);
 monster.items[1].type='equipment';monster.items[1].name='Anello';
 monster.items.push({...structuredClone(monster.items[1]),_id:'MultiAttack00001',type:'feat',name:'Multiattacco'});
 const source=npcSheetAiSource(monster,auditOptions);
 const draft=audit([addSave(),{...addSave(),targetId:'MultiAttack00001'}],source,head.coverage);
 assert.deepEqual(npcSheetDraftChanges(draft).map(c=>c.target.id),[passiveId]);
 assert.ok(draft.unsupported.some(n=>n.includes('a scelta del DM')));
 assert.equal(draft.items[2].data.name,'Multiattacco');
});
