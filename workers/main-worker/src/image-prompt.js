import {readAiSettings, renderConfiguredPrompt} from './ai-settings.js';
import {GenerationError, fetchGeneration, readGenerationResponse, readStructuredGeneration} from './ai-generation-errors.js';
import {avatarReferenceKey} from './avatar-generation.js';
import {npcVisualReferenceInput} from './npc-visual-reference.js';
import {splitNotes} from './dossier-generation.js';

// Only the editable artistic direction is returned. The image generators own their
// template, references, dimensions, transparency and confirmation workflow.
const targets = {
    'npc-avatar': 'Ritratto fantasy a figura intera. Delinea fisicità, abiti, gesto, materiali e luce.',
    'npc-token': 'Primo piano leggibile in un token circolare. Identità e colori del ritratto, cornice integra, esterno trasparente.',
    'actor-avatar': 'Figura intera. Mantieni i tratti del ritratto e descrivi solo i cambiamenti richiesti.',
    'actor-token': 'Volto e busto ben riconoscibili in piccolo, con cornice circolare integra e trasparenza esterna.',
    'actor-card': 'Fascia panoramica. Ritratto a destra, area sinistra libera per il nome aggiunto dal generatore.',
    'npc-idle': 'Posa a riposo del soggetto isolato. Gesto naturale e silhouette chiara.',
    'npc-hover': 'Variazione espressiva della posa a riposo, mantenendo scala, inquadratura e identità.',
    'ability-icon': 'Icona quadrata di una capacità. Un gesto o simbolo chiaro a 48 px, senza testo.',
    'skill-icon': 'Icona del nodo di un albero. Un solo motivo riconoscibile anche a 48 px.',
    'tree-icons': 'Direzione visiva comune per una serie di icone. Definisci palette e materiali, lasciando a ogni nodo un simbolo distinto.',
    'item-art': 'Oggetto intero isolato per inventario, silhouette e materiali leggibili, senza persona o scenario.',
    'item-effect-icon': 'Icona di un effetto sul bersaglio, contrasto forte e un solo simbolo leggibile a 32 px.',
    'drop-art': 'Indicazioni per illustrare ciascun oggetto separatamente. Materiali legati alla creatura, senza raffigurarla. Evita composizioni di gruppo.',
    'dossier-art': 'Illustrazione orizzontale di un momento del capitolo. Rispetta luoghi, ruoli e identità indicati.',
    'paper': 'Carta di fondo del dossier. Trama lieve, motivi ai margini e centro libero per una lettura agevole.',
    'engraving': 'Profilo inciso per il dossier. Silhouette riconoscibile, tratti a inchiostro e tratteggio.',
    'tile': 'Modifica locale della mappa. Rispetta scala, prospettiva e luce. Cambia solo ciò che è richiesto.'
};
const actorTools = new Set(['actor-avatar','actor-token','actor-card','ability-icon']);
const dossierTools = new Set(['dossier-art','paper','engraving']);
const id = value => typeof value === 'string' && /^[a-z0-9_-]{1,96}$/i.test(value);
const plain = (value, limit) => typeof value === 'string'
    ? splitNotes(value).visible.replace(/<[^>]*>/g, ' ').replace(/\s+/g,' ').trim().slice(0,limit) : '';

export async function handleImagePrompt(request, campaign, env, cors, services) {
    const reply = (data, status = 200) => Response.json(data, {status, headers: {...cors, 'Cache-Control':'private, no-store'}});
    const fail = (error, status = 400) => reply({ok:false, error}, status);
    if (request.method !== 'POST') return fail('Metodo non consentito.', 405);
    const user = await services.requireUser(request);
    if (user instanceof Response) return user;
    if (Number(request.headers.get('content-length')) > 48000) return fail('Richiesta troppo grande.', 413);
    const raw = await request.text();
    if (raw.length > 14000) return fail('Richiesta troppo grande.', 413);
    let input;
    try { input = JSON.parse(raw); } catch { return fail('Richiesta non valida.'); }
    const kind = input?.kind;
    if (typeof kind !== 'string' || !Object.hasOwn(targets,kind)
        || typeof input.direction !== 'string' || input.direction.length > (kind === 'tile' ? 4000 : 2000)
        || typeof input.context !== 'string' || input.context.length > 8000
        || !Number.isInteger(input.limit) || input.limit < 100 || input.limit > 1500) return fail('Controlla il soggetto e le indicazioni.');
    const editor = await services.isEditor(user);
    const forbidden = () => fail('Non puoi migliorare il prompt per questa risorsa.',403);
    if (!editor && !actorTools.has(kind) && !dossierTools.has(kind)) return forbidden();
    const context = plain(input.context,8000);
    const direction = plain(input.direction,4000);
    const subject = {context, direction};
    let referenceKey;
    if (input.actor) {
        const {worldId, actorId} = input.actor;
        if (!id(worldId) || !id(actorId)) return fail('Personaggio non valido.');
        const actor = await services.readActor(worldId,actorId);
        if (!actor || (!editor && ((!dossierTools.has(kind) && !['character','player'].includes(actor.actorType))
            || !await services.isOwner(user,actor)))) return forbidden();
        subject.name = plain(actor.name,180);
        if (input.useAvatar === true && !['paper','tile'].includes(kind)) {
            referenceKey = avatarReferenceKey(actor.media?.avatar?.path,campaign);
        }
        // Never send the full sheet, journal, DM notes or private chapter list.
        if (editor && !dossierTools.has(kind)) {
            const def = actor.definition || {};
            subject.creature = plain(def.details?.type?.value || def.details?.type, 90);
            subject.equipment = (def.items || []).filter(it => ['equipment','weapon'].includes(it.type))
                .slice(0,6).map(it => plain(it.name,80));
        }
        if (kind === 'ability-icon' && input.itemId) {
            const item = actor.definition?.items?.find(it => it.itemId === input.itemId);
            if (item) subject.ability = plain(item.name,160);
        }
    } else if (!editor || actorTools.has(kind) || dossierTools.has(kind)) return forbidden();
    if (!context && !direction && !subject.name) return fail('Descrivi prima il soggetto.');
    if (!env.OPENAI_API_KEY) return fail('Miglioramento dei prompt non configurato.',503);
    try {
        const config = await readAiSettings(env,'image-prompt');
        const content = [{type:'input_text',text:JSON.stringify(subject)}];
        if (referenceKey) content.push(await npcVisualReferenceInput({referenceKey},env));
        const response = await fetchGeneration('https://api.openai.com/v1/responses', {
            method:'POST', headers:{Authorization:'Bearer '+env.OPENAI_API_KEY,'Content-Type':'application/json'},
            signal:AbortSignal.any([request.signal, AbortSignal.timeout(90000)]),
            body: JSON.stringify({
                model: config.model, store:false, max_output_tokens:3000,
                instructions: renderConfiguredPrompt(config,{purpose:targets[kind],limit:input.limit}),
                input:[{role:'user',content}],
                text:{format:{type:'json_schema',name:'image_direction',strict:true,
                    schema:{type:'object',properties:{prompt:{type:'string'}},required:['prompt'],additionalProperties:false}}}
            })
        });
        const data = await readGenerationResponse(response);
        const prompt = readStructuredGeneration(data, result => {
            if (typeof result?.prompt !== 'string' || !result.prompt.trim() || result.prompt.length > 5000) throw new Error('Prompt vuoto o troppo lungo.');
            return result.prompt.trim();
        });
        return reply({ok:true,prompt});
    } catch (error) {
        return fail(error instanceof GenerationError ? error.message : 'Astra non è disponibile. Puoi usare il testo originale.',502);
    }
}
