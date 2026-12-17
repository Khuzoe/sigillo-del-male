import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import puppeteer from 'puppeteer';
import {aiCatalog} from '../workers/main-worker/src/ai-catalog.js';
import {renderConfiguredPrompt} from '../assets/js/shared/ai-prompt-template.mjs';
import {exampleValues} from '../assets/js/shared/admin-prompt-editor.mjs';

const entries = Object.entries(aiCatalog).map(([id, entry]) => ({
    id, ...entry, instructions:'', ...(entry.baseQuality && {quality:''}),
    defaults:{prompt:entry.prompt, model:entry.model, instructions:'', ...(entry.baseQuality && {quality:''})}, revision:''
}));
const origin = 'http://localhost:9321', browser = await puppeteer.launch({headless:true, pipe:true});
try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.evaluateOnNewDocument(rows => {
        window.CriptaApp = {
            onPageReady:(_id, callback) => callback(), auth:{getToken:() => 'test'},
            api:{
                get:async path => {
                    if (path === 'api/admin/ai-models') {
                        const failure = sessionStorage.getItem('catalogError');
                        if (failure === 'legacy') {
                            const error = 'La chiave del progetto non ha accesso al catalogo OpenAI.';
                            throw Object.assign(new Error('HTTP 502: ' + error), {status:502, payload:{error}});
                        }
                        if (failure) return {source:'local', models:['gpt-image-2.6-flare'], notice:'Controlla il permesso «List models».'};
                        return {models:['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst', 'gpt-image-2', 'gpt-6.2-sol', 'gpt-5.4-mini', 'text-embedding-test']};
                    }
                    return {entries:rows.map(row => ({...row, ...JSON.parse(sessionStorage.getItem(row.id))}))};
                },
                request:async (_path, {body}) => {
                    if (body.revision !== (JSON.parse(sessionStorage.getItem(body.id))?.revision || '')) {
                        throw Object.assign(new Error('Configurazione modificata altrove.'), {status:409});
                    }
                    sessionStorage.setItem(body.id, JSON.stringify({...body, revision:'saved'}));
                    return {revision:'saved'};
                }
            }
        };
    }, entries);
    await page.setRequestInterception(true);
    page.on('request', async request => {
        const url = new URL(request.url());
        if (url.origin !== origin || /\/(layout|spoiler-policy)\.js$/.test(url.pathname)) {
            return request.respond({contentType:'text/javascript', body:''});
        }
        try {
            const body = await readFile(new URL('..' + url.pathname, import.meta.url));
            const type = url.pathname.endsWith('.html') ? 'text/html' : url.pathname.endsWith('.css') ? 'text/css' : 'text/javascript';
            await request.respond({contentType:type + '; charset=utf-8', body});
        } catch { await request.respond({status:404}); }
    });
    const input = (selector, text) => page.$eval(selector, (field, value) => {
        field.value = value; field.dispatchEvent(new Event('input', {bubbles:true}));
    }, text);
    const value = selector => page.$eval(selector, field => field.value);
    const content = selector => page.$eval(selector, field => field.textContent);
    const clean = () => page.$eval('[data-ai-save]', button => button.disabled);
    const row = (id, part) => 'tr:has([data-feature="' + id + '"]) [data-row-' + part + ']';
    const savedRowModel = id => page.$eval(row(id, 'choice'), select => select.options[0].value);
    const selectEntry = async id => {
        if (await page.$eval('[data-ai-editor]', el => !el.hidden)) await page.click('[data-ai-back]');
        await page.click('[data-feature="' + id + '"]');
    };
    const saved = () => page.evaluate(() => JSON.parse(sessionStorage.getItem('npc-hover')));
    const openEditor = () => page.waitForSelector('[data-ai-editor]', {visible:true});
    const save = async () => {
        await page.click('[data-ai-save]');
        await page.waitForFunction(() => document.querySelector('[data-ai-feedback]').textContent.includes('salvate'));
    };
    await page.goto(origin + '/pages/admin-ai.html');
    await page.waitForSelector('[data-ai-overview]', {visible:true});
    assert.equal(await page.$$eval('[data-ai-table] tbody', nodes => nodes.length), new Set(entries.map(row => row.group)).size);
    const tableModels = await page.$$eval('[data-feature]', nodes => nodes.map(n => [n.dataset.feature,n.closest('tr').querySelector('[data-row-choice]').value]));
    assert.deepEqual(tableModels, entries.map(row => [row.id, row.model]));
    const imageRows = entries.filter(entry => entry.baseQuality);
    assert.equal(await page.$$eval('[data-row-quality]', fields => fields.filter(field => field.checkVisibility()).length), imageRows.length);
    assert.match(await content(row('npc-idle', 'quality')), /Dal generatore · xhigh/);
    assert.match(await content(row('npc-hover', 'quality')), /Dal generatore · max/);
    await page.select(row('drop-art', 'quality'), 'max');
    await page.click(row('drop-art', 'save'));
    assert.equal(await page.evaluate(() => JSON.parse(sessionStorage.getItem('drop-art')).quality), 'max');
    await page.select(row('drop-art', 'choice'), 'gpt-image-2');
    assert.ok(await page.$eval(row('drop-art', 'save'), button => button.disabled));
    await page.select(row('drop-art', 'quality'), 'medium');
    await page.click(row('drop-art', 'save'));
    assert.equal(await page.evaluate(() => JSON.parse(sessionStorage.getItem('drop-art')).quality), 'medium');
    const hoverId = 'npc-hover', imageModel = 'gpt-image-2.6-flare';
    await page.select(row(hoverId, 'choice'), imageModel);
    await page.select(row(hoverId, 'quality'), 'low');
    assert.ok(await page.$eval('[data-ai-overview]', el => !el.hidden));
    assert.equal(await saved(), null);
    await page.select(row('translation', 'choice'), 'gpt-5.4-mini');
    await page.click(row('translation', 'save'));
    assert.equal(await page.evaluate(() => JSON.parse(sessionStorage.getItem('translation')).model), 'gpt-5.4-mini');
    assert.equal(await saved(), null);
    await selectEntry(hoverId);
    await input('[data-ai-instructions]', 'Questa è una bozza.');
    await page.click('[data-ai-back]');
    await page.click(row(hoverId, 'save'));
    assert.equal((await saved()).model, imageModel);
    assert.equal((await saved()).quality, 'low');
    assert.equal((await saved()).instructions, '');
    assert.equal((await saved()).prompt, entries.find(entry => entry.id === hoverId).prompt);
    await selectEntry(hoverId);
    assert.equal(await value('[data-ai-instructions]'), 'Questa è una bozza.');
    assert.equal(await value('[data-ai-quality]'), 'low');
    await save(); assert.equal((await saved()).instructions, 'Questa è una bozza.');
    await page.click('[data-ai-back]');
    await page.select(row('translation', 'choice'), '@manual');
    await input(row('translation', 'model'), 'custom-text');
    await page.select(row(hoverId, 'choice'), 'gpt-image-2.6-sunburst');
    await page.evaluate(() => {
        const existing = JSON.parse(sessionStorage.getItem('npc-hover'));
        sessionStorage.setItem('npc-hover', JSON.stringify({...existing, revision:'other', instructions:'Modifica esterna'}));
    });
    await page.click(row(hoverId, 'save'));
    assert.match(await content(row(hoverId, 'feedback')), /altrove/);
    assert.equal((await saved()).instructions, 'Modifica esterna');
    await page.click(row(hoverId, 'reload'));
    assert.equal(await value(row(hoverId, 'choice')), imageModel);
    await page.click(row('translation', 'save'));
    assert.equal(await page.evaluate(() => JSON.parse(sessionStorage.getItem('translation')).model), 'custom-text');
    await page.evaluate(() => sessionStorage.clear()); await page.reload();
    await page.waitForSelector('[data-ai-overview]', {visible:true});
    const choices = () => page.$$eval('[data-ai-model-choice] option', options => options.map(o => o.value));
    for (const entry of entries) {
        await selectEntry(entry.id);
        assert.equal(await value('[data-ai-prompt]'), entry.prompt, entry.id);
        assert.ok(await clean());
        const visible = await page.evaluate(() => [...document.querySelectorAll('textarea,input,select')]
            .filter(field => field.checkVisibility()).map(field => field.tagName));
        assert.deepEqual(visible, entry.baseQuality ? ['SELECT','SELECT','TEXTAREA'] : ['SELECT','TEXTAREA'], entry.id + ' simple editor');
        assert.equal(await content('[data-ai-preview]'), renderConfiguredPrompt(entry, exampleValues(entry.id, false)));
        assert.ok((await content('[data-ai-purpose]')).length > 20);
        assert.equal(await value('[data-ai-model-choice]'), entry.model);
    }

    await selectEntry('image-prompt');
    await page.click('.ai-settings__example > summary');
    assert.match(await content('[data-ai-preview]'), /baricentro/);
    await page.select('[data-ai-scenario]', 'full');
    assert.match(await content('[data-ai-preview]'), /soltanto ciò che rientra nel ritratto/);
    assert.doesNotMatch(await content('[data-ai-preview]'), /baricentro/);
    await selectEntry('npc-hover');
    assert.match(await content('[data-ai-purpose]'), /mouse/);
    assert.ok((await choices()).includes('gpt-image-2.6-flare'));
    assert.ok(!(await choices()).includes('gpt-6.2-sol') && !(await choices()).includes('gpt-image-2'));
    await page.select('[data-ai-model-choice]', 'gpt-image-2.6-flare');
    const guide = 'Conserva  la luce.\n\nSolleva una mano. {{testo libero}}';
    await input('[data-ai-instructions]', guide);
    await selectEntry('npc-idle');
    assert.equal(await value('[data-ai-instructions]'), '');
    assert.equal(await value('[data-ai-model-choice]'), entries.find(row => row.id === 'npc-idle').model);
    assert.equal(await savedRowModel('npc-hover'), 'gpt-image-2.6-sunburst');
    await selectEntry('translation');
    assert.ok((await choices()).includes('gpt-5.4-mini') && !(await choices()).includes('gpt-image-2.6-flare'));
    await selectEntry('npc-hover');
    assert.equal(await value('[data-ai-instructions]'), guide);
    assert.equal(await value('[data-ai-model-choice]'), 'gpt-image-2.6-flare');
    await page.click('.ai-settings__example > summary');
    await page.select('[data-ai-scenario]', 'full');
    const hover = entries.find(row => row.id === 'npc-hover');
    assert.equal(await content('[data-ai-preview]'), renderConfiguredPrompt({...hover, instructions:guide}, exampleValues(hover.id, true)));
    await save();
    assert.equal((await saved()).instructions, guide);
    assert.equal((await saved()).prompt, hover.prompt);
    assert.equal((await saved()).model, 'gpt-image-2.6-flare');
    assert.equal(await savedRowModel('npc-hover'), 'gpt-image-2.6-flare');
    await page.evaluate(() => sessionStorage.setItem('catalogError', '1'));
    await page.goto(origin + '/pages/admin-ai.html?generatore=npc-hover'); await openEditor();
    await page.waitForSelector('[data-ai-model-retry]', {visible:true});
    assert.equal(await value('[data-ai-model-choice]'), 'gpt-image-2.6-flare');
    assert.equal(await value('[data-ai-instructions]'), guide);
    assert.match(await content('[data-ai-model-status]'), /List models/);
    await page.click('[data-ai-back]');
    assert.equal(await value(row('npc-idle', 'choice')), 'gpt-image-2.6-sunburst');
    assert.match(await page.$eval(row('npc-idle', 'choice') + ' optgroup', group => group.label), /locali/);
    assert.ok(!await page.$eval(row('npc-idle', 'choice'), el => [...el.options].some(o => o.value === 'gpt-6.2-sol')));
    await page.select(row('npc-idle', 'choice'), 'gpt-image-2.6-flare');
    await page.select(row('npc-idle', 'quality'), 'xhigh'); await page.click(row('npc-idle', 'save'));
    assert.equal(await page.evaluate(() => JSON.parse(sessionStorage.getItem('npc-idle')).model), 'gpt-image-2.6-flare');
    assert.equal(await page.evaluate(() => JSON.parse(sessionStorage.getItem('npc-idle')).quality), 'xhigh');
    await selectEntry('translation');
    assert.ok((await choices()).includes('gpt-6.2-sol') && !(await choices()).includes('gpt-image-2.6-flare'));
    await page.evaluate(() => sessionStorage.setItem('catalogError', 'legacy'));
    await page.click('[data-ai-model-retry]');
    await page.waitForFunction(() => document.querySelector('[data-ai-model-status]').textContent.includes('La chiave del progetto'));
    assert.doesNotMatch(await content('[data-ai-model-status]'), /HTTP 502/);
    assert.ok((await choices()).includes('gpt-6.2-sol'));
    await selectEntry('npc-hover');

    await page.click('[data-ai-advanced] > summary');
    const raw = 'Prima  riga.\n\n{{#direction}}{{direction}}{{/direction}}{{^direction}}A riposo.{{/direction}}\n\nUltima riga.';
    await input('[data-ai-prompt]', '{{#direction}}');
    assert.ok(await clean());
    assert.match(await content('[data-ai-error]'), /chiusura/);
    await input('[data-ai-prompt]', raw);
    await page.select('[data-ai-model-choice]', '@manual');
    await input('[data-ai-model]', 'modello-personalizzato');
    await page.evaluate(() => sessionStorage.removeItem('catalogError'));
    await page.click('[data-ai-model-retry]');
    await page.waitForSelector('[data-ai-model-retry]', {hidden:true});
    assert.equal(await value('[data-ai-model]'), 'modello-personalizzato');
    assert.equal(await value('[data-ai-model-choice]'), '@manual');
    assert.match(hover.anatomy, /Within the requested crop/);
    assert.equal(await content('[data-ai-preview]'), hover.anatomy + '\n\nPrima  riga.\n\nA riposo.\n\nUltima riga.\n\n' + guide);
    await save();
    assert.equal((await saved()).prompt, raw);
    assert.equal((await saved()).model, 'modello-personalizzato');
    assert.equal((await saved()).revision, 'saved');
    await input('[data-ai-instructions]', '');
    await save();
    assert.equal((await saved()).prompt, raw);
    assert.equal((await saved()).instructions, '');
    await page.click('[data-ai-reset]');
    await save();
    assert.equal((await saved()).prompt, hover.prompt);
    assert.equal((await saved()).model, hover.model);
    await page.setViewport({width:390, height:800});
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.click('[data-ai-back]');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.ok(await page.$eval(row('npc-hover', 'choice'), select => select.getBoundingClientRect().width > 220));
    await page.select(row('npc-hover', 'choice'), 'gpt-image-2.6-flare');
    await page.click(row('npc-hover', 'save'));
    assert.equal((await saved()).model, 'gpt-image-2.6-flare');
    assert.deepEqual(errors, []);
    console.log('Verificate 27 righe con selettori, salvataggi indipendenti, bozze del prompt, conflitti, catalogo locale e modifica da mobile.');
} finally {
    await browser.close();
}
