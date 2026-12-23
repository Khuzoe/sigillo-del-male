// Offline integration. Use the actual Worker routes and SQL on a disposable DB.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { LocalD1 } from "./fixtures/local-d1.mjs";
import worker from "../workers/main-worker/src/index.js";
import { chapterPolicy } from "../workers/main-worker/src/chronicle.js";
import * as view from "../assets/js/shared/chronicle.js";
import "../assets/js/shared/calendar-engine.js";

const d1 = new LocalD1();
const database = d1.database;
const kv = new Map();
const campaignId = "cripta-di-sangue";
const env = {
  JWT_SECRET: "test-only-khuzoe-chronicle",
  GLOBAL_ADMIN_ACCOUNT_IDS: "administrator",
  GLOBAL_ADMIN_DEVICE_CODE: "CHRONICLE-IN-MEMORY-ADMIN-LOGIN",
  DEVICE_LOGIN_CODES_SECRET: "CHRONICLE-PLAYER-LOGIN||player|Player",
  CAMPAIGN_MEMBER_ACCOUNT_IDS: campaignId + ":player",
  SIGILLO_KV: {
    get: async key => kv.get(key) ?? null,
    put: async (key, value) => kv.set(key, value),
    delete: async key => kv.delete(key)
  },
  POLL_DB: d1
};
async function call(path, token, body, campaign = campaignId, status = 200) {
  const request = new Request("https://worker.test" + path + "?campaign=" + campaign, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", ...(token && { Authorization: "Bearer " + token }) },
    body: body && JSON.stringify(body)
  });
  const result = await worker.fetch(request, env, {});
  const payload = await result.json();
  assert.equal(result.status, status, path + " " + JSON.stringify(payload.error || result.status));
  return payload;
}
const admin = (await call("/auth/device/login", "", { code: env.GLOBAL_ADMIN_DEVICE_CODE, campaignId })).token;
const player = (await call("/auth/device/login", "", { code: "CHRONICLE-PLAYER-LOGIN", campaignId })).token;
const route = "/api/chronicle";
const record = {
  id: "chronicle-0123456789abcdef01234567", campaignId, playedOn: "2026-12-18", gameDate: "1492-1-30",
  title: "L’arco", teaser: "Sotto le mura", party: ["Ayla"],
  scenes: [{ id: "s01", type: "discovery", title: "La chiave", text: "Mira apre il cancello.", present: ["Mira"], mentioned: [], damage: 23 }],
  threads: [
    { id: "t01", ref: "s01", kind: "fact", by: "", about: ["Mira", "Chiave"], topic: "Il portale", status: "open", text: "Mira possiede la chiave." },
    { id: "t02", ref: "s01", kind: "hypothesis", by: "Ayla", about: ["Mira"], topic: "Il portale", status: "", text: "Forse è la custode." }
  ],
  deadlines: [{ ref: "resume", when: "Domani", dayOffset: 1, time: "14:30", title: "Ritrovo", text: "Ritornare." }],
  resume: { where: "Arco", situation: "La via è aperta." },
  links: [{ type: "npc", id: "mira", name: "Mira", worldId: "w", actorId: "m" }],
  transcript: "local-only", questions: ["Verifica"], xp: 10, dmNotes: "privato"
};
const publish = (record, expectedRevision, status = 200) => call(route + "/publish", admin, { campaignId, record, expectedRevision }, campaignId, status);
const undo = (expectedRevision, status = 200) => call(route + "/undo", admin, { campaignId, id: record.id, expectedRevision }, campaignId, status);
await call(route, "", null, campaignId, 401);
await call(route, admin, null, campaignId, 503);
database.exec(await readFile(new URL("../workers/main-worker/migrations/0009_chronicle.sql", import.meta.url), "utf8"));
await call(route + "/publish", player, { campaignId, record, expectedRevision: 0 }, campaignId, 403);
await call(route, player, undefined, "mago-folle", 403);
const otherLogin = (await call("/auth/device/login", "", { code: "CHRONICLE-PLAYER-LOGIN", campaignId: "mago-folle" }, "mago-folle")).token;
await call(route, otherLogin, undefined, "mago-folle", 403);
await call(route, admin, undefined, campaignId + "&campaign=mago-folle", 400);
await call(route + "/publish", admin, { campaignId, record, expectedRevision: 0 }, "mago-folle", 400);
await publish({ ...record, playedOn: "2026-02-31" }, 0, 400);
await publish({ ...record, links: [{ ...record.links[0], campaignId: "mago-folle" }] }, 0, 400);
await publish({ ...record, scenes: record.scenes.concat(record.scenes) }, 0, 400);
await publish({ ...record, threads: [{ ...record.threads[0], status: "resolved" }] }, 0, 400);
await publish({ ...record, threads: [{ ...record.threads[0], ref: "missing" }] }, 0, 400);
assert.equal((await publish(record, 0, 201)).revision, 1);
assert.equal((await publish(record, 0)).replayed, true);
const playerView = await call(route, player);
assert.equal(playerView.data.length, 1);
assert.equal(playerView.permissions.canEdit, false);
assert.deepEqual(playerView.history, []);
assert.deepEqual((await call(route, admin, null, "mago-folle")).data, []);
const first = playerView.data[0];
assert.ok(!("damage" in first.scenes[0]) && !("xp" in first) && !("transcript" in first) && !("questions" in first) && !("dmNotes" in first));
const edited = { ...record, title: "Il ritorno" };
await publish(edited, 0, 409);
assert.equal((await publish(edited, 1)).revision, 2);
await undo(1, 409);
assert.equal((await undo(2)).revision, 3);
assert.equal((await undo(2)).replayed, true);
assert.equal((await call(route, admin)).data[0].title, record.title);
assert.equal((await undo(3)).active, false);
const removed = await call(route, admin);
assert.deepEqual(removed.data, []);
assert.equal(removed.history[0].revision, 4);
await publish(record, 0, 409);
assert.equal((await publish(record, 4)).revision, 5);
assert.equal(database.prepare("SELECT COUNT(*) AS n FROM chronicle_revisions").get().n, 5);
const aliased = { ...record, links: [{ ...record.links[0], name: "Miranda", aliases: ["Mira"] }] };
await publish(aliased, 5);
const linked = (await call(route, admin)).data;
const confirmed = view.related(linked, "npc", { name: "Miranda", worldId: "w", actorId: "m" });
assert.equal(view.chapterNotes(confirmed, { mode: "automatic" }).length, 1);
const rival = { ...record, title: "Altro titolo" };
const outcomes = await Promise.all([record, rival].map(async value => {
  const response = await worker.fetch(new Request("https://worker.test/api/chronicle/publish?campaign=" + campaignId, {
    method: "POST", headers: { Authorization: "Bearer " + admin, "Content-Type": "application/json" },
    body: JSON.stringify({ campaignId, record: value, expectedRevision: 6 })
  }), env, {});
  return response.status;
}));
assert.deepEqual(outcomes.sort(), [200, 409]);
// A map change is part of the same revision, ACL and rollback as the scene.
const relation = {
  id: "mira-chiave", from: "npc:mira", to: "item:story-chiave", verb: "possiede", ref: "s01",
  status: "active", basis: "fact", priority: 3, note: "Mira apre il cancello.", damage: 5
};
const mapped = { ...record, id: "chronicle-0123456789abcdef01234568", relationships: {
  focus: "npc:mira", entities: [{ type: "item", id: "story-chiave", name: "Chiave", dmNotes: "privato" }], changes: [relation]
} };
for (const fields of [{ ref: "s03" }, { to: "npc:mira" }, { to: "npc:manca" }, { status: "hidden" },
  { priority: 5 }, { basis: "hypothesis" }, { campaignId: "mago-folle" }]) {
  await publish({ ...mapped, relationships: { ...mapped.relationships, changes: [{ ...relation, ...fields }] } }, 0, 400);
}
await publish({ ...mapped, relationships: { ...mapped.relationships, changes: [relation, relation] } }, 0, 400);
await publish(mapped, 0, 201);
const readMap = async () => (await call(route, player)).data.find(row => row.id === mapped.id);
assert.equal((await readMap()).relationships.changes[0].verb, "possiede");
assert.doesNotMatch(JSON.stringify((await readMap()).relationships), /damage|privato|dmNotes/);
assert.equal((await publish({ ...mapped, relationships: undefined }, 1, 409)).code, "RELATIONSHIPS_REQUIRED");
await publish({ ...mapped, relationships: { ...mapped.relationships, changes: [{ ...relation, status: "resolved" }] } }, 1);
assert.equal((await readMap()).relationships.changes[0].status, "resolved");
await call(route + "/undo", admin, { campaignId, id: mapped.id, expectedRevision: 2 });
assert.equal((await readMap()).relationships.changes[0].status, "active");
await call(route + "/undo", admin, { campaignId, id: mapped.id, expectedRevision: 3 });
assert.equal(await readMap(), undefined);
if (process.argv.includes("--client")) {
  // Optional cross-project test after installing chronicle/package-lock.json.
  const client = await import("../chronicle/core/wiki.mjs");
  const { linkRecord } = await import("../chronicle/core/narrative.mjs");
  const { catalogEntries } = await import("../chronicle/core/memory.mjs");
  const { title, teaser, party, threads, deadlines, resume } = first;
  const realSessions = JSON.parse(await readFile(new URL("../campaigns/cripta-di-sangue/data/sessions.json", import.meta.url), "utf8"));
  const catalog = catalogEntries("session", realSessions);
  assert.equal(catalog[0].date, "30/04/2025");
  assert.ok(catalog.find(s => s.id === "8")?.text);
  const job = {
    id: "chronicle-0123456789abcdef01234569", revision: 0, campaignId,
    playedOn: record.playedOn, gameDate: record.gameDate,
    draft: { title, teaser, party, threads, deadlines, resume, scenes: first.scenes, questions: [] }
  };
  const { record: approved } = linkRecord(job, [...catalog, { ...first.links[0], name: "Miranda" }], { mira: "Miranda" });
  assert.deepEqual(approved.links[0].aliases, ["Mira"]);
  const original = globalThis.fetch;
  try {
    globalThis.fetch = (url, opts) => worker.fetch(new Request(url, opts), env, {});
    job.revision = await client.publish({ id: campaignId }, admin, job, approved);
    const online = await client.call(campaignId, route, admin);
    const restored = online.data.find(r => r.id === job.id);
    assert.equal(restored.revision, 1);
    assert.equal(view.chapterNotes(view.related([restored], "npc", { name: "Miranda", worldId: "w", actorId: "m" }), { mode: "automatic" }).length, 1);
    assert.equal(await client.publish({ id: campaignId }, admin, job, null), 2);
    assert.equal((await client.call(campaignId, route, admin)).data.length, 1);
  } finally { globalThis.fetch = original; }
  console.log("Client Chronicle → Worker OK");
}
const actorPath = "/api/managed-actors/chronicle-world/chronicle-npc";
const actorEnv = { ...env, INVENTORY_SYNC_SECRET: "chronicle-offline-test", POLL_DB: undefined };
async function actorRequest(path, body) {
  const response = await worker.fetch(new Request("https://worker.test" + actorPath + path + "?campaign=" + campaignId, {
    headers: {
      "Content-Type": "application/json", "X-Cripta-Inventory-Secret": actorEnv.INVENTORY_SYNC_SECRET,
      "X-Khuzoe-Sync-Contract": "1", "X-Khuzoe-Foundry-Generation": "14"
    },
    method: body ? "POST" : "GET", body: body && JSON.stringify(body)
  }), actorEnv);
  const result = await response.json();
  assert.equal(response.status, 200, result.error);
  return result.data;
}
await actorRequest("", { name: "Mira", expectedRevision: 0, actorType: "npc", visibility: { state: "dm" },
  definition: { attributes: { hp: { max: 42 } } },
  contract: { name: "khuzoe-wiki-sync", version: 1, module: { id: "cripta-wiki-sync", version: "0.11.11" },
    foundry: { generation: 14 }, system: { id: "dnd5e", version: "5.3.3" } } });
