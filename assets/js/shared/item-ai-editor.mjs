import { openSkillNodeGenerator } from './skill-node-generator.mjs?v=20261207-icone';
import { captureCatalogReview, catalogProposal } from './catalog-item-review.mjs?v=20261122-flag';
import {addCatalogActions, catalogActionKey, catalogActionPlan, catalogMechanicsProposal, catalogMechanicsSource, describeCatalogAction} from './catalog-item-mechanics.mjs?v=20261207-armi';
import {describeCatalogEffect} from './catalog-item-effects.mjs';
import {applyWeaponRules} from './catalog-weapon-rules.mjs';

const labels = {
    summary: 'Descrizione identificata', notes: 'Note della campagna',
    unidentifiedDescription: 'Descrizione non identificata', description: 'Proprietà'
};

function mechanicsReview(source, foundry) {
    function present(result) {
        const proposal = catalogMechanicsProposal(source, result);
        const seen = new Set();
        const selected = [];
        const system = structuredClone(foundry.system);
        for (const [i, row] of proposal.entries.entries()) {
            const entry = source.entries[i];
            const {changes, notes} = applyWeaponRules(system, row.weaponRules);
            row.weaponChanges = changes;
            if (row.action) {
                const key = catalogActionKey(entry, row.action);
                const {conflict, existing, effects} = catalogActionPlan({system, effects:foundry.effects}, entry, row.action);
                if (conflict || seen.has(key)) {
                    row.action = null;
                    notes.push(conflict || 'Già incluso nella proposta.');
                } else {
                    if (existing) {
                        row.extendExisting = true;
                        row.action.effects = effects;
                    }
                    seen.add(key);
                }
            }
            if (row.action || changes.length) selected.push(row.key);
            else if (row.weaponRules?.length && !notes.length) notes.push('Meccaniche già presenti sulla scheda.');
            row.note = [row.note, ...notes].filter(Boolean).join(' ');
        }
        return {...proposal, selected};
    }
    function display(container, draft, change) {
        container.replaceChildren();
        if (draft.entries.some(row => row.action?.effects?.length)) {
            const hint = document.createElement('p');
            hint.textContent = 'Se l’applicazione automatica è attiva, Midi-QOL applica gli effetti ai bersagli. Con la gestione manuale il DM li applica dalla chat di Foundry.';
            container.append(hint);
        }
        for (const [i, row] of draft.entries.entries()) {
            const entry = source.entries[i];
            const section = document.createElement('section');
            section.className = 'catalog-mechanics-row';
            const applicable = row.action || row.weaponChanges?.length;
            const title = document.createElement(applicable ? 'label' : 'strong');
            if (applicable) {
                const check = document.createElement('input');
                check.type = 'checkbox';
                check.dataset.catalogAction = row.key;
                check.checked = draft.selected.includes(row.key);
                check.onchange = () => {
                    draft.selected = draft.selected.filter(key => key !== row.key);
                    if (check.checked) draft.selected.push(row.key);
                    change();
                };
                title.append(check);
            }
            title.append(entry.name);
            section.append(title);
            for (const text of row.weaponChanges || []) {
                const line = document.createElement('p');
                line.textContent = text;
                section.append(line);
            }
            if (row.action) {
                const rule = document.createElement('p');
                rule.textContent = describeCatalogAction(row.action, row.extendExisting);
                section.append(rule);
                for (const effect of row.action.effects || []) {
                    const line = document.createElement('p');
                    line.textContent = describeCatalogEffect(effect);
                    section.append(line);
                }
            }
            if (row.note) {
                const note = document.createElement('p');
                note.textContent = row.note;
                section.append(note);
            }
            const original = document.createElement('details');
            const summary = document.createElement('summary');
            summary.textContent = 'Regola originale';
            original.append(summary, [entry.charges, entry.text].filter(Boolean).join(' · '));
            section.append(original);
            container.append(section);
        }
    }
    const local = present({entries:[]});
    return {source, fields:[], mechanics:{present, display, initial:local.entries.some(row => row.weaponRules?.length) ? local : null}};
}

