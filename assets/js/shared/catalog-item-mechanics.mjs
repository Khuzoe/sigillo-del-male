import {abilities, buildCatalogEffect, conditions, countPattern, durationUnits, effectName, readCatalogEffects} from './catalog-item-effects.mjs';
import {applyWeaponRules, catalogWeaponRules} from './catalog-weapon-rules.mjs';

const damageTypes = {acid:'da acido', bludgeoning:'contundenti', cold:'da freddo', fire:'da fuoco', force:'da forza', genie:'geniali',
    lightning:'da fulmine', necrotic:'necrotici', piercing:'perforanti', poison:'da veleno', psychic:'psichici',
    radiant:'radiosi', slashing:'taglienti', thunder:'da tuono'};
const healingTypes = {healing:'PF', temphp:'PF temporanei'};
const activations = {action:'azione', bonus:'azione bonus', reaction:'reazione'};
const targets = {self:'su di sé', creature:'una creatura', ally:'un alleato', enemy:'un nemico'};
const recovery = {sr:'al riposo breve', lr:'al riposo lungo', day:'ogni giorno', dawn:'all’alba', dusk:'al tramonto'};
const supportedTypes = ['equipment', 'weapon', 'consumable', 'tool'];
const armorTypes = ['light','medium','heavy','natural','shield'];
const object = properties => ({type:'object', properties, required:Object.keys(properties), additionalProperties:false});
const choice = values => ({type:'string', enum:values});
const string = {type:'string'}, integer = {type:'integer'};
const effectFields = {timing:choice(['use','failedSave']), duration:object({unit:choice(durationUnits), value:integer})};
const effectsField = {type:'array', items:{anyOf:[
    object({condition:choice(Object.keys(conditions)), kind:choice(['condition']), ...effectFields}),
    object({name:string, kind:choice(['custom']), changes:{type:'array', items:{anyOf:[
        object({value:integer, kind:choice(['armorClass'])}),
        object({roll:choice(['attack','save','check']), kind:choice(['advantage','disadvantage']), ability:choice(['all', ...Object.keys(abilities)])})
    ]}}, ...effectFields})
]}};
const actionFields = {
    kind:choice(['damage','heal','save','utility']), formula:string, rollType:choice(['', ...Object.keys(damageTypes), ...Object.keys(healingTypes)]),
    ability:choice(['', ...Object.keys(abilities)]), dc:integer, onSave:choice(['none','half','full']),
    activation:choice(['', ...Object.keys(activations)]), target:choice(['', ...Object.keys(targets)]),
    rangeUnit:choice(['','self','touch','ft','m']), distance:{type:'number'},
    resource:choice(['none','activity','item','dose']), cost:integer, max:integer, recovery:choice(['', ...Object.keys(recovery)])
};
export const CATALOG_MECHANICS_SCHEMA = object({entries:{type:'array', items:object({
    key:string, action:{anyOf:[object({...actionFields, effects:effectsField}), object({bonus:integer, kind:choice(['weaponBonus','armorBonus'])}), {type:'null'}]}, note:string
})}});

export function catalogMechanicsSource(review, type, system, subtype = system.type?.value || review.subtype || '') {
    const entries = [];
    if (review.summary.trim()) entries.push({key:'summary', name:review.name || 'Oggetto', text:review.summary, charges:''});
    for (const [i, p] of review.properties.entries()) {
        if (p.hidden || !p.description.trim()) continue;
        entries.push({key:'property-' + i, name:p.name.trim() || p.description.trim().slice(0, 60), text:p.description, charges:p.charges});
    }
    return readCatalogMechanicsSource({name:review.name, type, subtype, itemUses:String(system.uses?.max ?? ''), entries});
}

