import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {extname} from "node:path";
import {createRequire} from "node:module";

export async function testDirectoryPage(worker, env, adminToken, playerToken) {
  const puppeteer = createRequire(import.meta.url)("puppeteer");
  const browser = await puppeteer.launch({headless: true, pipe: true});
  const origin = "https://wiki.test", campaignId = "mago-folle", created = "campagna-browser";
  const pageUrl = origin + "/pages/admin-directory.html?campaign=" + campaignId;
  const mime = {".js": "text/javascript", ".mjs": "text/javascript", ".html": "text/html", ".css": "text/css", ".json": "application/json", ".webp": "image/webp"};
  try {
    const page = await browser.newPage(), errors = [];
    await page.setViewport({width: 1280, height: 900});
    page.on("pageerror", error => errors.push(error.message));
    await page.setRequestInterception(true);
    page.on("request", async req => {
      try {
        const url = new URL(req.url());
        if (url.hostname === "sigillo-api.khuzoe.workers.dev") {
          const response = await worker.fetch(new Request(url, {method: req.method(), headers: req.headers(),
            ...(["GET", "HEAD", "OPTIONS"].includes(req.method()) ? {} : {body: req.postData()})}), env, {});
          return await req.respond({status: response.status, headers: {...Object.fromEntries(response.headers), "Access-Control-Allow-Origin": origin},
            body: Buffer.from(await response.arrayBuffer())});
        }
        if (url.origin !== origin) return await req.abort();
        const pathname = url.pathname === "/" ? "/index.html" : url.pathname;
        const body = await readFile(new URL("../.." + pathname, import.meta.url));
        await req.respond({contentType: (mime[extname(pathname)] || "application/octet-stream") + ([".js",".mjs",".html",".json",".css"].includes(extname(pathname)) ? "; charset=utf-8" : ""), body});
      } catch {
        if (!req.isInterceptResolutionHandled()) await req.respond({status: 404});
      }
    });
    const token = value => page.evaluate(value => localStorage.setItem("discord_jwt", value), value);
    const visible = selector => page.waitForSelector(selector, {visible: true, timeout: 8000});
    async function clickButton(selector) {
      await page.$eval(selector, button => button.scrollIntoView({block: "center", behavior: "instant"}));
      await page.waitForFunction(selector => {
        const button = document.querySelector(selector);
        const box = button.getBoundingClientRect();
        return !button.matches(":disabled") && button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
      }, {timeout: 8000}, selector);
      await page.locator(selector).click();
    }
    async function submitted(text) {
      try {
        await page.waitForFunction(message => document.querySelector("#directory-status")?.textContent === message, {timeout: 7000}, text);
      } catch {
        const state = await page.evaluate(() => ({
          status: document.querySelector("#directory-status")?.textContent,
          invalid: [...document.querySelectorAll("form :invalid")].map(el => [el.name, el.validationMessage]),
          player: [...document.querySelectorAll("#directory-player input, #directory-player select")].map(el => [el.name, el.value])
        }));
        assert.fail(text + " · " + JSON.stringify({state, errors}));
      }
    }
    const account = "#directory-account", campaign = "#directory-campaign", player = "#directory-player";
    await page.goto(pageUrl);
    await submitted("Accedi con l’account amministratore globale.");
    await token(playerToken);
    await page.reload();
    await submitted("Accesso riservato all’amministratore globale.");
    assert(await page.$eval("#directory-content", node => node.hidden));
    await token(adminToken);
    await page.reload();
    await visible(account);
    await page.waitForFunction(() => document.querySelector("[data-admin-directory]")?.hidden === false);
    assert((await page.$eval("[data-admin-directory]", a => a.href)).endsWith("admin-directory.html?campaign=mago-folle"));
    await page.type(account + " [name=displayName]", "Mira");
    await clickButton(account + " [type=submit]");
    await submitted("Account salvato.");
    assert.equal(await page.$eval(account + " [name=selected]", field => field.value), "mira");
    await clickButton(account + " [name=rotate]");
    await visible("#directory-code input");
    assert.match(await page.$eval("#directory-code input", input => input.value), /^[A-Z0-9-]{36}$/);
    await page.select(account + " [name=selected]", "admin");
    assert(await page.$eval("#directory-code", node => node.hidden));
    assert(await page.$eval(account + " [type=submit]", node => node.hidden));

    await page.select(campaign + " [name=selected]", "");
    await page.type(campaign + " [name=displayName]", "Campagna Browser");
    await page.select(campaign + " [name=dm]", "mira");
    await Promise.all([page.waitForNavigation(), clickButton(campaign + " [type=submit]")]);
    await visible(player);
    assert.equal(new URL(page.url()).searchParams.get("campaign"), created);
    assert.equal(await page.$eval(campaign + " [name=dm]", field => field.value), "mira");
    await page.setViewport({width: 390, height: 844});
    await page.waitForFunction(id => document.body.classList.contains("page-ready") && document.querySelector("#campaign-switcher-select")?.value === id, {}, created);
    await page.type(player + " [name=displayName]", "Elara");
    await page.select(player + " [name=owner]", "mira");
    await clickButton(player + " [type=submit]");
    await submitted("Giocatore salvato.");
    assert(await page.$eval(".directory", root => root.scrollWidth <= root.clientWidth + 1));
    await page.goto(origin + "/pages/giocatori.html?campaign=" + created);
    await visible('[data-roster-card="player"]');
    await page.waitForFunction(id => document.querySelector("#campaign-switcher-select")?.value === id, {}, created);
    assert((await page.$eval('[data-roster-card="player"]', node => node.textContent)).includes("Elara"));
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}
