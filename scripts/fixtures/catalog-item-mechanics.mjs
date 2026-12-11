import {readFile} from 'node:fs/promises';

export async function loadUnpreparedNeedle() {
    const url = new URL('../../backups/item-categories-before-canonical-20260721-180545/cripta-di-sangue-items.json', import.meta.url);
    const {data} = JSON.parse((await readFile(url, 'utf8')).replace(/^\uFEFF/, ''));
    return data.find(item => item.id === 'ago-braci-vim-vfdsf435fdsa');
}

export const spark = {
    kind:'damage', formula:'1d4', rollType:'fire', ability:'', dc:0, onSave:'none',
    activation:'action', target:'creature', rangeUnit:'', distance:0,
    resource:'activity', cost:1, max:2, recovery:'sr'
};

export const poison = {kind:'condition', condition:'poisoned', timing:'failedSave', duration:{unit:'rounds', value:2}};
export const venom = {
    name:'Nube di veleno', text:'Come azione scegli un nemico. Se fallisce un TS di Costituzione CD 14 è avvelenato per due round.',
    action:{...spark, kind:'save', formula:'', rollType:'', ability:'con', dc:14, target:'enemy',
        resource:'none', cost:0, max:0, recovery:'', effects:[poison]}
};
export const ward = {
    name:'Velo lunare', text:'Come azione tocca un alleato. Per un minuto ottiene +2 alla CA e vantaggio ai tiri salvezza di Saggezza.',
    action:{...spark, kind:'utility', formula:'', rollType:'', target:'ally', rangeUnit:'touch',
        resource:'none', cost:0, max:0, recovery:'', effects:[{kind:'custom', name:'Velo lunare', timing:'use', duration:{unit:'minutes', value:1},
            changes:[{kind:'armorClass', value:2}, {kind:'advantage', roll:'save', ability:'wis'}]}]}
};
export const focus = {
    name:'Mira infallibile', text:'Come azione bonus ottieni vantaggio ai tiri per colpire per 1 round.',
    action:{...spark, kind:'utility', activation:'bonus', formula:'', rollType:'', target:'self', rangeUnit:'self',
        resource:'none', cost:0, max:0, recovery:'', effects:[{kind:'custom', name:'Mira infallibile', timing:'use', duration:{unit:'rounds', value:1},
            changes:[{kind:'advantage', roll:'attack', ability:'all'}]}]}
};
