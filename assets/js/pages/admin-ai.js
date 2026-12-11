window.CriptaApp.onPageReady('admin-ai', async () => {
    const root = document.querySelector('.ai-settings');
    if (!root || root.dataset.ready) return;
    root.dataset.ready = 'true';
    const el = key => root.querySelector('[data-ai-' + key + ']');
    const form = root.querySelector('form'), path = 'api/admin/ai-settings';
    const api = window.CriptaApp.api, auth = window.CriptaApp.auth;
    const options = () => ({token:auth.getToken(), cache:false, withCampaign:false});
    const drafts = new Map(), rows = new Map();
    const poseLabels = {'npc-idle':' · a riposo', 'npc-hover':' · al passaggio del mouse'};
    const nameOf = entry => entry.label + (poseLabels[entry.id] || '');
    const manualModel = '@manual';
    let entries = [], current, busy = false;
    let models = [], modelState = 'idle', modelNotice = '';
    let editor, localModelIds, imageQualityLevels, resolveImageQuality;
    try {
        const [{mountPromptEditor}, catalog] = await Promise.all([
            import('../shared/admin-prompt-editor.mjs?v=20261211-dossier-art-references'),
            import('../shared/ai-model-catalog.mjs?v=20261202-qualita')
        ]);
        ({localModelIds, imageQualityLevels, resolveImageQuality} = catalog);
        editor = mountPromptEditor(root, edit);
    } catch {
        el('status').textContent = 'Impossibile caricare l’editor dei prompt. Ricarica la pagina per riprovare.';
        return;
    }

    function renderList() {
        const table = el('table'), groups = new Map();
        rows.clear();
        for (const body of [...table.tBodies]) body.remove();
        for (const entry of entries) {
            if (!groups.has(entry.group)) {
                const group = table.createTBody(), heading = document.createElement('th');
                heading.scope = 'rowgroup'; heading.colSpan = 2; heading.textContent = entry.group;
                group.insertRow().append(heading); groups.set(entry.group, group);
            }
            const row = groups.get(entry.group).insertRow(), feature = document.createElement('th');
            const button = document.createElement('button');
            button.type = 'button'; button.dataset.feature = entry.id; button.textContent = nameOf(entry);
            feature.scope = 'row'; feature.append(button); row.append(feature);
            const mark = document.createElement('small'); feature.append(mark);
            button.onclick = () => { if (!busy) { select(entry); el('title').focus(); } };
            const cell = row.insertCell();
            cell.append(el('row-controls').content.cloneNode(true));
            const part = key => cell.querySelector('[data-row-' + key + ']');
            const choice = part('choice'), field = part('model'), save = part('save'), reload = part('reload');
            const quality = part('quality');
            const controls = {entry, button, mark, choice, field, quality, save, reload, feedback:part('feedback'), message:''};
            rows.set(entry.id, controls);
            choice.setAttribute('aria-label', 'Modello per ' + nameOf(entry));
            field.setAttribute('aria-label', 'ID del modello per ' + nameOf(entry));
            quality.setAttribute('aria-label', 'Qualità immagine per ' + nameOf(entry));
            save.setAttribute('aria-label', 'Salva impostazioni per ' + nameOf(entry));
            bindPicker(entry, choice, field, quality, () => {
                controls.message = '';
                remember(entry, {model:field.value, ...(entry.quality !== undefined && {quality:quality.value})});
                updateRow(controls);
            });
            save.onclick = () => saveEntry(entry, true);
            reload.onclick = () => load(entry.id);
            updateRow(controls);
        }
    }

    function updateRow(controls) {
        const {entry, button, mark, choice, field, quality, save, reload, feedback, message} = controls;
        const draft = drafts.get(entry.id);
        const changed = draft && (draft.model !== entry.model || draft.quality !== entry.quality);
        const promptChanged = draft && (draft.prompt !== entry.prompt || draft.instructions !== entry.instructions);
        mark.textContent = promptChanged ? 'Bozza del prompt' : '';
        if (!reload.hidden) reload.textContent = promptChanged ? 'Scarta le bozze della riga e ricarica' : 'Ricarica impostazioni salvate';
        for (const control of [button, choice, field, reload]) control.disabled = busy;
        quality.disabled = busy || entry.quality === undefined;
        save.hidden = !changed;
        save.disabled = busy || !draft?.model || !field.validity.valid || !quality.validity.valid;
        feedback.textContent = message || quality.validationMessage || (changed ? 'Modifiche da salvare.' : '');
    }

    // The models endpoint returns IDs, not supported endpoints or generation options.
    // Keep common families in the short list. The manual field searches the full catalog.
    function suggestedModel(entry, id) {
        const image = entry.modelFamily ? entry.modelFamily === 'image' : entry.defaults.model.startsWith('gpt-image-');
        if (image) {
            if (/^(npc-|actor-)/.test(entry.id) || entry.id === 'tile') {
                return /^gpt-image-2\.[56]-(flare|sunburst)(-|$)/.test(id);
            }
            return id.startsWith('gpt-image-');
        }
        return /^gpt-[56](\.\d+)?(-(mini|nano|luna|sol|terra|astra))?(-\d{4}-\d{2}-\d{2})?$/.test(id)
            || /^o[34](-mini)?(-\d{4}-\d{2}-\d{2})?$/.test(id);
    }

    function catalogIds() {
        return modelState === 'ready' ? models : [...new Set([...localModelIds(entries), ...models])];
    }

    function renderOptions(entry, choice, field, manual, candidates = catalogIds()) {
        choice.replaceChildren();
        const live = modelState === 'ready';
        const missing = live && !models.includes(entry.model);
        choice.add(new Option(entry.model + (missing ? ' · in uso, assente dal catalogo' : ' · in uso'), entry.model));
        if (entry.defaults.model !== entry.model) choice.add(new Option(entry.defaults.model + ' · predefinito', entry.defaults.model));
        const group = document.createElement('optgroup');
        group.label = live ? 'Dal catalogo OpenAI per questa famiglia' : 'Opzioni locali · accesso da verificare';
        for (const id of candidates) {
            if (id !== entry.model && id !== entry.defaults.model && suggestedModel(entry, id)) group.append(new Option(id, id));
        }
        if (group.childElementCount) choice.append(group);
        if (!manual && field.value && ![...choice.options].some(option => option.value === field.value)) {
            const label = live && !models.includes(field.value) ? field.value + ' · assente dal catalogo' : field.value;
            choice.add(new Option(label, field.value));
        }
        choice.add(new Option('Altro modello…', manualModel));
        choice.value = manual ? manualModel : field.value;
        field.closest('label').hidden = !manual;
    }

    function renderQuality(entry, field, model, value) {
        field.closest('label').hidden = entry.quality === undefined;
        field.setCustomValidity('');
        field.replaceChildren();
        if (entry.quality === undefined) return;
        const base = resolveImageQuality({baseQuality:entry.baseQuality, model});
        let label = 'Dal generatore · ' + base;
        if (['npc-avatar', 'npc-token', 'actor-avatar', 'actor-token', 'tile'].includes(entry.id)) label = 'Dal modulo · di base ' + base;
        if (entry.id === 'ability-icon') label = 'Dal generatore · medium o high';
        field.add(new Option(label, ''));
        const levels = imageQualityLevels(model);
        for (const level of levels) field.add(new Option(level === 'auto' ? 'auto · decide il modello' : level, level));
        if (value && !levels.includes(value)) {
            field.add(new Option(value + ' · non disponibile', value));
            field.lastElementChild.disabled = true;
            field.setCustomValidity('Scegli una qualità disponibile per questo modello.');
        }
        field.value = value;
    }

    function bindPicker(entry, choice, field, quality, changed) {
        const draft = drafts.get(entry.id) || entry;
        field.value = draft.model;
        renderOptions(entry, choice, field, !field.value);
        renderQuality(entry, quality, field.value, draft.quality);
        const modelChanged = () => { renderQuality(entry, quality, field.value, quality.value); changed(); };
        field.oninput = modelChanged;
        quality.onchange = () => { quality.setCustomValidity(''); changed(); };
        choice.onchange = () => {
            const manual = choice.value === manualModel;
            field.value = manual ? '' : choice.value;
            field.closest('label').hidden = !manual;
            if (manual) field.focus();
            modelChanged();
        };
    }

    function refreshModels() {
        const ids = catalogIds();
        el('model-ids').replaceChildren(...ids.map(id => new Option(id, id)));
        for (const {entry, choice, field} of rows.values()) {
            renderOptions(entry, choice, field, choice.value === manualModel, ids);
        }
        if (current) renderOptions(current, el('model-choice'), el('model'), !el('custom').hidden, ids);
        el('model-status').textContent = modelState === 'local' ? modelNotice : modelState === 'loading' ? 'Caricamento dei modelli da OpenAI…' : '';
        el('model-retry').hidden = modelState !== 'local';
    }

    async function loadModels() {
        if (modelState === 'loading' || modelState === 'ready') return;
        modelState = 'loading'; refreshModels();
        try {
            const result = await api.get('api/admin/ai-models', options());
            if (!Array.isArray(result.models)) throw new Error('Catalogo non disponibile.');
            models = result.models;
            modelState = result.source === 'local' ? 'local' : 'ready';
            modelNotice = result.notice || 'Il catalogo OpenAI è temporaneamente indisponibile.';
        } catch (error) {
            models = [];
            modelNotice = error.payload?.error || 'Il catalogo OpenAI è temporaneamente indisponibile.';
            modelState = 'local';
        }
        refreshModels();
    }

    function updateActions() {
        el('quality').disabled = busy || current?.quality === undefined;
        el('save').disabled = busy || !drafts.has(current?.id) || !editor.valid || !el('model').validity.valid || !el('quality').validity.valid;
        el('reset').disabled = busy || !current || (el('model').value === current.defaults.model && el('prompt').value === current.defaults.prompt && !el('instructions').value && !el('quality').value);
        for (const key of ['back', 'model-choice', 'instructions', 'prompt', 'model', 'reload']) el(key).disabled = busy;
        if (typeof current?.instructions !== 'string') el('instructions').disabled = true;
        if (!el('overview').hidden) for (const row of rows.values()) updateRow(row);
    }

    function select(entry) {
        current = entry;
        const draft = drafts.get(entry.id) || entry;
        el('overview').hidden = true; el('editor').hidden = false;
        el('title').textContent = nameOf(entry);
        bindPicker(entry, el('model-choice'), el('model'), el('quality'), edit);
        editor.select(entry, draft);
        el('feedback').textContent = drafts.has(entry.id) ? 'Modifiche da salvare.' : '';
        el('status').textContent = typeof entry.instructions === 'string' ? '' : 'Le istruzioni aggiuntive richiedono l’aggiornamento del servizio. Puoi già modificare il prompt di base e il modello.';
        el('reload').hidden = true; updateActions();
    }

    function remember(entry, changes) {
        const {model, prompt, instructions, quality, revision} = drafts.get(entry.id) || entry;
        const draft = {model, prompt, instructions, quality, revision, ...changes};
        if (draft.model === entry.model && draft.prompt === entry.prompt && draft.instructions === entry.instructions && draft.quality === entry.quality) drafts.delete(entry.id);
        else drafts.set(entry.id, draft);
    }
    function edit() {
        const changes = {model:el('model').value, prompt:el('prompt').value};
        if (current.quality !== undefined) changes.quality = el('quality').value;
        if (typeof current.instructions === 'string') changes.instructions = el('instructions').value;
        remember(current, changes);
        el('feedback').textContent = el('quality').validationMessage || (drafts.has(current.id) ? 'Modifiche da salvare.' : '');
        updateActions();
    }
    el('model-retry').onclick = loadModels;
    function showOverview() {
        const last = current;
        current = null; renderList();
        el('editor').hidden = true; el('overview').hidden = false;
        el('status').textContent = ''; el('reload').hidden = true;
        if (last) el('table').querySelector('[data-feature="' + last.id + '"]')?.focus();
    }
    el('back').onclick = showOverview;
    el('reset').onclick = () => {
        el('model').value = current.defaults.model; renderOptions(current, el('model-choice'), el('model'), false);
        renderQuality(current, el('quality'), current.defaults.model, current.defaults.quality);
        editor.select(current, current.defaults); edit();
    };
    async function saveEntry(entry, fromList) {
        const draft = drafts.get(entry.id), row = rows.get(entry.id);
        if (busy || !draft || (!fromList && !editor.valid)) return;
        const change = fromList
            ? {model:draft.model, quality:draft.quality, prompt:entry.prompt, instructions:entry.instructions, revision:draft.revision}
            : draft;
        busy = true; updateActions();
        try {
            const result = await api.request(path, {...options(), method:'PUT', body:{id:entry.id, ...change}});
            const modelChanged = change.model !== entry.model;
            Object.assign(entry, change, {revision:result.revision});
            remember(entry, {...draft, revision:result.revision});
            el('reload').hidden = true; el('status').textContent = '';
            row.reload.hidden = true;
            row.field.value = entry.model;
            renderOptions(entry, row.choice, row.field, false);
            renderQuality(entry, row.quality, entry.model, entry.quality);
            row.message = 'Impostazioni salvate.';
            if (!fromList) {
                renderOptions(entry, el('model-choice'), el('model'), false);
                el('feedback').textContent = 'Modifiche salvate per tutte le campagne.';
            }
            if (modelChanged && modelState === 'local') refreshModels();
        } catch (error) {
            if (fromList) { row.message = error.message; row.reload.hidden = error.status !== 409; }
            else { el('status').textContent = error.message; el('reload').hidden = error.status !== 409; }
        } finally {
            busy = false; updateActions();
            if (fromList && row.save.hidden) row.choice.focus();
        }
    }

    form.onsubmit = event => {
        event.preventDefault();
        if (current) saveEntry(current, false);
    };

    async function load(discardId) {
        if (busy) return;
        if (!auth.getToken()) {
            el('status').textContent = 'Accedi con un account amministratore.';
            el('reload').hidden = false;
            return;
        }
        busy = true; updateActions();
        try {
            const result = await api.get(path, options());
            if (!result.entries?.length) throw new Error('Nessun generatore disponibile.');
            entries = result.entries;
            if (discardId) drafts.delete(discardId);
            const requested = discardId ? current?.id : new URLSearchParams(location.search).get('generatore');
            const entry = entries.find(entry => entry.id === requested);
            if (entry) { renderList(); select(entry); } else showOverview();
            if (modelState === 'idle') loadModels();
        } catch (error) {
            const denied = [401, 403].includes(error.status);
            el('status').textContent = denied ? 'Accesso riservato all’admin globale.' : error.message;
            if (denied) { entries = []; drafts.clear(); current = null; el('overview').hidden = true; el('editor').hidden = true; form.reset(); renderList(); }
            el('reload').hidden = denied;
        } finally { busy = false; updateActions(); }
    }
    el('reload').onclick = () => load(current?.id);
    load();
});
