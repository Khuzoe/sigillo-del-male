import {readAiSettings, renderConfiguredPrompt} from './ai-settings.js';
import {GenerationError, fetchGeneration, readGenerationResponse, readStructuredGeneration} from './ai-generation-errors.js';
import {avatarReferenceKey} from './avatar-generation.js';
import {npcVisualReferenceInput} from './npc-visual-reference.js';
import {splitNotes} from './dossier-generation.js';

// Only the editable artistic direction is returned. The image generators own their
// template, references, dimensions, transparency and confirmation workflow.
const targets = {
    'npc-avatar': 'Ritratto fantasy a figura intera dalla descrizione. Scegli una posa che riveli il ruolo e una prospettiva che ne valorizzi la presenza. Rispetta il formato e lascia un margine attorno alla figura.',
    'npc-token': 'Primo piano in un token circolare. Riprendi l’identità e i colori del ritratto. Scegli espressione, angolo e contrasto leggibili in miniatura. Cornice integra, esterno trasparente.',
    'actor-avatar': 'Nuova illustrazione a figura intera dello stesso personaggio. Scegli un gesto espressivo e una prospettiva che ne chiarisca la posa. Mantieni la figura completa e dominante nel formato indicato, con uno sfondo secondario.',
    'actor-token': 'Token circolare. Concentra la posa su volto e busto, o sul tratto più riconoscibile della creatura. Angolo, espressione e contrasto leggibili in piccolo. Cornice integra, esterno trasparente.',
    'actor-card': 'Fascia panoramica. Un ritratto espressivo a destra, leggibile in miniatura. Guida lo sguardo verso il punto focale con luce e profondità. Lascia libero il 40% a sinistra per il nome.',
    'npc-idle': 'Ritratto a riposo, testa e spalle o dettaglio equivalente. Comunica il temperamento con postura e sguardo. Conserva lo stile dell’avatar e lascia spazio al movimento. Sagoma isolata su trasparenza.',
    'npc-hover': 'Mostra un singolo gesto espressivo a metà movimento a partire dalla posa a riposo. Stessa scala, prospettiva, luce, stile e sagoma isolata su trasparenza. Scegli un cambiamento leggibile in piccolo.',
    'ability-icon': 'Icona quadrata di una capacità. Un gesto o simbolo chiaro a 48 px, senza testo.',
    'skill-icon': 'Icona del nodo di un albero. Un solo motivo riconoscibile anche a 48 px.',
    'tree-icons': 'Direzione visiva comune per una serie di icone. Definisci palette e materiali, lasciando a ogni nodo un simbolo distinto.',
    'item-art': 'Oggetto intero isolato per inventario, silhouette e materiali leggibili, senza persona o scenario.',
    'item-effect-icon': 'Icona di un effetto sul bersaglio, contrasto forte e un solo simbolo leggibile a 32 px.',
    'drop-art': 'Indicazioni per illustrare ciascun oggetto separatamente. Materiali legati alla creatura, senza raffigurarla. Evita composizioni di gruppo.',
    'dossier-art': 'Illustrazione orizzontale di un momento del capitolo. Il soggetto della scena è quello scelto nel testo. Usa i riferimenti del personaggio solo se è presente. Rispetta luoghi, ruoli e identità indicati.',
    'paper': 'Carta di fondo del dossier. Trama lieve, motivi ai margini e centro libero per una lettura agevole.',
    'engraving': 'Profilo inciso per il dossier. Silhouette riconoscibile, tratti a inchiostro e tratteggio monocromatico su fondo vuoto.',
    'tile': 'Modifica locale della mappa. Rispetta scala, prospettiva e luce. Cambia solo ciò che è richiesto.'
};
const closeupTools = new Set(['npc-token','actor-token','actor-card','npc-idle','npc-hover','engraving']);
const actorTools = new Set(['actor-avatar','actor-token','actor-card','ability-icon']);
const dossierTools = new Set(['dossier-art','paper','engraving']);
const id = value => typeof value === 'string' && /^[a-z0-9_-]{1,96}$/i.test(value);
const plain = (value, limit) => typeof value === 'string'
    ? splitNotes(value).visible.replace(/<[^>]*>/g, ' ').replace(/\s+/g,' ').trim().slice(0,limit) : '';

