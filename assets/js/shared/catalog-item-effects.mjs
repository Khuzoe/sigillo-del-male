// Only these changes can be emitted by the catalog. Midi reads the flags on the affected actor's active effects.
export const conditions = {
    blinded:['Accecato', /accec|blind(?:ed|ness)/], charmed:['Affascinato', /affascin|ammali|charmed/],
    deafened:['Assordato', /assordat|deafened/], frightened:['Spaventato', /spaventat|impaurit|frightened/],
    grappled:['Afferrato', /afferrat|in lotta|grappled/], incapacitated:['Incapacitato', /incapacitat/],
    invisible:['Invisibile', /invisibil/], paralyzed:['Paralizzato', /paralizz|paralyzed/],
    petrified:['Pietrificato', /pietrificat|petrified/], poisoned:['Avvelenato', /avvelenat|avvelenament|poisoned/],
    prone:['Prono', /\bpron[oaie]\b/], restrained:['Trattenuto', /trattenut|restrained/],
    stunned:['Stordito', /stordit|stunned/], unconscious:['Privo di sensi', /priv[oaie] di sensi|incoscient|unconscious/]
};
const durations = {
    rounds:['round', 'round', 'rounds?'], seconds:['secondo', 'secondi', 'second[oi]|seconds?'],
    minutes:['minuto', 'minuti', 'minut[oi]|minutes?'], hours:['ora', 'ore', 'or[ae]|hours?'],
    days:['giorno', 'giorni', 'giorn[oi]|days?']
};
export const durationUnits = [...Object.keys(durations), 'manual'];
const countWords = ['', 'un(?:a|o)?|one|once', 'due|two|twice', 'tre|three', 'quattro|four', 'cinque|five',
    'sei|six', 'sette|seven', 'otto|eight', 'nove|nine', 'dieci|ten'];
const rolls = {attack:'ai tiri per colpire', save:'ai tiri salvezza', check:'alle prove'};
export const abilities = {str:'Forza', dex:'Destrezza', con:'Costituzione', int:'Intelligenza', wis:'Saggezza', cha:'Carisma'};
const abilityText = {str:/forza|strength|\bstr\b/, dex:/destrezza|dexterity|\bdex\b/, con:/costituzione|constitution|\b(?:ts|save) con\b/,
    int:/intelligenza|intelligence|\bint\b/, wis:/saggezza|wisdom|\bwis\b/, cha:/carisma|charisma|\bcha\b/};
const rollText = {attack:/colpire|attacc|attack/, save:/salvezz|\bts\b|saving throws?|\bsaves?\b/, check:/\bprov[ae]\b|ability checks?/};
const recipientText = {ally:/alleat|amic[oaie]|amichevol|compagn[oaie]|\b(?:ally|allies|friendly)\b/,
    enemy:/nemic|ostil|avversari|\b(?:enemy|enemies|hostile|opponents?|foes?)\b/};

export const countPattern = value => [value, countWords[value]].filter(Boolean).join('|');

function readDuration(raw, rule) {
    const {unit, value} = raw || {};
    if (unit === 'manual' && value === 0) return {unit, value};
    if (!Object.hasOwn(durations, unit) || !Number.isSafeInteger(value) || value <= 0) throw new Error('Durata da verificare.');
    const count = countPattern(value) + (value === 1 ? '|an?' : '');
    const pattern = new RegExp('\\b(?:' + count + ")(?:\\s+|['’])(?:" + durations[unit][2] + ')\\b', 'i');
    if (!pattern.test(rule)) throw new Error('La durata proposta non compare nella regola.');
    return {unit, value};
}

function readChange(raw, rule) {
    const {kind, value, roll, ability} = raw || {};
    if (kind === 'armorClass') {
        if (!Number.isSafeInteger(value) || !value || Math.abs(value) > 30) throw new Error('Modificatore alla CA da verificare.');
        const direction = value > 0 ? '\\+|bonus (?:di |of )?|aumenta di ' : '-|(?:malus|penalit[àa]|penalty) (?:di |of )?|diminuisce di ';
        const amount = '(?:' + direction + ')\\s*(?:' + countPattern(Math.abs(value)) + ')\\b';
        const armor = '(?:\\b(?:ca|ac)\\b|classe (?:di )?armatura|armor class)';
        const join = '(?:\\s+(?:alla|a|al|sua|tua|propria|del|bersaglio|bonus|penalty|to|the|your|its)){0,5}\\s*';
        if (!new RegExp(amount + join + armor + '|' + armor + join + amount).test(rule)) throw new Error('Modificatore alla CA da verificare.');
        return {kind, value};
    }
    if (!['advantage','disadvantage'].includes(kind) || !Object.hasOwn(rolls, roll)
        || (ability !== 'all' && (roll === 'attack' || !Object.hasOwn(abilities, ability)))) {
        throw new Error('Modifica personalizzata da gestire al tavolo.');
    }
    const mode = kind === 'advantage' ? /\b(?:vantaggio|advantage)\b/g : /\b(?:svantaggio|disadvantage)\b/g;
    const matches = [...rule.matchAll(mode)].some(match => {
        const scope = rule.slice(match.index + match[0].length).split(/[.!?;\n]|\b(?:e|and) (?:s?vantaggio|(?:dis)?advantage)\b/)[0];
        if (!rollText[roll].test(scope) || /\b(?:contro|against|per resistere|solo|soltanto|only|se|quando|when|while|in mischia|a distanza|melee|ranged|prossim[oaie] (?:tiro|attacco|prova)|next (?:roll|attack|check|save))\b/.test(scope)) return false;
        const mentioned = Object.keys(abilities).filter(id => abilityText[id].test(scope));
        return ability === 'all' ? mentioned.length === 0 : mentioned.length === 1 && mentioned[0] === ability;
    });
    if (!matches) {
        throw new Error('Vantaggio o svantaggio da verificare nella regola.');
    }
    return {kind, roll, ability};
}

