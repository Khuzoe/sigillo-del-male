import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import test from "node:test";

if (!process.argv[2]) throw Error("Pass the installed Wiki Sync module path, optionally followed by --browser.");
const root = path.resolve(process.argv[2]);
const installation = ["../../..", "../../../.."].map(parent => path.resolve(root, parent))
    .find(candidate => fs.existsSync(path.join(candidate, "Data/systems/dnd5e/dnd5e.mjs")));
if (!installation) throw Error("The Foundry installation with the D&D5e system is required for these tests.");
const core = path.join(installation, "App/resources/app");
const system = fs.readFileSync(path.join(installation, "Data/systems/dnd5e/dnd5e.mjs"), "utf8").replaceAll("\r\n", "\n");
const { default: Document } = await import(pathToFileURL(path.join(core, "common/abstract/document.mjs")));
const utils = await import(pathToFileURL(path.join(core, "common/utils/helpers.mjs")));
const serviceFile = "scripts/services/legendary-use.mjs";
const moduleId = "cripta-wiki-sync";
const { useLegendaryActivity } = await import(pathToFileURL(path.join(root, serviceFile)));

const notices = [];
globalThis.ui = { notifications: { error: msg => notices.push(msg), warn: msg => notices.push(msg) } };
globalThis.CONFIG = { DND5E: { activityActivationTypes: {
    action: {}, legendary: { label: "LA", consume: { property: "resources.legact" } }
} } };
globalThis.game = { i18n: { format: key => key, localize: key => key } };
globalThis.foundry = { utils };

// Run the installed D&D5e use/dialog/consumption pipeline against in-memory documents.
const mixin = system.slice(system.indexOf("function ActivityMixin(Base) {")).split("\n}\n")[0];
function nativeMethod(name) {
    const start = mixin.match(new RegExp("^    (?:async )?" + name + "\\(", "m"))?.index;
    assert.notEqual(start, undefined, name);
    return mixin.slice(start, mixin.indexOf("\n    }", start) + 6);
}
const methods = ["use", "consume", "#applyUsageUpdates", "_prepareUsageConfig", "_prepareUsageUpdates",
    "_requiresConfigurationDialog", "_mergeActivityUpdates"].map(nativeMethod);
const NativeActivity = new Function("Hooks", "ConsumptionError", "formatNumber", "ActorDeltasField",
    "return class {\n" + methods.join("\n") + "\n}")({ call: () => true }, Error, String, { getDeltas: () => ({}) });

class Activities extends Map {
    get contents() { return Array.from(this.values()); }
}

class Activity extends NativeActivity {
    constructor(item, data) {
        super();
        this.item = item;
        this.actor = item.actor;
        this.id = data._id;
        this.data = data;
        Object.assign(this, structuredClone(data));
        this.canUse = true;
        this.metadata = { usage: { dialog: { create: () => this.actor.dialog() } } };
        this.consumption.targets = this.consumption.targets.map(target => ({
            ...target,
            consume: (_config, updates) => {
                if (target.type === "itemUses") {
                    updates.item.push({ _id: item.id, "system.uses.spent": item.actor.item.system.uses.spent + 1 });
                } else assert.fail("explicit legendary consumption should have been replaced");
            }
        }));
    }
    getLinkedActivity() { return null; }
    toObject() { return structuredClone(this.data); }
    _prepareUsageScaling() {}
    _finalizeMessageConfig() {}
    _createUsageMessage() {
        return { activityId: this.id, itemId: this.item.id, attack: this.attack, damage: this.damage,
            effects: this.effects, activation: this.activation };
    }
    _finalizeUsage() {}
    createConsumedFlag() { return null; }
    _triggerSubsequentActions() {}
}

class Item {
    constructor(data, { parent }) {
        this.parent = this.actor = parent;
        this.source = data;
        this.id = data._id;
        this.name = data.name;
        this.isOwner = this.isEmbedded = true;
        this.system = { ...data.system, activities: new Activities(Object.entries(data.system.activities)
            .map(([id, activity]) => [id, new Activity(this, activity)])) };
    }
    toObject() { return structuredClone(this.source); }
    getFlag(scope, key) { return this.source.flags?.[scope]?.[key]; }
    clone(overrides, options) { return Document.prototype.clone.call(this, overrides, options); }
}

