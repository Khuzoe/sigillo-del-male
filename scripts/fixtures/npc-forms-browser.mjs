import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";

export async function verifyDossierForms(call, dm, player, writerOnly = false) {
    const puppeteer = createRequire(import.meta.url)("puppeteer");
    const browser = await puppeteer.launch({ headless: true });
    const page = await browser.newPage();
    const site = "https://wiki.test";
    const dossier = site + "/pages/characters/managed-actor.html?world=world&actor=human";
    let dossierUploads = 0;
    const writerRequests = [];
    const referenceUploadId = 'a'.repeat(64) + '.webp';
    const decorationSamples = {
        paper:Buffer.from('UklGRh4AAABXRUJQVlA4TBEAAAAvAQAAAAdQi2r0ov+BiOh/AAA=', 'base64'), // #1a1617
        engraving:Buffer.from('UklGRh4AAABXRUJQVlA4TBIAAAAvAQAAEA8wnGM9gPMf8MiI/gc=', 'base64') // one ink pixel and one clear pixel
    };
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const files = new URL("../../", import.meta.url);
    const portraitFixtures = new Map([
        ['/media/capitoli-di-prova/karla.webp','assets/img/creatures/karla.webp'],
        ['/media/capitoli-di-prova/karla_dark.webp','assets/img/creatures/karla_dark.webp'],
        ['/media/capitoli-di-prova/porto.webp','assets/img/ui/karla_banner.webp']
    ]);
    const types = { ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript", ".html": "text/html", ".json": "application/json", ".webp": "image/webp" };
    await page.evaluateOnNewDocument(token => {
        if (location.origin === "https://wiki.test" && !sessionStorage.getItem("forms-test")) {
            sessionStorage.setItem("forms-test", "1");
            localStorage.setItem("discord_jwt", token);
        }
    }, dm);
    await page.setRequestInterception(true);
    page.on("request", async request => {
        const url = new URL(request.url());
        const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "GET,POST,OPTIONS" };
        if (request.method() === "OPTIONS") return request.respond({ status: 204, headers });
        if (portraitFixtures.has(url.pathname)) return request.respond({status:200,contentType:'image/webp',headers,
            body:await readFile(new URL(portraitFixtures.get(url.pathname),files))});
        if (writerOnly && url.pathname.endsWith("/human/dossier-ai/concepts") && request.method() === 'POST') {
            return request.respond({status:200,contentType:'application/json',headers,body:JSON.stringify({uploadId:referenceUploadId})});
        }
        if (writerOnly && url.pathname.endsWith("/human/dossier-ai")) {
            const body = JSON.parse(request.postData());
            writerRequests.push(body);
            const {source, notes, mode, requestId, dossier: draft} = body;
            if (mode === "illustration" || mode === "decoration") return request.respond({status:200,contentType:"application/json",headers,body:JSON.stringify({job:{id:requestId,status:"ready",iconId:requestId}})});
            if (mode === "revise") {
                assert.deepEqual(draft.blocks.map(b=>b.title),['Infanzia al porto','Il ritorno','Al ponte']);
                assert.match(draft.blocks[1].text,/prese il largo/);
                assert.equal(draft.blocks[2].illustrated,true);
                const groups = notes === 'Conserva i testi' ? draft.blocks.map((block,i)=>({sources:[i],chapters:[{title:block.title,text:block.text}]}))
                    : [{sources:[0,1],chapters:[{title:'Dal porto al ponte',text:'Cresciuta al **porto**, prese il largo. Anni dopo tornò al ponte.'}]},
                        {sources:[2],chapters:[{title:'La custode',text:'Oggi veglia sul **ponte**.'},
                            {title:'Il suo incarico',text:'A lei è affidata la custodia del passaggio.'}]}];
                const revision = {summaries:[{audience:'public',text:'Infanzia e ritorno formano un unico racconto.'}],groups};
                return request.respond({status:200,contentType:'application/json',headers,body:JSON.stringify({job:{id:requestId,status:'ready',draft:{revision}}})});
            }
            if (mode === "organize") {
                assert.equal(draft.blocks.length,3);
                assert.equal(draft.blocks[0].illustrated,true);
                assert.match(draft.blocks[1].text,/In seguito prese il largo/);
                const organization = notes === 'Mantieni l’ordine'
                    ? {overview:"I capitoli seguono già la cronologia.",order:[0,1,2],contents:[]}
                    : {overview:"L’infanzia precede il ritorno al ponte.",order:[1,2,0],
                        contents:[{index:1,passages:[1]},{index:2,passages:[2,3]}]};
                return request.respond({status:200, contentType:"application/json", headers, body:JSON.stringify({job:{
                    id:requestId, status:"ready", draft:{organization}}})});
            }
            const chapters = [{audience:"public", original:Boolean(source), title:"Al ponte",text:"Custodisce il **ponte**.",visual:"",ideas:["Porta uno stemma."]},
                {audience:"dm", original:false,title:"Il cancello",text:"Lo aprì lei.",visual:"",ideas:[]}];
            if (notes.length === 50_000) chapters[0].text = notes;
            if (!source && notes.includes('porto')) chapters.splice(0,1,
                {audience:'public',original:false,title:'Infanzia al porto',text:'È cresciuta al porto.',visual:'',ideas:[]},
                {audience:'public',original:false,title:'Il ritorno',text:'È tornata al ponte.',visual:'',ideas:[]});
            return request.respond({status:200,contentType:"application/json",headers,body:JSON.stringify({job:{status:"ready",draft:{chapters}}})});
        }
        if (writerOnly && url.pathname.endsWith('/preview')) {
            const job = writerRequests.find(job => job.requestId === url.pathname.split('/').at(-2));
            if (job?.mode === 'decoration') return request.respond({status:200,contentType:'image/webp',headers,body:decorationSamples[job.slot]});
        }
        if (writerOnly && url.pathname.includes('/lore/decoration/')) {
            const slot = url.pathname.split('/').at(-1).startsWith('paper-') ? 'paper' : 'engraving';
            return request.respond({status:200,contentType:'image/webp',headers,body:decorationSamples[slot]});
        }
        if (writerOnly && ((url.pathname.includes("/dossier-ai/") && url.pathname.endsWith("/preview"))
            || url.pathname.startsWith("/media/campaigns/cripta-di-sangue/managed-actors/world/human/lore/"))) {
            return request.respond({status:200,contentType:"image/webp",headers,body:await readFile(new URL("assets/img/ui/karla_banner.webp",files))});
        }
        if (writerOnly && url.pathname === "/media/upload") {
            dossierUploads++;
            if (url.searchParams.get("folder")?.endsWith("/lore/decoration")) {
                const filename = (await request.fetchPostData())?.match(/name="filename"\r?\n\r?\n([^\r\n]+)/)?.[1];
                return request.respond({status:filename ? 200 : 400,contentType:"application/json",headers,body:JSON.stringify({ok:Boolean(filename),path:"media/campaigns/test/managed-actors/world/human/lore/decoration/"+filename})});
            }
            const filename = dossierUploads === 1 ? 'ponte.webp' : 'illustrazione-' + dossierUploads + '.webp';
            return request.respond({status:200,contentType:"application/json",headers,body:JSON.stringify({ok:true,path:"media/campaigns/cripta-di-sangue/managed-actors/world/human/lore/" + filename})});
        }
        if (url.pathname.startsWith("/api/")) {
            const payload = url.pathname.startsWith("/api/managed-actors") ? await call(url.pathname + url.search,
                request.postData() ? JSON.parse(request.postData()) : undefined,
                request.headers().authorization?.replace(/^Bearer /, "") || "") : { ok: true, data: [] };
            return request.respond({ status: payload.status || 200, contentType: "application/json", headers, body: JSON.stringify(payload) });
        }
        if (url.origin !== site) return request.abort();
        if (url.pathname.endsWith("/home-recent-npcs.json")) return request.respond({
            status: 200, contentType: "application/json", body: JSON.stringify({ items: [{ id: "human", name: "Arianna" }] })
        });
        if (url.pathname.endsWith("/search-index.json")) return request.respond({
            status: 200, contentType: "application/json", body: JSON.stringify({ items: [
                { type: "npc", entityId: "human", title: "Arianna", content: "Custode" },
                { type: "npc", entityId: "angel", title: "Arianna serafica", content: "Angelica" }
            ] })
        });
        try {
            const path = /^\/assets\/(human|angel|shade|other)-(avatar|token)\.webp$/.test(url.pathname)
                ? "assets/img/ui/tab_icon.webp" : "." + url.pathname;
            const body = await readFile(new URL(path, files));
            return request.respond({ status: 200, contentType: types[extname(url.pathname)], body });
        } catch { return request.respond({ status: 404, body: "" }); }
    });
    page.setDefaultTimeout(8000);
    async function openDossierTool() {
        await page.waitForSelector('[data-managed-ai-tools]');
        await page.$eval('[data-managed-ai-tools]', button => button.click());
        await page.$eval('[data-ai-tool="dossier"]', button =>
            button.closest('details:not([open])')?.querySelector('summary').click());
        await page.click('[data-ai-tool="dossier"]');
        await page.waitForSelector('[data-dossier-writer][open]');
    }
    async function clickNavigatingFormAction(action) {
        const selector = '[data-action="'+action+'"]';
        await page.$eval(selector, button=>button.scrollIntoView({block:'center',behavior:'instant'}));
        // A visible button can still be covered by the outgoing page transition.
        await page.waitForFunction(s=>{
            const button = document.querySelector(s), rect = button.getBoundingClientRect();
            return button.contains(document.elementFromPoint(rect.x+rect.width/2, rect.y+rect.height/2));
        },{},selector);
        await Promise.all([page.waitForNavigation(), page.click(selector)]);
    }
    async function verifyRosterToken(expectedFile) {
        await page.goto(site + "/pages/npcs.html");
        const selector = '.npc-card[data-managed-actor-id="human"]';
        await page.waitForSelector(selector + ".npc-card--main-ready");
        const sources = await page.$$eval(selector + " .npc-img-pop", images =>
            images.map(image => new URL(image.src).pathname.split("/").pop()));
        assert.deepEqual(sources, [expectedFile], "the single roster image uses the visible form token");
        assert.ok(await page.$(selector + " .npc-atlas-plate--token"), "use the token framing on the card");
    }
    try {
        if (writerOnly) {
            await page.setViewport({width:390,height:844});
            await page.goto(dossier);
            await openDossierTool();
            assert.deepEqual(await page.$$eval('[data-target] option', options => options.filter(o => [':paper',':engraving'].includes(o.value)).map(o => o.textContent)), ['Genera la carta del dossier','Genera il profilo inciso']);
            await page.select('[data-target]', ':engraving');
            assert.equal(await page.$eval('[data-write]', button => button.disabled),true);
            assert.equal(await page.$eval('[data-notes]', field => field.maxLength), 1000);
            assert.match(await page.$eval('[data-dossier-writer] [role="status"]', node => node.textContent),/Genera la carta/);
            await page.select('[data-target]', '');
            await page.click('[data-secret] summary');
            const longNotes = 'Una guardia del ponte.\n'.padEnd(49_995, 'a') + ' Fine';
            const dmNotes = 'Il patto.\n'.padEnd(49_995, 'b') + ' Solo';
            for (const [selector, text] of [['[data-notes]', longNotes], ['[data-secret-notes]', dmNotes]]) {
                await page.focus(selector);
                await page.keyboard.sendCharacter(text);
                const result = await page.$eval(selector, field => {
                    const clipboardData = new DataTransfer();
                    clipboardData.setData('text/plain', '!');
                    const paste = () => field.dispatchEvent(new ClipboardEvent('paste',{cancelable:true, clipboardData}));
                    const append = paste();
                    field.setSelectionRange(0, 1);
                    return [field.maxLength, document.getElementById(field.getAttribute('aria-describedby')).textContent, append, paste()];
                });
                assert.deepEqual(result, [50_000, '50.000 / 50.000 caratteri', false, true]);
            }
            assert.match(await page.$eval('[data-dossier-writer] [role="status"]', node => node.textContent),/50\.001/);
            await page.select('[data-target]', ':paper');
            await page.select('[data-target]', '');
            assert.equal(await page.$eval('#dossier-notes-count', node => node.textContent), '50.000 / 50.000 caratteri');
            await page.click('[data-dossier-writer] [data-write]');
            await page.waitForSelector('.dossier-proposal [data-reading]');
            assert.equal(writerRequests.at(-1).notes, longNotes);
            assert.equal(writerRequests.at(-1).secretNotes, dmNotes);
            assert.ok(await page.$eval('.dossier-proposal [data-reading]', node => node.textContent.includes(' Fine')));
            await page.click('.dossier-proposal [data-options] input');
            await page.click('[data-dossier-writer] [data-apply]');
            assert.match(await page.$eval('[data-dossier-writer] [role="status"]', node => node.textContent), /supera i 50\.000/);
            await page.click('[data-dossier-writer] [data-close]');
            await page.waitForFunction(()=>!document.querySelector('[data-dossier-writer]'));
            assert.equal(await page.$$eval('[data-managed-profile-block]',nodes=>nodes.length),1);
            await page.$eval('[data-dossier-ai]', button=>button.click());
            await page.waitForSelector('[data-dossier-writer][open]');
            await page.type('[data-notes]','Infanzia al porto. Molti anni dopo, il ritorno al ponte.');
            await page.click('[data-write]');
            await page.waitForFunction(()=>document.querySelectorAll('.dossier-proposal').length === 3);
            assert.match(await page.$eval('[data-dossier-writer] [role="status"]',node=>node.textContent),/3 capitoli/);
            await page.$$eval('.dossier-proposal [data-keep]',nodes=>nodes[2].click());
            await page.click('[data-apply]');
            await page.waitForFunction(()=>!document.querySelector('[data-dossier-writer]'));
            assert.equal((await call("/api/managed-actors/world/human/profile")).data.blocks.length,1);
            await page.$eval('[data-dossier-ai]', button=>button.click());
            await page.waitForSelector('[data-dossier-writer][open]');
            await page.select('[data-dossier-writer] [data-target]', 'chapter');
            await page.click('[data-dossier-writer] [data-write]');
            await page.waitForSelector('.dossier-proposal [data-reading] strong', {visible:true});
            assert.equal(await page.$eval('.dossier-proposal [data-reading] strong', node=>node.textContent),'ponte');
            assert.ok(await page.$eval('[data-dossier-writer]',node=>node.scrollWidth<=node.clientWidth));
            await page.click('.dossier-proposal [data-art] summary');
            await page.type('.dossier-proposal [data-direction]','Lo stemma spezzato');
            await page.click('.dossier-proposal [data-draw]');
            await page.waitForSelector('.dossier-proposal [data-picture]:not([hidden])');
            await page.$$eval('.dossier-proposal [data-keep]',nodes=>nodes[1].click());
            await page.click('[data-dossier-writer] [data-apply]');
            await page.waitForFunction(()=>!document.querySelector('[data-dossier-writer]'));
            assert.equal((await call("/api/managed-actors/world/human/profile")).data.blocks[0].title, "Storia condivisa");
            assert.equal(await page.$eval('[data-managed-profile-block-field="title"]',node=>node.value), "Al ponte");
            assert.equal(dossierUploads,0);
            const saved = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname.endsWith("/human/profile"));
            await page.$eval('[data-managed-save]',node=>node.click());
            assert.equal((await saved).status(),200);
            const revised = (await call("/api/managed-actors/world/human/profile")).data.blocks;
            assert.deepEqual(revised.map(block=>block.title),['Al ponte','Infanzia al porto','Il ritorno']);
            assert.equal(new Set(revised.map(block=>block.id)).size,3);
            assert.equal(revised[0].id,'chapter');
            assert.equal(dossierUploads,1);
            assert.match(revised[0].image,/ponte.webp$/);
            assert.match(revised[0].text,/Custodisce il \*\*ponte\*\*/);
            await page.waitForFunction(()=>!document.querySelector('[data-managed-actor-root]').inert);
            await page.$$eval('[data-managed-profile-block-field="text"]', nodes => {
                nodes[1].value += '\n\nIn seguito prese il largo.';
                nodes[1].dispatchEvent(new Event('input',{bubbles:true}));
            });
            await page.$eval('[data-dossier-ai]', button=>button.click());
            await page.select('[data-target]', ':dossier');
            await page.type('[data-notes]', 'Mantieni l’ordine');
            await page.click('[data-write]');
            await page.waitForSelector('.dossier-order li');
            assert.equal(await page.$eval('[data-apply]',button=>button.hidden),true);
            await page.$eval('[data-notes]',node=>{node.value='Ordina per cronologia.';});
            await page.click('[data-write]');
            await page.waitForSelector('.dossier-order details');
            assert.deepEqual(await page.$$eval('.dossier-order li > strong', nodes=>nodes.map(node=>node.textContent)),
                ['Infanzia al porto','Il ritorno','Al ponte']);
            assert.equal(await page.$$eval('.dossier-order details', nodes=>nodes.length),2);
            assert.equal(await page.$eval('[data-dossier-writer]', node=>node.scrollWidth<=node.clientWidth),true);
            const title = await page.$eval('[data-managed-profile-block-field="title"]',node=>{
                const old = node.value; node.value += ' modificato'; return old;
            });
            await page.click('[data-apply]');
            assert.match(await page.$eval('[data-dossier-writer] [role="status"]', node=>node.textContent),/capitoli sono cambiati/);
            await page.$eval('[data-managed-profile-block-field="title"]',(node,value)=>{node.value=value;},title);
            await page.click('[data-apply]');
            await page.waitForFunction(()=>!document.querySelector('[data-dossier-writer]'));
            assert.deepEqual((await call("/api/managed-actors/world/human/profile")).data.blocks, revised);
            const savedOrder = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname.endsWith("/human/profile"));
            await page.$eval('[data-managed-save]',node=>node.click());
            assert.equal((await savedOrder).status(),200);
            const organized = (await call("/api/managed-actors/world/human/profile")).data.blocks;
            assert.deepEqual(organized.map(block=>block.id),[revised[1].id,revised[2].id,revised[0].id]);
            assert.deepEqual(organized[2], revised[0]);
            assert.match(organized[1].text,/In seguito prese il largo\.\n\n.*tornata al ponte/);
            assert.equal(dossierUploads,1);
            await page.waitForFunction(()=>!document.querySelector('[data-managed-actor-root]').inert);
            async function openRevision() {
                await page.$eval('[data-dossier-ai]', button=>button.click());
                await page.select('[data-target]', ':revision');
                assert.equal(await page.$eval('[data-audience]',node=>node.closest('label').hidden),true);
                assert.equal(await page.$eval('[data-secret]',node=>node.hidden),true);
            }
            await openRevision();
            await page.type('[data-notes]', 'Conserva i testi');
            await page.click('[data-write]');
            await page.waitForSelector('.dossier-revision li');
            assert.equal(await page.$eval('[data-apply]',button=>button.hidden),true);
            await page.$eval('[data-notes]',node=>{node.value='Unisci le ripetizioni.';});
            await page.click('[data-write]');
            await page.waitForSelector('[data-apply]:not([hidden])');
            assert.equal(await page.$eval('.dossier-revision li > small',n=>n.textContent),'Tutti i lettori · Accorpa 2 capitoli');
            assert.equal(await page.$eval('.dossier-revision li:last-child > small',n=>n.textContent),'Tutti i lettori · Divide in 2 capitoli');
            assert.equal(await page.$eval('.dossier-revision li > div strong',n=>n.textContent),'porto');
            await page.click('.dossier-revision details summary');
            assert.deepEqual(await page.$$eval('.dossier-revision details[open] h3',nodes=>nodes.map(n=>n.textContent.trim())),['Infanzia al porto','Il ritorno']);
            assert.equal(await page.$eval('[data-dossier-writer]',node=>node.scrollWidth<=node.clientWidth),true);
            await page.click('[data-close]');
            await page.waitForFunction(()=>!document.querySelector('[data-dossier-writer]'));
            assert.deepEqual(await page.$$eval('[data-managed-profile-block-field="title"]',nodes=>nodes.map(n=>n.value)),organized.map(b=>b.title));
            await openRevision();
            await page.click('[data-write]');
            await page.waitForSelector('[data-apply]:not([hidden])');
            await page.click('[data-apply]');
            await page.waitForFunction(()=>!document.querySelector('[data-dossier-writer]'));
            assert.deepEqual(await page.$$eval('[data-managed-profile-block-field="title"]',nodes=>nodes.map(n=>n.value)),['Dal porto al ponte','La custode','Il suo incarico']);
            assert.deepEqual((await call("/api/managed-actors/world/human/profile")).data.blocks,organized);
            const savedRevision = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname.endsWith("/human/profile"));
            await page.$eval('[data-managed-save]',node=>node.click());
            assert.equal((await savedRevision).status(),200);
            const edited = (await call("/api/managed-actors/world/human/profile")).data.blocks;
            assert.equal(edited[0].id,organized[0].id);
            assert.match(edited[0].text,/Cresciuta al \*\*porto\*\*/);
            assert.deepEqual(edited[1],{...organized[2],title:'La custode',text:'Oggi veglia sul **ponte**.'});
            assert.ok(organized.every(original=>original.id!==edited[2].id));
            assert.equal(edited[2].visibility,'public');
            assert.equal(edited[2].text,'A lei è affidata la custodia del passaggio.');
            assert.equal(dossierUploads,1);
            await page.waitForFunction(()=>!document.querySelector('[data-managed-actor-root]').inert);
            const blockSelector = block => '[data-managed-profile-block-id="' + block.id + '"]';
            const draftText = edited[0].text + '\n\nAl molo brilla una *lanterna*.';
            await page.$eval(blockSelector(edited[0]) + ' [data-managed-profile-block-field="text"]', (node,text) => {
                node.value = text;
                node.dispatchEvent(new Event('input',{bubbles:true}));
            }, draftText);
            const firstArtRequest = writerRequests.length;
            async function previewImage() {
                const old = await page.$eval('[data-picture]', node=>node.getAttribute('src'));
                await page.click('[data-draw]');
                await page.waitForFunction(previous=>{
                    const image = document.querySelector('[data-picture]');
                    return !image.hidden && image.src !== previous;
                },{},old);
            }
            async function openChapterImage(block) {
                const article = blockSelector(block);
                if (await page.$(article + ' [data-managed-profile-toggle][aria-expanded="false"]')) {
                    await page.click(article + ' [data-managed-profile-toggle]');
                }
                if (!await page.$(article + ' .managed-edit-chapter-image[open]')) await page.click(article + ' .managed-edit-chapter-image summary');
                await page.click(article + ' [data-dossier-illustrate]');
                await page.waitForSelector('[data-dossier-writer][open]');
                assert.equal(await page.$eval('[data-art-chapter]',node=>node.value),block.id);
            }
            await page.$eval('[data-dossier-ai]', button=>button.click());
            await page.select('[data-target]', ':illustration');
            assert.equal(await page.$eval('[data-art-chapter]',node=>node.value),edited[0].id);
            assert.equal(await page.$eval('[data-write]',node=>node.hidden),true);
            assert.equal(await page.$eval('[data-notes]',node=>node.closest('label').hidden),true);
            assert.equal(writerRequests.length,firstArtRequest);
            await previewImage();
            assert.equal(writerRequests.at(-1).title,edited[0].title);
            assert.equal(writerRequests.at(-1).text,draftText);
            assert.ok(writerRequests.at(-1).direction);
            assert.equal(await page.$eval('[data-dossier-writer]',node=>node.scrollWidth<=node.clientWidth),true);
            await page.select('[data-art-chapter]',edited[1].id);
            assert.equal(await page.$eval('[data-picture]',node=>node.hidden),true);
            assert.equal(await page.$eval('[data-apply]',node=>node.hidden),true);
            await previewImage();
            await page.click('[data-close]');
            await page.waitForFunction(()=>!document.querySelector('[data-dossier-writer]'));
            assert.match(await page.$eval(blockSelector(edited[1]) + ' [data-managed-profile-image-preview]',node=>node.src),/ponte\.webp$/);
            assert.equal(await page.$('[data-managed-profile-image-preview][src^="blob:"]'),null);
            await openChapterImage(edited[0]);
            await previewImage();
            const titleInput = blockSelector(edited[0]) + ' [data-managed-profile-block-field="title"]';
            await page.$eval(titleInput,node=>{node.value += ' modificato';});
            await page.click('[data-apply]');
            assert.match(await page.$eval('[data-dossier-writer] [role="status"]',node=>node.textContent),/capitolo è cambiato/);
            await page.$eval(titleInput,(node,value)=>{node.value=value;},edited[0].title);
            await page.click('[data-apply]');
            await page.waitForSelector(blockSelector(edited[0]) + ' [data-managed-profile-image-preview][src^="blob:"]');
            await openChapterImage(edited[1]);
            await page.type('[data-direction]','Lo stemma sul ponte');
            assert.equal(await page.$eval('[data-avatar]',node=>node.labels[0].textContent.trim()),'Usa l’avatar di Arianna');
            await page.click('[data-avatar]');
            const referenceInput = await page.$('[data-reference]');
            await referenceInput.uploadFile(fileURLToPath(new URL('assets/img/creatures/karla.webp',files)));
            await page.type('[data-ref-note]:not([hidden]) input','Zara');
            await previewImage();
            assert.equal(writerRequests.at(-1).direction,'Lo stemma sul ponte');
            assert.equal(writerRequests.at(-1).useAvatar,true);
            assert.equal(writerRequests.at(-1).concept,referenceUploadId);
            assert.equal(writerRequests.at(-1).referenceNote,'Zara');
            assert.equal(writerRequests.at(-1).text,edited[1].text);
            assert.match(await page.$eval('[data-apply]',node=>node.textContent),/Sostituisci immagine/);
            await referenceInput.uploadFile(fileURLToPath(new URL('assets/img/ui/karla_banner.webp',files)));
            assert.equal(await page.$eval('[data-ref-note] input',node=>node.value),'');
            await referenceInput.uploadFile();
            assert.equal(await page.$eval('[data-ref-note]',node=>node.hidden),true);
            await previewImage();
            assert.equal(writerRequests.at(-1).referenceNote,'');
            assert.ok(!writerRequests.at(-1).concept);
            await page.click('[data-apply]');
            await page.waitForFunction(()=>!document.querySelector('[data-dossier-writer]'));
            assert.deepEqual(writerRequests.slice(firstArtRequest).map(body=>body.mode),Array(5).fill('illustration'));
            assert.equal(dossierUploads,1);
            assert.deepEqual((await call("/api/managed-actors/world/human/profile")).data.blocks,edited);
            const savedArt = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/human/profile'));
            await page.$eval('[data-managed-save]',node=>node.click());
            assert.equal((await savedArt).status(),200);
            const illustrated = (await call("/api/managed-actors/world/human/profile")).data.blocks;
            assert.equal(dossierUploads,3);
            assert.match(illustrated[0].image,/illustrazione-2\.webp$/);
            assert.match(illustrated[1].image,/illustrazione-3\.webp$/);
            assert.deepEqual(illustrated,[{...edited[0],text:draftText,image:illustrated[0].image},{...edited[1],image:illustrated[1].image},edited[2]]);
            await page.setViewport({width:1600,height:950});
            await page.goto(dossier + '&profile=1');
            const chapter = '#managed-dossier-chapter-1.has-landscape-image';
            await page.waitForSelector(chapter);
            function measureChapter(block) {
                const image = block.querySelector('.managed-profile-block-image img');
                const bounds = node=>node.getBoundingClientRect().toJSON();
                return {width:block.clientWidth, image:bounds(image), ratio:image.naturalWidth/image.naturalHeight,
                    heading:bounds(block.querySelector('h2')), text:bounds(block.querySelector('.managed-profile-markdown'))};
            }
            const desktop = await page.$eval(chapter,measureChapter);
            assert.ok(desktop.image.width > desktop.width * .45 && desktop.image.left >= desktop.text.right - 1);
            await page.setViewport({width:390,height:844});
            await page.waitForSelector('.is-compact-dossier ' + chapter);
            const mobile = await page.$eval(chapter,measureChapter);
            assert.ok(Math.abs(mobile.width-mobile.image.width) < 2);
            assert.ok(mobile.heading.bottom <= mobile.image.top + 1 && mobile.image.bottom <= mobile.text.top + 1);
            for (const view of [desktop,mobile]) assert.ok(Math.abs(view.image.width/view.image.height - view.ratio) < .02);
            await verifyDossierPortraits(page, call, site);
            const route = '/api/managed-actors/world/human/profile';
            const current = (await call(route)).data;
            const folder = 'media/campaigns/test/managed-actors/world/human/lore/decoration/';
            const decoration = {paper:folder + 'paper-first.webp', engraving:folder + 'engraving-first.webp'};
            assert.equal((await call(route,{expectedRevision:current.revision,data:{decoration}})).status,200);
            const formsRoute = '/api/managed-actors/world/human/forms';
            assert.equal((await call(formsRoute,{action:'link',key:'world:angel',label:'Angelica',expectedRevision:0})).status,200);
            const {group} = await call(formsRoute);
            assert.equal((await call(formsRoute,{action:'current',key:'world:angel',expectedRevision:group.revision})).status,200);
            await page.goto(dossier + '&form=world:human');
            await page.waitForSelector('.nf-slide[data-form-key="world:human"]');
            await openDossierTool();
            await page.select('[data-target]', ':engraving');
            assert.equal(await page.$eval('[data-write]', button=>button.disabled),false,'the base form can engrave with its own avatar');
            await page.goto(dossier);
            await page.waitForSelector('.nf-slide[data-form-key="world:angel"]');
            await page.waitForSelector('.is-reading-dossier.has-dossier-paper .has-dossier-engraving');
            assert.match(await page.$eval('.has-dossier-engraving', node => getComputedStyle(node,'::after').maskImage),/engraving-first/);
            const paper = () => page.$eval('main', main => getComputedStyle(main).backgroundImage);
            assert.match(await paper(),/paper-first/);
            await page.click('#managed-npc-stats-tab');
            assert.doesNotMatch(await paper(),/paper-first/);
            await page.click('#managed-npc-profile-tab');
            await openDossierTool();
            await page.select('[data-target]', ':paper');
            await page.click('[data-write]');
            await page.waitForSelector('[data-picture]');
            assert.equal(writerRequests.at(-1).slot,'paper');
            assert.equal(writerRequests.at(-1).text,undefined);
            await page.click('[data-apply]');
            assert.deepEqual((await call(route)).data.decoration,decoration, 'preview and staging leave the published theme intact');
            await page.waitForFunction(()=>!document.querySelector('[data-dossier-writer]'));
            await page.$eval('[data-dossier-ai]', button=>button.click());
            await page.waitForSelector('[data-dossier-writer][open]');
            await page.select('[data-target]', ':engraving');
            assert.equal(await page.$eval('[data-write]', button=>button.disabled),false,'the alternate form can engrave with the dossier owner’s avatar');
            await page.click('[data-write]');
            await page.waitForSelector('.dossier-engraving-preview');
            assert.equal(writerRequests.at(-1).paperColor,'#1a1617');
            assert.equal(writerRequests.at(-1).concept,referenceUploadId);
            assert.equal(writerRequests.at(-1).paperPath,undefined);
            assert.match(await page.$eval('.dossier-engraving-preview', img => img.style.backgroundImage),/blob:/);
            await page.click('[data-apply]');
            const savedDecoration = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/human/profile'));
            await page.$eval('[data-managed-save]', button=>button.click());
            const savedTheme = await savedDecoration;
            assert.equal(savedTheme.status(),200);
            assert.equal(JSON.parse(savedTheme.request().postData()).data.media.avatar.path,
                group.forms.find(form=>form.key === 'world:human').media.avatar.path);
            const themed = (await call(route)).data;
            assert.match(themed.decoration.paper.slice(folder.length),/^paper-[a-f0-9]{24}\.webp$/);
            assert.match(themed.decoration.engraving.slice(folder.length),/^engraving-alpha-[a-f0-9]{24}\.webp$/);
            assert.deepEqual(themed.blocks,current.blocks);
            await page.setViewport({width:1600,height:960});
            await page.goto(dossier);
            await page.waitForSelector('#managed-npc-profile-tab');
            await page.$eval('#managed-npc-profile-tab', button => button.click());
            await page.waitForSelector('.is-transparent-engraving',{visible:true});
            const edges = await page.$eval('.is-transparent-engraving', opening => {
                const ink = getComputedStyle(opening,'::after');
                return [opening.getBoundingClientRect().right - parseFloat(ink.right),
                    document.querySelector('.managed-command-bar').getBoundingClientRect().right,
                    document.querySelector('.managed-profile-block-grid').getBoundingClientRect().right];
            });
            assert.ok(Math.max(...edges) - Math.min(...edges) < 1, 'ink, toolbar and chapters share the same right edge');
            await page.evaluate(token => localStorage.setItem('discord_jwt',token),player);
            await page.goto(dossier + '&profile=1');
            await page.waitForSelector('.is-profile-only.has-dossier-paper .has-dossier-engraving');
            assert.ok((await paper()).includes(themed.decoration.paper));
            assert.ok((await page.$eval('.is-transparent-engraving', node => getComputedStyle(node,'::after').backgroundImage)).includes(themed.decoration.engraving));
            assert.equal(await page.$('[data-dossier-ai]'),null);
            assert.deepEqual(errors,[]);
            console.log('Dossier: revisione, illustrazioni, anteprime, salvataggio e confronto dei ritratti su desktop e mobile verificati.');
            return;
        }
        await verifyDossierFrontispiece(page, site, player, dm);
        await verifyRosterToken("human-token.webp");
        await page.setViewport({ width: 1280, height: 900 });
        await page.goto(dossier + "&profile=1");
        await page.waitForSelector('.nf-tools [data-action="add"]', { visible: true });
        await page.click('.nf-tools [data-action="add"]');
        await page.type('[data-form-link] [type="search"]', "serafica");
        await page.waitForSelector('[name="actor"][value="world:angel"]');
        assert.equal(await page.$$eval('[data-form-link] [name="actor"]', nodes => nodes.length), 1);
        await page.click('[name="actor"][value="world:angel"]');
        await page.$eval('[data-form-link] [name="label"]', field => field.select());
        await page.type('[data-form-link] [name="label"]', "Angelica");
        await Promise.all([page.waitForNavigation(), page.click("[data-form-link] button")]);
        await page.waitForSelector('[data-action="current"]', { visible: true });
        assert.equal(await page.$eval("h1", node => node.textContent), "Arianna");
        assert.match(await page.$eval("#managed-npc-profile", node => node.textContent), /Storia condivisa/);
        assert.match(await page.$eval(".managed-actor-art .managed-actor-token img", node => node.src), /angel-token/);
        assert.equal(await page.$eval(".nf-slide", node => node.dataset.formKey), "world:angel");
        await clickNavigatingFormAction('current');
        await page.waitForSelector('.nf-slide[data-form-key="world:angel"]', { visible: true });
        await page.focus('.npc-form-switch [data-step="-1"]');
        await page.keyboard.press("ArrowLeft");
        await page.waitForSelector('.nf-slide[data-form-key="world:human"]');
        await page.waitForSelector('[data-action="past"]', { visible: true });
        await clickNavigatingFormAction('past');
        await page.waitForSelector(".nf-state");
        assert.equal(await page.$eval(".nf-state", node => node.textContent), "Forma passata");
        await verifyRosterToken("angel-token.webp");
        await page.goto(dossier);
        await page.waitForSelector(".nf-slide");
        assert.equal(await page.$eval(".nf-name", node => node.textContent), "Angelica");
        assert.equal(await page.$eval(".nf-state", node => node.textContent), "Forma attuale");
        await page.click('.nf-tools [data-action="add"]');
        await page.waitForSelector('.nf-result');
        await page.type('[data-form-link] [type="search"]', "nessuna-corrispondenza");
        assert.match(await page.$eval(".nf-results", node => node.textContent), /Nessun Actor/);
        assert.ok(await page.$eval('[data-form-link] [type="submit"]', node => node.disabled));
        await page.click('.npc-forms-manager [data-action="close"]');
        await page.click('[data-managed-edit-toggle="edit"]');
        await page.waitForSelector('[data-managed-profile-field="role"]', { visible: true });
        await page.$eval('[data-managed-profile-field="role"]', node => {
            node.value = "Guardiana";
            node.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await page.click('.nf-arrow[data-step="1"]');
        assert.match(await page.$eval(".nf-status", node => node.textContent), /Salva o annulla/);
        assert.equal(await page.$eval(".nf-slide", node => node.dataset.formKey), "world:angel");
        const profileSaved = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname.endsWith("/human/profile"));
        await page.click("[data-managed-save]");
        assert.equal((await profileSaved).status(), 200);
        assert.equal((await call("/api/managed-actors/world/human/profile")).data.role, "Guardiana");
        assert.equal((await call("/api/managed-actors/world/angel/profile")).data.role, "Custode");
        await page.goto(dossier);
        await page.waitForSelector('.nf-tools [data-action="edit"]', { visible: true });
        await page.click('.nf-tools [data-action="edit"]');
        await Promise.all([page.waitForNavigation(), page.click("[data-form-portrait]")]);
        await page.waitForSelector(".npc-form-switch");
        await page.evaluate(() => localStorage.removeItem("discord_jwt"));
        await page.setViewport({ width: 390, height: 844 });
        await page.goto(dossier);
        await page.waitForSelector(".is-profile-only .npc-form-switch");
        assert.ok(await page.$(".managed-dossier-opening .managed-dossier-contents"), "the public NPC profile uses the cover index");
        assert.equal(await page.$(".managed-dossier-game"), null);
        assert.equal(await page.$(".npc-forms-manager"), null);
        assert.equal(await page.$("#managed-stats"), null);
        assert.match(await page.$eval(".managed-actor-avatar img", node => node.src), /angel-avatar/);
        assert.match(await page.$eval(".managed-actor-token img", node => node.src), /angel-token/);
        assert.ok(await page.$eval(".managed-actor-token", node => node.getBoundingClientRect().width > 0));
        const bounds = await page.$eval(".npc-form-switch", node => node.getBoundingClientRect().toJSON());
        assert.ok(bounds.left >= 0 && bounds.right <= 390, "mobile arrows fit on screen");
        await page.click('.nf-arrow[data-step="1"]');
        await page.waitForSelector("#managed-stats");
        assert.match(await page.$eval(".managed-actor-avatar img", node => node.src), /human-avatar/);
        const saved = await call("/api/managed-actors/world/human/forms");
        assert.equal(saved.group.forms.find(form => form.current).key, "world:angel");
        await verifyRosterToken("angel-token.webp");
        await page.goto(site + "/index.html");
        await page.waitForSelector("#recent-npcs-row .home-char-avatar img");
        assert.match(await page.$eval("#recent-npcs-row .home-char-avatar img", node => node.src), /angel-token\.webp/);
        await page.goto(site + "/pages/cerca.html?q=Arianna");
        await page.waitForSelector(".result-item");
        assert.deepEqual(await page.$$eval(".result-title", nodes => nodes.map(node => node.textContent)), ["Arianna", "Arianna delle ombre"]);
        assert.match(await page.$eval(".result-item", node => node.href), /actor=human/);
        await page.goto(site + "/pages/cerca.html?q=Angelica");
        await page.waitForSelector(".result-item");
        assert.deepEqual(await page.$$eval(".result-title", nodes => nodes.map(node => node.textContent)), ["Arianna"]);
        const restored = await call("/api/managed-actors/world/human/forms", {
            action: "current", key: "world:human", expectedRevision: saved.group.revision
        });
        assert.equal(restored.status, 200);
        await verifyRosterToken("human-token.webp");
        const human = await call("/api/managed-actors/world/human/forms");
        assert.equal((await call("/api/managed-actors/world/human/forms", {
            action: "link", key: "world:shade", label: "Oscura", expectedRevision: human.group.revision
        })).status, 200);
        await page.goto(dossier);
        await page.waitForSelector('.nf-slide[data-form-key="world:human"]');
        await page.click('.nf-arrow[data-step="-1"]');
        await page.waitForSelector('.nf-slide[data-form-key="world:shade"]');
        await page.$eval(".nf-slide", slide => {
            const touch = x => new Touch({ identifier: 1, target: slide, clientX: x, clientY: 40 });
            slide.dispatchEvent(new TouchEvent("touchstart", {bubbles:true, touches:[touch(150)]}));
            slide.dispatchEvent(new TouchEvent("touchend", {bubbles:true, changedTouches:[touch(55)]}));
        });
        await page.waitForSelector('.nf-slide[data-form-key="world:human"]');
        assert.equal(await page.$eval(".nf-state", node => node.textContent), "Forma attuale");
        assert.deepEqual(errors, []);
        console.log("Browser desktop e mobile: collegamento, selezione, forma passata, dossier condiviso e vista giocatore verificati.");
    } catch (error) {
        console.error("Stato del dossier:", page.url(), await page.$eval("[data-managed-actor-root]", node => node.innerText.slice(0, 350)).catch(() => ""), errors);
        throw error;
    } finally { await browser.close(); }
}

