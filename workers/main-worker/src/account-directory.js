import catalog from "../../../assets/data/campaigns.json" with { type: "json" };
import seedAccounts from "../../../assets/data/users.json" with { type: "json" };

export const directoryEnabled = env => String(env.ACCOUNT_DIRECTORY_ENABLED) === "true";
const publishedFiles = new Map();
const ownership = new WeakMap();
const accountColumns = "id, name, discord_id, active, session_version, revision, code_hash IS NOT NULL AS has_code";

export class DirectoryError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
function fail(message, status) { throw new DirectoryError(message, status); }
function db(env) {
  if (!directoryEnabled(env) || !env.POLL_DB) fail("Registro amministrativo non disponibile.", 503);
  return env.POLL_DB;
}
function identifier(value, max = 80) {
  if (typeof value !== "string" || value.length > max || !/^[a-z0-9][a-z0-9_-]*$/.test(value)
    || value.includes("--") || value.endsWith("-") || ["constructor", "prototype", "__proto__"].includes(value)) fail("Identificativo non valido.");
  return value;
}
function label(value) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 100 || /[<>\u0000-\u001f]/.test(value)) fail("Nome non valido.");
  return value.trim();
}
function flag(value) {
  if (typeof value !== "boolean") fail("Stato non valido.");
  return Number(value);
}
function conflict() { fail("I dati sono cambiati. Ricarica la configurazione prima di salvare.", 409); }
function checkRevision(body, entry, create) {
  if (create && entry) fail("Questo identificativo è già in uso.", 409);
  if (!create && !entry) fail("Voce non trovata.", 404);
  if (body.revision !== (entry?.revision ?? 0)) conflict();
}
async function write(statement) {
  try {
    const result = await statement.run();
    if (result.meta.changes !== 1) conflict();
  } catch (error) {
    if (/UNIQUE constraint/i.test(error.message)) fail("Identificativo o account Discord già in uso.", 409);
    throw error;
  }
}

export async function directoryCampaign(env, campaignId) {
  if (!directoryEnabled(env)) return null;
  return db(env).prepare("SELECT * FROM wiki_campaigns WHERE id = ?").bind(campaignId).first();
}
function siteFileUrl(env, path) {
  const base = (env.FE_URL || "https://khuzoe.github.io/sigillo-del-male/").replace(/\/?$/, "/");
  return new URL(path, base).href;
}
// Static catalogs can be published independently of the Worker. Cache only public source files.
async function publishedFile(env, file, bundled) {
  const url = siteFileUrl(env, "assets/data/" + file);
  const hit = publishedFiles.get(url);
  if (hit && hit.until > Date.now()) return hit.value;
  try {
    const response = await fetch(url, {cf: {cacheTtl: 120}});
    if (response.ok) {
      const value = await response.json();
      if (Array.isArray(bundled) ? Array.isArray(value) : Array.isArray(value?.campaigns)) {
        publishedFiles.set(url, {value, until: Date.now() + 120000});
        return value;
      }
    }
  } catch { /* Use the bundled snapshot while the published catalog is unavailable. */ }
  return bundled;
}
async function publishedCampaign(env, id) {
  return (await publishedFile(env, "campaigns.json", catalog)).campaigns.find(c => c.id === id);
}
function campaignInfo(row) {
  return { id: row.id, name: row.name, siteTitle: row.name, enabled: true,
    dataPath: "campaigns/" + row.id + "/data", theme: catalog.defaultCampaignId, dynamic: true,
    legacyCharacters: false, hiddenPages: ["mappa", "famiglia-von-t"] };
}
export async function directoryCatalog(env) {
  const [base, {results}] = await Promise.all([publishedFile(env, "campaigns.json", catalog),
    db(env).prepare("SELECT id, name FROM wiki_campaigns WHERE custom = 1 ORDER BY name, id").all()]);
  const ids = new Set(base.campaigns.map(c => c.id));
  return { ...base, campaigns: [...base.campaigns, ...results.filter(row => !ids.has(row.id)).map(campaignInfo)] };
}
async function campaignFile(env, campaignId, file) {
  const seed = await publishedCampaign(env, campaignId);
  if (!seed) {
    if (!(await directoryCampaign(env, campaignId))?.custom) fail("Campagna non trovata.", 404);
    return null;
  }
  const path = seed.dataPath || (campaignId === catalog.defaultCampaignId ? "assets/data" : "campaigns/" + campaignId + "/data");
  try {
    const response = await fetch(siteFileUrl(env, path + "/" + file), {cf: {cacheTtl: 120}});
    if (response.ok) return await response.json();
    if (response.status === 404) return null;
  } catch { /* Report the same recoverable error for invalid and unavailable files. */ }
  fail("Impossibile leggere i dati di base della campagna.", 503);
}
export async function directorySessionDefaults(env, campaignId) {
  const [base, row] = await Promise.all([campaignFile(env, campaignId, "next-session.json"), directoryCampaign(env, campaignId)]);
  const session = base || { campaignId, campaignName: row?.name || (await publishedCampaign(env, campaignId))?.name || campaignId,
    dmAccountId: "", dmDiscordId: "", number: 1, isScheduled: false,
    availabilityOptions: [], availabilityVotes: [], pollManagerAccountIds: [], pollManagerDiscordIds: [] };
  return row ? {...session, dmAccountId: row.dm_account_id, dmDiscordId: ""} : session;
}