export function readCatalogMechanicsSource(input) {
    if (!supportedTypes.includes(input?.type)) throw new Error('Scegli un’arma, un equipaggiamento, un consumabile o uno strumento per creare azioni Foundry.');
    if (!Array.isArray(input.entries) || !input.entries.length) throw new Error('Scrivi la regola nella descrizione identificata o in una proprietà visibile.');
    function text(value, limit) {
        if (typeof value !== 'string' || value.length > limit) throw new Error('Testo della scheda non valido o troppo lungo.');
        return value.trim();
    }
    const keys = new Set();
    const entries = input.entries.map(entry => {
        const key = entry?.key;
        if (typeof key !== 'string' || !/^(?:summary|property-\d{1,5})$/.test(key) || keys.has(key)) throw new Error('Riferimento alla proprietà non valido.');
        keys.add(key);
        const row = {key, name:text(entry.name, 500), text:text(entry.text, 24000), charges:text(entry.charges, 1000)};
        if (!row.name || !row.text) throw new Error('Manca il nome o il testo della regola.');
        return row;
    });
    const itemUses = text(input.itemUses, 120);
    return {name:text(input.name, 500), type:input.type, subtype:text(input.subtype ?? '', 80), itemUses:Number(itemUses) === 0 ? '' : itemUses, entries};
}

function mentionsCount(text, count) {
    return new RegExp('\\b(?:' + countPattern(count) + ')\\b', 'i').test(text);
}

function readAction(raw, entry, source) {
    const rule = (entry.text + ' ' + entry.charges).toLowerCase().replace(/(?<!\w)(\*{1,3}|_{1,3})(?=\S)(.+?)\1(?!\w)/g, '$2').replace(/[−–]/g, '-');
    if (raw?.kind === 'weaponBonus' || raw?.kind === 'armorBonus') {
        const weapon = raw.kind === 'weaponBonus';
        const fits = weapon ? source.type === 'weapon' : source.type === 'equipment' && armorTypes.includes(source.subtype);
        if (!fits) throw new Error('Verifica il tipo di arma, armatura o scudo sulla scheda.');
        if (!Number.isInteger(raw.bonus) || raw.bonus < 1 || raw.bonus > 3) throw new Error('Serve un bonus magico fisso da +1 a +3.');
        const fixed = new RegExp('\\+\\s*' + raw.bonus + '\\b');
        const applies = rule.split(/[.!?;\n]+/).some(clause => fixed.test(clause) && (weapon
            ? /colpire|attack rolls?/.test(clause) && /dann|damage/.test(clause) && !/\b(?:se|if|contro|against|mentre|while|focus)\b|incantesim|spell/.test(clause)
            : /\b(?:ca|ac)\b|classe armatura|armor class/.test(clause)));
        if (!applies) {
            throw new Error('Serve un bonus magico fisso esplicito nella regola.');
        }
        return {kind:raw.kind, bonus:raw.bonus};
    }
    const action = {};
    for (const [key, spec] of Object.entries(actionFields)) {
        const value = raw?.[key];
        const valid = spec.enum ? spec.enum.includes(value) : spec.type === 'integer' ? Number.isSafeInteger(value)
            : spec.type === 'number' ? Number.isFinite(value) : typeof value === 'string';
        if (!valid) throw new Error('Parametri non riconosciuti da D&D 5e.');
        action[key] = value;
    }
    const {kind, rollType, ability, dc, resource, cost, max} = action;
    if (kind !== 'save' && (ability || dc || action.onSave !== 'none')) throw new Error('Il tiro e il suo esito richiedono una regola più precisa.');
    const compact = value => value.toLowerCase().replace(/\s/g, '').replace(/[−–]/g, '-').replace(/^d/, '1d');
    action.formula = compact(action.formula);
    if (kind === 'utility' && (action.formula || rollType)) throw new Error('Formula non prevista per questa attivazione.');
    if (['damage','heal'].includes(kind) || action.formula || rollType) {
        const formulas = rule.match(/\b(?:\d*d\d+|\d+)(?:\s*[-+*/]\s*(?:\d*d\d+|\d+|@[\w.]+))*\b/g) || [];
        if (!/^(?:[1-9]\d?d(?:4|6|8|10|12|20|100)(?:[+-]\d{1,2})?|[1-9]\d{0,2})$/.test(action.formula)
            || !formulas.some(value => compact(value) === action.formula)) throw new Error('Manca una formula semplice verificabile nel testo.');
        if (!Object.hasOwn(kind === 'heal' ? healingTypes : damageTypes, rollType)) throw new Error('Tipo di cura o di danno da chiarire.');
        if (rollType === 'genie' && !/\b(?:genial[ei]|genie)\b/.test(rule)) throw new Error('Verifica che la proprietà infligga danni geniali.');
    }
    if (kind === 'save' && (!ability || dc < 1 || dc > 40 || !new RegExp('\\b(?:cd|dc)\\s*(?:[=:]|di|pari a)?\\s*' + dc + '\\b').test(rule))) {
        throw new Error('Caratteristica o CD fissa del tiro salvezza da chiarire.');
    }
    if (action.distance < 0 || action.distance > 9999 || (['ft','m'].includes(action.rangeUnit) !== (action.distance > 0))) throw new Error('Gittata da chiarire.');
    if (resource === 'activity' && (max < 1 || max > 999 || cost < 1 || cost > max)) throw new Error('Numero di cariche della proprietà da chiarire.');
    const newPool = resource === 'item' && !source.itemUses;
    if (newPool && (max < 1 || max > 999 || cost > max)) throw new Error('Numero di cariche condivise da chiarire.');
    if (resource === 'item' && (cost < 1 || cost > 999 || (Number(source.itemUses) > 0 && cost > Number(source.itemUses)))) throw new Error('Costo in cariche dell’oggetto da chiarire.');
    if (resource === 'dose' && (source.type !== 'consumable' || (source.itemUses && source.itemUses !== '1') || cost !== 1)) throw new Error('Il consumo di una dose richiede un consumabile monouso.');
    if ((resource !== 'activity' && !newPool && (max || action.recovery)) || (resource === 'none' && cost)) throw new Error('Costo o recupero degli usi da chiarire.');
    if (resource === 'none' && /^(?:\d+\s*(?:$|\/|caric|us[oi]\b|volt[ae]\b)|una volta per)/i.test(entry.charges)) throw new Error('La proprietà indica un limite di utilizzo. Verifica le cariche prima di attivarla.');
    if (cost > 1 && !mentionsCount(rule, cost)) throw new Error('Il costo proposto non compare nella regola.');
    if (max) {
        const limits = newPool ? source.entries.map(p => p.text + ' ' + p.charges).join('\n') : rule;
        if (!mentionsCount(limits, max)) throw new Error('Il massimo di cariche proposto non compare nella regola.');
    }
    return action;
}