async function verifyDossierFrontispiece(page, site, player, dm) {
    const url = site + "/pages/characters/managed-actor.html?world=world&actor=hero";
    const opening = ".managed-dossier-opening";
    const contents = opening + " .managed-dossier-contents";
    await page.setViewport({ width: 1440, height: 900 });
    await page.goto(url);
    await page.waitForSelector(contents + "[open]");
    assert.equal(await page.$$eval(contents + " a", links => links.length), 3);
    assert.equal(await page.$eval(opening + " blockquote", quote => quote.textContent), "«Si salpa»");
    assert.match(await page.$eval(opening + " .managed-dossier-cover", img => img.src), /porto\.webp$/);

    await page.evaluate(token => localStorage.setItem("discord_jwt", token), player);
    await page.reload();
    await page.waitForSelector(contents + "[open]");
    const titles = await page.$$eval(contents + " a", links => links.map(a => a.lastChild.textContent));
    assert.deepEqual(titles, ["Il viaggio", "Il porto"]);
    assert.equal(await page.$eval(opening + " blockquote", quote => quote.textContent), "«Si salpa»");
    assert.match(await page.$eval(opening + " .managed-dossier-cover", img => img.src), /porto\.webp$/);
    await page.click(opening + " .managed-dossier-game summary");
    await page.waitForSelector(".managed-dossier-game[open] .managed-hero-vital", { visible: true });
    assert.ok(await page.$("#managed-stats"), "a player retains access to shared statistics on the character sheet");

    await page.setViewport({ width: 390, height: 844 });
    await page.goto(url + "&profile=1");
    await page.waitForSelector(".is-compact-dossier .managed-dossier-contents:not([open])");
    assert.equal(await page.$(".managed-dossier-game, #managed-stats"), null);
    const bounds = await page.$eval(opening, node => {
        const rect = selector => node.querySelector(selector).getBoundingClientRect().toJSON();
        return { portrait: rect(".managed-npc-portrait"), title: rect("h1"), index: rect(".managed-dossier-contents") };
    });
    assert.ok(bounds.portrait.right <= bounds.title.left + 1 && bounds.title.top < bounds.portrait.bottom);
    assert.ok(bounds.index.top >= bounds.portrait.bottom && bounds.index.right <= 390);
    await page.click(contents + " summary");
    await page.click(contents + ' a[href="#managed-dossier-chapter-2"]');
    assert.equal(await page.evaluate(() => document.activeElement.id), "managed-dossier-chapter-2");
    assert.equal(await page.$(contents + "[open]"), null);

    await page.setViewport({ width: 1440, height: 900 });
    await page.goto(site + "/pages/characters/managed-actor.html?world=world&actor=human");
    await page.waitForSelector(contents + "[open]");
    assert.equal(await page.$eval(contents + " small", small => small.textContent), "1 capitolo");
    assert.equal(await page.$(opening + " .managed-dossier-cover"), null);
    await page.click(".managed-dossier-game summary");
    await page.waitForSelector(".managed-dossier-game .managed-hero-vital", { visible: true });
    await page.click("#managed-npc-stats-tab");
    await page.waitForSelector(".managed-actor-hero .managed-hero-vital", { visible: true });
    await page.click("#managed-npc-profile-tab");
    await page.waitForSelector(".managed-dossier-game .managed-hero-vital", { visible: true });
    assert.equal(await page.$$eval(".managed-hero-vitals", nodes => nodes.length), 1);
    await page.evaluate(token => localStorage.setItem("discord_jwt", token), dm);
}

