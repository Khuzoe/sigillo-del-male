export const weaponProfiles = {
    dagger:{label:'Pugnale', subtype:'simpleM', dice:'1d4', damage:'piercing', range:[20,60], properties:['fin','lgt','thr']},
    mace:{label:'Mazza', subtype:'simpleM', dice:'1d6', damage:'bludgeoning', properties:[]},
    shortsword:{label:'Spada corta', subtype:'martialM', dice:'1d6', damage:'piercing', properties:['fin','lgt']},
    longsword:{label:'Spada lunga', subtype:'martialM', dice:'1d8', damage:'slashing', versatile:10, properties:['ver']},
    greatsword:{label:'Spadone', subtype:'martialM', dice:'2d6', damage:'slashing', properties:['hvy','two']},
    shortbow:{label:'Arco corto', subtype:'simpleR', dice:'1d6', damage:'piercing', range:[80,320], ammunition:'arrow', properties:['amm','two']},
    longbow:{label:'Arco lungo', subtype:'martialR', dice:'1d8', damage:'piercing', range:[150,600], ammunition:'arrow', properties:['amm','hvy','two']}
};
const damageWords = {
    genie:'genial[ei]|genie', fire:'(?:da )?fuoco|fire', cold:'(?:da )?freddo|cold', acid:'(?:da )?acido|acid',
    lightning:'(?:da )?fulmine|lightning', poison:'(?:da )?veleno|poison', force:'(?:da )?forza|force',
    thunder:'(?:da )?tuono|thunder', radiant:'radios[oi]|radiant', necrotic:'necrotic[oi]|necrotici|necrotic',
    psychic:'psichic[oi]|psichici|psychic', piercing:'perforant[ei]|piercing', slashing:'taglient[ei]|slashing', bludgeoning:'contundent[ei]|bludgeoning'
};
const namespace = 'cripta-wiki-sync';
const clean = value => String(value || '').toLowerCase().replace(/[*_]/g,'').replace(/[’‘]/g,"'").replace(/\s+/g,' ').trim();
const id = () => crypto.randomUUID().replaceAll('-', '').slice(0,16);
const partFormula = part => clean(part?.custom?.enabled ? part.custom.formula : (part?.number && part.denomination ? part.number + 'd' + part.denomination : '') + (Number(part?.bonus) === 0 ? '' : part?.bonus || '')).replace(/\s/g,'');
const ruleHasExtraCost = text => /\b(?:una (?:sola )?volta|prima volta|primo colpo|per turno|first (?:time|hit)|once|only if|spend\w*|carica|cariche|charges?|scegli|choose)\b/.test(text);
const conditional = text => /\b(?:se|if|contro|against|mentre|while|finché|purché|critico|critical)(?!\p{L})/u.test(text);