function karla({ cost = 2, spent = 0, targets = [] } = {}) {
    notices.length = 0;
    const legact = { max: 3, spent, get value() { return this.max - this.spent; } };
    const actor = {
        type: "npc", system: { resources: { legact } }, dialog() {},
        update(changes) { for (const [k, value] of Object.entries(changes)) utils.setProperty(this, k, value); },
        updateEmbeddedDocuments(type, changes) {
            assert.equal(type, "Item");
            for (const change of changes) {
                assert.equal(change._id, this.item.id);
                this.item.system.uses.spent = change["system.uses.spent"];
            }
        }
    };
    const bite = { _id: "bite", type: "attack", name: "Morso",
        activation: { type: "action", value: 1, override: false }, consumption: { targets }, target: { template: {} },
        attack: { bonus: 9 }, damage: ["1d6 + 4 piercing", "3d6 necrotic"], effects: [{ _id: "biteEffect" }] };
    actor.item = new Item({ _id: "weapon", name: "Morso",
        flags: { [moduleId]: { legendaryUse: { activityId: "bite", cost } } },
        system: { uses: { spent: 0 }, activities: {
            other: { ...bite, _id: "other", name: "Altra attività" }, bite
        } } }, { parent: actor });
    return { actor, item: actor.item, legact };
}

test("one attack with current mechanics, same embedded IDs and independent activation modes", async () => {
    const { item, legact } = karla();
    const normal = await item.system.activities.get("bite").use();
    assert.equal(legact.value, 3);
    const legendary = await useLegendaryActivity(item);
    assert.deepEqual(legendary.message, { ...normal.message, activation: { type: "legendary", value: 2, override: true } });
    assert.equal(legact.value, 1);
    assert.equal(item.source.system.activities.bite.activation.type, "action");
    item.source.system.activities.bite.damage[1] = "4d6 necrotic";
    item.source.flags[moduleId].legendaryUse.cost = 1;
    const edited = await useLegendaryActivity(item);
    assert.equal(edited.message.damage[1], "4d6 necrotic");
    assert.equal(legact.value, 0);
    assert.equal((await item.system.activities.get("bite").use()).message.activation.type, "action");
});

test("cancel and insufficient legendary points keep both the pool and the original item charges", async () => {
    const { actor, item, legact } = karla({ targets: [{ type: "itemUses" }] });
    actor.dialog = () => { throw Error("cancel"); };
    assert.equal(await useLegendaryActivity(item), undefined);
    assert.equal(legact.value, 3);
    actor.dialog = () => {};
    legact.spent = 2;
    assert.equal(await useLegendaryActivity(item), undefined);
    assert.equal(legact.value, 1);
    assert.equal(item.system.uses.spent, 0);
    assert.match(notices[0], /NotEnoughActions/);
});

test("the configured LA cost is charged once alongside the original resource", async () => {
    const { item, legact } = karla({ targets: [{ type: "attribute", target: "resources.legact.value" }, { type: "itemUses" }] });
    assert.ok(await useLegendaryActivity(item));
    assert.equal(legact.value, 1);
    assert.equal(item.system.uses.spent, 1);
    assert.equal(item.source.system.activities.bite.consumption.targets.length, 2);
});

test("stale activity, invalid cost, non-owner and non-NPC cannot activate a shortcut", async () => {
    const { actor, item, legact } = karla();
    const config = item.source.flags[moduleId].legendaryUse;
    config.activityId = "gone";
    assert.equal(await useLegendaryActivity(item), undefined);
    config.activityId = "bite"; config.cost = 0;
    assert.equal(await useLegendaryActivity(item), undefined);
    config.cost = 1; item.isOwner = false;
    assert.equal(await useLegendaryActivity(item), undefined);
    item.isOwner = true; actor.type = "character";
    assert.equal(await useLegendaryActivity(item), undefined);
    assert.equal(legact.value, 3);
});

test("rapid double use opens a single workflow and only spends once", async () => {
    const { actor, item, legact } = karla();
    let confirm;
    actor.dialog = () => new Promise(resolve => { confirm = resolve; });
    const first = useLegendaryActivity(item);
    assert.equal(await useLegendaryActivity(item), undefined);
    confirm();
    assert.ok(await first);
    assert.equal(legact.value, 1);
});

