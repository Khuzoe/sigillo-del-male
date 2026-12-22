import {aiCatalog, PORTRAIT_ANATOMY} from './ai-catalog.js';
import {readAiSettings, renderConfiguredPrompt} from './ai-settings.js';
import {fetchGeneration, readGenerationResponse, readStructuredGeneration, responseMetadata} from './ai-generation-errors.js';
import {GENERATION_WAIT_MS} from './generation-lifecycle.js';
import {DOSSIER_NOTES_LIMIT, DOSSIER_CHAPTER_TEXT_LIMIT, dossierPassages, dossierPromptText, organizeDossierBlocks} from '../../../assets/js/shared/dossier-organization.mjs';

function field(value, max, name) {
    if (typeof value !== 'string' || value.length > max) throw new Error('Controlla il campo ' + name + ' (massimo ' + max + ' caratteri).');
    return value.trim();
}

export const dmLabel = /\b(?:segreto|segreti|nota|note)\s+(?:del\s+|per\s+il\s+)?DM\s*:/i;
export function splitNotes(text) {
    const boundary = dmLabel.exec(text);
    const hidden = [];
    let visible = boundary ? text.slice(0, boundary.index) : text;
    visible = visible.replace(/%%([\s\S]*?)(?:%%|$)/g, (_, secret) => { hidden.push(secret); return ''; });
    if (boundary) hidden.push(text.slice(boundary.index + boundary[0].length));
    return {visible: visible.trim(), hidden: hidden.join('\n').trim()};
}

export function dossierSections(body, isEditor) {
    const original = body.source;
    const audience = body.audience;
    if (!['public','dm'].includes(audience)) throw new Error('Visibilità del capitolo non valida.');
    const title = field(original?.title ?? '', 180, 'titolo');
    const text = field(original?.text ?? '', DOSSIER_CHAPTER_TEXT_LIMIT, 'testo');
    if (audience === 'public' && [title,text].some(value => dmLabel.test(value.replace(/%%[\s\S]*?(?:%%|$)/g,'')))) {
        throw new Error('Il capitolo pubblico contiene una nota DM in chiaro. Racchiudila tra %% prima della revisione.');
    }
    if ([title,text,body.notes,body.secretNotes].some(value=>String(value ?? '').includes('⟦RISERVATO-'))) throw new Error('Il testo contiene un segnaposto riservato al generatore.');
    const notes = field(body.notes ?? '', DOSSIER_NOTES_LIMIT, 'appunti');
    const separate = field(body.secretNotes ?? '', DOSSIER_NOTES_LIMIT, 'appunti riservati');
    if (!isEditor && separate) throw new Error('Gli appunti separati sono riservati al DM.');
    if (!Array.isArray(body.examples) || body.examples.length > 8) throw new Error('Capitoli di riferimento non validi.');
    const examples = body.examples.map(row => {
        if (!['public','dm'].includes(row?.audience)) throw new Error('Visibilità del riferimento non valida.');
        return {audience:row.audience, title:field(row.title,180,'titolo'), text:field(row.text,900,'esempio')};
    });
    const sections = [];
    const section = (audience, title, text, notes, isOriginal) => {
        const secrets = [];
        const protect = value => value.replace(/%%[\s\S]*?(?:%%|$)/g, secret => {
            secrets.push(secret);
            return '⟦RISERVATO-' + secrets.length + '⟧';
        });
        const publicPart = value => splitNotes(value).visible;
        sections.push({audience, original:isOriginal, title:protect(title), text:protect(text), notes,
            examples: examples.filter(row => audience === 'dm' || row.audience === 'public')
                .map(row => ({title:publicPart(row.title), text:publicPart(row.text)})),
            secrets, ideas:body.ideas === true});
    };
    if (audience === 'dm') {
        if (text || notes || separate) section('dm',title,text,[notes,separate].filter(Boolean).join('\n'),Boolean(original));
    } else {
        const parts = splitNotes(notes);
        if (text || parts.visible) section('public', title, text, parts.visible, Boolean(original));
        const hidden = [parts.hidden, separate].filter(Boolean).join('\n');
        if (hidden) {
            if (!isEditor) throw new Error('Gli appunti contengono un segreto DM. Separalo prima di proseguire.');
            section('dm','','',hidden,false);
        }
    }
    if (!sections.length) throw new Error('Inserisci gli appunti o scegli un capitolo da migliorare.');
    return sections;
}

