import { isParticipant } from "./calendar-v2.js";

const ID = /^chronicle-[a-f0-9]{24}$/;
const MAX_BYTES = 512 * 1024;
export class InvalidRecord extends Error {}

function check(condition, message = "Dati della cronaca non validi.") {
  if (!condition) throw new InvalidRecord(message);
}
function text(value, limit = 160, required = false) {
  const clean = value == null && !required ? "" : value;
  check(typeof clean === "string" && clean.length <= limit);
  check(!required || clean.trim().length > 0, "Compila i campi obbligatori.");
  return clean.trim();
}
function rows(value, max, map) {
  check(Array.isArray(value) && value.length <= max);
  return value.map(map);
}
function names(values) { return rows(values, 128, value => text(value, 200, true)); }
function choice(value, options) {
  check(options.includes(value), "Categoria narrativa non riconosciuta.");
  return value;
}

// Store reference keys only. Approved prose always comes from a session that
// the current reader can still see, never from a publicly cached profile.
export function chapterPolicy(value) {
  if (value?.mode === "automatic") return { mode: "automatic" };
  if (value?.mode !== "assisted") return undefined;
  const keys = Array.isArray(value.approved) ? value.approved : [];
  return { mode: "assisted", approved: [...new Set(keys.filter(key => typeof key === "string" &&
    /^chronicle-[a-f0-9]{24}:\d{1,12}:[A-Za-z0-9_-]{1,80}$/.test(key)))].slice(0, 250) };
}

// Relationships belong to the same reader-visible revision as their evidence.
// The only extra nodes are objects/places mentioned before a dossier exists.
export function relationshipPlan(plan, links, ref, campaignId, { allowMentions = false } = {}) {
  const keys = new Set(links.map(link => link.type + ":" + link.id));
  check(keys.size === links.length, "Riferimenti duplicati nella cronaca.");
  const entities = rows(plan?.entities ?? [], 60, entry => {
    const type = choice(entry?.type, ["item", "location"]);
    const id = text(entry.id, 100, true);
    check(/^story-[a-z0-9][a-z0-9-]*$/.test(id) && !keys.has(type + ":" + id));
    check(!entry.campaignId || entry.campaignId === campaignId);
    keys.add(type + ":" + id);
    return { type, id, name: text(entry.name, 120, true) };
  });
  const ids = new Set(), pairs = new Set(), used = new Set();
  const changes = rows(plan?.changes, 100, row => {
    const id = text(row?.id, 100, true);
    check(!row.campaignId || row.campaignId === campaignId);
    check(/^[a-z0-9][a-z0-9_-]*$/.test(id) && !ids.has(id), "ID legame duplicato o non valido.");
    ids.add(id);
    const from = text(row.from, 270, true), to = text(row.to, 270, true);
    check(keys.has(from) && keys.has(to) && from !== to, "Estremi del legame assenti o coincidenti.");
    const verb = text(row.verb, 32, true);
    const pair = JSON.stringify([from, to, verb.toLowerCase()]);
    check(!pairs.has(pair), "Legame duplicato nella stessa sessione.");
    pairs.add(pair);
    used.add(from);
    used.add(to);
    if (row.role !== undefined) check(row.role === "party" && from.startsWith("player:") && to.startsWith("mission:"));
    return { id, from, to, verb, ref: ref(row.ref), ...(row.role ? { role: row.role } : {}),
      status: choice(row.status, ["active", "temporary", "resolved"]),
      basis: choice(row.basis, ["fact", "report"]),
      priority: choice(row.priority, [1, 2, 3]), note: text(row.note, 380, true) };
  });
  const focus = text(plan.focus, 270);
  check(!focus || used.has(focus), "Il centro deve essere collegato alla cronaca.");
  check(allowMentions || entities.every(e => used.has(e.type + ":" + e.id)), "Entità narrativa priva di legami.");
  const framed = new Set();
  const portraits = rows(plan.portraits ?? [], 100, p => {
    const key = text(p?.key, 270, true);
    check(keys.has(key) && /^(player|npc):/.test(key) && !framed.has(key), "Ritratto non collegato o duplicato.");
    framed.add(key);
    check([p.x, p.y].every(n => Number.isInteger(n) && n >= 0 && n <= 100) &&
      Number.isInteger(p.zoom) && p.zoom >= 100 && p.zoom <= 300, "Inquadratura del ritratto non valida.");
    return { key, x: p.x, y: p.y, zoom: p.zoom };
  });
  return { focus, entities, portraits, changes };
}

