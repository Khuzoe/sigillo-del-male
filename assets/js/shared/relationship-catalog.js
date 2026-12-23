// Read the same campaign indexes as the dossier pages. Never put full actor
// sheets, private blocks, account IDs or the editor's mission notes in the graph.
const list = value => Array.isArray(value) ? value : [];
const text = value => typeof value === "string" ? value.trim() : "";
const path = asset => text(asset?.path || asset?.src || asset?.url || asset);
const ident = value => String(value ?? "").trim().toLowerCase();
export const keyFor = (type, id) => type + ":" + ident(id);
const actorKey = ref => ref.worldId && ref.actorId ? ident(ref.worldId) + ":" + ident(ref.actorId) : "";

export function referenceKey(ref) {
  const type = ref.type === "companion" ? "npc" : ref.type;
  // Managed companions have their own identity, even when they share a player owner.
  const id = type === "player" && ref.ownerCharacterId || actorKey(ref) || ref.id;
  return id ? keyFor(type, id) : "";
}

export function sheetPath(ref) {
  const id = encodeURIComponent(ref.id);
  if (ref.type === "mission") return "missioni.html?mission=" + id;
  if (ref.type === "item") return "oggetti.html#" + id;
  if (ref.type === "location") return "locations/location.html?id=" + id;
  if (actorKey(ref)) return "characters/managed-actor.html?profile=1&world=" + encodeURIComponent(ref.worldId) +
    "&actor=" + encodeURIComponent(ref.actorId);
  return "characters/character.html?id=" + id + "&type=" + (ref.type === "player" ? "player" : "npc");
}

export function projectCatalog(input, campaignId, authenticated) {
  function visible(row, defaultState = "public") {
    const state = row?.visibility?.state ?? row?.visibility ?? defaultState;
    return row && (!row.campaignId || row.campaignId === campaignId) && !row.hidden && !row.archived &&
      !row.secret && row.lifecycle?.state !== "archived" &&
      !["hidden", "archived", "draft", "deleted", "dm", "private"].includes(row.status) &&
      (state === "public" || (authenticated && ["players", "assigned"].includes(state)));
  }
  const cards = new Map(), aliases = new Map(), facts = [];
  const alias = (from, to) => {
    if (from && from !== to) aliases.set(from, aliases.has(from) && aliases.get(from) !== to ? null : to);
  };
  function add(row, type, id = row.id, picture = "", portrait = false) {
    const name = text(row.name || row.title);
    if (!name || !id) return;
    const key = keyFor(type, id);
    const card = { key, type, name, image: path(picture), portrait, url: sheetPath({ ...row, type, id }),
      aliases: [], actor: actorKey(row) };
    cards.set(key, card);
    return card;
  }
  const retired = new Set(list(input.retired).map(ident));
  for (const row of list(input.players)) {
    if (!visible(row) || row.campaignRole === "dm" || row.accountId && row.id === row.accountId) continue;
    // The historical Cripta roster still points at media that have left
    // the active bucket. The original portraits are part of the wiki.
    const archived = row.isActive === false && campaignId === "cripta-di-sangue" &&
      /^[a-z0-9_-]+$/i.test(row.id) && row.images?.portrait === "media/players/" + row.id + ".webp";
    const card = add(row, "player", row.id, archived ? "assets/img/players/" + row.id + ".webp" :
      row.images?.avatar || row.avatar || row.image, true);
    if (card && row.isActive === false) card.former = true;
  }
  for (const row of list(input.legacy)) {
    if (!visible(row) || retired.has(ident(row.id))) continue;
    const npc = add(row, "npc", row.id, row.images?.avatar || row.images?.portrait || row.image, true);
    if (!npc) continue;
    for (const relative of list(row.relationships)) {
      // The legacy dossier describes the person it points to, not the author.
      // Free text stays in that dossier unless a reviewer confirms a direction.
      const familyRole = ident(relative?.description);
      if (!visible(relative) || !relative.id ||
          !/^(?:madre|padre|figli[oa]|sorella|fratello|moglie|marito|nipote|nonn[oa]|zi[oa])$/.test(familyRole)) continue;
      facts.push({ from: keyFor("npc", relative.id), to: npc.key, verb: "è " + familyRole + " di",
        source: npc, note: "Parentela indicata nel dossier di " + npc.name + ".", priority: 3 });
    }
  }
  for (const row of list(input.actors)) {
    if (row.campaignId && row.campaignId !== campaignId || !actorKey(row) ||
        row.permissions?.canReadProfile !== true || !visible(row.profile, "dm") ||
        row.hidden || row.rosterActive === false) continue;
    const player = row.relationshipType === "player", type = player ? "player" : "npc";
    const id = player && row.ownerCharacterId || actorKey(row);
    const previous = cards.get(keyFor(type, id)), media = row.media || {};
    const card = add(row, type, id, media.avatar || media.token || media.card || previous?.image, !!media.avatar);
    if (!card) continue;
    if (previous?.name && previous.name !== card.name) card.aliases.push(previous.name);
    for (const x of [row.id, actorKey(row), row.profile.legacyCharacterId, row.actorId]) {
      if (x) alias(keyFor(type, x), card.key);
    }
    if (!player && row.relationshipType === "companion" && row.ownerCharacterId) {
      facts.push({ from: card.key, to: keyFor("player", row.ownerCharacterId), verb: "affianca",
        source: card, note: "Compagno associato alla scheda del personaggio.", priority: 3 });
    }
  }
  for (const row of list(input.locations)) {
    if (!visible(row)) continue;
    const place = add(row, "location", row.id, row.image || row.imagePath);
    if (place && row.parentId) facts.push({ from: place.key, to: keyFor("location", row.parentId),
      verb: "si trova in", source: place, note: "Posizione indicata nella scheda del luogo.", priority: 2 });
  }
  for (const row of list(input.items)) {
    if (!visible(row) || row.unidentified === true) continue;
    const item = add(row, "item", row.id, row.image || row.img);
    if (!item || !text(row.owner)) continue;
    const matches = [...cards.values()].filter(c => ["player", "npc"].includes(c.type) &&
      [c.name, ...c.aliases].some(n => ident(n) === ident(row.owner)));
    if (matches.length === 1) facts.push({ from: matches[0].key, to: item.key,
      verb: "possiede", source: item, note: "Proprietario indicato nella scheda dell’oggetto.", priority: 2 });
  }
  for (const m of list(input.missions)) {
    if (!visible(m, "dm") || !["available", "active", "completed", "failed"].includes(m.status)) continue;
    const mission = add(m, "mission", m.id, m.image);
    if (!mission) continue;
    mission.status = m.status;
    for (const [refs, role, verb] of [[m.giverRefs, "giver", "affida"], [m.assigneeRefs, "party", "segue"]]) {
      for (const ref of list(refs)) {
        if (!visible(ref)) continue;
        const key = referenceKey(ref);
        if (!key) continue;
        facts.push({ from: key, to: mission.key, role, verb, source: mission,
          note: role === "party" ? "Incarico indicato nella missione." : "Committente indicato nella missione.",
          priority: m.status === "active" ? 3 : 1,
          status: ["completed", "failed"].includes(m.status) ? "resolved" : "active" });
      }
    }
  }
  return { cards: [...cards.values()], aliases: [...aliases], facts };
}

