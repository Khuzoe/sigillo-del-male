import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {nativeFoundryHarness as h} from './test-npc-ability-edit-foundry.mjs';
import {applyNpcNativeSheet} from '../integrations/cripta-wiki-sync/npc-native-sheet.mjs';
import {createVerifiedNpcAbility} from '../integrations/cripta-wiki-sync/npc-native-ability-create.mjs';
import {npcSheetAiSource,compileNpcSheetProposal,npcSheetCommandPlan} from '../assets/js/shared/npc-sheet-ai-model.mjs';
import {nativePatchMissingPaths,nativeActivityTemplate,nativeValuePreserved} from '../assets/js/shared/npc-native-model.mjs';
import {editAbilityItem,itemId,attackId,capabilities} from './fixtures/npc-native-ability-edit.mjs';
let checks=0;const eq=(a,b,label)=>{assert.deepEqual(a,b,label);checks++;},ok=(v,label)=>{assert.ok(v,label);checks++;};
const clone=structuredClone,{actor,Item,Effect,Collection,sandbox,merge}=h;
sandbox.applyNpcNativeSheet=applyNpcNativeSheet;
const actorData={_id:actor.id,type:'npc',name:'Vampire',system:{attributes:{hp:{value:20,max:60,temp:0}},details:{cr:10}},flags:{other:{keep:'preserve'}},effects:[],prototypeToken:{actorLink:true}};
let ownWrites=0,failCreate=false,failDelete=false,failReceipt=false,failSecondItem=false,actorSchemaClean=()=>{};
Object.assign(actor,{get name(){return actorData.name;},toJSON(){return{...clone(actorData),items:Array.from(this.items.values(),item=>item.toJSON())};},async update(update){ownWrites++;if(failReceipt&&Object.hasOwn(update,'flags.cripta-wiki-sync.nativeSheetReceipts')){failReceipt=false;throw new Error('Receipt failed');}merge(actorData,update);},async createEmbeddedDocuments(type,data){ownWrites++;if(failCreate){failCreate=false;throw new Error('Create failed');}if(type==='Item'){for(const row of data)this.items.set(row._id,new Item(row,{parent:this}));return data.map(row=>this.items.get(row._id));}for(const row of data)actorData.effects.push(clone(row));return data.map(row=>this.effects.get(row._id));},async deleteEmbeddedDocuments(type,ids){ownWrites++;if(failDelete){failDelete=false;throw new Error('Delete failed');}if(type==='Item')for(const id of ids)this.items.delete(id);else actorData.effects=actorData.effects.filter(value=>!ids.includes(value._id));}});
Object.defineProperty(actor,'effects',{get(){return new Collection(actorData.effects.map(data=>[data._id,new Effect(data,{parent:actor})]));}});
Object.defineProperty(actor,'constructor',{value:class ActorModel{constructor(data,{strict}={}){if(strict&&data.system.attributes.hp.max<0)throw new Error('Invalid max HP');this.data=clone(data);if(strict)actorSchemaClean(this.data);}toJSON(){return clone(this.data);}}});
Effect.prototype.update=async function(update){ownWrites++;merge(this.source,update);};
globalThis.CONFIG={Item:{documentClass:Item},ActiveEffect:{documentClass:Effect},statusEffects:sandbox.CONFIG.statusEffects};
const reset=()=>{actorData.name='Vampire';actorData.system.attributes.hp={value:20,max:60,temp:0};actorData.flags={other:{keep:'preserve'}};actorData.effects=[];actor.items.clear();actor.items.set(itemId,new Item(clone(editAbilityItem),{parent:actor}));failCreate=failDelete=failReceipt=false;};reset();
const set=(path,value)=>({path,op:'set',valueJson:JSON.stringify(value)}),op=(targetType,targetId,changes,extra={})=>({targetType,targetId,parentItemId:'',operation:'update',itemType:'',name:'',changes,...extra}),options={mode:'general',sharedRuntime:true,capabilities};
const sheetCommand=operations=>({id:crypto.randomUUID(),kind:'actor.update',nativeSheetVersion:1,campaignId:'cripta-di-sangue',foundryActorId:actor.id,actorId:actor.id.toLowerCase(),target:{type:'Actor',id:actor.id},nativePermissions:{sharedRuntime:true,embeddedEffects:true,isAdmin:false},document:{version:1,operations}});
const commandFor=operations=>{const raw=actor.toJSON(),source=npcSheetAiSource(raw,options),draft=compileNpcSheetProposal({summary:'Proposta',balance:'',assumptions:[],unsupported:[],operations},source,options);return sheetCommand(npcSheetCommandPlan(draft,source,raw,options));};
const apply=command=>sandbox.apply(command),writes=()=>ownWrites+h.writes;
let command=commandFor([op('Actor',actor.id,[set('system.attributes.hp.max',80)]),op('Item',itemId,[set('name','Morso vampirico')])]),result=await apply(command);eq(result.status,'applied',result.error);eq(actorData.system.attributes.hp.max,80);eq(actor.items.get(itemId).name,'Morso vampirico');ok(actorData.flags['cripta-wiki-sync'].nativeSheetReceipts.includes(command.id));let count=writes();actorData.system.attributes.hp.value=3;eq((await apply(command)).status,'applied');eq(writes(),count,'Receipt prevents replay after combat changes');eq(actorData.system.attributes.hp.value,3);
reset();command=commandFor([op('Actor',actor.id,[set('system.attributes.hp.max',80)]),op('Item',itemId,[set('name','Morso vampirico')])]);actor.items.get(itemId).source.name='Concurrent';count=writes();result=await apply(command);eq(result.status,'conflict');eq(writes(),count,'All operations preflight before first write');eq(actorData.system.attributes.hp.max,60);
reset();command=commandFor([op('Actor',actor.id,[set('system.attributes.hp.max',80)]),op('Item',itemId,[set('name','Morso vampirico')])]);command.document.operations[0].patches[0].value=-1;count=writes();result=await apply(command);eq(result.status,'failed');eq(writes(),count,'Detached Actor rejects invalid source without writes');
reset();command=commandFor([op('Actor',actor.id,[set('system.attributes.hp.max',80)]),op('Item',itemId,[set('name','Morso vampirico')])]);h.failOrdinary();result=await apply(command);eq(result.status,'failed');eq(actorData.system.attributes.hp.max,60,'A later Item failure rolls back earlier Actor edits');eq(actor.items.get(itemId).name,'Morso');eq(actorData.flags.other,{keep:'preserve'});
reset();command=commandFor([op('Actor',actor.id,[set('system.attributes.hp.max',80)]),op('Item','new-item',[set('system.description.value','Nuova capacità')],{operation:'create',itemType:'feat',name:'Onda oscura'})]);result=await apply(command);eq(result.status,'applied',result.error);eq(actor.items.size,2);const created=command.document.operations.find(value=>value.operation==='create');ok(actor.items.has(created.target.id));count=writes();eq((await apply(command)).status,'applied');eq(writes(),count);
reset();command=commandFor([op('Item','new-item',[],{operation:'create',itemType:'feat',name:'Onda oscura'}),op('Item',itemId,[set('name','Changed')])]);h.failOrdinary();result=await apply(command);eq(result.status,'failed');eq(actor.items.size,1,'Only newly created Item removed after failure');eq(actor.items.get(itemId).name,'Morso');
reset();command=commandFor([op('Actor',actor.id,[set('system.attributes.hp.max',80)]),op('Item',itemId,[],{operation:'delete'})]);failDelete=true;result=await apply(command);eq(result.status,'failed');eq(actorData.system.attributes.hp.max,60);eq(actor.items.size,1);
reset();command=commandFor([op('Actor',actor.id,[set('system.attributes.hp.max',80)]),op('Item',itemId,[],{operation:'delete'})]);failReceipt=true;result=await apply(command);eq(result.status,'failed');eq(actorData.system.attributes.hp.max,60);eq(actor.items.get(itemId).toJSON(),editAbilityItem,'Deleted document restored with its IDs and hidden flags when final receipt fails');
reset();command=commandFor([op('ActiveEffect','new-effect',[set('statuses',['prone'])],{operation:'create',name:'Prono'})]);result=await apply(command);eq(result.status,'applied',result.error);eq(actor.effects.size,1);eq([...actor.effects.values()][0].source.statuses,['prone']);
reset();command=commandFor([op('Actor',actor.id,[set('system.attributes.hp.max',80)])]);command.campaignId='other';count=writes();eq((await apply(command)).status,'failed');eq(writes(),count,'Other campaigns cannot apply the pilot contract');