// Recognize independently usable clauses. An evocative item name is never a rule.
export function catalogWeaponRules(entry) {
    const text = clean(entry.text);
    const clauses = text.split(/[.!?;\n]+/).map(s => s.trim()).filter(Boolean);
    const rules = [];
    for (const [base, profile] of Object.entries(weaponProfiles)) {
        const asWeapon = new RegExp("(?:funziona come|conta come|equivale a|functions as|counts as) (?:un[ao]? |an? )?(?:" + profile.label.toLowerCase() + '|' + base + ')\\b');
        if (clauses.some(c => asWeapon.test(c) && !conditional(c) && !ruleHasExtraCost(c))) { rules.push({kind:'profile', base}); break; }
    }
    const fixed = clause => {
        const values = new Set(Array.from((clause || '').matchAll(/\+\s*(\d+)\b/g), match => Number(match[1])));
        const [bonus] = values;
        return values.size === 1 && bonus >= 1 && bonus <= 3 ? bonus : 0;
    };
    const attackDamage = clause => /colpire|attack rolls?/.test(clause) && /dann[oi]|damage/.test(clause);
    const melee = clauses.find(c => fixed(c) && attackDamage(c) && !/incantesim|spell/.test(c) && !ruleHasExtraCost(c)
        && !conditional(c)
        && /(?:attacc(?:o|hi) in mischia|con (?:quest|l['a-z]|il |la )|with (?:this|the) weapon)/.test(c));
    if (melee) rules.push({kind:'bonus', value:fixed(melee)});
    const usesFocus = clauses.some(c => /(?:come|as)(?: un| an?)? (?:spellcasting )?focus\b/.test(c)
        && !ruleHasExtraCost(c) && !conditional(c));
    if (usesFocus) {
        const castBonus = clauses.find(c => /focus/.test(c) && /incantesim|spell/.test(c) && attackDamage(c) && !ruleHasExtraCost(c));
        const dcClause = clauses.find(c => /(?:fuoco|fire)/.test(c) && /(?:incantesim|spell)/.test(c)
            && /\b(?:cd|dc)\b/.test(c) && !ruleHasExtraCost(c));
        const fireDC = Number(dcClause?.match(/(?:aumenta di|increases? by|\+)\s*([1-3])\b/)?.[1] || 0);
        rules.push({kind:'focus', spellBonus:fixed(castBonus), fireDC});
    }
    if (!entry.charges && !ruleHasExtraCost(text)) {
        const hit = clauses.find(c => /(?:quando (?:colpisci|colpisce)|on a hit|when you hit)\b/.test(c)
            && !conditional(c) && !/\b(?:puoi|may|can spend|scegli)\b/.test(c) && /extra|aggiuntiv|additional/.test(c));
        if (hit && (hit.match(/\b\d*d\d+\b/g) || []).length === 1) for (const [type, words] of Object.entries(damageWords)) {
            const dice = hit.match(new RegExp('\\b([1-9]\\d?d(?:4|6|8|10|12|20))(?:\\s+(?:dann[oi]|additional|extra|aggiuntivi))*\\s+(?:' + words + ')\\b'));
            if (!dice) continue;
            rules.push({kind:'hit', type, formula:dice[1]});
            break;
        }
    }
    return rules;
}

export function describeWeaponRule(rule) {
    if (rule.kind === 'profile') return 'Profilo ' + weaponProfiles[rule.base].label + ' · ' + weaponProfiles[rule.base].dice;
    if (rule.kind === 'bonus') return '+' + rule.value + ' ai tiri per colpire e ai danni dell’arma';
    if (rule.kind === 'focus') return ['Focus da incantatore',rule.spellBonus && '+' + rule.spellBonus + ' ai tiri per colpire e ai danni con il focus',
        rule.fireDC && '+' + rule.fireDC + ' alla CD per gli incantesimi che influenzano il fuoco'].filter(Boolean).join(' · ');
    return rule.formula + ' ' + (rule.type === 'genie' ? 'Geniale' : rule.type) + ' aggiuntivi al colpo';
}

function installProfile(system, base, notes) {
    const profile = weaponProfiles[base], damage = system.damage?.base || {};
    if (system.type?.baseItem && system.type.baseItem !== base) {
        notes.push('La scheda ha già un altro modello di arma.'); return false;
    }
    const before = JSON.stringify([system.type,system.damage,system.properties,system.range,system.ammunition]);
    system.type = {...system.type, value:profile.subtype, baseItem:base};
    system.properties = [...new Set([...(system.properties || []), ...profile.properties])];
    if (!partFormula(damage) && !damage.types?.length) {
        const [number, denomination] = profile.dice.split('d').map(Number);
        (system.damage ??= {}).base = {...damage, number, denomination, types:[profile.damage], custom:{...damage.custom, enabled:false}};
    } else if (partFormula(damage) !== profile.dice || !damage.types?.includes(profile.damage)) notes.push('Il danno base personalizzato della scheda ha la precedenza.');
    if (profile.versatile && !partFormula(system.damage?.versatile)) (system.damage ??= {}).versatile = {...system.damage?.versatile, number:1, denomination:profile.versatile, types:[profile.damage]};
    if (profile.range && !system.range?.value) system.range = {...system.range, value:profile.range[0], long:profile.range[1], units:'ft'};
    if (profile.ammunition && !system.ammunition?.type) system.ammunition = {...system.ammunition, type:profile.ammunition};
    return before !== JSON.stringify([system.type,system.damage,system.properties,system.range,system.ammunition]);
}

function installFocus(system, rule, notes) {
    const properties = new Set(system.properties || []);
    let changed = !properties.has('foc');
    system.properties = [...properties.add('foc')];
    if (!rule.spellBonus && !rule.fireDC) return changed;
    const existing = Object.values(system.activities || {}).find(a => a.flags?.[namespace]?.catalogFocus);
    if (existing) {
        const old = existing.flags[namespace].catalogFocus;
        if (old.spellBonus !== rule.spellBonus || old.fireDC !== rule.fireDC) notes.push('La scheda ha già un focus con bonus diversi.');
        return changed;
    }
    const key = id();
    (system.activities ??= {})[key] = {_id:key, type:'utility', name:'Lancia con il focus',
        flags:{[namespace]:{catalogFocus:{spellBonus:rule.spellBonus, fireDC:rule.fireDC}}},
        visibility:{requireIdentification:true,requireMagic:true,requireAttunement:true},
        consumption:{spellSlot:false,targets:[]}};
    return true;
}

function installHit(system, rule, notes) {
    const allAttacks = Object.values(system.activities || {}).filter(a => ['attack','midiAttack'].includes(a.type));
    const attacks = allAttacks.filter(a => a.damage?.includeBase !== false);
    if (allAttacks.length && attacks.length !== 1) { notes.push('Scegli sulla scheda a quale attacco aggiungere il dado.'); return false; }
    let attack = attacks[0];
    if (!attack) {
        const key = id();
        attack = {_id:key, type:'attack', damage:{includeBase:true, parts:[]}};
        (system.activities ??= {})[key] = attack;
    }
    const parts = ((attack.damage ??= {}).parts ??= []);
    if (parts.some(p => partFormula(p) === rule.formula && p.types?.includes(rule.type))) return false;
    const [number, denomination] = rule.formula.split('d').map(Number);
    parts.push({number, denomination, types:[rule.type]});
    const flags = ((attack.flags ??= {})[namespace] ??= {});
    (flags.catalogHitDice ??= []).push({index:parts.length - 1, type:rule.type, number, denomination});
    return true;
}

// Used on a private copy for both the preview and the final merge.
export function applyWeaponRules(system, rules) {
    const changes = [], notes = [];
    for (const rule of rules || []) {
        let changed;
        switch (rule.kind) {
            case 'profile': changed = installProfile(system, rule.base, notes); break;
            case 'focus': changed = installFocus(system, rule, notes); break;
            case 'hit': changed = installHit(system, rule, notes); break;
            case 'bonus':
                if (!system.magicalBonus || String(system.magicalBonus) === '0') { system.magicalBonus = String(rule.value); changed = true; }
                else if (Number(system.magicalBonus) !== rule.value) notes.push('La scheda ha già un bonus magico diverso.');
                break;
        }
        if (changed) changes.push(describeWeaponRule(rule));
    }
    return {changes, notes};
}
