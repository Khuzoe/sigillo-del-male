import {DOSSIER_NOTES_LIMIT, DOSSIER_CHAPTER_TEXT_LIMIT, dossierOrganizationSource, organizeDossierBlocks} from './dossier-organization.mjs?v=20261221-long-notes';

const pending = new Set(['pending','running','icon-pending','icon-running']);
const entireDossier = ':dossier';
const reviseDossier = ':revision';
const illustrateChapter = ':illustration';
const decorationActions = new Map([
    [':paper', {slot:'paper', subject:'la carta del dossier'}],
    [':engraving', {slot:'engraving', subject:'il profilo inciso'}]
]);
const element = (tag, text) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
};

function dossierExamples(blocks, original, audience, notes) {
    const visibleText = text => text.replace(/%%[\s\S]*?(?:%%|$)/g,'');
    const words = text => new Set(visibleText(text).toLocaleLowerCase('it').match(/[\p{L}\p{N}]{4,}/gu) || []);
    const terms = words([original?.title,original?.text,notes].filter(Boolean).join(' '));
    const position = original ? blocks.indexOf(original) : blocks.length;
    return blocks.map((block,index) => {
        const scope = block.type === 'secret_dossier' ? 'dm' : block.visibility;
        if (block === original || !block.text || (scope === 'dm' && audience !== 'dm')) return null;
        const excerpt = visibleText(block.text).slice(0,900);
        const matches = text => [...words(text)].filter(term=>terms.has(term)).length;
        return {example:{audience:scope,title:block.title,text:excerpt},score:3*matches(block.title)+matches(excerpt),distance:Math.abs(index-position)};
    }).filter(Boolean).sort((a,b)=>b.score-a.score || a.distance-b.distance).slice(0,8).map(entry=>entry.example);
}

async function samplePaperColor(url) {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 12;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#1b181a';
    ctx.fillRect(0, 0, 12, 12);
    // Sample the area behind the face. The saved paper can include a mirrored lower half.
    const w = image.naturalWidth, h = image.naturalHeight;
    ctx.drawImage(image, w * .65, 0, w * .31, Math.min(h, w * .35), 0, 0, 12, 12);
    const pixels = ctx.getImageData(0, 0, 12, 12).data;
    const channels = [[], [], []];
    for (let i = 0; i < pixels.length; i += 4) {
        channels.forEach((values, channel) => values.push(pixels[i + channel]));
    }
    return '#' + channels.map(values => values.sort((a,b) => a-b)[Math.floor(values.length / 2)].toString(16).padStart(2,'0')).join('');
}