export function catalogMechanicsProposal(source, result) {
    if (!Array.isArray(result?.entries)) throw new Error('Proposta di azioni Foundry non valida.');
    const rows = new Map(result.entries.map(row => [row?.key, row]));
    if (rows.size !== result.entries.length || [...rows.keys()].some(key => !source.entries.some(entry => entry.key === key))) {
        throw new Error('La proposta fa riferimento a proprietà sconosciute o duplicate.');
    }
    const entries = source.entries.map(entry => {
        const row = rows.get(entry.key);
        const weaponRules = source.type === 'weapon' ? catalogWeaponRules(entry) : [];
        const base = weaponRules.length ? {key:entry.key, weaponRules} : {key:entry.key};
        const note = typeof row?.note === 'string' ? row.note.trim().slice(0, 800) : '';
        const covered = weaponRules.some(r => r.kind === 'bonus' && row?.action?.kind === 'weaponBonus'
            || r.kind === 'hit' && ['damage','utility'].includes(row?.action?.kind));
        if (row?.action && !covered) {
            try {
                const action = readAction(row.action, entry, source);
                const notes = new Set(note ? [note] : []);
                if (!action.bonus) action.effects = readCatalogEffects(row.action.effects, action, entry, notes);
                if (action.kind === 'utility' && !action.activation && action.resource === 'none'
                    && !(action.effects.length && /\b(?:attiv[ai]|attivare|utilizz[ai]|us[ai]|bevi|tocca|tocchi|activate|use|drink|touch)\b/i.test(entry.text))) {
                    throw new Error('Serve un’attivazione o un costo esplicito.');
                }
                return {...base, action, note:[...notes].join(' ')};
            }
            catch (error) { return {...base, action:null, note:error.message}; }
        }
        const fallback = weaponRules.length ? '' : /\bpu[òo] migliorarne le proprietà(?!\p{L})/iu.test(entry.text)
            ? 'Per applicare il miglioramento servono il beneficio e la condizione che lo sblocca.' : 'Gestione manuale.';
        return {...base, action:null, note:note || fallback};
    });
    const pooled = entries.filter(row => ['item','dose'].includes(row.action?.resource));
    if (new Set(pooled.map(({action:a}) => [a.resource, a.max, a.recovery].join('/'))).size > 1) {
        for (const row of pooled) {
            row.action = null;
            row.note = 'Le proprietà indicano riserve condivise incompatibili. Chiarisci le cariche dell’oggetto.';
        }
    }
    return {entries};
}

