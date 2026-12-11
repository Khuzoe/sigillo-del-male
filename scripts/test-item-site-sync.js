"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { randomUUID } = require("node:crypto");

const normalizerSource = fs.readFileSync(path.join(__dirname, "../assets/js/shared/item-normalize.js"), "utf8");
const source = fs.readFileSync(path.join(__dirname, "../assets/js/pages/oggetti.js"), "utf8");
const context = {
    console,
    URL,
    setTimeout,
    clearTimeout,
    crypto: { randomUUID },
    window: {
        CriptaApp: { onPageReady() {}, utils: {
            structuredCloneSafe: structuredClone,
            escapeHtml(value) { return String(value || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
        } },
        localStorage: {
            values: new Map(),
            getItem(key) { return this.values.get(key) ?? null; },
            setItem(key, value) { this.values.set(key, String(value)); }
        },
        CriptaItemNormalize: {
            ITEM_TYPES: [],
            ITEM_RARITIES: [],
            filterVisibleItems(value) { return value; },
            normalizeSearch(value) { return String(value || "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""); },
            normalizeMaterialTags(value) { return value; },
            getVisibleMaterialTags(value) { return value; }
        }
    }
};
vm.createContext(context);
vm.runInContext(normalizerSource, context, { filename: "item-normalize.js" });
for (const file of ["item-categories.js", "image-adjust.js", "item-text.js"]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "../assets/js/shared", file), "utf8"), context, { filename: file });
}
vm.runInContext(source, context, { filename: "oggetti.js" });
// The isolated form tests skip DOM initialization, where the page normally loads the shared weapon profiles.
context.weaponProfiles = require("../assets/js/shared/catalog-weapon-rules.mjs").weaponProfiles;
vm.runInContext("WEAPON_STARTERS = weaponProfiles", context);

function createClassList() {
    const values = new Set();
    return {
        contains(value) { return values.has(value); },
        toggle(value, force) {
            const active = force === undefined ? !values.has(value) : Boolean(force);
            if (active) values.add(value);
            else values.delete(value);
            return active;
        }
    };
}

let configClick = null;
const configLabel = { textContent: "" };
const configButton = {
    hidden: true,
    attributes: new Map(),
    classList: createClassList(),
    setAttribute(name, value) { this.attributes.set(name, String(value)); },
    querySelector(selector) { return selector === "span" ? configLabel : null; },
    addEventListener(type, listener) { if (type === "click") configClick = listener; }
};
const configGrid = { classList: createClassList() };
const configState = { canEditItems: true, showConfigurationControls: false };
context.initConfigurationControlsButton(configButton, configState, { grid: configGrid });
assert.equal(configButton.hidden, false);
assert.equal(configButton.attributes.get("aria-pressed"), "false");
assert.equal(configLabel.textContent, "Mostra bottoni configurazione");
assert.equal(configGrid.classList.contains("is-configuration-visible"), false);
configClick();
assert.equal(configState.showConfigurationControls, true);
assert.equal(configButton.attributes.get("aria-pressed"), "true");
assert.equal(configLabel.textContent, "Nascondi bottoni configurazione");
assert.equal(configGrid.classList.contains("is-configuration-visible"), true);

const importedArmor = {
    type: "Armatura",
    foundry: { document: { type: "equipment", system: { type: { value: "medium", baseItem: "halfplate" } } } }
};
assert.deepEqual(
    JSON.parse(JSON.stringify(context.window.CriptaItemNormalize.normalizeItemClassification(importedArmor))),
    { version: 1, family: "armor", subtype: "medium", baseItem: "halfplate" },
    "la classificazione viene derivata senza modificare il documento Foundry"
);
assert.equal(context.formatItemTypeLabel(importedArmor), "Armatura · Media");
assert.equal(context.formatItemTypeLabel({ type: "Materiali", classification: { version: 1, family: "material", subtype: "material" } }), "Materiale");
const armorFiltered = context.filterItems([importedArmor, { type: "Arma" }], {
    query: "", rarity: "all", type: "armor", category: "all", attunement: "all", lifecycle: "active", canEditItems: false, categoryRegistry: { categories: [] }
});
assert.equal(armorFiltered.length, 1, "il filtro Tipo usa la famiglia meccanica" );
const armorEditorMarkup = context.renderItemClassificationEditor(importedArmor);
assert.match(armorEditorMarkup, /Classificazione meccanica/);
assert.match(armorEditorMarkup, /data-item-classification="family"/);
assert.match(armorEditorMarkup, /value="medium" selected/);
const categorySelectMarkup = context.renderItemEditSelect("Categoria", "categoryId", "armature", [{ value: "armature", label: "Armature" }]);
assert.match(categorySelectMarkup, /value="armature" selected>Armature<\/option>/);
assert.doesNotMatch(categorySelectMarkup, /\[object Object\]/);
const armorSystem = { type: { value: "medium", baseItem: "halfplate" }, armor: { value: 15 } };
const heavyArmor = { ...importedArmor, classification: { version: 1, family: "armor", subtype: "heavy", baseItem: "plate" } };
context.synchronizeFoundrySystemFromSite(heavyArmor, importedArmor, armorSystem);
assert.deepEqual(JSON.parse(JSON.stringify(armorSystem.type)), { value: "heavy", baseItem: "plate" });
assert.deepEqual(JSON.parse(JSON.stringify(armorSystem.armor)), { value: 15 }, "la classificazione non cancella le altre meccaniche");
assert.equal(context.window.CriptaItemNormalize.foundryTypeForClassification(heavyArmor.classification), "equipment");
const original = {
    type: "Oggetto meraviglioso",
    rarity: "Comune",
    summary: "",
    notes: "",
    properties: [],
    unidentifiedDescription: ""
};
const draft = {
    ...original,
    type: "Pozione",
    rarity: "Molto raro",
    attunement: true,
    weight: "2.5",
    summary: "Prima riga\nseconda riga",
    notes: "Nota del DM",
    unidentifiedDescription: "Aspetto ancora misterioso.",
    properties: [
        { name: "Effetto", charges: "3", description: "Paragrafo uno.\n\nParagrafo due." },
        { name: "Idea geniale", description: "Una proprietà eccezionale.", genial: true },
        { name: "Maledizione", description: "Un effetto negativo.", negative: true },
        { name: "Segreto", description: "Non deve apparire.", hidden: true }
    ]
};
const system = {
    description: { value: "", chat: "chat preservata" },
    activities: { attack: { type: "attack" } },
    weight: { value: 0, units: "lb" }
};

context.synchronizeFoundrySystemFromSite(draft, original, system);
assert.match(system.description.value, /Prima riga<br \/>seconda riga/);
assert.match(system.description.value, /class="cripta-catalog-description"/);
assert.match(system.description.value, /<h3><span>Effetto<\/span>/);
assert.match(system.description.value, /class="cripta-catalog-property-charges" data-unit="cariche">3<\/small>/);
assert.match(system.description.value, /class="cripta-catalog-property cripta-catalog-property--normal"/);
assert.match(system.description.value, /class="cripta-catalog-property cripta-catalog-property--genial"[\s\S]*Idea geniale/);
assert.match(system.description.value, /class="cripta-catalog-property cripta-catalog-property--negative"[\s\S]*Maledizione/);
assert.match(system.description.value, /Paragrafo uno\.<\/p><p>Paragrafo due\./);
assert.match(context.renderItemProperty({name:"Svantaggio", genial:true}), /aria-label="Geniale"/);
const contract = {name:"Contratto Affilato", properties:[
    {name:"Rimuovi Maledizione", description:"Termina la maledizione."},
    {name:"Svantaggio", genial:true, description:"Protegge dallo svantaggio."},
    {name:"Maledizione", negative:true, description:"Effetto avverso."}
]};
assert.deepEqual(Array.from(context.buildDiscordItemSections(contract), p => p.tone), ["default", "arcane", "negative"]);
const corrected = context.buildFoundryItemDescription(contract);
const previous = corrected.replace('property--normal">', 'property--negative" aria-label="Negativa">')
    .replace('property--genial" aria-label="Geniale">', 'property--negative" aria-label="Negativa">');
const contractBefore = {...contract, foundry:{document:{system:{description:{value:previous}}}}};
const imported = {description:{value:previous, chat:"chat originale"}};
context.synchronizeFoundrySystemFromSite(contract, contractBefore, imported);
assert.equal(imported.description.value, corrected);
assert.equal(imported.description.chat, "chat originale");
assert.equal(context.repairLegacyCatalogPropertyTones(corrected, contract.properties, context.escapeHtml), corrected);
assert.equal(context.repairLegacyCatalogPropertyTones(previous + '<p>Testo manuale</p>', contract.properties, context.escapeHtml), corrected + '<p>Testo manuale</p>');
const customContract = {description:{value:previous + '<p>Appena modificato in Foundry</p>'}};
context.synchronizeFoundrySystemFromSite(contract, contractBefore, customContract);
assert.equal(customContract.description.value, previous + '<p>Appena modificato in Foundry</p>');
assert.match(context.renderItemProperty({description:"<runa>"}), /<p>&lt;runa&gt;<\/p>/);
assert.match(context.renderItemProperty({charges:"1"}), /data-unit="carica">1<\/small>/);
assert.doesNotMatch(system.description.value, /Segreto|Non deve apparire/);
const reordered = {...draft, properties: [draft.properties[2], draft.properties[3], draft.properties[0], draft.properties[1]]};
const publicNames = html => [...html.matchAll(/<h3><span>([^<]+)<\/span>/g)].map(match => match[1]);
assert.deepEqual(publicNames(context.renderItemCard(reordered)), ["Maledizione", "Effetto", "Idea geniale"]);
assert.deepEqual(publicNames(context.buildFoundryItemDescription(reordered)), ["Maledizione", "Effetto", "Idea geniale"]);
assert.match(system.description.value, /class="cripta-catalog-notes"[\s\S]*Nota del DM/);
const mechanics = "**Effetto** e *limite*\n- Spendi **1 carica**\n- Usa [[/r 2*3*4]]\n1. Mostra @UUID[Item.id]{Runa}\n2. Conserva il <sigillo>";
const rich = context.renderCatalogItemText(mechanics);
assert.equal(rich, '<p><strong>Effetto</strong> e <em>limite</em></p><ul><li>Spendi <strong>1 carica</strong></li><li>Usa [[/r 2*3*4]]</li></ul><ol><li>Mostra @UUID[Item.id]{Runa}</li><li>Conserva il &lt;sigillo&gt;</li></ol>');
assert.equal(context.renderCatalogItemText("***Runa***"), "<p><strong><em>Runa</em></strong></p>");
assert.equal(context.renderCatalogItemText("3. Prima\n  - **Sotto**\n4. Dopo"), '<ol start="3"><li>Prima<ul><li><strong>Sotto</strong></li></ul></li><li>Dopo</li></ol>');
assert.ok(context.buildFoundryItemDescription({properties:[{name:"Test", description:mechanics}]}).includes(rich));
assert.equal(system.description.chat, "chat preservata");
assert.equal(system.unidentified.description, "Aspetto ancora misterioso.");
assert.equal(system.rarity, "veryRare");
assert.equal(system.identified, true);
assert.equal(system.attunement, "required");
assert.equal(system.weight.value, 2.5);
assert.equal(system.weight.units, "lb");
assert.deepEqual(system.activities, { attack: { type: "attack" } });

const custom = { description: { value: "<p>Testo avanzato</p>" }, activities: { keep: true } };
context.synchronizeFoundrySystemFromSite(original, original, custom);
assert.equal(custom.description.value, "<p>Testo avanzato</p>", "un testo Foundry avanzato non viene riscritto senza modifiche narrative");
assert.deepEqual(custom.activities, { keep: true });

const empty = { description: { value: "" } };
const repair = { ...original, summary: "Riparazione" };
context.synchronizeFoundrySystemFromSite(repair, repair, empty);
assert.match(empty.description.value, /Riparazione/, "una descrizione Foundry vuota viene autoriparata dai dati leggibili");

assert.equal(context.mapSiteTypeToFoundry("Pozione"), "consumable");
const creation = context.createEmptyItemDraft();
assert.match(creation.id, /^nuovo-oggetto-[a-f0-9-]{36}$/);
assert.match(context.renderItemInlineEditor(creation, true), /Cartella del catalogo/);
assert.doesNotMatch(context.renderItemInlineEditor(creation, true), /data-item-field="foundryType"/);
vm.runInContext(`currentItemCategoryRegistry = { categories: [
    { id: "armi", name: "Armi storiche", mergedInto: "arsenale" },
    { id: "arsenale", name: "Arsenale" },
    { id: "reliquie", name: "Reliquie" }
] }`, context);

function newItemForm(family, subtype, mechanics = {}, categoryId = "", name = "Oggetto di prova") {
    const fields = { name, id: creation.id, categoryId, rarity: "Comune" };
    const inputs = { "item-field": fields, "item-classification": { family, subtype }, "item-mechanic": mechanics };
    return {
        hasAttribute: key => key === "data-new-item",
        querySelectorAll: selector => selector === "[data-item-field]"
            ? Object.entries(fields).map(([itemField, value]) => ({ value, dataset: { itemField } })) : [],
        querySelector(selector) {
            const match = /^\[data-([\w-]+)="(\w+)"\]$/.exec(selector);
            const value = match && inputs[match[1]]?.[match[2]];
            return value == null ? null : { value };
        }
    };
}
const plain = value => JSON.parse(JSON.stringify(value));
const sword = context.collectItemDraft(newItemForm("weapon", "martialM", { starter: "longsword", dice: "1d8", damage: "slashing" }), creation);
assert.equal(sword.categoryId, "arsenale");
assert.equal(sword.category, "Arsenale");
assert.equal(sword.foundry.document.type, "weapon");
assert.deepEqual(plain(sword.foundry.document.system.type), { value: "martialM", baseItem: "longsword" });
assert.deepEqual(plain(sword.foundry.document.system.damage.base), { number: 1, denomination: 8, types: ["slashing"] });
assert.equal(sword.foundry.document.system.damage.versatile.denomination, 10);
const bow = context.collectItemDraft(newItemForm("weapon", "martialR", {
    starter: "longbow", dice: "1d8", damage: "piercing", range: "150", longRange: "600"
}, "reliquie"), creation);
assert.equal(bow.category, "Reliquie");
assert.equal(bow.foundry.document.type, "weapon");
assert.deepEqual(plain(bow.foundry.document.system.range), { value: 150, long: 600, units: "ft" });
assert.equal(bow.foundry.document.system.ammunition.type, "arrow");
assert.throws(() => context.collectItemDraft(newItemForm("weapon", "martialR", { dice: "1d8", damage: "piercing" }), creation), /gittata normale/);
const shield = context.collectItemDraft(newItemForm("armor", "shield", { armor: "2" }), creation);
assert.equal(shield.foundry.document.type, "equipment");
assert.equal(shield.foundry.document.system.type.value, "shield");
assert.equal(shield.foundry.document.system.armor.value, 2);
const potion = context.collectItemDraft(newItemForm("consumable", "potion", { uses: "2" }), creation);
assert.equal(potion.foundry.document.type, "consumable");
assert.deepEqual(plain(potion.foundry.document.system.uses), { max: "2", spent: 0 });
for (const [family, subtype, type] of [
    ["equipment", "ring", "equipment"], ["tool", "art", "tool"], ["material", "", "loot"], ["loot", "gem", "loot"], ["container", "", "container"]
]) {
    const item = context.collectItemDraft(newItemForm(family, subtype), creation);
    assert.equal(item.foundry.document.type, type);
    if (family === "material") {
        assert.equal(item.categoryId, "materiali");
        assert.equal(item.foundry.document.system.type.value, "material");
    }
}
assert.throws(() => context.collectItemDraft(newItemForm("", ""), creation), /tipo di oggetto/);
assert.throws(() => context.collectItemDraft(newItemForm("material", "", {}, "", ""), creation), /nome dell’oggetto/);
vm.runInContext(`currentItemCategoryRegistry.categories.push({ id: "armi-geniali", name: "Armi Geniali", parentId: "arsenale" })`, context);
const selectedFolder = context.getItemCategoryOptions().find(option => option.value === "armi-geniali");
assert.equal(selectedFolder.label, "Arsenale / Armi Geniali");
const nestedSword = context.collectItemDraft(newItemForm("weapon", "martialM", {
    starter: "longsword", dice: "1d8", damage: "slashing"
}, selectedFolder.value), creation);
assert.equal(nestedSword.category, "Armi Geniali");
assert.equal(nestedSword.foundry.document.type, "weapon");
const nestedRegistry = vm.runInContext("currentItemCategoryRegistry", context);
assert.equal(context.filterItems([nestedSword], {
    query: "arsenale", rarity: "all", type: "all", attunement: "all", category: "arsenale", lifecycle: "active", categoryRegistry: nestedRegistry
}).length, 1, "il filtro della cartella superiore include gli oggetti della sottocartella");
console.log("Oggetti sito -> Foundry: testi, proprieta e meccaniche preservate.");
