import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile(new URL("../assets/js/pages/managed-actor.js", import.meta.url), "utf8");
const copy = value => JSON.parse(JSON.stringify(value));
let assertions = 0;
const check = (condition, message) => { assert.ok(condition, message); assertions++; };
const equal = (actual, expected, message) => { assert.deepEqual(copy(actual), expected, message); assertions++; };
let timerCalls = 0;
let latest;
const posts = [];
let rejectRevision = false;
const sandbox = {
    console, structuredClone, URL, URLSearchParams, Set, Map, WeakMap, crypto: globalThis.crypto,
    CSS: { escape: value => value },
    document: { querySelector: () => null },
    window: {
        setTimeout: () => ++timerCalls, clearTimeout() {}, requestAnimationFrame() {},
        CriptaApp: {
            utils: { resolveImageUrl: value => value ? `resolved:${value}` : "" },
            onPageReady() {}, auth: { getToken: () => "test-token" }, navigation: { addLeaveGuard() {} },
            api: {
                clearCache() {},
                async get() { return { data: copy(latest) }; },
                async post(url, body) {
                    posts.push(copy(body));
                    if (rejectRevision) { rejectRevision = false; throw Object.assign(new Error("revision"), { code: "VERSION_CONFLICT" }); }
                    return { command: { id: `c${posts.length}`, status: "pending", ...copy(body) } };
                }
            }
        }
    }
};
const exposed = `
    globalThis.editor = {
        setDocument(value, snapshot = false) { currentDocument = value; if (snapshot) managedEditorSnapshot = structuredClone(value); managedEditMode = true; },
        getDocument() { return currentDocument; },
        baseline(control, value, baseValue = value) { managedFieldBaselines.set(control, { value, baseValue }); },
        collectManagedEntityPatches, collectManagedActorPatches, acceptManagedFieldPatches,
        postManagedActorCommand, scheduleManagedCommandRefresh, renderManagedAbilityRules, renderManagedCommandBar,
        renderManagedActivitiesGuide, renderManagedActivityPreview, renderCoreStats, saveManagedActorPage, managedDossierAsideWidth, resolveMedia,
        enqueueManagedItemUpdate, enqueueManagedEffectUpdate, saveManagedActorPresentation,
        hasManagedUnsavedChanges, refreshManagedCommandState,
        syncManagedGuidedList, syncManagedGuidedControl, syncManagedMidiRollControls, renderManagedItemJsonControl, renderManagedItemEditor, renderManagedNpcRule, renderManagedActorControl,
        setAttempts(value) { managedCommandPollAttempts = value; }
    };
`;
vm.runInNewContext(source.replace(/\}\)\(\);\s*$/, `${exposed}\n})();`), sandbox);
const editor = sandbox.editor;
const actor = { worldId: "world", actorId: "npc", revision: 1, name: "Plexus", media: {}, visibility: { state: "dm" }, definition: { abilities: { str: { value: 20 } }, attributes: { ac: { calc: "natural", flat: 18 }, hp: { max: 100 } }, items: [] }, sync: { commands: [] } };
latest = copy(actor);
{
    const bar = (editMode, isEditor = true, actorType = "npc") => editor.renderManagedCommandBar({
        identityEntries: [], variants: [], effects: [], attackEntries: [], spellEntries: [], inventoryEntries: [],
        editMode, canEdit: isEditor, canManageActor: isEditor,
        actor: { ...actor, actorType, permissions: { isEditor }, definition: { editor: { automation: { composition: 1 } } } }
    });
    const view = bar(false);
    check(/<button[^>]*data-npc-automations[^>]*disabled[^>]*>.*Automatizza NPC con Astra/.test(view), "Pulsante NPC visibile e sospeso");
    check(view.includes('title="funzionalità temporaneamente disabilitata"'), "Messaggio di sospensione");
    check(!bar(false, false).includes("data-npc-automations"), "Nessun accesso NPC al lettore");
    check(!bar(false, true, "character").includes("data-npc-automations"), "Nessun accesso NPC sul PG");
    const editing = bar(true);
    check(!editing.includes("data-npc-automations") && editing.includes("data-khuzoe-rules"), "Editor manuale ancora disponibile in modifica");
    check(editing.includes("data-managed-save") && editing.includes('data-managed-edit-toggle="view"'), "Salva e chiudi restano disponibili");
}
editor.setDocument(copy(actor), true);
function field(kind, path, type, value, base = value) {
    const control = { dataset: {}, value: typeof value === "object" ? JSON.stringify(value) : String(value ?? ""), checked: value === true, reportValidity: () => true };
    control.dataset[`managed${kind[0].toUpperCase() + kind.slice(1)}Path`] = path;
    control.dataset[`managed${kind[0].toUpperCase() + kind.slice(1)}Type`] = type;
    if (kind === "actor") control.dataset.managedActorOriginal = JSON.stringify(base);
    editor.baseline(control, base, base);
    return control;
}
function form(controls, kind, extras = {}) {
    return { dataset: {}, querySelectorAll: selector => selector === `[data-managed-${kind}-path]` ? controls : [], querySelector: () => null, ...extras };
}