export function openDossierWriter({profile, pendingImages, pendingDecoration, hasAvatar, avatarName = profile.name, isEditor, campaign, token, renderChapter, apply, applyDossier, applyImage, applyDecoration, illustrateId}) {
    if (!token) throw new Error('Accedi per modificare il dossier.');
    if (document.querySelector('dialog[data-dossier-writer]')) return;
    if (illustrateId && !profile.blocks.some(block => block.id === illustrateId)) throw new Error('Il capitolo da illustrare non è più disponibile.');
    const opener = document.activeElement;
    const dialog = element('dialog');
    dialog.className = 'npc-avatar-generator dossier-writer';
    dialog.dataset.dossierWriter = '';
    dialog.setAttribute('aria-labelledby','dossier-writer-title');
    dialog.innerHTML = `<header><div><small data-name></small><h2 id="dossier-writer-title">Da appunti a dossier</h2></div><button type="button" data-close aria-label="Chiudi">×</button></header>
        <div class="npc-avatar-generator__body"><fieldset data-inputs>
            <label>Operazione<select data-target><option value="">Organizza nuovi appunti in capitoli</option></select></label>
            <label hidden>Capitolo da illustrare<select data-art-chapter></select></label>
            <label>Visibilità<select data-audience><option value="public">Tutti i lettori del dossier</option><option value="dm">Solo DM</option></select></label>
            <details data-original hidden><summary>Leggi il capitolo attuale</summary><div></div></details>
            <label><span data-notes-label id="dossier-notes-label">Appunti</span><textarea data-notes rows="5" aria-labelledby="dossier-notes-label" aria-describedby="dossier-notes-count"></textarea><small id="dossier-notes-count"></small></label>
            <details data-secret><summary>Appunti riservati al DM</summary><textarea data-secret-notes rows="3" maxlength="${DOSSIER_NOTES_LIMIT}" aria-label="Appunti riservati al DM" aria-describedby="dossier-secret-count"></textarea><small id="dossier-secret-count"></small></details>
            <label class="dossier-check"><input type="checkbox" data-ideas> Suggerisci anche idee nuove da valutare</label>
            <button type="button" data-write>Prepara proposta</button>
        </fieldset><div data-results></div></div>
        <footer><span role="status" aria-live="polite"></span><button type="button" data-stop hidden>Interrompi attesa</button><button type="button" data-apply hidden>Applica alla bozza</button></footer>`;
    const el = selector => dialog.querySelector(selector);
    const target = el('[data-target]'), audience = el('[data-audience]'), results = el('[data-results]');
    const artChapter = el('[data-art-chapter]');
    const status = message => { el('[role="status"]').textContent = message; };
    const notesField = el('[data-notes]'), secretField = el('[data-secret-notes]');
    const formatCount = new Intl.NumberFormat('it-IT').format;
    function countNotes(field) {
        const counter = el('#' + field.getAttribute('aria-describedby'));
        counter.textContent = formatCount(field.value.length) + ' / ' + formatCount(field.maxLength) + ' caratteri';
    }
    for (const field of [notesField, secretField]) {
        field.addEventListener('input', () => {
            countNotes(field);
            if (!active && !el('[data-write]').disabled) status('');
        });
        field.addEventListener('paste', event => {
            if (!event.clipboardData) return;
            // Native maxlength would silently discard the end of the pasted story.
            const pasted = event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
            const size = field.value.length - (field.selectionEnd - field.selectionStart) + pasted.length;
            if (size <= field.maxLength) return;
            event.preventDefault();
            status('Testo non incollato. Con questa aggiunta il campo avrebbe ' + formatCount(size) +
                ' caratteri su ' + formatCount(field.maxLength) + ' disponibili.');
        });
    }
    const rows = [];
    let proposedBlocks = null;
    let proposedImage = null;
    let active = null;
    const urls = new Set();
    const pendingPaper = pendingDecoration?.get('paper');
    const paperUrl = pendingPaper ? URL.createObjectURL(pendingPaper)
        : profile.decoration?.paper ? window.CriptaApp.utils.resolveImageUrl(profile.decoration.paper) : '';
    function clearResults() {
        rows.length = 0;
        proposedBlocks = null;
        proposedImage = null;
        for (const url of urls) URL.revokeObjectURL(url);
        urls.clear(); results.replaceChildren();
        el('[data-apply]').hidden = true;
    }
    if (profile.blocks.length) {
        target.append(new Option('Revisiona il testo dell’intero dossier', reviseDossier));
        target.append(new Option('Riordina capitoli e paragrafi', entireDossier));
        target.append(new Option('Illustra un capitolo esistente', illustrateChapter));
        if (applyDecoration) {
            for (const [value, {slot, subject}] of decorationActions) {
                const exists = pendingDecoration?.has(slot) || profile.decoration?.[slot];
                target.append(new Option((exists ? 'Rigenera ' : 'Genera ') + subject, value));
            }
        }
        const revisions = element('optgroup');
        revisions.label = 'Migliora un capitolo esistente';
        for (const block of profile.blocks) {
            revisions.append(new Option(block.title,block.id));
            artChapter.append(new Option(block.title,block.id));
        }
        target.append(revisions);
        if (illustrateId) { target.value = illustrateChapter; artChapter.value = illustrateId; }
    }
    function source() {
        const id = target.value === illustrateChapter ? artChapter.value : target.value;
        return profile.blocks.find(block => block.id === id);
    }
    const decorationPrompt = window.CriptaImagePrompt?.attach(notesField, {
        actor:profile, token, campaign, title:() => decorationActions.get(target.value)?.subject,
        kind:() => decorationActions.get(target.value)?.slot,
        useAvatar:() => hasAvatar && decorationActions.get(target.value)?.slot === 'engraving',
        context:() => decorationActions.get(target.value)?.slot === 'engraving' ? [] : profile.blocks.filter(block => !block.hidden && block.type !== 'secret_dossier'
            && (block.visibility?.state ?? block.visibility ?? 'public') === 'public')
            .flatMap(block => [block.title,block.text?.slice(0,320)])
    });
    const noteDrafts = new Map();
    let noteKey;
    function configure(resetAudience = true) {
        clearResults();
        const block = source();
        const organizing = target.value === entireDossier;
        const revising = target.value === reviseDossier;
        const illustrating = target.value === illustrateChapter;
        const decoration = decorationActions.get(target.value);
        if (decorationPrompt) decorationPrompt.hidden = !decoration;
        artChapter.closest('label').hidden = !illustrating;
        el('#dossier-writer-title').textContent = decoration ? target.selectedOptions[0].textContent : illustrating ? 'Illustra un capitolo' : 'Da appunti a dossier';
        audience.closest('label').hidden = organizing || revising || illustrating || Boolean(decoration);
        el('[data-ideas]').closest('label').hidden = organizing || revising || illustrating || Boolean(decoration);
        el('[data-write]').hidden = illustrating;
        const missing = decoration?.slot === 'engraving' && (!paperUrl ? 'Genera la carta del dossier e applicala alla bozza per scegliere il colore dei tratti.' : !hasAvatar ? 'Salva un avatar nella scheda per generare il profilo inciso.' : '');
        el('[data-write]').disabled = Boolean(missing);
        el('[data-write]').textContent = decoration ? 'Genera anteprima' : 'Prepara proposta';
        audience.disabled = Boolean(block) || !isEditor;
        if (resetAudience) audience.value = block?.visibility || (isEditor ? 'public' : profile.visibility?.state || 'dm');
        notesField.closest('label').hidden = illustrating;
        if (noteKey) noteDrafts.set(noteKey,[notesField.value,secretField.value]);
        noteKey = JSON.stringify([target.value,audience.value]);
        [notesField.value,secretField.value] = noteDrafts.get(noteKey) || ['',''];
        el('[data-original]').hidden = !block;
        el('[data-original] div').innerHTML = block ? renderChapter(block) : '';
        const hasPrivateChapters = profile.blocks.some(b => b.visibility === 'dm');
        const mixed = hasPrivateChapters && profile.blocks.some(b => b.visibility === 'public');
        el('[data-notes-label]').textContent = organizing ? 'Indicazioni per il riordino (facoltative)'
            : revising && mixed ? 'Indicazioni comuni ai capitoli pubblici e Solo DM (facoltative)'
            : revising || block ? 'Indicazioni per la revisione (facoltative)' : 'Appunti';
        el('[data-secret]').hidden = !isEditor || organizing || illustrating || (revising ? !mixed : audience.value !== 'public');
        const applyButton = el('[data-apply]');
        applyButton.textContent = 'Applica alla bozza';
        notesField.maxLength = decoration ? 1000 : DOSSIER_NOTES_LIMIT;
        countNotes(notesField);
        countNotes(secretField);
        if (decoration) {
            el('[data-secret]').hidden = true;
            el('[data-notes-label]').textContent = decoration.slot === 'engraving' ? 'Indicazioni per l’incisione dall’avatar (facoltative)' : 'Motivo o atmosfera della carta (facoltativo)';
        }
        if (illustrating) {
            const replacing = block.image || block.banner || pendingImages?.has(block.id);
            applyButton.textContent = replacing ? 'Sostituisci immagine nella bozza' : 'Applica immagine alla bozza';
            addIllustrationControls(results, {title:block.title, readText:()=>block.text, standalone:true,
                onImage(file) { proposedImage = {id:block.id,file}; applyButton.hidden = false; }});
        }
        status(missing || '');
    }
    target.onchange = () => configure();
    artChapter.onchange = () => configure();
    audience.onchange = () => configure(false);
    const path = 'api/managed-actors/' + encodeURIComponent(profile.worldId) + '/' + encodeURIComponent(profile.actorId) + '/dossier-ai';
    async function request(suffix, body, signal) {
        const url = new URL(window.CriptaApp.urls.api(path + suffix));
        url.searchParams.set('campaign',campaign);
        const response = await fetch(url,{method:body ? 'POST' : 'GET',cache:'no-store',
            headers:{Authorization:'Bearer ' + token,...(body ? {'Content-Type':body instanceof Blob ? body.type : 'application/json'} : {})},
            body:body instanceof Blob ? body : body ? JSON.stringify(body) : undefined,
            signal:signal ? AbortSignal.any([signal, AbortSignal.timeout(60000)]) : AbortSignal.timeout(60000)});
        if (!response.ok) {
            const error = new Error((await response.json().catch(()=>({}))).error || 'Generatore non disponibile.');
            error.status = response.status;
            throw error;
        }
        return response;
    }
    function controls() {
        el('[data-inputs]').disabled = Boolean(active);
        results.querySelectorAll('[data-art-settings]').forEach(settings => { settings.disabled = Boolean(active); });
        el('[data-stop]').hidden = !active;
        el('[data-close]').disabled = Boolean(active);
        el('[data-apply]').disabled = Boolean(active) || (!proposedImage && !proposedBlocks && !rows.some(row=>row.keep.checked));
    }
    async function generate(body, file, ready) {
        if (active) return;
        const run = {id:crypto.randomUUID(), controller:new AbortController(), started:false};
        const signal = run.controller.signal;
        active = run; controls(); status(file ? 'Caricamento riferimento…' : 'Generazione in corso…');
        try {
            if (body.mode === 'decoration' && body.slot === 'engraving') {
                // The Worker also receives the paper itself when browser sampling is unavailable.
                body.paperColor = await samplePaperColor(paperUrl).catch(() => undefined);
                signal.throwIfAborted();
            }
            if (file) body.concept = (await (await request('/concepts',file,signal)).json()).uploadId;
            signal.throwIfAborted();
            status('Generazione in corso…');
            run.started = true;
            const payload = {...body,requestId:run.id};
            // A dropped acknowledgement may already have queued a paid job.
            const submitted = request('',payload,signal).catch(error=>{
                if (signal.aborted || run.stopping || (error.status && error.status < 500)) throw error;
                return request('',payload,signal);
            });
            run.submitted = submitted;
            let {job} = await (await submitted).json();
            while (pending.has(job.status)) {
                await new Promise(resolve=>setTimeout(resolve,1200));
                signal.throwIfAborted();
                try { job = (await (await request('/'+run.id,undefined,signal)).json()).job; }
                catch (error) {
                    if (signal.aborted || (error.status && error.status < 500)) throw error;
                    status('Connessione interrotta. Riprovo a leggere la stessa proposta…');
                    await new Promise(resolve=>setTimeout(resolve,3000));
                }
            }
            if (run.stopping) return;
            if (job.status !== 'ready' || job.iconError || job.error) throw new Error(job.iconError || job.error || 'Generazione interrotta.');
            const imageProposal = body.mode === 'illustration' || body.mode === 'decoration';
            if (imageProposal) {
                const blob = await (await request('/'+run.id+'/preview',undefined,signal)).blob();
                signal.throwIfAborted();
                if (run.stopping) return;
                ready(new File([blob],'illustrazione.webp',{type:'image/webp'}));
            } else {
                const field = {organize:'organization', revise:'revision', chapter:'chapters'}[body.mode];
                ready(job.draft[field]);
            }
            status(imageProposal ? 'Immagine pronta per l’anteprima.'
                : body.mode === 'chapter' && rows.length > 1 ? rows.length + ' capitoli proposti. Scegli quali includere.' : 'Proposta pronta.');
        } catch (error) {
            if (!run.stopping) status(error.message);
        } finally {
            if (!run.stopping) { active = null; controls(); }
        }
    }
    el('[data-stop]').onclick = async () => {
        const run = active;
        if (!run || run.stopping) return;
        run.stopping = true;
        try {
            if (run.started) {
                await run.submitted.catch(()=>{});
                await request('/'+run.id+'/stop',{});
            }
            status('Attesa interrotta.');
        } catch (error) { status(error.message); }
        finally { run.controller.abort(); active = null; controls(); }
    };
    function addIllustrationControls(parent, {title, readText, direction = '', standalone = false, onImage}) {
        const settings = element('fieldset');
        settings.dataset.artSettings = '';
        settings.setAttribute('aria-label', 'Illustrazione del capitolo');
        settings.innerHTML = `<label>${standalone ? 'Indicazioni per l’immagine (facoltative)' : 'Soggetto e indicazioni'}<textarea data-direction rows="2" maxlength="1500"></textarea></label>
            <label class="dossier-check"><input type="checkbox" data-avatar> <span data-avatar-label></span></label>
            <label>Allega un’immagine di riferimento (facoltativa)<input type="file" data-reference accept="image/png,image/jpeg,image/webp"></label>
            <label data-ref-note hidden>Chi o cosa rappresenta l’immagine allegata?<input maxlength="500" placeholder="Nome del personaggio, luogo o dettaglio da riprendere"></label>
            <button type="button" data-draw>Genera illustrazione</button><img data-picture alt="Illustrazione proposta" hidden>
            ${standalone ? '' : '<label class="dossier-check" data-include hidden><input type="checkbox"> Includi questa illustrazione</label>'}`;
        parent.append(settings);
        const get = selector => settings.querySelector(selector);
        const directions = get('[data-direction]'), ref = get('[data-reference]'), picture = get('[data-picture]');
        directions.value = direction;
        window.CriptaImagePrompt?.attach(directions, {actor:profile, token, campaign,
            title:title || 'Illustrazione del capitolo', kind:'dossier-art',
            useAvatar:() => hasAvatar && get('[data-avatar]').checked,
            context:() => [title, get('[data-ref-note] input').value, readText()]});
        if (standalone) directions.placeholder = 'Lascia vuoto per scegliere il soggetto dal capitolo.';
        get('[data-avatar]').closest('label').hidden = !hasAvatar;
        get('[data-avatar-label]').textContent = avatarName ? 'Usa l’avatar di ' + avatarName : 'Usa l’avatar del personaggio';
        const note = get('[data-ref-note] input');
        ref.onchange = () => {
            note.value = '';
            get('[data-ref-note]').hidden = !ref.files.length;
        };
        let previewUrl;
        get('[data-draw]').onclick = () => {
            const subject = directions.value.trim() || (standalone ? 'Scegli una scena, un luogo o un oggetto centrale del capitolo e illustralo.' : '');
            if (!subject) { status('Descrivi il soggetto da illustrare.'); directions.focus(); return; }
            const file = ref.files[0];
            if (file && (file.size > 12*1024*1024 || !['image/png','image/jpeg','image/webp'].includes(file.type))) { status('Scegli un PNG, JPEG o WebP fino a 12 MB.'); return; }
            generate({mode:'illustration',title,text:readText(),direction:subject,useAvatar:get('[data-avatar]').checked,
                referenceNote:file ? note.value.trim() : ''},file,image=>{
                if (previewUrl) { URL.revokeObjectURL(previewUrl); urls.delete(previewUrl); }
                previewUrl = URL.createObjectURL(image); urls.add(previewUrl);
                picture.src = previewUrl; picture.hidden = false;
                if (!standalone) { get('[data-include]').hidden = false; get('[data-include] input').checked = true; }
                get('[data-draw]').textContent = 'Rigenera illustrazione';
                onImage(image);
            });
        };
    }

    function appendChapter(chapter, original) {
        const card = element('fieldset');
        card.className = 'dossier-proposal';
        card.innerHTML = `<legend><label class="dossier-check"><input type="checkbox" data-keep checked> <span></span></label></legend>
            <div data-reading></div><div data-options></div>
            <details data-art><summary>Illustrazione facoltativa</summary></details>`;
        results.append(card);
        const get = selector => card.querySelector(selector);
        get('legend span').textContent = chapter.audience === 'dm' ? 'Includi capitolo · Solo DM' : 'Includi capitolo · Tutti i lettori';
        const keep = get('[data-keep]');
        keep.onchange = controls;
        const row = {chapter, id:chapter.original ? original?.id : '', keep, card, file:null, choices:[]};
        rows.push(row);
        function showText() {
            row.text = [chapter.text,...row.choices.filter(choice=>choice.input.checked).map(choice=>choice.text)].join('\n\n');
            get('[data-reading]').innerHTML = renderChapter({...original,type:chapter.original ? original.type : 'lore',
                image:'',banner:'',title:chapter.title,text:row.text,visibility:chapter.audience});
        }
        if (chapter.ideas.length) get('[data-options]').append(element('strong','Idee facoltative'));
        for (const idea of chapter.ideas) {
            const label = element('label'); label.className = 'dossier-check';
            const input = element('input'); input.type = 'checkbox'; input.onchange = showText;
            label.append(input,idea); get('[data-options]').append(label); row.choices.push({input,text:idea});
        }
        showText();
        const art = get('[data-art]');
        art.open = Boolean(chapter.visual);
        addIllustrationControls(art, {title:chapter.title, readText:()=>row.text, direction:chapter.visual, onImage:file=>{ row.file = file; }});
    }
    function showOrganization(dossier, plan) {
        const proposed = organizeDossierBlocks(dossier.blocks, plan);
        clearResults();
        const overview = element('section');
        overview.append(element('h3', 'Sintesi per chi modifica'), element('p', plan.overview));
        results.append(overview, element('h3', 'Ordine proposto'));
        const list = element('ol');
        list.className = 'dossier-order';
        let changed = false;
        proposed.forEach((block, position) => {
            const from = plan.order[position];
            const original = profile.blocks[from];
            const item = element('li');
            item.append(element('strong', block.title));
            const info = [block.audience === 'dm' ? 'Solo DM' : 'Tutti i lettori'];
            if (from !== position) info.push('prima in posizione ' + (from + 1));
            item.append(element('small', info.join(' · ')));
            if (block.text !== original.text) {
                const details = element('details');
                details.append(element('summary', 'Confronta i paragrafi'));
                for (const [label, text] of [['Testo attuale', original.text], ['Testo proposto', block.text]]) {
                    details.append(element('strong', label), element('p', text || 'Nessun testo'));
                }
                item.append(details);
            }
            if (from !== position || block.text !== original.text) changed = true;
            list.append(item);
        });
        results.append(list);
        if (changed) {
            proposedBlocks = proposed.map((block, i) => ({...profile.blocks[plan.order[i]], text:block.text}));
            el('[data-apply]').hidden = false;
        } else results.append(element('p', 'La proposta conferma l’ordine e i paragrafi attuali.'));
        results.scrollIntoView({block:'nearest'});
    }

    function showRevision(revision) {
        clearResults();
        const next = [];
        const list = element('ol');
        list.className = 'dossier-revision';
        const reading = block => {
            const node = element('div');
            node.innerHTML = renderChapter({...block, image:'', banner:''});
            return node;
        };
        for (const group of revision.groups) {
            const originals = group.sources.map(index => profile.blocks[index]);
            const anchor = originals[0];
            const dm = anchor.visibility === 'dm';
            const item = element('li');
            const labels = [dm ? 'Solo DM' : 'Tutti i lettori'];
            if (originals.length > 1) labels.push('Accorpa ' + originals.length + ' capitoli');
            if (group.chapters.length > 1) labels.push('Divide in ' + group.chapters.length + ' capitoli');
            item.append(element('small', labels.join(' · ')));
            const before = element('details');
            before.append(element('summary', originals.length > 1 ? 'Confronta i capitoli originali' : 'Confronta con l’originale'));
            originals.forEach(block => before.append(reading(block)));
            for (const [i, chapter] of group.chapters.entries()) {
                const base = i === 0 ? anchor : {type:dm ? 'secret_dossier' : 'lore', visibility:dm ? 'dm' : 'public'};
                const revised = {...base, title:chapter.title, text:chapter.text};
                next.push(revised);
                item.append(reading(revised));
            }
            item.append(before);
            list.append(item);
        }
        results.append(element('h3','Revisione proposta'));
        for (const note of revision.summaries) {
            const label = note.audience === 'dm' ? 'Capitoli Solo DM' : 'Capitoli pubblici';
            if (revision.summaries.length > 1) results.append(element('strong',label));
            results.append(element('p',note.text));
        }
        results.append(list);
        const changed = next.length !== profile.blocks.length || next.some((block, i) => {
            const original = profile.blocks[i];
            return block.id !== original.id || block.title !== original.title || block.text !== original.text;
        });
        if (changed) {
            proposedBlocks = next;
            el('[data-apply]').hidden = false;
        } else results.append(element('p','La proposta conferma i testi e l’ordine attuali.'));
        results.scrollIntoView({block:'nearest'});
    }

    el('[data-write]').onclick = () => {
        const original = source();
        const notes = notesField.value.trim();
        const secretNotes = el('[data-secret]').hidden ? '' : secretField.value.trim();
        const decoration = decorationActions.get(target.value);
        if (decoration) {
            const engraving = decoration.slot === 'engraving';
            const paperPath = engraving && !pendingPaper ? profile.decoration?.paper : undefined;
            generate({mode:'decoration', slot:decoration.slot, direction:notes, paperPath}, engraving ? pendingPaper : null, file => {
                clearResults();
                proposedImage = {slot:decoration.slot, file};
                const picture = element('img');
                picture.dataset.picture = '';
                picture.alt = decoration.slot === 'paper' ? 'Carta proposta per il dossier' : 'Profilo inciso proposto';
                picture.src = URL.createObjectURL(file);
                urls.add(picture.src);
                if (engraving) {
                    picture.style.backgroundImage = 'url(' + JSON.stringify(paperUrl) + ')';
                    picture.className = 'dossier-engraving-preview';
                    const preview = element('figure');
                    preview.append(picture, element('figcaption', 'Anteprima sulla carta del dossier'));
                    results.append(preview);
                } else results.append(picture);
                el('[data-apply]').hidden = false;
            });
            return;
        }
        if (target.value === entireDossier || target.value === reviseDossier) {
            clearResults();
            const mode = target.value === reviseDossier ? 'revise' : 'organize';
            const dossier = dossierOrganizationSource(profile, pendingImages, mode);
            if (mode === 'revise') generate({mode, dossier, notes, secretNotes}, null, showRevision);
            else generate({mode, dossier, notes}, null, plan => showOrganization(dossier, plan));
            return;
        }
        if (!original?.text && !notes && !secretNotes) { status('Inserisci gli appunti da rielaborare.'); notesField.focus(); return; }
        const examples = dossierExamples(profile.blocks,original,audience.value,notes);
        generate({mode:'chapter',audience:audience.value,source:original ? {title:original.title,text:original.text} : null,
            notes, secretNotes, examples, ideas:el('[data-ideas]').checked},null,chapters=>{
            clearResults();
            chapters.forEach(chapter=>appendChapter(chapter,original));
            el('[data-apply]').hidden = false;
            results.scrollIntoView({block:'nearest'});
        });
    };
    el('[data-apply]').onclick = () => {
        try {
            if (proposedImage) {
                if (proposedImage.slot) applyDecoration(proposedImage.slot, proposedImage.file);
                else applyImage(proposedImage.id,proposedImage.file);
                dialog.close();
                return;
            }
            if (proposedBlocks) {
                applyDossier(proposedBlocks);
                dialog.close();
                return;
            }
            const selected = rows.filter(row=>row.keep.checked).map(row=>({id:row.id,title:row.chapter.title,
                text:row.text,audience:row.chapter.audience,image:row.card.querySelector('[data-include] input').checked ? row.file : null}));
            if (!selected.length) return;
            const oversized = selected.find(row => row.text.length > DOSSIER_CHAPTER_TEXT_LIMIT);
            if (oversized) {
                status('«' + oversized.title + '» supera i ' + formatCount(DOSSIER_CHAPTER_TEXT_LIMIT) + ' caratteri. Deseleziona una delle idee facoltative.');
                return;
            }
            apply(selected); dialog.close();
        } catch (error) { status(error.message); }
    };
    el('[data-close]').onclick = () => dialog.close();
    dialog.addEventListener('cancel',event=>{ if (active) event.preventDefault(); });
    dialog.addEventListener('close',()=>{ clearResults(); if (pendingPaper) URL.revokeObjectURL(paperUrl); dialog.remove(); if(opener?.isConnected) opener.focus(); },{once:true});
    el('[data-name]').textContent = profile.name;
    configure(); document.body.append(dialog); dialog.showModal();
    el(illustrateId ? '[data-direction]' : '[data-notes]').focus();
}