reset();actor.items.get(itemId).source.flags['khuzoe-automations']={npcRules:{version:999,activities:{}}};command=commandFor([op('Item',itemId,[set('name','Nome con automazione conservata')])]);result=await apply(command);eq(result.status,'applied',result.error);eq(actor.items.get(itemId).source.flags['khuzoe-automations'].npcRules,{version:999,activities:{}},'A title change never recompiles or rewrites an unrelated unsupported preset');
// Previously confirmed commands may still use a name-derived MIDI identifier.
// The receiving module preserves its destination, including a group rollback.
const linkedId='CureWounds000001',linkedPath=`system.activities.${attackId}.midiProperties.triggeredActivityId`;
const linkedCommand=()=>{reset();const source=actor.items.get(itemId).source;source.system.activities[linkedId]={...nativeActivityTemplate('utility','Cure Wounds'),_id:linkedId};source.system.activities[attackId].midiProperties={...source.system.activities[attackId].midiProperties,triggeredActivityId:'cure-wounds'};const queued=commandFor([op('Item',itemId,[set(`system.activities.${linkedId}.name`,'Cura Ferite')])]);queued.document.operations[0].patches=queued.document.operations[0].patches.filter(p=>p.path!==linkedPath);return queued;};
command=linkedCommand();result=await apply(command);eq(result.status,'applied',result.error);eq(actor.items.get(itemId).source.system.activities[attackId].midiProperties.triggeredActivityId,linkedId);eq(actor.items.get(itemId).source.system.activities[linkedId].name,'Cura Ferite');
command=linkedCommand();failReceipt=true;result=await apply(command);eq(result.status,'failed');eq(actor.items.get(itemId).source.system.activities[attackId].midiProperties.triggeredActivityId,'cure-wounds');eq(actor.items.get(itemId).source.system.activities[linkedId].name,'Cure Wounds','Rollback restores the destination name and its original identifier together');
command=linkedCommand();actor.items.get(itemId).source.system.activities[linkedId].name='Concurrent cure';count=writes();result=await apply(command);eq(result.status,'conflict');eq(writes(),count,'The receiving compatibility adapter retains the original conflict baseline');
// The audited race: another module changes damage after preflight but before
// the Item write. A later receipt failure must never restore that old damage.
const activityId=Object.keys(editAbilityItem.system.activities)[0],create=actor.createEmbeddedDocuments.bind(actor),update=actor.update.bind(actor);
reset();command=commandFor([op('Item',itemId,[set(`system.activities.${activityId}.attack.bonus`,'12')]),op('Item','audit-new',[],{operation:'create',itemType:'feat',name:'Audit'})]);
let injected=false;actor.createEmbeddedDocuments=async(...args)=>{const saved=await create(...args);if(!injected){injected=true;actor.items.get(itemId).source.system.activities[activityId].damage.parts[0].number=99;}return saved;};
failReceipt=true;result=await apply(command);eq(result.status,'failed');eq(actor.items.get(itemId).source.system.activities[activityId].damage.parts[0].number,99,'Concurrent damage survives a group rollback');eq(actor.items.get(itemId).source.system.activities[activityId].attack.bonus,editAbilityItem.system.activities[activityId].attack.bonus,result.error);eq(actor.items.size,1);eq(actorData.flags['cripta-wiki-sync'].nativeSheetJournal,null);
actor.createEmbeddedDocuments=create;
reset();command=commandFor([op('Item',itemId,[set(`system.activities.${activityId}.attack.bonus`,'12')])]);
actor.update=async(data,...rest)=>{if(Object.hasOwn(data,'flags.cripta-wiki-sync.nativeSheetReceipts'))actor.items.get(itemId).source.system.activities[activityId].damage.parts[0].number=77;return update(data,...rest);};
failReceipt=true;result=await apply(command);eq(result.status,'failed');eq(actor.items.get(itemId).source.system.activities[activityId].damage.parts[0].number,77,'Concurrent damage after the write also survives rollback');actor.update=update;
// Simulate a restarted process by keeping only the persisted journal and world.
reset();command=commandFor([op('Item',itemId,[set(`system.activities.${activityId}.attack.bonus`,'12')])]);
const beforeRestart=actor.items.get(itemId).toJSON(),expected=clone(beforeRestart);expected.system.activities[activityId].attack.bonus='12';
actor.items.get(itemId).source=clone(expected);actor.items.get(itemId).source.system.activities[activityId].damage.parts[0].number=66;
actorData.flags['cripta-wiki-sync']={nativeSheetJournal:{version:1,commandId:command.id,phase:'applying',entries:[{operation:'update',target:{type:'Item',id:itemId},before:beforeRestart,expectedAfter:expected,completed:true}]}};
result=await apply(command);eq(result.status,'applied',result.error);eq(actor.items.get(itemId).source.system.activities[activityId].damage.parts[0].number,66,'Recovery after restart preserves unrelated current data');eq(actorData.flags['cripta-wiki-sync'].nativeSheetJournal,null);
count=writes();eq((await apply(command)).status,'applied');eq(writes(),count,'A recovered receipt prevents later replay');
reset();command=commandFor([op('Item',itemId,[set(`system.activities.${activityId}.attack.bonus`,'12')])]);
actor.update=async(data,...rest)=>{if(Object.hasOwn(data,'flags.cripta-wiki-sync.nativeSheetReceipts'))actor.items.get(itemId).source.system.activities[activityId].attack.bonus='15';return update(data,...rest);};
failReceipt=true;result=await apply(command);eq(result.status,'failed');ok(result.error.includes('Ripristino incompleto'));eq(actor.items.get(itemId).source.system.activities[activityId].attack.bonus,'15','A conflicting concurrent value is retained for review');ok(actorData.flags['cripta-wiki-sync'].nativeSheetJournal.entries.length>0,'Incomplete recovery keeps its journal');actor.update=update;
reset();command=commandFor([op('Item',itemId,[set('name','Concurrent requests')])]);const results=await Promise.all([apply(command),apply(command)]);eq(results.map(value=>value.status),['applied','applied']);eq(actorData.flags['cripta-wiki-sync'].nativeSheetReceipts.filter(id=>id===command.id).length,1,'Concurrent replay is serialized per Actor');
// A receipt is a durable commit even when a post-update hook throws. A stale
// cleanup journal must also never undo that commit on a different next request.
reset();command=commandFor([op('Item',itemId,[set('name','Committed before hook error')])]);
actor.update=async(data,...rest)=>{await update(data,...rest);if(Object.hasOwn(data,'flags.cripta-wiki-sync.nativeSheetReceipts'))throw new Error('Post-commit hook failed');};
result=await apply(command);eq(result.status,'applied',result.error);eq(actor.items.get(itemId).name,'Committed before hook error');ok(actorData.flags['cripta-wiki-sync'].nativeSheetReceipts.includes(command.id));eq(actorData.flags['cripta-wiki-sync'].nativeSheetJournal,null);actor.update=update;
reset();command=commandFor([op('Item',itemId,[set('name','Committed with stale journal')])]);let failCleanup=true;
actor.update=async(data,...rest)=>{if(failCleanup&&Object.hasOwn(data,'flags.cripta-wiki-sync.nativeSheetJournal')&&data['flags.cripta-wiki-sync.nativeSheetJournal']===null){failCleanup=false;throw new Error('Cleanup failed');}return update(data,...rest);};
result=await apply(command);eq(result.status,'applied',result.error);ok(actorData.flags['cripta-wiki-sync'].nativeSheetJournal);actor.update=update;
const nextCommand=commandFor([op('Actor',actor.id,[set('system.attributes.hp.max',90)])]);result=await apply(nextCommand);eq(result.status,'applied',result.error);eq(actor.items.get(itemId).name,'Committed with stale journal','The next command never undoes a completed previous group');eq(actorData.system.attributes.hp.max,90);eq(actorData.flags['cripta-wiki-sync'].nativeSheetJournal,null);
// Exercise the installed D&D5e createActivity implementation, including its
// insertion sort, rather than the old test double that copied input verbatim.
const systemSource=await readFile(`${process.env.FOUNDRY_DATA_PATH||'C:/Program Files/Foundry DEV TEST/FoundryVTT-WindowsPortable-14.367/Data'}/systems/dnd5e/dnd5e.mjs`,'utf8');
const mechanicsSource=async path=>(await readFile(new URL(path,import.meta.url),'utf8')).replaceAll('\r\n','\n');
eq(await mechanicsSource('../integrations/cripta-wiki-sync/npc-item-mechanics.mjs'),await mechanicsSource('../assets/js/shared/npc-item-mechanics.mjs'),'Foundry and the sheet compiler use the same mechanics contract');
const methodStart=systemSource.indexOf('  async createActivity(type, data={}, { renderSheet=true }={}) {'),methodEnd=systemSource.indexOf('  /* -------------------------------------------- */',methodStart);
ok(methodStart>=0&&methodEnd>methodStart,'Installed D&D5e activity implementation found');
const realCreate=new Function('CONFIG','CONST','foundry','return '+systemSource.slice(methodStart,methodEnd).trim().replace(/^async createActivity/,'async function'))(sandbox.CONFIG,{SORT_INTEGER_DENSITY:100000},globalThis.foundry);
const originalActivityCreate=Item.prototype.createActivity,Activity=sandbox.CONFIG.DND5E.activityTypes.utility.documentClass;
Activity.prototype._preCreate=()=>{};Object.defineProperty(Activity.prototype,'sort',{get(){return this.source.sort||0;},configurable:true});Collection.prototype.map=function(fn){return Array.from(this.values()).map(fn);};Item.prototype.createActivity=realCreate;
reset();for(const activity of Object.values(actor.items.get(itemId).source.system.activities))activity.sort??=0;command=commandFor([op('Item',itemId,[set('system.activities.audit-sort',{_id:'audit-sort',type:'utility',name:'Audit sort',sort:0,effects:[]})])]);result=await apply(command);eq(result.status,'applied',result.error);
const sorted=Object.values(actor.items.get(itemId).source.system.activities).find(activity=>activity.name==='Audit sort');ok(sorted.sort>0,'Actual D&D5e insertion order does not create a false persistence failure');Item.prototype.createActivity=originalActivityCreate;
// Use the installed Foundry fields and the actual D&D5e language schema. The
// old clone-only Actor mock could never expose the discarded numeric range.
const appRoot=process.env.FOUNDRY_APP_PATH||'C:/Program Files/Foundry DEV TEST/FoundryVTT-WindowsPortable-14.367/App/resources/app';
const fields=await import(pathToFileURL(`${appRoot}/common/data/fields.mjs`)),helpers=await import(pathToFileURL(`${appRoot}/common/utils/helpers.mjs`));
await import(pathToFileURL(`${appRoot}/common/primitives/array.mjs`));
const originalFoundryUtils=globalThis.foundry.utils;globalThis.foundry.utils={...originalFoundryUtils,...helpers};
const extractClass=name=>{const start=systemSource.indexOf(`class ${name} `),end=systemSource.indexOf('\n}',start);assert.ok(start>=0&&end>start);return systemSource.slice(start,end+2);};
{
 const expr=extractClass('WeaponData').match(/range: (new SchemaField\$\w+\(\{[\s\S]*?\n      \}\))/)?.[1];ok(expr,'Installed weapon range schema');
 const range=new Function('SchemaField','NumberField','StringField','defaultUnits','return '+expr.replace(/(SchemaField|NumberField|StringField)\$\w+/g,'$1'))(fields.SchemaField,fields.NumberField,fields.StringField,()=> 'ft');
 const requested={value:'',long:'',reach:5,units:'ft'},expected={value:null,long:null,reach:5,units:'ft'};
 eq(range.clean(clone(requested)),expected);
 eq(nativePatchMissingPaths({system:{range:expected}},{op:'set',path:'system.range',value:requested}),['system.range.value','system.range.long']);
 const ordinaryItem=globalThis.CONFIG.Item.documentClass,ordinaryCreate=actor.createEmbeddedDocuments;
 const cleaned=data=>{const next=clone(data);if(next.type==='weapon'&&next.system.range)next.system.range=range.clean(next.system.range);return next;};
 globalThis.CONFIG.Item.documentClass=class extends Item {constructor(data,options){super(cleaned(data),options);}};
 let discardReach=false;
 actor.createEmbeddedDocuments=async function(type,docs,...rest){const saved=await ordinaryCreate.call(this,type,docs.map(cleaned),...rest);if(discardReach)for(const item of saved)if(item.source.system.range)item.source.system.range.reach=null;return saved;};
 try{
  reset();command=commandFor([op('Actor',actor.id,[set('system.attributes.hp.max',80)]),op('Item','mazza',[set('system.range',requested)],{operation:'create',itemType:'weapon',name:'Mazza del cappellano'})]);
  const weapon=command.document.operations.find(op=>op.operation==='create');
  eq(weapon.document.system.range,expected);
  weapon.document.system.range=clone(requested);result=await apply(command);eq(result.status,'applied',result.error);
  eq(actor.items.get(weapon.target.id).toJSON().system.range,expected);eq(weapon.document.system.range,requested,'Archived request remains intact');
  reset();discardReach=true;result=await apply(command);eq(result.status,'failed');ok(result.error.includes('system.range.reach'));eq(actor.items.has(weapon.target.id),false);eq(actorData.system.attributes.hp.max,60);
 }finally{globalThis.CONFIG.Item.documentClass=ordinaryItem;actor.createEmbeddedDocuments=ordinaryCreate;reset();}
}
{
 const RangeField=new Function('foundry','SchemaField$X','StringField$1g',extractClass('FormulaField')+'\n'+extractClass('RangeField')+';return RangeField;')({data:{fields},utils:helpers},fields.SchemaField,fields.StringField);
 const field=new RangeField({override:new fields.BooleanField()});
 eq(field.fields.value.options.deterministic,true);eq(field.fields.units.initial,'self');
 reset();const activity=nativeActivityTemplate('utility','Passo personale');activity.range={value:'',units:'self',override:true};
 command=commandFor([op('Actor',actor.id,[set('system.attributes.hp.max',80)]),op('Item','passo',[set('system.activities.passo',activity)],{operation:'create',itemType:'feat',name:'Passo personale'})]);
 const created=command.document.operations.find(op=>op.operation==='create'),requested=Object.values(created.document.system.activities)[0].range;
 requested.value='self';
 const conflicting=clone(command);Object.values(conflicting.document.operations.find(op=>op.operation==='create').document.system.activities)[0].range.units='ft';
 count=writes();result=await apply(conflicting);eq(result.status,'failed');ok(result.error.includes('Passo personale')&&result.error.includes('ft'));eq(writes(),count);
 result=await apply(command);eq(result.status,'applied',result.error);
 const actual=Object.values(actor.items.get(created.target.id).toJSON().system.activities)[0].range;
 eq(actual,{value:'',units:'self',override:true});eq(field.validate(field.clean(clone(actual))),undefined);
 eq(actorData.system.attributes.hp.max,80);eq(requested.value,'self','The receiver repairs a detached copy of the old command');reset();
}
const MappingField=new Function('foundry','DataField$1',`${extractClass('MappingField')};return MappingField;`)({data:{fields},utils:helpers},fields.DataField);
const SimpleTraitField=new Function('SchemaField$D','SetField$t','StringField$V',`${extractClass('SimpleTraitField')};return SimpleTraitField;`)(fields.SchemaField,fields.SetField,fields.StringField);
const languageExpression=systemSource.match(/languages: (new SimpleTraitField\(\{[\s\S]*?\}, \{ label: "DND5E.Languages" \}\))/)?.[1];ok(languageExpression,'Installed D&D5e language schema found');
const languageSchema=new Function('SimpleTraitField','MappingField','SchemaField$C','StringField$T','NumberField$v','defaultUnits',`return ${languageExpression};`)(SimpleTraitField,MappingField,fields.SchemaField,fields.StringField,fields.NumberField,()=> 'ft');
eq(languageSchema.clean({value:[],custom:'',communication:{telepathy:120}}).communication.telepathy,{units:'ft',value:null},'Real schema discards the malformed numeric communication range');
eq(nativePatchMissingPaths({system:{traits:{languages:languageSchema.clean({value:[],custom:'',communication:{telepathy:120}})}}},{path:'system.traits.languages',op:'set',value:{value:[],custom:'',communication:{telepathy:{value:120,units:'ft'}}}}),['system.traits.languages.communication.telepathy.value'],'A parent patch reports the exact discarded nested field without dumping its content');
actorSchemaClean=data=>{if(data.system.traits?.languages)data.system.traits.languages=languageSchema.clean(data.system.traits.languages);};
reset();actorData.system.attributes.movement={walk:'30',units:'ft'};actorData.system.traits={languages:{value:[],custom:'',communication:{}}};
command=commandFor([op('Actor',actor.id,[set('system.traits.languages.communication.telepathy',120)]),op('Item',itemId,[set('name','Unchanged on schema failure')])]);
const rangePatch=command.document.operations[0].patches.find(p=>p.path==='system.traits.languages.communication.telepathy');eq(rangePatch.value,{value:120,units:'ft'});
const malformed=clone(command);malformed.document.operations[0].patches.find(p=>p.path===rangePatch.path).value='120';count=writes();result=await apply(malformed);eq(result.status,'failed');ok(result.error.includes(rangePatch.path),'Schema failure identifies the exact field instead of a generic document error');eq(writes(),count,'No writes occur for a field discarded by the real schema');eq(actor.items.get(itemId).name,'Morso');
const legacyRange=clone(command);legacyRange.document.operations[0].patches.find(p=>p.path===rangePatch.path).value=120;result=await apply(legacyRange);eq(result.status,'applied',result.error);eq(actorData.system.traits.languages.communication.telepathy,{value:120,units:'ft'},'A previously confirmed numeric distance survives through the compatibility adapter');eq(actor.items.get(itemId).name,'Unchanged on schema failure');actorSchemaClean=()=>{};globalThis.foundry.utils=originalFoundryUtils;
// Foundry v14 owns constructor input and cleans it with copy:false. A clone-only
// test double missed both false losses from undefined defaults and real losses
// hidden by pruning the object used as the requested baseline.
const {default:DataModel}=await import(pathToFileURL(`${appRoot}/common/abstract/data.mjs`));
const {default:Document}=await import(pathToFileURL(`${appRoot}/common/abstract/document.mjs`));
const previousAbstract=globalThis.foundry.abstract;globalThis.foundry.abstract={...previousAbstract,DataModel,Document};globalThis.foundry.utils={...originalFoundryUtils,...helpers};
{
 const {normalizeNpcItemMechanics}=await import('../integrations/cripta-wiki-sync/npc-item-mechanics.mjs');
 const legacyMigration=extractClass('SpellData').match(/static #migratePreparation\(source\) \{([\s\S]*?)\n  \}/)?.[1];
 ok(legacyMigration,'Preparation migration is available in installed D&D5e');
 const migrate=new Function('source',legacyMigration);
 for(const preparation of [{mode:'prepared'},{mode:'innate',prepared:true},{mode:'atwill',prepared:false},{mode:'always'}]){
  const system={preparation},expected=clone(system);migrate(expected);
  normalizeNpcItemMechanics({name:'Scudo',type:'spell',system});eq(system,expected);
 }
 const AppliedEffectField=new Function('SchemaField$U','DocumentIdField$e','NumberField$L',extractClass('AppliedEffectField')+';return AppliedEffectField;')(fields.SchemaField,fields.DocumentIdField,fields.NumberField);
 const link={_id:'Effect1234567890',onSave:false},plain=new AppliedEffectField(),save=new AppliedEffectField({onSave:new fields.BooleanField()});
 eq(Object.hasOwn(plain.clean(clone(link)),'onSave'),false);
 eq(save.clean(clone(link)).onSave,false);
 const act={type:'utility',effects:[clone(link)]},system={activities:{activation:act}};
 normalizeNpcItemMechanics({name:'Scudo',type:'spell',system});
 eq(nativePatchMissingPaths({link:plain.clean(clone(act.effects[0]))},{path:'link',op:'set',value:act.effects[0]}),[]);
}
{
 // Use the damage schema and field constructors from this D&D5e installation.
 // Only the surrounding Actor and the database writes are simulated.
 const bindings={foundry:{abstract:{DataModel},data:{fields},utils:helpers},NumberField$s:fields.NumberField,BooleanField$y:fields.BooleanField,SchemaField$z:fields.SchemaField,SetField$q:fields.SetField,StringField$Q:fields.StringField};
 const definitions=['FormulaField','DamageData','EmbeddedDataField5e','DamageField'].map(extractClass).join('\n');
 const DamageField=new Function(...Object.keys(bindings),definitions+';return DamageField;')(...Object.values(bindings));
 const damageSchema=type=>{
  const expr=extractClass(type).match(/damage: (new SchemaField\$\w+\(\{[\s\S]*?\n      \}\))/)?.[1];ok(expr,type+' has an installed damage schema');
  return new Function('SchemaField','BooleanField','DamageField','return '+expr.replace(/(BooleanField|SchemaField)\$\w+/g,'$1'))(fields.SchemaField,fields.BooleanField,DamageField);
 };
 const weapon=damageSchema('WeaponData'),consumable=damageSchema('ConsumableData');
 const expected={number:2,denomination:8,bonus:'4',types:['bludgeoning']};
 const malformed={base:'2d8 + 4',types:['bludgeoning']};
 const changes=op('Item','pugno',[set('system.damage',malformed)],{operation:'create',itemType:'weapon',name:'Pugno di basalto'});
 const lost=nativePatchMissingPaths({system:{damage:weapon.clean(clone(malformed))}},{path:'system',op:'set',value:{damage:malformed}});
 eq(lost,['system.damage.base','system.damage.types'],'Exact reported preflight paths with the installed schema');
 for(const schema of [weapon,consumable])eq(nativePatchMissingPaths({system:{damage:schema.clean({base:clone(expected)})}},{path:'system.damage.base',op:'set',value:expected}),[]);
 const ordinaryItem=globalThis.CONFIG.Item.documentClass,ordinaryCreate=actor.createEmbeddedDocuments;
 const cleanDamage=data=>{const copy=clone(data);if(copy.type==='weapon'&&copy.system.damage)copy.system.damage=weapon.clean(copy.system.damage);return copy;};
 globalThis.CONFIG.Item.documentClass=class extends Item{constructor(data,options){super(cleanDamage(data),options);}};
 let dropType=false;
 actor.createEmbeddedDocuments=async function(type,docs,...args){
  const saved=await ordinaryCreate.call(this,type,docs.map(cleanDamage),...args);
  if(dropType)for(const item of saved)if(item.source.system.damage)item.source.system.damage.base.types=[];
  return saved;
 };
 try{
  reset();command=commandFor([op('Actor',actor.id,[set('system.attributes.hp.max',80)]),changes]);const createOp=command.document.operations.find(o=>o.operation==='create');
  eq(createOp.document.system.damage,{base:expected});createOp.document.system.damage=clone(malformed);
  result=await apply(command);eq(result.status,'applied',result.error);eq(actor.items.get(createOp.target.id).source.system.damage.base.types,expected.types);eq(actorData.system.attributes.hp.max,80);eq(createOp.document.system.damage,malformed);
  reset();command=commandFor([changes]);command.document.operations[0].document.system.damage={base:expected,types:['fire']};
  count=writes();result=await apply(command);eq(result.status,'failed');ok(result.error.includes('base.types'));eq(writes(),count,'A contradictory old command is rejected before any write');
  reset();dropType=true;command=commandFor([op('Item','altro',[],{operation:'create',itemType:'feat',name:'Altro tratto'}),changes]);
  result=await apply(command);eq(result.status,'failed');ok(result.error.includes('base.types'));eq(actor.items.size,1,'Actual loss rolls back the spear and the previously created feature');
 }finally{actor.createEmbeddedDocuments=ordinaryCreate;globalThis.CONFIG.Item.documentClass=ordinaryItem;reset();}
}
ok(systemSource.includes('cover: new NumberField$7({ min: 0, max: 1 })'),'The optional cover field comes from the installed FeatData schema');
class OwnedItemData extends DataModel{
 static defineSchema(){return{_id:new fields.StringField(),name:new fields.StringField(),type:new fields.StringField(),img:new fields.StringField(),flags:new fields.ObjectField(),effects:new fields.ArrayField(new fields.ObjectField()),system:new fields.SchemaField({
  description:new fields.SchemaField({value:new fields.HTMLField({required:true,nullable:true}),chat:new fields.HTMLField({required:true,nullable:true})}),activities:new fields.ObjectField(),
  uses:new fields.SchemaField({spent:new fields.NumberField({initial:0,min:0,integer:true}),max:new fields.StringField(),recovery:new fields.ArrayField(new fields.ObjectField())}),
  type:new fields.SchemaField({value:new fields.StringField(),subtype:new fields.StringField()}),cover:new fields.NumberField({min:0,max:1})
 })};}
}
const trait={_id:'ManualTrait00001',name:'Passaggio Incorporeo',type:'feat',system:{description:{value:'<p>La creatura attraversa gli oggetti come terreno difficile.</p>'},activities:{},uses:{spent:0,max:'',recovery:[]},type:{value:'monster',subtype:''}},flags:{},effects:[]};
const owned=clone(trait),ownedOriginal=clone(owned),ownedSaved=JSON.parse(JSON.stringify(new OwnedItemData(owned,{strict:true}).toJSON()));
ok(Object.hasOwn(owned.system,'cover'));eq(owned.system.cover,undefined);eq(nativeValuePreserved(ownedSaved.system,owned.system),false,'The exact old comparison fails after the real constructor adds an undefined default');eq(nativeValuePreserved(ownedSaved.system,ownedOriginal.system),true,'The original requested trait was actually retained');
class OwnedItem extends Item{constructor(data,opts){super(new OwnedItemData(data,{strict:true}).toJSON(),opts);}}
const creationApi=actor.createEmbeddedDocuments.bind(actor),configuredItem=globalThis.CONFIG.Item.documentClass;
globalThis.CONFIG.Item.documentClass=OwnedItem;
let discardCreatedDescription=false;
actor.createEmbeddedDocuments=async(type,documents,...args)=>{const result=await creationApi(type,type==='Item'?documents.map(data=>new OwnedItemData(data,{strict:true}).toJSON()):documents,...args);if(discardCreatedDescription&&type==='Item')for(const document of result)document.source.system.description.value='Lost after creation';return result;};
reset();command=commandFor([op('Item','incorporeal',[set('system.description.value',trait.system.description.value)],{operation:'create',itemType:'feat',name:trait.name})]);const unmodifiedCommand=clone(command);result=await apply(command);eq(result.status,'applied',result.error);eq(command,unmodifiedCommand,'Construction and embedded creation never rewrite the queued reviewed source');const createdTrait=actor.items.get(command.document.operations[0].target.id).toJSON();eq(createdTrait.system.description.value,trait.system.description.value);eq(createdTrait.system.activities,{});eq(createdTrait.system.uses.max,'');
reset();command=commandFor([op('Item','incorporeal',[],{operation:'create',itemType:'feat',name:trait.name})]);command.document.operations[0].document.system.uses.unrecognized=1;const invalidCreation=clone(command);count=writes();result=await apply(command);eq(result.status,'failed');ok(result.error.includes('system.uses.unrecognized'),result.error);eq(writes(),count,'A genuinely pruned field is rejected before all writes');eq(command,invalidCreation,'Even rejected constructor input remains intact');
reset();command=commandFor([op('Item','incorporeal',[set('system.description.value',trait.system.description.value)],{operation:'create',itemType:'feat',name:trait.name})]);discardCreatedDescription=true;result=await apply(command);eq(result.status,'failed');ok(result.error.includes('system.description.value'),result.error);eq(actor.items.size,1,'Readback loss removes only the new trait');eq(actor.items.get(itemId).toJSON(),editAbilityItem);discardCreatedDescription=false;
reset();const generatedTrait={...clone(trait),flags:{'cripta-wiki-sync':{transferId:'owned-source-trait'}}},generatedCommand={nativeAbilityVersion:1,campaignId:'cripta-di-sangue',target:{transferId:'owned-source-trait'}},originalGenerated=clone(generatedTrait);
result=await createVerifiedNpcAbility(actor,generatedCommand,generatedTrait);eq(result.status,'applied',result.error);eq(generatedTrait,originalGenerated,'The separate native ability creator also isolates construction and creation input');eq(actor.items.get(trait._id).source.system.description.value,trait.system.description.value);
reset();const malformedGenerated=clone(generatedTrait);malformedGenerated.system.uses.unrecognized=1;count=writes();result=await createVerifiedNpcAbility(actor,generatedCommand,malformedGenerated);eq(result.status,'failed');ok(result.error.includes('system.uses.unrecognized'),result.error);eq(writes(),count);ok(Object.hasOwn(malformedGenerated.system.uses,'unrecognized'));
actor.createEmbeddedDocuments=creationApi;globalThis.CONFIG.Item.documentClass=configuredItem;globalThis.foundry.abstract=previousAbstract;globalThis.foundry.utils=originalFoundryUtils;
reset();
globalThis.CONFIG.Item.documentClass=class extends Item {
 constructor(data,options){super(data,options);for(const activity of Object.values(this.source.system.activities||{}))if(activity.range)delete activity.range.long;}
};
const thrown=nativeActivityTemplate('attack','Lancio');thrown._id='lancio';thrown.range={value:'30',long:120,units:'ft',override:true};
command=commandFor([op('Item','giavellotto',[set('system.activities.lancio',thrown),set('system.properties',['thr']),set('system.range.reach',5)],{operation:'create',itemType:'weapon',name:'Giavellotto'})]);
const legacyJavelin=clone(command),javelin=legacyJavelin.document.operations[0].document;
Object.values(javelin.system.activities)[0].range.long=120;
count=writes();result=await apply(legacyJavelin);eq(result.status,'failed');ok(result.error.includes('range.long'),result.error);eq(writes(),count);
result=await apply(command);eq(result.status,'applied',result.error);
eq(actor.items.get(javelin._id).toJSON().system.range,{value:30,long:120,units:'ft',reach:5});
globalThis.CONFIG.Item.documentClass=configuredItem;
// Use the installed D&D5e preCreateGear hook, which runs only during creation.
const gearMethod=systemSource.match(/\n  preCreateGear\(data, options, user\) \{[\s\S]*?\n  \}/)?.[0];
ok(gearMethod,'Installed D&D5e gear hook found');
const preCreateGear=new Function(`return ({${gearMethod}}).preCreateGear`)();
let changeProperties=values=>values;
actor.createEmbeddedDocuments=async(type,documents,options)=>{
 const created=await creationApi(type,documents,options);
 for(const item of created){
  preCreateGear.call({toObject:()=>clone(item.source.system),type:item.source.system.type,parent:{actor:{system:{isNPC:true}}},
   updateSource:({properties})=>{item.source.system.properties=changeProperties(properties);}});
 }
 return created;
};
const lanceCommand=(properties,subtype='martialM')=>commandFor([op('Item','lancia',[set('system.type.value',subtype),set('system.properties',properties)],{operation:'create',itemType:'weapon',name:'Lancia di sbarramento'})]);
reset();command=lanceCommand(['rch','two']);result=await apply(command);eq(result.status,'applied',result.error);
const lanceId=command.document.operations[0].target.id;
eq(actor.items.get(lanceId).source.system.properties,['rch','two','gear']);
eq(command.document.operations[0].document.system.properties,['rch','two'],'The requested properties are not mutated');
count=writes();eq((await apply(command)).status,'applied');eq(writes(),count,'Replaying the group does not duplicate the spear');
for(const change of [values=>values.filter(value=>value!=='rch'),values=>[...values,'mgc']]){
 reset();changeProperties=change;result=await apply(lanceCommand(['rch','two']));eq(result.status,'failed');ok(result.error.includes('system.properties'));eq(actor.items.size,1,'A real property mismatch still rolls back');
}
reset();changeProperties=values=>[...values,'gear'];result=await apply(lanceCommand(['rch'],'natural'));eq(result.status,'failed','Natural weapons do not gain the gear default');
actor.createEmbeddedDocuments=creationApi;
reset();
const statOptions={...options,mode:'statblock',capabilities:{...capabilities,legendaryUse:1}},statRaw=actor.toJSON(),statSource=npcSheetAiSource(statRaw,statOptions);
const statDraft=compileNpcSheetProposal({summary:'Morso',balance:'',assumptions:[],unsupported:[],coverage:[{targetId:itemId,manualRules:[]}],
 operations:[op('Item',itemId,[{activityAttackRoll:{activity:attackId,bonus:9,kind:'melee',classification:'weapon'}},{legendaryUse:{activity:attackId,cost:2}}])]},statSource,statOptions);
const statCommand=sheetCommand(npcSheetCommandPlan(statDraft,statSource,statRaw,statOptions));
result=await apply(statCommand);eq(result.status,'applied',result.error);eq(actor.items.size,1);
eq(actor.items.get(itemId).source.flags['cripta-wiki-sync'],{transferId:'keep',legendaryUse:{activityId:attackId,cost:2}});
eq(actor.items.get(itemId).source.system.activities[attackId].activation.type,'action');eq(actor.items.get(itemId).source.system.activities[attackId].attack.bonus,'9');
{
 reset();
 const mode={...options,capabilities:{...capabilities,npcCatalog:4}}, raw=actor.toJSON(), source=npcSheetAiSource(raw,mode);
 const activity=nativeActivityTemplate("save","Doratura");activity.save={ability:["wis"],dc:{calculation:"",formula:"17"}};
 const blocks={mode:"append",rules:[{activity:"gold",event:"failedSave",when:"always",compare:"",target:"target",action:"progressCurse",kind:"restrained",amount:"petrified",cap:0,rounds:0,once:false,ask:false}]};
 const draft=compileNpcSheetProposal({summary:"Oro",balance:"",assumptions:[],unsupported:[],operations:[op("Item","moneta",[set("system.activities.gold",activity)],{operation:"create",itemType:"feat",name:"Doratura",blocks})]},source,mode);
 const change=sheetCommand(npcSheetCommandPlan(draft,source,raw,mode));change.nativePermissions.npcCatalog=4;
 const engine=globalThis.game.modules.get("khuzoe-automations");
 engine.active=true;engine.api.composition={version:1,native:true,catalog:4};
 const applied=await apply(change);eq(applied.status,"applied",applied.error);
 const item=actor.items.get(change.document.operations[0].target.id).source;
 const id=Object.keys(item.system.activities)[0];eq(id.length,16);
 eq(item.flags["khuzoe-automations"].composition.rules[0].activity,id);
 eq(item.system.activities[id].save.dc.formula,"17");
 delete engine.api.composition;delete engine.active;reset();
}
{
 reset();
 const mode={...options,mode:"automate",capabilities:{...capabilities,npcCatalog:4}}, raw=actor.toJSON(), source=npcSheetAiSource(raw,mode);
 const blocks={mode:"append",rules:[{activity:attackId,event:"hit",when:"always",compare:"",target:"target",action:"condition",kind:"poisoned",amount:"",cap:0,rounds:1,once:false,ask:false}]};
 const draft=compileNpcSheetProposal({summary:"Automatizza",balance:"",assumptions:[],unsupported:[],coverage:[{targetId:itemId,manualRules:[]}],operations:[op("Item",itemId,[],{blocks})]},source,mode);
 const change=sheetCommand(npcSheetCommandPlan(draft,source,raw,mode));change.nativePermissions.npcCatalog=4;
 const engine=globalThis.game.modules.get("khuzoe-automations");
 engine.active=true;engine.api.composition={version:1,native:true,catalog:4};
 const before=actor.items.get(itemId).toJSON();
 const applied=await apply(change);eq(applied.status,"applied",applied.error);
 const after=actor.items.get(itemId).toJSON();
 eq(after.flags["khuzoe-automations"].composition.rules[0].activity,attackId);
 eq(after.system,before.system);eq(after.effects,before.effects);
 eq(actor.items.size,1);const saved=writes();eq((await apply(change)).status,'applied');eq(writes(),saved);
 delete engine.api.composition;delete engine.active;reset();
}
console.log(`Whole NPC Foundry: ${checks} checks passed: all-document preflight, real constructor ownership/defaults/pruning, precise creation errors, stable IDs, receipts, conflicts and rollback. No world data written.`);
