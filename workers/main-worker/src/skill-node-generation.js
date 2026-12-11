import {readAiSettings, renderConfiguredPrompt} from './ai-settings.js';
import {handleConceptImage, resolveOptionalIconReferences, UPLOAD_ID, MAX_BYTES} from './concept-images.js';
import {fetchGeneration, readGenerationResponse, readStructuredGeneration, responseMetadata} from './ai-generation-errors.js';
import {avatarReferenceKey} from './avatar-generation.js';
import {generationStopResponse} from './generation-lifecycle.js';
import {MAX_SHEET_JOB_BYTES} from './npc-sheet-job-storage.js';
import {catalogReviewSource} from './catalog-item-review.js';
import {readCatalogMechanicsSource} from '../../../assets/js/shared/catalog-item-mechanics.mjs';
import {dossierSections, dossierArt, dossierDecorationArt, dossierDecorationKey, readFullDossier} from './dossier-generation.js';
import {readDossierRevision} from './dossier-revision.js';
import {validPreviewSlot} from './skill-node-previews.js';

const replyError = (error, status = 400) => Response.json({ok: false, error}, {status, headers: {'Cache-Control': 'private, no-store'}});
const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
function field(value, max, label, optional = false) {
    if (typeof value !== 'string' || value.length > max || (!optional && !value.trim())) throw new Error(`Campo non valido: ${label} (massimo ${max} caratteri).`);
    return value.trim();
}
const revisionSchema = {
    type: 'object', additionalProperties: false, required: ['name', 'description', 'questions'],
    properties: {name: {type: 'string'}, description: {type: 'string'}, questions: {type: 'array', items: {type: 'string'}}}
};
const newNodeSchema = {
    ...revisionSchema,
    required: [...revisionSchema.required, 'flavor'],
    properties: {...revisionSchema.properties, flavor: {type: 'string', description: 'Sottotitolo narrativo del nodo, in una frase breve.'}}
};

function reviewTargets(tree, targets) {
    if (!tree || typeof tree.name !== 'string' || !Array.isArray(tree.nodes) || !Array.isArray(targets) || !targets.length) throw new Error('Albero o selezione non validi.');
    const levels = new Map();
    for (const node of tree.nodes) {
        if (!node || typeof node.name !== 'string' || !Array.isArray(node.levels)) throw new Error('Nodo non valido.');
        for (const [i, level] of node.levels.entries()) {
            if (typeof level?.key !== 'string' || typeof level.description !== 'string' || levels.has(level.key)) throw new Error('Livello non valido.');
            levels.set(level.key, i === 0 && node.template ? node.template.text : level.description);
        }
    }
    const selected = new Map();
    for (const {key, text, icon} of targets) {
        if (!levels.has(key) || selected.has(key) || typeof text !== 'boolean' || typeof icon !== 'boolean' || !(text || icon)) throw new Error('Obiettivo di revisione non valido.');
        const original = levels.get(key);
        if (typeof original !== 'string' || (text && !original.trim())) throw new Error('Testo da rivedere non valido.');
        selected.set(key, {text, icon, original});
    }
    return selected;
}