const quantity = field("item", "system.quantity", "number", 1);
const name = field("item", "name", "text", "Bite");
const itemForm = form([name, quantity], "item");
// A background refresh must not turn untouched quantity into a write.
editor.setDocument({ ...copy(actor), revision: 2, definition: { ...actor.definition, items: [{ itemId: "bite", state: { quantity: 2 } }] } });
name.value = "Bite modificato";
equal(editor.collectManagedEntityPatches(itemForm, "item", null), [{ path: "name", value: "Bite modificato", baseValue: "Bite" }], "untouched stale item value is not sent");
quantity.value = "3";
equal(editor.collectManagedEntityPatches(itemForm, "item", null)[1], { path: "system.quantity", value: 3, baseValue: 1 }, "item conflict baseline stays at the displayed revision");

const strength = field("actor", "system.abilities.str.value", "number", 20);
strength.value = "24";
editor.setDocument({ ...copy(actor), revision: 3, definition: { ...actor.definition, abilities: { str: { value: 22 } } } });
equal(editor.collectManagedActorPatches(form([strength], "actor")), [{ path: "system.abilities.str.value", value: 24, baseValue: 20 }], "actor conflict baseline is not silently refreshed");
const override = field("actor", "system.spells.spell1.override", "number", 4);
editor.baseline(override, 4, null);
override.value = "5";
equal(editor.collectManagedActorPatches(form([override], "actor"))[0].baseValue, null, "an absent source override stays absent, not the displayed derived maximum");

const activity = { save: { _id: "save", type: "save", save: { ability: ["dex"], dc: { formula: "26" } }, damage: { parts: [], onSave: "half" }, effects: [{ _id: "missing", onSave: false }], flags: { provider: { unknown: "preserve" } } } };
const activityField = field("item", "system.activities", "json", activity);
const changed = copy(activity); changed.save.save.dc.formula = "28";
activityField.value = JSON.stringify(changed);
const activityPatch = editor.collectManagedEntityPatches(form([activityField], "item"), "item", null)[0];
equal(activityPatch.value.save.flags, activity.save.flags, "unknown automation settings survive a guided edit");
equal(activityPatch.baseValue.save.save.dc.formula, "26", "activities preserve the original baseline");

const effectName = field("effect", "name", "text", "Prono");
effectName.value = "Trattenuto";
equal(editor.collectManagedEntityPatches(form([effectName], "effect"), "effect", null), [{ path: "name", value: "Trattenuto", baseValue: "Prono" }], "effects use the displayed baseline");
editor.acceptManagedFieldPatches(itemForm, "item", [{ path: "name", value: name.value }, { path: "system.quantity", value: 3 }]);
equal(editor.collectManagedEntityPatches(itemForm, "item", null), [], "accepted writes stop being unsaved drafts");
quantity.value = "4";
equal(editor.collectManagedEntityPatches(itemForm, "item", null)[0].baseValue, 3, "editing after an accepted write uses its desired baseline");

