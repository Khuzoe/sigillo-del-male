import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildMap, chronological, connections, findNodes } from "../assets/js/shared/session-map.js";

const campaignId = "cripta-di-sangue";
let token = "", data = null, records = [], legacy = [];
globalThis.window = {
  CriptaApp: {
    auth: { getToken: () => token, verify: async () => token && { user: {} } },
    campaigns: { currentId: () => campaignId },
    api: {
      get: async (route, options) => {
        assert.equal(route, "api/session-journal");
        assert.equal(options.cache, false);
        return { campaignId, data, permissions: { canEdit: !!token } };
      }
    },
    chronicle: { read: async () => records },
    data: { json: async key => {
      assert.equal(key, "sessions.json");
      return { sessions: legacy };
    } }
  }
};
await import("../assets/js/shared/session-service.js");
const service = window.CriptaSessions;
async function load() {
  const result = await service.load({ playerView: true, force: true });
  assert.equal(result.canEdit, false);
  assert.equal(result.needsBootstrap, false);
  return chronological(result.sessions);
}
const get = (graph, name) => [...graph.nodes.values()].find(node => node.name === name);
const edge = (from, to) => connections(from).find(entry => entry.target === to);

const manual = {
  id: "session-8-abc", number: 8, date: "2026-03-10", status: "published", visibility: "public",
  title: "Alla locanda", dmNotes: "Segreto del DM", summary: "Segreto superato",
  events: [
    { title: "Il cancello", text: "Parlate con Mira e Ga’Run di un passaggio sotterraneo.", visibility: "public" },
    { title: "Il guado", text: "Attraversate il fiume con Fiamma." },
    { title: "Segreto della locanda", text: "Segreto nella scena", visibility: "dm" }
  ],
  links: {
    players: [{ id: "p", name: "Ga'Run" }],
    npcs: [{ id: "m", name: "Mira" }, { id: "f", name: "Fiamma" }, { id: "s", name: "Segreto", hidden: true }],
    items: [{ id: "i", name: "Spada corta" }],
    locations: [{ id: "l", name: "La locanda" }],
    missions: [{ id: "q", name: "Ritrovare il fabbro" }]
  },
  loot: ["Spada corta"], consequences: ["Il ponte è crollato."], levelUp: "6", skillPoint: true
};
const restricted = { ...manual, id: "session-9", number: 9, date: "2026-04-04", visibility: "players", title: "La torre",
  links: {}, events: [{ title: "La cima", text: "Vedete Orione e Mira." }] };
const excluded = [
  { status: "draft" }, { status: "archived" }, { status: "hidden" }, { visibility: "dm" },
  { visibility: "unknown" }, { hidden: true }
].map((fields, i) => ({ ...manual, id: "skip" + i, title: "Segreto " + i, ...fields }));
data = [restricted, manual, ...excluded];
assert.deepEqual((await load()).map(row => row.title), [manual.title]);
token = "editor";
const sessions = await load();
assert.deepEqual(sessions.map(row => row.title), [manual.title, restricted.title]);
assert.doesNotMatch(JSON.stringify(sessions), /Segreto/);
assert.equal((await service.load()).sessions[1].dmNotes, manual.dmNotes);
assert.equal(service.anchor(sessions[0]), "session-8");
const first = buildMap(sessions.slice(0, 1));
assert.equal(findNodes(first, "Orione").length, 0);
const graph = buildMap(sessions);
assert.equal(get(graph, "Mira").chapters.size, 2);
assert.equal(get(graph, "Orione").type, "mention");
assert.equal(get(graph, "Ga'Run").type, "player");
assert.equal(findNodes(graph, "garun")[0].node.name, "Ga'Run");
assert.equal(edge(get(graph, "Mira"), get(graph, "Ga'Run")).passages.length, 1);
assert.equal(edge(get(graph, "Mira"), get(graph, "Fiamma")), undefined);
assert.equal(edge(get(graph, "Mira"), graph.chapters[0]).linked, true);
assert.equal(edge(get(graph, "Mira"), graph.chapters[1]).linked, false);
assert.equal(edge(graph.chapters[0], get(graph, "Ritrovare il fabbro")).linked, true);
assert.equal(get(graph, "La locanda").type, "location");
assert.equal(findNodes(graph, "spada", "item").length, 1);
assert.equal(findNodes(graph, "sotterraneo")[0].excerpt.label, "Il cancello");
assert.equal(findNodes(graph, "ponte e crollato")[0].node.name, "Alla locanda");
assert.equal(findNodes(graph, "livello 6")[0].excerpt.label, "Esperienza e progressi");
assert.equal(findNodes(graph, "segreto").length, 0);