const string = {type:'string'};
const chapterSchema = {type:'object', additionalProperties:false, required:['title','text','visual','ideas'],
    properties:{title:string,text:string,visual:string,ideas:{type:'array',items:string}}};
const dossierChapterLimit = 64;
const collectionSchema = {type:'object',additionalProperties:false,required:['chapters'],
    properties:{chapters:{type:'array',minItems:1,maxItems:dossierChapterLimit,items:chapterSchema}}};

function readChapter(value, section) {
    const markers = s => (s.match(/⟦RISERVATO-\d+⟧/g) || []).sort().join(',');
    const restore = (result, before, max) => {
        const checked = field(result,max,'proposta');
        if (!checked || /<\/?[a-z][^>]*>|%%/i.test(checked) || markers(checked) !== markers(before)) throw new Error('Formattazione o richiami riservati non conservati.');
        return field(checked.replace(/⟦RISERVATO-(\d+)⟧/g, (_, n) => section.secrets[Number(n)-1]),max,'proposta');
    };
    const visual = field(value.visual,1500,'illustrazione');
    const ideas = section.ideas ? value.ideas.slice(0,2).map(v=>field(v,700,'idea')).filter(Boolean) : [];
    if ([visual,...ideas].some(v=>/⟦RISERVATO-|%%|<\/?[a-z][^>]*>/i.test(v))) throw new Error('La proposta contiene un riferimento riservato.');
    return {audience:section.audience, original:section.original,title:restore(value.title,section.title,180),
        text:restore(value.text,section.text,DOSSIER_CHAPTER_TEXT_LIMIT),visual,ideas};
}

export async function writeDossier(job, env, signal) {
    const config = await readAiSettings(env, 'dossier');
    const chapters = [];
    // Public and DM sections run sequentially. Leave time to validate and store the complete draft.
    const longTimeout = Math.floor((GENERATION_WAIT_MS - 60_000) / job.sections.length);
    for (const section of job.sections) {
        const {secrets, ...source} = section;
        const long = section.notes.length + section.text.length > 12_000;
        // Inline secrets and the separate DM field can together exceed one full field.
        const combined = !section.original && section.notes.length > DOSSIER_NOTES_LIMIT;
        const outputTokens = combined ? 64_000 : long ? 32_000 : 12_000;
        const response = await fetchGeneration('https://api.openai.com/v1/responses', {
            method:'POST', signal:AbortSignal.any([signal,AbortSignal.timeout(long ? longTimeout : 180_000)]),
            headers:{Authorization:'Bearer ' + env.OPENAI_API_KEY,'Content-Type':'application/json'},
            body:JSON.stringify({model:config.model,store:false,reasoning:{effort:'low'},max_output_tokens:outputTokens,
                instructions:renderConfiguredPrompt(config, {single:section.original}),
                input:JSON.stringify({personaggio:job.character, ...source}),
                text:{format:{type:'json_schema',name:section.original ? 'dossier_chapter' : 'dossier_chapters',strict:true,
                    schema:section.original ? chapterSchema : collectionSchema}}})
        });
        const proposed = readStructuredGeneration(await readGenerationResponse(response), value => {
            const rows = section.original ? [value] : value?.chapters;
            if (!Array.isArray(rows) || !rows.length || rows.length > dossierChapterLimit) throw new Error('Numero di capitoli proposti non valido.');
            return rows.map(row => readChapter(row,section));
        },responseMetadata(response));
        chapters.push(...proposed);
    }
    return {chapters};
}