// An otherwise useful description can contain an inventory pasted from the sheet.
function portraitPassage(value) {
    if (typeof value !== 'string') return '';
    const text = splitNotes(value).visible
        .replace(/<br\s*\/?>|<\/(?:p|li|div)>/gi, '\n').replace(/<[^>]*>/g,' ')
        .split(/\r?\n/)
        .filter(line => !/^[\s#>*_-]*(?:equipaggiamento|inventario|armi e armature|equipment|inventory|gear)[\s*_]*:/i.test(line))
        .join(' ');
    return text.replace(/\s+/g,' ').trim().slice(0,650);
}

// Prioritize identity over chronology. Select short public passages even for a DM.
function characterInfo(profile, details) {
    const summary = profile?.summary || {};
    const fields = {
        role: plain(profile?.role,240),
        race: plain(summary.race,120) || plain(details.race?.name || details.race,120),
        age: plain(summary.age,80),
        height: plain(summary.height,80),
        weight: plain(summary.weight,80),
        quote: plain(profile?.quote,300)
    };
    const info = Object.fromEntries(Object.entries(fields).filter(([,value]) => value));
    const blocks = Array.isArray(profile?.blocks) ? profile.blocks : [];
    const priority = title => {
        if (/aspetto|fisionomia|fisic[oa]|carattere|personalit|temperamento|particolarit|tratti|appearance|personality/i.test(title)) return 0;
        if (/descrizione|biografia|identit|origini|storia|description|background/i.test(title)) return 1;
        return 2;
    };
    const passages = blocks.filter(block => block && !block.hidden
        && !['secret_dossier','secret'].includes(block.type)
        && (block.visibility?.state ?? block.visibility ?? 'public') === 'public')
        .map(block => ({title:plain(block.title,100), text:block.text}))
        .filter(({title}) => !/\b(equipaggiamento|inventario|armi|armature|oggetti|bottino|statistiche|equipment|inventory|weapons|gear|loot)\b/i.test(title))
        .sort((a,b) => priority(a.title) - priority(b.title));
    const chapters = [];
    for (const passage of passages) {
        const text = portraitPassage(passage.text);
        if (text) chapters.push({title:passage.title,text});
        if (chapters.length === 4) break;
    }
    if (chapters.length) info.chapters = chapters;
    return info;
}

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
    const figure = kind === 'npc-avatar' || kind === 'actor-avatar';
    const closeup = closeupTools.has(kind);
    const scene = kind === 'dossier-art';
    const character = figure || closeup || (scene && input.useAvatar === true);
    let referenceKey;
    if (input.actor) {
        const {worldId, actorId} = input.actor;
        if (!id(worldId) || !id(actorId)) return fail('Personaggio non valido.');
        const actor = await services.readActor(worldId,actorId);
        if (!actor || (!editor && ((!dossierTools.has(kind) && !['character','player'].includes(actor.actorType))
            || !await services.isOwner(user,actor)))) return forbidden();
        subject.name = plain(actor.name,180);
        const details = actor.definition?.details || {};
        const profile = character ? await services.readProfile({worldId,actorId},actor,user,editor) : null;
        if (character) {
            const info = characterInfo(profile,details);
            if (Object.keys(info).length) subject.info = info;
        }
        if (input.useAvatar === true && !['paper','tile'].includes(kind)) {
            referenceKey = avatarReferenceKey(actor.media?.avatar?.path,campaign)
                || avatarReferenceKey(profile?.media?.avatar?.path,campaign);
        }
        const creature = plain(details.type?.value || details.type?.label || details.type,90);
        if (creature && (character || editor) && !dossierTools.has(kind)) subject.creature = creature;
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
        if (referenceKey) content.push(await npcVisualReferenceInput({referenceKey},env,character ? 'high' : 'low'));
        const response = await fetchGeneration('https://api.openai.com/v1/responses', {
            method:'POST', headers:{Authorization:'Bearer '+env.OPENAI_API_KEY,'Content-Type':'application/json'},
            signal:AbortSignal.any([request.signal, AbortSignal.timeout(90000)]),
            body: JSON.stringify({
                model: config.model, store:false, max_output_tokens:3000,
                instructions: renderConfiguredPrompt(config, {
                    purpose:targets[kind], limit:input.limit, character, portrait:Boolean(referenceKey),
                    figure, closeup, scene
                }),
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
