// The graph is rebuilt from the selected slice of the reader's journal.
// Never consult the DM directory or use names from a later chapter to resolve a mention.
import { kinds } from "./chronicle.js";

const normalize = text => String(text ?? "").trim().replace(/\s+/g, " ").replace(/[’‘]/g, "'").toLocaleLowerCase("it");
export const searchKey = text => normalize(text).normalize("NFD").replace(/\p{M}/gu, "").replace(/['-]/g, "");

export function chronological(sessions) {
  return sessions.filter(entry => entry.status === "published" && ["public", "players"].includes(entry.visibility))
    .sort((a, b) => a.date.localeCompare(b.date) || Number(!!a.chronicle) - Number(!!b.chronicle)
      || a.number - b.number || (a.chronicle?.updatedAt || "").localeCompare(b.chronicle?.updatedAt || ""));
}

// Look for capitalised names within sentences, including compounds such as
// "Nino Olegna" and "Vergine di Ferro". These are suggestions, never identities.
const properName = /(?<![\p{L}\d])\p{Lu}[\p{L}\p{M}]*(?:['’-]\p{L}+)*(?:\s+(?:(?:di|del|della|degli|delle|dei)\s+)?\p{Lu}[\p{L}\p{M}]*(?:['’-]\p{L}+)*)*/gu;
const ignored = /^(?:Il|La|Le|Lo|Gli|Un|Una|Uno|Voi|Non|Note|Quello|Poi|Questo|Questa|Da|Nel|Nella|Per|In|Di|Se|Al|Ad|Ma|I|A|E|O|Lì|Sotto|Sopra|Metà|Fatti|Vero)$/u;

function candidates(text) {
  const names = [];
  for (const match of text.matchAll(properName)) {
    let name = match[0];
    const start = !match.index || /[.!?:]\s*$/u.test(text.slice(0, match.index));
    // The first capital of a sentence is not sufficient evidence for a new name.
    if (start || ignored.test(name.split(" ")[0])) {
      const rest = name.replace(/^\S+\s+(?=\p{Lu})/u, "");
      if (rest === name) continue;
      name = rest;
    }
    if (!ignored.test(name) && name.length <= 120 && text[match.index + match[0].length] !== "-") names.push(name);
  }
  return names;
}

function referenceId(ref) {
  const id = ref.worldId && ref.actorId ? [ref.worldId, ref.actorId] : [normalize(ref.id)];
  return ref.type + ":" + JSON.stringify(id);
}

export function buildMap(sessions, { referencesOnly = false } = {}) {
  const nodes = new Map();
  const dictionary = new Map();
  const chapters = [];
  function node(id, type, name) {
    if (!nodes.has(id)) nodes.set(id, { id, type, name, passages: [], chapters: new Set(), aliases: new Set() });
    return nodes.get(id);
  }
  function register(name, target) {
    const key = normalize(name);
    if (!key) return;
    if (!dictionary.has(key)) dictionary.set(key, new Set());
    dictionary.get(key).add(target);
    target.aliases.add(key);
  }
  function resolve(name) {
    const matches = dictionary.get(normalize(name));
    return matches?.size === 1 ? matches.values().next().value : null;
  }
  function named(type, name) {
    return node(type + ":name:" + normalize(name), type, name);
  }
  function mention(name) {
    return resolve(name) || (referencesOnly ? null : named("mention", name));
  }

  for (const session of sessions) {
    const chapter = node("session:" + session.id, "session", session.title);
    chapter.number = session.number;
    chapter.date = session.dateLabel;
    chapter.gameDate = session.chronicle?.gameDate;
    chapter.anchor = session.chronicle ? session.id : "session-" + session.number;
    chapter.chapters.add(chapter);
    chapter.links = new Set();
    chapters.push(chapter);
    const refs = session.chronicle
      ? [...session.chronicle.links, ...(session.chronicle.relationships?.entities || [])]
      : session.legami
        ? [...session.legami.links, ...session.legami.relationships.entities]
        : [...session.participants, ...Object.values(session.links).flat()];
    for (const ref of refs) {
      if (!ref.name || !["player", "npc", "location", "item", "mission"].includes(ref.type)) continue;
      const entity = node(referenceId(ref), ref.type, ref.name);
      entity.reference = ref;
      register(ref.name, entity);
      for (const alias of ref.aliases || []) register(alias, entity);
      chapter.links.add(entity);
      entity.chapters.add(chapter);
    }
  }

  // First names can suggest a mention only if they are unambiguous. Never
  // collapse two different linked records, even with identical display names.
  for (const entity of nodes.values()) {
    if (entity.type !== "player" && entity.type !== "npc") continue;
    const first = entity.name.replace(/^(Sir|Lady|Dama|Ser)\s+/iu, "").split(/\s/)[0];
    if (first.length >= 3 || first === "X") register(first, entity);
  }

  // Party members without a sheet are still identified as players by Chronicle.
  for (const [index, session] of sessions.entries()) {
    for (const name of session.chronicle?.party || []) {
      const current = resolve(name);
      const player = current?.type === "player" ? current : named("player", name);
      register(name, player);
      chapters[index].links.add(player);
      player.chapters.add(chapters[index]);
    }
  }

  const passages = [];
  for (const [index, session] of sessions.entries()) {
    const chapter = chapters[index];
    const record = session.chronicle;
    const scenes = new Map((record?.scenes || []).map(scene => [scene.id, scene]));
    function add(label, text, related = [], title = "") {
      if (!text && !title && !related.length) return;
      const passage = { chapter, label, title, text, members: new Set([chapter, ...related.filter(Boolean)]) };
      passages.push(passage);
      chapter.passages.push(passage);
    }
    if (session.teaser) add("In breve", session.teaser);
    for (const event of session.events) {
      if (event.visibility !== "public") continue;
      const scene = scenes.get(event.id);
      const related = scene ? [...scene.present, ...scene.mentioned].map(mention) : [];
      const generic = /^(?:In breve|Capitolo \d+|Momento \d+|Evento|Decisione|Incontro|Scoperta|Conseguenza)$/i.test(event.title);
      if (!generic) related.push(node(chapter.id + ":event:" + event.id, "event", event.title));
      add(event.title, event.text, related, generic ? "" : event.title);
    }
    for (const text of session.loot) {
      const item = resolve(text);
      add("Bottino e ricompense", text, [item?.type === "item" ? item : named("item", text)]);
    }
    for (const text of session.consequences) add(record ? "Da dove ripartiamo" : "Conseguenza", text);
    if (!record && !referencesOnly) {
      const { total, each, bonus } = session.xp;
      const rewards = [
        total && total.toLocaleString("it") + " XP", each && each.toLocaleString("it") + " a testa",
        ...bonus.map(row => row.name + " +" + row.amount), session.levelUp && "Livello " + session.levelUp,
        session.skillPoint && "+1 punto abilità"
      ].filter(Boolean);
      if (rewards.length) chapter.passages.push({
        chapter, label: "Esperienza e progressi", text: rewards.join(" · "), members: new Set([chapter])
      });
    }
    for (const thread of record?.threads || []) {
      const related = [thread.by, ...thread.about].filter(Boolean).map(mention);
      if (thread.topic) {
        const linked = referencesOnly && resolve(thread.topic);
        const topic = linked?.type === "mission" ? linked : named("topic", thread.topic);
        if (thread.status) topic.status = thread.status;
        related.push(topic);
      }
      add([kinds[thread.kind], thread.by, thread.topic].filter(Boolean).join(" · "), thread.text, related);
    }
    for (const [i, deadline] of (record?.deadlines || []).entries()) {
      const offset = deadline.dayOffset;
      const when = deadline.when || (offset == null ? "" : offset === 0 ? "In giornata" :
        offset === 1 ? "Il giorno dopo" : "Dopo " + offset + " giorni");
      const due = [when, deadline.time, deadline.text].filter(Boolean).join(" · ");
      add("Scadenza · " + deadline.title, due, [node(chapter.id + ":due:" + i, "deadline", deadline.title)], deadline.title);
    }
  }

  // Expand the vocabulary using only the actual narrative, not template labels.
  for (const passage of referencesOnly ? [] : passages) {
    for (const name of candidates(passage.text)) {
      if (!dictionary.has(normalize(name))) register(name, named("mention", name));
    }
    for (const entity of passage.members) {
      if (entity.type === "mention" && !dictionary.has(normalize(entity.name))) register(entity.name, entity);
    }
  }

  // Match whole words, longest name first. Token matching avoids one large
  // user-controlled regular expression and handles both kinds of apostrophe.
  const words = text => text.replace(/[’‘]/g, "'").match(/[\p{L}\p{M}\d]+(?:['-][\p{L}\p{M}\d]+)*/gu) || [];
  const byFirst = new Map();
  for (const [key, matches] of dictionary) {
    if (matches.size !== 1) continue;
    const tokens = words(key);
    if (!tokens.length) continue;
    if (!byFirst.has(tokens[0])) byFirst.set(tokens[0], []);
    byFirst.get(tokens[0]).push({ tokens, entity: resolve(key) });
  }
  for (const group of byFirst.values()) group.sort((a, b) => b.tokens.length - a.tokens.length);
  for (const passage of passages) {
    const original = words(passage.title + " " + passage.text);
    const tokens = original.map(normalize);
    for (let i = 0; i < tokens.length; i++) {
      const match = byFirst.get(tokens[i])?.find(row =>
        (row.entity.type !== "mention" || /^\p{Lu}/u.test(original[i])) &&
        row.tokens.every((token, j) => token === tokens[i + j]));
      if (!match) continue;
      passage.members.add(match.entity);
      // A compound mention can itself contain a linked name (Teatro di Zara).
      if (match.entity.type !== "mention") i += match.tokens.length - 1;
    }
    for (const entity of passage.members) {
      if (entity === passage.chapter) continue;
      entity.chapters.add(passage.chapter);
      entity.passages.push(passage);
    }
  }
  for (const entity of nodes.values()) {
    if (!entity.chapters.size) nodes.delete(entity.id);
    entity.search = searchKey([entity.name, ...entity.aliases, entity.date, entity.gameDate,
      entity.number && "Sessione " + entity.number].filter(Boolean).join(" "));
  }
  return { nodes, chapters };
}

// Materialise only the selected neighbourhood. A passage with many names
// takes linear space, and two names in unrelated scenes never create an edge.
export function connections(center) {
  const edges = new Map();
  function connect(target, passage, linked = false) {
    if (center === target) return;
    if (!edges.has(target)) edges.set(target, { target, linked: false, passages: [] });
    const edge = edges.get(target);
    if (linked) edge.linked = true;
    if (passage) edge.passages.push(passage);
  }
  if (center.type === "session") {
    for (const target of center.links) connect(target, null, true);
  } else {
    for (const chapter of center.chapters) connect(chapter, null, chapter.links.has(center));
  }
  for (const passage of center.passages) {
    for (const member of passage.members) connect(member, passage);
  }
  return [...edges.values()].sort((a, b) =>
    Number(b.linked) - Number(a.linked) || b.passages.length - a.passages.length ||
    b.target.chapters.size - a.target.chapters.size || a.target.name.localeCompare(b.target.name, "it"));
}

export function findNodes(graph, query, type = "") {
  const needle = searchKey(query);
  const hits = [];
  for (const node of graph.nodes.values()) {
    if (type && node.type !== type) continue;
    const direct = node.search.includes(needle);
    const excerpt = !direct && node.type === "session" &&
      node.passages.find(p => searchKey(p.label + " " + p.text).includes(needle));
    if (direct || excerpt) hits.push({ node, excerpt });
  }
  return hits.sort((a, b) => Number(!!a.excerpt) - Number(!!b.excerpt) ||
    b.node.chapters.size - a.node.chapters.size || a.node.name.localeCompare(b.node.name, "it", { numeric: true }));
}