export async function reviewSkillTree(job, env, signal) {
    const {tree, targets, previousMotifs, visualStyle, referenceNotes} = job.review;
    const selected = reviewTargets(tree, targets);
    const itemSchema = {type: 'object', additionalProperties: false, required: ['key', 'description', 'visual'],
        properties: {key: {type: 'string'}, description: {type: 'string'}, visual: {type: 'string'}}};
    const config = await readAiSettings(env, 'tree');
    const response = await fetchGeneration('https://api.openai.com/v1/responses', {
        method: 'POST', signal: AbortSignal.any([signal, AbortSignal.timeout(180000)]),
        headers: {Authorization: 'Bearer ' + env.OPENAI_API_KEY, 'Content-Type': 'application/json'},
        body: JSON.stringify({model:config.model, store: false, reasoning: {effort: 'low'}, max_output_tokens: 16000,
            instructions: renderConfiguredPrompt(config, {references: referenceNotes?.length}),
            input: JSON.stringify({tree, targets, previousMotifs, visualStyle, direction: job.details,
                ...(referenceNotes?.length ? {optionalImageNotesForRelevantIconsOnly: referenceNotes} : {})}),
            text: {format: {type: 'json_schema', name: 'skill_tree_review', strict: true, schema: {type: 'object', additionalProperties: false,
                required: ['visualStyle', 'proposals'], properties: {
                    visualStyle: {type: 'string', description: 'Se sono richieste icone, indica in una frase una palette, materiali e luce comuni a tutto l’albero. Riutilizza lo stile già fornito. Altrimenti restituisci la stringa vuota.'},
                    proposals: {type: 'array', items: itemSchema}}}}}})
    });
    return readStructuredGeneration(await readGenerationResponse(response), value => {
        if (!Array.isArray(value?.proposals) || value.proposals.length !== selected.size) throw new Error('Revisione incompleta.');
        const markers = text => (text.match(/⟦\d+⟧/g) || []).sort().join('|');
        const proposals = value.proposals.map(row => {
            const target = selected.get(row.key);
            if (!target) throw new Error('Nodo inatteso.');
            selected.delete(row.key);
            const description = target.text ? field(row.description, 12000, 'descrizione') : '';
            if (target.text && markers(description) !== markers(target.original)) throw new Error('Variabili dei gradi non valide.');
            return {key: row.key, description, visual: target.icon ? field(row.visual, 1500, 'indicazioni visive') : ''};
        });
        return {proposals, visualStyle: visualStyle || (targets.some(t => t.icon) ? field(value.visualStyle, 500, 'stile delle icone') : '')};
    }, responseMetadata(response));
}

export async function rewriteSkillNode(job, env, signal) {
    const catalogItem = job.context.purpose === 'catalog-item';
    const newNode = !catalogItem && !job.nodeSource;
    const config = await readAiSettings(env, catalogItem ? 'item-text' : newNode ? 'node-create' : 'node-revise');
    const input = catalogItem
        ? {testoOggetto: job.nodeSource, indicazioni: job.details}
        : job.nodeSource ? {livello: job.nodeSource, indicazioni: job.details, esempi: job.examples}
        : {appunti: job.details, esempi: job.examples};
    const response = await fetchGeneration('https://api.openai.com/v1/responses', {
        method: 'POST', signal: AbortSignal.any([signal, AbortSignal.timeout(180000)]),
        headers: {Authorization: `Bearer ${env.OPENAI_API_KEY}`, 'Content-Type': 'application/json'},
        body: JSON.stringify({model:config.model, store: false, reasoning: {effort: 'low'}, max_output_tokens: 6500,
            instructions: renderConfiguredPrompt(config),
            input: JSON.stringify(input),
            text: {format: {type: 'json_schema', name: 'skill_tree_node', strict: true, schema: newNode ? newNodeSchema : revisionSchema}}})
    });
    return readStructuredGeneration(await readGenerationResponse(response), value => {
        if (!Array.isArray(value?.questions) || value.questions.length > 12) throw new Error('Domande del generatore non valide.');
        return {name: job.nodeSource?.name ?? field(value.name, 120, 'nome'), description: field(value.description, 12000, 'descrizione'),
            ...(newNode ? {flavor: field(value.flavor, 1000, 'sottotitolo')} : {}),
            questions: value.questions.map(question => field(question, 600, 'domanda'))};
    }, responseMetadata(response));
}

async function resolveNodeAvatar(avatar, campaignId, bucket, readActor) {
    let paths;
    if (avatar && (Object.hasOwn(avatar, 'actorId') || Object.hasOwn(avatar, 'worldId'))) {
        const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,96}$/.test(value);
        if (!validId(avatar.worldId) || !validId(avatar.actorId)) throw new Error('Personaggio di riferimento non valido.');
        const actor = await readActor(campaignId, avatar);
        paths = [actor?.media?.avatar?.path];
    } else {
        paths = avatar?.paths;
        if (!Array.isArray(paths) || !paths.length || paths.length > 6 ||
            paths.some(path => typeof path !== 'string' || path.length > 1500)) throw new Error('Riferimento avatar non valido.');
    }
    // Read campaign media from the bucket even for legacy dossiers with absolute image URLs.
    const keys = new Set(paths.map(path => avatarReferenceKey(path, campaignId)).filter(Boolean));
    for (const key of keys) {
        const object = await bucket.head(key);
        if (!object?.size) continue;
        if (object.size > 12 * 1024 * 1024) throw new Error('L’avatar supera il limite di 12 MB. Scegli un avatar più piccolo o deseleziona il riferimento.');
        return {referenceKey: key, referenceEtag: object.etag || ''};
    }
    throw new Error('Avatar non disponibile. Salva un avatar nella scheda o deseleziona il riferimento.');
}

