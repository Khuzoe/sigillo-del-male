import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';
import {addCatalogActions, catalogMechanicsSource} from '../assets/js/shared/catalog-item-mechanics.mjs';
import {spark, venom, ward, focus} from './fixtures/catalog-item-mechanics.mjs';

const dataRoot = process.argv[2] || process.env.FOUNDRY_DATA_PATH;
if (!dataRoot) throw new Error('Indica la cartella Data di Foundry 14.');
const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const app = path.resolve(dataRoot, '../App/resources/app');
const systemDir = path.resolve(dataRoot, 'systems/dnd5e');
const {version, documentTypes} = JSON.parse(await readFile(path.join(systemDir, 'system.json'), 'utf8'));
const libs = ['jquery/dist/jquery.min.js','handlebars/dist/handlebars.min.js','handlebars-intl/dist/handlebars-intl.min.js',
    'pixi.js/dist/pixi.min.js','@pixi/particle-emitter/dist/particle-emitter.min.js','@pixi/graphics-smooth/dist/pixi-graphics-smooth.js',
    '@pixi/basis/dist/basis.min.js','socket.io/client-dist/socket.io.min.js','showdown/dist/showdown.min.js','spark-md5/spark-md5.min.js'];
const files = new Map(libs.map((file, i) => ['/lib' + i + '.js', path.join(app, 'node_modules', file)]));
for (const name of ['foundry','vendor']) files.set('/scripts/' + name + '.mjs', path.join(app, 'public/scripts', name + '.mjs'));
files.set('/dnd5e.mjs', path.join(systemDir, 'dnd5e.mjs'));
files.set('/midi-qol.mjs', path.join(dataRoot, 'modules/midi-qol/midi-qol.js'));
files.set('/catalog-focus.mjs', path.join(dataRoot, 'modules/cripta-wiki-sync/scripts/services/catalog-spell-focus.mjs'));
for (const name of ['config','settings','genie-vulnerability']) {
    files.set('/world/' + name + '.mjs', path.join(dataRoot, 'modules/khuzoe-dnd5e-extensions/scripts', name + '.mjs'));
}
const needle = JSON.parse(await readFile(new URL('../integrations/cripta-wiki-sync/items/ago-braci-vim.json', import.meta.url), 'utf8'));

function item(type, name, system, rules) {
    const source = catalogMechanicsSource({name, summary:'', properties:rules.map(([name, description, charges]) =>
        ({name, description, charges:charges || ''}))}, type, system);
    const entries = rules.map(([, , , action], i) => ({key:'property-' + i, action}));
    return {name, type, ...addCatalogActions({system}, source, {entries}, entries.map(row => row.key), true)};
}
const shield = item('equipment', 'Scudo', {type:{value:'shield'}, armor:{value:2}, identified:true}, [
    ['Protezione','Ottieni +2 alla CA.','',{kind:'armorBonus', bonus:2}],
    ['Favilla','Come azione infligge 1d4 danni da fuoco a una creatura.','2 usi per riposo breve',spark],
    ['Bagliore','TS Destrezza CD 14 o 1d4 danni da fuoco, dimezzati in caso di successo.','',
        {...spark,kind:'save', dc:14, ability:'dex', onSave:'half', resource:'none', cost:0, max:0, recovery:''}]
]);
const potion = item('consumable','Pozione',{type:{value:'potion'},quantity:2,identified:true}, [
    ['Un sorso','Bevi la pozione monouso come azione per recuperare 2d4+2 PF.','',
        {...spark,kind:'heal',formula:'2d4+2',rollType:'healing', target:'self',rangeUnit:'self',resource:'dose',max:0,recovery:''}]
]);
const weapon = item('weapon','Martello',{type:{value:'martialM'}, identified:true}, [
    ['Arma +1','Ottieni un bonus di +1 ai tiri per colpire e ai danni con il martello.','',{kind:'weaponBonus', bonus:1}],
    ['Favilla','Come azione infligge 1d4 danni da fuoco a una creatura.','2 usi per riposo breve',spark],
    ['Parola di comando','Come azione bonus puoi accendere le fiamme della testa del martello.','',
        {...spark,kind:'utility',activation:'bonus',formula:'',rollType:'',target:'',resource:'none',max:0,cost:0,recovery:''}]
]);
const charm = item('equipment','Talismano',{type:{value:'wondrous'}, identified:true},
    [venom, ward, focus].map(({name, text, action}) => [name, text, '', action]));
