(() => {
  "use strict";

  const STATUS_LABELS = {
    draft: "Bozza",
    published: "Pubblicata",
    archived: "Archiviata"
  };
  const VISIBILITY_LABELS = {
    public: "Tutti",
    players: "Giocatori autenticati",
    dm: "Solo DM"
  };
  const EVENT_TYPES = {
    event: { label: "Evento", icon: "fa-feather-pointed" },
    encounter: { label: "Incontro", icon: "fa-masks-theater" },
    discovery: { label: "Scoperta", icon: "fa-compass" },
    decision: { label: "Decisione", icon: "fa-code-branch" },
    consequence: { label: "Conseguenza", icon: "fa-bolt" }
  };

  function clone(value) {
    try {
      return structuredClone(value);
    } catch (_) {
      return JSON.parse(JSON.stringify(value ?? null));
    }
  }

  function slug(value, fallback) {
    const helper = window.CriptaApp?.utils?.slugify;
    if (typeof helper === "function") return helper(value, fallback || "sessione");
    const normalized = String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    return normalized || fallback || "sessione";
  }

  function stableHash(value) {
    let hash = 2166136261;
    const input = String(value || "");
    for (let index = 0; index < input.length; index += 1) {
      hash ^= input.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(36);
  }

  function campaignId() {
    return window.CriptaApp?.campaigns?.currentId?.() || "cripta-di-sangue";
  }

  function authToken() {
    return String(window.CriptaDiscordAuth?.getToken?.() || window.CriptaApp?.auth?.getToken?.() || "").trim();
  }

  function arrayFromPayload(payload, keys) {
    if (Array.isArray(payload)) return payload;
    if (Array.isArray(payload?.data)) return payload.data;
    for (const key of keys || []) {
      if (Array.isArray(payload?.[key])) return payload[key];
    }
    return [];
  }

  function cleanText(value) {
    return String(value ?? "").trim();
  }

  function htmlParagraphs(value) {
    const html = cleanText(value);
    if (!html) return [];
    try {
      const doc = new DOMParser().parseFromString(html, "text/html");
      const paragraphs = [...doc.body.querySelectorAll("p, li")]
        .map((node) => cleanText(node.textContent))
        .filter(Boolean);
      if (paragraphs.length) return paragraphs;
      const fallback = cleanText(doc.body.textContent);
      return fallback ? [fallback] : [];
    } catch (_) {
      return [html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()].filter(Boolean);
    }
  }

  function dateIso(value, fallback) {
    const direct = cleanText(value);
    if (/^\d{4}-\d{2}-\d{2}$/.test(direct)) return direct;
    const legacy = cleanText(fallback || value);
    const match = legacy.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+-\s+.+)?$/);
    if (!match) return "";
    return match[3] + "-" + match[2].padStart(2, "0") + "-" + match[1].padStart(2, "0");
  }

  function dateLabel(value, fallback) {
    const iso = dateIso(value, fallback);
    if (!iso) return cleanText(fallback || value);
    const parts = iso.split("-");
    return parts[2] + "/" + parts[1] + "/" + parts[0];
  }

  function normalizeRef(value, type) {
    if (!value) return null;
    const raw = typeof value === "string" ? { id: value, name: value } : value;
    const id = cleanText(raw.id || raw.actorId || raw.slug || raw.name).toLowerCase();
    if (!id) return null;
    return {
      id,
      type: cleanText(raw.type || type || "npc").toLowerCase(),
      name: cleanText(raw.name || raw.label || raw.title || id),
      worldId: cleanText(raw.worldId),
      actorId: cleanText(raw.actorId)
    };
  }

  function uniqueRefs(values, type) {
    const refs = (Array.isArray(values) ? values : []).map((entry) => normalizeRef(entry, type)).filter(Boolean);
    return refs.filter((entry, index) => refs.findIndex((candidate) => candidate.type === entry.type && candidate.id === entry.id) === index);
  }

  function normalizeEvent(value, index, seed) {
    const type = EVENT_TYPES[cleanText(value?.type).toLowerCase()] ? cleanText(value.type).toLowerCase() : "event";
    const title = cleanText(value?.title) || EVENT_TYPES[type].label;
    return {
      id: cleanText(value?.id) || "event-" + stableHash(seed + "|" + index + "|" + title),
      type,
      visibility: cleanText(value?.visibility).toLowerCase() === "dm" ? "dm" : "public",
      title,
      text: cleanText(value?.text || value?.description)
    };
  }

  function normalizeLegacy(raw, index) {
    const number = Math.max(0, Number(raw?.number ?? raw?.id ?? index + 1) || index + 1);
    const storedId = typeof raw?.id === "string" && !Number.isFinite(Number(raw.id)) ? raw.id : "";
    const id = cleanText(raw?.journalId || raw?.recordId || storedId) || "session-" + number;
    // An empty event list can also mean every event was private. Only
    // chapters without an events field rely on the old HTML summary.
    const events = (Array.isArray(raw?.events) ? raw.events : htmlParagraphs(raw?.summary).map((text, eventIndex) => ({
      id: "legacy-event-" + number + "-" + (eventIndex + 1),
      type: "event",
      title: eventIndex === 0 ? "In breve" : "Capitolo " + (eventIndex + 1),
      text
    }))).map((event, eventIndex) => normalizeEvent(event, eventIndex, id));
    const links = raw?.links && typeof raw.links === "object" ? raw.links : {};
    const xp = raw?.xp || {};
    return {
      id,
      number,
      revision: raw?.revision === 0 ? 0 : Math.max(1, Number(raw?.revision || 1) || 1),
      status: ["draft", "published", "archived"].includes(cleanText(raw?.status).toLowerCase()) ? cleanText(raw.status).toLowerCase() : "published",
      visibility: ["public", "players", "dm"].includes(cleanText(raw?.visibility).toLowerCase()) ? cleanText(raw.visibility).toLowerCase() : "public",
      title: cleanText(raw?.title) || "Sessione " + number,
      date: dateIso(raw?.dateIso || raw?.date, raw?.date),
      dateLabel: dateLabel(raw?.dateIso || raw?.date, raw?.date),
      teaser: cleanText(raw?.teaser),
      summary: cleanText(raw?.summary),
      events,
      participants: uniqueRefs([...uniqueRefs(links.players, "player"), ...(links.npcs || []), ...(raw?.participants || [])]),
      links: {
        missions: uniqueRefs(links.missions, "mission"),
        items: uniqueRefs(links.items, "item"),
        locations: uniqueRefs(links.locations, "location")
      },
      xp: {
        total: Math.max(0, Number(xp.total || 0) || 0),
        each: Math.max(0, Number(xp.each || 0) || 0),
        bonus: (Array.isArray(xp.bonus) ? xp.bonus : []).map((entry) => ({
          name: cleanText(entry?.name),
          amount: Math.max(0, Number(entry?.amount || 0) || 0)
        })).filter((entry) => entry.name)
      },
      loot: (Array.isArray(raw?.loot) ? raw.loot : cleanText(raw?.reward) ? [raw.reward] : []).map(cleanText).filter(Boolean),
      consequences: (Array.isArray(raw?.consequences) ? raw.consequences : []).map(cleanText).filter(Boolean),
      partyChanges: Array.isArray(raw?.partyChanges) ? clone(raw.partyChanges) : [],
      levelUp: cleanText(raw?.levelUp || raw?.levelup),
      skillPoint: Boolean(raw?.skillPoint),
      dmNotes: cleanText(raw?.dmNotes),
      createdAt: cleanText(raw?.createdAt),
      createdBy: cleanText(raw?.createdBy),
      updatedAt: cleanText(raw?.updatedAt),
      updatedBy: cleanText(raw?.updatedBy),
      legacySource: raw?.legacySource || { collection: "sessions", id: String(raw?.id ?? number) }
    };
  }

  async function fetchCampaignJson(pathname, fallback, fetchOptions) {
    try {
      return await window.CriptaApp.data.json(pathname, { cache: false, fetchOptions });
    } catch (error) {
      console.info("Sessioni: sorgente " + pathname + " non disponibile.", error);
      return fallback;
    }
  }

  function normalizeDirectoryEntry(raw, type) {
    if (!raw || typeof raw !== "object") return null;
    const inferred = raw.ownerCharacterId ? "player" : type;
    const ref = normalizeRef({
      id: raw.ownerCharacterId || raw.id || raw.actorId || raw.slug || raw.name,
      type: inferred,
      name: raw.name || raw.title,
      worldId: raw.worldId,
      actorId: raw.actorId || raw.foundryActorId
    }, inferred);
    return ref;
  }

  async function loadDirectory() {
    const token = authToken();
    const results = await Promise.all([
      fetchCampaignJson("players.json", []),
      fetchCampaignJson("characters.json", []),
      fetchCampaignJson("items.json", []),
      fetchCampaignJson("locations.json", []),
      window.CriptaApp.api.get("api/managed-actors", { token: token || undefined, cache: false }).catch(() => ({ data: [] })),
      window.CriptaApp.api.get("api/missions", { token: token || undefined, cache: false }).catch(() => ({ data: [] }))
    ]);
    const archivedNpcIds = new Set((Array.isArray(results[4]?.archivedLegacyCharacterIds) ? results[4].archivedLegacyCharacterIds : [])
      .map((id) => String(id || "").trim().toLowerCase()).filter(Boolean));
    const participantValues = [
      ...arrayFromPayload(results[0], ["players", "characters"]).map((entry) => normalizeDirectoryEntry(entry, "player")),
      ...arrayFromPayload(results[1], ["characters", "npcs"]).filter((entry) => !archivedNpcIds.has(String(entry?.id || "").trim().toLowerCase())).map((entry) => normalizeDirectoryEntry(entry, "npc")),
      ...arrayFromPayload(results[4], ["actors"]).map((entry) => normalizeDirectoryEntry(entry, entry?.ownerCharacterId ? "player" : "npc"))
    ].filter(Boolean);
    const participants = participantValues.filter((entry, index) => participantValues.findIndex((candidate) => candidate.type === entry.type && candidate.id === entry.id) === index)
      .sort((a, b) => a.name.localeCompare(b.name, "it"));
    const items = arrayFromPayload(results[2], ["items", "objects", "materials"])
      .map((entry) => normalizeDirectoryEntry(entry, "item")).filter(Boolean);
    const locations = arrayFromPayload(results[3], ["locations", "places"])
      .map((entry) => normalizeDirectoryEntry(entry, "location")).filter(Boolean);
    const missions = arrayFromPayload(results[5], ["missions"])
      .map((entry) => normalizeDirectoryEntry(entry, "mission")).filter(Boolean);
    return { participants, items, locations, missions };
  }

  // Editors receive the full journal. Build a reader's view before parsing
  // legacy summaries, even when the editor opens the map with spoilers enabled.
  function readerSessions(rows, authenticated, legacy) {
    const visible = entry => entry && !entry.hidden && entry.status !== "hidden" &&
      (entry.visibility == null || entry.visibility === "public" || (entry.visibility === "players" && authenticated));
    const refs = entries => Array.isArray(entries) ? entries.filter(visible) : [];
    return rows.flatMap((raw, index) => {
      const status = raw?.status ?? (legacy ? "published" : "");
      const visibility = raw?.visibility ?? (legacy ? "public" : "");
      if (!raw || raw.hidden || status !== "published" ||
          !(visibility === "public" || (visibility === "players" && authenticated))) return [];
      const historical = legacy && raw.events == null;
      return [normalizeLegacy({
        ...raw, dmNotes: "", summary: historical ? raw.summary : "",
        events: historical ? undefined : refs(raw.events),
        participants: refs(raw.participants),
        links: Object.fromEntries(["players", "npcs", "missions", "items", "locations"].map(key => [key, refs(raw.links?.[key])]))
      }, index)];
    });
  }

  async function loadLegacy(playerView) {
    const payload = await fetchCampaignJson("sessions.json", { sessions: [] }, playerView ? { cache: "no-cache" } : undefined);
    const rows = arrayFromPayload(payload, ["sessions"]);
    if (playerView) {
      const auth = authToken() && rows.some(row => row?.visibility === "players")
        ? await window.CriptaApp.auth?.verify?.().catch(() => null) : null;
      return readerSessions(rows, !!auth?.user, true);
    }
    return rows.map(normalizeLegacy);
  }

  function anchor(session) {
    return session.chronicle ? session.id : "session-" + session.number;
  }

  async function resolveCanEditFallback() {
    try {
      return Boolean(await window.CriptaDiscordAuth?.isCurrentUserDm?.(window.CriptaBasePath || ""));
    } catch (_) {
      return false;
    }
  }

  async function load(options) {
    const selected = campaignId();
    const token = authToken();
    const [journal, records] = await Promise.all([loadStored(options), token ? window.CriptaApp.chronicle?.read() || [] : []]);
    if (selected !== campaignId() || token !== authToken()) throw new Error("Campagna o account cambiato.");
    journal.campaignId = selected;
    // The automatic journal exists only in this view. IDs and links are stable
    // even when an older recording is added or an editor inserts a chapter.
    const ids = new Set(journal.sessions.map(session => session.id));
    for (const record of records) {
      if (record.campaignId !== selected || ids.has(record.id)) continue;
      ids.add(record.id);
      const links = type => record.links.filter(link => link.type === type);
      const players = links("player");
      const session = normalizeLegacy({
        id: record.id, revision: record.revision, date: record.playedOn, visibility: "players",
        title: record.title, teaser: record.teaser, events: record.scenes,
        participants: [...record.party.map(name => players.find(link => link.name === name) || { name, type: "player" }), ...links("npc")],
        links: { missions: links("mission"), locations: links("location"), items: links("item") },
        consequences: [record.resume.where, record.resume.situation]
      }, 0);
      journal.sessions.push({ ...session, number: null, chronicle: record });
    }
    return journal;
  }

  async function loadStored(options) {
    const token = authToken();
    const playerView = !!options?.playerView;
    let endpointAvailable = false;
    try {
      const payload = await window.CriptaApp.api.get("api/session-journal", {
        token: token || undefined,
        cache: false,
        query: options?.force ? { _: Date.now() } : undefined
      });
      endpointAvailable = true;
      if (Array.isArray(payload?.data)) {
        if (payload.campaignId && payload.campaignId !== campaignId()) throw new Error("Diario di un’altra campagna.");
        return {
          schemaVersion: 2,
          source: "kv",
          version: Number(payload.version || 0),
          sessions: playerView ? readerSessions(payload.data, !!token, false) : payload.data.map(normalizeLegacy),
          canEdit: !playerView && Boolean(payload?.permissions?.canEdit),
          needsBootstrap: false,
          bootstrapAvailable: true,
          directory: { participants: [], missions: [], items: [], locations: [] },
          directoryLoaded: false
        };
      }
    } catch (error) {
      console.info("Sessioni v2 non ancora disponibili: uso il diario statico.", error);
    }
    const sessions = await loadLegacy(playerView);
    const canEdit = !playerView && await resolveCanEditFallback();
    return {
      schemaVersion: 2,
      source: "legacy",
      version: 0,
      sessions,
      canEdit,
      needsBootstrap: endpointAvailable && canEdit,
      bootstrapAvailable: endpointAvailable,
      directory: { participants: [], missions: [], items: [], locations: [] },
      directoryLoaded: false
    };
  }

  async function bootstrap(state) {
    if (!state?.needsBootstrap) return state;
    if (state.campaignId && state.campaignId !== campaignId()) throw new Error("Campagna cambiata.");
    const token = authToken();
    if (!token) throw new Error("Accedi come DM per inizializzare il nuovo diario.");
    const manual = state.sessions.filter(entry => !entry.chronicle);
    const result = await window.CriptaApp.api.post("api/session-journal/bootstrap", {
      data: manual,
      sourceVersion: state.version || 0
    }, { token });
    return {
      ...state,
      source: "kv",
      version: Number(result?.version || 1),
      sessions: (Array.isArray(result?.data) ? result.data : manual).map(normalizeLegacy)
        .concat(state.sessions.filter(entry => entry.chronicle)),
      needsBootstrap: false
    };
  }

  async function upsert(session, expectedRevision) {
    if (session.chronicle) throw new Error("Per correggere una cronaca usa Khuzoe Chronicle.");
    const token = authToken();
    if (!token) throw new Error("Accedi come DM per salvare la sessione.");
    return window.CriptaApp.api.post("api/session-journal/upsert", {
      session,
      expectedRevision: Math.max(0, Number(expectedRevision || 0) || 0)
    }, { token });
  }

  function createEvent(seed) {
    return {
      id: "event-" + Date.now().toString(36) + "-" + stableHash(seed || Math.random()),
      type: "event",
      visibility: "public",
      title: "",
      text: ""
    };
  }

  function createSession(existing) {
    const numbers = (Array.isArray(existing) ? existing : []).map((entry) => Number(entry?.number || 0)).filter(Number.isFinite);
    const number = Math.max(0, ...numbers) + 1;
    const today = new Date().toISOString().slice(0, 10);
    return normalizeLegacy({
      journalId: "session-" + number + "-" + Date.now().toString(36),
      id: number,
      number,
      revision: 0,
      status: "draft",
      visibility: "dm",
      title: "Nuova sessione",
      dateIso: today,
      events: [createEvent("session-" + number)],
      xp: { total: 0, each: 0 },
      legacySource: null
    }, number - 1);
  }

  window.CriptaSessions = Object.freeze({
    STATUS_LABELS,
    VISIBILITY_LABELS,
    EVENT_TYPES,
    clone,
    normalize: normalizeLegacy,
    anchor,
    dateLabel,
    load,
    loadDirectory,
    bootstrap,
    upsert,
    createEvent,
    createSession,
    authToken
  });
})();