// No fallback to a stale summary after the API redacts every private event.
data = [{ ...manual, events: [] }, { ...restricted, events: [manual.events[2]] }];
assert.ok((await load()).every(entry => !entry.events.length && !entry.summary));
assert.equal((await service.load()).sessions[0].events.length, 0);
data = [{ ...manual, links: { npcs: [{ id: "one", name: "Mira" }, { id: "two", name: "Mira" }] } }];
const homonyms = findNodes(buildMap(await load()), "Mira", "npc");
assert.equal(homonyms.length, 2);
assert.ok(homonyms.every(({ node }) => !node.passages.length));

const record = {
  id: "chronicle-0123456789abcdef01234567", campaignId, revision: 1, playedOn: "2026-05-01",
  title: "Il ritorno", party: ["Ga'Run"], resume: { where: "La torre", situation: "Al tramonto" },
  links: [{ id: "m", type: "npc", name: "Mira", aliases: ["La custode"] }],
  scenes: [{ id: "s1", title: "Il varco", text: "La custode è tornata.", present: ["La custode"], mentioned: ["Fiamma"] }],
  threads: [
    { kind: "hypothesis", by: "Ga'Run", about: ["La custode"], topic: "Il portale", status: "open", text: "Forse si apre domani." },
    { kind: "resolution", by: "Mira", about: [], topic: "il   Portale", status: "resolved", text: "Si apre al tramonto." }
  ],
  deadlines: [{ title: "Ritrovo", when: "Domani", time: "15:00", text: "Alle mura" }]
};
records = [record, record, { ...record, id: "other", campaignId: "mago-folle" }];
data = [manual];
const withChronicle = buildMap(await load());
assert.equal(withChronicle.chapters.length, 2);
assert.equal(withChronicle.chapters[1].anchor, record.id);
assert.equal(get(withChronicle, "Mira").chapters.size, 2);
assert.equal(get(withChronicle, "Il portale").status, "resolved");
assert.equal(get(withChronicle, "Il portale").passages.length, 2);
assert.match(get(withChronicle, "Il portale").passages[0].label, /Ipotesi/);
assert.equal(get(withChronicle, "Ritrovo").type, "deadline");
assert.equal(edge(get(withChronicle, "Il portale"), get(withChronicle, "Mira")).passages.length, 2);
records = [];
assert.equal(get(buildMap(await load()), "Il portale"), undefined);
data = [];
assert.equal((await load()).length, 0);

// Run the historical diary through the same loading path as an anonymous visitor.
data = null;
token = "";
legacy = JSON.parse(await readFile(new URL("../campaigns/cripta-di-sangue/data/sessions.json", import.meta.url), "utf8")).sessions;
legacy = [...legacy, restricted, ...excluded];
const historical = buildMap(await load());
assert.ok(historical.chapters.length >= 31);
assert.ok(get(historical, "Zara Klaren").chapters.size >= 4);
assert.ok(get(historical, "Nino Olegna").chapters.size >= 2);
assert.equal(get(historical, "La torre"), undefined);
assert.equal(findNodes(historical, "Segreto della locanda").length, 0);
console.log("Mappa dei legami OK · permessi, riferimenti, cronache, ritiro e diario storico");