if (process.argv.includes("--browser")) test("NPC menu and legendary section use the existing item through rerenders and native filters", async () => {
    const puppeteer = createRequire(import.meta.url)("puppeteer");
    const browser = await puppeteer.launch({ headless: true, pipe: true });
    try {
        const page = await browser.newPage();
        const scripts = [serviceFile, "scripts/constants.js", "scripts/services/wiki-utils.js"];
        await page.setRequestInterception(true);
        page.on("request", request => {
            const file = new URL(request.url()).pathname.slice(1);
            if (!file) return request.respond({ contentType: "text/html", body: "<main class='dnd5e2'></main>" });
            if (!scripts.includes(file)) return request.abort();
            return request.respond({ contentType: "text/javascript", body: fs.readFileSync(path.join(root, file), "utf8") });
        });
        await page.goto("http://foundry.test/");
        for (const file of [path.join(core, "public/css/foundry2.css"), path.join(installation, "Data/systems/dnd5e/dnd5e.css"),
            path.join(root, "styles/module.css")]) {
            await page.addStyleTag({ content: fs.readFileSync(file, "utf8") });
        }
        const applyFilters = system.match(/^  _applyFilters\(\) \{[\s\S]*?^  \}/m)[0];
        const actual = await page.evaluate(async (filterMethod) => {
            const callbacks = {};
            window.Hooks = { on: (key, fn) => { callbacks[key] = fn; } };
            window.CONFIG = { DND5E: { activityActivationTypes: { action: {},
                legendary: { header: "Legendary Actions" } } } };
            window.game = { i18n: { localize: key => key, lang: "en" } };
            await import("/scripts/services/legendary-use.mjs");
            const root = document.querySelector("main");
            root.innerHTML = `<item-list-controls for="features"></item-list-controls>
                <section data-item-list="features">
                <div class="items-section"><div class="items-header"><h3>Actions</h3></div><ol class="item-list">
                <li class="item" data-entry-id="weapon" data-item-id="weapon">Morso</li></ol></div>
                <div class="items-section" hidden><div class="items-header"><h3>Legendary Actions</h3></div>
                <ol class="item-list"></ol></div></section>`;
            const activity = { id: "bite", name: "Morso", type: "attack", activation: { type: "action" },
                canUse: true, toObject: () => ({ consumption: { targets: [] } }) };
            const rolls = [];
            class Items extends Map { [Symbol.iterator]() { return this.values(); } }
            const actor = { type: "npc", items: new Items() };
            const item = { id: "weapon", name: "Morso", img: "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=",
                actor, isOwner: true, system: { activities: { contents: [activity] } },
                getFlag: () => item.flag, setFlag: (_scope, _key, value) => { item.flag = value; }, unsetFlag: () => { delete item.flag; },
                clone: (changes, { keepId }) => ({ system: { activities: { get: id => ({
                    use: (_usage, dialog) => rolls.push([id, changes["system.activities.bite.activation.value"], keepId, dialog.options.sheet === sheet])
                }) } } })
            };
            actor.items.set(item.id, item);
            const sheet = actor.sheet = { actor };
            const report = {};
            const menu = () => { const options = []; callbacks["dnd5e.getItemContextOptions"](item, options); return options; };
            const render = () => callbacks.renderActorSheetV2(sheet, root);
            const controls = root.querySelector("item-list-controls");
            controls.state = { name: "", properties: new Set() };
            controls._controls = { clear: document.createElement("button") };
            controls.app = { _filterChildren: (_collection, filters) => filters.size ? [] : [item] };
            controls.list = root.querySelector("section");
            controls._applyFilters = new Function("return ({" + filterMethod + "})._applyFilters")();
            const filter = async (name, properties = []) => {
                controls.state = { name, properties: new Set(properties) };
                controls._applyFilters();
                await new Promise(resolve => setTimeout(resolve, 0));
            };
            const section = root.querySelector(".items-section:last-child");
            const visible = () => Boolean(section.querySelector(".cripta-legendary-shortcut button")?.getClientRects().length);
            const configure = () => menu().find(o => o.name === "Configura uso leggendario").callback();
            let nextAction = "save";
            window.foundry = { applications: { api: { DialogV2: { wait(dialog) {
                if (nextAction !== "save") return nextAction;
                const form = document.createElement("form");
                form.innerHTML = dialog.content + "<button></button>";
                form.elements.cost.value = 2;
                return dialog.buttons.find(b => b.action === "save").callback(null, form.querySelector("button"));
            } } } } };
            render();
            report.startsHidden = section.hidden;
            await configure();
            render(); render();
            const shortcuts = section.querySelectorAll(".cripta-legendary-shortcut");
            report.config = { ...item.flag };
            report.rows = [shortcuts.length, root.querySelectorAll("[data-item-id=weapon]").length, actor.items.size];
            report.label = shortcuts[0].querySelector(".subtitle").textContent;
            report.shown = visible();
            shortcuts[0].querySelector("button").click();
            await Promise.resolve();
            await menu().find(option => option.name.startsWith("Usa come azione leggendaria")).callback();
            report.rolls = rolls;
            const snapshots = [];
            for (const [query, filters] of [["mor", []], ["charme", []], ["mor", ["legendary"]], ["", ["action"]],
                ["", ["legendary", "action"]], ["", ["legendary", "lair"]], ["", []]]) {
                await filter(query, filters);
                snapshots.push(visible());
            }
            report.filterMatches = snapshots;
            nextAction = null;
            await configure();
            report.cancelKept = item.flag.cost;
            nextAction = "remove";
            await configure();
            render();
            report.disabled = !visible() && !item.flag && root.querySelectorAll("[data-item-id=weapon]").length === 1;
            callbacks.closeActorSheetV2(sheet);
            return report;
        }, applyFilters);
        assert.deepEqual(actual, {
            startsHidden: true, config: { activityId: "bite", cost: 2 }, rows: [1, 1, 1], label: "2 azioni leggendarie",
            shown: true, rolls: [["bite", 2, true, true], ["bite", 2, true, true]],
            filterMatches: [true, false, true, false, true, false, true], cancelKept: 2, disabled: true
        });
    } finally { await browser.close(); }
});