const blocks = [
  { id: "a", type: "lore", title: "Testo", text: "Capitolo manuale", chronicle: { mode: "automatic" } },
  { id: "b", type: "lore", title: "Eventi", text: "Pagina", chronicle: { mode: "assisted", approved: [record.id + ":1:t01"] } },
  { id: "c", type: "secret_dossier", title: "Privato", text: "Interno", chronicle: { mode: "automatic" } }
];
await actorRequest("/profile", { expectedRevision: 0, data: { blocks } });
const saved = await actorRequest("/profile");
assert.equal(saved.blocks[0].text, blocks[0].text);
assert.deepEqual(saved.blocks[0].chronicle, blocks[0].chronicle);
assert.deepEqual(saved.blocks[1].chronicle, blocks[1].chronicle);
assert.equal(saved.blocks[2].chronicle, undefined);
database.exec(await readFile(new URL("../workers/main-worker/migrations/0008_account_directory.sql", import.meta.url), "utf8"));
env.ACCOUNT_DIRECTORY_ENABLED = "true";
env.CAMPAIGN_MEMBER_ACCOUNT_IDS = "";
env.FE_URL = "https://wiki.test/";
const fetchBeforeRoster = globalThis.fetch;
try {
  globalThis.fetch = async target => {
    const url = new URL(target);
    assert.equal(url.origin, "https://wiki.test");
    if (url.pathname === "/assets/data/campaigns.json") {
      return new Response(await readFile(new URL("../assets/data/campaigns.json", import.meta.url)));
    }
    return Response.json(url.pathname === "/campaigns/cripta-di-sangue/data/players.json"
      ? [{ id: "ayla", name: "Ayla", accountId: "player" }] : []);
  };
  assert.equal((await call(route, player)).data.length, 1);
  await call(route, otherLogin, undefined, "mago-folle", 403);
  database.exec("INSERT INTO wiki_players(campaign_id,id,name,account_id,active,override_owner,source) VALUES('cripta-di-sangue','ayla','Ayla','player',0,1,'static')");
  await call(route, player, undefined, campaignId, 403);
  database.exec("UPDATE wiki_players SET active=1");
  assert.equal((await call(route, player)).data.length, 1);
} finally { globalThis.fetch = fetchBeforeRoster; }
database.close();