function openEffectIcon({index, item, itemName, accountId, token, campaignId, current, readEffects, writeEffects}) {
    const effect = readEffects()?.[index];
    if (!effect || typeof effect !== 'object') throw new Error('Effetto non disponibile sulla scheda.');
    const source = JSON.stringify(effect);
    const name = String(effect.name || effect.label || 'Effetto ' + (index + 1));
    const prose = document.createElement('template');
    prose.innerHTML = typeof effect.description === 'string' ? effect.description : '';
    prose.content.querySelectorAll('script, style, .secret, [hidden]').forEach(node => node.remove());
    const description = [prose.content.textContent.trim(), ...(Array.isArray(effect.statuses) ? effect.statuses : [])].filter(Boolean).join('\n');
    function latest() {
        const effects = readEffects();
        const position = effect._id && Array.isArray(effects) ? effects.findIndex(row => row?._id === effect._id) : index;
        if (!current() || JSON.stringify(effects?.[position]) !== source) throw new Error('L’effetto è cambiato. Riapri la sua icona per aggiornarlo.');
        return {effects, position};
    }
    const icon = window.CriptaMedia.publicMediaUrl(effect.img);
    openSkillNodeGenerator({
        catalogItem:true, token, campaignId, accountId, treeKey:String(item.id || itemName), treeName:[itemName,name].join(' · '),
        target:{mode:'effect-icon', id:'effect-' + (effect._id || 'row-' + index), name:name.slice(0,120), description:description.slice(0,12000), icon, source},
        onApply:async ({image, imageId}) => {
            latest();
            const {path} = await window.CriptaMedia.uploadBlob(image, {folder:'items', fileName:'effetto-' + imageId + '.webp', token, campaignId});
            const {effects, position} = latest();
            const url = window.CriptaMedia.publicMediaUrl(path);
            if (!url) throw new Error('Il caricamento non ha restituito un URL utilizzabile in Foundry.');
            writeEffects(effects.map((doc, i) => i === position ? {...doc, img:url} : doc));
        }
    });
}