export function readFullDossier(body) {
    const source = body.dossier;
    if (!Array.isArray(source?.blocks) || !source.blocks.length || source.blocks.length > dossierChapterLimit) {
        throw new Error('Scegli un dossier con almeno un capitolo e al massimo 64 capitoli.');
    }
    function readTags(tags, count, length, audience) {
        if (!Array.isArray(tags) || tags.length > count) throw new Error('Tag del dossier non validi.');
        return tags.map(tag => dossierPromptText(field(tag, length, 'tag'), audience));
    }
    const blocks = source.blocks.map(block => {
        if (!['public','dm'].includes(block?.audience) || !['lore','image_box','banner_box','custom_box','secret_dossier'].includes(block.type)) {
            throw new Error('Tipo o visibilità del capitolo non validi.');
        }
        field(block.text, DOSSIER_CHAPTER_TEXT_LIMIT, 'testo');
        const audience = body.mode === 'organize' && block.type === 'secret_dossier' ? 'dm' : block.audience;
        return {
            title: field(block.title, 180, 'titolo'), text: block.text, type: block.type,
            audience, tags:readTags(block.tags ?? [], 12, 40, audience),
            illustrated: block.illustrated === true, styled: block.styled === true,
            caption: field(block.caption ?? '', 500, 'didascalia')
        };
    });
    const summary = {};
    for (const key of ['race','birthYear','age','height','weight']) {
        summary[key] = dossierPromptText(field(source.summary?.[key] ?? '', key === 'race' ? 120 : 80, key));
    }
    return {
        blocks,
        profile: {role: dossierPromptText(field(source.role ?? '', 240, 'ruolo')),
            quote: dossierPromptText(field(source.quote ?? '', 1000, 'citazione')),
            category: dossierPromptText(field(source.category ?? '', 120, 'categoria')),
            lifeState: dossierPromptText(field(source.lifeState ?? '', 80, 'stato')),
            status: dossierPromptText(field(source.status ?? '', 80, 'stato')),
            tags: readTags(source.tags ?? [], 24, 180, 'public'), summary},
        notes: dossierPromptText(field(body.notes ?? '', DOSSIER_NOTES_LIMIT, 'indicazioni'), 'dm')
    };
}

const indexList = {type:'array', items:{type:'integer'}};
const organizationSchema = {
    type:'object', additionalProperties:false, required:['overview','order','contents'],
    properties:{
        overview:{type:'string'}, order:indexList,
        contents:{type:'array', items:{type:'object', additionalProperties:false, required:['index','passages'],
            properties:{index:{type:'integer'}, passages:indexList}}}
    }
};

export async function organizeDossier(job, env, signal) {
    const config = await readAiSettings(env, 'dossier-organization');
    const {blocks, profile, notes} = job.review;
    const chapters = dossierPassages(blocks).map(({index, audience, fixed, passages}) => {
        const block = blocks[index];
        return {index, audience, fixed, type:block.type, title:dossierPromptText(block.title, audience),
            illustrated:block.illustrated, caption:dossierPromptText(block.caption, audience), tags:block.tags,
            passages:passages.map(p => ({id:p.id, text:dossierPromptText(p.text, audience), ...(p.anchored && {anchored:true})}))};
    });
    const response = await fetchGeneration('https://api.openai.com/v1/responses', {
        method:'POST', signal:AbortSignal.any([signal, AbortSignal.timeout(180000)]),
        headers:{Authorization:'Bearer ' + env.OPENAI_API_KEY, 'Content-Type':'application/json'},
        body:JSON.stringify({model:config.model, store:false, reasoning:{effort:'low'}, max_output_tokens:16000,
            instructions:renderConfiguredPrompt(config, {}),
            input:JSON.stringify({personaggio:job.character, profile, notes, chapters}),
            text:{format:{type:'json_schema', name:'dossier_organization', strict:true, schema:organizationSchema}}})
    });
    const organization = readStructuredGeneration(await readGenerationResponse(response), plan => {
        organizeDossierBlocks(blocks, plan);
        return {overview:plan.overview.trim(), order:plan.order, contents:plan.contents};
    }, responseMetadata(response));
    return {organization};
}

export function dossierArt(body) {
    const visible = (value, max, name) => splitNotes(field(value,max,name)).visible;
    const title = visible(body.title,180,'titolo');
    const text = visible(body.text,DOSSIER_CHAPTER_TEXT_LIMIT,'testo');
    const direction = visible(body.direction,1500,'indicazioni');
    if (!direction) throw new Error("Descrivi l'illustrazione da generare.");
    const referenceNote = body.concept ? visible(body.referenceNote ?? '',500,'nota del riferimento') : '';
    return {name:title, iconPrompt:direction, chapter:text,referenceNote};
}

export function dossierDecorationKey(path, campaignId, {worldId, actorId}) {
    const folder = `media/campaigns/${campaignId}/managed-actors/${worldId.toLowerCase()}/${actorId.toLowerCase()}/lore/decoration/`;
    return typeof path === 'string' && path.startsWith(folder) && /^[a-z0-9][a-z0-9_-]{0,127}\.webp$/.test(path.slice(folder.length))
        ? path.slice('media/'.length) : '';
}