// Only the narrative projection can be persisted. Local source files, recording
// timestamps, player accounts, rolls and review notes do not belong on the site.
export function normalizeChronicle(record, campaignId) {
  check(record && record.campaignId === campaignId && ID.test(record.id));
  const playedOn = text(record.playedOn, 10, true);
  const day = Date.parse(playedOn);
  check(/^\d{4}-\d{2}-\d{2}$/.test(playedOn) && Number.isFinite(day)
    && new Date(day).toISOString().slice(0, 10) === playedOn, "Data della sessione non valida.");
  const sourceIds = new Set(["resume"]);
  function uniqueId(set, value) {
    const id = text(value, 60, true);
    check(/^[A-Za-z0-9_-]+$/.test(id) && !set.has(id), "ID duplicato o non valido.");
    set.add(id);
    return id;
  }
  function ref(value) {
    check(sourceIds.has(value), "Riferimento a una scena inesistente.");
    return value;
  }
  const scenes = rows(record.scenes, 200, scene => ({
    id: uniqueId(sourceIds, scene?.id),
    type: choice(scene.type, ["event", "decision", "discovery", "encounter", "consequence"]),
    title: text(scene.title, 250, true),
    text: text(scene.text, 12000, true),
    present: names(scene.present), mentioned: names(scene.mentioned)
  }));
  check(scenes.length, "Inserisci almeno una scena.");
  const allIds = new Set(sourceIds);
  const normalized = {
    id: text(record.id, 80, true), campaignId, playedOn,
    gameDate: text(record.gameDate), title: text(record.title, 250, true), teaser: text(record.teaser, 1200),
    party: names(record.party), scenes,
    threads: rows(record.threads, 500, row => ({
      id: uniqueId(allIds, row?.id), ref: ref(row.ref),
      kind: choice(row.kind, ["fact", "report", "hypothesis", "decision", "promise", "open", "past", "resolution"]),
      by: text(row.by, 250), about: names(row.about), text: text(row.text, 6000, true),
      topic: text(row.topic, 500, row.status === "resolved"),
      status: choice(row.status ?? "", row.kind === "resolution" ? ["", "open", "partial", "resolved"] : ["", "open", "partial"])
    })),
    deadlines: rows(record.deadlines, 100, row => {
      const time = text(row?.time, 5);
      check(!time || /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time), "Orario della scadenza non valido.");
      const dayOffset = row?.dayOffset ?? null;
      check(dayOffset === null || (Number.isSafeInteger(dayOffset) && dayOffset >= 0 && dayOffset <= 10000));
      return { ref: ref(row?.ref), when: text(row.when, 500), dayOffset, time,
        title: text(row.title, 250, true), text: text(row.text, 3000) };
    }),
    resume: { where: text(record.resume?.where, 500), situation: text(record.resume?.situation, 6000) },
    links: rows(record.links, 500, link => ({
      type: choice(link?.type, ["player", "npc", "location", "item", "mission"]),
      id: text(link.id, 250, true), name: text(link.name, 250, true),
      worldId: text(link.worldId), actorId: text(link.actorId),
      ...(link.aliases?.length ? { aliases: names(link.aliases) } : {})
    }))
  };
  if (record.relationships !== undefined) {
    normalized.relationships = relationshipPlan(record.relationships, normalized.links, ref, campaignId);
  }
  return normalized;
}

// A "head" points to the immutable publication visible now (or 0 after undo).
// Repeated undo walks original publications rather than toggling the last pair.
const HEAD = [
  "SELECT h.record_id AS id, h.revision, h.source_revision AS source, h.action, h.changed_at AS updatedAt,",
  "p.payload, COALESCE(p.previous_source, 0) AS previousSource FROM chronicle_revisions h",
  "LEFT JOIN chronicle_revisions p ON p.campaign_id=h.campaign_id AND p.record_id=h.record_id AND p.revision=h.source_revision",
  "WHERE h.campaign_id = ? AND h.revision=(SELECT MAX(z.revision) FROM chronicle_revisions z",
  "WHERE z.campaign_id=h.campaign_id AND z.record_id=h.record_id)"
].join(" ");

