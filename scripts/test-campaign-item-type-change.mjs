import assert from "node:assert/strict";
import { resolve } from "node:path";
import { mock } from "node:test";
import { pathToFileURL } from "node:url";
import { handleCampaignItemFoundrySync, normalizeCampaignItemsForSiteSave } from "../workers/main-worker/src/campaign-items.js";
import { addCatalogActions, catalogMechanicsSource } from "../assets/js/shared/catalog-item-mechanics.mjs";
import { spark, ward } from "./fixtures/catalog-item-mechanics.mjs";

const dataRoot = process.argv[2] || process.env.FOUNDRY_DATA_PATH;
if (!dataRoot) throw new Error("Passare il percorso della cartella Data di Foundry 14.");
const moduleId = "cripta-wiki-sync";
const core = resolve(dataRoot, "../App/resources/app/common");
const moduleRoot = process.argv[3] || resolve(dataRoot, "modules", moduleId);
const load = path => import(pathToFileURL(path));
await load(resolve(core, "primitives/_module.mjs"));
const { default: DataModel } = await load(resolve(core, "abstract/data.mjs"));
const { default: Document } = await load(resolve(core, "abstract/document.mjs"));
const fields = await load(resolve(core, "data/fields.mjs"));
const operators = await load(resolve(core, "data/operators.mjs"));
const utils = await load(resolve(core, "utils/helpers.mjs"));
const { default: Collection } = await load(resolve(core, "utils/collection.mjs"));
const { registerCampaignItemSync, reconcileCampaignItemsNow } = await load(resolve(moduleRoot, "scripts/services/campaign-item-sync.js"));

// Use Foundry's type check, schema cleaning and serialized update diff. Only the
// two item schemas, database transport and campaign storage are test fixtures.
class Loot extends DataModel {
    static defineSchema() {
        return {
            type: new fields.ObjectField(), description: new fields.ObjectField(), unidentified: new fields.ObjectField(),
            quantity: new fields.NumberField({ initial: 1 }), container: new fields.StringField({ nullable: true }),
            identified: new fields.BooleanField(), rarity: new fields.StringField()
        };
    }
}
class Equipment extends Loot {
    static defineSchema() {
        return {
            ...super.defineSchema(), attuned: new fields.BooleanField(), attunement: new fields.StringField(),
            activities: new fields.ObjectField(), properties: new fields.ArrayField(new fields.StringField()),
            equipped: new fields.BooleanField(), uses: new fields.SchemaField({
                max: new fields.StringField(), spent: new fields.NumberField({ initial: 0 })
            })
        };
    }
}
const writes = [];
const refused = new Set();
class MemoryItem extends Document {
    static metadata = { ...Document.metadata, name: "Item", hasTypeData: true };
    static defineSchema() {
        return {
            _id: new fields.StringField(), name: new fields.StringField(), type: new fields.StringField(),
            img: new fields.StringField(), system: new fields.TypeDataField(this),
            effects: new fields.ArrayField(new fields.ObjectField()), folder: new fields.StringField(),
            flags: new fields.ObjectField()
        };
    }
    get uuid() { return "Item." + this.id; }
    async update(update) {
        writes.push({ id: this.id, replacement: update.system instanceof operators.ForcedReplacement });
        if (refused.has(this.id)) return undefined;
        const diff = this.updateSource(update, { dryRun: true, fallback: false });
        this.updateSource(JSON.parse(JSON.stringify(diff)), { fallback: false });
        return this;
    }
}

globalThis.foundry = { abstract: { DataModel, Document }, data: { fields, operators }, utils };
globalThis.CONFIG = { Item: { dataModels: { loot: Loot, equipment: Equipment } },
    DatabaseBackend: { getFlagScopes: () => [moduleId] } };
