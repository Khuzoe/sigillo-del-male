import { InvalidRecord, relationshipPlan } from "./chronicle.js";
import { isParticipant } from "./calendar-v2.js";

// Independent overlay. Never rewrite a journal, promote its visibility or
// copy its event text, DM notes or account metadata into the register.
const MAX_BYTES = 2 * 1024 * 1024;
const size = text => new TextEncoder().encode(text).length;
function check(condition, message = "Piano dei legami non valido.") {
  if (!condition) throw new InvalidRecord(message);
}
function label(value, limit = 250) {
  check(typeof value === "string" && value.trim() && value.length <= limit);
  return value.trim();
}
function sourceFor(session, entry) {
  if (!session || session.status !== "published" || !["public", "players"].includes(session.visibility) ||
      session.revision !== entry.expectedRevision) return null;
  const events = new Set(session.events.filter(e => e.visibility === "public" && e.text).map(e => e.id));
  return entry.relationships?.changes?.every(e => events.has(e.ref)) ? events : null;
}

export function projectJournalRelationships(entries, sessions, member) {
  const sources = new Map(sessions.map(s => [s.id, s]));
  return entries.filter(entry => {
    const s = sources.get(entry.id);
    return sourceFor(s, entry) && (member || (s.visibility === "public" && entry.visibility === "public"));
  });
}

export function mergeJournalRelationships(current, patch, sessions, campaignId) {
  check(Array.isArray(patch) && patch.length > 0 && patch.length <= 500);
  const updated = new Map(current.map(e => [e.id, e]));
  const sources = new Map(sessions.map(s => [s.id, s]));
  const seen = new Set(), endpoints = new Map();
  function track(change) {
    const pair = JSON.stringify([change.from, change.to]);
    check(!endpoints.has(change.id) || endpoints.get(change.id) === pair,
      "ID già usato per un altro rapporto: " + change.id);
    endpoints.set(change.id, pair);
  }
  for (const e of current) e.relationships.changes.forEach(track);
  for (const e of patch) {
    const id = label(e?.id, 160);
    check(!seen.has(id) && (!e.campaignId || e.campaignId === campaignId));
    seen.add(id);
    if (e.remove === true) {
      check(updated.has(id) && updated.get(id).expectedRevision === e.expectedRevision);
      updated.delete(id);
      continue;
    }
    check(Array.isArray(e.relationships?.changes) && e.relationships.changes.length);
    check(sourceFor(sources.get(id), e), "Fonte assente, cambiata o riservata: " + id);
    const visibility = e.visibility ?? "players";
    check(["public", "players"].includes(visibility));
    check(visibility !== "public" || sources.get(id).visibility === "public");
    check(Array.isArray(e.links) && e.links.length <= 200);
    const links = e.links.map(link => {
      check(["player", "npc", "mission", "item", "location"].includes(link?.type) &&
        (!link.campaignId || link.campaignId === campaignId));
      const out = { type: link.type, id: label(link.id), name: label(link.name) };
      if (link.worldId || link.actorId) {
        check(["player", "npc"].includes(link.type));
        out.worldId = label(link.worldId, 120);
        out.actorId = label(link.actorId, 120);
      }
      if (link.type === "player" && link.ownerCharacterId) out.ownerCharacterId = label(link.ownerCharacterId, 160);
      if (link.aliases?.length) {
        check(Array.isArray(link.aliases) && link.aliases.length <= 32);
        out.aliases = link.aliases.map(alias => label(alias));
      }
      return out;
    });
    // A book or place may be mentioned before its first confirmed relation.
    const relationships = relationshipPlan(e.relationships, links, ref => label(ref, 160), campaignId, { allowMentions: true });
    relationships.changes.forEach(track);
    updated.set(id, { id, expectedRevision: e.expectedRevision, visibility, links, relationships });
  }
  return [...updated.values()];
}

export async function handleJournalRelationships(request, campaignId, env, cors, services) {
  const headers = { ...cors, "Cache-Control": "private, no-store" };
  const reply = (data, status = 200) => Response.json({ ok: status < 400, campaignId, ...data }, { status, headers });
  const url = new URL(request.url);
  const selected = [...url.searchParams.getAll("campaign"), ...url.searchParams.getAll("campaignId")];
  if (!campaignId || selected.length !== 1 || selected[0] !== campaignId) return reply({ error: "Specifica una campagna." }, 400);
  const write = request.method === "POST";
  if (!write && request.method !== "GET") return reply({ error: "Operazione non disponibile." }, 405);
  const user = write ? await services.requireUser(request, env, headers, campaignId) :
    await services.getOptionalAuthenticatedUser(request, env);
  if (user instanceof Response) return user;
  const admin = !!user && services.isAuthenticatedGlobalAdmin(user, env);
  if (write && !admin) return reply({ error: "Solo amministratore." }, 403);
  const key = "journal-relationships:v1:" + campaignId;
  const [stored, sessions] = await Promise.all([env.SIGILLO_KV.get(key), services.journal()]);
  const doc = stored ? JSON.parse(stored) : { campaignId, version: 0, entries: [] };
  if (doc.campaignId !== campaignId || !Array.isArray(doc.entries) || !Number.isSafeInteger(doc.version))
    return reply({ error: "Registro non valido." }, 500);
  if (!write) {
    const member = admin || (user && (await services.isAuthenticatedCampaignContentEditor(user, env, campaignId) ||
      await isParticipant(user, campaignId, env, services, false)));
    const data = projectJournalRelationships(doc.entries, sessions, member);
    return reply({ data, relationshipsVersion: 1, permissions: { canEdit: admin },
      ...(admin ? { version: doc.version, stale: doc.entries.filter(e => !data.includes(e)).map(e =>
        ({ id: e.id, expectedRevision: e.expectedRevision })) } : {}) });
  }
  const raw = await request.text();
  if (size(raw) > MAX_BYTES) return reply({ error: "Piano troppo grande." }, 413);
  try {
    const body = JSON.parse(raw);
    check(body?.campaignId === campaignId && (!body.campaign || body.campaign === campaignId));
    if (body.expectedVersion !== doc.version) return reply({ error: "Registro cambiato. Rileggilo prima di salvare." }, 409);
    const entries = mergeJournalRelationships(doc.entries, body.entries, sessions, campaignId);
    const version = doc.version + 1;
    const result = JSON.stringify({ campaignId, version, entries });
    if (size(result) > MAX_BYTES) return reply({ error: "Registro troppo grande." }, 413);
    if (JSON.stringify(doc.entries) === JSON.stringify(entries)) return reply({ version: doc.version, unchanged: true });
    await env.SIGILLO_KV.put(key, result);
    return reply({ version, sessions: entries.length });
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof InvalidRecord) return reply({ error: error.message }, 400);
    throw error;
  }
}