// Shapes used by the static readers before a new campaign has published content.
const emptyData = new Map([
  ["sessions.json", {sessions: []}], ["search-index.json", {itemCount: 0, items: []}],
  ["home-recent-npcs.json", {itemCount: 0, sessionIds: [], items: []}], ["npc-recency.json", {itemCount: 0, sessionIds: [], items: []}],
  ["foundry.json", {characters: [], players: [], skills: {}, sessions: []}], ["skills.json", {}],
  ...["items", "characters", "bestiary", "calendar", "locations", "quests", "transformations", "monster-abilities"].map(key => [key + ".json", []])
]);
export async function directoryStarterData(env, campaignId, filename) {
  if (filename === "media-manifest.json" && (await directoryCampaign(env, campaignId))?.custom) {
    return {version: 1, collection: "media-manifest", campaignId, entities: {}};
  }
  if (!emptyData.has(filename) || !(await directoryCampaign(env, campaignId))?.custom) fail("Risorsa non trovata.", 404);
  return emptyData.get(filename);
}

function baselineAccounts(seeds, services) {
  const byId = new Map(seeds.map(user => [user.id, {...user}]));
  for (const id of services.adminIds) if (!byId.has(id)) byId.set(id, {id, name: id});
  // Only explicitly identified accounts may be listed. Some historical entries use the code itself as their fallback ID.
  for (const entry of services.deviceEntries) {
    const [code, discordId, rawId, name] = entry.split("|").map(part => part.trim());
    const id = String(rawId || discordId || "").toLowerCase();
    if (!id || id === code.toLowerCase() || (discordId && !/^\d{5,32}$/.test(discordId))) continue;
    const previous = byId.get(id);
    if (previous?.legacyCode) continue;
    byId.set(id, {id, name: name && name !== code ? name : previous?.name || id, discordId: discordId || previous?.discordId, legacyCode: true});
  }
  return byId;
}
async function accountsForAdmin(env, services) {
  const accounts = baselineAccounts(await publishedFile(env, "users.json", seedAccounts), services);
  const {results} = await db(env).prepare("SELECT " + accountColumns + " FROM wiki_accounts").all();
  for (const row of results) accounts.set(row.id, {id: row.id, name: row.name, discordId: row.discord_id || "",
    active: Boolean(row.active), hasCode: Boolean(row.has_code || accounts.get(row.id)?.legacyCode), revision: row.revision});
  return [...accounts.values()].map(account => ({id: account.id, name: account.name, discordId: account.discordId || "",
    active: account.active !== false, revision: account.revision || 0, hasCode: Boolean(account.hasCode || account.legacyCode),
    protected: Boolean(services.protected(account.id, account.discordId || ""))}));
}
function selectAccount(accounts, id) {
  if (id === "") return "";
  if (!accounts.some(account => account.id === id && account.active)) fail("Scegli un account attivo.");
  return id;
}

