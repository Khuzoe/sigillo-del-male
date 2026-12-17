import assert from 'node:assert/strict';
import worker from '../workers/main-worker/src/index.js';
import {aiCatalog} from '../workers/main-worker/src/ai-catalog.js';
import {renderConfiguredPrompt} from '../workers/main-worker/src/ai-settings.js';
import {cardPrompt} from '../workers/main-worker/src/actor-card.js';
import {dossierArtInput} from '../workers/main-worker/src/dossier-generation.js';
import {npcImagePrompt} from '../workers/main-worker/src/npc-generation.js';
import {withArtDirection,validArtDirection} from '../workers/main-worker/src/art-direction.js';

const campaign = 'cripta-di-sangue';
const avatar = 'campaigns/' + campaign + '/avatars/reference.webp';
const makeActor = actorType => ({actorType, name:'Custode', ownerAccountIds:['player'],
    media:{avatar:{path:'media/' + avatar}}, definition:{
        items:[{name:'PRIVATE_LANCIA',type:'weapon'}, {name:'PRIVATE_ARMATURA',type:'equipment'},
            {name:'Passo di nebbia',type:'feat',itemId:'step'}],
        details:{type:{value:'humanoid'},race:{name:'Elf'},biography:'PRIVATE_NOTES'}, notes:'PRIVATE_SHEET'}});
