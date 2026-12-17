import assert from 'node:assert/strict';
import worker from '../workers/main-worker/src/index.js';
import {aiCatalog} from '../workers/main-worker/src/ai-catalog.js';
import {npcImagePrompt} from '../workers/main-worker/src/npc-generation.js';
import {withArtDirection,validArtDirection} from '../workers/main-worker/src/art-direction.js';

const campaign = 'cripta-di-sangue';
const avatar = 'campaigns/' + campaign + '/avatars/reference.webp';
const makeActor = actorType => ({actorType, name:'Custode', ownerAccountIds:['player'],
    media:{avatar:{path:'media/' + avatar}}, definition:{items:[{name:'Lancia',type:'weapon'}], notes:'PRIVATE_SHEET'}});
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
    assert.equal(withArtDirection('base',''),'base');
    assert.equal(validArtDirection('a'.repeat(1501)),false);
    assert.equal(validArtDirection({}),false);
    console.log('Astra: authorization, text-only request, references, settings, prompt isolation and errors OK');
} finally {globalThis.fetch=oldFetch;}