const effectIcons = charm.effects.map((_, i) => 'https://example.test/media/campaigns/test/items/effetto-' + i + '.webp');
for (const [i, effect] of charm.effects.entries()) effect.img = effectIcons[i];
const browser = await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH, headless:true});
try {
    const page = await browser.newPage();
    const scripts = [...files.keys()].filter(file => file.endsWith('.js')).map(src => '<script src="' + src + '"></script>').join('');
    await page.route('**/*', async route => {
        const {pathname} = new URL(route.request().url());
        if (files.has(pathname)) return route.fulfill({body:await readFile(files.get(pathname)), contentType:'text/javascript'});
        if (pathname === '/') return route.fulfill({body:'<!doctype html><script>const ROUTE_PREFIX="", MESSAGES=null, SIGNED_EULA=false;</script>' + scripts, contentType:'text/html'});
        return route.fulfill({status:404});
    });
    await page.goto('http://localhost:8789/');
    // Load the installed clients after DOMContentLoaded. Items, rolls and consumption run in memory.
    const result = await page.evaluate(async ({version, documentTypes, items, needle}) => {
        await import('/scripts/foundry.mjs');
        Hooks.onError = (_location, error) => { throw error; };
        const {DND5E, documents, dataModels, dice} = await import('/dnd5e.mjs');
        const model = {...documentTypes, ActiveEffect:{base:{}, ...documentTypes.ActiveEffect}};
        Object.assign(game, {version:'14.367', release:{version:'14.367', generation:14}, system:{id:'dnd5e',version,documentTypes:model},
            model, documentTypes:Object.fromEntries(Object.entries(model).map(([k, v]) => [k, Object.keys(v)])), world:{id:'test'}, user:{isGM:true,targets:new Set(),hasPermission:()=>false},
            i18n:{localize:k=>k,format:k=>k,has:()=>false,lang:'it',getListFormatter:o=>new Intl.ListFormat('it',o),getNumberFormatter:o=>new Intl.NumberFormat('it',o)},
            time:{worldTime:0, calendar:new CONFIG.time.worldCalendarClass(CONFIG.time.worldCalendarConfig)}, combats:new Map(),
            modules:new Map([['cripta-wiki-sync',{}], ['midi-qol',{}]]), packs:new Map(), collections:new Map(),
            settings:{get:(_scope, key) => key === 'prototypeTokenOverrides' ? {base:{}} : false},
            compendiumArt:{applyArt:(_cls, source)=>source}});
        globalThis._loc = game.i18n.localize;
        globalThis.canvas = {ready:false, scene:null};
        globalThis.dnd5e = game.dnd5e = Object.assign(game.system, globalThis.dnd5e);
        CONFIG.DND5E = DND5E;
        dnd5e.settings = {rulesVersion:'modern'};
        CONFIG.Dice.BasicRoll = dice.BasicRoll;
        CONFIG.Item.documentClass = documents.Item5e;
        CONFIG.Actor.documentClass = documents.Actor5e;
        CONFIG.Actor.dataModels = {npc:dataModels.actor.NPCData};
        CONFIG.ActiveEffect.documentClass = documents.ActiveEffect5e;
        CONFIG.Item.dataModels = {equipment:dataModels.item.EquipmentData,consumable:dataModels.item.ConsumableData,weapon:dataModels.item.WeaponData,spell:dataModels.item.SpellData};
        await import('/midi-qol.mjs');
        const [shield, potion, weapon, charm] = items.map((record, i) => {
            const item = new documents.Item5e({_id:'TestItem0000000' + i, effects:[], ...record}, {strict:true});
            item.prepareData();
            return item;
        });
        async function consume(activity) {
            const updates = {item:[], activity:{}, delete:[], rolls:[]};
            await activity.consumption.targets[0].consume({}, updates);
            return updates;
        }
        const [damage] = shield.system.activities.getByType('damage');
        const [save] = shield.system.activities.getByType('save');
        const [heal] = potion.system.activities.getByType('heal');
        const spent = (await consume(damage)).activity.uses.spent;
        damage.uses.spent = spent;
        const rested = await dataModels.shared.UsesField.recoverUses.call(damage, ['sr'], {});
        const dose = await consume(heal);
        const roll = activity => new Roll(activity.healing?.formula ?? activity.damage.parts[0].formula).evaluate();
        const applied = charm.system.activities.map(activity => {
            const [link] = activity.effects;
            const effect = link.effect;
            return {target:activity.target.affects.type, onSave:link.onSave ?? null, name:effect.name, transfer:effect.transfer,
                statuses:[...effect.statuses], duration:[effect.duration.value, effect.duration.units],
                changes:effect.system.changes.map(c => [c.key, c.value])};
        });
        const actors = ['Portatore','Nemico','Alleato'].map((name, i) => new documents.Actor5e({_id:'TestActor000000' + i, name, type:'npc'}));
        const [bearer, enemy, ally] = actors;
        enemy.prepareData();
        const baseAC = enemy.system.attributes.ac.value;
        const [poison, ward, focus] = charm.system.activities.contents;
        // Use the system's normal chat application, with the persistence boundary kept in memory.
        documents.ActiveEffect5e.create = async (data, {parent}) => {
            const effect = new documents.ActiveEffect5e(data, {parent, strict:true});
            parent.effects.set(effect.id, effect);
            effect.prepareData();
            return effect;
        };
        const tray = {chatMessage:{getAssociatedActor:()=>bearer, system:{}}};
        const apply = customElements.get('effect-application').prototype._applyEffectToActor.bind(tray);
        for (const [activity, target] of [[poison, enemy], [ward, ally], [focus, bearer]]) await apply(activity.effects[0].effect, target);
        ally.prepareData();
        // Run Midi's target filtering with both save outcomes, then evaluate its real roll flags on the recipients.
        const workflow = {activity:poison, targets:new Set([enemy,ally]), failedSaves:new Set([enemy]), actor:bearer,
            effectsAlreadyExpired:[], expireTargetEffects:async()=>{}};
        await MidiQOL.Workflow.prototype.WorkflowState_ApplyDynamicEffects.call(workflow);
        const flag = (actor, key) => MidiQOL.evalAllConditions(actor, 'flags.midi-qol.' + key, {});
        const saveAdvantage = async ability => Boolean((await MidiQOL.computeAbilityAdvantage(ally, 'save', ability, {})).tracker.hasAdvantage);
        async function tokenIcons(actor) {
            const icons = [], effects = new PIXI.Container();
            await foundry.canvas.placeables.Token.prototype._drawEffects.call({actor, effects, renderFlags:{set() {}},
                _drawEffect:async src => { icons.push(src); }});
            effects.destroy({children:true});
            return icons;
        }
        const recipients = {failed:[...workflow.effectTargets].map(a => a.name), enemy:[...enemy.effects.contents[0].statuses], seconds:ally.effects.contents[0].duration.seconds,
            icons:await Promise.all([enemy,ally,bearer].map(tokenIcons)),
            armorBonus:ally.system.attributes.ac.value - baseAC, allyWis:await saveAdvantage('wis'), allyDex:await saveAdvantage('dex'),
            bearerAttack:flag(bearer,'advantage.attack.all'), enemyAttack:flag(enemy,'advantage.attack.all')};
        const {registerDnd5eExtensions} = await import('/world/config.mjs');
        const {registerDefaultGenieVulnerability} = await import('/world/genie-vulnerability.mjs');
        registerDnd5eExtensions(CONFIG.DND5E);
        const getSetting = game.settings.get;
        game.settings.get = (scope, key) => key === 'defaultGenieVulnerability' || getSetting(scope, key);
        registerDefaultGenieVulnerability();
        const genieDamage = [];
        for (const trait of ['', 'dr', 'di', 'dv']) {
            const target = new documents.Actor5e({name:'Bersaglio',type:'npc',system:{traits:trait ? {[trait]:{value:['genie']}} : {}}});
            target.prepareData();
            genieDamage.push(target.calculateDamage([{value:4,type:'genie',properties:new Set()}])[0].value);
            await Promise.resolve();
        }
        const {spellWithFocus, registerCatalogFocus} = await import('/catalog-focus.mjs');
        dataModels.spellcasting.SpellcastingModel.fromConfig();
        CONFIG.ChatMessage.documentClass = documents.ChatMessage5e;
        registerCatalogFocus();
        const imported = await documents.Item5e.fromImport(needle);
        const attackId = 'SpellAttack00001', saveId = 'SpellSave0000001', dynamicId = 'SpellSave0000002';
        const spell = {_id:'OwnedSpell000001', name:'Fiamma', type:'spell', system:{level:1, method:'spell',prepared:1,properties:['concentration'], activities:{
            [attackId]:{_id:attackId,type:'attack',attack:{bonus:'1'},damage:{parts:[
                {number:2,denomination:6,types:['fire']},{number:1,denomination:4,types:['force']}
            ]}},
            [saveId]:{_id:saveId,name:'Salvezza fissa',type:'save',save:{ability:['dex'],dc:{calculation:'',formula:'13'}}},
            [dynamicId]:{_id:dynamicId,type:'save',save:{ability:['dex'],dc:{calculation:'int'}}}
        }}};
        const equipped = imported.toObject();
        equipped._id = 'OwnedNeedle00001';
        Object.assign(equipped.system, {equipped:true,attuned:true});
        game._documentsReady = true;
        const caster = new documents.Actor5e({_id:'FocusCaster00001',name:'Portatore',type:'npc',
            system:{abilities:{int:{value:16}},spells:{spell1:{value:2,override:2}}},items:[equipped,spell]});
        game.actors = new Map([[caster.id,caster]]);
        game.collections.set('Actor', game.actors);
        game.messages = new Map();
        const owned = caster.items.get(spell._id), blade = caster.items.get(equipped._id);
        const [attack] = blade.system.activities.getByType('attack');
        const weaponRolls = attack.getDamageConfig().rolls;
        const focusCast = blade.system.activities.getByType('utility')[0];
        const unattuned = blade.clone({'system.attuned':false}, {keepId:true});
        const mundane = unattuned.system.activities.get(attack.id).getDamageConfig().rolls;
        const before = JSON.stringify(owned.toObject());
        const cast = {spellId:owned.id, spellBonus:2, fireDC:2};
        const enhanced = spellWithFocus(owned,cast), ordinarySave = owned.system.activities.get(dynamicId).save.dc.value;
        const enhancedAttack = enhanced.system.activities.get(attackId);
        const castDamage = enhancedAttack.getDamageConfig().rolls;
        const lastDC = s => s.system.activities.get(saveId).save.dc.value;
        const outsideFire = spellWithFocus(owned,{...cast,fireDC:0});
        const nativeCasts = [];
        let spentSlot;
        Hooks.on('dnd5e.preUseActivity', (activity, usage, _dialog, message) => {
            nativeCasts.push({id:activity.item.id, dc:activity.save?.dc.value, flag:message.data.flags['cripta-wiki-sync']?.catalogFocusCast,
                concentration:usage.concentration?.begin, slot:usage.spell?.slot, level:activity.item.system.level,
                uuid:activity.item.uuid});
        });
        Hooks.on('dnd5e.activityConsumption', (_activity, _usage, _message, updates) => {
            spentSlot = updates.actor;
            return false; // The native system has calculated the expenditure. Keep the world database out of this test.
        });
        const wait = foundry.applications.api.DialogV2.wait;
        let dialogSeen = false, autoFire, cancel = false;
        foundry.applications.api.DialogV2.wait = async config => {
            dialogSeen = true;
            const form = document.createElement('form');
            form.innerHTML = config.content;
            config.render({}, {element:form});
            const list = form.elements.spell;
            list.selectedIndex = [...list.options].findIndex(o=>o.textContent.endsWith('Salvezza fissa'));
            list.dispatchEvent(new Event('change'));
            autoFire = form.elements.fire.checked;
            return cancel ? null : config.buttons[0].callback({}, {form});
        };
        try {
            await focusCast.use({}, {configure:false});
            cancel = true;
            await focusCast.use();
        } finally { foundry.applications.api.DialogV2.wait = wait; }
        const chatData = {'dnd5e':{item:{uuid:owned.uuid},activity:{uuid:owned.system.activities.get(saveId).uuid}},
            'cripta-wiki-sync':{catalogFocusCast:cast}};
        const card = {flags:chatData,getFlag:(scope,key)=>foundry.utils.getProperty(chatData[scope],key)};
        const chatDC = documents.ChatMessage5e.prototype.getAssociatedActivity.call(card).save.dc.value;
        const cardDC = lastDC(documents.ChatMessage5e.prototype.getAssociatedItem.call(card));
        return {needle:{genieDamage, types:weaponRolls.map(roll=>roll.options.type), genie:weaponRolls[1].parts,
            weaponMagic:Number(attack.getAttackData().data.weaponMagic), baseMagic:weaponRolls[0].data.magicalBonus,
            formula:castDamage.map(roll=>roll.parts[0].replaceAll(' ','')), hit:enhancedAttack.attack.bonus,
            flat:lastDC(enhanced), normal:lastDC(owned), cold:lastDC(outsideFire), dynamic:enhanced.system.activities.get(dynamicId).save.dc.value-ordinarySave,
            same:spellWithFocus(enhanced,cast)===enhanced, original:before===JSON.stringify(owned.toObject()),
            mundane:mundane.map(roll=>roll.options.type), unattunedFocus:unattuned.system.activities.get(focusCast.id).canUse,
            autoFire, dialogSeen, nativeCasts,spentSlot,chatDC,cardDC},
            ac:shield.system.armor.value, max:damage.uses.max, spent, recovered:rested.updates.spent,
            damage:(await roll(damage)).total, dc:save.save.dc.value, onSave:save.damage.onSave, healing:(await roll(heal)).total,
            quantity:dose.item[0]['system.quantity'], weaponBonus:weapon.system.magicalBonus, attacks:weapon.system.activities.getByType('attack').length,
            utility:weapon.system.activities.getByType('utility')[0].description.chatFlavor, applied, recipients};
    }, {items:[shield,potion,weapon,charm], version, documentTypes, needle});
    assert.deepEqual(result.needle, {genieDamage:[8,2,0,8],types:['piercing','genie'],genie:['1d6'],weaponMagic:2,baseMagic:2,
        formula:['2d6+2','1d4'],hit:'1 + 2',flat:15,normal:13,cold:13,dynamic:2,same:true,original:true,autoFire:true,dialogSeen:true,
        mundane:['piercing'],unattunedFocus:false,
        nativeCasts:[{id:'OwnedSpell000001',dc:15,flag:{spellId:'OwnedSpell000001',spellBonus:2,fireDC:2},
            concentration:true,slot:'spell1',level:1,uuid:'Actor.FocusCaster00001.Item.OwnedSpell000001'}],
        spentSlot:{system:{spells:{spell1:{value:1}}}},chatDC:15,cardDC:15});
    delete result.needle;
    assert.ok(result.damage >= 1 && result.damage <= 4);
    assert.ok(result.healing >= 4 && result.healing <= 10);
    assert.deepEqual(result, {ac:4, max:2, spent:1, recovered:0, damage:result.damage, dc:14, onSave:'half',
        healing:result.healing, quantity:1, weaponBonus:'1', attacks:1, utility:'Come azione bonus puoi accendere le fiamme della testa del martello.',
        applied:[
            {target:'enemy', onSave:false, name:'Avvelenato', transfer:false, statuses:['poisoned'], duration:[2,'rounds'], changes:[]},
            {target:'ally', onSave:null, name:'Velo lunare', transfer:false, statuses:[], duration:[1,'minutes'],
                changes:[['system.attributes.ac.bonus',2],['flags.midi-qol.advantage.save.wis',true]]},
            {target:'self', onSave:null, name:'Mira infallibile', transfer:false, statuses:[], duration:[1,'rounds'],
                changes:[['flags.midi-qol.advantage.attack.all',true]]}
        ], recipients:{failed:['Nemico'], enemy:['poisoned'], seconds:60, icons:effectIcons.map(img => [img]), armorBonus:2, allyWis:true, allyDex:false, bearerAttack:true, enemyAttack:false}});
    console.log('D&D5e ' + version + ' verifica tiri, risorse, effetti con icone sul token, importazione dell’Ago, lancio con il focus e regola Geniale del mondo.');
} finally { await browser.close(); }
