import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import puppeteer from 'puppeteer';

const assets = new Map();
for (const path of ['js/shared/npc-ability-icons.js', 'css/components/npc-avatar-generator.css', 'css/components/npc-ability-icons.css']) {
    assets.set('/assets/' + path, await readFile(new URL('../assets/' + path, import.meta.url), 'utf8'));
}
const browser = await puppeteer.launch({headless:true, pipe:true});
try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setViewport({width:375, height:800});
    await page.setRequestInterception(true);
    page.on('request', req => {
        const url = new URL(req.url());
        if (url.protocol === 'blob:') return req.continue();
        if (url.pathname === '/') return req.respond({contentType:'text/html', body:
            '<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/assets/css/components/npc-avatar-generator.css"><link rel="stylesheet" href="/assets/css/components/npc-ability-icons.css"><script src="/assets/js/shared/npc-ability-icons.js"></script>'});
        if (assets.has(url.pathname)) return req.respond({contentType:url.pathname.endsWith('.js') ? 'text/javascript' : 'text/css', body:assets.get(url.pathname)});
        return req.abort();
    });
    await page.goto('https://wiki.test/');
    await page.evaluate(async () => {
        const items = ['first','second','resume','spare','blocked','empty','accepted','running'].map(id => ({
            id, name:id, active:true, type:id === 'second' ? 'spell' : 'feat', blocked:['blocked','resume'].includes(id)
        }));
        const jobs = items.filter(item => item.id !== 'empty').map(({id}) => ({
            itemId:id, id:'job-' + id, iconId:'icon-' + id,
            status:({resume:'confirming', accepted:'accepted', running:'icon-running'})[id] || 'ready'
        }));
        const qa = window.qa = {calls:[], queued:[], otherPosts:[], jobs};
        let failOnce = true, loseResponse = true;
        const json = (body, status = 200) => Response.json(body, {status});
        window.CriptaApp = {campaigns:{currentId:() => 'campaign'}, urls:{api:path => new URL('/' + path, location.href)}, utils:{resolveImageUrl:path => path}};
        window.fetch = async (input, options) => {
            const url = new URL(input), id = url.searchParams.get('item');
            if (url.pathname.endsWith('/ability-icons') && options.method === 'GET') return json({items, jobs, canSync:true, enabled:true, hasAvatar:true});
            if (url.pathname.endsWith('/preview')) {
                const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d');
                canvas.width = canvas.height = 8; ctx.fillStyle = id === 'second' ? 'blue' : 'red'; ctx.fillRect(0,0,8,8);
                return new Response(await new Promise(resolve => canvas.toBlob(resolve, 'image/webp')));
            }
            if (!url.pathname.endsWith('/confirm')) { qa.otherPosts.push(url.pathname); return json({error:'Unexpected request'}, 400); }
            const body = JSON.parse(options.body), job = jobs.find(entry => entry.itemId === id);
            const call = {id, job:url.pathname.split('/').at(-2), iconId:body.iconId, bytes:Boolean(body.icon)};
            qa.calls.push(call);
            if (body.icon) {
                const bytes = Uint8Array.from(atob(body.icon), char => char.charCodeAt(0));
                const bitmap = await createImageBitmap(new Blob([bytes], {type:'image/webp'}));
                call.width = bitmap.width; call.height = bitmap.height;
                const ctx = document.createElement('canvas').getContext('2d'); ctx.drawImage(bitmap, 0, 0);
                const [r,,b] = ctx.getImageData(0,0,1,1).data; call.color = r > b ? 'red' : 'blue'; bitmap.close();
            }
            if (qa.holdNext) { qa.holdNext = false; await new Promise(resolve => { qa.release = resolve; }); }
            if (id === 'second' && failOnce) { failOnce = false; return json({error:'Capacità cambiata in Foundry.'},409); }
            job.status = 'accepted'; job.command = {id};
            if (id === 'first' && loseResponse) { loseResponse = false; throw new TypeError('Risposta persa dopo la conferma.'); }
            return json({command:job.command},202);
        };
        qa.open = () => window.CriptaAbilityIcons.open({actor:{worldId:'world', actorId:'actor'}, token:'fixture', onQueued:command => qa.queued.push(command.id)});
        await qa.open();
    });
    const action = '[data-apply-selected]';
    const count = () => page.$eval(action, el => el.textContent);
    await page.click('[data-only-selected]'); // Opening an in-flight generation initially filters the grid.
    await page.click('[data-select-all]');
    await page.click('[data-item-id="spare"]');
    await page.click('[data-type="spells"]');
    assert.equal(await count(), 'Applica icone selezionate (3)');
    assert.ok(await page.$eval(action, el => el.getBoundingClientRect().right <= innerWidth));
    await page.$eval(action, el => { el.click(); el.click(); });
    await page.waitForFunction(() => document.querySelector('[data-status]').textContent.includes('Inviate 2 di 3'));
    assert.match(await page.$eval('[data-icon-item="second"] [role="status"]', el => el.textContent), /Capacità cambiata/);
    const calls = await page.evaluate(() => window.qa.calls);
    assert.deepEqual(calls.map(c => [c.id, c.job, c.iconId]), ['first','second','resume'].map(id => [id, 'job-'+id, 'icon-'+id]));
    assert.deepEqual(calls.filter(c => c.bytes).map(c => [c.width,c.height,c.color]), [[512,512,'red'],[512,512,'blue']]);
    assert.equal(calls[2].bytes, false);
    assert.equal(await count(), 'Applica icone selezionate (1)');
    await page.click(action);
    await page.waitForFunction(() => document.querySelector('[data-apply-selected]').disabled && document.querySelector('[data-status]').textContent === 'Icona inviata a Foundry.');
    assert.equal(await count(), 'Applica icone selezionate (0)');
    await page.click('[data-type="all"]');
    await page.$eval('[data-icon-item="spare"]', row => [...row.querySelectorAll('button')].find(button => button.textContent === 'Usa icona').click());
    await page.waitForFunction(() => window.qa.queued.includes('spare') && !document.querySelector('[data-refresh]').disabled);
    assert.deepEqual(await page.evaluate(() => qa.queued), ['resume','first','second','spare']);
    assert.deepEqual(await page.evaluate(() => qa.calls.map(call => call.id)), ['first','second','resume','second','spare']);

    await page.evaluate(() => {
        for (const job of qa.jobs.filter(job => ['first','second'].includes(job.itemId))) job.status = 'ready';
        qa.holdNext = true;
    });
    await page.click('[data-refresh]');
    await page.waitForFunction(() => document.querySelector('[data-apply-selected]').textContent.endsWith('(2)'));
    await page.click(action);
    await page.waitForFunction(() => Boolean(qa.release));
    await page.click('[data-close]');
    await page.evaluate(() => qa.release());
    await page.waitForFunction(() => qa.queued.length === 5);
    await page.evaluate(() => qa.open());
    assert.equal(await count(), 'Applica icone selezionate (1)');
    assert.deepEqual(await page.evaluate(() => qa.calls.slice(5).map(call => call.id)), ['first']);
    assert.deepEqual(await page.evaluate(() => qa.otherPosts), []);
    assert.deepEqual(errors, []);
    console.log('Bulk icon confirmation passed in Chrome, including filtered selection, partial success, retry, single apply and close/reopen.');
} finally {
    await browser.close();
}