export async function handleChronicle(request, campaignId, env, cors, services) {
  const headers = { ...cors, "Cache-Control": "private, no-store" };
  const reply = (data, status = 200) => Response.json({ ok: status < 400, campaignId, ...data }, { status, headers });
  const url = new URL(request.url);
  const action = url.pathname.substring("/api/chronicle".length);
  const reading = request.method === "GET" && !action;
  if (!reading && !(request.method === "POST" && ["/publish", "/undo"].includes(action))) {
    return reply({ error: "Operazione non disponibile." }, 405);
  }
  const selected = [...url.searchParams.getAll("campaign"), ...url.searchParams.getAll("campaignId")];
  if (selected.length !== 1 || selected[0] !== campaignId) return reply({ error: "Specifica una sola campagna." }, 400);
  const user = await services.requireUser(request, env, headers, campaignId);
  if (user instanceof Response) return user;
  const canEdit = await services.isAuthenticatedCampaignContentEditor(user, env, campaignId);
  if (!canEdit && (!reading || !await isParticipant(user, campaignId, env, services, false))) {
    return reply({ error: "Accesso non consentito per questa campagna." }, 403);
  }
  const db = env.POLL_DB;
  const missing = () => reply({ code: "MIGRATION_REQUIRED", error: "Chronicle richiede la migrazione D1 0009." }, 503);
  if (!db) return missing();
  try {
    if (reading) {
      const { results } = await db.prepare(HEAD + " ORDER BY h.changed_at DESC,h.record_id").bind(campaignId).all();
      const data = results.filter(row => row.payload).map(row => ({
        ...JSON.parse(row.payload), revision: row.revision, updatedAt: row.updatedAt
      }));
      const history = canEdit ? results.map(row => ({
        id: row.id, revision: row.revision, active: !!row.source, action: row.action, updatedAt: row.updatedAt
      })) : [];
      return reply({ data, history, permissions: { canEdit }, relationshipsVersion: 1 });
    }
    const raw = await request.text();
    if (new TextEncoder().encode(raw).length > MAX_BYTES) return reply({ error: "Cronaca troppo grande." }, 413);
    let body;
    try { body = JSON.parse(raw); } catch { throw new InvalidRecord("JSON non valido."); }
    check(body && body.campaignId === campaignId && (body.campaign === undefined || body.campaign === campaignId),
      "Campagna non corrispondente.");
    if (Array.isArray(body.record?.links)) {
      check(body.record.links.every(link => !link || link.campaignId === undefined || link.campaignId === campaignId),
        "Un collegamento appartiene a un’altra campagna.");
    }
    const publishing = action === "/publish";
    const record = publishing ? normalizeChronicle(body.record, campaignId) : null;
    const id = record?.id ?? body.id;
    const expected = body.expectedRevision;
    check(typeof id === "string" && ID.test(id) && Number.isSafeInteger(expected) && expected >= 0);
    const payload = record ? JSON.stringify(record) : null;
    const latest = () => db.prepare(HEAD + " AND h.record_id=?").bind(campaignId, id).first();
    function conflictOrReplay(current) {
      const revision = current?.revision ?? 0;
      if (current && ((publishing && payload === current.payload && (expected === revision || expected + 1 === revision))
        || (!publishing && current.action === "undo" && expected + 1 === revision))) {
        return reply({ id, revision, replayed: true, active: !!current.source });
      }
      if (expected !== revision) return reply({
        error: "Cronaca cambiata online. Aggiorna i dati prima di riprovare.", code: "REVISION_CONFLICT", id, currentRevision: revision
      }, 409);
      return null;
    }
    const current = await latest();
    const conflict = conflictOrReplay(current);
    if (conflict) return conflict;
    if (publishing && current?.payload && !record.relationships && JSON.parse(current.payload).relationships) {
      return reply({ code: "RELATIONSHIPS_REQUIRED", error: "Rivedi anche i legami della cronaca prima di sostituirla." }, 409);
    }
    if (!publishing && !current?.source) return reply({ error: "Nessuna pubblicazione da annullare." }, 409);
    const revision = expected + 1;
    const source = publishing ? revision : current.previousSource;
    const inserted = await db.prepare(
      "INSERT INTO chronicle_revisions (campaign_id,record_id,revision,source_revision,previous_source,action,payload,changed_at,author) "
      + "VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(campaign_id,record_id,revision) DO NOTHING"
    ).bind(campaignId, id, revision, source, current?.source || 0, publishing ? "publish" : "undo",
      payload, new Date().toISOString(), services.getAuthenticatedAccountId(user, env)).run();
    if (!inserted.meta.changes) return conflictOrReplay(await latest()) ?? reply({ error: "Conflitto di revisione." }, 409);
    return reply({ id, revision, active: !!source }, revision === 1 ? 201 : 200);
  } catch (error) {
    if (error instanceof InvalidRecord) return reply({ error: error.message }, 400);
    if (/no such table: (?:main\.)?chronicle_revisions/i.test(error?.message || "")) return missing();
    throw error;
  }
}