export async function readCatalog(app, campaignId, token) {
  const config = await app.campaigns.ready();
  const unavailable = [];
  async function get(name, route, fallback) {
    try {
      const result = await app.api.get("api/" + route, { token: token || undefined, campaignId, cache: false });
      if (result?.campaignId && result.campaignId !== campaignId) throw new Error("Campagna diversa");
      if (Array.isArray(result?.data)) return result;
      if (route === "missions" && result?.source === "missing") return { data: [], missing: true };
    } catch { unavailable.push(name); }
    return { data: fallback ? await local(fallback) : [] };
  }
  async function local(file) {
    const data = await app.data.json(file, { cache: "no-cache" }).catch(() => null);
    if (data?.campaignId && data.campaignId !== campaignId) return [];
    return list(data?.data || data?.players || data?.characters || data?.locations || data?.items || data?.quests || data);
  }
  const [actors, missions, players, legacy, items, locations] = await Promise.all([
    get("dossier", "managed-actors?view=search"), get("missioni", "missions"),
    local("players.json"), config?.legacyCharacters === false ? { data: [] } : get("personaggi", "data/characters", "characters.json"),
    get("oggetti", "data/items", "items.json"),
    get("luoghi", "data/locations", config?.hiddenPages?.includes("mappa") ? null : "locations.json")
  ]);
  // Match Missioni's read-only conversion of the old register. An initialized
  // empty register is authoritative and must never resurrect a retired quest.
  if (missions.missing) {
    const legacyQuests = await get("missioni storiche", "data/quests", "quests.json");
    const groups = legacyQuests.data.filter(g => g && !g.hidden && !g.archived &&
      !["hidden", "archived", "draft", "private", "dm"].includes(g.status) &&
      (!g.campaignId || g.campaignId === campaignId) && (!g.visibility || g.visibility === "public"));
    if (groups.length) {
      if (!window.CriptaMissions) await import("./mission-service.js");
      missions.data = window.CriptaMissions.migrateLegacyGroups(groups);
    }
  }
  if (campaignId !== app.campaigns.currentId() || token !== (app.auth.getToken() || "")) throw new Error("Accesso cambiato");
  const normalize = row => row.id ? row : { ...row, id: app.utils.slugify(row.name || row.title, "") };
  const catalog = projectCatalog({
    actors: actors.data, missions: missions.data, players, legacy: legacy.data,
    retired: [...list(actors.archivedLegacyCharacterIds), ...list(actors.managedLegacyCharacterIds)],
    items: items.data.map(normalize), locations: locations.data.map(normalize)
  }, campaignId, !!token);
  return { ...catalog, unavailable };
}
