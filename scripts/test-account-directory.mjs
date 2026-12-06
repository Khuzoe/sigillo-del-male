import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import worker from "../workers/main-worker/src/index.js";
import {LocalD1} from "./fixtures/local-d1.mjs";

const db = new LocalD1(), kv = new Map(), campaign = "mago-folle", other = "oltre-il-velo", created = "campagna-prova";
const localOrigin = "http://127.0.0.1:5501";
const env = {POLL_DB: db, ACCOUNT_DIRECTORY_ENABLED: "true", JWT_SECRET: "test-directory-session",
  GLOBAL_ADMIN_ACCOUNT_IDS: "admin", GLOBAL_ADMIN_DEVICE_CODE: "GLOBAL-ADMIN-ONLY-TEST-CODE",
  GLOBAL_ADMIN_DISCORD_IDS: "999999999", CAMPAIGN_EDITOR_ACCOUNT_IDS: campaign + ":sommo;" + other + ":dona",
  DEVICE_LOGIN_CODES_SECRET: "SOMMO-TEST||sommo|Sommo;LUCA-TEST|146702612794834944|luca|Luca;DONA-TEST||dona|Dona",
  FE_URL: "https://wiki.test/", SIGILLO_KV: {get: async key => kv.get(key) || null, put: async (k,v) => kv.set(k,v), delete: async k => kv.delete(k)}};
let oauthId = "";
globalThis.fetch = async (target) => {
  const url = new URL(target);
  if (url.hostname === "discord.com" && url.pathname === "/api/oauth2/token") return Response.json({access_token: "mock"});
  if (url.hostname === "discord.com" && url.pathname === "/api/users/@me") return Response.json({id: oauthId, username: "test"});
  assert.equal(url.origin, env.FE_URL.slice(0, -1));
  assert.match(url.pathname, /^\/(?:campaigns\/[a-z-]+\/data\/(next-session|players)|assets\/data\/(campaigns|users))\.json$/);
  return new Response(await readFile(new URL(".." + url.pathname, import.meta.url)));
};
async function call(path, {id = campaign, token, body, status = 200, runtime = env} = {}) {
  const url = new URL(path, "https://worker.test");
  url.searchParams.set("campaign", id);
  const response = await worker.fetch(new Request(url, {method: body ? "POST" : "GET",
    headers: {Origin: localOrigin, "Content-Type": "application/json", ...(token && {Authorization: "Bearer " + token})}, ...(body && {body: JSON.stringify(body)})}), runtime, {});
  const payload = await response.json();
  assert.equal(response.status, status, path + " " + (payload.error || ""));
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), localOrigin, path);
  return payload;
}
const priorSession = await call("/auth/device/login", {body: {code: "LUCA-TEST"}, runtime: {...env, ACCOUNT_DIRECTORY_ENABLED: "false"}});
const npcDirectory = "/api/managed-actors?view=directory";
const routedEnv = {...env, MANAGED_ACTOR_D1_CAMPAIGNS: other};
for (const [path, token] of [["/auth/discord/verify", priorSession.token], ["/api/directory/campaigns"], [npcDirectory]]) {
  const failure = await call(path, {token, runtime: routedEnv, status: 503});
  assert.equal(failure.code, "DIRECTORY_MIGRATION_REQUIRED", path);
  assert(!("stack" in failure));
}
db.database.exec(await readFile(new URL("../workers/main-worker/migrations/0008_account_directory.sql", import.meta.url), "utf8"));
assert.equal((await call("/auth/discord/verify", {token: priorSession.token})).user.accountId, "luca");
assert.deepEqual((await call(npcDirectory, {runtime: routedEnv})).data, []);

const login = async (code, status = 200) => (await call("/auth/device/login", {body: {code}, status})).token;
const admin = await login(env.GLOBAL_ADMIN_DEVICE_CODE), oldDm = await login("SOMMO-TEST"), luca = await login("LUCA-TEST"), dona = await login("DONA-TEST");
const manage = (body, id = campaign, status = 200) => call("/api/admin/directory", {token: admin, body, id, status});
const access = (token, id) => call("/api/campaign/access", {token, id});
const action = (action, fields) => ({action, revision: 0, ...fields});
const verified = async token => (await call("/auth/discord/verify", {token})).user;

