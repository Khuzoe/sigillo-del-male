import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {Miniflare} from '../workers/main-worker/node_modules/miniflare/dist/src/index.js';
import {build} from '../workers/main-worker/node_modules/esbuild/lib/main.js';
import {catalog} from '../assets/js/shared/khuzoe-blocks/index.mjs';
import {ASTRA, makeRequest, previewFor} from '../assets/js/shared/khuzoe-blocks/editor/astra-contract.mjs';
import {createSimulator} from '../assets/js/shared/khuzoe-blocks/simulator/session.mjs';

const bundle = await build({
    entryPoints:[fileURLToPath(new URL('../workers/main-worker/src/index.js',import.meta.url))],
    bundle:true, format:'esm', write:false
});
const bindings = {JWT_SECRET:'astra-test-only', CAMPAIGN_EDITOR_ACCOUNT_IDS:'test:dm', OPENAI_API_KEY:'provider-test-only'};
const rule = {id:'custom.cura',on:'use',steps:[
    {op:'hp.give',args:{amount:8,type:'healing'}},{op:'return',args:{value:true}}
]};
const proposal = {status:'proposal',title:'Cura',summary:'Cura fissa',notes:[]};
const calls = [], outcomes = [];
const runtime = new Miniflare({
    modules:true,script:bundle.outputFiles[0].text,bindings,compatibilityDate:'2026-05-15',r2Buckets:['MEDIA_BUCKET'],
    // Tutte le richieste in uscita terminano qui, anche quelle non previste.
    outboundService:async request => {
        calls.push({url:request.url,method:request.method,auth:request.headers.get('Authorization'),body:await request.text()});
        const outcome = outcomes.shift();
        if (outcome === 'limit') return Response.json({error:{code:'rate_limit_exceeded',message:'private-detail'}},{status:429});
        if (outcome === 'truncated') return Response.json({status:'incomplete',incomplete_details:{reason:'max_output_tokens'},
            output:[{content:[{type:'output_text',text:'{"private-detail"'}]}]});
        if (outcome === 'refusal') return Response.json({status:'completed',output:[{content:[{type:'refusal',refusal:'private-detail'}]}]});
        const steps = outcome === 'invalid' ? [{op:'custom.inesistente',args:{}}] : rule.steps;
        const answer = outcome === 'unsupported' || outcome === 'confirmed'
            ? {status:'unsupported',title:'',summary:outcome === 'confirmed' ? 'Limite confermato.' : 'Blocco non trovato.',
                notes:[],rules:[],trialJson:'null'}
            : {...proposal,rules:[{id:rule.id,on:rule.on,stepsJson:JSON.stringify(steps)}],trialJson:'null'};
        return Response.json({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify(answer)}]}]});
    }
});

function token(accountId) {
    const parts = [{alg:'HS256',typ:'JWT'},{accountId,exp:Math.floor(Date.now()/1000)+3600}];
    const unsigned = parts.map(v => Buffer.from(JSON.stringify(v)).toString('base64url')).join('.');
    return unsigned+'.'+createHmac('sha256',bindings.JWT_SECRET).update(unsigned).digest('base64url');
}

function post(account,body,campaign='test') {
    const headers = {'Content-Type':'application/json'};
    if (account) headers.Authorization = 'Bearer '+token(account);
    return runtime.dispatchFetch('https://worker.test/api/ai/automations?campaign='+campaign,{
        method:'POST',headers,body:JSON.stringify(body)
    });
}

function checkContext(call,request,full,repair) {
    assert.equal(call.url,'https://api.openai.com/v1/responses');
    assert.equal(call.method,'POST');
    assert.equal(call.auth,'Bearer '+bindings.OPENAI_API_KEY);
    const payload = JSON.parse(call.body);
    assert.equal(payload.model,'gpt-6.2-astra');
    assert.equal(payload.store,false);
    const message = JSON.parse(payload.input[0].content[0].text);
    assert.equal(message.instruction,request.instruction);
    assert.deepEqual(message.rule,request.rule);
    if (repair) {
        assert.ok(message.repair.issue);
        assert.equal(message.repair.answer.rules[0].steps[0].op,'custom.inesistente');
    } else if (!full) assert.equal(message.repair,undefined);
    const sdk = message.sdk;
    if (!full) {
        assert.notEqual(sdk.complete,true);
        assert.ok(sdk.contracts.length < catalog.operations.length);
        return;
    }
    assert.equal(sdk.complete,true);
    assert.deepEqual(sdk.otherOperations,{});
    assert.equal(sdk.contracts.length,436);
    const contracts = new Map(sdk.contracts.map(row => [row.id,row]));
    assert.equal(contracts.size,catalog.operations.length);
    assert.ok(contracts.has('counter.streak'));
    for (const op of catalog.operations) {
        assert.deepEqual(contracts.get(op.id)?.variants,op.variants,'Firme incomplete per '+op.id);
    }
}