async function codeHash(code) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}
function loginAccount(row) {
  return row && {accountId: row.id, username: row.id, globalName: row.name, discordId: row.discord_id || "", sessionVersion: row.session_version};
}
export async function directoryDeviceLogin(env, code, legacy) {
  if (!directoryEnabled(env) || !code) return legacy;
  const store = db(env);
  if (legacy) {
    const row = await store.prepare("SELECT " + accountColumns + " FROM wiki_accounts WHERE id = ?").bind(legacy.accountId).first();
    if (!row) return legacy;
    return row.active && !row.has_code ? loginAccount(row) : null;
  }
  const row = await store.prepare("SELECT " + accountColumns + " FROM wiki_accounts WHERE active = 1 AND code_hash = ?").bind(await codeHash(code)).first();
  return loginAccount(row);
}
export async function directoryDiscordLogin(env, discordId, legacy) {
  if (!directoryEnabled(env)) return legacy;
  const seed = !legacy && (await publishedFile(env, "users.json", seedAccounts)).find(account => account.discordId === discordId);
  const fallback = legacy || (seed && {accountId: seed.id, username: seed.id, globalName: seed.name});
  const rows = await db(env).prepare("SELECT " + accountColumns + " FROM wiki_accounts WHERE discord_id = ? OR id = ?")
    .bind(discordId, fallback?.accountId || discordId).all();
  const linked = rows.results.find(row => row.discord_id === discordId);
  if (linked && !linked.active) fail("Account disattivato.", 403);
  if (linked) return loginAccount(linked);
  return rows.results.length ? null : fallback;
}
export async function verifyDirectorySession(user, env, accountId) {
  if (!user || user.purpose) return null;
  if (!directoryEnabled(env)) return user;
  const discord = user.discordId || (/^\d+$/.test(accountId) ? accountId : "");
  const {results} = await db(env).prepare("SELECT " + accountColumns + " FROM wiki_accounts WHERE id = ? OR discord_id = ?")
    .bind(accountId, discord).all();
  const row = results.find(item => item.id === accountId);
  if (results.some(item => item.id !== accountId && item.discord_id === discord)) return null;
  if (!row) return user;
  if (!row.active || row.session_version !== (user.sessionVersion || 0)) return null;
  return {...user, global_name: row.name, discordId: row.discord_id || ""};
}