export async function openItemAiEditor({button, form, item, token, campaignId, resolveImage, applyImage, onReviewApplied, appendProperties, isCurrent, readFoundry, writeFoundry, readEffects, writeEffects}) {
    if (!item || !token) throw new Error('Accedi come DM per usare gli strumenti AI.');
    const field = button.dataset.itemAi;
    const current = () => form.isConnected && button.isConnected && isCurrent();
    const auth = await window.CriptaApp.auth.verify();
    const user = auth?.user;
    const accountId = user?.accountId || user?.id || user?.sub || user?.discordId;
    if (!accountId) throw new Error('Sessione scaduta. Accedi di nuovo alla wiki.');
    if (!current()) return;
    const fieldValue = key => form.querySelector('[data-item-field="' + key + '"], [data-field="' + key + '"]')?.value?.trim() || '';
    const name = fieldValue('name') || item.name || 'Oggetto';
    if (field === 'effect-icon') return openEffectIcon({index:Number(button.dataset.effectIndex), item, itemName:name,
        accountId, token, campaignId, current, readEffects, writeEffects});
    const singleDescription = ['summary', 'unidentifiedDescription'].includes(field);
    const row = button.closest('[data-item-property-row], [data-property-index]');
    const rowIndex = row ? [...form.querySelectorAll('[data-item-property-row], [data-property-index]')].indexOf(row) : '';
    const mechanics = field === 'foundry';
    const readMechanics = () => {
        const {type, subtype, system, effects = []} = readFoundry();
        if (!Array.isArray(effects)) throw new Error('Il campo Effetti attivi richiede un array JSON.');
        return {source:catalogMechanicsSource(captureCatalogReview(form).source, type, system, subtype), system, effects};
    };
    const base = mechanics ? readMechanics() : null;
    const review = mechanics ? mechanicsReview(base.source, base)
        : field === 'whole' || singleDescription || row ? captureCatalogReview(form) : null;
    if (review && !mechanics) {
        review.canAdd = !singleDescription && !/^material[ei]?$/i.test(review.source.type);
        if (singleDescription || row) {
            review.field = row ? 'property-' + rowIndex : field;
            review.fields = review.fields.filter(entry => entry.key === review.field);
        }
    }
    const imageMode = field === 'image';
    const propertyName = row?.querySelector('[data-row-field="name"], [data-property-field="name"]')?.value;
    const input = row ? row.querySelector('textarea') : form.querySelector(`textarea[data-item-field="${field}"], textarea[data-field="${field}"]`);
    const description = imageMode ? fieldValue('summary') : input?.value || '';
    if (!review && !imageMode && !description.trim()) throw new Error('Inserisci il testo da migliorare.');
    const imageField = form.querySelector('[data-item-field="image"], [data-field="image"]');
    const currentImage = () => String(imageField ? imageField.value : item.image || '').trim();
    const imagePath = currentImage();
    const needsImage = review?.fields.some(entry => ['summary', 'unidentifiedDescription'].includes(entry.key) && !entry.original.trim());
    const icon = (imageMode || needsImage) && imagePath ? resolveImage(imagePath) : '';
    if (review) review.needsImage = needsImage;
    const targetName = imageMode || mechanics ? name : propertyName || labels[field];
    openSkillNodeGenerator({
        catalogItem: true, review, token, campaignId, accountId, treeKey: String(item.id || name),
        treeName: imageMode || review ? name : [name, targetName].join(' · '), examples: [],
        target: {mode: mechanics ? 'item-mechanics' : review ? 'item-review' : imageMode ? 'icon' : 'refine', id: field + rowIndex, name: targetName, description, icon,
            source: JSON.stringify(mechanics ? [review.source, base.system, base.effects]
                : review ? [review.source, icon] : [targetName, description, icon])},
        onApply: async proposal => {
            if (!current()) throw new Error('La scheda è cambiata. Riapri la proposta dall’oggetto.');
            if (mechanics) {
                const latest = readMechanics();
                if (JSON.stringify(latest.source) !== JSON.stringify(base.source)) throw new Error('Le regole dell’oggetto sono cambiate. Riapri la proposta.');
                const newDocument = !item.foundry?.itemId && !item.foundry?.uuid;
                const compiled = addCatalogActions(latest, latest.source, proposal, proposal.selected, newDocument);
                const profileChanged = proposal.entries.some(row => proposal.selected.includes(row.key)
                    && row.weaponRules?.some(rule => rule.kind === 'profile' && rule.base === compiled.system.type?.baseItem));
                writeFoundry(compiled, profileChanged);
            } else if (review) {
                const latest = captureCatalogReview(form);
                if ((!proposal.appendOnly && needsImage && currentImage() !== imagePath) || JSON.stringify(latest.source) !== JSON.stringify(review.source)) throw new Error('La scheda è cambiata. Riapri la revisione prima di applicarla.');
                if (review.field) latest.fields = latest.fields.filter(entry => entry.key === review.field);
                const {edits, additions} = catalogProposal(latest.fields, proposal, review.canAdd);
                const properties = additions.map(({name, charges, description, hidden, negative, genial}) => ({
                    name: name.trim(), charges: charges.trim(), description: description.trim(), hidden: hidden === true,
                    genial: genial === true && negative !== true, negative: negative === true
                }));
                edits.forEach(({text}, i) => { latest.fields[i].input.value = text; });
                if (onReviewApplied) {
                    const {source} = captureCatalogReview(form);
                    source.properties.push(...properties);
                    onReviewApplied(source, proposal.appendOnly ? properties : null);
                } else {
                    if (properties.length) appendProperties(properties);
                    edits.forEach((_, i) => latest.fields[i].input.dispatchEvent(new Event('input', {bubbles: true})));
                }
            } else if (imageMode) {
                const result = await window.CriptaMedia.uploadBlob(proposal.image, {
                    folder: 'items', fileName: 'oggetto-' + proposal.imageId + '.webp', token, campaignId
                });
                if (!current()) throw new Error('La scheda è cambiata durante il caricamento. Riapri la proposta dall’oggetto.');
                applyImage(result.path);
            } else {
                if (input.value !== description) throw new Error('Il testo originale è cambiato. Riapri la revisione.');
                input.value = proposal.description;
                input.dispatchEvent(new Event('input', {bubbles: true}));
            }
        }
    });
}