async function runSequence(request,sequence,status=200) {
    const count = calls.length;
    outcomes.push(...sequence);
    const response = await post('dm',request);
    const raw = await response.text();
    assert.equal(response.status,status,raw);
    assert.equal(calls.length-count,sequence.length,'Numero di tentativi errato per '+sequence.join(', '));
    const review = sequence.indexOf('unsupported');
    for (let i=0;i<sequence.length;i++) {
        checkContext(calls[count+i],request,review >= 0 && i > review,sequence[i-1] === 'invalid');
    }
    assert.doesNotMatch(raw,/private-detail|custom\.inesistente|provider-test-only|astra-test-only|stepsJson|trialJson/);
    const data = JSON.parse(raw);
    assert.equal(data.ok,status === 200);
    if (!data.ok) return;
    assert.equal(data.corrected,sequence.includes('invalid'));
    assert.equal(data.catalogReviewed,review >= 0);
    assert.equal(data.format,ASTRA);
    assert.equal(data.sdk,catalog.moduleVersion);
    assert.equal(data.contracts,catalog.source);
    return data;
}

async function propose(request,source,sequence=['proposal']) {
    const data = await runSequence(request,sequence);
    assert.deepEqual(data.answer,{...proposal,rules:[rule],trial:null});
    const {project,plan} = previewFor(data,request,source);
    assert.equal(plan.id,rule.id);
    assert.equal((await createSimulator(plan.draft).run(plan,{mode:'auto'})).value,true);
    return project;
}

try {
    const create = makeRequest({mode:'create',instruction:'All’uso, cura il bersaglio di 8 PF.'});
    assert.equal((await post(null,create)).status,401);
    assert.equal((await post('player',create)).status,403);
    assert.equal((await post('dm',create,'altra')).status,403);
    assert.equal(calls.length,0,'Nessuna chiamata al provider senza i permessi della campagna');
    for (const key of ['sdk','contracts']) {
        const response = await post('dm',{...create,[key]:'obsoleto'});
        assert.equal(response.status,400,'Versione '+key+' non rifiutata, HTTP '+response.status);
    }
    assert.equal(calls.length,0,'Versioni incompatibili respinte prima della generazione');

    const project = await propose(create);
    const existing = project.manifest.rules[0];
    existing.steps[0].args.amount = 5;
    const edit = makeRequest({mode:'edit',instruction:'Cambia la cura da 5 a 8 PF.',rule:existing,selected:0});
    const preview = await propose(edit,project);
    assert.equal(preview.entry,project.entry);
    assert.deepEqual(preview.manifest.rules,[rule]);
    assert.equal(existing.steps[0].args.amount,5,'La proposta non deve cambiare la bozza originale');
    await propose(create,undefined,['invalid','proposal']);
    await propose(create,undefined,['unsupported','proposal']);
    await propose(edit,project,['invalid','unsupported','proposal']);
    await propose(create,undefined,['unsupported','invalid','proposal']);
    const confirmed = await runSequence(create,['unsupported','confirmed']);
    assert.equal(confirmed.answer.status,'unsupported');
    assert.equal(confirmed.answer.summary,'Limite confermato.');
    assert.equal(previewFor(confirmed,create).project,undefined);
    for (const [sequence,status] of [
        [['invalid','invalid'],422], [['limit'],502], [['truncated'],502], [['refusal'],502],
        [['unsupported','limit'],502], [['invalid','unsupported','invalid'],422]
    ]) {
        await runSequence(create,sequence,status);
    }
    console.log('Astra automazioni — accesso, catalogo, creazione, modifica, simulazione ed errori verificati con provider simulato.');
} finally {
    await runtime.dispose();
}