// The caller has already authenticated a campaign editor.
export async function handleSkillNodeGeneration(request, route, campaignId, accountId, env, readActor) {
    const item = route.catalogItem;
    const dossier = route.dossier;
    const tree = dossier ? dossier.worldId + ':' + dossier.actorId : new URL(request.url).searchParams.get(item ? 'item' : 'tree');
    if (!dossier && (!tree?.trim() || tree.length > 250)) return replyError(item ? 'Oggetto non valido.' : 'Albero non valido.');
    if (!env.ABILITY_GENERATOR) return replyError('Generatore non disponibile.', 503);
    const context = {campaignId, accountId, tree, purpose: dossier ? 'dossier' : item ? 'catalog-item' : 'skill-node'};
    const conceptKey = id => `_private/${context.purpose}-concepts/${encodeURIComponent(campaignId)}/${encodeURIComponent(accountId)}/${encodeURIComponent(tree)}/${id}`;
    if (route.concepts) {
        if (!env.MEDIA_BUCKET) return replyError('Archivio immagini non disponibile.', 503);
        return handleConceptImage(request, route.uploadId, env.MEDIA_BUCKET, conceptKey);
    }
    const stub = env.ABILITY_GENERATOR.get(env.ABILITY_GENERATOR.idFromName('ability-generations-v1'));
    const call = (action, data) => stub.fetch(new Request(`https://ability.internal/${action}`, {method: 'POST', body: JSON.stringify({...data, context})}));
    if (!item && !dossier && !route.id && request.method === 'GET') {
        const params = new URL(request.url).searchParams;
        if (params.has('icons')) {
            const targets = params.get('icons').split(',').map(pair => pair.split('.'));
            if (targets.length > 32 || targets.some(([slot, legacy, ...rest]) =>
                !validPreviewSlot(slot) || (legacy !== undefined && !validPreviewSlot(legacy)) || rest.length)) return replyError('Riferimenti icone non validi.');
            return call('last-skill-icon', {targets:targets.map(([slot, legacy]) => ({slot, legacy}))});
        }
        const slot = params.get('previewSlot'), legacy = params.get('legacy');
        if (!validPreviewSlot(slot) || (legacy !== null && legacy !== 'tree' && !validPreviewSlot(legacy))) return replyError('Riferimento anteprima non valido.');
        return call('last-skill-icon', {slot, legacy});
    }
    if (route.id && uuid.test(route.id)) {
        if (route.action === 'stop' && request.method === 'POST') {
            // Each node icon is its own job, including regenerations.
            return generationStopResponse(await call('stop', {id: route.id, attemptId: route.id}));
        }
        if (request.method === 'GET' && route.action !== 'stop') return call(route.action || 'public-job', {id: route.id});
    }
    if (request.method !== 'POST' || route.id) return replyError('Operazione non supportata.', 405);
    try {
        const raw = await request.text();
        if (raw.length > MAX_SHEET_JOB_BYTES) return replyError('Richiesta troppo grande.', 413);
        const body = JSON.parse(raw);
        const modes = dossier ? ['chapter','illustration','decoration','organize','revise'] : item ? ['refine', 'icon', 'effect-icon', 'item-review', 'item-mechanics'] : ['text', 'refine', 'icon', 'icon-references', 'tree-review', 'tree-review-references'];
        if (!uuid.test(body?.requestId) || !modes.includes(body.mode) || (item && body.avatar !== undefined)) return replyError('Richiesta non valida.');
        if (!env.OPENAI_API_KEY) return replyError('Generazione AI non attiva.', 503);
        if (dossier) {
            const existing = await call('public-job', {id:body.requestId});
            if (existing.status !== 404) return existing;
            if (body.mode === 'revise') {
                return call('create-skill-node', {id:body.requestId, kind:'dossier-revision', character:dossier.name,
                    review:await readDossierRevision(body, dossier)});
            }
            if (body.mode === 'organize') {
                return call('create-skill-node', {id:body.requestId, kind:'dossier-organization', character:dossier.name,
                    review:readFullDossier(body)});
            }
            if (body.mode === 'chapter') {
                return call('create-skill-node',{id:body.requestId, kind:'dossier-text', character:dossier.name,
                    sections:dossierSections(body,dossier.isEditor)});
            }
            if (!env.MEDIA_BUCKET) return replyError('Archivio immagini non disponibile.', 503);
            const decorative = body.mode === 'decoration';
            const profile = decorative ? await dossier.readProfile() : null;
            const draft = decorative ? dossierDecorationArt(body, profile) : dossierArt(body);
            const engraving = draft.decorationSlot === 'engraving';
            const useAvatar = decorative ? engraving : body.useAvatar === true;
            const reference = useAvatar ? await resolveNodeAvatar({worldId:dossier.worldId,actorId:dossier.actorId},campaignId,env.MEDIA_BUCKET,readActor) : {};
            if (body.concept && (!decorative || engraving)) {
                [reference.concept] = await resolveOptionalIconReferences([{uploadId:body.concept,note:''}],env.MEDIA_BUCKET,conceptKey);
            } else if (engraving) {
                const paper = profile.decoration?.paper;
                if (body.paperPath && body.paperPath !== paper) return replyError('La carta del dossier è cambiata. Riapri la proposta.', 409);
                const key = dossierDecorationKey(paper, campaignId, dossier);
                if (!key) return replyError('Genera e applica prima la carta del dossier.');
                const object = await env.MEDIA_BUCKET.head(key);
                if (!object?.size || object.size > MAX_BYTES) return replyError('La carta del dossier non è disponibile come riferimento.');
                reference.concept = {key, etag:object.etag || ''};
            }
            return call('create-skill-node',{id:body.requestId,kind:'skill-node-icon',withIcon:true,character:dossier.name,draft,...reference});
        }
        if (body.mode === 'item-mechanics') {
            return call('create-skill-node', {id:body.requestId, kind:'catalog-item-mechanics', review:readCatalogMechanicsSource(body.source)});
        }
        if (body.mode === 'item-review') {
            const review = catalogReviewSource(body.source);
            const description = ['summary', 'unidentifiedDescription'].includes(body.field);
            const property = typeof body.field === 'string' && /^property-(?:0|[1-9]\d*)$/.test(body.field)
                && Number(body.field.slice(9)) < review.properties.length;
            if (body.field !== undefined && !description && !property) return replyError('Campo della scheda non valido.');
            const propertyMode = body.propertyMode;
            if (propertyMode !== undefined && (!['auto', 'add'].includes(propertyMode) || description)) return replyError('Operazione sulle proprietà non valida.');
            const details = field(body.notes ?? '', 6000, 'indicazioni', true);
            if (propertyMode === 'add' && !details.trim()) return replyError('Descrivi le proprietà da aggiungere.');
            let concept;
            if (body.concept !== undefined) {
                const existing = await call('public-job', {id: body.requestId});
                if (existing.status !== 404) return existing;
                if (!env.MEDIA_BUCKET) return replyError('Archivio immagini non disponibile.', 503);
                [concept] = await resolveOptionalIconReferences([{uploadId: body.concept, note: ''}], env.MEDIA_BUCKET, conceptKey);
            }
            return call('create-skill-node', {id: body.requestId, kind: 'catalog-item-review', review, field: body.field, concept,
                propertyMode, details, appearance: field(body.appearance ?? '', 3000, 'aspetto visibile', true)});
        }
        const withReferences = body.mode === 'tree-review-references' || body.mode === 'icon-references';
        if (body.itemImage !== undefined && (!item || body.mode !== 'icon')) return replyError('Immagine di partenza non valida.');
        if (withReferences || (['icon','effect-icon'].includes(body.mode) && (body.avatar !== undefined || body.concept !== undefined || body.itemImage !== undefined))) {
            // Recover the original paid request before checking mutable media or capabilities.
            const existing = await call('public-job', {id: body.requestId});
            if (existing.status !== 404) return existing;
        }
        if (withReferences) {
            const capabilities = await call('icon-list', {itemIds: []});
            if (!capabilities.ok || (await capabilities.json()).optionalIconReferences !== 1) return replyError('Aggiorna il generatore per usare i riferimenti visivi.', 503);
        }
        if (body.mode === 'tree-review' || body.mode === 'tree-review-references') {
            const {tree, targets, previousMotifs = []} = body;
            reviewTargets(tree, targets);
            if (!Array.isArray(previousMotifs) || !previousMotifs.every(row => typeof row?.key === 'string' && typeof row.visual === 'string' && row.visual.length <= 1500)) return replyError('Direzioni visive non valide.');
            const referenceNotes = body.referenceNotes ?? [];
            if (!Array.isArray(referenceNotes) || referenceNotes.length > 3 || referenceNotes.some(note => typeof note !== 'string' || note.length > 500)) return replyError('Note dei riferimenti non valide.');
            return call('create-skill-node', {id: body.requestId, kind: 'skill-tree-review', details: field(body.direction ?? '', 1500, 'indicazioni', true),
                review: {tree, targets, previousMotifs, visualStyle: field(body.visualStyle ?? '', 500, 'stile delle icone', true), referenceNotes}});
        }
        if (raw.length > 45000) return replyError('Richiesta troppo grande.', 413);
        if (!['icon', 'effect-icon', 'icon-references'].includes(body.mode)) {
            if (!Array.isArray(body.examples) || body.examples.length > 5) return replyError('Esempi del nodo non validi.');
            const examples = body.examples.map(example => ({name: field(example?.name, 120, 'nome esempio', true),
                description: field(example?.description, 1000, 'testo esempio'),
                ...(body.mode === 'text' && example?.flavor !== undefined ? {flavor: field(example.flavor, 1000, 'sottotitolo esempio', true)} : {})}));
            const refining = body.mode === 'refine';
            const nodeSource = refining ? {name: field(body.source?.name, 120, 'nome'),
                description: field(body.source?.description, 12000, 'testo attuale')} : null;
            return call('create-skill-node', {id: body.requestId, kind: 'skill-node-text',
                details: field(body.notes ?? '', 6000, 'appunti', refining), examples, ...(refining ? {nodeSource} : {})});
        }
        if (!env.MEDIA_BUCKET) return replyError('Archivio icone non disponibile.', 503);
        if (body.previewSlot !== undefined && (item || !validPreviewSlot(body.previewSlot))) return replyError('Riferimento anteprima non valido.');
        const name = field(body.name, 120, 'nome'), description = field(body.description, 12000, 'descrizione', true);
        const iconPrompt = field(body.direction ?? '', 1500, 'indicazioni visive', true);
        const treeStyle = field(body.treeStyle ?? '', 500, 'stile delle icone', true);
        const reference = body.avatar === undefined ? {} : await resolveNodeAvatar(body.avatar, campaignId, env.MEDIA_BUCKET, readActor);
        if (body.mode === 'icon-references') {
            reference.optionalReferences = await resolveOptionalIconReferences(body.references, env.MEDIA_BUCKET, conceptKey);
            if (!reference.optionalReferences.length || body.concept !== undefined) return replyError('Seleziona i riferimenti facoltativi per questa generazione.');
        }
        const conceptName = field(body.conceptName ?? '', 180, 'nome del riferimento', true);
        const primaryImage = body.itemImage ?? body.concept;
        if (primaryImage !== undefined) {
            if (typeof primaryImage !== 'string' || !UPLOAD_ID.test(primaryImage)) return replyError('Immagine di riferimento non valida.');
            const key = conceptKey(primaryImage);
            const object = await env.MEDIA_BUCKET.head(key);
            if (!object?.size || object.size > MAX_BYTES) return replyError('Immagine di riferimento non disponibile. Allegala di nuovo.');
            reference.concept = {key, etag: object.etag || ''};
        }
        if (body.itemImage && body.concept !== undefined && body.concept !== body.itemImage) {
            reference.optionalReferences = await resolveOptionalIconReferences([{uploadId: body.concept, note: ''}], env.MEDIA_BUCKET, conceptKey);
        }
        return call('create-skill-node', {id: body.requestId, kind: 'skill-node-icon', withIcon: true,
            ...(body.mode === 'effect-icon' ? {iconSubject:'effect'} : {}),
            ...(body.previewSlot ? {previewSlot:body.previewSlot} : {}),
            ...(body.previewSlot && body.flavor !== undefined ? {previewFlavor:field(body.flavor, 1000, 'sottotitolo', true)} : {}),
            draft: {name, iconPrompt}, iconContext: {name, description, ...(conceptName ? {visualReferenceName: conceptName} : {}),
                ...(treeStyle ? {sharedArtDirectionForThisTree: treeStyle} : {})}, ...reference});
    } catch (error) {
        return replyError(error instanceof SyntaxError ? 'Richiesta non valida.' : error.message);
    }
}
