import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {Miniflare} from '../workers/main-worker/node_modules/miniflare/dist/src/index.js';
import {build} from '../workers/main-worker/node_modules/esbuild/lib/main.js';
import {aiCatalog} from '../workers/main-worker/src/ai-catalog.js';
import {handleAiModels, readAiSettings, renderConfiguredPrompt, renderPrompt, resolveImageQuality} from '../workers/main-worker/src/ai-settings.js';
import {npcImagePrompt} from '../workers/main-worker/src/npc-generation.js';
import {generateAbilityTranslation} from '../workers/main-worker/src/ability-translations.js';

const bundle = await build({entryPoints:['workers/main-worker/src/index.js'], bundle:true, format:'esm', write:false});
const bindings = {JWT_SECRET:'settings-test-only', GLOBAL_ADMIN_ACCOUNT_IDS:'admin', CAMPAIGN_EDITOR_ACCOUNT_IDS:'test:dm', ASSETS_WALL_MODEL:'wall-environment-model', OPENAI_API_KEY:'models-test-only'};
let catalogCalls = 0, providerStatus = 200, providerError = 'private-provider-detail';
const runtime = new Miniflare({modules:true, script:bundle.outputFiles[0].text, bindings, compatibilityDate:'2026-05-15', r2Buckets:['MEDIA_BUCKET'],
    outboundService: request => {
        catalogCalls++;
        assert.equal(request.url, 'https://api.openai.com/v1/models'); assert.equal(request.method, 'GET');
        assert.equal(request.headers.get('Authorization'), 'Bearer models-test-only');
        return Response.json(providerStatus === 200 ? {data:[{id:'gpt-image-2.6-flare'}, {id:'gpt-6.2-sol'}, {id:'gpt-6.2-sol'},
            {id:'retired', shutdown_date:'2000-01-01'}, {id:'invalid model'}, null]} : {error:providerError}, {status:providerStatus});
    }});