const rev = { ...first, revision: 2 };
const closure = { ...first, id: "chronicle-0123456789abcdef01234568", playedOn: "2026-12-25",
  threads: [{ ...first.threads[0], kind: "resolution", status: "resolved", text: "La chiave apre il portale." }] };
const [topic] = view.investigations([closure, first]);
assert.equal(topic.status, "resolved");
assert.equal(topic.entries[0].record.id, first.id);
assert.equal(view.asSearchItems([first])[0].url, "pages/sessioni.html#" + record.id);
const entity = { id: "mira", name: "Mira" };
const entries = view.related([first], "npc", entity);
assert.equal(view.related([first], "npc", { ...entity, id: "other" }).length, 0);
assert.equal(view.related([first], "npc", { ...entity, worldId: "other", actorId: "m" }).length, 0);
assert.equal(view.chapterNotes(entries).length, 0);
assert.equal(view.chapterNotes(entries, chapterPolicy({ mode: "automatic" })).length, 1);
const policy = chapterPolicy({ mode: "assisted", approved: ["bogus", record.id + ":1:t02"] });
assert.equal(view.chapterNotes(entries, policy)[0].thread.kind, "hypothesis");
assert.equal(view.chapterNotes(view.related([rev], "npc", entity), policy).length, 0);
const E = globalThis.CriptaCalendarEngine;
const def = E.normalizeDefinition({ months: [{ id: "alba", name: "Alba", days: 30 }, { id: "tramonto", name: "Tramonto", days: 30 }] });
const [event] = view.calendarEvents([first], def, E);
assert.deepEqual(event.start.date, { year: 1492, monthId: "tramonto", day: 1 });
assert.equal(event.start.time.hour, 14);
assert.equal(event.canEdit, false);
assert.equal(view.calendarEvents([{ ...first, gameDate: "in inverno" }], def, E).length, 0);
assert.equal(view.calendarEvents([{ ...first, gameDate: "30 Alba 1492" }], def, E).length, 1);
assert.equal(view.calendarEvents([{ ...first, gameDate: "1492-13-1" }], def, E).length, 0);

