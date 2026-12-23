import { buildMap, searchKey } from "./session-map.js?v=20261223-mappa2";
import { keyFor, referenceKey } from "./relationship-catalog.js?v=20261223-mappa2";

const compare = (a, b) => b.priority - a.priority || b.order - a.order || a.rank - b.rank;
const visibleTypes = new Set(["player", "npc", "mission", "item", "location"]);

// Never apply an overlay to a local fallback, a different revision or a
// chapter whose evidence isn't in this reader's copy of the journal.
export function withJournalRelationships(journal, register, campaign) {
  if (journal.source !== "kv" || register?.campaignId !== campaign || register.relationshipsVersion !== 1)
    return journal.sessions;
  const entries = new Map(register.data.map(e => [e.id, e]));
  return journal.sessions.map(s => {
    const entry = entries.get(s.id);
    if (s.chronicle || !entry || entry.expectedRevision !== s.revision ||
        !entry.relationships.changes.every(r => s.events.some(e => e.id === r.ref && e.visibility !== "dm"))) return s;
    return { ...s, legami: { ...entry, scenes: s.events } };
  });
}

// Rebuild only from the selected, reader-visible prefix. A present-day roster or
// mission is not evidence that an assignment was known several sessions ago.
export function buildRelationships(sessions, catalog, { historic = false } = {}) {
  const { chapters, nodes: index } = buildMap(sessions, { referencesOnly: true });
  const cards = new Map(catalog.cards.map(card => [card.key, card]));
  const aliases = new Map(catalog.aliases);
  const resolve = key => aliases.has(key) ? aliases.get(key) : key;
  const nodes = new Map(), latest = new Map(), preferred = new Map();
  function add(data) {
    if (!nodes.has(data.key)) nodes.set(data.key, {
      ...data, names: new Set([data.name, ...data.aliases || []]), edges: [], history: [], passages: [], chapters: []
    });
    return nodes.get(data.key);
  }
  if (!historic) for (const card of cards.values()) if (!card.former) add(card);
  for (const entry of index.values()) {
    const ref = entry.reference;
    if (!ref || !visibleTypes.has(ref.type)) continue;
    const key = resolve(referenceKey(ref));
    if (!key) continue;
    const card = cards.get(key);
    // A mission may have been withdrawn or restricted after publication.
    if (ref.type === "mission" && !card) continue;
    if (card?.actor && ref.actorId && ref.worldId && card.actor !== (ref.worldId + ":" + ref.actorId).toLowerCase()) continue;
    const node = add({ key, type: ref.type, name: ref.name, image: card?.image, portrait: card?.portrait, url: card?.url });
    for (const name of [ref.name, ...entry.aliases]) node.names.add(name);
    node.chapters.push(...entry.chapters);
    node.passages.push(...entry.passages);
  }
  let rank = 0;
  function connect(change, source, order, local) {
    const from = nodes.get(resolve(local?.get(change.from) || change.from));
    const to = nodes.get(resolve(local?.get(change.to) || change.to));
    if (!from || !to || from === to) return;
    const id = change.id ? "story:" + change.id : JSON.stringify([from.key, to.key, change.verb]);
    const edge = { ...change, id, order, rank: rank++, from, to, source, status: change.status || "active" };
    const previous = latest.get(id);
    // Replace a relation in place; keep the older evidence available in History.
    if (previous) previous.superseded = true;
    latest.set(id, edge);
    from.history.push(edge);
    to.history.push(edge);
  }
  sessions.forEach((session, order) => {
    const record = session.chronicle || session.legami, plan = record?.relationships;
    if (!plan) return;
    const local = new Map([...record.links, ...plan.entities || []].map(ref => [ref.type + ":" + ref.id, referenceKey(ref)]));
    if (session.legami) for (const ref of record.links) {
      const card = nodes.get(resolve(referenceKey(ref)));
      if (card) card.name = ref.name;
    }
    for (const frame of plan.portraits || []) {
      const card = nodes.get(resolve(local.get(frame.key)));
      if (card?.portrait) card.frame = frame;
    }
    if (plan.focus) preferred.set(chapters[order].anchor, resolve(local.get(plan.focus)));
    for (const change of plan.changes) {
      const i = record.scenes.findIndex(s => s.id === change.ref);
      const scene = record.scenes[i];
      if (!scene && change.ref !== "resume") continue;
      const title = session.legami
        ? (/^(In breve|Capitolo [0-9]+)$/.test(scene.title) ? "Passaggio " + (i + 1) : scene.title)
        : scene ? "Scena " + (i + 1) + " · " + scene.title : "Da dove ripartiamo";
      const source = { chapter: chapters[order], title, text: scene?.text || record.resume?.situation };
      connect(change, source, order, local);
    }
  });
  const pair = e => JSON.stringify([e.from.key, e.to.key, searchKey(e.verb)]);
  const authored = new Set([...latest.values()].map(pair));
  const documentedItems = new Set([...latest.values()].flatMap(e =>
    [e.from, e.to].filter(n => n.type === "item").map(n => n.key)));
  if (!historic) {
    for (const fact of catalog.facts) {
      const from = nodes.get(resolve(fact.from)), to = nodes.get(resolve(fact.to));
      if (!from || !to || authored.has(pair({ from, to, verb: fact.verb }))) continue;
      if (fact.verb === "possiede" && documentedItems.has(to.key)) continue;
      connect(fact, fact.source, -1);
    }
  }
  const active = new Map();
  for (const edge of latest.values()) {
    if (edge.status === "resolved" || edge.status === "temporary" && edge.order !== sessions.length - 1) continue;
    active.set(pair(edge), edge);
  }
  for (const edge of active.values()) {
    edge.from.edges.push(edge);
    edge.to.edges.push(edge);
  }
  for (const node of nodes.values()) {
    node.edges.sort(compare);
    node.history.reverse();
    node.search = searchKey([...node.names].join(" "));
  }
  function defaultNode(anchor = chapters.at(-1)?.anchor) {
    const focus = nodes.get(preferred.get(anchor));
    if (focus?.edges.length) return focus;
    const rows = [...nodes.values()];
    const relevant = rows.filter(node => node.chapters.some(c => c.anchor === anchor));
    const best = list => list.slice().sort((a, b) => b.edges.length - a.edges.length ||
      b.chapters.length - a.chapters.length || a.name.localeCompare(b.name, "it"))[0];
    const suggested = best(relevant);
    if (suggested?.edges.length || (suggested && anchor !== chapters.at(-1)?.anchor)) return suggested;
    return best(rows);
  }
  // Keep the index focused on reviewed sessions. A direct search or a link
  // from a dossier can still reach other relationships in the current wiki.
  const all = [...nodes.values()];
  const indexNodes = all.filter(n => authored.size ? n.chapters.length : n.history.length || n.chapters.length);
  return { nodes, resolve, chapters, defaultNode, indexNodes: indexNodes.length ? indexNodes : all };
}

export function searchRelationships(graph, query, type = "") {
  const term = searchKey(query);
  const pool = term ? [...graph.nodes.values()] : graph.indexNodes;
  return pool.filter(n => (!type || n.type === type) && n.search.includes(term))
    .sort((a,b) => Number(b.search.startsWith(term)) - Number(a.search.startsWith(term)) ||
      b.edges.length - a.edges.length || a.name.localeCompare(b.name, "it"));
}

// The visual boundary is four branches, even with many more available in
// the list. Collapse a mission's assignees only on that side of the relation.
export function branches(center) {
  const rows = [], seen = new Set();
  for (const edge of center.edges) {
    const target = edge.from === center ? edge.to : edge.from;
    if (seen.has(target.key)) continue;
    seen.add(target.key);
    if (center.type === "mission" && edge.role === "party") {
      const group = rows.find(row => row.edge.role === "party");
      if (group) {
        group.members.push(target);
        continue;
      }
    }
    rows.push({ edge, target, members: [target], outgoing: edge.from === center });
  }
  return rows;
}
