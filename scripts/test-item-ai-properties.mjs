import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spark, poison, loadUnpreparedNeedle} from './fixtures/catalog-item-mechanics.mjs';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = fileURLToPath(new URL('../', import.meta.url));
const types = {'.html':'text/html', '.mjs':'text/javascript', '.js':'text/javascript', '.css':'text/css', '.json':'application/json'};
const existing = {name:'Sigillo', description:'Come azione infligge **1d4** danni da fuoco a una creatura e la rende avvelenata per due round.', charges:'2 usi per riposo breve', genial:true};
const item = {id:'pergamena', name:'Pergamena', type:'Arma', summary:'Una pergamena incantata.', properties:[existing]};
const directions = 'Aggiungi un’infusione di fuoco o necrotica una volta per riposo breve. Poi consenti un attacco bonus dopo un colpo senz’armi o un attacco basato su una caratteristica diversa da Forza o Destrezza con l’azione.';
const additions = [
    {name:'Infusione', charges:'1 volta per riposo breve', description:'Infligge danni aggiuntivi del tipo scelto.', clarification:'Quanti danni aggiuntivi?', hidden:false, genial:false, negative:false},
    {name:'Attacco di seguito', charges:'Azione bonus', description:'Dopo un attacco idoneo, usa la tua azione bonus per attaccare con quest’arma.', clarification:'', hidden:false, genial:false, negative:true}
];
const browser = await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH, headless:true});
try {
    for (const standalone of [false, true]) {
        const page = await browser.newPage({viewport:{width:1200,height:880}});
        const routePath = standalone ? 'tools/items-editor.html' : 'pages/oggetti.html';
        const manualAttack = {_id:'ManualAttack0001', name:'Attacco', type:'attack'};
        const manualEffect = {_id:'ManualEffect0001', name:'Avvelenato', transfer:true, flags:{world:{original:true}}};
        const record = standalone ? item : {...item, foundry:{document:{name:item.name, type:'weapon',
            system:{activities:{[manualAttack._id]:manualAttack}, properties:['fin']}, effects:[manualEffect], flags:{}}}};
        const preview = Buffer.from(await page.evaluate(() => {
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 1024;
            return canvas.toDataURL('image/webp').split(',')[1];
        }), 'base64');
        let jobs = 0, mechanicsJobs = 0, saved, iconJobs = 0, uploads = 0, iconJob, iconPath;
        await page.addInitScript(() => localStorage.setItem('discord_jwt', 'test'));
        await page.route('**/*', async route => {
            const req = route.request(), url = new URL(req.url()), p = url.pathname;
            const json = body => route.fulfill({json:body});
            if (p === '/auth/discord/verify') return json({user:{accountId:'dm'}});
            if (p === '/api/campaign/access') return json({permissions:{canManageCampaign:true}});
            if (p === '/api/data/items') {
                if (req.method() === 'POST') { saved = req.postDataJSON().data; return json({ok:true, count:1, version:2}); }
                return json({data:saved || [record], source:'kv', version:1});
            }
            if (p === '/api/items/generate') {
                const body = req.postDataJSON();
                if (body.mode === 'effect-icon') {
                    iconJobs++;
                    assert.equal(body.name, 'Avvelenato');
                    assert.ok(body.description.includes('una creatura'));
                    assert.equal(body.itemImage, undefined);
                    iconJob = iconJobs === 1 ? {id:body.requestId, iconId:body.requestId, status:'ready'}
                        : {id:body.requestId, status:'ready', iconError:'Generazione interrotta dal servizio.'};
                    return json({job:iconJob});
                }
                if (body.mode === 'item-mechanics') {
                    mechanicsJobs++;
                    assert.equal(body.source.type, 'weapon');
                    assert.deepEqual(body.source.entries.map(row => row.key), ['summary','property-0','property-2']);
                    assert.ok(!JSON.stringify(body.source).includes('Infusione della pergamena'));
                    return json({job:{id:body.requestId, status:'ready', draft:{entries:[
                        {key:'summary', action:null, note:'Descrizione narrativa.'},
                        {key:'property-0', action:{...spark, effects:[{...poison, timing:'use'}]}, note:''},
                        {key:'property-2', action:null, note:'Verifica la condizione al tavolo.'}
                    ]}}});
                }
                assert.equal(body.mode,'item-review');
                assert.equal(body.propertyMode,standalone ? 'add' : 'auto');
                assert.equal(body.field,standalone ? 'property-0' : undefined);
                assert.equal(body.notes,directions);
                jobs++;
                return json({job:{id:body.requestId,status:'ready',draft:{edits:[],appendOnly:true,additions}}});
            }
            if (iconJob && p === '/api/items/generate/' + iconJob.id + '/preview') {
                assert.equal(req.headers().authorization, 'Bearer test');
                return route.fulfill({body:preview,contentType:'image/webp'});
            }
            if (p === '/media/upload') {
                uploads++;
                const file = 'effetto-' + iconJob.id + '.webp';
                assert.ok(req.postDataBuffer().includes(Buffer.from(file)));
                iconPath = 'media/campaigns/cripta-di-sangue/items/' + file;
                return json({ok:true,path:iconPath,storedSize:preview.length});
            }
            if (iconPath && p === '/' + iconPath) return route.fulfill({body:preview,contentType:'image/webp'});
            if (url.hostname !== 'localhost') return json({});
            const file = path.resolve(root, '.' + decodeURIComponent(p));
            assert.ok(file.startsWith(root));
            try { return await route.fulfill({body:await readFile(file),contentType:types[path.extname(file)]}); }
            catch { return route.fulfill({status:404}); }
        });
        await page.goto('http://localhost:8789/' + routePath);
        if (!standalone) {
            await page.locator('#items-config-controls-button').click();
            await page.locator('[data-item-edit="pergamena"]').click();
        }
        const form = page.locator(standalone ? '#detail-form' : '[data-item-inline-editor]');
        const rows = form.locator('[data-property-index], [data-item-property-row]');
        if (standalone) await form.locator('[data-catalog-tab="properties"]').click();
        const open = form.locator(standalone ? '[data-item-ai="description"]' : '[data-item-ai="whole"]').first();
        await open.click();
        const dialog = page.locator('dialog[open]');
        if (standalone) {
            await dialog.locator('[data-field="propertyMode"]').selectOption('add');
            assert.ok(await dialog.locator('[data-rewrite]').isDisabled());
        }
        await dialog.locator('[data-field="notes"]').fill(directions);
        await dialog.locator('[data-rewrite]').click();
        await dialog.locator('[data-new-name]').waitFor();
        assert.equal(await dialog.locator('[data-review-select] option').count(), 2);
        assert.match(await dialog.locator('[data-clarification]').innerText(), /Quanti danni/);
        await dialog.locator('[data-new-name]').fill('Infusione della pergamena');
        await dialog.locator('[data-new-tone]').selectOption('genial');
        await dialog.locator('[data-new-hidden]').check();
        await dialog.locator('[data-next]').click();
        assert.equal(await dialog.locator('[data-new-tone]').inputValue(), 'negative');
        await dialog.locator('[data-new-tone]').selectOption('normal');
        await dialog.locator('[data-close]').click();
        assert.equal(await rows.count(),1);
        await open.click();
        assert.equal(await dialog.locator('[data-new-name]').inputValue(),'Attacco di seguito');
        assert.equal(await dialog.locator('[data-new-tone]').inputValue(),'normal');
        await dialog.locator('[data-prev]').click();
        assert.equal(await dialog.locator('[data-new-tone]').inputValue(),'genial');
        assert.equal(await dialog.locator('[data-new-hidden]').isChecked(),true);
        await dialog.locator('[data-add]').click();
        await dialog.waitFor({state:'detached'});
        assert.equal(jobs,1);
        assert.equal(await rows.count(),3);
        await form.locator('[data-catalog-tab="properties"]').click();
        const row = rows.first();
        const flag = key => row.locator('[data-row-field="' + key + '"], [data-property-field="' + key + '"]');
        await flag('hidden').check();
        await flag('negative').check();
        assert.ok(!(await flag('genial').isChecked()));
        assert.match(await row.locator('[data-property-traits]').innerText(),/Negativa · Solo DM/);
        await flag('genial').check();
        assert.ok(!(await flag('negative').isChecked()));
        assert.match(await row.locator('[data-property-traits]').innerText(),/Geniale · Solo DM/);
        await flag('genial').uncheck();
        assert.equal(await row.locator('[data-property-traits]').innerText(),'Solo DM');
        await flag('genial').check();
        await flag('hidden').uncheck();
        const actions = form.locator('[data-item-ai="foundry"]');
        await actions.click();
        await dialog.getByRole('button', {name:'Cerca azioni'}).click();
        const choice = dialog.locator('[data-catalog-action="property-0"]');
        await choice.waitFor();
        assert.match(await dialog.innerText(), /1d4 danni da fuoco/);
        assert.match(await dialog.innerText(), /Avvelenato · all’uso · 2 round/);
        assert.match(await dialog.innerText(), /Verifica la condizione al tavolo/);
        await choice.uncheck();
        assert.ok(await dialog.locator('[data-add]').isDisabled());
        await dialog.locator('[data-close]').click();
        await actions.click();
        assert.equal(await choice.isChecked(), false);
        await choice.check();
        await dialog.locator('[data-add]').click();
        await dialog.waitFor({state:'detached'});
        await actions.click();
        await dialog.getByRole('button', {name:'Cerca azioni'}).click();
        await dialog.getByText('Nessuna nuova azione da aggiungere.').waitFor();
        assert.equal(await dialog.locator('[data-catalog-action]').count(), 0);
        await dialog.locator('[data-close]').click();
        assert.equal(mechanicsJobs, 2);
        const effectsPanel = form.locator('[data-effect-icons]');
        const generateIcon = effectsPanel.locator('[data-item-ai="effect-icon"]').last();
        await generateIcon.click();
        assert.match(await dialog.innerText(), /1024 × 1024/);
        await dialog.getByRole('button', {name:'Genera icona', exact:true}).click();
        await dialog.locator('[data-preview]:visible').waitFor();
        assert.equal(await dialog.locator('[data-preview]').evaluate(img => img.decode().then(()=>img.naturalWidth)),1024);
        await dialog.locator('[data-close]').click();
        assert.equal(uploads,0);
        if (!standalone) {
            await effectsPanel.locator('[data-item-ai="effect-icon"]').first().click();
            assert.ok(await dialog.locator('[data-preview]').isHidden());
            await dialog.locator('[data-close]').click();
        }
        await generateIcon.click();
        await dialog.getByRole('button', {name:'Usa questa icona'}).click();
        await dialog.waitFor({state:'detached'});
        assert.equal(iconJobs,1);
        assert.equal(uploads,1);
        assert.equal(await effectsPanel.locator('img').count(),1);
        const approved = await effectsPanel.locator('img').getAttribute('src');
        await generateIcon.click();
        await dialog.getByRole('button', {name:'Rigenera icona', exact:true}).click();
        await dialog.getByText('Generazione interrotta dal servizio.').waitFor();
        await dialog.locator('[data-close]').click();
        assert.equal(await effectsPanel.locator('img').getAttribute('src'), approved);
        assert.equal(uploads,1);
        await Promise.all([
            page.waitForResponse(res => new URL(res.url()).pathname === '/api/data/items' && res.request().method() === 'POST'),
            page.locator(standalone ? '#save-json-btn' : '[data-item-edit-action="save"]').click()
        ]);
        assert.ok(saved);
        const document = saved[0].foundry.document;
        assert.equal(document.type,'weapon');
        const [added] = Object.values(document.system.activities).filter(a => a.name === 'Sigillo');
        assert.equal(added.damage.parts[0].custom.formula,'1d4');
        assert.equal(added.consumption.targets[0].type,'activityUses');
        assert.deepEqual(added.uses, {spent:0, max:'2', recovery:[{period:'sr',type:'recoverAll'}]});
        assert.ok(added.visibility.requireIdentification);
        const applied = document.effects.find(e => e._id === added.effects[0]._id);
        assert.equal(new URL(applied.img).pathname, '/' + iconPath);
        assert.deepEqual(applied.statuses,['poisoned']);
        assert.equal(applied.duration.value, 2);
        assert.equal(applied.transfer, false);
        assert.equal(document.effects.length, standalone ? 1 : 2);
        assert.ok(document.system.properties.includes('mgc'));
        if (!standalone) {
            assert.deepEqual(document.effects.find(e => e._id === manualEffect._id), manualEffect);
            assert.deepEqual(document.system.activities[manualAttack._id], manualAttack);
            assert.ok(document.system.properties.includes('fin'));
        }
        const [original, ...created] = saved[0].properties;
        assert.equal(original.description,existing.description);
        assert.equal(original.charges,existing.charges);
        assert.equal(original.genial,true);
        assert.equal(saved[0].summary,item.summary);
        assert.deepEqual(created.map(p=>p.name),['Infusione della pergamena','Attacco di seguito']);
        assert.deepEqual(created.map(p=>p.charges),additions.map(p=>p.charges));
        assert.ok(created[0].genial && created[0].hidden);
        assert.ok(!created[1].negative && !created[1].genial && !created[1].hidden);
        assert.ok(created.every(p=>!('clarification' in p)));
        if (!standalone) {
            assert.doesNotMatch(saved[0].foundry.document.system.description.value,/Infusione della pergamena/);
            assert.match(saved[0].foundry.document.system.description.value,/property--normal"><h3><span>Attacco di seguito/);
        }
        const needle = await loadUnpreparedNeedle();
        saved = [needle];
        await page.reload();
        if (!standalone) {
            const edit = page.locator('[data-item-edit="' + needle.id + '"]');
            await edit.waitFor({state:'attached'});
            if (!await edit.isVisible()) await page.locator('#items-config-controls-button').click();
            await edit.click();
        }
        await actions.click();
        await dialog.getByText('Profilo Spada corta', {exact:false}).waitFor();
        assert.match(await dialog.innerText(), /1d6 Geniale/);
        assert.ok(await dialog.getByRole('button', {name:'Cerca altre azioni con AI'}).isVisible());
        assert.equal(await dialog.locator('[data-catalog-action]:checked').count(), 2);
        await dialog.locator('[data-add]').click();
        await dialog.waitFor({state:'detached'});
        await actions.click();
        assert.ok(await dialog.locator('[data-add]').isDisabled());
        assert.match(await dialog.innerText(), /già presenti/);
        await dialog.locator('[data-close]').click();
        await Promise.all([
            page.waitForResponse(res => new URL(res.url()).pathname === '/api/data/items' && res.request().method() === 'POST'),
            page.locator(standalone ? '#save-json-btn' : '[data-item-edit-action="save"]').click()
        ]);
        assert.equal(mechanicsJobs, 2);
        assert.equal(saved[0].classification.baseItem, 'shortsword');
        const result = saved[0].foundry.document;
        const [attack] = Object.values(needle.foundry.document.system.activities);
        assert.deepEqual(result.system.activities[attack._id].damage.parts, [{number:1,denomination:6,types:['genie']}]);
        assert.deepEqual(result.effects, needle.foundry.document.effects);
        assert.equal(Object.keys(result.system.activities).length, 2);
        assert.equal(result.system.magicalBonus, '2');
        if (!standalone) {
            await page.locator('#items-create-button').click();
            const fresh = page.locator('[data-new-item]');
            await fresh.locator('[data-item-field="name"]').fill('Ago di prova');
            await fresh.locator('[data-item-classification="family"]').selectOption('weapon');
            await fresh.locator('[data-item-mechanic="dice"]').fill('1d8');
            await fresh.locator('[data-item-mechanic="damage"]').selectOption('cold');
            await fresh.locator('[data-catalog-tab="texts"]').click();
            await fresh.locator('[data-item-field="summary"]').fill(needle.properties[0].description);
            await fresh.locator('[data-item-ai="foundry"]').click();
            await dialog.getByText('Il danno base personalizzato', {exact:false}).waitFor();
            await dialog.locator('[data-add]').click();
            await dialog.waitFor({state:'detached'});
            assert.equal(await fresh.locator('[data-item-mechanic="starter"]').inputValue(), 'shortsword');
            assert.equal(await fresh.locator('[data-item-mechanic="dice"]').inputValue(), '1d8');
            await Promise.all([
                page.waitForResponse(res => new URL(res.url()).pathname === '/api/data/items' && res.request().method() === 'POST'),
                fresh.locator('[data-item-edit-action="save"]').click()
            ]);
            const created = saved.find(row=>row.name === 'Ago di prova');
            assert.deepEqual(created.foundry.document.system.damage.base, {number:1,denomination:8,types:['cold']});
            assert.equal(created.classification.baseItem, 'shortsword');
        }
        await page.close();
    }
    console.log('OK proprietà, azioni e icone degli effetti nei due editor, anteprima, recupero, salvataggio e rigenerazione.');
} finally { await browser.close(); }
