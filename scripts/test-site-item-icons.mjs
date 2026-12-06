import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createSiteIconSync, iconEtag, siteIconPath } from "../integrations/cripta-wiki-sync/site-item-icons.mjs";

const origin = "https://wiki.test";
const pathFor = name => "media/campaigns/test/items/" + name + ".webp";
const localFor = path => "worlds/test/cripta-wiki-sync/" + path.slice(6);
const keyOf = value => siteIconPath(value, origin, "test");

function fixture(names, adapters = {}) {
    let time = 0, id = 0;
    const tasks = new Map(), files = new Map(), downloads = [], writes = [], checks = [];
    const items = names.map(name => ({ img: origin + "/" + pathFor(name) }));
    const tags = new Map(names.map(name => [pathFor(name), "one"]));
    const sync = createSiteIconSync({
        items: () => items, pathOf: keyOf, readState: item => item.icon, canSync: () => true,
        metadata: async paths => {
            checks.push(paths);
            return new Map(paths.map(path => [path, { exists: tags.has(path), etag: '"' + tags.get(path) + '"' }]));
        },
        localPath: localFor, exists: async local => files.has(local),
        download: async (path, local, etag) => { downloads.push(path); files.set(local, etag); return local; },
        save: async (item, state) => { writes.push(item); item.icon = state; }, warn() {},
        now: () => time, cancel: key => tasks.delete(key),
        later: (run, delay) => { tasks.set(++id, { run, at: time + delay }); return id; },
        ...adapters
    });
    async function advance(by) {
        const until = time + by;
        while (tasks.size) {
            const [key, next] = [...tasks].sort((a, b) => a[1].at - b[1].at)[0];
            if (next.at > until) break;
            time = next.at; tasks.delete(key); await next.run();
        }
        time = until;
    }
    return { sync, items, downloads, writes, tags, files, checks, advance };
}

test("only WebP icons from this campaign or the legacy Worker path are eligible", () => {
    assert.equal(keyOf(origin + "/" + pathFor("a") + "?v=old"), pathFor("a"));
    assert.equal(keyOf("media/monster-abilities/a.webp"), "media/monster-abilities/a.webp");
    for (const raw of ["icons/svg/crown.svg", "media/campaigns/other/items/a.webp", "https://else.test/" + pathFor("a"), "worlds/test/custom.webp"]) {
        assert.equal(keyOf(raw), "");
    }
    assert.equal(iconEtag('"ab-2"'), "ab-2");
});

test("a same-path replacement refreshes every linked Item once and shares the download", async () => {
    const f = fixture(["a", "a", "b"]);
    f.sync.queue(); await f.advance(200);
    assert.equal(f.writes.length, 3); assert.equal(f.downloads.length, 2);
    f.sync.queue(); await f.advance(200);
    assert.equal(f.writes.length, 3); assert.equal(f.downloads.length, 2);
    f.tags.set(pathFor("a"), "two");
    f.sync.queue(); await f.advance(200);
    assert.equal(f.writes.length, 5); assert.equal(f.downloads.length, 3);
    assert.deepEqual(f.items.map(i => i.icon.etag), ["two", "two", "one"]);
    assert.equal(f.items[0].img, origin + "/" + pathFor("a"));
});

test("failed downloads keep the last valid image, allow other Items through, and retry automatically", async () => {
    let failures = 2, calls = 0;
    const f = fixture(["a", "b"], { download: async (path, local) => {
        if (path === pathFor("a")) {
            calls++;
            if (failures-- > 0) throw new Error("offline");
        }
        return local;
    } });
    f.items[0].icon = {remote: pathFor("a"), local: localFor(pathFor("a")), etag: "old"};
    f.sync.queue(); await f.advance(200);
    assert.deepEqual(f.items.map(i => i.icon.etag), ["old", "one"]);
    await f.advance(4999); assert.equal(calls, 1);
    await f.advance(1); assert.equal(calls, 2); assert.equal(f.items[0].icon.etag, "old");
    await f.advance(10_000); assert.equal(calls, 3); assert.equal(f.items[0].icon.etag, "one");
});

test("a missing remote is retried and an unconfirmed file write never publishes a revision", async () => {
    let result = "";
    const f = fixture(["a"], { download: async () => result });
    f.tags.clear();
    f.sync.queue(); await f.advance(200); assert.equal(f.writes.length, 0);
    f.tags.set(pathFor("a"), "new"); await f.advance(5000); assert.equal(f.writes.length, 0);
    result = localFor(pathFor("a")); await f.advance(10_000); assert.equal(f.items[0].icon.etag, "new");
});

test("on a new GM session a verified local copy is reused and a lost file is recovered", async () => {
    const f = fixture(["a"]), local = localFor(pathFor("a"));
    f.items[0].icon = {remote: pathFor("a"), local, etag: "one"};
    f.files.set(local, "one"); f.sync.queue(); await f.advance(200);
    assert.equal(f.downloads.length, 0); assert.equal(f.writes.length, 0);
    f.files.clear(); f.sync.queue(); await f.advance(200);
    assert.equal(f.downloads.length, 1); assert.equal(f.files.get(local), "one");
});