const originalFetch = globalThis.fetch;
try {
    const env = {...bindings, MEDIA_BUCKET:await runtime.getR2Bucket('MEDIA_BUCKET')};
    function token(accountId) {
        const parts = [{alg:'HS256', typ:'JWT'}, {accountId, exp:Math.floor(Date.now()/1000)+3600}];
        const unsigned = parts.map(value => Buffer.from(JSON.stringify(value)).toString('base64url')).join('.');
        return unsigned + '.' + createHmac('sha256', env.JWT_SECRET).update(unsigned).digest('base64url');
    }
    const call = (account, body) => runtime.dispatchFetch('https://worker.test/api/admin/ai-settings?campaign=test', {
        method:body ? 'PUT' : 'GET', headers:account ? {Authorization:'Bearer ' + token(account)} : {},
        body:body ? JSON.stringify(body) : undefined
    });
    assert.equal((await call()).status, 401);
    const models = (account, method = 'GET') => runtime.dispatchFetch('https://worker.test/api/admin/ai-models', {
        method, headers:account ? {Authorization:'Bearer ' + token(account)} : {}
    });
    assert.equal((await models()).status, 401);
    assert.equal((await models('dm')).status, 403);
    assert.equal((await models('admin', 'PUT')).status, 405);
    const noKey = await handleAiModels(new Request('https://worker.test/api/admin/ai-models'), {}, {});
    assert.equal(noKey.status, 200);
    const offline = await noKey.json();
    assert.equal(offline.source, 'local'); assert.match(offline.notice, /non è configurata/);
    assert.equal(catalogCalls, 0);
    const catalog = await models('admin');
    assert.equal(catalog.status, 200, 'Chiamate al catalogo simulato ' + catalogCalls + ' — ' + await catalog.clone().text());
    assert.equal(catalog.headers.get('Cache-Control'), 'private, no-store');
    assert.deepEqual(await catalog.json(), {source:'openai', models:['gpt-6.2-sol', 'gpt-image-2.6-flare']});
    for (const [status, error, expectedNotice] of [
        [403, {message:'private-provider-detail'}, /List models/],
        [401, {message:'Missing scopes: api.model.read'}, /List models/],
        [401, {code:'invalid_api_key', message:'private-provider-detail'}, /autenticazione/],
        [429, {message:'private-provider-detail'}, /temporaneamente/]
    ]) {
        providerStatus = status; providerError = error;
        const response = await models('admin');
        assert.equal(response.status, 200);
        const fallback = await response.json();
        assert.equal(fallback.source, 'local'); assert.match(fallback.notice, expectedNotice);
        assert.ok(fallback.models.includes('gpt-image-2.6-flare') && fallback.models.includes(bindings.ASSETS_WALL_MODEL));
        assert.doesNotMatch(JSON.stringify(fallback), /private-provider-detail|models-test-only/);
    }
    for (const account of ['dm', 'player']) {
        assert.equal((await call(account)).status, 403);
        assert.equal((await call(account, {})).status, 403);
    }
    const list = async () => (await (await call('admin')).json()).entries;
    const entries = await list();
    assert.deepEqual(entries.map(row => row.id), Object.keys(aiCatalog));
    assert.equal(entries.find(row => row.id === 'walls').model, env.ASSETS_WALL_MODEL);
    assert.equal(entries.find(row => row.id === 'walls').modelFamily, 'responses');
    assert.equal(entries.find(row => row.id === 'npc-hover').modelFamily, 'image');
    for (const entry of entries) {
        assert.equal(entry.instructions, '');
        const anatomy = entry.anatomy ? renderPrompt(entry.anatomy).trim() : '';
        assert.equal(renderConfiguredPrompt(entry), renderPrompt(entry.prompt, {anatomy}), entry.id);
        if (anatomy) assert.equal(renderConfiguredPrompt(entry).split(anatomy).length, 2, entry.id);
    }
    assert.equal(renderPrompt('{{#name}}{{name}}{{/name}}', {name:'{{description}}'}), '{{description}}');
    const idle = entries.find(row => row.id === 'npc-idle');
    assert.equal(idle.quality, ''); assert.equal(resolveImageQuality(idle), 'xhigh');
    assert.equal(resolveImageQuality({...idle, model:'gpt-image-2'}), 'high');
    assert.equal(resolveImageQuality(idle, 'medium'), 'medium');
    for (const quality of ['ultra', false, null]) assert.equal((await call('admin', {...idle, quality})).status, 400);
    assert.equal((await call('admin', {...idle, model:'gpt-image-2', quality:'xhigh'})).status, 400);
    assert.equal((await call('admin', {...entries.find(row => row.id === 'walls'), quality:'high'})).status, 400);
    for (const prompt of ['', '{{secret}}', '{{#direction}}', '{{/direction}}', '{{name']) {
        assert.equal((await call('admin', {...idle, prompt})).status, 400);
    }
    assert.equal((await call('admin', {...idle, model:'https://remote.test'})).status, 400);
    for (const instructions of [null, 1, 'x'.repeat(4001)]) {
        assert.equal((await call('admin', {...idle, instructions})).status, 400);
    }
    const hover = entries.find(row => row.id === 'npc-hover');
    const instructions = 'Mantieni  la luce.\n\nUna scritta può contenere {{name}}.';
    assert.equal((await call('admin', {...hover, instructions, quality:'low'})).status, 200);
    const configured = await readAiSettings(env, hover.id);
    assert.equal(resolveImageQuality(configured, 'max'), 'low');
    const pose = {form:{name:'Livia', description:'Custode del faro'}, poseDirection:'Solleva la lanterna.'};
    assert.equal(npcImagePrompt(pose, 'hover', 2, configured), npcImagePrompt(pose, 'hover', 2) + '\n\n' + instructions);
    assert.equal(npcImagePrompt(pose, 'idle', 1, idle), npcImagePrompt(pose, 'idle', 1));
    const legacy = {id:hover.id, revision:configured.revision, model:'custom-image', prompt:'Immagine. {{direction}}'};
    assert.equal((await call('admin', legacy)).status, 200);
    assert.equal((await readAiSettings(env, hover.id)).instructions, instructions);
    const preserved = await readAiSettings(env, hover.id);
    assert.equal(preserved.quality, 'low');
    assert.equal(preserved.prompt, legacy.prompt);
    const withPose = npcImagePrompt(pose, 'hover', 2, preserved);
    assert.match(withPose, /Within the requested crop/);
    assert.ok(withPose.includes('Immagine. "Solleva la lanterna."'));
    assert.ok(withPose.endsWith(instructions));
    assert.equal((await call('admin', {id:hover.id, revision:preserved.revision, ...hover.defaults})).status, 200);
    assert.equal((await readAiSettings(env, hover.id)).quality, '');
    const entry = entries.find(row => row.id === 'translation');
    const custom = {id:entry.id, model:'custom-model', prompt:'Traduci soltanto il testo.', instructions, revision:''};
    const parallel = await Promise.all([call('admin', custom), call('admin', custom)]);
    assert.deepEqual(parallel.map(result => result.status).sort(), [200, 409]);
    const saved = (await list()).find(row => row.id === entry.id);
    assert.equal(saved.prompt, custom.prompt); assert.equal(saved.model, custom.model);
    let captured;
    globalThis.fetch = async (_, options) => {
        captured = JSON.parse(options.body);
        return Response.json({status:'completed', output:[{type:'message', content:[{type:'output_text', text:JSON.stringify({name:'Nome', description:'Testo'})}]}]});
    };
    await generateAbilityTranslation({translationSource:{name:'Name', description:'Text'}}, env, new AbortController().signal);
    assert.equal(captured.model, custom.model); assert.equal(captured.instructions, custom.prompt + '\n\n' + instructions);
    assert.deepEqual(JSON.parse(captured.input), {name:'Name', description:'Text'});
    const reset = await call('admin', {...saved.defaults, id:saved.id, revision:saved.revision});
    assert.equal(reset.status, 200);
    assert.equal((await call('admin', {...custom, revision:saved.revision})).status, 409);
    const restored = (await list()).find(row => row.id === entry.id);
    assert.equal(restored.model, entry.model); assert.equal(restored.prompt, entry.prompt); assert.equal(restored.instructions, '');
    console.log('Admin AI settings: model discovery, access controls, provider failures, conditional R2 writes, generation configuration and reset passed.');
} finally {
    globalThis.fetch = originalFetch;
    await runtime.dispose();
}
