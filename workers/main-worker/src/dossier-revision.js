import {dmLabel, readFullDossier, splitNotes} from './dossier-generation.js';
import {DOSSIER_NOTES_LIMIT, DOSSIER_CHAPTER_TEXT_LIMIT, dossierPromptText} from '../../../assets/js/shared/dossier-organization.mjs';
import {readAiSettings, renderConfiguredPrompt} from './ai-settings.js';
import {fetchGeneration, GenerationError, readGenerationResponse, readStructuredGeneration, responseMetadata} from './ai-generation-errors.js';
import {MAX_SHEET_JOB_BYTES} from './npc-sheet-job-storage.js';

const nullableText = {type:['string','null']};
const chapterSchema = {type:'object', additionalProperties:false, required:['title','text'],
    properties:{title:nullableText, text:nullableText}};
const groupSchema = {type:'object', additionalProperties:false, required:['sources','chapters'], properties:{
    sources:{type:'array', minItems:1, items:{type:'integer'}},
    chapters:{type:'array', minItems:1, items:chapterSchema}
}};
const revisionSchema = {type:'object', additionalProperties:false, required:['summary','groups'], properties:{
    summary:{type:'string'}, groups:{type:'array', minItems:1, maxItems:64, items:groupSchema}
}};

export async function readDossierRevision(body, dossier) {
    const review = readFullDossier(body);
    if (review.blocks.some(block => [block.title,block.text].some(value => value.includes('⟦RISERVATO-')))) {
        throw new Error('Un capitolo contiene già un segnaposto riservato al generatore.');
    }
    const separate = body.secretNotes ?? '';
    if (typeof separate !== 'string' || separate.length > DOSSIER_NOTES_LIMIT) throw new Error('Indicazioni riservate troppo lunghe.');
    const {visible, hidden} = splitNotes(body.notes ?? '');
    const privateNotes = [hidden, separate.trim()].filter(Boolean).join('\n');
    const audiences = [...new Set(review.blocks.map(block => block.audience))];
    if (!dossier.isEditor && (separate || (audiences.includes('public') && hidden))) throw new Error('Le indicazioni riservate al DM richiedono i permessi di modifica della campagna.');
    if (privateNotes && !audiences.includes('dm')) throw new Error('Inserisci le indicazioni riservate in una revisione che includa un capitolo Solo DM.');
    let splitAudiences = audiences;
    if (!dossier.isEditor) {
        const effective = await dossier.ownerVisibility(body.dossier.blocks);
        if (review.blocks.some((block, i) => block.audience !== effective.audiences[i])) {
            throw new Error('La visibilità di un capitolo nella bozza è diversa da quella prevista al salvataggio. Chiedi al DM di impostare la visibilità desiderata.');
        }
        splitAudiences = audiences.filter(audience => audience === effective.defaultAudience);
    }
    return {...review, notes:visible, privateNotes, audiences, splitAudiences};
}

// Keep inline secrets out of the provider request. Each marker belongs to a
// particular field of the original block, including legacy open-ended DM notes.
function protectField(original, audience, index, key) {
    const pattern = audience === 'public'
        ? new RegExp('%%[\\s\\S]*?(?:%%|$)|' + dmLabel.source + '[\\s\\S]*$', 'gi')
        : /%%[\s\S]*?(?:%%|$)/g;
    const secrets = new Map();
    let tail = '';
    const visible = original.replace(pattern, secret => {
        const marker = '⟦RISERVATO-' + index + '-' + key + '-' + secrets.size + '⟧';
        secrets.set(marker, secret);
        if (!secret.startsWith('%%') || !secret.slice(2).includes('%%')) tail = marker;
        return marker;
    });
    return {original, visible, secrets, tail};
}

function restoreField(value, original, max, audience) {
    if (value === null && original) return original.original;
    if (typeof value !== 'string' || value.length > max) throw new Error('Un titolo o un testo proposto ha una lunghezza non valida.');
    const text = value.trim();
    if (/%%|<\/?[a-z][^>]*>/i.test(text) || (audience === 'public' && dmLabel.test(text))) {
        throw new Error('Un capitolo proposto contiene markup o note DM in chiaro.');
    }
    const remaining = new Map(original?.secrets);
    if (original?.tail && !text.endsWith(original.tail)) throw new Error('La nota riservata finale è stata spostata.');
    const restored = text.replace(/⟦RISERVATO-[^⟧]*⟧/g, marker => {
        if (!remaining.has(marker)) throw new Error('Un segnaposto riservato è stato spostato o ripetuto.');
        const raw = remaining.get(marker);
        remaining.delete(marker);
        return raw;
    });
    if (remaining.size || restored.includes('⟦RISERVATO-') || restored.length > max) throw new Error('Una nota riservata o un limite di lunghezza non è stato rispettato.');
    return restored;
}

function wikiLinks(rows) {
    return new Set(rows.flatMap(({title,text}) => (title + '\n' + text).match(/\[\[[^\]\n]+\]\]/g) || []));
}

function prepareChapter(block, index) {
    const title = protectField(block.title, block.audience, index, 'titolo');
    const text = protectField(block.text, block.audience, index, 'testo');
    const keep = Boolean(block.illustrated || block.caption || block.styled || block.tags.length ||
        !['lore','secret_dossier'].includes(block.type) || title.secrets.size || text.secrets.size);
    return {index, block, title, text, keep};
}