export function dossierDecorationArt(body, profile) {
    const slot = body.slot;
    if (!['paper', 'engraving'].includes(slot)) throw new Error('Decorazione del dossier non riconosciuta.');
    if (!profile?.blocks?.length) throw new Error('Salva almeno un capitolo nel dossier prima di generare la decorazione.');
    const chapters = profile.blocks.filter(block => !block.hidden && block.type !== 'secret_dossier'
        && (block.visibility?.state ?? block.visibility ?? 'public') === 'public');
    const excerptLength = Math.min(360, Math.floor(6400 / Math.max(1, chapters.length)));
    const motifs = slot === 'paper' ? chapters.map(block => ({
        title:splitNotes(block.title || '').visible.slice(0, 120),
        text:splitNotes(block.text || '').visible.slice(0, excerptLength)
    })) : [];
    const paperColor = slot === 'engraving' ? body.paperColor : undefined;
    if (paperColor !== undefined && (typeof paperColor !== 'string' || !/^#[a-f0-9]{6}$/i.test(paperColor))) throw new Error('Colore della carta non valido.');
    return {decorationSlot:slot, name:profile.name, motifs, ...(paperColor && {paperColor}), iconPrompt:splitNotes(field(body.direction ?? '', 1000, 'indicazioni')).visible};
}

export function dossierArtInput(job, avatar, attachment, config = aiCatalog['dossier-art']) {
    const character = splitNotes(job.character || '').visible;
    if (job.draft.decorationSlot) {
        const engraving = job.draft.decorationSlot === 'engraving';
        if (engraving && !avatar) throw new Error('Il profilo inciso richiede l’avatar del personaggio.');
        if (engraving && !attachment) throw new Error('Genera e applica prima la carta del dossier.');
        const composition = engraving
            ? 'Image 1 is the character avatar and defines the likeness. Image 2 is the actual dossier paper: use its upper-right color and grain only to choose the ink. Draw a side-profile engraving facing left, head and shoulders in the far right third, recognizable at a small size. Choose a character-appropriate ink with strong lightness contrast against the paper: lighter ink on dark paper, darker on light paper. Draw only the contours and a few fine hatch marks. Leave every uninked area fully transparent, including the face, hair, spaces between strokes and the left two thirds. No paper in the output, background, silhouette fill, glow, lettering or border.'
            : 'Create a flat paper texture for the entire reading page of this fantasy character. Choose a distinctive dark paper hue and subtle material or motif from the public chapters and direction. Concentrate details along the outermost left edge, with smaller details at the right edge. Leave the central 78% dark, evenly lit and quiet for readable text. Keep the edges suitable for vertical repetition. No faces, figures, lettering, frames or illustrations of scenes.';
        const brief = {character, direction:job.draft.iconPrompt, ...(engraving ? {paperColor:job.draft.paperColor} : {chapters:job.draft.motifs})};
        return {images:engraving ? [avatar, attachment] : [], prompt:[composition, engraving && PORTRAIT_ANATOMY, JSON.stringify(brief)].filter(Boolean).join('\n')};
    }
    const portrait = avatar && {input:avatar, source:'dossier avatar', subject:character || 'the dossier character'};
    const upload = attachment && {input:attachment, source:'uploaded reference', label:job.draft.referenceNote || ''};
    // Older customized templates can explicitly refer to the upload as image 1.
    const hasReferenceList = config.prompt.includes('{{references}}');
    const ordered = (hasReferenceList ? [portrait, upload] : [upload, portrait]).filter(Boolean);
    const identities = ordered.map(({input, ...identity}, index) => ({image:index + 1, ...identity}));
    const references = identities.length ? JSON.stringify(identities) : '';
    const data = JSON.stringify({dossierCharacter:character, title:job.draft.name, chapter:job.draft.chapter,
        direction:job.draft.iconPrompt, ...(!hasReferenceList && {referenceNote:upload?.label || ''})});
    const prompt = renderConfiguredPrompt(config, {portrait:Boolean(avatar), concept:Boolean(attachment), references, data});
    // The scene and its identity bindings also reach jobs using an older or abbreviated template.
    const parts = [prompt];
    if (references && !prompt.includes(references)) {
        parts.push('Reference images in input order. A name in the upload label identifies the person depicted. Match each person’s appearance to their own actions in the chapter.\n' + references);
    }
    if (!prompt.includes(data)) parts.push(data);
    return {images:ordered.map(ref => ref.input), prompt:parts.join('\n\n')};
}
