import assert from "node:assert/strict";
import { handleJournalRelationships, mergeJournalRelationships } from "../workers/main-worker/src/journal-relationships.js";
import { withJournalRelationships, buildRelationships } from "../assets/js/shared/relationships.js";
const campaignId = "cripta-di-sangue";
const session = { id: "session-1", revision: 1, number: 1, status: "published", visibility: "public",
  title: "Inizio", dateLabel: "01/01/2026", teaser: "", consequences: [], loot: [], links: {}, participants: [],
  events: [{ id: "e", text: "Il corvo tiene la chiave.", title: "In breve", visibility: "public" },
    { id: "segreto", text: "riservato", visibility: "dm" }] };
const change = { id: "corvo", from: "npc:a", to: "item:story-chiave", verb: "tiene", note: "È sua.",
  status: "active", basis: "fact", priority: 2, ref: "e" };
const entry = { id: session.id, expectedRevision: 1, visibility: "public",
  links: [{ type: "npc", id: "a", name: "Corvo", accountId: "riservato" }],
  relationships: { focus: "npc:a", changes: [change], entities: [{ id: "story-chiave", type: "item", name: "Chiave" }] } };
const merge = (rows, sessions = [session], current = []) => mergeJournalRelationships(current, rows, sessions, campaignId);
assert.throws(() => merge([entry, entry]));
assert.throws(() => merge([{ ...entry, expectedRevision: 2 }]));
assert.throws(() => merge([{ ...entry, links: [{ ...entry.links[0], campaignId: "mago-folle" }] }]));
assert.throws(() => merge([entry], [{ ...session, status: "draft" }]));
assert.throws(() => merge([entry], [{ ...session, visibility: "players" }]));
for (const edit of [{ ref: "segreto" }, { ref: "missing" }, { to: "npc:b" }, { to: change.from, from: change.to }]) {
  assert.throws(() => merge([{ ...entry, relationships: { ...entry.relationships, changes: [{ ...change, ...edit }] } }],
    [session], merge([entry])));
}
const store = new Map(), sessions = [session];
const env = { SIGILLO_KV: { get: k => store.get(k), put: (k, v) => store.set(k, v) } };
const services = { journal: () => sessions, isAuthenticatedGlobalAdmin: u => u === "admin",
  requireUser: r => r.headers.get("user") || new Response("", { status: 401 }),
  getOptionalAuthenticatedUser: r => r.headers.get("user"), isAuthenticatedCampaignContentEditor: () => true };
const post = { campaignId, entries: [entry], expectedVersion: 0 };
async function api(status, user, body, extra = "") {
  const request = new Request("https://wiki.test/api/session-journal/relationships?campaign=" + campaignId + extra,
    { method: body ? "POST" : "GET", headers: user ? { user } : {}, body: JSON.stringify(body) });
  const result = await handleJournalRelationships(request, campaignId, env, {}, services);
  assert.equal(result.status, status);
  if (status === 200) return result.json();
}
await api(401, null, post);
await api(403, "editor", post);
await api(400, "admin", post, "&campaign=mago-folle");
await api(400, "admin", { ...post, campaignId: "mago-folle" });
assert.equal(store.size, 0);
assert.equal((await api(200, "admin", post)).version, 1);
assert.equal(store.size, 1);
assert.ok(![...store.values()][0].includes("riservato"));
await api(409, "admin", post);
const register = await api(200);
assert.equal(register.data.length, 1);
assert.equal(register.version, undefined);
const journal = { source: "kv", sessions: [{ ...session, events: session.events.slice(0, 1) }] };
const result = withJournalRelationships(journal, register, campaignId);
assert.equal(withJournalRelationships(journal, register, "mago-folle")[0].legami, undefined);
assert.equal(withJournalRelationships({ ...journal, source: "legacy" }, register, campaignId)[0].legami, undefined);
assert.equal(withJournalRelationships({ ...journal, sessions: [{ ...session, revision: 2 }] }, register, campaignId)[0].legami, undefined);
const graph = buildRelationships(result, { cards: [], facts: [], aliases: [] });
assert.equal(graph.defaultNode().edges[0].source.title, "Passaggio 1");
assert.equal(graph.defaultNode().edges[0].source.text, session.events[0].text);
for (const edit of [{ revision: 2 }, { status: "draft" }, { visibility: "dm" }, { events: [] }]) {
  sessions[0] = { ...session, ...edit };
  assert.equal((await api(200)).data.length, 0);
  assert.equal((await api(200, "admin")).stale.length, 1);
}
sessions[0] = session;
await api(200, "admin", { ...post, expectedVersion: 1, entries: [{ ...entry, visibility: "players" }] });
assert.equal((await api(200)).data.length, 0);
assert.equal((await api(200, "editor")).data.length, 1);
await api(200, "admin", { ...post, expectedVersion: 2, entries: [{ id: session.id, expectedRevision: 1, remove: true }] });
assert.equal((await api(200, "admin")).data.length, 0);
console.log("Legami storici OK · autorizzazione, provenienza, visibilità, ritiro, revisioni e separazione delle campagne");