test("a newer Item selection during a transfer is preserved", async () => {
    let started, complete;
    const transfer = new Promise(resolve => { started = resolve; });
    const f = fixture(["old"], { download: async (path, local) => {
        started(); await new Promise(resolve => { complete = resolve; }); return local;
    } });
    f.sync.queue(); const work = f.advance(200); await transfer;
    f.items[0].img = "worlds/test/custom.webp"; complete(); await work;
    assert.equal(f.writes.length, 0);
});

test("reports from different clients share an in-flight transfer and only the active GM writes", async () => {
    let permitted = true, count = 0;
    const f = fixture(["a"], { canSync: () => permitted, download: async (_path, local) => { count++; return local; } });
    const path = pathFor("a");
    const [one, two] = await Promise.all([f.sync.prepare(path), f.sync.prepare(path)]);
    assert.deepEqual(one, two); assert.equal(count, 1);
    permitted = false;
    f.sync.queue(); await f.advance(300_000);
    assert.equal(f.writes.length, 0);
});

if (process.env.SITE_ICON_BROWSER === "1") test("open actor and item sheets replace loaded pixels after a failed request without losing the form", async () => {
    const puppeteer = createRequire(import.meta.url)("puppeteer");
    const browser = await puppeteer.launch({ headless: true, pipe: true });
    try {
        const page = await browser.newPage();
        const pictures = await page.evaluate(() => ["red", "blue"].map(color => {
            const canvas = document.createElement("canvas"); canvas.width = canvas.height = 4;
            const ctx = canvas.getContext("2d"); ctx.fillStyle = color; ctx.fillRect(0, 0, 4, 4);
            return canvas.toDataURL("image/webp").split(",")[1];
        }));
        const source = await readFile(new URL("../integrations/cripta-wiki-sync/site-item-icons.mjs", import.meta.url), "utf8");
        let failed = false;
        const remote = origin + "/" + pathFor("a");
        await page.setRequestInterception(true);
        page.on("request", req => {
            const url = new URL(req.url());
            if (url.pathname === "/") return req.respond({ contentType: "text/html", body:
                '<article id="actor"><input id="draft"><img src="' + remote + '"><div style="background-image:url(\'' + remote + '\')"></div></article>'
                + '<article id="item"><img src="' + remote + '"></article>' });
            if (url.pathname === "/sync.mjs") return req.respond({contentType: "application/javascript", body: source});
            if (url.searchParams.get("v") === "two" && !url.searchParams.has("retry")) {
                failed = true; return req.respond({ status: 503 });
            }
            return req.respond({ contentType: "image/webp", body: Buffer.from(pictures[url.searchParams.get("v") === "two" ? 1 : 0], "base64") });
        });
        await page.goto(origin);
        await page.evaluate(async ({remote, key}) => {
            const {createSiteIconViews, siteIconPath} = await import("/sync.mjs");
            const item = {documentName: "Item", img: remote, state: {remote: key, local: "/copy.webp", etag: "one"}};
            const actor = {documentName: "Actor", items: [item]};
            const sheets = [{rendered:true, document:actor, element:document.querySelector("#actor")},
                {rendered:true, document:item, element:document.querySelector("#item")}];
            const views = createSiteIconViews({ pathOf: src => siteIconPath(src, location.origin, "test"), stateOf: item => item.state,
                localUrl: state => state.local + "?v=" + state.etag, openSheets: () => sheets
            });
            for (const sheet of sheets) views.render(sheet);
            window.replaceSiteIcon = () => { item.state.etag = "two"; views.refresh(); };
        }, {remote, key:pathFor("a")});
        await page.waitForFunction(() => [...document.images].every(i => i.complete && i.src.includes("v=one")));
        await page.type("#draft", "modifica in corso");
        const firstFrame = await page.$eval("#actor img", img => img.outerHTML);
        await Promise.all([page.waitForResponse(resp => resp.status() === 503), page.evaluate(() => window.replaceSiteIcon())]);
        assert.equal(await page.$eval("#actor img", img => img.outerHTML), firstFrame);
        await page.waitForFunction(() => [...document.images].every(i => i.complete && i.naturalWidth && i.src.includes("v=two"))
            && document.querySelector("#actor div").style.backgroundImage.includes("v=two"), {timeout: 15_000});
        const pixel = await page.$eval("#actor img", img => {
            const ctx = document.createElement("canvas").getContext("2d"); ctx.drawImage(img, 0, 0);
            return [...ctx.getImageData(0, 0, 1, 1).data];
        });
        assert.ok(pixel[2] > 220 && pixel[0] < 30); assert.ok(failed);
        assert.equal(await page.$eval("#draft", input => input.value), "modifica in corso");
        assert.equal(await page.evaluate(() => document.activeElement.id), "draft");
    } finally { await browser.close(); }
});