const settings = new Map([["syncMode", "bidirectional"], ["inventorySyncSecret", "fixture"], ["campaignId", "test"]]);
const folder = (id, name, parent, flags) => ({ id, name, folder: parent, type: "Item", getFlag: (_scope, key) => flags[key] });
const root = folder("root", "Cripta Wiki Items", null, { campaignItemRoot: true });
const category = folder("materiali", "Materiali", root, { campaignItemCategoryId: "materiali", campaignItemCategoryName: "Materiali" });
globalThis.game = {
    user: { isGM: true, id: "gm" }, world: { id: "test" }, release: { generation: 14 },
    system: { id: "dnd5e", documentTypes: { Item: { loot: {}, equipment: {} } } }, model: { Item: { loot: {}, equipment: {} } },
    settings: { register() {}, get: (_scope, key) => settings.get(key), set: (_scope, key, value) => settings.set(key, value) },
    items: new Collection(), actors: new Collection(), modules: new Map([[moduleId, { version: "0.11.34" }]]),
    folders: new Collection([[root.id, root], [category.id, category]])
};
globalThis.Hooks = { on() {} };
const recordsKey = "campaign:test:data:items:override";
const store = new Map();
const env = { INVENTORY_SYNC_SECRET: "fixture", SIGILLO_KV: { get: key => store.get(key), put: (key, value) => store.set(key, value) } };
const records = () => JSON.parse(store.get(recordsKey)).data;
globalThis.fetch = async (input, init) => {
    const url = new URL(input);
    if (url.pathname === "/api/item-categories") return Response.json({ data: { categories: [{ id: category.id, name: category.name }] } });
    assert.equal(url.pathname, "/api/campaign-items/foundry-sync");
    return handleCampaignItemFoundrySync(new Request(url, init), "test", env);
};
registerCampaignItemSync({ loadCatalog: records });

const drop = "ai-drop-00000000-0000-4000-8000-000000000001-1";
const source = { name: "Occhiali", type: "loot", img: "icons/svg/item-bag.svg", system: { type: { value: "material" }, quantity: 1 } };
function makeItem(id, linkedId, itemSystem = {}) {
    return new MemoryItem({ ...structuredClone(source), _id: id, folder: category.id,
        flags: { [moduleId]: { campaignItemId: linkedId, wikiItemId: linkedId }, anotherModule: { keep: true } },
        system: { ...structuredClone(source.system), ...itemSystem } });
}
const world = makeItem("source", drop);
const npcItem = makeItem("npc-copy", drop, { quantity: 5, container: "pouch" });
const unrelated = makeItem("unrelated", "other-item");
const actor = { items: new Collection([[npcItem.id, npcItem], [unrelated.id, unrelated]]),
    async updateEmbeddedDocuments(kind, updates) {
        assert.equal(kind, "Item");
        return (await Promise.all(updates.map(update => this.items.get(update._id).update(update)))).filter(Boolean);
    } };
game.items.set(world.id, world);
const otherWorldItem = makeItem("other-source", "stoffa");
game.items.set(otherWorldItem.id, otherWorldItem);
game.actors.set("npc", actor);
store.set(recordsKey, JSON.stringify({ version: 1, data: [{ id: drop, name: source.name, category: category.name, categoryId: category.id,
    classification: { version: 1, family: "material", subtype: "material" }, foundry: { document: source },
    sync: { managed: true, pendingFoundry: false, siteRevision: 3 } }, {
    id: "stoffa", name: source.name, category: category.name, categoryId: category.id, foundry: { document: source },
    sync: { managed: true, pendingFoundry: true, siteRevision: 1 }
}] }));
function editSite(family, subtype, changes = {}) {
    const previous = records();
    const input = structuredClone(previous);
    const record = input[0];
    record.classification = { version: 1, family, subtype };
    Object.assign(record, changes);
    record.foundry.document.type = family === "material" ? "loot" : family;
    record.foundry.document.system.type = { value: subtype };
    store.set(recordsKey, JSON.stringify({ version: 2, data: normalizeCampaignItemsForSiteSave(previous, input) }));
}
editSite("equipment", "wondrous", { summary: "Lenti incantate", rarity: "Raro", attunement: true });
assert.equal(records()[0].sync.siteRevision, 4);
assert.throws(() => world.updateSource({ type: "equipment", system: {} }, { dryRun: true }), /ForcedReplacement/);