export function describeCatalogAction(a, extendExisting = false) {
    if (extendExisting) return 'Aggiungi effetti all’azione esistente · ' + targets[a.target];
    if (a.kind === 'armorBonus') return '+' + a.bonus + ' alla CA dell’armatura o dello scudo';
    if (a.kind === 'weaponBonus') return '+' + a.bonus + ' ai tiri per colpire e ai danni dell’arma';
    const roll = a.kind === 'utility' ? (a.effects?.length ? 'Attiva la proprietà' : 'Attiva la proprietà, risolvi l’effetto al tavolo')
        : a.formula && (a.kind === 'heal' ? a.formula + ' ' + healingTypes[a.rollType] : a.formula + ' danni ' + damageTypes[a.rollType]);
    const save = a.kind === 'save' && ('TS ' + abilities[a.ability] + ' CD ' + a.dc);
    const success = save && roll && ({none:'nessun danno se riesce', half:'metà danni se riesce', full:'danni pieni se riesce'})[a.onSave];
    const range = a.distance ? a.distance + (a.rangeUnit === 'ft' ? ' piedi' : ' m') : a.rangeUnit === 'touch' ? 'contatto' : '';
    const charges = a.cost + (a.cost === 1 ? ' carica' : ' cariche');
    const uses = a.resource === 'activity' ? charges + ' su ' + a.max + ' della proprietà'
        : a.resource === 'item' ? charges + (a.max ? ' su ' + a.max : '') + ' dell’oggetto' : a.resource === 'dose' ? 'consuma 1 oggetto dalla pila' : '';
    return [save, roll, success, activations[a.activation], targets[a.target], range, uses, a.recovery && 'ricarica ' + recovery[a.recovery]].filter(Boolean).join(' · ');
}

const nameKey = name => String(name || '').normalize('NFKC').trim().toLowerCase();
const origin = entry => entry.key === 'summary' ? 'summary' : 'property:' + nameKey(entry.name);
export function catalogActionKey(entry, action) {
    return action.bonus ? action.kind : 'name:' + nameKey(entry.name);
}
export function catalogActionPlan({system, effects}, entry, action) {
    if (action.bonus) {
        const value = action.kind === 'armorBonus' ? system.armor?.magicalBonus : system.magicalBonus;
        return {conflict:value && String(value).trim() !== '0' ? 'Il bonus magico è già impostato sulla scheda.' : ''};
    }
    const activities = Object.values(system.activities || {});
    const existing = activities.find(a => a?.flags?.['cripta-wiki-sync']?.catalogOrigin === origin(entry));
    if (!existing && !activities.some(a => nameKey(a?.name) === nameKey(entry.name))) return {effects:action.effects};
    if (existing && action.effects?.length && existing.type === action.kind && existing.target?.affects?.type === action.target
        && !existing.target.template?.type && (action.target === 'self' || String(existing.target.affects.count) === '1')
        && (action.kind !== 'save' || (!existing.save?.dc?.calculation && existing.save?.ability?.includes(action.ability) && String(existing.save?.dc?.formula) === String(action.dc)))) {
        const linked = (existing.effects || []).map(link => effects.find(effect => effect?._id === link._id)).filter(doc => doc && doc.transfer !== true);
        const missing = action.effects.filter(e => !linked.some(doc => nameKey(doc.name) === nameKey(effectName(e))
            || (e.kind === 'condition' && doc.statuses?.includes(e.condition))));
        if (missing.length) return {existing, effects:missing};
    }
    return {conflict:'Azione già presente sulla scheda.'};
}

const documentId = () => crypto.randomUUID().replaceAll('-', '').slice(0, 16);
const escapeText = text => text.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');