latest = { ...copy(actor), revision: 9 };
rejectRevision = true;
await editor.postManagedActorCommand({ kind: "actor.update", patches: [{ path: "system.abilities.str.value", value: 24, baseValue: 20 }] }, "token");
equal(posts.at(-1).expectedRevision, 9, "revision race is retried against latest envelope");
equal(posts.at(-1).patches[0].baseValue, 20, "revision retry preserves the field conflict check");

editor.setDocument({ ...copy(actor), sync: { commands: [{ status: "pending", kind: "effect.create" }] } });
editor.setAttempts(40);
const beforeCutoff = timerCalls;
const pendingIndicator = {};
editor.scheduleManagedCommandRefresh({ isConnected: true, querySelector: () => pendingIndicator });
equal(timerCalls, beforeCutoff, "offline pending commands stop polling after the bounded KV budget");
check(pendingIndicator.textContent.includes("ancora in coda"), "cutoff keeps pending state visible and explains how to refresh");
editor.setAttempts(0);
editor.scheduleManagedCommandRefresh({ isConnected: true });
check(timerCalls > beforeCutoff, "a fresh command starts polling");
const count = timerCalls;
editor.scheduleManagedCommandRefresh({ isConnected: false });
equal(timerCalls, count, "polling stops for detached pages");

editor.setDocument({...copy(actor), definition: {...actor.definition, editor: {npcRules: 1, fields: {"system.abilities.str.value": {base: 12, effective: 20, editable: false}}}}});
const preset = editor.renderManagedNpcRule("attack", {type: "attack"}, {definition: {flags: {"khuzoe-automations": {npcRules: {version: 1, activities: {attack: {healing: 0.5, conditions: ["prone"]}}}}}}}, null);
check(preset.includes("Metà dei danni inflitti") && preset.includes('value="prone" checked'), "configured presets are visible as selected choices");
const controlled = editor.renderManagedActorControl("system.abilities.str.value", "number", 20);
check(controlled.includes("Base 12") && controlled.includes("Effettivo 20") && !controlled.includes("data-managed-actor-path"), "effect-controlled values show base and effective without creating a writable control");
let events = 0;
const rulesTextarea = {value: JSON.stringify({version: 1, activities: {attack: {healing: 0.5, conditions: ["prone"]}, save: {rounds: 2}}}), dispatchEvent() {events++;}};
const rulesGroup = {dataset: {managedGuidedList: "flags.khuzoe-automations.npcRules", managedGuidedKey: "activities.attack.conditions"},
  closest: () => ({querySelector: () => rulesTextarea}),
  querySelectorAll: selector => selector.includes(":checked") ? [{value: "poisoned"}] : [{value: "prone"}, {value: "poisoned"}]
};
sandbox.Event = class Event {};
editor.syncManagedGuidedList(rulesGroup);
equal(JSON.parse(rulesTextarea.value), {version: 1, activities: {attack: {healing: 0.5, conditions: ["poisoned"]}, save: {rounds: 2}}}, "condition toggles preserve healing and other activities");
equal(events, 1, "preset changes use the existing draft event, without network requests");