async function verifyDossierPortraits(page, call, site) {
    const endpoint = '/api/managed-actors/world/other/profile';
    const {data:profile} = await call(endpoint);
    const portrait = 'media/capitoli-di-prova/karla.webp', dark = 'media/capitoli-di-prova/karla_dark.webp';
    const landscape = 'media/capitoli-di-prova/porto.webp';
    const blocks = [
        ['Biografia',portrait], ['Forma oscura',dark], ['Il ritorno',portrait],
        ['Il porto',landscape], ['La guardiana',portrait], ['Il segreto',dark,'dm']
    ].map(([title,image,visibility = 'public'],i)=>({id:'storia-'+i, type:'lore', title, image, visibility,
        text:i===0 ? 'Ricorda il ritorno al porto. '.repeat(24) : 'Un incontro al porto.'}));
    const saved = await call(endpoint,{expectedRevision:profile.revision,data:{blocks}});
    assert.equal(saved.status,200);
    assert.deepEqual(saved.data.blocks.map(b=>b.image),blocks.map(b=>b.image));
    await page.setViewport({width:1600,height:950});
    await page.goto(site + '/pages/characters/managed-actor.html?world=world&actor=other&profile=1');
    const grid = '.is-dossier-reader .managed-profile-block-grid';
    const pair = grid + ' .managed-dossier-portrait-pair';
    await page.waitForSelector(grid+' img');
    await page.$$eval(grid+' img', images=>Promise.all(images.map(async img=>{
        img.loading = 'eager';
        try { await img.decode(); } catch { throw new Error('Immagine di prova non caricata: '+img.src); }
    })));
    await page.waitForSelector(pair);
    const captions = () => page.$$eval(pair+' figcaption', nodes=>nodes.map(n=>[n.firstChild.textContent,n.lastChild.textContent]));
    assert.deepEqual(await captions(), [['I','Biografia'], ['II','Forma oscura']]);
    const buttons = await page.$$(pair+' figure button');
    const bounds = await Promise.all(buttons.map(b=>b.evaluate(node=>node.getBoundingClientRect().toJSON())));
    assert.ok(bounds[1].left > bounds[0].right && Math.abs(bounds[0].top-bounds[1].top)<1);
    assert.ok(Math.abs(bounds[0].height-bounds[1].height)<2, 'portraits of different proportions share a baseline');
    await buttons[1].click();
    await page.waitForSelector('[data-managed-image-lightbox]:not([hidden])');
    assert.equal(await page.$eval('[data-managed-image-lightbox-title]',n=>n.textContent),'Forma oscura');
    await page.keyboard.press('Escape');
    await page.setViewport({width:390,height:844});
    await page.waitForSelector(pair,{hidden:true});
    for (const [i,button] of buttons.entries()) {
        assert.equal(await button.evaluate(b=>b.closest('article').id),'managed-dossier-chapter-'+(i+1));
    }
    await page.setViewport({width:1600,height:950});
    await page.waitForSelector(pair);
    // When the leading photo changes orientation, the next two portraits become neighbors.
    const landscapeUrl = await page.$eval('#managed-dossier-chapter-4 img',img=>img.src);
    await buttons[0].evaluate((b,src)=>{b.querySelector('img').src=src;},landscapeUrl);
    await page.waitForSelector(pair+' #managed-dossier-chapter-3');
    assert.deepEqual(await captions(), [['II','Forma oscura'], ['III','Il ritorno']]);
    assert.equal(await buttons[0].evaluate(b=>b.closest('article').id),'managed-dossier-chapter-1');
}
