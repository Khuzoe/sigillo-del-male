export const DOSSIER_NOTES_LIMIT = 50_000;
export const DOSSIER_CHAPTER_TEXT_LIMIT = 50_000;

// The model selects passages by number. Only the original Markdown is ever
// copied into the dossier, and media and other block fields stay with their block.
const dmNote = /\b(?:segreto|segreti|nota|note)\s+(?:del\s+|per\s+il\s+)?DM\s*:/i;
const structuredMarkdown = /^(?: {4}|\t| {0,3}(?:`{3,}|~{3,}|>|[-+*]\s|\d+[.)]\s|#{1,6}\s|\|))|<\/?[a-z][^>]*>/im;
const secretOrBreak = /%%[\s\S]*?(?:%%|$)|\r?\n[ \t]*\r?\n(?:[ \t]*\r?\n)*/g;

export function dossierOrganizationSource(profile, pendingImages, mode = 'organize') {
    const {role, quote, summary, category, tags, lifeState, status} = profile;
    return {
        role, quote, summary, category, tags, lifeState, status,
        blocks: profile.blocks.map(block => ({
            id: block.id, title: block.title, text: block.text, type: block.type,
            audience: block.visibility === 'dm' || (mode === 'organize' && block.type === 'secret_dossier') ? 'dm' : 'public',
            illustrated: Boolean(block.image || block.banner || pendingImages?.has(block.id)),
            caption: block.imageCaption || '', tags: block.tags,
            styled: Boolean(block.borderColor || (block.icon && block.icon !== 'fa-scroll' &&
                !(block.type === 'secret_dossier' && block.icon === 'fa-user-secret')))
        }))
    };
}

export function dossierPassages(blocks) {
    let nextId = 0;
    return blocks.map((block, index) => {
        // An open secret or an explicit DM note covers the rest of the text.
        // For paired markers only the marked passage needs to stay in its chapter.
        const fixed = (block.text.match(/%%/g) || []).length % 2 === 1 ||
            dmNote.test(block.text.replace(/%%[\s\S]*?%%/g, ''));
        const pieces = [];
        let start = 0;
        if (!fixed && !structuredMarkdown.test(block.text)) {
            for (const match of block.text.matchAll(secretOrBreak)) {
                if (match[0].startsWith('%%')) continue;
                pieces.push(block.text.slice(start, match.index));
                start = match.index + match[0].length;
            }
        }
        pieces.push(block.text.slice(start));
        const passages = pieces.filter(text => text.trim()).map(text => ({id: nextId++, text, anchored: text.includes('%%')}));
        return {index, audience: block.audience, fixed, passages};
    });
}

export function dossierPromptText(text, audience = 'public') {
    const visible = text.replace(/%%[\s\S]*?(?:%%|$)/g, '⟦RISERVATO⟧');
    const marker = audience === 'public' && dmNote.exec(visible);
    return marker ? visible.slice(0, marker.index) + '⟦RISERVATO⟧' : visible;
}

export function organizeDossierBlocks(blocks, plan) {
    const validIndex = index => Number.isInteger(index) && index >= 0 && index < blocks.length;
    if (!Array.isArray(plan?.order) || plan.order.length !== blocks.length ||
        !plan.order.every(validIndex) || new Set(plan.order).size !== blocks.length) {
        throw new Error('La proposta deve includere ogni capitolo una sola volta.');
    }
    if (typeof plan.overview !== 'string' || !plan.overview.trim() || plan.overview.length > 2000 ||
        !Array.isArray(plan.contents) || plan.contents.length > blocks.length) {
        throw new Error('La proposta di riordino è incompleta.');
    }
    const chapters = dossierPassages(blocks);
    const passages = chapters.flatMap(chapter => chapter.passages.map(p => ({...p, chapter})));
    const replacements = new Map();
    for (const change of plan.contents) {
        if (!validIndex(change?.index) || replacements.has(change.index) || !Array.isArray(change.passages)) {
            throw new Error('La proposta contiene una modifica di capitolo non valida.');
        }
        replacements.set(change.index, change.passages);
    }
    const used = new Set();
    const proposed = plan.order.map(index => {
        const chapter = chapters[index];
        const original = chapter.passages.map(p => p.id);
        const ids = replacements.get(index) ?? original;
        const unchanged = ids.length === original.length && ids.every((id, i) => id === original[i]);
        if (!unchanged && chapter.fixed) throw new Error('Un capitolo con note riservate deve mantenere il suo testo.');
        const parts = ids.map(id => {
            const passage = Number.isInteger(id) && passages[id];
            if (!passage || used.has(id)) throw new Error('La proposta contiene un paragrafo sconosciuto o ripetuto.');
            if (passage.chapter.audience !== chapter.audience) throw new Error('La proposta sposta un paragrafo tra visibilità diverse.');
            if (passage.anchored && passage.chapter.index !== index) throw new Error('Un paragrafo con note riservate deve restare nel suo capitolo.');
            used.add(id);
            return passage.text;
        });
        if (unchanged) return blocks[index];
        const text = parts.join('\n\n');
        if (text.length > DOSSIER_CHAPTER_TEXT_LIMIT) throw new Error('Un capitolo proposto supera il limite di 50.000 caratteri.');
        return {...blocks[index], text};
    });
    if (used.size !== passages.length) throw new Error('La proposta ha omesso un paragrafo del dossier.');
    return proposed;
}
