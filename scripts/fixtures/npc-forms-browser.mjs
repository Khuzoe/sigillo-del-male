import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { extname } from "node:path";

export async function verifyDossierForms(call, dm, writerOnly = false) {
    const puppeteer = createRequire(import.meta.url)("puppeteer");
    const browser = await puppeteer.launch({ headless: true });
    const page = await browser.newPage();
    const site = "https://wiki.test";
    const dossier = site + "/pages/characters/managed-actor.html?world=world&actor=human";
    let dossierUploads = 0;
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const files = new URL("../../", import.meta.url);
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
        if (writerOnly && url.pathname.endsWith("/human/dossier-ai")) {
            const {source, notes, mode, requestId, dossier: draft} = JSON.parse(request.postData());
            if (mode === "illustration") return request.respond({status:200,contentType:"application/json",headers,body:JSON.stringify({job:{id:requestId,status:"ready",iconId:requestId}})});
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
            if (!source && notes.includes('porto')) chapters.splice(0,1,
                {audience:'public',original:false,title:'Infanzia al porto',text:'È cresciuta al porto.',visual:'',ideas:[]},
                {audience:'public',original:false,title:'Il ritorno',text:'È tornata al ponte.',visual:'',ideas:[]});
            return request.respond({status:200,contentType:"application/json",headers,body:JSON.stringify({job:{status:"ready",draft:{chapters}}})});
        }
        if (writerOnly && url.pathname.includes("/dossier-ai/") && url.pathname.endsWith("/preview")) {
            return request.respond({status:200,contentType:"image/webp",headers,body:await readFile(new URL("assets/img/ui/tab_icon.webp",files))});
        }
        if (writerOnly && url.pathname === "/media/upload") {
            dossierUploads++;
            return request.respond({status:200,contentType:"application/json",headers,body:JSON.stringify({ok:true,path:"media/campaigns/cripta-di-sangue/managed-actors/world/human/lore/ponte.webp"})});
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
    async function verifyRosterToken(expectedFile) {
        await page.goto(site + "/pages/npcs.html");
        const selector = '.npc-card[data-managed-actor-id="human"]';
        await page.waitForSelector(selector + ".npc-card--main-ready");
        const sources = await page.$$eval(selector + " .npc-img-pop", images =>
            images.map(image => new URL(image.src).pathname.split("/").pop()));
        assert.deepEqual(sources, [expectedFile, expectedFile], "the idle and hover images use the visible form’s token");
        assert.ok(await page.$(selector + " .npc-atlas-plate--token"), "use the token framing on the card");
    }
    try {
        if (writerOnly) {
            await page.setViewport({width:390,height:844});
            await page.goto(dossier);
            await page.waitForSelector('[data-managed-ai-tools]');
            await page.$eval('[data-managed-ai-tools]', button => button.click());
            await page.click('[data-ai-tool="dossier"]');
            await page.waitForSelector('[data-dossier-writer][open]');
            await page.type('[data-dossier-writer] [data-notes]','Una guardia del ponte');
            await page.click('[data-dossier-writer] [data-write]');
            await page.waitForSelector('.dossier-proposal [data-reading]');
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
            assert.deepEqual(errors,[]);
            console.log('Dossier AI: revisione editoriale globale, fusione e divisione, confronto mobile, conflitti, immagini e salvataggio esplicito verificati.');
            return;
        }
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
        await Promise.all([page.waitForNavigation(), page.click('[data-action="current"]')]);
        await page.waitForSelector('.nf-slide[data-form-key="world:angel"]', { visible: true });
        await page.focus('.npc-form-switch [data-step="-1"]');
        await page.keyboard.press("ArrowLeft");
        await page.waitForSelector('.nf-slide[data-form-key="world:human"]');
        await page.waitForSelector('[data-action="past"]', { visible: true });
        await Promise.all([page.waitForNavigation(), page.click('[data-action="past"]')]);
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