export async function directoryPlayerRows(env, campaignId, user = null) {
  if (!directoryEnabled(env)) return [];
  const reader = ownership.get(user);
  if (reader?.campaignId === campaignId) return reader.rows;
  return (await db(env).prepare("SELECT * FROM wiki_players WHERE campaign_id = ? ORDER BY id").bind(campaignId).all()).results;
}
export function playerOwnership(rows) {
  return new Map(rows.filter(row => row.override_owner || !row.active).map(row => [row.id, row.active ? row.account_id : ""]));
}
export async function prepareRosterReader(user, env, campaignId) {
  if (user && directoryEnabled(env) && ownership.get(user)?.campaignId !== campaignId) {
    const rows = await directoryPlayerRows(env, campaignId);
    ownership.set(user, {campaignId, rows, owners: playerOwnership(rows)});
  }
  return user;
}
export function assignedOwner(entry, user) {
  const policy = ownership.get(user);
  if (policy && (!entry?.campaignId || entry.campaignId === policy.campaignId)) return policy.owners.get(entry?.ownerCharacterId);
}
function mergedPlayers(base, rows) {
  const players = new Map((base || []).map(player => [player.id, {...player}]));
  for (const row of rows) {
    const previous = players.get(row.id);
    players.set(row.id, {...previous, id: row.id, name: row.name, accountId: row.account_id, discordId: "",
      ...(previous?.characterName && {characterName: row.name}), isActive: Boolean(row.active),
      directoryConfigured: true, source: row.source, revision: row.revision});
  }
  return [...players.values()];
}
export async function directoryPlayers(env, campaignId, services, accounts = null) {
  const [base, rows, actors] = await Promise.all([campaignFile(env, campaignId, "players.json"), directoryPlayerRows(env, campaignId), services.actors(campaignId)]);
  const foundry = new Map(actors.filter(a => a.ownerCharacterId && (a.relationshipType === "player" || ["player", "character"].includes(a.actorType)))
    .map(a => [a.ownerCharacterId, a]));
  const players = mergedPlayers(base, rows);
  if (accounts) {
    const accountsByDiscord = new Map(accounts.filter(a => a.discordId).map(a => [a.discordId, a.id]));
    const known = new Set(players.map(p => p.id));
    for (const [id, actor] of foundry) {
      if (!known.has(id)) players.push({id, name: actor.name || id, accountId: actor.ownerAccountIds?.[0] || "",
        isActive: actor.profile?.lifecycle?.state !== "archived", source: "foundry"});
    }
    return players.map(p => ({id: p.id, name: p.name, accountId: p.accountId ?? accountsByDiscord.get(p.discordId) ?? foundry.get(p.id)?.ownerAccountIds?.[0] ?? "",
      isActive: p.isActive !== false, managed: foundry.has(p.id), revision: p.revision || 0, source: p.source || "static"}));
  }
  const {results} = await db(env).prepare("SELECT id, name, active FROM wiki_accounts").all();
  const profiles = new Map(results.map(account => [account.id, account]));
  return players.filter(p => p.source !== "foundry" || foundry.get(p.id)?.visibility?.state === "public" || foundry.get(p.id)?.visibility?.published)
    .map(({source, revision, ...player}) => ({...player,
      ...(profiles.has(player.accountId) && {accountName: profiles.get(player.accountId).name, discordId: "", directoryAccount: true}),
      ...((profiles.get(player.accountId)?.active === 0 || (source && !player.accountId)) && {pollParticipant: false}),
      ...(source === "wiki" && !foundry.has(player.id) && {standalonePlayer: true})}));
}
export async function notificationDirectory(env, campaignId, accounts, players) {
  if (!directoryEnabled(env)) return {accounts, players};
  const [rows, overrides] = await Promise.all([directoryPlayerRows(env, campaignId),
    db(env).prepare("SELECT id, name, discord_id, active FROM wiki_accounts").all()]);
  const byId = new Map(accounts.map(a => [a.id, a]));
  for (const a of overrides.results) byId.set(a.id, {id: a.id, name: a.name, discordId: a.active ? a.discord_id : "", active: Boolean(a.active), directoryAccount: true});
  const changed = new Set(overrides.results.map(a => a.id));
  return {accounts: [...byId.values()], players: mergedPlayers(players, rows).filter(p => byId.get(p.accountId)?.active !== false)
    .map(p => changed.has(p.accountId) ? {...p, discordId: byId.get(p.accountId)?.discordId || ""} : p)};
}

