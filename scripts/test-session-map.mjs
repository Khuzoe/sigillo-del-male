import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { buildMap, chronological, connections, findNodes } from "../assets/js/shared/session-map.js";
import { projectCatalog, referenceKey } from "../assets/js/shared/relationship-catalog.js";
import { buildRelationships, branches, searchRelationships } from "../assets/js/shared/relationships.js";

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

// The narrative map keeps passages for context, never for inferring edges.
const input = {
  actors: [
    { id: "w:m", name: "Mira", actorId: "m", worldId: "w", media: { avatar: { path: "media/mira.webp" } },
      permissions: { canReadProfile: true }, profile: { visibility: { state: "public" }, blocks: ["Riservato"] } },
    { id: "w:s", name: "Riservato", actorId: "s", worldId: "w",
      permissions: { canReadProfile: false }, profile: { visibility: { state: "public" } } },
    { id: "w:c", name: "Fiamma", actorId: "c", worldId: "w", ownerCharacterId: "p", relationshipType: "companion",
      permissions: { canReadProfile: true }, profile: { visibility: { state: "players" } } }
  ],
  players: [{ id: "p", name: "Ga’Run" }, { id: "z", name: "Ali" }],
  items: [{ id: "key", name: "Chiave", owner: "Ga’Run" }, { id: "hid", name: "Riservato", hidden: true },
    { id: "other", name: "Riservato", campaignId: "mago-folle" }],
  locations: [{ id: "room", name: "Sala", parentId: "tower" }, { id: "tower", name: "Torre" }],
  missions: [
    { id: "q", title: "Il portale", status: "active", visibility: "players", dmNotes: "Riservato",
      assigneeRefs: [{ id: "p", type: "player" }, { id: "z", type: "player" }] },
    ...["dm", "private", "invalid"].map(visibility => ({ id: visibility, title: "Riservato", visibility, status: "active" }))
  ]
};
const directory = projectCatalog(input, campaignId, true);
assert.doesNotMatch(JSON.stringify(directory), /Riservato/);
assert.doesNotMatch(JSON.stringify(projectCatalog(input, campaignId, false)), /Il portale|Fiamma/);
const assignment = buildRelationships([], directory);
const family = buildRelationships([], projectCatalog({ legacy: [
  { id: "ada", name: "Ada", relationships: [{ id: "lin", description: "Madre" }, { id: "n", description: "vicino?" }] },
  { id: "lin", name: "Lin" }, { id: "n", name: "N" }
] }, campaignId, false));
assert.equal(family.nodes.get("npc:ada").edges[0].from.name, "Lin");
assert.equal(family.nodes.get("npc:n").edges.length, 0);
const quest = assignment.nodes.get("mission:q");
assert.equal(branches(quest).length, 1);
assert.equal(branches(quest)[0].members.length, 2);
assert.equal(assignment.nodes.get("npc:w:c").edges[0].to.key, "player:p");
assert.equal(assignment.nodes.get("item:key").edges[0].from.key, "player:p");
assert.equal(assignment.nodes.get("location:room").edges[0].to.name, "Torre");
assert.equal(referenceKey({ type: "npc", worldId: "w", actorId: "c", ownerCharacterId: "p" }), "npc:w:c");
const facts = [
  { id: "mira-key", from: "npc:mira", to: "item:story-key", verb: "custodisce", ref: "s1", status: "active", priority: 3 },
  { id: "mira-q", from: "npc:mira", to: "mission:q", verb: "dà un indizio su", ref: "s1", status: "temporary", priority: 2 }
];
const entry = { ...record, links: [{ type: "npc", id: "mira", name: "Mira", actorId: "m", worldId: "w", aliases: ["La custode"] },
  { type: "mission", id: "q", name: "Il portale" }], relationships: { focus: "npc:mira",
    entities: [{ id: "story-key", name: "Chiave della torre", type: "item" }], changes: facts } };