const profile = {
    role:'Custode del faro %%PRIVATE_ROLE%%', quote:'Mai voltarsi. Nota DM: PRIVATE_QUOTE',
    summary:{race:'Mezzelfa',age:'37',height:'1,72 m',weight:'66 kg',notes:'PRIVATE_EXTRA'},
    blocks:[
        {title:'Aspetto',visibility:{state:'dm'},text:'PRIVATE_DM'},
        {title:'Carattere',visibility:'dm',text:'PRIVATE_DM_STRING'},
        {title:'Tratti',type:'secret_dossier',visibility:'public',text:'PRIVATE_DOSSIER'},
        {title:'Descrizione',hidden:true,text:'PRIVATE_HIDDEN'},
        {title:'Equipaggiamento',text:'PRIVATE_GEAR'},
        {title:'Armi e armature',text:'PRIVATE_WEAPONS'},
        ...Array.from({length:6}, (_,i) => ({title:'Viaggio '+i,text:'Vento. '.repeat(200)})),
        {title:'Biografia',text:'Ha vegliato per anni sul porto.'},
        {title:'Aspetto fisico',text:'<b>Occhi grigi.</b> %%PRIVATE_EYES%%<br><b>Equipaggiamento:</b> PRIVATE_MAIL +1, PRIVATE_SHIELD +2',visibility:{state:'public'}},
        {title:'Carattere',text:'**Inventario:** PRIVATE_AMULET\nGuarda il mare con diffidenza. Nota DM: PRIVATE_TRAIT',visibility:'public'}
    ]
};
const profileReads = [];
const data = new Map(), calls = [];
let override = null;
const env = {
    JWT_SECRET:'local-fixture', OPENAI_API_KEY:'fake-prompt-test', INVENTORY_SYNC_SECRET:'local-sync',
    DEVICE_LOGIN_CODES_SECRET:'ASTRA-PLAYER-TEST||player|Player;ASTRA-DM-TEST||dungeon-master|DM',
    CAMPAIGN_EDITOR_ACCOUNT_IDS:campaign+':dungeon-master',
    SIGILLO_KV:{
        async get(key) {
            if (key.endsWith('managed-actor:world:npc')) return JSON.stringify(makeActor('npc'));
            if (key.endsWith('managed-actor:world:hero')) return JSON.stringify(makeActor('character'));
            if (key.endsWith('managed-actor:world:missing')) return JSON.stringify({...makeActor('npc'),media:{}});
            if (key.endsWith('managed-actor:world:archived')) return JSON.stringify(makeActor('character'));
            if (key.includes('managed-actor-profile:')) profileReads.push(key);
            if (/managed-actor-profile:world:(hero|npc)$/.test(key)) return JSON.stringify(profile);
            if (key.endsWith('managed-actor-profile:world:archived')) return JSON.stringify({...profile,lifecycle:{state:'archived'},role:'PRIVATE_ARCHIVED'});
            return data.get(key) ?? null;
        },
        async put(k,v){ data.set(k,v); }, async delete(k){ data.delete(k); }
    },
    MEDIA_BUCKET:{async get(key) {
        if (key === avatar) return {size:3,arrayBuffer:async()=>new Uint8Array([0,1,2]).buffer};
        assert.equal(key,'_private/ai-settings/image-prompt.json');
        return override && {json:async()=>override};
    }}
};
const request = (path, body, token, scope = campaign) => worker.fetch(new Request('https://worker.test/'+path+'?campaign='+scope,{
    method:'POST', headers:{'Content-Type':'application/json',...(token ? {Authorization:'Bearer '+token}:{})},
    body:JSON.stringify(body)
}), env, {waitUntil(p){ p.catch(()=>{}); }});
async function login(code) {
    const response = await request('auth/device/login',{code,campaignId:campaign});
    assert.equal(response.status,200);
    return (await response.json()).token;
}
const oldFetch=globalThis.fetch;
let reply=()=>Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({prompt:'Una lancia in controluce'})}]}]});
globalThis.fetch=async (url,options)=>{
    assert.equal(url,'https://api.openai.com/v1/responses');
    calls.push(JSON.parse(options.body));
    return reply();
};
try {
    const dm=await login('ASTRA-DM-TEST'), player=await login('ASTRA-PLAYER-TEST');
    const base={kind:'actor-avatar',actor:{worldId:'world',actorId:'npc'},limit:1500,context:'cielo %%PRIVATE%%',direction:'Luce. Nota DM: PRIVATE_DIRECTION',useAvatar:true};
    const run=(input,who=dm,scope)=>request('api/ai/image-prompt',input,who,scope);
    assert.equal((await run(base,null)).status,401);
    assert.equal((await run(base,player)).status,403);
    assert.equal((await run(base,dm,'mago-folle')).status,403);
    assert.equal((await run({...base,actor:null,kind:'item-art'},player)).status,403);
    assert.equal((await run({...base,kind:'tree'})).status,400);
    assert.equal((await run({...base,direction:'x'.repeat(2001)})).status,400);
    assert.equal((await run({...base,actor:{worldId:'../world',actorId:'npc'}})).status,400);
    assert.equal(calls.length,0);
    const hero={worldId:'world',actorId:'hero'};
    const result=await run({...base,actor:hero},player);
    assert.equal(result.status,200);
    assert.equal((await result.json()).prompt,'Una lancia in controluce');
    assert.match(result.headers.get('Cache-Control'),/no-store/);
    assert.equal(calls.length,1);
    assert.equal(calls[0].model,'gpt-6.2-astra');
    assert.equal(calls[0].store,false);
    assert.equal(calls[0].input[0].content[1].type,'input_image');
    const subject = () => JSON.parse(calls.at(-1).input[0].content[0].text);
    const info = subject().info;
    assert.equal(info.role,'Custode del faro');
    assert.equal(info.quote,'Mai voltarsi.');
    assert.equal(info.race,'Mezzelfa');
    assert.equal(info.height,'1,72 m');
    assert.equal(info.age,'37');
    assert.deepEqual(info.chapters.map(row=>row.title),['Aspetto fisico','Carattere','Biografia','Viaggio 0']);
    assert.equal(info.chapters[0].text,'Occhi grigi.');
    assert.equal(info.chapters[1].text,'Guarda il mare con diffidenza.');
    assert.ok(info.chapters.every(row=>row.text.length<=650));
    assert.equal(calls[0].input[0].content[1].detail,'high');
    assert.deepEqual(profileReads,['campaign:'+campaign+':managed-actor-profile:world:hero']);
    const checkFigure = instructions => {
        for (const phrase of ['lati del fotogramma','dorso','baricentro','caviglia','prese','sotto gli abiti','movimento secondario']) {
            assert.ok(instructions.includes(phrase),phrase);
        }
        assert.doesNotMatch(instructions,/\{\{|soltanto ciò che rientra nel ritratto/);
    };
    checkFigure(calls[0].instructions);
    const turn = 'Tre quarti da dietro, mano sinistra sulla colonna, sguardo oltre la spalla destra.';
    const count = calls.length;
    assert.equal((await run({...base,direction:turn})).status,200);
    assert.equal(calls.length,count+1);
    checkFigure(calls.at(-1).instructions);
    assert.equal(subject().direction,turn);
    assert.doesNotMatch(calls.at(-1).instructions,/mano sinistra sulla colonna/);
    for (const kind of ['actor-avatar','actor-token','actor-card','npc-idle','npc-hover','engraving','dossier-art']) {
        const response = await run({...base,kind});
        assert.equal(response.status,200,kind);
        assert.deepEqual(subject().info,info);
        assert.ok(!('equipment' in subject()));
        const call = calls.at(-1);
        assert.equal(call.input[0].content[1].detail,'high');
        if (kind === 'actor-avatar') checkFigure(call.instructions);
        else if (kind === 'dossier-art') assert.match(call.instructions,/sovrapposizioni/);
        else {
            assert.match(call.instructions,/soltanto ciò che rientra nel ritratto/);
            assert.doesNotMatch(call.instructions,/baricentro|caviglia/);
        }
        assert.equal(call.input[0].content[1].image_url,'data:image/webp;base64,AAEC');
        for (const instruction of ['avatar','posa','prospettiva','pennellate','luce','temperamento','bonus numerici','un solo oggetto']) {
            assert.ok(call.instructions.includes(instruction),kind+' – '+instruction);
        }
    }
    assert.doesNotMatch(JSON.stringify(calls),/PRIVATE|fake-prompt-test/);
    const reads = profileReads.length;
    for (const kind of ['ability-icon','skill-icon','item-art','drop-art','tree-icons','paper','tile']) {
        assert.equal((await run({...base,kind,itemId:'step'})).status,200);
        assert.equal(subject().info,undefined);
        assert.equal(subject().equipment,undefined);
        assert.doesNotMatch(calls.at(-1).instructions,/temperamento|Osserva l’avatar|baricentro|sovrapposizioni|nel ritratto/);
        if (kind === 'ability-icon') {
            assert.equal(subject().ability,'Passo di nebbia');
            assert.equal(calls.at(-1).input[0].content[1].detail,'low');
        }
    }
    assert.equal((await run({...base,kind:'dossier-art',useAvatar:false})).status,200);
    assert.match(calls.at(-1).instructions,/Se il capitolo mette in scena figure/);
    assert.equal(subject().info,undefined);
    assert.equal(profileReads.length,reads);
    assert.equal((await run({...base,kind:'npc-avatar',actor:null,context:'Custode taciturna',direction:'Stringe un arpione.'})).status,200);
    assert.equal(subject().context,'Custode taciturna');
    assert.equal(subject().direction,'Stringe un arpione.');
    assert.equal(calls.at(-1).input[0].content.length,1);
    assert.doesNotMatch(calls.at(-1).instructions,/Osserva l’avatar/);
    assert.match(calls.at(-1).instructions,/prospettiva/);
    checkFigure(calls.at(-1).instructions);
    const missing = {worldId:'world',actorId:'missing'};
    assert.equal((await run({...base,actor:missing})).status,200);
    assert.deepEqual(subject().info,{race:'Elf'});
    assert.equal(subject().creature,'humanoid');
    assert.equal(calls.at(-1).input[0].content.length,1);
    data.set('campaign:'+campaign+':data:characters:override',JSON.stringify({data:[{
        name:'Custode',role:'Guardiana',images:{avatar:'media/'+avatar},
        content_blocks:[{title:'Aspetto',text:'Occhi verdi'},{type:'secret',text:'PRIVATE_LEGACY'}]
    }]}));
    assert.equal((await run({...base,actor:missing})).status,200);
    assert.equal(subject().info.role,'Guardiana');
    assert.equal(subject().info.chapters[0].text,'Occhi verdi');
    assert.equal(calls.at(-1).input[0].content[1].detail,'high');
    assert.equal((await run({...base,actor:{worldId:'world',actorId:'archived'}},player)).status,200);
    assert.equal(subject().info.role,undefined);
    assert.doesNotMatch(JSON.stringify(calls),/PRIVATE|fake-prompt-test/);
    assert.equal((await run({...base,actor:hero,kind:'drop-art'},player)).status,403);
    for(const kind of [...Object.keys(aiCatalog).filter(id=>aiCatalog[id].baseQuality),'engraving','paper','tree-icons']){
        const r=await run({...base,kind,useAvatar:false});
        assert.equal(r.status,200,kind);
        assert.equal(calls.at(-1).input[0].content.length,1);
        assert.doesNotMatch(calls.at(-1).instructions,/\{\{/);
    }
    override={model:'alternate-test',instructions:'luce naturale'};
    await run({...base,actor:null,kind:'npc-avatar'});
    assert.equal(calls.at(-1).model,'alternate-test');
    assert.match(calls.at(-1).instructions,/luce naturale/);
    override={prompt:'Bozza per {{purpose}}.',instructions:'Inchiostro blu.'};
    assert.equal((await run(base)).status,200);
    checkFigure(calls.at(-1).instructions);
    assert.match(calls.at(-1).instructions,/Bozza per Nuova illustrazione/);
    assert.ok(calls.at(-1).instructions.endsWith('Inchiostro blu.'));
    assert.equal((await run({...base,kind:'item-art'})).status,200);
    assert.doesNotMatch(calls.at(-1).instructions,/baricentro/);
    reply=()=>Response.json({error:{message:'PRIVATE'}},{status:403});
    const failed=await run(base);
    assert.equal(failed.status,502);
    assert.doesNotMatch(await failed.text(),/PRIVATE/);
    reply=()=>Response.json({status:'incomplete',output:[]});
    assert.equal((await run(base)).status,502);

    const job={form:{name:'DM',description:'Originale'},references:[],options:{}, avatarDirection:'Manto indaco',tokenDirection:'Cornice dorata'};
    assert.match(npcImagePrompt(job,'avatar',0),/Manto indaco/);
    assert.doesNotMatch(npcImagePrompt(job,'avatar',0),/Cornice dorata/);
    assert.match(npcImagePrompt(job,'token',1),/Cornice dorata/);
    assert.equal(job.form.description,'Originale');
    assert.match(cardPrompt('Test'),/Within the requested crop/);
    const decoration = slot => dossierArtInput({draft:{decorationSlot:slot}},'avatar','paper').prompt;
    assert.match(decoration('engraving'),/Within the requested crop/);
    assert.doesNotMatch(decoration('paper'),/Within the requested crop|supporting limbs/);
    assert.match(dossierArtInput({draft:{name:'Luogo',chapter:'Il portico.'}}).prompt,/For figures already in the scene/);
    for(const kind of ['actor-avatar','npc-avatar','actor-token','npc-token','npc-idle','npc-hover','actor-card','dossier-art']){
        const entry=aiCatalog[kind];
        assert.ok(entry.anatomy,kind);
        for (const prompt of [entry.prompt,'Stile libero','{{#portrait}}{{anatomy}}{{/portrait}}']) {
            const rendered=renderConfiguredPrompt({...entry,prompt},{portrait:false});
            assert.equal(rendered.split(entry.anatomy).length,2,kind);
            assert.doesNotMatch(rendered,/\{\{/);
        }
    }
    assert.equal(withArtDirection('base',''),'base');
    assert.equal(validArtDirection('a'.repeat(1501)),false);
    assert.equal(validArtDirection({}),false);
    console.log('Astra: profile, portrait direction, privacy, permissions, fallback, settings and errors OK');
} finally {globalThis.fetch=oldFetch;}