let bootstrapped;
globalThis.window = {
  CriptaDiscordAuth: { getToken: () => player, isCurrentUserDm: async () => true },
  CriptaApp: {
    chronicle: { read: async () => [first, first, { ...first, id: "external", campaignId: "mago-folle" }] },
    data: { json: async () => [{ id: 8, date: "11/12/2026", title: "Capitolo manuale" }] },
    api: { get: async () => ({}), post: async (_, body) => (bootstrapped = body) }
  }
};
await import("../assets/js/shared/session-service.js");
const journal = window.CriptaSessions;
const state = await journal.bootstrap(await journal.load());
assert.equal(bootstrapped.data.length, 1);
assert.equal(state.sessions.length, 2);
assert.equal(state.sessions[0].title, "Capitolo manuale");
assert.equal(state.sessions[1].id, first.id);
assert.equal(state.sessions[1].events[0].text, first.scenes[0].text);
const manual = journal.createSession(state.sessions);
assert.equal(manual.number, 9);
assert.equal(manual.revision, 0);
assert.equal(journal.normalize(manual, 0).id, manual.id);
assert.equal(journal.normalize({ id: 1, date: "30/04/2025 - Inizio" }, 0).date, "2025-04-30");
await assert.rejects(() => journal.upsert(state.sessions[1], 1));
// Exercise the real page module with a compact DOM and two sessions for one topic.
let init;
const control = dataset => ({ dataset, value: "", addEventListener(name, fn) { this[name] = fn; }, setAttribute() {} });
const buttons = ["time", "topics", "ties", "plans"].map(view => control({ view }));
const controls = { input: control(), "#kc-entity": control(), "#kc-status": control() };
const results = { isConnected: true };
const nodes = {
  "kc-summary": {}, "kc-results": results,
  "kc-tools": { querySelectorAll: () => buttons, querySelector: key => controls[key] }
};
globalThis.document = { getElementById: key => nodes[key] };
globalThis.location = { hash: "" };
window.CriptaApp = {
  auth: window.CriptaDiscordAuth, campaigns: { currentId: () => campaignId },
  api: { get: async () => ({ campaignId, data: [closure, first], permissions: { canEdit: true } }) },
  urls: { site: path => path },
  utils: { escapeHtml: String, normalizeText: value => value.toLowerCase() },
  onPageReady: (_, callback) => { init = callback; }
};
await import("../assets/js/pages/cronache.js");
await init();
assert.match(results.innerHTML, /managed-actor\.html\?profile=1/);
buttons[1].click();
assert.match(results.innerHTML, /Risolta/);
assert.match(results.innerHTML, /La chiave apre il portale/);
buttons[2].click();
controls["#kc-entity"].value = "Mira";
controls["#kc-entity"].change();
assert.match(results.innerHTML, /Ipotesi/);
buttons[3].click();
assert.match(results.innerHTML, /Ritrovo/);
console.log("Chronicle wiki OK • sessioni, permessi, SQL, versioni, annullamento, dossier, indagini, calendario");