token = "player";
data = [];
records = [entry];
const firstPeriod = await load();
const initial = buildRelationships(firstPeriod, directory);
assert.equal(initial.defaultNode().key, "npc:w:m");
assert.equal(initial.defaultNode().image, "media/mira.webp");
assert.equal(initial.defaultNode().edges.length, 2);
assert.equal(searchRelationships(initial, "La custode").length, 1);
assert.ok(!searchRelationships(initial, "").some(n => n.key === "location:tower"));
assert.equal(searchRelationships(initial, "Torre")[0].key, "location:tower");
assert.equal(searchRelationships(initial, "Il portale", "mission").length, 1);
assert.equal(searchRelationships(initial, "Il gruppo").length, 0);
assert.equal(initial.nodes.get("mission:q").passages.filter(p=>p.text.includes("domani")).length, 1);
assert.equal(initial.nodes.get("npc:w:c").edges.length, 1); // co-presence in the scene does not create an edge
const past = buildRelationships(firstPeriod, directory, { historic: true });
assert.equal(past.nodes.has("location:tower"), false);
assert.equal(past.nodes.get("mission:q").edges.length, 1);
records.push({ ...entry, id: "chronicle-0123456789abcdef01234568", playedOn: "2026-06-02",
  relationships: { ...entry.relationships, changes: [{ ...facts[0], verb: "consegna", status: "resolved" }] } });
const later = buildRelationships(await load(), directory);
assert.equal(later.nodes.get("npc:w:m").edges.length, 0);
assert.equal(later.nodes.get("npc:w:m").history.length, 3);
assert.equal(later.nodes.get("npc:w:m").history[0].status, "resolved");
records.pop();
assert.equal(buildRelationships(await load(), directory).nodes.get("npc:w:m").edges.length, 2);
const restrictedDirectory = projectCatalog({ ...input, missions: [] }, campaignId, true);
assert.ok(!buildRelationships(await load(), restrictedDirectory).nodes.has("mission:q"));
token = "";
assert.ok(!buildRelationships(await load(), projectCatalog(input, campaignId, false)).nodes.has("item:story-key"));
console.log("Legami narrativi OK · provenienza, gruppi, scadenza, storico, omonimi e accesso");

const former = projectCatalog({ players: [
  { id: "p", name: "Viandante", isActive: false, images: { portrait: "media/players/p.webp" } }
] }, campaignId, false);
assert.equal(former.cards[0].image, "assets/img/players/p.webp");
assert.equal(buildRelationships([], former).nodes.size, 0);
const pastPlayer = { ...firstPeriod[0], chronicle: null, participants: [{ id: "p", type: "player", name: "Viandante" }] };
assert.equal(buildRelationships([pastPlayer], former).nodes.get("player:p").image, former.cards[0].image);

// Keep an already-open SPA tab from pairing an old 96-node renderer with
// the new, content-sized board after a release.
const source = path => readFile(new URL("../" + path, import.meta.url), "utf8");
const html = await source("pages/legami.html");
const scriptEntry = html.match(/data-page-entry="([^"]+)"/)[1];
assert.ok(html.includes('src="../assets/js/pages/' + scriptEntry + '"'));
assert.ok(html.includes('src="../assets/js/shared/page-version.js"'));
const version = new URLSearchParams(scriptEntry.split("?")[1]).get("v");
assert.ok(version && html.includes("legami.css?v=" + version));
for (const path of ["assets/js/pages/legami.js", "assets/js/shared/relationships.js"]) {
  const refs = [...(await source(path)).matchAll(/(?:session-map(?:-view)?|relationships|relationship-catalog)\.js[^"]*/g)];
  assert.equal(refs.length, path.endsWith("legami.js") ? 4 : 2);
  for (const [ref] of refs) assert.ok(ref.endsWith("?v=" + version), ref);
}
const js = "https://example.org/wiki/assets/js/";
let navigated, reloads = 0, currentMain = { dataset: { pageEntry: scriptEntry } };
const scripts = [{ src: js + "pages/legami.js?v=previous" }];
runInNewContext(await source("assets/js/shared/page-version.js"), {
  URL, window: { location: { reload() { reloads++; } } },
  document: {
    currentScript: { src: js + "shared/page-version.js" }, scripts,
    querySelector: () => currentMain,
    addEventListener(event, callback) { assert.equal(event, "cripta:spa-ready"); navigated = callback; }
  }
});
assert.equal(reloads, 0);
navigated();
assert.equal(reloads, 1);
scripts[0].src = js + "pages/" + scriptEntry;
navigated();
currentMain = null;
navigated();
assert.equal(reloads, 1);
console.log("Navigazione Legami OK · aggiornamento tra versioni e rientro dal menu");