await call("/api/admin/directory", {status: 401});
for (const token of [oldDm, luca]) {
  await call("/api/admin/directory", {token, status: 403});
  await call("/api/admin/directory", {token, body: action("assignDm", {dmAccountId: "luca"}), status: 403});
}
const start = await manage();
assert.equal(start.dmAccountId, "sommo");
assert(start.accounts.find(a => a.id === "admin").protected);
assert(start.players.some(p => p.id === "lila"));
assert(!JSON.stringify(start).includes("SOMMO-TEST"));
const addAccount = action("createAccount", {id: "nuova", name: "Nuova", active: true, discordId: "123456789012345678"});
await manage(addAccount);
await manage(addAccount, campaign, 409);
await manage({...addAccount, id: "duplicata"}, campaign, 409);
await manage({...addAccount, id: "riservato", discordId: env.GLOBAL_ADMIN_DISCORD_IDS}, campaign, 403);
await manage(action("updateAccount", {id: "admin", name: "Altro", active: false, discordId: ""}), campaign, 403);
await manage(action("rotateCode", {id: "admin"}), campaign, 403);
const issued = await manage(action("rotateCode", {id: "nuova", revision: 1}));
const nuova = await login(issued.code);
assert.equal((await verified(nuova)).accountId, "nuova");
assert(!JSON.stringify(await manage()).includes(issued.code));
const digest = db.database.prepare("SELECT code_hash FROM wiki_accounts WHERE id='nuova'").get().code_hash;
assert.match(digest, /^[0-9a-f]{64}$/);

const create = action("createCampaign", {id: created, name: "Campagna di prova", dmAccountId: "nuova"});
await manage({...create, id: campaign}, campaign, 409);
await manage(create);
await manage(create, campaign, 409);
const catalog = await call("/api/directory/campaigns");
assert(catalog.campaigns.some(c => c.id === created && c.name === create.name && c.dynamic));
assert.deepEqual(await call("/api/directory/players", {id: created}), []);
assert.deepEqual(await call("/api/directory/data/sessions.json", {id: created}), {sessions: []});
assert.equal((await call("/api/directory/next-session", {id: created})).dmAccountId, "nuova");
assert.equal((await access(nuova, created)).permissions.canManageCampaign, true);
assert.equal((await access(nuova, campaign)).permissions.canManageCampaign, false);
await call("/api/admin/directory", {token: nuova, body: addAccount, id: created, status: 403});

const pollBody = {number: 1, isScheduled: false, dmAccountId: "sommo", availabilityOptions: [], availabilityVotes: []};
await call("/api/session", {id: created, token: nuova, body: pollBody});
assert.equal((await call("/api/directory/next-session", {id: created})).dmAccountId, "nuova");
await manage(action("assignDm", {dmAccountId: "luca", revision: 1}), created);
assert.equal((await access(nuova, created)).permissions.canManageCampaign, false);
assert.equal((await access(luca, created)).permissions.canManageCampaign, true);
await call("/api/session", {id: created, token: nuova, body: pollBody, status: 403});
await call("/api/session", {id: created, token: luca, body: pollBody});
assert.equal(JSON.parse(kv.get("campaign:" + created + ":session/current")).dmAccountId, "luca");
await manage(action("assignDm", {dmAccountId: "nuova"}));
assert.equal((await access(oldDm, campaign)).permissions.isEditor, false);
assert.equal((await access(nuova, campaign)).permissions.isEditor, true);
assert.equal((await access(dona, other)).permissions.isEditor, true);
await manage(action("assignDm", {dmAccountId: "sommo"}), campaign, 409);
await manage(action("assignDm", {dmAccountId: "", revision: 1}));
assert.equal((await access(nuova, campaign)).permissions.isEditor, false);
assert.equal((await access(oldDm, campaign)).permissions.isEditor, false);