export function readCatalogEffects(raw, action, entry, notes) {
    const effects = [];
    if (raw === undefined) return effects; // A saved proposal can predate applied effects.
    if (!Array.isArray(raw) || raw.length > 4) {
        notes.add('Verifica gli effetti della proprietà al tavolo.');
        return effects;
    }
    const rule = entry.text.toLowerCase().replace(/[*_]/g, '').replace(/[−–]/g, '-');
    for (const effect of raw) {
        try {
            if (!action.target || (action.rangeUnit === 'self' && action.target !== 'self')
                || (recipientText[action.target] && !recipientText[action.target].test(rule))) throw new Error('Destinatario dell’effetto da chiarire.');
            const timing = effect?.timing;
            if (timing !== (action.kind === 'save' ? 'failedSave' : 'use')) throw new Error('Verifica quando applicare l’effetto.');
            const duration = readDuration(effect.duration, rule);
            let normalized;
            if (effect.kind === 'condition' && Object.hasOwn(conditions, effect.condition)) {
                if (!conditions[effect.condition][1].test(entry.name.toLowerCase() + ' ' + rule)) throw new Error('La condizione proposta non compare nella regola.');
                normalized = {kind:'condition', condition:effect.condition, timing, duration};
            } else if (effect.kind === 'custom') {
                const name = typeof effect.name === 'string' && effect.name.trim();
                if (!name || name.length > 100 || /[<>\r\n]/.test(name) || !Array.isArray(effect.changes) || effect.changes.length > 4) {
                    throw new Error('Nome o modifiche dell’effetto personalizzato da verificare.');
                }
                const changes = effect.changes.map(change => readChange(change, rule));
                const keys = changes.map(change => [change.kind, change.roll, change.ability].join('/'));
                if (new Set(keys).size !== keys.length) throw new Error('Modifiche duplicate nello stesso effetto.');
                normalized = {kind:'custom', name, changes, timing, duration};
            } else throw new Error('Effetto da gestire al tavolo.');
            if (effects.some(previous => effectName(previous).toLowerCase() === effectName(normalized).toLowerCase())) continue;
            effects.push(normalized);
        } catch (error) {
            notes.add(error.message);
        }
    }
    return effects;
}

export const effectName = e => e.kind === 'condition' ? conditions[e.condition][0] : e.name;

export function describeCatalogEffect(e) {
    const {unit, value} = e.duration;
    const duration = unit === 'manual' ? 'rimozione manuale' : value + ' ' + durations[unit][value === 1 ? 0 : 1];
    const changes = (e.changes || []).map(c => {
        if (c.kind === 'armorClass') return (c.value > 0 ? '+' : '') + c.value + ' alla CA';
        const mode = c.kind === 'advantage' ? 'vantaggio' : 'svantaggio';
        const ability = c.ability === 'all' ? (c.roll === 'check' ? ' di caratteristica' : '') : ' di ' + abilities[c.ability];
        return mode + ' ' + rolls[c.roll] + ability + ' (Midi-QOL)';
    });
    const name = e.kind === 'custom' && !changes.length ? 'Promemoria «' + e.name + '»' : effectName(e);
    return [name, ...changes, e.timing === 'failedSave' ? 'se fallisce il TS' : 'all’uso', duration].join(' · ');
}

export function buildCatalogEffect(e, id, description) {
    const {unit, value} = e.duration;
    const statuses = e.kind === 'condition' ? [e.condition] : [];
    if (['paralyzed','petrified','stunned','unconscious'].includes(e.condition)) statuses.push('incapacitated');
    const changes = (e.changes || []).map(c => ({
        key:c.kind === 'armorClass' ? 'system.attributes.ac.bonus' : 'flags.midi-qol.' + [c.kind, c.roll, c.ability].join('.'),
        type:'add', value:c.kind === 'armorClass' ? c.value : true, phase:'initial', priority:20
    }));
    return {_id:id, name:effectName(e), type:'base', transfer:false, disabled:false, showIcon:2, description, statuses,
        img:e.kind === 'condition' ? 'systems/dnd5e/icons/svg/statuses/' + e.condition + '.svg' : 'icons/svg/aura.svg',
        duration:{units:unit === 'manual' ? 'seconds' : unit, value:unit === 'manual' ? null : value},
        system:{changes}};
}