editor.setDocument(copy(actor), true);
const rules = editor.renderManagedAbilityRules({ name: "Swallow", definition: { activities: activity, description: "Heals half damage" } });
check(rules.includes("Dettagli non disponibili") && !rules.includes("prono"), "effect IDs are not interpreted as conditions");
check(!rules.includes("50%"), "prose is not advertised as a configured damage-to-healing rule");
check(editor.renderManagedAbilityRules({ definition: { activities: {} } }) === "", "description-only abilities do not invent mechanics or add technical notices");
const stats = editor.renderCoreStats({ prof: 8, hp: { max: 100 } }, { cr: 20 }, {}, "npc", {}, {}, {}, true, false);
const incomingPath = "flags.khuzoe-automations.midiRollConfig.incomingAttackLowChance";
const damageChancePath = "flags.khuzoe-automations.midiRollConfig.incomingDamageLowChance";
check(!stats.includes(incomingPath), "ordinary user has no incoming attack control");
check(!stats.includes(damageChancePath), "ordinary user has no incoming damage control");
editor.setDocument({...copy(actor), permissions:{canConfigureMidiRolls:true}, definition:{...actor.definition, flags:{"khuzoe-automations":{midiRollConfig:{incomingAttackLowChance:0,incomingDamageLowChance:82.5}}}}}, true);
const adminStats = editor.renderCoreStats({}, {}, {}, "npc", {}, {}, {}, true, false);
check(adminStats.includes(incomingPath) && adminStats.includes('value="0" min="0" max="100" step="any"'), "zero is displayed as an explicit incoming chance");
check(adminStats.includes(damageChancePath) && adminStats.includes('value="82.5" min="0" max="100" step="any"'), "incoming damage chance renders separately");
equal(editor.collectManagedActorPatches(form([field("actor",damageChancePath,"number","",82.5)],"actor")), [{path:damageChancePath,value:null,baseValue:82.5}], "clearing damage chance only patches its own field");
const cleared = field("actor",incomingPath,"number","",0);
equal(editor.collectManagedActorPatches(form([cleared],"actor")), [{path:incomingPath,value:null,baseValue:0}], "clearing a zero chance restores ordinary rolls");
editor.setDocument(copy(actor),true);
check(!stats.includes('data-managed-actor-path="system.attributes.prof"'), "derived proficiency cannot be edited as a stored field");
const geometry = editor.renderManagedActivitiesGuide({ attack: { type: "attack", range: { override: false }, target: { override: false }, duration: { override: false }, consumption: { targets: [{ type: "attribute", target: "abilities.str.value", value: "1" }] } } }, { definition: {} });
check(geometry.includes("Bersagli e area") && geometry.includes("Risorsa consumata"), "guided editor exposes area and resource consumption");
const healing = { type: "heal", healing: { number: 2, denomination: 8, bonus: "4", types: ["healing"] } };
const healingEditor = editor.renderManagedActivitiesGuide({ heal: healing }, { definition: {} });
check(healingEditor.includes('data-managed-guided-key="heal.healing.number"') && !healingEditor.includes('heal.damage.parts.0.number'), "healing edits target native healing data");
check(editor.renderManagedActivityPreview(healing, { definition: {} }).includes("2d8 + 4"), "healing preview shows the configured formula");

// Exercise Save sheet through real item/effect enqueue functions, without a browser.
const result = { textContent: "" };
const item = { itemId: "bite", transferId: "bite", name: "Bite", definition: { quantity: 1 }, state: { quantity: 1 } };
const effect = { id: "prone", name: "Prono" };
const saveName = field("item", "name", "text", "Bite"); saveName.value = "Bite nuovo";
const saveEffect = field("effect", "name", "text", "Prono"); saveEffect.value = "Effetto nuovo";
const saveButton = { disabled: false };
const root = { isConnected: true, dataset: {}, querySelectorAll: selector => selector === "[data-managed-item-form]" ? [batchItem]
    : selector === "[data-managed-effect-form]" ? [batchEffect] : [],
    querySelector: selector => selector === "[data-managed-status]" ? result : selector === "[data-managed-save]" ? saveButton : null };
const batchItem = form([saveName], "item", { dataset: { managedItemId: "bite", managedTransferId: "bite" }, closest: () => null,
    querySelector: selector => selector === "[data-managed-item-result]" ? { textContent: "" } : selector === "[data-managed-item-save]" ? itemButton : null });
const batchEffect = form([saveEffect], "effect", { dataset: { managedEffectId: "prone" }, querySelector: selector => selector === "[data-managed-effect-result]" ? { textContent: "" }
    : selector === "[data-managed-effect-save]" ? effectButton : null, insertAdjacentHTML() {} });