async function saveAccount(env, body, accounts, services) {
  const id = identifier(body.id), current = accounts.find(a => a.id === id), create = body.action === "createAccount";
  checkRevision(body, current, create);
  if (current?.protected || services.protected(id, "")) fail("L’account amministratore è protetto.", 403);
  const rotate = body.action === "rotateCode";
  const name = rotate ? current.name : label(body.name);
  const discordId = rotate ? current.discordId : body.discordId;
  const active = rotate ? Number(current.active) : flag(body.active);
  if (typeof discordId !== "string" || (discordId && !/^\d{5,32}$/.test(discordId))) fail("ID Discord non valido.");
  if (/^\d+$/.test(id) && (create || discordId !== id)) fail("Usa un identificativo account con almeno una lettera.");
  if (services.protected(id, discordId)) fail("L’identità amministratore è protetta.", 403);
  if (discordId && accounts.some(a => a.id !== id && a.discordId === discordId)) fail("Account Discord già associato.", 409);
  if (rotate && !active) fail("Riattiva l’account prima di generare un codice.");
  const code = rotate ? crypto.randomUUID().toUpperCase() : null;
  const hash = code ? await codeHash(code.replaceAll("-", "")) : null;
  const revoke = Number(rotate ? current.hasCode : Boolean(current && (current.discordId !== discordId || current.active !== Boolean(active))));
  const store = db(env);
  if (!body.revision) {
    await write(store.prepare("INSERT INTO wiki_accounts (id,name,discord_id,active,code_hash,session_version) VALUES (?,?,?,?,?,?)")
      .bind(id, name, discordId || null, active, hash, revoke));
  } else {
    await write(store.prepare("UPDATE wiki_accounts SET name=?, discord_id=?, active=?, code_hash=COALESCE(?,code_hash), session_version=session_version+?, revision=revision+1 WHERE id=? AND revision=?")
      .bind(name, discordId || null, active, hash, revoke, id, body.revision));
  }
  return {id, revision: body.revision + 1, ...(code && {code})};
}
async function saveCampaign(env, campaignId, body, accounts) {
  const create = body.action === "createCampaign";
  const id = create ? identifier(body.id, 64) : campaignId;
  const current = await directoryCampaign(env, id);
  const seed = await publishedCampaign(env, id);
  checkRevision(body, current || (seed && {revision: 0}), create);
  const dm = selectAccount(accounts, body.dmAccountId);
  const name = create ? label(body.name) : (current?.name || seed.name);
  const store = db(env);
  if (!current) await write(store.prepare("INSERT INTO wiki_campaigns (id,name,dm_account_id,custom) VALUES (?,?,?,?)").bind(id,name,dm,Number(create)));
  else await write(store.prepare("UPDATE wiki_campaigns SET dm_account_id=?, revision=revision+1 WHERE id=? AND revision=?").bind(dm,id,body.revision));
  return {id, revision: body.revision + 1};
}
async function savePlayer(env, campaignId, body, accounts, services) {
  const id = identifier(body.id), name = label(body.name), active = flag(body.isActive);
  const players = await directoryPlayers(env, campaignId, services, accounts);
  const current = players.find(p => p.id === id);
  checkRevision(body, current, body.action === "createPlayer");
  const owner = current && body.accountId === current.accountId ? current.accountId : selectAccount(accounts, body.accountId);
  const changed = Number(!current || owner !== current.accountId || !current.managed);
  const store = db(env);
  if (!body.revision) await write(store.prepare("INSERT INTO wiki_players (campaign_id,id,name,account_id,active,override_owner,source) VALUES (?,?,?,?,?,?,?)")
    .bind(campaignId,id,name,owner,active,changed,current?.source || "wiki"));
  else await write(store.prepare("UPDATE wiki_players SET name=?, account_id=?, active=?, override_owner=MAX(override_owner,?), revision=revision+1 WHERE campaign_id=? AND id=? AND revision=?")
    .bind(name,owner,active,changed,campaignId,id,body.revision));
  return {id, revision: body.revision + 1};
}
export async function handleDirectoryAdmin(request, env, campaignId, services) {
  const accounts = await accountsForAdmin(env, services);
  if (request.method === "GET") {
    const [campaigns, players, campaign, defaults] = await Promise.all([directoryCatalog(env), directoryPlayers(env, campaignId, services, accounts),
      directoryCampaign(env, campaignId), directorySessionDefaults(env, campaignId)]);
    const session = campaign ? null : await services.currentSession(campaignId);
    return {accounts, players, campaigns: campaigns.campaigns.filter(c => c.enabled !== false), campaignId,
      dmAccountId: campaign?.dm_account_id ?? session?.dmAccountId ?? defaults.dmAccountId ?? "", revision: campaign?.revision || 0};
  }
  if (request.method !== "POST") fail("Metodo non consentito.", 405);
  const body = await request.json().catch(() => null);
  if (!body || (body.campaignId !== undefined && body.campaignId !== campaignId)) fail("Richiesta o campagna non valida.");
  switch (body.action) {
    case "createAccount": case "updateAccount": case "rotateCode": return saveAccount(env, body, accounts, services);
    case "createCampaign": case "assignDm": return saveCampaign(env, campaignId, body, accounts);
    case "createPlayer": case "updatePlayer": return savePlayer(env, campaignId, body, accounts, services);
    default: fail("Operazione sconosciuta.");
  }
}