const addPlayer = action("createPlayer", {id: "vega", name: "Vega", isActive: true, accountId: "nuova"});
await manage({...addPlayer, accountId: "sconosciuto"}, created, 400);
await manage(addPlayer, created);
const listPlayers = id => call("/api/directory/players", {id});
assert((await listPlayers(created)).some(p => p.id === "vega" && p.accountId === "nuova" && p.standalonePlayer));
assert(!(await listPlayers(other)).some(p => p.id === "vega"));
assert.equal((await call("/api/calendar", {id: created, token: nuova})).permissions.isParticipant, true);
const actor = {id: "world:vega", worldId: "world", actorId: "vega", name: "Vega", actorType: "character", relationshipType: "player",
  campaignId: created, ownerCharacterId: "vega", ownerAccountIds: ["dona"], visibility: {state: "owners"}, revision: 1, definition: {}, media: {}};
kv.set("campaign:" + created + ":managed-actor:world:vega", JSON.stringify(actor));
kv.set("campaign:" + created + ":managed-actors:index", JSON.stringify({data: [actor]}));
assert(!(await listPlayers(created))[0].standalonePlayer);
const viewActor = (token, status = 200) => call("/api/managed-actors/world/vega", {id: created, token, status});
assert.equal((await viewActor(nuova)).data.permissions.isOwner, true);
await viewActor(dona, 403);
await manage({...addPlayer, action: "updatePlayer", accountId: "dona", revision: 1}, created);
await viewActor(nuova, 403);
await viewActor(dona);
assert.equal((await call("/api/calendar", {id: created, token: nuova})).permissions.isParticipant, false);
await manage({...addPlayer, action: "updatePlayer", accountId: "dona", isActive: false, revision: 2}, created);
await viewActor(dona, 403);
assert.equal((await listPlayers(created))[0].isActive, false);
assert.equal((await call("/api/calendar", {id: created, token: dona})).permissions.isParticipant, false);

async function discordSession(discordId, status = 302) {
  oauthId = discordId;
  const url = new URL("/auth/discord/callback?code=mock&state=state", "https://worker.test");
  const resp = await worker.fetch(new Request(url, {headers: {Cookie: "oauth_state=state"}}), {...env,
    DISCORD_CLIENT_ID: "mock", DISCORD_CLIENT_SECRET: "mock", DISCORD_REDIRECT_URI: url.origin + url.pathname}, {});
  assert.equal(resp.status, status, status === 302 && resp.status !== 302 ? await resp.text() : "");
  if (status === 302) return new URLSearchParams(new URL(resp.headers.get("Location")).hash.slice(1)).get("token");
}
const discordToken = await discordSession(addAccount.discordId);
assert.equal((await verified(discordToken)).accountId, "nuova");
const update = {...addAccount, action: "updateAccount", name: "Nome aggiornato", revision: 2};
await manage(update);
assert.equal((await verified(nuova)).global_name, "Nome aggiornato");
await manage({...update, revision: 3, active: false});
assert.equal(await verified(nuova), null);
assert.equal(await verified(discordToken), null);
await login(issued.code, 401);
await discordSession(addAccount.discordId, 403);
await manage({...update, revision: 4, discordId: "123456789012345679"});
assert.equal(await verified(nuova), null);
assert.notEqual((await verified(await discordSession(addAccount.discordId))).accountId, "nuova");
assert.equal((await verified(await discordSession("123456789012345679"))).accountId, "nuova");
const replacement = await manage(action("rotateCode", {id: "nuova", revision: 5}));
await login(issued.code, 401);
await login(replacement.code);
const legacyRotation = await manage(action("rotateCode", {id: "luca"}));
await login("LUCA-TEST", 401);
assert.equal(await verified(luca), null);
await login(legacyRotation.code);
if (process.argv.includes("--browser")) {
  const {testDirectoryPage} = await import("./fixtures/account-directory-browser.mjs");
  await testDirectoryPage(worker, env, admin, dona);
  console.log("Verificati in Chromium il menu admin, i moduli, il roster e la larghezza mobile.");
}
console.log("Account, codici, permessi DM, campagne e assegnazioni giocatore verificati con Worker e SQLite locali.");