const itemButton = { closest: selector => selector === "[data-managed-item-form]" ? batchItem : root };
const effectButton = { closest: () => batchEffect };
editor.setDocument({ ...copy(actor), definition: { ...actor.definition, items: [item], effects: [effect] } }, true);
const beforeBatch = posts.length;
await editor.saveManagedActorPage(root);
equal(posts.slice(beforeBatch).map(post => post.kind), ["item.update", "effect.update"], "Save sheet includes existing item and effect drafts");
check(!editor.hasManagedUnsavedChanges(root), "saved batch has no unsent fields");
check(!root.inert && !saveButton.disabled, "batch releases controls");

check(editor.managedDossierAsideWidth(970) === 340, "portraits and square illustrations use the side column");
check(editor.managedDossierAsideWidth(628, 20) === editor.managedDossierAsideWidth(970), "opening and full-width chapters align their side columns");
check(970 - editor.managedDossierAsideWidth(970) - 28 >= 360, "side illustrations retain a readable text column");
check(320 - editor.managedDossierAsideWidth(320) - 16 >= 180, "mobile side illustrations leave space for the text");
check(editor.managedDossierAsideWidth(40) <= 40, "illustrations cannot exceed even a very narrow container");

const midiPath = "flags.khuzoe-automations.midiRollConfig";
const midiEntry = {definition: {activities: {attack: {name: "Morso", type: "attack"}, save: {name: "Soffio", type: "save"}}, flags: {"khuzoe-automations": {midiRollConfig: {version: 1, activities: {attack: {enabled: true, attackMaxChance: 20, damageMaxChance: 50}}}}}}};
editor.setDocument({...copy(actor), permissions: {canConfigureMidiRolls: false}});
equal(editor.renderManagedItemJsonControl(midiEntry, null, midiPath, "Tiri"), "", "private controls are absent for non-admins even with a supplied config");
editor.setDocument({...copy(actor), permissions: {canConfigureMidiRolls: true}});
const midiHtml = editor.renderManagedItemJsonControl(midiEntry, null, midiPath, "Tiri");
check(midiHtml.includes("Solo admin") && midiHtml.includes('placeholder="Normale"'), "admin sees simple controls with normal defaults");
check(!midiHtml.includes("activities.save.attackMaxChance"), "save activity has no attack probability input");
// Exercise the complete editor: testing the JSON control alone missed its capability gate.
sandbox.DOMParser = class {
    parseFromString(value) { assert.equal(value, ""); return {body: {innerHTML: "", querySelectorAll: () => []}}; }
};
const legacyMidiEntry = {name: "Morso", itemId: "bite", definition: {activities: {attack: {name: "Morso", type: "attack"}}}};
for (const capability of [undefined, 0, 1]) {
    const definition = copy(actor.definition);
    if (capability !== undefined) definition.editor = {midiRollConfig: capability};
    editor.setDocument({...copy(actor), definition, permissions: {canConfigureMidiRolls: true}});
    const html = editor.renderManagedItemEditor(legacyMidiEntry, null);
    check(html.includes(`data-managed-item-path="${midiPath}"`) && html.includes("20 naturale"), "admin can configure old NPCs without runtime metadata or stored flags");
    check(html.includes('activities.attack.enabled') && !html.includes('activities.attack.enabled" data-managed-guided-type="boolean" checked'), "a legacy ability starts with normal dice and no enabled rule");
}
for (const permissions of [undefined, {canConfigureMidiRolls: false, canEditStats: true}]) {
    editor.setDocument({...copy(actor), permissions, definition: {...copy(actor.definition), editor: {midiRollConfig: 1}}});
    check(!editor.renderManagedItemEditor(midiEntry, null).includes(midiPath), "complete editor hides private configuration for DM and missing admin permission");
}
editor.setDocument({...copy(actor), permissions: {canConfigureMidiRolls: true}});
const pendingMidiConfig = {version: 1, activities: {attack: {enabled: true, attackMaxChance: 75}}};
const pendingMidiHtml = editor.renderManagedItemEditor(legacyMidiEntry, {kind: "item.update", status: "pending", patches: [{path: midiPath, value: pendingMidiConfig}]});
check(pendingMidiHtml.includes('value="75"') && pendingMidiHtml.includes('&quot;attackMaxChance&quot;: 75'), "old snapshots show the queued admin configuration while Foundry has not acknowledged it");
const midiTextarea = {value: JSON.stringify(midiEntry.definition.flags["khuzoe-automations"].midiRollConfig), dispatchEvent() {}};
const midiForm = {querySelector: () => midiTextarea};
sandbox.Event = class {constructor(type) {this.type = type;}};
const chanceControl = {value: "75", dataset: {managedGuidedObject: midiPath, managedGuidedKey: "activities.attack.damageMaxChance", managedGuidedType: "number"}, closest: () => midiForm};
const beforeMidiPosts = posts.length;
editor.syncManagedGuidedControl(chanceControl);
equal(JSON.parse(midiTextarea.value).activities.attack.damageMaxChance, 75, "percentage updates JSON draft");
chanceControl.value = ""; editor.syncManagedGuidedControl(chanceControl);
check(!Object.hasOwn(JSON.parse(midiTextarea.value).activities.attack, "damageMaxChance"), "blank restores normal probability by omitting the field");
const enabledControl = {checked: false, dataset: {managedGuidedObject: midiPath, managedGuidedKey: "activities.attack.enabled", managedGuidedType: "boolean"}, closest: () => midiForm};
editor.syncManagedGuidedControl(enabledControl);
equal(JSON.parse(midiTextarea.value).activities.attack.attackMaxChance, 20, "disable retains configured attack percentage");
equal(posts.length, beforeMidiPosts, "editing probabilities never saves automatically");
editor.syncManagedMidiRollControls({querySelectorAll: () => [chanceControl, enabledControl]}, {activities: {attack: {enabled: true, damageMaxChance: 35}}});
equal([chanceControl.value, enabledControl.checked], [35, true], "JSON edits update guided controls too");
const iconDocument = { ...copy(actor), media: { avatar: { path: "media/campaigns/test/avatar.webp" } }, definition: { items: [
    { itemId: "first", name: "Morso", definition: { img: "icons/first.svg" }, media: { icon: { path: "media/campaigns/test/first.webp" } } },
    { itemId: "second", name: "Morso", definition: { img: "icons/second.svg" }, media: { icon: { path: "media/campaigns/test/second.webp" } } }
] } };
editor.setDocument(copy(iconDocument));
const firstIconEntity = { type: "Item", target: { id: "first" }, base: {}, draft: {} };
equal(editor.resolveMedia("icons/first.svg", firstIconEntity), "resolved:media/campaigns/test/first.webp", "editor uses the site's published icon instead of a Foundry-only path");
equal(editor.resolveMedia("icons/second.svg", { ...firstIconEntity, target: { id: "second" } }), "resolved:media/campaigns/test/second.webp", "items with identical names retain their own icons by stable ID");
equal(editor.resolveMedia("", firstIconEntity), "resolved:media/campaigns/test/first.webp", "a proposal without image metadata can still display its published item icon");
equal(editor.resolveMedia("icons/unknown.svg", { ...firstIconEntity, target: { id: "missing" } }), "resolved:icons/unknown.svg", "unmatched entities retain their original image");
equal(editor.resolveMedia("media/new-preview.webp", { ...firstIconEntity, draft: { img: "media/new-preview.webp" } }), "resolved:media/new-preview.webp", "unsaved image changes override the existing site icon");
equal(editor.resolveMedia("", { ...firstIconEntity, base: { img: "old.webp" }, draft: { img: "" } }), "", "an explicitly removed draft icon is not restored from the published copy");
equal(editor.resolveMedia("", { type: "Actor", base: {}, draft: {} }), "resolved:media/campaigns/test/avatar.webp", "the actor editor can display the published portrait");
equal(editor.resolveMedia("media/reading-mode.webp"), "resolved:media/reading-mode.webp", "ordinary media resolution remains unchanged");
equal(editor.getDocument(), iconDocument, "displaying editor icons never rewrites actor or item data");
console.log(`Managed actor editor: ${assertions} behavioral checks passed.`);