function compileRevision(proposal, sources, allowSplit, limit) {
    if (typeof proposal?.summary !== 'string' || proposal.summary.length > 2000 ||
        !Array.isArray(proposal.groups) || !proposal.groups.length || proposal.groups.length > sources.length) {
        throw new Error('La revisione del dossier è incompleta.');
    }
    const remaining = new Map(sources.map(source => [source.index, source]));
    let count = 0;
    const groups = proposal.groups.map(group => {
        if (!Array.isArray(group?.sources) || !group.sources.length || !Array.isArray(group.chapters) || !group.chapters.length) {
            throw new Error('Indica i capitoli originali e i testi proposti per ogni gruppo.');
        }
        const originals = group.sources.map(index => {
            const source = remaining.get(index);
            if (!source) throw new Error('La revisione ripete un capitolo o usa un capitolo fuori dalla sua visibilità.');
            remaining.delete(index);
            return source;
        });
        if (originals.slice(1).some(source => source.keep)) throw new Error('Un capitolo con immagini, impostazioni proprie o note riservate deve mantenere la sua identità.');
        count += group.chapters.length;
        if (count > limit || (!allowSplit && group.chapters.length > 1)) throw new Error('La revisione crea troppi capitoli o un capitolo con visibilità diversa da quella consentita.');
        const anchor = originals[0];
        const chapters = group.chapters.map((chapter, i) => {
            const title = restoreField(chapter?.title, i === 0 ? anchor.title : null, 180, anchor.block.audience);
            const text = restoreField(chapter?.text, i === 0 ? anchor.text : null, DOSSIER_CHAPTER_TEXT_LIMIT, anchor.block.audience);
            if (!title.trim() || (!text.trim() && (i > 0 || originals.some(source => source.block.text.trim())))) {
                throw new Error('La revisione ha svuotato un titolo o un capitolo narrativo.');
            }
            return {title, text};
        });
        return {sources:group.sources, chapters};
    });
    if (remaining.size) throw new Error('La revisione ha omesso un capitolo originale.');
    const before = wikiLinks(sources.map(source => source.block));
    const after = wikiLinks(groups.flatMap(group => group.chapters));
    if (before.size !== after.size || [...before].some(link => !after.has(link))) throw new Error('I collegamenti wiki del dossier sono cambiati.');
    return {summary:proposal.summary.trim(), groups};
}

export async function reviseDossier(job, env, signal) {
    const config = await readAiSettings(env, 'dossier-revision');
    const review = job.review;
    const sources = review.blocks.map(prepareChapter);
    const privateCount = sources.filter(source => source.block.audience === 'dm').length;
    const positioned = [], summaries = [];
    let publicContext = [];
    for (const audience of ['public','dm']) {
        const scope = sources.filter(source => source.block.audience === audience);
        if (!scope.length) continue;
        const allowSplit = review.splitAudiences.includes(audience);
        const limit = 64 - (audience === 'public' ? privateCount : publicContext.length);
        const chapters = scope.map(({index, block, keep, title, text}) => ({
            index, title:title.visible, text:text.visible, type:block.type, keep,
            illustrated:block.illustrated, caption:dossierPromptText(block.caption, audience), tags:block.tags
        }));
        const notes = audience === 'public' ? review.notes : [review.notes, review.privateNotes].filter(Boolean).join('\n');
        const response = await fetchGeneration('https://api.openai.com/v1/responses', {
            method:'POST', signal:AbortSignal.any([signal, AbortSignal.timeout(240000)]),
            headers:{Authorization:'Bearer ' + env.OPENAI_API_KEY, 'Content-Type':'application/json'},
            body:JSON.stringify({model:config.model, store:false, reasoning:{effort:'low'}, max_output_tokens:32000,
                instructions:renderConfiguredPrompt(config, {}),
                input:JSON.stringify({personaggio:dossierPromptText(job.character || '', audience), profile:review.profile, audience, notes,
                    chapters, publicContext, allowSplit, maxChapters:limit}),
                text:{format:{type:'json_schema',name:'dossier_revision',strict:true,schema:revisionSchema}}})
        });
        const result = readStructuredGeneration(await readGenerationResponse(response),
            value => compileRevision(value, scope, allowSplit, limit), responseMetadata(response));
        if (result.summary) summaries.push({audience, text:result.summary});
        // Preserve the interleaving of public and DM sections while respecting
        // the editorial order within each audience and keeping split chapters together.
        const slots = result.groups.map(group => Math.min(...group.sources)).sort((a,b) => a-b);
        result.groups.forEach((group, i) => positioned.push({slot:slots[i], group}));
        if (audience === 'public' && privateCount) {
            publicContext = result.groups.flatMap(group => group.chapters.map(chapter => ({
                title:dossierPromptText(chapter.title), text:dossierPromptText(chapter.text)
            })));
        }
    }
    const draft = {revision:{summaries, groups:positioned.sort((a,b) => a.slot-b.slot).map(entry => entry.group)}};
    const completed = {...job, review:undefined, draft, status:'ready', finishedAt:new Date().toISOString()};
    if (new TextEncoder().encode(JSON.stringify(completed)).length > MAX_SHEET_JOB_BYTES) {
        throw new GenerationError('validation', 'Il testo revisionato supera la dimensione massima della proposta.');
    }
    return draft;
}