function attachEffects(activity, effects, planned, entry) {
    for (const effect of planned) {
        const id = documentId();
        effects.push(buildCatalogEffect(effect, id, escapeText(entry.text)));
        const link = {_id:id};
        if (activity.type === 'save') link.onSave = false;
        (activity.effects ??= []).push(link);
    }
}

export function addCatalogActions({system, effects = []}, source, proposal, selected, newDocument = false) {
    if (!system || typeof system !== 'object' || Array.isArray(system)
        || (system.activities != null && (typeof system.activities !== 'object' || Array.isArray(system.activities)))
        || (system.properties != null && !Array.isArray(system.properties))) throw new Error('Controlla i dati meccanici Foundry della scheda.');
    if (!Array.isArray(effects)) throw new Error('Controlla gli effetti attivi della scheda.');
    const next = structuredClone(system);
    const result = {system:next, effects:structuredClone(effects)};
    const rows = catalogMechanicsProposal(source, proposal).entries;
    let added = 0;
    for (const [i, {key, action:a, weaponRules}] of rows.entries()) {
        const entry = source.entries[i];
        if (!selected.includes(key)) continue;
        added += applyWeaponRules(next, weaponRules).changes.length;
        if (!a) continue;
        const plan = catalogActionPlan(result, entry, a);
        if (plan.conflict) continue;
        added++;
        if (plan.existing) {
            attachEffects(plan.existing, result.effects, plan.effects, entry);
            continue;
        }
        if (a.kind === 'weaponBonus') {
            next.magicalBonus = String(a.bonus);
            continue;
        }
        if (a.kind === 'armorBonus') {
            next.armor = {...next.armor, magicalBonus:String(a.bonus)};
            continue;
        }
        const id = documentId();
        const activity = {
            _id:id, name:entry.name, type:a.kind, flags:{'cripta-wiki-sync':{catalogOrigin:origin(entry)}},
            activation:{type:a.activation, value:a.activation ? 1 : null, override:true},
            range:{units:a.rangeUnit, value:a.distance ? String(a.distance) : '', override:true},
            target:{affects:{type:a.target, count:a.target && a.target !== 'self' ? '1' : ''}, override:true},
            visibility:{requireIdentification:true, requireMagic:true},
            consumption:{spellSlot:false, targets:[]}
        };
        const part = {custom:{enabled:true, formula:a.formula}, types:[a.rollType]};
        if (a.kind === 'utility') activity.description = {chatFlavor:escapeText(entry.text)};
        else if (a.kind === 'heal') activity.healing = part;
        else {
            activity.damage = {parts:a.formula ? [part] : []};
            if (a.kind === 'save') {
                activity.save = {ability:[a.ability], dc:{calculation:'', formula:String(a.dc)}};
                activity.damage.onSave = a.onSave;
            }
        }
        if (a.resource !== 'none') {
            const own = a.resource === 'activity';
            activity.consumption.targets.push({type:own ? 'activityUses' : 'itemUses', target:'', value:String(a.cost)});
            if (own || (a.resource === 'item' && !source.itemUses)) {
                const uses = {max:String(a.max), recovery:a.recovery ? [{period:a.recovery, type:'recoverAll'}] : []};
                if (own) activity.uses = {...uses, spent:0};
                else next.uses = {...next.uses, ...uses};
            }
            if (a.resource === 'dose') next.uses = {...next.uses, max:'1', autoDestroy:true};
        }
        attachEffects(activity, result.effects, plan.effects, entry);
        (next.activities ??= {})[id] = activity;
    }
    if (!added) throw new Error('Nessuna nuova azione selezionata da aggiungere.');
    // D&D5e creates the ordinary weapon attack or tool check only if a new item has no activities.
    const baseType = {weapon:'attack', tool:'check'}[source.type];
    if (baseType && Object.keys(next.activities || {}).length
        && ((newDocument && !Object.keys(system.activities || {}).length) || Object.values(next.activities).some(a => a.flags?.['cripta-wiki-sync']?.catalogFocus))
        && !Object.values(next.activities).some(a => a.type === baseType || (baseType === 'attack' && a.type === 'midiAttack'))) {
        const id = documentId();
        next.activities = {[id]:{_id:id, type:baseType}, ...next.activities};
    }
    next.properties = [...new Set([...(next.properties || []), 'mgc'])];
    return result;
}