// The backend may omit a refused update without rejecting the database call.
async function expectRefused(item) {
    refused.add(item.id);
    const warning = mock.method(console, "warn", () => {});
    try {
        await assert.rejects(reconcileCampaignItemsNow(), /Oggetti di campagna da ritentare/);
        assert.match(warning.mock.calls[0].arguments[1].message, /equipment/);
        assert.equal(records()[0].sync.pendingFoundry, true);
    } finally {
        warning.mock.restore();
        refused.delete(item.id);
    }
}
await expectRefused(world);
assert.equal(records()[1].sync.pendingFoundry, false, "Gli altri oggetti possono confermare la loro revisione");
assert.equal(npcItem.type, "loot");
await expectRefused(npcItem);
assert.equal(world.type, "equipment");
assert.equal(npcItem.type, "loot");
await reconcileCampaignItemsNow();
assert.equal(records()[0].sync.pendingFoundry, false);
assert.equal(records()[0].foundry.document.type, "equipment");
assert.equal(records()[0].foundry.document.system.type.value, "wondrous");
assert.match(world.system.description.value, /Lenti incantate/);
assert.equal(npcItem.system.attunement, "required");
assert.equal(npcItem.system.quantity, 5);
assert.equal(npcItem.system.container, "pouch");
assert.equal(npcItem.getFlag(moduleId, "campaignLibraryUuid"), world.uuid);
assert.deepEqual(npcItem.flags.anotherModule, { keep: true });
assert.equal(unrelated.type, "loot");
assert.ok(writes.some(write => write.id === world.id && write.replacement));
assert.ok(writes.some(write => write.id === npcItem.id && write.replacement));
assert.equal(game.items.size, 2);
assert.equal(actor.items.size, 2);

npcItem.updateSource({ "system.uses.max": "2 + 1", "system.uses.spent": 2, "system.attuned": true });
npcItem.system.uses.value = 1; // Derived by D&D5e when preparing an actor.
editSite("equipment", "ring", { rarity: "Leggendario" });
await expectRefused(npcItem);
assert.equal(npcItem.system.type.value, "wondrous");
writes.length = 0;
await reconcileCampaignItemsNow();
assert.equal(npcItem.system.type.value, "ring");
assert.equal(npcItem.system.attuned, true);
assert.deepEqual(npcItem.toObject().system.uses, { max: "2 + 1", spent: 2 });
assert.ok(writes.length && writes.every(write => !write.replacement));
writes.length = 0;
await reconcileCampaignItemsNow();
assert.equal(writes.length, 0);

// A copy receives the new activity, then keeps its own spent uses across catalog edits.
const current = records()[0].foundry;
const rules = catalogMechanicsSource({name:"Anello", summary:"", properties:[
    {name:"Favilla", charges:"2 usi per riposo breve", description:"Come azione infligge 1d4 danni da fuoco a una creatura."},
    {name:ward.name, charges:"", description:ward.text}
]}, "equipment", current.document.system);
const {system, effects} = addCatalogActions(current.document, rules, {entries:[
    {key:"property-0", action:spark}, {key:"property-1", action:ward.action}
]}, ["property-0","property-1"]);
const [activityId] = Object.keys(system.activities);
const buffImage = "https://example.test/media/campaigns/test/items/effetto-velo.webp";
effects.find(effect => effect.name === "Velo lunare").img = buffImage;
editSite("equipment", "ring", {foundry:{...current, document:{...current.document, system, effects}}});
await reconcileCampaignItemsNow();
assert.equal(npcItem.toObject().system.activities[activityId].consumption.targets[0].type, "activityUses");
for (const item of [world, npcItem]) {
    const record = item.toObject();
    const buff = Object.values(record.system.activities).find(a => a.name === ward.name);
    const effect = record.effects.find(e => e._id === buff.effects[0]._id);
    assert.deepEqual(effect.system.changes.map(c => c.key), ["system.attributes.ac.bonus", "flags.midi-qol.advantage.save.wis"]);
    assert.equal(effect.transfer, false);
    assert.equal(effect.img, buffImage);
}
npcItem.updateSource({[`system.activities.${activityId}.uses.spent`]:1, "system.uses.max":""});
const confirmed = records()[0].foundry;
editSite("equipment", "ring", {foundry:{...confirmed, document:{...confirmed.document,
    system:{...confirmed.document.system, uses:{max:"4", spent:0}}}}, rarity:"Raro"});
await reconcileCampaignItemsNow();
assert.equal(world.toObject().system.activities[activityId].uses.spent, 0);
assert.equal(npcItem.toObject().system.activities[activityId].uses.spent, 1);
assert.equal(npcItem.toObject().system.uses.max, "4");
assert.equal(records()[0].sync.pendingFoundry, false);

editSite("material", "material", { attunement: false });
await reconcileCampaignItemsNow();
assert.equal(npcItem.type, "loot");
assert.equal(npcItem.system.quantity, 5);
assert.equal(Object.hasOwn(npcItem.toObject().system, "uses"), false);
assert.equal(Object.hasOwn(npcItem.toObject().system, "attuned"), false);
assert.equal(records()[0].sync.pendingFoundry, false);
console.log("Cambio tipo Foundry v14 verificato per catalogo, inventario NPC e conferma della revisione.");
