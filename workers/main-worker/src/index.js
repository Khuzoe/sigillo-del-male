import {npcPlanAccess,checkNpcPlan} from "../../../assets/js/shared/npc-native-model.mjs";
import {validatePlan as validateKhuzoePlan} from "../../../assets/js/shared/khuzoe-rules.mjs";
import {validateBinding} from "../../../assets/js/shared/khuzoe-blocks/binding.mjs";
import {checkManifest} from "../../../assets/js/shared/khuzoe-blocks/preflight.mjs";
import {handleImagePrompt} from './image-prompt.js';
import {automationRequests} from './automation-requests.js';
import {handleAutomationProposal} from './automation-proposal.js';
import {handleAiModels, handleAiSettings} from './ai-settings.js';
import { DirectoryError, directoryEnabled, directoryCampaign, directoryCatalog, directoryPlayers, directorySessionDefaults,
  directoryDeviceLogin, directoryDiscordLogin, verifyDirectorySession, prepareRosterReader, assignedOwner,
  directoryPlayerRows, playerOwnership, handleDirectoryAdmin, directoryStarterData } from "./account-directory.js";
import { handleWallDetection } from "./wall-detection.js";
import { storeActivityAnimation, readActivityAnimation, activityAnimationPreviews, prepareActivityAnimationPatches } from "./activity-animations.js";
export { WallDetectionStore } from "./wall-detection.js";
import { discordBotPreferencesKey, handleDiscordBotDmNotifications, normalizeDiscordBotPreferences, sendDiscordBotChannelCard } from "./discord-bot/notifications.js";
import { handleCampaignItemFoundrySync, normalizeCampaignItemsForSiteSave } from "./campaign-items.js";
import { handleCalendarGet, handleLegacyCalendarGet, handleCalendarEventUpsert, handleCalendarEventArchive, handleCalendarClockPost, handleCalendarConfigPost } from "./calendar-v2.js";
import { CalendarStoreBase } from "./calendar-store.js";
import { handleChronicle, chapterPolicy } from "./chronicle.js";
import { handleJournalRelationships } from "./journal-relationships.js";
import { handleAvatarGeneration, normalizeGeneratedAvatarPath, normalizeGeneratedAvatarDocument } from "./avatar-generation.js";
export { AvatarGenerationStore } from "./avatar-generation.js";
import { handleNpcGeneration } from "./npc-generation.js";
import { handleActorPoses } from "./actor-poses.js";
import { ActorCardGeneration, cardKey, handleActorCard, matchesCardSource } from "./actor-card.js";
export { NpcGenerationStore } from "./npc-generation.js";
import { handleDropGeneration } from "./drop-generation.js";
import { handleFoundryMaps } from "./foundry-maps.js";
import { handleCityMaps } from "./city-maps.js";
export { DropGenerationStore } from "./drop-generation.js";
import { handleTileGeneration } from "./tile-generation.js";
export { TileGenerationStore } from "./tile-generation.js";
import { handleAbilityGeneration } from "./ability-generation.js";
import { handleAbilityIcons } from "./ability-icons.js";
import { handleSkillNodeGeneration } from "./skill-node-generation.js";
import { dossierDecorationKey } from "./dossier-generation.js";
import { handleAbilityTranslations } from './ability-translations.js';
export { AbilityGenerationStore } from "./ability-generation.js";
import { D1PollStore, PollStorageError } from "./poll-store.js";
import { SkillTreeStateStore, skillTreeSubjectId } from "./skill-tree-store.js";
import { SkillTreeDefinitionStore } from "./skill-tree-definition-store.js";
import { managedActorStorageEnvironment, managedActorD1Enabled, managedActorWritesPaused, campaignItemsD1Enabled, campaignItemsWritesPaused, ManagedActorStorageError } from "./managed-actor-store.js";
import { npcNativeSnapshotD1Enabled, npcNativeSnapshotKey, validateNpcNativeSnapshot, saveNpcNativeSnapshot, NPC_NATIVE_SNAPSHOT_MAX_BYTES } from "./npc-native-snapshot.js";
import { NPC_NATIVE_EDITOR_VERSION, nativeEntities, nativeFindDocument, nativeTargetKey, nativeValidateChanges, nativePatchConflict, nativeEditorSource, nativeEqual } from "../../../assets/js/shared/npc-native-model.mjs";
import {requireLegendaryReceiver} from "../../../assets/js/shared/npc-legendary-use.mjs";
import {validateNativeAbilityItem} from "../../../assets/js/shared/npc-native-ability.mjs";
import { handleEconomyGet, handleEconomyPost } from "./economy-v1.js";
import { actorKey as npcFormKey, eligibleNpc, groupFor, updateForms, visibleForms } from "./npc-forms.js";
export { FoundrySyncHub } from "./foundry-sync-hub.js";

const application = {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(handleSessionStartNotifications(env));
    ctx.waitUntil(handleDiscordBotDmNotifications(event, env));
  },

  async fetch(request, env, ctx) {
    async function dispatch() {
      const url = new URL(request.url);
      const corsHeaders = isPublicMediaReadRequest(request, url)
        ? publicMediaCorsHeaders()
        : corsHeadersFor(request, env);
      const queryCampaignId = getCampaignIdFromUrl(url);

      // Preflight CORS
      if (request.method === "OPTIONS") {
        if (request.headers.get("Origin") && !corsHeaders["Access-Control-Allow-Origin"]) {
          return json({ ok: false, error: "Origin not allowed" }, 403, corsHeaders);
        }
        return new Response(null, { headers: corsHeaders });
      }

      if (url.pathname === "/api/admin/directory" || url.pathname.startsWith("/api/directory/")) {
        const headers = {...corsHeaders, "Cache-Control": "private, no-store"};
        const admin = url.pathname === "/api/admin/directory";
        if (admin) {
          const user = await requireUser(request, env, headers);
          if (user instanceof Response) return user;
          if (!isAuthenticatedGlobalAdmin(user, env)) return json({error: "Accesso riservato all’amministratore globale."}, 403, headers);
        }
        if (!directoryEnabled(env)) return json({error: "Registro amministrativo non attivo."}, 503, headers);
        const selected = url.searchParams.get("campaign") ?? url.searchParams.get("campaignId");
        if (selected !== null && selected !== queryCampaignId) return json({error: "ID campagna non valido."}, 400, headers);
        const services = {
          actors: async id => (safeJsonParse(await env.SIGILLO_KV.get(managedActorIndexKey(id)))?.data || []),
          currentSession: async id => safeJsonParse(await readPollSessionRaw(env, id)),
          protected: (id, discordId) => isExplicitDataAdmin(id, discordId, env),
          adminIds: admin ? normalizeDelimitedStringList([env.GLOBAL_ADMIN_ACCOUNT_IDS, env.DATA_ADMIN_ACCOUNT_IDS, env.SITE_ADMIN_ACCOUNT_IDS].filter(Boolean).join(",")).map(sanitizeAccountId) : [],
          deviceEntries: admin ? deviceLoginCodeEntries(env) : []
        };
        if (admin) return json(await handleDirectoryAdmin(request, env, queryCampaignId, services), 200, headers);
        if (request.method !== "GET") return json({error: "Metodo non consentito."}, 405, headers);
        if (url.pathname.startsWith("/api/directory/data/")) return json(await directoryStarterData(env, queryCampaignId, url.pathname.slice("/api/directory/data/".length)), 200, headers);
        switch (url.pathname) {
          case "/api/directory/campaigns": return json(await directoryCatalog(env), 200, headers);
          case "/api/directory/players": return json(await directoryPlayers(env, queryCampaignId, services), 200, headers);
          case "/api/directory/next-session": return json(await directorySessionDefaults(env, queryCampaignId), 200, headers);
          default: return json({error: "Risorsa non trovata."}, 404, headers);
        }
      }

      if (url.pathname === '/api/admin/ai-settings' || url.pathname === '/api/admin/ai-models') {
        const user = await requireUser(request, env, corsHeaders);
        if (user instanceof Response) return user;
        if (!isAuthenticatedGlobalAdmin(user, env)) return json({error: 'Accesso riservato all’admin globale.'}, 403, corsHeaders);
        return url.pathname === '/api/admin/ai-models' ? handleAiModels(request, env, corsHeaders) : handleAiSettings(request, env, corsHeaders);
      }

      if (url.pathname === '/api/automation-requests') {
        const headers = {...corsHeaders, "Cache-Control":"private, no-store"};
        const respond = (data,status) => json(data,status,headers);
        const user = await requireUser(request,env,headers);
        if (user instanceof Response) return user;
        if (url.searchParams.get("campaign") !== queryCampaignId) return respond({error:"Seleziona la campagna."},400);
        if (!await isAuthenticatedCampaignContentEditor(user,env,queryCampaignId)) return respond({error:"Riservato al DM."},403);
        return automationRequests(request,{
          db:env.POLL_DB, campaignId:queryCampaignId, who:getAuthenticatedAccountId(user,env),
          admin:isAuthenticatedGlobalAdmin(user,env),
          loadActor:async (world,actor) => {
            const raw = await env.SIGILLO_KV.get(managedActorDocumentKey(queryCampaignId,world,actor));
            return safeJsonParse(raw);
          }
        },respond);
      }

      if (url.pathname === '/api/ai/automations') {
        return handleAutomationProposal(request,env,corsHeaders,{
          requireUser: req => requireUser(req,env,corsHeaders),
          isEditor: user => isAuthenticatedCampaignContentEditor(user,env,queryCampaignId)
        });
      }

      if (url.pathname === '/api/ai/image-prompt') {
        return handleImagePrompt(request, queryCampaignId, env, corsHeaders, {
          requireUser: req => requireUser(req, env, corsHeaders),
          isEditor: user => isAuthenticatedCampaignContentEditor(user, env, queryCampaignId),
          isOwner: (user, actor) => isManagedActorOwner(actor, user, env),
          readActor: async (worldId, actorId) => safeJsonParse(await env.SIGILLO_KV.get(
            managedActorDocumentKey(queryCampaignId, worldId, actorId))),
          readProfile: async (route, actor, user, editor) => {
            const profile = await readManagedDossierProfile(actor, queryCampaignId, route, env);
            if (!canReadManagedActorProfile(profile, user, editor, actor, env)) return null;
            return filterManagedActorProfileForReader(profile, user, editor, actor, env);
          }
        });
      }

      const wallRoute = url.pathname.match(/^\/api\/assets\/walls(?:\/([a-f0-9-]{36})(?:\/(stop))?)?$/i);
      if (wallRoute) {
        const result = await handleWallDetection(request, { id: wallRoute[1], action: wallRoute[2] }, queryCampaignId, env, {
          requireUser: req => requireUser(req, env, corsHeaders),
          isEditor: (user, campaignId) => isAuthenticatedCampaignContentEditor(user, env, campaignId),
          accountId: user => getAuthenticatedAccountId(user, env),
        });
        const headers = new Headers(result.headers);
        Object.entries(corsHeaders).forEach(([key, value]) => headers.set(key, value));
        return new Response(result.body, { status: result.status, headers });
      }

      const tileGenerationRoute = url.pathname.match(/^\/api\/tiles\/generations(?:\/([a-f0-9-]{36})\/(source|preview|stop|placed|reference-(?:[1-9]|1[0-5])))?$/i);
      if (tileGenerationRoute) {
        const result = await handleTileGeneration(request, {jobId:tileGenerationRoute[1],action:tileGenerationRoute[2]}, queryCampaignId, env, {
          requireUser: req => requireUser(req, env, corsHeaders),
          isEditor: (user, campaignId) => isAuthenticatedCampaignContentEditor(user, env, campaignId),
          accountId: user => getAuthenticatedAccountId(user, env),
        });
        const headers = new Headers(result.headers);
        Object.entries(corsHeaders).forEach(([key,value])=>headers.set(key,value));
        return new Response(result.body,{status:result.status,headers});
      }

      if (url.pathname === "/media/upload" && request.method === "POST") {
        return handleMediaUpload(request, env, corsHeaders);
      }

      if (url.pathname === "/api/managed-actors/storage/status" && request.method === "GET") {
        const user = await requireUser(request, env, corsHeaders);
        if (user instanceof Response) return user;
        if (!isAuthenticatedGlobalAdmin(user, env)) return json({ ok: false, error: "Forbidden" }, 403, corsHeaders);
        const enabled = managedActorD1Enabled(env, queryCampaignId);
        const state = env.POLL_DB ? await env.POLL_DB.prepare(`SELECT i.*,
          (SELECT COUNT(*) FROM managed_actor_documents d WHERE d.campaign_id = i.campaign_id AND d.present = 1 AND d.kind = 'actor') AS actors,
          (SELECT COUNT(*) FROM managed_actor_commands c WHERE c.campaign_id = i.campaign_id AND c.present = 1) AS activeCommands,
          (SELECT COUNT(*) FROM managed_actor_command_receipts r WHERE r.campaign_id = i.campaign_id) AS receipts
          FROM managed_actor_imports i WHERE i.campaign_id = ?`).bind(queryCampaignId).first() : null;
        return json({ ok: true, campaignId: queryCampaignId, source: enabled ? "d1" : "kv", writesPaused: managedActorWritesPaused(env, queryCampaignId), state }, 200,
          { ...corsHeaders, "Cache-Control": "private, no-store" });
      }

      if (url.pathname === "/media/copy-folder" && request.method === "POST") {
        return handleMediaCopyFolder(request, env, corsHeaders);
      }

      if (url.pathname.startsWith("/media/") && (request.method === "GET" || request.method === "HEAD")) {
        if (/^\/media\/campaigns\/[a-z0-9_-]+\/managed-actors\/[a-z0-9_-]+\/[a-z0-9_-]+\/animations\/[a-f0-9]{64}\.webm$/.test(url.pathname)) {
          return readActivityAnimation(request, env.MEDIA_BUCKET, url.pathname.slice(7), corsHeaders);
        }
        return handleMediaGet(request, env, corsHeaders);
      }

      if (url.pathname === "/api/foundry/asset-snapshot" && request.method === "POST") {
        return handleFoundryAssetSnapshot(request, queryCampaignId, env, corsHeaders);
      }

      if (url.pathname === "/api/campaign-items/foundry-sync" && request.method === "POST") {
        return handleCampaignItemFoundrySync(request, queryCampaignId, env, corsHeaders);
      }
      if (/^\/api\/city-maps(?:\/|$)/.test(url.pathname)) {
        return await handleCityMaps(request, queryCampaignId, env, {
          requireUser: req => requireUser(req, env, corsHeaders),
          isEditor: (user, campaignId) => isAuthenticatedCampaignContentEditor(user, env, campaignId),
          accountId: user => getAuthenticatedAccountId(user, env),
          canReadPlayer: async (user, campaignId) => (await getEditableCharacterIdsForAccount(env, campaignId, getAuthenticatedAccountId(user, env))).size > 0,
        }, corsHeaders);
      }
      if (/^\/api\/foundry-maps(?:\/|$)/.test(url.pathname)) {
        try {
          return await handleFoundryMaps(request, queryCampaignId, env, {
            requireUser: req => requireUser(req, env, corsHeaders),
            isFoundry: req => isFoundrySyncSecretAuthorized(req, env),
            isEditor: (user, campaignId) => isAuthenticatedCampaignContentEditor(user, env, campaignId),
            canReadPlayer: async (user, campaignId) => (await getEditableCharacterIdsForAccount(env, campaignId, getAuthenticatedAccountId(user, env))).size > 0,
          }, corsHeaders);
        } catch {
          return json({ ok: false, error: "Mappe Foundry temporaneamente non disponibili." }, 503, {
            ...corsHeaders, "Cache-Control": "private, no-store",
          });
        }
      }
      if (url.pathname === "/api/discord/share-card" && request.method === "POST") {
        return handleDiscordShareCard(request, queryCampaignId, env, corsHeaders);
      }
      if (url.pathname === "/api/npc-categories" && request.method === "GET") {
        return handleNpcCategoriesGet(request, queryCampaignId, env, corsHeaders);
      }
      if (url.pathname === "/api/npc-categories" && request.method === "POST") {
        return handleNpcCategoriesPost(request, queryCampaignId, env, corsHeaders);
      }
      if (url.pathname === "/api/item-categories" && request.method === "GET") {
        return handleItemCategoriesGet(request, queryCampaignId, env, corsHeaders);
      }
      if (url.pathname === "/api/item-categories" && request.method === "POST") {
        return handleItemCategoriesPost(request, queryCampaignId, env, corsHeaders, ctx);
      }
      if (calendarRoute(request) && env.CALENDAR_STORE) {
        return env.CALENDAR_STORE.get(env.CALENDAR_STORE.idFromName(queryCampaignId)).fetch(request);
      }
      if (url.pathname === "/api/calendar" && request.method === "GET") {
        return handleCalendarGet(request, queryCampaignId, env, corsHeaders, calendarServices());
      }
      if (url.pathname === "/api/calendar/events/upsert" && request.method === "POST") {
        return handleCalendarEventUpsert(request, queryCampaignId, env, corsHeaders, calendarServices());
      }
      if (url.pathname === "/api/calendar/events/archive" && request.method === "POST") {
        return handleCalendarEventArchive(request, queryCampaignId, env, corsHeaders, calendarServices());
      }
      if (url.pathname === "/api/calendar/clock" && request.method === "POST") {
        return handleCalendarClockPost(request, queryCampaignId, env, corsHeaders, calendarServices());
      }
      if (url.pathname === "/api/calendar/config" && request.method === "POST") {
        return handleCalendarConfigPost(request, queryCampaignId, env, corsHeaders, calendarServices());
      }
      if (url.pathname === "/api/economy" && request.method === "GET") {
        return handleEconomyGet(request, queryCampaignId, env, corsHeaders, economyServices());
      }
      if (url.pathname === "/api/economy" && request.method === "POST") {
        return handleEconomyPost(request, queryCampaignId, env, corsHeaders, economyServices(), ctx);
      }

      if (url.pathname === "/api/missions" && request.method === "GET") {
        return handleMissionsGet(request, queryCampaignId, env, corsHeaders);
      }
      if (url.pathname === "/api/missions/bootstrap" && request.method === "POST") {
        return handleMissionsBootstrap(request, queryCampaignId, env, corsHeaders);
      }
      if (url.pathname === "/api/missions/upsert" && request.method === "POST") {
        return handleMissionUpsert(request, queryCampaignId, env, corsHeaders);
      }
      if (url.pathname === "/api/missions/progress" && request.method === "POST") {
        return handleMissionProgress(request, queryCampaignId, env, corsHeaders);
      }
      if (url.pathname === "/api/chronicle" || url.pathname.startsWith("/api/chronicle/")) {
        return handleChronicle(request, queryCampaignId, env, corsHeaders, calendarServices({ requireRoster: true }));
      }
      if (url.pathname === "/api/session-journal/relationships") {
        return handleJournalRelationships(request, queryCampaignId, env, corsHeaders, {
          ...calendarServices({ requireRoster: true }), isAuthenticatedGlobalAdmin,
          async journal() {
            const doc = await readSessionJournalDocument(queryCampaignId, env);
            if (doc?.invalid) throw new Error("Diario non valido");
            return (doc?.data || []).map((s, index) => normalizeSessionJournalRecord(s, { index })).filter(Boolean);
          }
        });
      }
      if (url.pathname === "/api/session-journal" && request.method === "GET") {
        return handleSessionJournalGet(request, queryCampaignId, env, corsHeaders);
      }
      if (url.pathname === "/api/session-journal/bootstrap" && request.method === "POST") {
        return handleSessionJournalBootstrap(request, queryCampaignId, env, corsHeaders);
      }
      if (url.pathname === "/api/session-journal/upsert" && request.method === "POST") {
        return handleSessionJournalUpsert(request, queryCampaignId, env, corsHeaders);
      }
      const suggestionRouteMatch = url.pathname.match(/^(\/api\/managed-actors\/[^/]+\/[^/]+)\/ability-suggestions(?:\/([a-f0-9-]{36})\/(discard))?$/i);
      const iconRouteMatch = url.pathname.match(/^(\/api\/managed-actors\/[^/]+\/[^/]+)\/ability-icons(?:\/([a-f0-9-]{36})\/(preview|confirm|stop)|\/(concepts)(?:\/([a-f0-9]{64}\.(?:png|jpg|webp)))?)?$/i);
      const translationRouteMatch = url.pathname.match(/^(\/api\/managed-actors\/[^/]+\/[^/]+)\/ability-translations(?:\/([a-f0-9-]{36})\/(confirm|stop))?$/i);
      const abilityRouteMatch = suggestionRouteMatch || iconRouteMatch || translationRouteMatch || url.pathname.match(/^(\/api\/managed-actors\/[^/]+\/[^/]+)\/ability-generation(?:\/([a-f0-9-]{36})\/(preview|save|icon|confirm|stop|reopen))?$/i);
      if (abilityRouteMatch) {
        const actorRoute = matchManagedActorRoute(abilityRouteMatch[1]);
        if (!actorRoute) return json({ ok: false, error: "Invalid actor" }, 400, corsHeaders);
        const result = await (translationRouteMatch ? handleAbilityTranslations : iconRouteMatch ? handleAbilityIcons : handleAbilityGeneration)(request, { ...actorRoute, purpose: suggestionRouteMatch ? "suggestions" : "ability", jobId: abilityRouteMatch[2], action: abilityRouteMatch[3] || iconRouteMatch?.[4], uploadId: iconRouteMatch?.[5] }, queryCampaignId, env, {
          accountId: user => getAuthenticatedAccountId(user, env) || getAuthenticatedDiscordId(user),
          requireUser: (req) => requireUser(req, env, corsHeaders),
          isEditor: (user, campaignId) => isAuthenticatedCampaignContentEditor(user, env, campaignId),
          isOwner: (user, actor) => isManagedActorOwner(actor, user, env),
          nativeGenerationEnabled:npcNativeSnapshotD1Enabled(env,queryCampaignId),
          readActor: async (campaignId, route) => safeJsonParse(await env.SIGILLO_KV.get(managedActorDocumentKey(campaignId, route.worldId, route.actorId))),
          readNativeActor: async (campaignId,route) => npcNativeSnapshotD1Enabled(env,campaignId)
            ? safeJsonParse(await env.SIGILLO_KV.get(npcNativeSnapshotKey(campaignId,route.worldId,route.actorId))) : null,
          readNativeCommands: async (campaignId,route) => npcNativeSnapshotD1Enabled(env,campaignId)
            ? readManagedActorCommandQueue(await env.SIGILLO_KV.get(managedActorCommandQueueKey(campaignId,route.worldId)),campaignId,route.worldId).commands.filter(command=>command.actorId===route.actorId) : [],
          readCommands: async (campaignId,route) => readManagedActorCommandQueue(await env.SIGILLO_KV.get(managedActorCommandQueueKey(campaignId,route.worldId)),campaignId,route.worldId).commands.filter(command=>command.actorId===route.actorId),
          enqueueItemAi: (body, requestId) => finishManagedActorMutation(handleManagedActorCommandEnqueue(new Request(request.url, {method:'POST',headers:request.headers,body:JSON.stringify(body)}),actorRoute,queryCampaignId,env,corsHeaders,ctx,requestId),env,corsHeaders),
          enqueueNativeEditor: body => finishManagedActorMutation(handleNpcNativeEditor(new Request(request.url,{method:"POST",headers:request.headers,body:JSON.stringify(body)}),actorRoute,queryCampaignId,env,corsHeaders,ctx,true),env,corsHeaders),
          enqueueNativeSheet: body => finishManagedActorMutation(handleNpcNativeSheet(request,actorRoute,queryCampaignId,env,corsHeaders,ctx,body),env,corsHeaders),
          commandForReader: command => managedActorCommandForReader(command,false),
          enqueue: (body) => finishManagedActorMutation(handleManagedActorCommandEnqueue(new Request(request.url, {method: "POST", headers: request.headers, body: JSON.stringify(body)}), actorRoute, queryCampaignId, env, corsHeaders, ctx), env, corsHeaders),
        });
        const headers = new Headers(result.headers);
        Object.entries(corsHeaders).forEach(([key, value]) => headers.set(key, value));
        return new Response(result.body, {status: result.status, headers});
      }
      const dropRouteMatch = url.pathname.match(/^(\/api\/managed-actors\/[^/]+\/[^/]+)\/drop-generation(?:\/([a-f0-9-]{36})\/(?:(confirm)|(preview|retry)\/(ai-drop-[a-f0-9-]{36}-[1-5])))?$/i);
      if (dropRouteMatch) {
        const actorRoute = matchManagedActorRoute(dropRouteMatch[1]);
        if (!actorRoute) return json({ ok: false, error: "Invalid actor" }, 400, corsHeaders);
        const result = await handleDropGeneration(request, {
          ...actorRoute, jobId: dropRouteMatch[2], action: dropRouteMatch[3] || dropRouteMatch[4], itemId: dropRouteMatch[5],
        }, queryCampaignId, env, {
          requireUser: req => requireUser(req, env, corsHeaders),
          isEditor: (user, campaignId) => isAuthenticatedCampaignContentEditor(user, env, campaignId),
          readActor: async () => safeJsonParse(await env.SIGILLO_KV.get(managedActorDocumentKey(queryCampaignId, actorRoute.worldId, actorRoute.actorId))),
          catalogChanged: revision => scheduleFoundryLiveInvalidation(ctx, env, {
            campaignId: queryCampaignId, collections: ["campaign-items"], reason: "npc-drop-catalog", revision,
          }),
          enqueue: (actor, user, records) => finishManagedActorMutation(
            enqueueNpcDropItems(env, ctx, queryCampaignId, actorRoute, actor, user, records), env, corsHeaders,
          ),
        });
        const headers = new Headers(result.headers);
        Object.entries(corsHeaders).forEach(([key, value]) => headers.set(key, value));
        return new Response(result.body, { status: result.status, headers });
      }
      const npcGenerationRoute = url.pathname.match(/^\/api\/npc-generation(?:\/([a-f0-9-]{36})\/(avatar|token|idle|hover|retry-token|generate-idle|generate-hover|use-idle|confirm|stop)|\/(concepts)(?:\/([a-f0-9]{64}\.(?:png|jpg|webp)))?)?$/i);
      if (npcGenerationRoute) {
        const result = await handleNpcGeneration(request, { jobId: npcGenerationRoute[1], action: npcGenerationRoute[2] || npcGenerationRoute[3], uploadId: npcGenerationRoute[4] }, queryCampaignId, env, {
          requireUser: req => requireUser(req, env, corsHeaders),
          isEditor: (user, campaignId) => isAuthenticatedCampaignContentEditor(user, env, campaignId),
          accountId: user => getAuthenticatedAccountId(user, env),
          readActor: async (campaignId, route) => safeJsonParse(await env.SIGILLO_KV.get(managedActorDocumentKey(campaignId, route.worldId, route.actorId))),
          readCategories: async campaignId => (await readNpcCategoryRegistry(env, campaignId)).categories,
          nameConflict: (campaignId, worldId, name, clientId) => managedActorCreateNameConflict(env, campaignId, worldId, name, { clientId }),
          enqueue: (body, creationId, includePoses) => finishManagedActorMutation(handleManagedActorCreateRequestEnqueue(new Request(request.url, {
            method: "POST", headers: request.headers, body: JSON.stringify(body),
          }), queryCampaignId, env, corsHeaders, ctx, { creationRequestId: creationId, includePoses }), env, corsHeaders),
        });
        const headers = new Headers(result.headers);
        Object.entries(corsHeaders).forEach(([key, value]) => headers.set(key, value));
        return new Response(result.body, { status: result.status, headers });
      }
      const avatarRouteMatch = url.pathname.match(/^(\/api\/managed-actors\/[^/]+\/[^/]+)\/(avatar|token|card)-generation(?:\/([a-f0-9-]{36})\/(preview|confirm|stop))?$/i);
      const poseRouteMatch = url.pathname.match(/^(\/api\/managed-actors\/[^/]+\/[^/]+)\/poses(?:\/(upload)|\/([a-f0-9-]{36})\/(idle|hover|confirm|stop))?$/i);
      if (avatarRouteMatch || poseRouteMatch) {
        const match = avatarRouteMatch || poseRouteMatch;
        const actorRoute = matchManagedActorRoute(match[1]);
        if (!actorRoute) return json({ ok: false, error: "Invalid actor" }, 400, corsHeaders);
        const handler = poseRouteMatch ? handleActorPoses : avatarRouteMatch[2].toLowerCase() === "card" ? handleActorCard : handleAvatarGeneration;
        const result = await handler(request, { ...actorRoute, slot: avatarRouteMatch?.[2].toLowerCase(), jobId: match[3], action: match[4] || poseRouteMatch?.[2] }, queryCampaignId, env, {
          requireUser: (req) => requireUser(req, env, corsHeaders),
          accountId: user => getAuthenticatedAccountId(user, env),
          isEditor: (user, campaignId) => isAuthenticatedCampaignContentEditor(user, env, campaignId),
          isOwner: (user, actor) => isManagedActorOwner(actor, user, env),
          readActor: async (campaignId, route) => safeJsonParse(await env.SIGILLO_KV.get(managedActorDocumentKey(campaignId, route.worldId, route.actorId))),
          saveActor: (body) => finishManagedActorMutation(handleManagedActorPost(new Request(request.url, {
            method: "POST", headers: request.headers, body: JSON.stringify(body),
          }), actorRoute, queryCampaignId, env, corsHeaders, ctx), env, corsHeaders),
        });
        const headers = new Headers(result.headers);
        Object.entries(corsHeaders).forEach(([key, value]) => headers.set(key, value));
        return new Response(result.body, { status: result.status, headers });
      }
      const animationUpload = url.pathname.match(/^(\/api\/managed-actors\/[a-z0-9_-]{1,96}\/[a-z0-9_-]{1,96})\/activity-animations$/);
      if (animationUpload && request.method === 'POST') {
        const route = matchManagedActorRoute(animationUpload[1]);
        if (!route) return json({ok:false,error:'Identità NPC non valida.'},400,corsHeaders);
        if (!isFoundrySyncSecretAuthorized(request, env)) {
          const user = await requireUser(request, env, corsHeaders);
          if (user instanceof Response) return user;
          const actor = safeJsonParse(await env.SIGILLO_KV.get(managedActorDocumentKey(queryCampaignId,route.worldId,route.actorId)));
          if (actor?.actorType !== 'npc' || !await isAuthenticatedCampaignContentEditor(user,env,queryCampaignId) && !isManagedActorOwner(actor,user,env)) {
            return json({ok:false,error:'Permesso di modifica NPC richiesto.'},403,corsHeaders);
          }
        }
        return storeActivityAnimation(request, env.MEDIA_BUCKET, queryCampaignId, route, corsHeaders);
      }
      const nativeEditorMatch = url.pathname.match(/^(\/api\/managed-actors\/[^/]+\/[^/]+)\/editor$/);
      if (nativeEditorMatch) {
        const actorRoute = matchManagedActorRoute(nativeEditorMatch[1]);
        if (!actorRoute) return json({ok:false,error:"Invalid actor"},400,corsHeaders);
        return handleNpcNativeEditor(request, actorRoute, queryCampaignId, env, corsHeaders, ctx);
      }
      const nativeSnapshotMatch = url.pathname.match(/^(\/api\/managed-actors\/[^/]+\/[^/]+)\/snapshot$/);
      if (nativeSnapshotMatch) {
        const actorRoute = matchManagedActorRoute(nativeSnapshotMatch[1]);
        if (!actorRoute) return json({ ok: false, error: "Invalid actor" }, 400, corsHeaders);
        return handleNpcNativeSnapshot(request, actorRoute, queryCampaignId, env, corsHeaders);
      }
      const managedActorRoute = matchManagedActorRoute(url.pathname);
      const managedActorLegacyAdoptRoute = matchManagedActorLegacyAdoptRoute(url.pathname);
      const managedActorProfileRoute = matchManagedActorProfileRoute(url.pathname);
      if (url.pathname.endsWith("/forms") && ["GET", "POST"].includes(request.method)) {
        const route = matchManagedActorRoute(url.pathname.slice(0, -6));
        if (route) return handleNpcForms(request, route, queryCampaignId, env, corsHeaders);
      }
      const managedActorProfileResolveRoute = matchManagedActorProfileResolveRoute(url.pathname);
      const managedActorRuntimeRoute = matchManagedActorRuntimeRoute(url.pathname);
      const managedActorRelationshipRoute = matchManagedActorRelationshipRoute(url.pathname);
      const managedActorCommandRoute = matchManagedActorCommandRoute(url.pathname);
      const managedActorCommandBatchRoute = matchManagedActorCommandBatchRoute(url.pathname);
      if (url.pathname === "/api/managed-actor-create-requests" && request.method === "POST") {
        return handleManagedActorCreateRequestEnqueue(request, queryCampaignId, env, corsHeaders, ctx);
      }
      const renameCreateRequest = url.pathname.match(/^\/api\/managed-actor-create-requests\/([a-f0-9-]{36})\/rename$/i);
      if (renameCreateRequest && request.method === "POST") {
        return handleManagedActorCreateRequestEnqueue(request, queryCampaignId, env, corsHeaders, ctx, { renameRequestId: renameCreateRequest[1] });
      }
      if (url.pathname === "/api/managed-actor-create-requests/check-name" && request.method === "GET") {
        const user = await requireUser(request, env, corsHeaders);
        if (user instanceof Response) return user;
        if (!await isAuthenticatedCampaignContentEditor(user, env, queryCampaignId)) return json({ ok: false, error: "Permesso di modifica NPC richiesto." }, 403, corsHeaders);
        const worldId = sanitizeManagedActorId(url.searchParams.get("world"));
        const name = (url.searchParams.get("name") || "").trim();
        if (!worldId || !name || name.length > 180) return json({ ok: false, error: "Controlla il nome e il mondo Foundry." }, 400, corsHeaders);
        const conflict = await managedActorCreateNameConflict(env, queryCampaignId, worldId, name);
        return json({ ok: true, conflict }, 200, { ...corsHeaders, "Cache-Control": "private, no-store" });
      }
      if (managedActorCommandRoute && request.method === "POST") {
        return handleManagedActorCommandEnqueue(request, managedActorCommandRoute, queryCampaignId, env, corsHeaders, ctx);
      }
      if (managedActorCommandBatchRoute?.action === "ack" && request.method === "POST") {
        return handleManagedActorCommandAck(request, managedActorCommandBatchRoute, queryCampaignId, env, corsHeaders, ctx);
      }
      if (managedActorCommandBatchRoute?.action === "list" && request.method === "GET") {
        return handleManagedActorCommandList(request, managedActorCommandBatchRoute, queryCampaignId, env, corsHeaders);
      }
      if (managedActorProfileResolveRoute && request.method === "GET") {
        return handleManagedActorProfileResolveGet(request, managedActorProfileResolveRoute, queryCampaignId, env, corsHeaders);
      }
      if (managedActorProfileRoute && request.method === "GET") {
        return handleManagedActorProfileGet(request, managedActorProfileRoute, queryCampaignId, env, corsHeaders);
      }
      if (managedActorProfileRoute && request.method === "POST") {
        return handleManagedActorProfilePost(request, managedActorProfileRoute, queryCampaignId, env, corsHeaders, ctx);
      }
      if (managedActorRuntimeRoute && request.method === "POST") {
        return handleManagedActorRuntimePost(request, managedActorRuntimeRoute, queryCampaignId, env, corsHeaders);
      }
      if (managedActorRelationshipRoute && request.method === "POST") {
        return handleManagedActorRelationshipPost(request, managedActorRelationshipRoute, queryCampaignId, env, corsHeaders, ctx);
      }
      if (managedActorLegacyAdoptRoute && request.method === "POST") {
        return handleManagedActorLegacyAdopt(request, managedActorLegacyAdoptRoute, queryCampaignId, env, corsHeaders);
      }
      if (managedActorRoute && request.method === "POST") {
        return handleManagedActorPost(request, managedActorRoute, queryCampaignId, env, corsHeaders, ctx);
      }
      if (managedActorRoute && request.method === "GET") {
        return handleManagedActorGet(request, managedActorRoute, queryCampaignId, env, corsHeaders);
      }
      if (url.pathname === "/api/managed-actors" && request.method === "GET") {
        return handleManagedActorIndexGet(request, queryCampaignId, env, corsHeaders);
      }
      if (url.pathname === "/api/campaign/access" && request.method === "GET") {
        return handleCampaignAccessGet(request, queryCampaignId, env, corsHeaders);
      }
      if (url.pathname === "/api/poll-icons" && ["GET", "POST"].includes(request.method)) {
        return handlePollIcons(request, queryCampaignId, env, corsHeaders);
      }

      if (url.pathname === "/api/polls/storage/export" && request.method === "GET") {
        const user = await requireUser(request, env, corsHeaders);
        if (user instanceof Response) return user;
        if (!isAuthenticatedGlobalAdmin(user, env)) return json({ ok: false, error: "Solo admin." }, 403, corsHeaders);
        const storage = pollStorage(env, queryCampaignId);
        if (!storage) return json({ ok: false, error: "D1 non attivo per questa campagna." }, 409, corsHeaders);
        return json(await storage.exportCampaign(), 200, { ...corsHeaders, "Cache-Control": "private, no-store" });
      }

      if (url.pathname === "/api/skill-tree-states/storage/export" && request.method === "GET") {
        const user = await requireUser(request, env, corsHeaders);
        if (user instanceof Response) return user;
        if (!isAuthenticatedGlobalAdmin(user, env)) return json({ ok: false, error: "Solo admin." }, 403, corsHeaders);
        const storage = skillTreeStorage(env, queryCampaignId);
        if (!storage) return json({ ok: false, error: "D1 non attivo per questa campagna." }, 409, corsHeaders);
        return json(await storage.exportCampaign(), 200, { ...corsHeaders, "Cache-Control": "private, no-store" });
      }

      const skillNodeRoute = url.pathname.match(/^\/api\/skill-trees\/generate-node(?:\/([a-f\d-]{36})(?:\/(preview|stop))?|\/(concepts)(?:\/([a-f0-9]{64}\.(?:png|jpg|webp)))?)?$/i);
      const itemArtRoute = url.pathname.match(/^\/api\/items\/generate(?:\/([a-f\d-]{36})(?:\/(preview|stop))?|\/(concepts)(?:\/([a-f0-9]{64}\.(?:png|jpg|webp)))?)?$/i);
      const dossierRoute = url.pathname.match(/^\/api\/managed-actors\/([\w-]{1,128})\/([\w-]{1,128})\/dossier-ai(?:\/([a-f\d-]{36})(?:\/(preview|stop))?|\/(concepts)(?:\/([a-f0-9]{64}\.(?:png|jpg|webp)))?)?$/i);
      if (skillNodeRoute || itemArtRoute || dossierRoute) {
        const user = await requireUser(request, env, corsHeaders);
        if (user instanceof Response) return user;
        const isEditor = await isAuthenticatedCampaignContentEditor(user, env, queryCampaignId);
        let dossier;
        if (dossierRoute) {
          const [, worldId, actorId] = dossierRoute;
          const actor = safeJsonParse(await env.SIGILLO_KV.get(managedActorDocumentKey(queryCampaignId,worldId,actorId)));
          if (!actor || (!isEditor && !isManagedActorOwner(actor,user,env))) return json({ok:false,error:"Non puoi modificare questo dossier."},403,corsHeaders);
          dossier = {worldId, actorId, name:actor.name, isEditor,
            readProfile:async () => safeJsonParse(await env.SIGILLO_KV.get(managedActorProfileKey(queryCampaignId,worldId,actorId))),
            ownerVisibility:blocks => managedDossierOwnerVisibility(blocks, actor, queryCampaignId, {worldId,actorId}, env)};
        } else if (!isEditor) return json({ok: false, error: "Generazione riservata al DM della campagna."}, 403, corsHeaders);
        const accountId = getAuthenticatedAccountId(user, env) || getAuthenticatedDiscordId(user);
        if (!accountId) return json({ok:false,error:"Account non disponibile."},403,corsHeaders);
        const match = dossierRoute ? dossierRoute.slice(2) : skillNodeRoute || itemArtRoute;
        const response = await handleSkillNodeGeneration(request, {id: match[1], action: match[2], concepts: match[3], uploadId: match[4], catalogItem: Boolean(itemArtRoute), dossier}, queryCampaignId, accountId, env,
          async (campaign, actor) => safeJsonParse(await env.SIGILLO_KV.get(managedActorDocumentKey(campaign, actor.worldId, actor.actorId))));
        const headers = new Headers(response.headers);
        Object.entries(corsHeaders).forEach(([key, value]) => headers.set(key, value));
        return new Response(response.body, {status: response.status, headers});
      }

      if (url.pathname === "/api/skill-trees/storage/export" && request.method === "GET") {
        const user = await requireUser(request, env, corsHeaders);
        if (user instanceof Response) return user;
        if (!isAuthenticatedGlobalAdmin(user, env)) return json({ ok: false, error: "Solo admin." }, 403, corsHeaders);
        const storage = skillTreeDefinitionStorage(env, queryCampaignId);
        if (!storage) return json({ ok: false, error: "D1 non attivo per questa campagna." }, 409, corsHeaders);
        return json(await storage.exportCampaign(), 200, { ...corsHeaders, "Cache-Control": "private, no-store" });
      }

      if (url.pathname === "/api/asset-cleanup/dry-run" && request.method === "GET") {
        return await handleAssetCleanupDryRun(request, queryCampaignId, env, corsHeaders);
      }

      if (url.pathname === "/api/asset-cleanup/apply" && request.method === "POST") {
        return await handleAssetCleanupApply(request, queryCampaignId, env, corsHeaders);
      }

      if (url.pathname === "/auth/discord/foundry/start" && request.method === "GET") {
        if (!env.SIGILLO_KV) {
          return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
        }

        const bridgeState = randomState();
        await env.SIGILLO_KV.put(
          foundryAuthKey(bridgeState),
          JSON.stringify({
              status: "pending",
              campaignId: queryCampaignId,
              createdAt: new Date().toISOString(),
          }),
          { expirationTtl: 600 }
        );

        const origin = `${url.protocol}//${url.host}`;
        return json(
          {
            ok: true,
            state: bridgeState,
            authUrl: `${origin}/auth/discord/login?bridgeState=${encodeURIComponent(bridgeState)}&campaign=${encodeURIComponent(queryCampaignId)}`,
            pollUrl: `${origin}/auth/discord/foundry/poll?state=${encodeURIComponent(bridgeState)}`,
          },
          200,
          corsHeaders
        );
      }

      if (url.pathname === "/auth/discord/foundry/poll" && request.method === "GET") {
        if (!env.SIGILLO_KV) {
          return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
        }

        const bridgeState = sanitizeBridgeState(url.searchParams.get("state") || "");
        if (!bridgeState) {
          return json({ ok: false, error: "Missing or invalid state" }, 400, corsHeaders);
        }

        const raw = await env.SIGILLO_KV.get(foundryAuthKey(bridgeState));
        if (!raw) {
          return json({ ok: true, status: "missing" }, 200, corsHeaders);
        }

        const data = safeJsonParse(raw) || {};
        if (data.status === "complete" && data.token) {
          await env.SIGILLO_KV.delete(foundryAuthKey(bridgeState));
          return json(
            {
              ok: true,
              status: "complete",
              token: data.token,
              user: data.user || null,
            },
            200,
            corsHeaders
          );
        }

        return json({ ok: true, status: "pending" }, 200, corsHeaders);
      }

      // =========================
      // AUTH DISCORD - LOGIN
      // =========================
      if (url.pathname === "/auth/discord/login" && request.method === "GET") {
        const state = randomState();
        const bridgeState = sanitizeBridgeState(url.searchParams.get("bridgeState") || "");
        const campaignId = queryCampaignId;

        if (!env.DISCORD_CLIENT_ID) {
          return json({ ok: false, error: "Missing env.DISCORD_CLIENT_ID" }, 500, corsHeaders);
        }
        if (!env.DISCORD_REDIRECT_URI) {
          return json({ ok: false, error: "Missing env.DISCORD_REDIRECT_URI" }, 500, corsHeaders);
        }

        const authorize = new URL("https://discord.com/api/oauth2/authorize");
        authorize.searchParams.set("client_id", String(env.DISCORD_CLIENT_ID));
        authorize.searchParams.set("redirect_uri", String(env.DISCORD_REDIRECT_URI));
        authorize.searchParams.set("response_type", "code");
        authorize.searchParams.set("scope", "identify");
        authorize.searchParams.set("state", state);

        const headers = new Headers();
        headers.set("Location", authorize.toString());
        headers.append(
          "Set-Cookie",
          `oauth_state=${encodeURIComponent(state)}; Path=/; Max-Age=300; HttpOnly; Secure; SameSite=Lax`
        );
        if (bridgeState) {
          headers.append(
            "Set-Cookie",
            `oauth_bridge_state=${encodeURIComponent(bridgeState)}; Path=/; Max-Age=600; HttpOnly; Secure; SameSite=Lax`
          );
        }
        headers.append(
          "Set-Cookie",
          `oauth_campaign=${encodeURIComponent(campaignId)}; Path=/; Max-Age=600; HttpOnly; Secure; SameSite=Lax`
        );

        return new Response(null, {
          status: 302,
          headers,
        });
      }

      // =========================
      // AUTH DISCORD - CALLBACK
      // =========================
      if (url.pathname === "/auth/discord/callback" && request.method === "GET") {
        const code = url.searchParams.get("code");
        const state = url.searchParams.get("state");

        if (!code || !state) {
          return json({ ok: false, error: "Missing code/state" }, 400, corsHeaders);
        }

        if (!env.DISCORD_CLIENT_ID) {
          return json({ ok: false, error: "Missing env.DISCORD_CLIENT_ID" }, 500, corsHeaders);
        }
        if (!env.DISCORD_CLIENT_SECRET) {
          return json({ ok: false, error: "Missing env.DISCORD_CLIENT_SECRET" }, 500, corsHeaders);
        }
        if (!env.DISCORD_REDIRECT_URI) {
          return json({ ok: false, error: "Missing env.DISCORD_REDIRECT_URI" }, 500, corsHeaders);
        }
        if (!env.FE_URL) {
          return json({ ok: false, error: "Missing env.FE_URL" }, 500, corsHeaders);
        }
        if (!env.JWT_SECRET) {
          return json({ ok: false, error: "Missing env.JWT_SECRET" }, 500, corsHeaders);
        }

        const cookies = parseCookies(request);
        if (!cookies.oauth_state || cookies.oauth_state !== state) {
          return json({ ok: false, error: "Invalid state" }, 400, corsHeaders);
        }
        const bridgeState = sanitizeBridgeState(cookies.oauth_bridge_state || "");
        const campaignId = sanitizeCampaignId(cookies.oauth_campaign || url.searchParams.get("campaign") || "");

        // Scambio code -> access token
        const tokenRes = await fetch("https://discord.com/api/oauth2/token", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            client_id: String(env.DISCORD_CLIENT_ID),
            client_secret: String(env.DISCORD_CLIENT_SECRET),
            grant_type: "authorization_code",
            code,
            redirect_uri: String(env.DISCORD_REDIRECT_URI),
          }),
        });

        if (!tokenRes.ok) {
          const errText = await tokenRes.text();
          return json(
            { ok: false, error: "Token exchange failed", details: errText },
            400,
            corsHeaders
          );
        }

        const tokenJson = await tokenRes.json();

        // Prendi utente Discord
        const meRes = await fetch("https://discord.com/api/users/@me", {
          headers: { Authorization: `Bearer ${tokenJson.access_token}` },
        });

        if (!meRes.ok) {
          const errText = await meRes.text();
          return json(
            { ok: false, error: "Failed to fetch user", details: errText },
            400,
            corsHeaders
          );
        }

        const me = await meRes.json();

        const linkedAccount = await directoryDiscordLogin(env, me.id, findDeviceLoginAccountByDiscordId(me.id, env));
        const accountId = linkedAccount?.accountId || sanitizeAccountId(me.id);
        const displayName = linkedAccount?.globalName || me.global_name || me.username || accountId;

        // JWT semplice per il frontend (7 giorni)
        const now = Math.floor(Date.now() / 1000);
        const jwt = await makeJWT(String(env.JWT_SECRET), {
          sub: accountId,
          id: accountId,
          accountId,
          discordId: me.id,
          username: linkedAccount?.username || accountId,
          global_name: displayName,
          discriminator: me.discriminator,
          avatar: me.avatar,
          authProvider: "discord",
          sessionVersion: linkedAccount?.sessionVersion || 0,
          iat: now,
          exp: now + 7 * 24 * 60 * 60,
        });

        let redirectUrl;
        if (bridgeState && env.SIGILLO_KV) {
          await env.SIGILLO_KV.put(
            foundryAuthKey(bridgeState),
            JSON.stringify({
              status: "complete",
              token: jwt,
              user: {
                id: accountId,
                accountId,
                discordId: me.id,
                username: linkedAccount?.username || accountId,
                global_name: displayName,
                authProvider: "discord",
              },
              completedAt: new Date().toISOString(),
            }),
            { expirationTtl: 600 }
          );

          const completeUrl = new URL(String(env.FE_URL));
          applyCampaignToFrontendUrl(completeUrl, campaignId);
          completeUrl.searchParams.set("foundryAuth", "complete");
          redirectUrl = completeUrl.toString();
        } else {
          const fe = new URL(String(env.FE_URL));
          applyCampaignToFrontendUrl(fe, campaignId);
          fe.hash = `token=${encodeURIComponent(jwt)}`;
          redirectUrl = fe.toString();
        }

        const headers = new Headers();
        headers.set("Location", redirectUrl);
        headers.append(
          "Set-Cookie",
          "oauth_state=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax"
        );
        headers.append(
          "Set-Cookie",
          "oauth_bridge_state=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax"
        );
        headers.append(
          "Set-Cookie",
          "oauth_campaign=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax"
        );

        return new Response(null, {
          status: 302,
          headers,
        });
      }

      // =========================
      // AUTH DISCORD - VERIFY JWT
      // =========================
      if (url.pathname === "/auth/discord/verify" && request.method === "GET") {
        let token = "";
        const auth = request.headers.get("Authorization");

        if (auth && auth.toLowerCase().startsWith("bearer ")) token = auth.slice(7).trim();

        if (!token) {
          return new Response(JSON.stringify({ ok: true, user: null }), {
            headers: { "Content-Type": "application/json", ...corsHeaders },
          });
        }

        if (!env.JWT_SECRET) {
          return new Response(JSON.stringify({ ok: false, error: "Missing env.JWT_SECRET" }), {
            status: 500,
            headers: { "Content-Type": "application/json", ...corsHeaders },
          });
        }

        const payload = await verifyWikiToken(token, env);

        return new Response(JSON.stringify({ ok: true, user: payload || null, isGlobalAdmin: isAuthenticatedGlobalAdmin(payload, env) }), {
          headers: { "Content-Type": "application/json", ...corsHeaders },
        });
      }

      // =========================
      // AUTH DEVICE CODE - LOGIN
      // =========================
      if (url.pathname === "/auth/device/login" && request.method === "POST") {
        if (!env.JWT_SECRET) {
          return json({ ok: false, error: "Missing env.JWT_SECRET" }, 500, corsHeaders);
        }

        const body = await request.json().catch(() => ({}));
        const campaignId = getCampaignIdFromBodyOrUrl(body, url);
        const code = normalizeDeviceCode(body?.code || "");
        const account = await directoryDeviceLogin(env, code, findDeviceLoginAccount(code, env));
        if (!account) {
          return json({ ok: false, error: "Codice accesso non valido" }, 401, corsHeaders);
        }

        const now = Math.floor(Date.now() / 1000);
        const jwt = await makeJWT(String(env.JWT_SECRET), {
          sub: account.accountId,
          id: account.accountId,
          accountId: account.accountId,
          discordId: account.discordId || "",
          username: account.username,
          global_name: account.globalName || account.username,
          authProvider: "device",
          sessionVersion: account.sessionVersion || 0,
          campaignId,
          iat: now,
          exp: now + 90 * 24 * 60 * 60,
        });

        return json(
          {
            ok: true,
            token: jwt,
            user: {
              id: account.accountId,
              accountId: account.accountId,
              discordId: account.discordId || "",
              username: account.username,
              global_name: account.globalName || account.username,
              authProvider: "device",
            },
          },
          200,
          corsHeaders
        );
      }

      // =========================
      // DEBUG ENV
      // =========================
      if (url.pathname === "/auth/debug" && request.method === "GET") {
        const user = await requireUser(request, env, corsHeaders);
        if (user instanceof Response) return user;
        if (!isAuthenticatedGlobalAdmin(user, env)) {
          return json({ ok: false, error: "Forbidden" }, 403, corsHeaders);
        }
        return new Response(
          JSON.stringify({
            ok: true,
            has: {
              DISCORD_CLIENT_ID: !!env.DISCORD_CLIENT_ID,
              DISCORD_CLIENT_SECRET: !!env.DISCORD_CLIENT_SECRET,
              DISCORD_REDIRECT_URI: !!env.DISCORD_REDIRECT_URI,
              FE_URL: !!env.FE_URL,
              JWT_SECRET: !!env.JWT_SECRET,
              SIGILLO_KV: !!env.SIGILLO_KV,
              NOTES_ADMIN_DISCORD_IDS: !!env.NOTES_ADMIN_DISCORD_IDS,
              GLOBAL_ADMIN_ACCOUNTS: !!(env.GLOBAL_ADMIN_ACCOUNT_IDS || env.GLOBAL_ADMIN_DISCORD_IDS || env.DATA_ADMIN_ACCOUNT_IDS || env.SITE_ADMIN_ACCOUNT_IDS),
              GLOBAL_ADMIN_DEVICE_CODE: !!env.GLOBAL_ADMIN_DEVICE_CODE,
              DEVICE_LOGIN_CODES: !!(env.DEVICE_LOGIN_CODES_SECRET || env.DEVICE_LOGIN_CODES || env.DEVICE_LOGIN_CODES_EXTRA_SECRET),
            },
            values: {
              DISCORD_REDIRECT_URI: env.DISCORD_REDIRECT_URI || null,
              FE_URL: env.FE_URL || null,
              workerOrigin: new URL(request.url).origin,
            },
          }),
          { headers: { "Content-Type": "application/json", ...corsHeaders } }
        );
      }

      // =========================
      // TEST ENDPOINT
      // =========================
      if (url.pathname === "/api/ping" && request.method === "GET") {
        return new Response(JSON.stringify({ ok: true, message: "Worker attivo" }), {
          headers: { "Content-Type": "application/json", ...corsHeaders },
        });
      }

      if (url.pathname === "/api/version" && request.method === "GET") {
        return handleVersionGet(env, corsHeaders);
      }

      if (url.pathname === "/api/foundry/live-ticket" && request.method === "POST") {
        return handleFoundryLiveTicket(request, queryCampaignId, env, corsHeaders);
      }

      if (url.pathname === "/api/foundry/live/status" && request.method === "GET") {
        return handleFoundryLiveStatus(request, queryCampaignId, env, corsHeaders);
      }

      if (url.pathname === "/api/foundry/live" && request.method === "GET") {
        return handleFoundryLiveConnect(request, queryCampaignId, env, corsHeaders);
      }

      if (url.pathname === "/api/media/check" && (request.method === "GET" || request.method === "POST")) {
        return handleMediaCheck(request, env, corsHeaders);
      }

      if (url.pathname === "/api/sync/bootstrap" && request.method === "GET") {
        return await handleSyncBootstrapGet(request, queryCampaignId, env, corsHeaders);
      }

      if (url.pathname === "/api/sync/status" && request.method === "GET") {
        return await handleSyncStatusGet(request, queryCampaignId, env, corsHeaders);
      }

      if (url.pathname === "/api/sync/changes" && request.method === "GET") {
        return await handleSyncChangesGet(request, queryCampaignId, env, corsHeaders);
      }

      // ======================================================
      // BOOTSTRAP PAGES
      // GET /api/bootstrap/character
      // ======================================================
      if (url.pathname === "/api/bootstrap/character" && request.method === "GET") {
        return await handleCharacterBootstrapGet(request, queryCampaignId, env, corsHeaders);
      }
      if (url.pathname === "/api/skill-trees/sheet" && request.method === "GET") {
        return await handleSkillTreeSheetGet(url, queryCampaignId, env, corsHeaders);
      }

      // ======================================================
      // LIVE DATA OVERRIDES
      // GET /api/data/items | /api/data/bestiary | /api/data/characters | /api/data/monster-abilities
      // POST /api/data/items | /api/data/bestiary | /api/data/characters | /api/data/monster-abilities
      // ======================================================
      if (url.pathname.startsWith("/api/data/")) {
        const collection = sanitizeDataCollection(url.pathname.replace(/^\/api\/data\//, ""));
        if (!collection) {
          return json({ ok: false, error: "Invalid data collection" }, 400, corsHeaders);
        }

        if (request.method === "GET") {
          if (collection === "calendar") {
            return handleLegacyCalendarGet(request, queryCampaignId, env, corsHeaders, calendarServices());
          }
          return await handleDataCollectionGet(collection, queryCampaignId, env, corsHeaders);
        }

        if (request.method === "POST") {
          return await handleDataCollectionPost(request, collection, queryCampaignId, env, corsHeaders, ctx);
        }
      }

      // ======================================================
      // INVENTORY / CHARACTER SNAPSHOT
      // POST protetto da INVENTORY_SYNC_SECRET.
      // ======================================================

      // POST /api/inventory -> salva snapshot
      if (url.pathname === "/api/inventory" && request.method === "POST") {
        const inventoryAuth = requireInventorySyncSecret(request, env, corsHeaders);
        if (inventoryAuth instanceof Response) return inventoryAuth;

        const ct = request.headers.get("Content-Type") || "";
        let data;

        try {
          if (ct.includes("application/json")) {
            data = await request.json();
          } else {
            const text = await request.text();
            data = text ? JSON.parse(text) : {};
          }
        } catch (e) {
          return json({ ok: false, error: "Invalid JSON body" }, 400, corsHeaders);
        }

        const contract = normalizeFoundrySyncContract(data?.contract);
        if (!contract) {
          return json({ ok: false, error: "Unsupported Foundry sync contract", code: "CONTRACT_UNSUPPORTED" }, 426, corsHeaders);
        }

        if (!env.SIGILLO_KV) {
          return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
        }

        const campaignId = getCampaignIdFromBodyOrUrl(data, url);
        const normalizedInventory = normalizeInventorySnapshot(data);
        if (!normalizedInventory.ok) {
          return json({ ok: false, error: normalizedInventory.error }, 400, corsHeaders);
        }

        const snapshot = normalizedInventory.data;
        snapshot.campaignId = campaignId;
        await putCampaignKv(env.SIGILLO_KV, inventoryKey(campaignId), "inventory/latest", JSON.stringify(snapshot));
        let assetRegistry = null;
        if (Array.isArray(data?.assetRegistry?.assets)) {
          try {
            assetRegistry = await saveFoundryAssetSnapshotDocument({
              campaignId,
              assets: data.assetRegistry.assets,
            }, campaignId, env);
          } catch (error) {
            assetRegistry = {
              ok: false,
              error: error?.message || "Asset registry update failed",
            };
          }
        }

        return json({
          ok: true,
          saved: true,
          savedAt: snapshot.savedAt,
          schemaVersion: snapshot.schemaVersion,
          actorCount: snapshot.actors.length,
          companionCount: snapshot.companions?.length || 0,
          assetRegistry
        }, 200, corsHeaders);
      }

      // GET /api/inventory -> legge snapshot
      if (url.pathname === "/api/inventory" && request.method === "GET") {
        if (!env.SIGILLO_KV) {
          return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
        }

        const campaignId = queryCampaignId;
        const data = await getCampaignKv(env.SIGILLO_KV, inventoryKey(campaignId), "inventory/latest");
        return new Response(data ?? "{}", {
          headers: { "Content-Type": "application/json", ...corsHeaders },
        });
      }

      // ======================================================
      // NOTES - GET
      // GET /api/notes?page=appunti
      // GET /api/notes?page=appunti&targetDiscordId=123456789
      //
      // Restituisce il merge tra:
      // - note personali: notes:user:<discordId>:<page>
      // - note condivise: notes:shared:<page>
      //
      // Un utente normale può leggere le proprie note personali + le condivise.
      // Un admin può leggere le note personali di targetDiscordId + le condivise.
      // ======================================================
      if (url.pathname === "/api/notes" && request.method === "GET") {
        if (!env.SIGILLO_KV) {
          return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
        }

        if (!env.JWT_SECRET) {
          return json({ ok: false, error: "Missing env.JWT_SECRET" }, 500, corsHeaders);
        }

        const user = await requireUser(request, env, corsHeaders);
        if (user instanceof Response) return user;

        const campaignId = queryCampaignId;
        const page = sanitizePageSlug(url.searchParams.get("page") || "");
        if (!page) {
          return json({ ok: false, error: "Missing or invalid query param: page" }, 400, corsHeaders);
        }

        const authenticatedDiscordId = getAuthenticatedAccountId(user, env);
        const targetDiscordId = String(
          url.searchParams.get("targetDiscordId") || authenticatedDiscordId
        ).trim();

        if (!sanitizeNoteOwnerId(targetDiscordId)) {
          return json({ ok: false, error: "Invalid targetDiscordId" }, 400, corsHeaders);
        }

        if (targetDiscordId !== authenticatedDiscordId && !isAuthenticatedAdmin(user, env)) {
          return json(
            {
              ok: false,
              error: "Forbidden: you are not allowed to read notes for this targetDiscordId",
              authenticatedUserId: authenticatedDiscordId,
              targetDiscordId,
            },
            403,
            corsHeaders
          );
        }

        const personalKey = noteUserKey(targetDiscordId, page, campaignId);
        const sharedKey = noteSharedKey(page, campaignId);
        const legacyPersonalKey = noteUserKey(targetDiscordId, page);
        const legacySharedKey = noteSharedKey(page);

        const [personalRaw, sharedRaw] = await Promise.all([
          getCampaignKv(env.SIGILLO_KV, personalKey, legacyPersonalKey),
          getCampaignKv(env.SIGILLO_KV, sharedKey, legacySharedKey),
        ]);

        const personalDoc = parseStoredNoteDocument(personalRaw);
        const sharedDoc = parseStoredNoteDocument(sharedRaw);
        const mergedDoc = mergeNoteDocuments(personalDoc, sharedDoc);

        return json(
          {
            ok: true,
            note: {
              page,
              campaignId,
              ownerDiscordId: targetDiscordId,
              content: JSON.stringify(mergedDoc),
              personalContent: JSON.stringify(personalDoc),
              sharedContent: JSON.stringify(sharedDoc),
              updatedAt: maxIsoDate(personalDoc.updatedAt, sharedDoc.updatedAt),
              storage: {
                personalKey,
                sharedKey,
              },
            },
          },
          200,
          corsHeaders
        );
      }

      // ======================================================
      // NOTES - POST
      // POST /api/notes
      // Body:
      // {
      //   "page": "appunti",
      //   "targetDiscordId": "123456789", // opzionale, solo admin se diverso dal proprio id
      //   "content": {
      //     "notes": [
      //       { "id": "a", "text": "privato" },
      //       { "id": "b", "text": "condiviso", "shared": true }
      //     ]
      //   }
      // }
      //
      // Salva separatamente:
      // - shared === true  -> notes:shared:<page>
      // - shared !== true  -> notes:user:<targetDiscordId>:<page>
      //
      // Regola permessi condivisi:
      // tutti possono creare e leggere note condivise,
      // ma solo l'autore può modificarle o rimuoverle.
      //
      // Se il client rimanda note condivise altrui nel payload,
      // il worker le preserva senza bloccare l'intero salvataggio.
      // ======================================================
      if (url.pathname === "/api/notes" && request.method === "POST") {
        if (!env.SIGILLO_KV) {
          return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
        }

        if (!env.JWT_SECRET) {
          return json({ ok: false, error: "Missing env.JWT_SECRET" }, 500, corsHeaders);
        }

        const user = await requireUser(request, env, corsHeaders);
        if (user instanceof Response) return user;

        let body;
        try {
          const ct = request.headers.get("Content-Type") || "";
          if (ct.includes("application/json")) {
            body = await request.json();
          } else {
            const text = await request.text();
            body = text ? JSON.parse(text) : {};
          }
        } catch {
          return json({ ok: false, error: "Invalid JSON body" }, 400, corsHeaders);
        }

        const campaignId = getCampaignIdFromBodyOrUrl(body, url);
        const page = sanitizePageSlug(body?.page || "");
        if (!page) {
          return json({ ok: false, error: "Missing or invalid page" }, 400, corsHeaders);
        }

        const authenticatedDiscordId = getAuthenticatedAccountId(user, env);
        const authenticatedUsername = user.global_name || user.username || null;

        const targetDiscordId = String(body?.targetDiscordId || authenticatedDiscordId).trim();

        if (!sanitizeNoteOwnerId(targetDiscordId)) {
          return json({ ok: false, error: "Invalid targetDiscordId" }, 400, corsHeaders);
        }

        if (targetDiscordId !== authenticatedDiscordId && !isAuthenticatedAdmin(user, env)) {
          return json(
            {
              ok: false,
              error: "Forbidden: you are not allowed to write notes for this targetDiscordId",
              authenticatedUserId: authenticatedDiscordId,
              targetDiscordId,
            },
            403,
            corsHeaders
          );
        }

        const incomingDoc = normalizeIncomingNoteDocument(body?.content);
        const incomingTextSize = JSON.stringify(incomingDoc).length;

        // Limite prudenziale: 200 KB per richiesta.
        if (incomingTextSize > 200_000) {
          return json({ ok: false, error: "Note too large" }, 413, corsHeaders);
        }

        const personalKey = noteUserKey(targetDiscordId, page, campaignId);
        const sharedKey = noteSharedKey(page, campaignId);
        const legacyPersonalKey = noteUserKey(targetDiscordId, page);
        const legacySharedKey = noteSharedKey(page);

        const [existingPersonalRaw, existingSharedRaw] = await Promise.all([
          getCampaignKv(env.SIGILLO_KV, personalKey, legacyPersonalKey),
          getCampaignKv(env.SIGILLO_KV, sharedKey, legacySharedKey),
        ]);

        const existingPersonalDoc = parseStoredNoteDocument(existingPersonalRaw);
        const existingSharedDoc = parseStoredNoteDocument(existingSharedRaw);

        const split = splitIncomingNotes(incomingDoc, {
          authenticatedDiscordId,
          authenticatedUsername,
          targetDiscordId,
          existingSharedDoc,
        });

        if (split.error) {
          return json(split.error, split.status || 403, corsHeaders);
        }

        const now = new Date().toISOString();

        const nextPersonalDoc = {
          ...incomingDoc,
          notes: split.personalNotes,
          updatedAt: now,
          campaignId,
          ownerDiscordId: targetDiscordId,
          ownerUsername:
            targetDiscordId === authenticatedDiscordId
              ? authenticatedUsername
              : existingPersonalDoc.ownerUsername || null,
        };

        const nextSharedDoc = {
          ...existingSharedDoc,
          notes: split.sharedNotes,
          updatedAt: now,
          campaignId,
          ownerDiscordId: "shared",
        };

        await Promise.all([
          env.SIGILLO_KV.put(personalKey, JSON.stringify(nextPersonalDoc)),
          env.SIGILLO_KV.put(sharedKey, JSON.stringify(nextSharedDoc)),
        ]);

        const mergedDoc = mergeNoteDocuments(nextPersonalDoc, nextSharedDoc);

        return json(
          {
            ok: true,
            saved: true,
            note: {
              page,
              campaignId,
              ownerDiscordId: targetDiscordId,
              content: JSON.stringify(mergedDoc),
              updatedAt: now,
              counts: {
                personal: split.personalNotes.length,
                shared: split.sharedNotes.length,
              },
              storage: {
                personalKey,
                sharedKey,
              },
            },
          },
          200,
          corsHeaders
        );
      }

      // ======================================================
      // NOTES - DELETE
      // DELETE /api/notes?page=nome-pagina
      // Elimina gli appunti personali dell'utente autenticato
      // ======================================================
      if (url.pathname === "/api/notes" && request.method === "DELETE") {
        if (!env.SIGILLO_KV) {
          return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
        }

        if (!env.JWT_SECRET) {
          return json({ ok: false, error: "Missing env.JWT_SECRET" }, 500, corsHeaders);
        }

        const user = await requireUser(request, env, corsHeaders);
        if (user instanceof Response) return user;

        const campaignId = queryCampaignId;
        const page = sanitizePageSlug(url.searchParams.get("page") || "");
        if (!page) {
          return json({ ok: false, error: "Missing or invalid query param: page" }, 400, corsHeaders);
        }

        const key = noteUserKey(getAuthenticatedAccountId(user, env), page, campaignId);
        await env.SIGILLO_KV.delete(key);

        return json({ ok: true, deleted: true, page, key }, 200, corsHeaders);
      }

      // ======================================================
      // DISCORD BOT PREFERENCES - GET/POST
      // Preferenze DM del bot per utente e campagna.
      // ======================================================
      if (url.pathname === "/api/discord-bot/preferences" && request.method === "GET") {
        if (!env.SIGILLO_KV) {
          return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
        }

        if (!env.JWT_SECRET) {
          return json({ ok: false, error: "Missing env.JWT_SECRET" }, 500, corsHeaders);
        }

        const user = await requireUser(request, env, corsHeaders);
        if (user instanceof Response) return user;

        const campaignId = queryCampaignId;
        const accountId = getAuthenticatedAccountId(user, env);
        const discordId = getAuthenticatedDiscordId(user);
        if (!accountId) {
          return json({ ok: false, error: "Missing authenticated account id" }, 400, corsHeaders);
        }

        const raw = await env.SIGILLO_KV.get(discordBotPreferencesKey(campaignId, accountId));
        const preferences = normalizeDiscordBotPreferences({
          ...safeJsonParse(raw),
          campaignId,
          accountId,
          discordId,
        });

        return json({ ok: true, campaignId, accountId, preferences }, 200, corsHeaders);
      }

      if (url.pathname === "/api/discord-bot/preferences" && request.method === "POST") {
        if (!env.SIGILLO_KV) {
          return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
        }

        if (!env.JWT_SECRET) {
          return json({ ok: false, error: "Missing env.JWT_SECRET" }, 500, corsHeaders);
        }

        const user = await requireUser(request, env, corsHeaders);
        if (user instanceof Response) return user;

        let body;
        try {
          body = await request.json();
        } catch {
          return json({ ok: false, error: "Invalid JSON body" }, 400, corsHeaders);
        }

        const campaignId = getCampaignIdFromBodyOrUrl(body, url);
        const accountId = getAuthenticatedAccountId(user, env);
        const discordId = getAuthenticatedDiscordId(user);
        if (!accountId) {
          return json({ ok: false, error: "Missing authenticated account id" }, 400, corsHeaders);
        }

        const key = discordBotPreferencesKey(campaignId, accountId);
        const existing = safeJsonParse(await env.SIGILLO_KV.get(key)) || {};
        const preferences = normalizeDiscordBotPreferences({
          ...existing,
          ...body,
          campaignId,
          accountId,
          discordId,
          updatedAt: new Date().toISOString(),
        });

        await env.SIGILLO_KV.put(key, JSON.stringify(preferences));
        return json({ ok: true, campaignId, accountId, preferences }, 200, corsHeaders);
      }
      // ======================================================
      // SESSION CURRENT - GET
      // GET /api/session/current
      // restituisce la prossima sessione attiva
      // ======================================================
      if (url.pathname === "/api/session/current" && request.method === "GET") {
        if (!env.SIGILLO_KV) {
          return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
        }

        const campaignId = queryCampaignId;
        const data = await readPollSessionRaw(env, campaignId);

        if (!data) {
          return json({ ok: false, error: "Current session not found" }, 404, corsHeaders);
        }

        const session = safeJsonParse(data);
        if (!session || typeof session !== "object") {
          return json({ ok: false, error: "Stored session is invalid JSON" }, 500, corsHeaders);
        }

        return json(await withPollIcons(session, campaignId, env), 200, corsHeaders);
      }

      // ======================================================
      // SESSION - GET
      // GET /api/session?number=21
      // ======================================================
      if (url.pathname === "/api/session" && request.method === "GET") {
        if (!env.SIGILLO_KV) {
          return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
        }

        const numberRaw = (url.searchParams.get("number") || "").trim();
        const campaignId = queryCampaignId;

        if (!numberRaw) {
          return json({ ok: false, error: "Missing query param: number" }, 400, corsHeaders);
        }

        if (!/^\d+$/.test(numberRaw)) {
          return json({ ok: false, error: "Invalid number: must be numeric" }, 400, corsHeaders);
        }

        const sessionNumber = Number(numberRaw);
        const data = await readPollSessionRaw(env, campaignId, sessionNumber);

        if (!data) {
          return json(
            { ok: false, error: "Session not found", number: sessionNumber },
            404,
            corsHeaders
          );
        }

        const session = safeJsonParse(data);
        if (!session || typeof session !== "object") {
          return json({ ok: false, error: "Stored session is invalid JSON" }, 500, corsHeaders);
        }

        return json(await withPollIcons(session, campaignId, env), 200, corsHeaders);
      }

      // ======================================================
      // SESSION - POST (protetta con login Discord)
      // POST /api/session
      // salva l'intera sessione
      // ======================================================
      if (url.pathname === "/api/session" && request.method === "POST") {
        if (!env.SIGILLO_KV) {
          return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
        }

        if (!env.JWT_SECRET) {
          return json({ ok: false, error: "Missing env.JWT_SECRET" }, 500, corsHeaders);
        }

        const user = await requireUser(request, env, corsHeaders);
        if (user instanceof Response) return user;

        const ct = request.headers.get("Content-Type") || "";
        let body;

        try {
          if (ct.includes("application/json")) {
            body = await request.json();
          } else {
            const text = await request.text();
            body = text ? JSON.parse(text) : {};
          }
        } catch {
          return json({ ok: false, error: "Invalid JSON body" }, 400, corsHeaders);
        }

        const campaignId = getCampaignIdFromBodyOrUrl(body, url);
        const number = body?.number;
        const maintenance = pollWriteMaintenance(env, campaignId, corsHeaders);
        if (maintenance) return maintenance;
        const configuredCampaign = await directoryCampaign(env, campaignId);
        const dmAccountId = configuredCampaign ? configuredCampaign.dm_account_id : String(body?.dmAccountId || "").trim();
        const dmDiscordId = configuredCampaign ? "" : String(body?.dmDiscordId || "").trim();
        const pollManagerAccountIds = normalizeStringList(body?.pollManagerAccountIds || body?.sessionManagerAccountIds || []);
        const pollManagerDiscordIds = normalizeDiscordIdList(body?.pollManagerDiscordIds || body?.sessionManagerDiscordIds || []);
        const date = typeof body?.date === "string" ? body.date : "";
        const timeStart = typeof body?.timeStart === "string" ? body.timeStart : "";
        const timeEnd = typeof body?.timeEnd === "string" ? body.timeEnd : "";
        const isScheduled = body?.isScheduled;
        const campaignName = typeof body?.campaignName === "string" ? body.campaignName.trim() : "";
        const pollTitle = typeof body?.pollTitle === "string" ? body.pollTitle.trim() : "";
        const pollSubtitle = typeof body?.pollSubtitle === "string" ? body.pollSubtitle.trim() : "";
        const disableDiscordNotifications = Boolean(body?.disableDiscordNotifications);

        if (!Number.isInteger(number) || number <= 0) {
          return json({ ok: false, error: "Invalid number" }, 400, corsHeaders);
        }

        if (!configuredCampaign && !dmAccountId && !dmDiscordId) {
          return json({ ok: false, error: "Missing dmAccountId" }, 400, corsHeaders);
        }

        const authenticatedAccountId = getAuthenticatedAccountId(user, env);
        const authenticatedDiscordId = getAuthenticatedDiscordId(user);
        const existingSessionRaw = await readPollSessionRaw(env, campaignId, number);
        const existingSession = safeJsonParse(existingSessionRaw) || {};
        // Authorize against stored/configured roles, never roles in the draft.
        const canManagePoll = isAuthenticatedGlobalAdmin(user, env)
          || (configuredCampaign ? Boolean(dmAccountId && authenticatedAccountId === dmAccountId)
            : isExplicitCampaignEditor(campaignId, authenticatedAccountId, authenticatedDiscordId, env))
          || (existingSessionRaw ? canManageSessionDiscordAction(user, env, existingSession)
            : await isAuthenticatedCampaignEditor(user, env, campaignId));
        if (!canManagePoll) {
          return json(
            {
              ok: false,
              error: "Forbidden: user must be campaign DM or poll manager",
              authenticatedAccountId,
              authenticatedDiscordId,
            },
            403,
            corsHeaders
          );
        }

        if (typeof isScheduled !== "boolean") {
          return json({ ok: false, error: "Invalid isScheduled: must be boolean" }, 400, corsHeaders);
        }

        if (!Array.isArray(body?.availabilityOptions)) {
          return json({ ok: false, error: "Invalid availabilityOptions: must be an array" }, 400, corsHeaders);
        }

        const availabilityOptions = [];
        const optionIds = new Set();

        for (const opt of body.availabilityOptions) {
          const id = String(opt?.id || "").trim();
          const label = String(opt?.label || "").trim();
          const time = String(opt?.time || "").trim();
          const meta = String(opt?.meta || "").trim();

          if (!id) {
            return json({ ok: false, error: "Invalid availabilityOptions: every option must have id" }, 400, corsHeaders);
          }

          if (optionIds.has(id)) {
            return json({ ok: false, error: `Duplicate availability option id: ${id}` }, 400, corsHeaders);
          }

          optionIds.add(id);

          availabilityOptions.push({
            id,
            label,
            time,
            meta,
          });
        }

        const sessionStorageKey = sessionKey(campaignId, number);
        const nowIso = new Date().toISOString();
        const createdAt = typeof body?.createdAt === "string" && body.createdAt.trim()
          ? body.createdAt.trim()
          : (typeof existingSession?.createdAt === "string" && existingSession.createdAt.trim() ? existingSession.createdAt.trim() : nowIso);

        let sessionData = {
          number,
          campaignId,
          campaignName,
          pollTitle,
          pollSubtitle,
          disableDiscordNotifications,
          dmAccountId,
          dmDiscordId,
          pollManagerAccountIds,
          pollManagerDiscordIds,
          date,
          timeStart,
          timeEnd,
          isScheduled,
          availabilityOptions,
          createdAt,
          updatedAt: nowIso,
        };

        const storage = pollStorage(env, campaignId);
        if (storage) {
          sessionData = await storage.saveSession(sessionData, body.expectedRevision);
        } else {
          await putCampaignKv(env.SIGILLO_KV, sessionStorageKey, `session/${number}`, JSON.stringify(sessionData));

          // aggiorna il puntatore alla prossima sessione attiva
          await putCampaignKv(env.SIGILLO_KV, sessionCurrentKey(campaignId), "session/current", JSON.stringify(sessionData));

          // inizializza i voti se non esistono
          const votesKey = sessionVotesKey(campaignId, number);
          const existingVotes = await getCampaignKv(env.SIGILLO_KV, votesKey, campaignId === DEFAULT_CAMPAIGN_ID ? `session-votes/${number}` : "");

          if (!existingVotes) {
            const votesData = {
              sessionNumber: number,
              campaignId,
              votes: [],
            };

            await putCampaignKv(env.SIGILLO_KV, votesKey, `session-votes/${number}`, JSON.stringify(votesData));
          }
        }

        return json(
          {
            ok: true,
            saved: true,
            number,
            data: await withPollIcons(sessionData, campaignId, env),
          },
          200,
          corsHeaders
        );
      }

      // ======================================================
      // SESSION DISCORD - POST LINK (protetta con login Discord)
      // POST /api/session/discord/poll-link
      // ======================================================
      if (url.pathname === "/api/session/discord/poll-link" && request.method === "POST") {
        return handleSessionDiscordPollLink(request, queryCampaignId, env, corsHeaders);
      }

      // ======================================================
      // SESSION DISCORD - POST CARD (protetta con login Discord)
      // POST /api/session/discord/card
      // ======================================================
      if (url.pathname === "/api/session/discord/card" && request.method === "POST") {
        return handleSessionDiscordCard(request, queryCampaignId, env, corsHeaders);
      }
      // ======================================================
      // SESSION VOTES - GET
      // GET /api/session-votes?session=21
      // ======================================================
      if (url.pathname === "/api/session-votes" && request.method === "GET") {
        if (!env.SIGILLO_KV) {
          return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
        }

        const session = (url.searchParams.get("session") || "").trim();
        const campaignId = queryCampaignId;

        if (!session) {
          return json({ ok: false, error: "Missing query param: session" }, 400, corsHeaders);
        }

        if (!/^\d+$/.test(session)) {
          return json({ ok: false, error: "Invalid session: must be a numeric value" }, 400, corsHeaders);
        }

        const key = sessionVotesKey(campaignId, session);
        const storage = pollStorage(env, campaignId);
        const data = storage ? JSON.stringify(await storage.getVotes(Number(session))) : await getCampaignKv(env.SIGILLO_KV, key, campaignId === DEFAULT_CAMPAIGN_ID ? `session-votes/${session}` : "");

        if (!data || data === "null") {
          return json(
            { ok: false, error: "Session votes not found", session: Number(session) },
            404,
            corsHeaders
          );
        }

        return new Response(data, {
          headers: { "Content-Type": "application/json", ...corsHeaders, "Cache-Control": "no-store" },
        });
      }

      // ======================================================
      // SESSION VOTES - POST (protetta con login Discord)
      // POST /api/session-votes
      // Body:
      // {
      //   "sessionNumber": 21,
      //   "playerId": "142960432389423104",
      //   "optionId": "lun-16-mar-2030",
      //   "value": "yes"
      // }
      // ======================================================
      if (url.pathname === "/api/session-votes" && request.method === "POST") {
        if (!env.SIGILLO_KV) {
          return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
        }

        if (!env.JWT_SECRET) {
          return json({ ok: false, error: "Missing env.JWT_SECRET" }, 500, corsHeaders);
        }

        const user = await requireUser(request, env, corsHeaders);
        if (user instanceof Response) return user;

        const ct = request.headers.get("Content-Type") || "";
        let body;

        try {
          if (ct.includes("application/json")) {
            body = await request.json();
          } else {
            const text = await request.text();
            body = text ? JSON.parse(text) : {};
          }
        } catch {
          return json({ ok: false, error: "Invalid JSON body" }, 400, corsHeaders);
        }

        const campaignId = getCampaignIdFromBodyOrUrl(body, url);
        const sessionNumber = body?.sessionNumber;
        const maintenance = pollWriteMaintenance(env, campaignId, corsHeaders);
        if (maintenance) return maintenance;
        const authenticatedAccountId = getAuthenticatedAccountId(user, env);
        const authenticatedDiscordId = getAuthenticatedDiscordId(user);
        const requestedAccountId = sanitizeAccountId(body?.accountId || body?.playerId || "");
        const optionId = String(body?.optionId || "").trim();
        const value = body?.value;

        if (!Number.isInteger(sessionNumber) || sessionNumber <= 0) {
          return json({ ok: false, error: "Invalid sessionNumber" }, 400, corsHeaders);
        }

        if (!requestedAccountId) {
          return json({ ok: false, error: "Missing accountId" }, 400, corsHeaders);
        }

        if (!optionId) {
          return json({ ok: false, error: "Missing optionId" }, 400, corsHeaders);
        }

        if (!["yes", "no", "maybe", ""].includes(value)) {
          return json({ ok: false, error: 'Invalid value: allowed "yes", "no", "maybe", ""' }, 400, corsHeaders);
        }

        if (requestedAccountId !== authenticatedAccountId) {
          return json(
            {
              ok: false,
              error: "Forbidden: accountId must match authenticated user",
              authenticatedAccountId,
              requestedAccountId,
            },
            403,
            corsHeaders
          );
        }

        // controllo che la sessione esista e che optionId sia valido
        const sessionRaw = await readPollSessionRaw(env, campaignId, sessionNumber);

        if (!sessionRaw) {
          return json({ ok: false, error: "Session not found" }, 404, corsHeaders);
        }

        let sessionData;
        try {
          sessionData = JSON.parse(sessionRaw);
        } catch {
          return json({ ok: false, error: "Stored session is invalid JSON" }, 500, corsHeaders);
        }

        const validOption = Array.isArray(sessionData?.availabilityOptions)
          ? sessionData.availabilityOptions.some((o) => String(o?.id) === optionId)
          : false;

        if (!validOption) {
          return json({ ok: false, error: "Invalid optionId for this session" }, 400, corsHeaders);
        }

        const storage = pollStorage(env, campaignId);
        if (storage) {
          const data = await storage.saveVote(sessionNumber, {
            accountId: requestedAccountId, authenticatedDiscordId,
            name: user.global_name || user.username || requestedAccountId, optionId, value
          });
          return json({ ok: true, saved: true, sessionNumber, playerId: requestedAccountId,
            accountId: requestedAccountId, optionId, value, data }, 200, { ...corsHeaders, "Cache-Control": "no-store" });
        }

        const key = sessionVotesKey(campaignId, sessionNumber);
        const raw = await getCampaignKv(env.SIGILLO_KV, key, campaignId === DEFAULT_CAMPAIGN_ID ? `session-votes/${sessionNumber}` : "");

        let data;
        if (raw) {
          try {
            data = JSON.parse(raw);
          } catch {
            return json({ ok: false, error: "Stored session votes data is invalid JSON" }, 500, corsHeaders);
          }
        } else {
          data = {
            sessionNumber,
            campaignId,
            votes: [],
          };
        }

        if (!data || typeof data !== "object") {
          data = { sessionNumber, campaignId, votes: [] };
        }

        if (!Array.isArray(data.votes)) {
          data.votes = [];
        }

        if (!data.sessionNumber) {
          data.sessionNumber = sessionNumber;
        }
        data.campaignId = campaignId;

        let player = data.votes.find((v) => {
          const voteAccountId = sanitizeAccountId(v?.accountId || v?.playerId || "");
          const voteDiscordId = String(v?.discordId || "").trim();
          return voteAccountId === requestedAccountId
            || (authenticatedDiscordId && voteDiscordId === authenticatedDiscordId);
        });

        if (!player) {
          player = {
            playerId: requestedAccountId,
            accountId: requestedAccountId,
            discordId: authenticatedDiscordId || "",
            name: user.global_name || user.username || requestedAccountId,
            selections: {},
          };
          data.votes.push(player);
        }

        if (!player.selections || typeof player.selections !== "object") {
          player.selections = {};
        }

        player.playerId = requestedAccountId;
        player.accountId = requestedAccountId;
        player.discordId = authenticatedDiscordId || player.discordId || "";
        player.name = user.global_name || user.username || player.name || requestedAccountId;
        player.selections[optionId] = value;

        await putCampaignKv(env.SIGILLO_KV, key, `session-votes/${sessionNumber}`, JSON.stringify(data));

        return json(
          {
            ok: true,
            saved: true,
            sessionNumber,
            playerId: requestedAccountId,
            accountId: requestedAccountId,
            optionId,
            value,
            data,
          },
          200,
          corsHeaders
        );
      }

      return new Response(JSON.stringify({ ok: false, error: "Not Found" }), {
        status: 404,
        headers: { "Content-Type": "application/json", ...corsHeaders },
      });
    }

    try {
      return await dispatch();
    } catch (err) {
      if (err instanceof ManagedActorStorageError) throw err;
      const headers = { ...corsHeadersFor(request), "Cache-Control": "no-store" };
      if (err instanceof DirectoryError) return json({ error: err.message }, err.status, headers);
      if ([err?.message, err?.cause?.message].some(message => /\bno such table:\s*(?:main\.)?wiki_(?:accounts|players|campaigns)\b/i.test(message))) {
        return json({
          ok: false,
          code: "DIRECTORY_MIGRATION_REQUIRED",
          error: "Il registro di utenti e campagne richiede la migrazione D1 0008."
        }, 503, headers);
      }
      if (typeof PollStorageError !== "undefined" && err instanceof PollStorageError) {
        return json({ ok: false, error: err.message, code: err.code }, err.status, headers);
      }
      console.error("sigillo-api | Request failed", err);
      return json({ ok: false, error: "Errore interno del servizio." }, 500, headers);
    }
  },
};

// A request stages all managed documents, then commits them in one D1 batch.
// Other collections and non-pilot campaigns retain their existing storage.
export default {
  scheduled(event, env, ctx) {
    return application.scheduled(event, managedActorStorageEnvironment(env).env, ctx);
  },
  async fetch(request, env, ctx) {
    if (!env.MANAGED_ACTOR_D1_CAMPAIGNS && !env.MANAGED_ACTOR_WRITES_PAUSED_CAMPAIGNS
      && !env.CAMPAIGN_ITEMS_D1_CAMPAIGNS && !env.CAMPAIGN_ITEMS_WRITES_PAUSED_CAMPAIGNS) return application.fetch(request, env, ctx);
    const url = new URL(request.url), path = url.pathname;
    let campaignId = getCampaignIdFromUrl(url);
    const managedRoute = /^\/api\/managed-actors(?:\/|$)/.test(path) || path.startsWith("/api/managed-actor-commands/")
      || path.startsWith("/api/managed-actor-profiles/") || /^\/api\/managed-actor-create-requests(?:\/|$)/.test(path) || path === "/api/npc-categories"
      || /^\/api\/npc-generation(?:\/|$)/.test(path);
    const itemsRoute = path === "/api/data/items" || path === "/api/item-categories";
    if (managedRoute && request.method === "POST") {
      // Native snapshots and drop generation use the campaign in their URL.
      const body = path.endsWith("/snapshot") || path.endsWith("/activity-animations") || path.endsWith("/ability-icons/concepts") || /\/poses(?:\/|$)/.test(path) || path.includes("/dossier-ai") || path.includes("/drop-generation") || path.startsWith("/api/npc-generation") ? null : await request.clone().json().catch(() => null);
      campaignId = sanitizeCampaignId(body?.campaignId || body?.campaign || campaignId);
      if (managedActorWritesPaused(env, campaignId) && !path.endsWith("/stop")) return json({ ok: false,
        error: "Salvataggi NPC temporaneamente sospesi per la migrazione. Riprova tra poco.", code: "MANAGED_ACTOR_WRITES_PAUSED" }, 503,
        { ...corsHeadersFor(request, env), "Retry-After": "60", "Cache-Control": "no-store" });
    }
    const retrySafe = request.method === "GET" || (request.method === "POST" && (
      /^\/api\/managed-actors\/[^/]+\/[^/]+(?:\/(?:commands|runtime|profile|snapshot))?$/.test(path)
      || /^\/api\/managed-actor-commands\/[^/]+\/ack$/.test(path) || path === "/api/managed-actor-create-requests" || path === "/api/campaign-items/foundry-sync"));
    for (let attempt = 0; ; attempt++) {
      const scoped = managedActorStorageEnvironment(env);
      try {
        const response = await application.fetch(path.endsWith("/activity-animations") ? request : request.clone(), scoped.env, ctx);
        if (response.ok) await scoped.transaction?.commit();
        if (managedRoute && managedActorD1Enabled(env, campaignId)) response.headers.set("X-Managed-Actor-Storage", "d1");
        if (itemsRoute && request.method === "GET") {
          response.headers.set("X-Campaign-Items-Storage", campaignItemsD1Enabled(env, campaignId) ? "d1" : "kv");
          if (campaignItemsWritesPaused(env, campaignId)) response.headers.set("X-Campaign-Items-Writes-Paused", "1");
        }
        return response;
      } catch (error) {
        if (error instanceof ManagedActorStorageError) {
          if (error.code === "MANAGED_ACTOR_STORAGE_CONFLICT" && retrySafe && attempt < 2) continue;
          return json({ ok: false, error: error.message, code: error.code }, error.status,
            { ...corsHeadersFor(request, env), "Cache-Control": "private, no-store" });
        }
        console.error("sigillo-api | Managed Actor storage request failed", error);
        return json({ ok: false, error: "Archivio NPC temporaneamente non disponibile. Nessun salvataggio su KV è stato eseguito.", code: "MANAGED_ACTOR_STORAGE_UNAVAILABLE" }, 503,
          { ...corsHeadersFor(request, env), "Cache-Control": "private, no-store" });
      }
    }
  },
};

// A generator may mark a job accepted only after the actual Actor save or
// command insertion has durably committed, never just after staging it.
async function finishManagedActorMutation(resultPromise, env, corsHeaders) {
  try {
    const result = await resultPromise;
    if (result.ok) await env.MANAGED_ACTOR_TRANSACTION?.commit();
    return result;
  } catch (error) {
    if (error instanceof ManagedActorStorageError) return json({ ok: false, error: error.message, code: error.code }, error.status, corsHeaders);
    throw error;
  }
}

// =========================
// Helpers
// =========================

function json(data, status = 200, corsHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders },
  });
}

const DEFAULT_CAMPAIGN_ID = "cripta-di-sangue";
const WORKER_CODE_VERSION = "2026-08-25-dynamic-foundry-cors1";
const FOUNDRY_SYNC_CONTRACT_VERSION = 1;
const SYNC_BOOTSTRAP_COLLECTIONS = [
  "characters",
  "quests",
  "items",
  "bestiary",
  "monster-abilities",
  "locations",
  "maps",
  "crafting",
  "skill-trees",
  "skill-tree-states",
  "ability-overrides",
  "item-overrides",
  "media-overrides",
  "transformations",
  "asset-registry",
];

function sanitizeCampaignId(value) {
  const campaignId = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!campaignId || campaignId.length > 64) return DEFAULT_CAMPAIGN_ID;
  return campaignId;
}

function normalizeFoundrySyncContract(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const version = Math.floor(Number(value.version) || 0);
  const generation = Math.floor(Number(value?.foundry?.generation) || 0);
  if (value.name !== "khuzoe-wiki-sync" || version !== FOUNDRY_SYNC_CONTRACT_VERSION || generation < 14) return null;
  return {
    name: "khuzoe-wiki-sync",
    version,
    module: {
      id: String(value?.module?.id || "").trim().slice(0, 96),
      version: String(value?.module?.version || "").trim().slice(0, 48),
    },
    foundry: {
      generation,
      version: String(value?.foundry?.version || "").trim().slice(0, 48),
    },
    system: {
      id: String(value?.system?.id || "").trim().slice(0, 96),
      version: String(value?.system?.version || "").trim().slice(0, 48),
    },
  };
}

function getCampaignIdFromUrl(url) {
  return sanitizeCampaignId(url.searchParams.get("campaign") || url.searchParams.get("campaignId") || "");
}

function getCampaignIdFromBodyOrUrl(body, url) {
  return sanitizeCampaignId(body?.campaignId || body?.campaign || getCampaignIdFromUrl(url));
}

function applyCampaignToFrontendUrl(url, campaignId) {
  const cleanCampaignId = sanitizeCampaignId(campaignId);
  if (cleanCampaignId !== DEFAULT_CAMPAIGN_ID) {
    url.searchParams.set("campaign", cleanCampaignId);
  }
}

function campaignKey(campaignId, key) {
  return `campaign:${sanitizeCampaignId(campaignId)}:${key}`;
}

async function getCampaignKv(kv, key, legacyKey = "") {
  const raw = await kv.get(key);
  if (raw !== null && raw !== undefined) return raw;
  if (legacyKey && legacyKey !== key) return kv.get(legacyKey);
  return raw;
}

async function putCampaignKv(kv, key, legacyKey, value, options) {
  await kv.put(key, value, options);
  // Keep the existing single-campaign keys warm for old clients until every consumer is migrated.
  if (legacyKey && legacyKey !== key && key.startsWith(`campaign:${DEFAULT_CAMPAIGN_ID}:`)) {
    await kv.put(legacyKey, value, options);
  }
}

function sanitizeDataCollection(value) {
  const collection = String(value || "").trim().toLowerCase().replace(/^\/+|\/+$/g, "");
  const allowedCollections = [
    "calendar",
    "crafting",
    "items",
    "bestiary",
    "characters",
    "quests",
    "locations",
    "maps",
    "monster-abilities",
    "transformations",
    "skill-trees",
    "skill-tree-states",
    "ability-icons",
    "ability-overrides",
    "item-overrides",
    "media-overrides",
    "asset-registry",
    "asset-sync-jobs",
    "asset-sync-archive",
    "asset-sync-backups"
  ];
  return allowedCollections.includes(collection) ? collection : "";
}

function dataCollectionKey(collection, campaignId = DEFAULT_CAMPAIGN_ID) {
  return campaignKey(campaignId, `data:${collection}:override`);
}

function managedActorIndexKey(campaignId = DEFAULT_CAMPAIGN_ID) {
  return campaignKey(campaignId, "managed-actors:index");
}

function managedActorRuntimeKey(campaignId, worldId, actorId) {
  return campaignKey(campaignId, `managed-actor-runtime:${sanitizeManagedActorId(worldId)}:${sanitizeManagedActorId(actorId)}`);
}

function managedActorDocumentKey(campaignId, worldId, actorId) {
  return campaignKey(campaignId, `managed-actor:${sanitizeManagedActorId(worldId)}:${sanitizeManagedActorId(actorId)}`);
}

function managedActorMediaCleanupKey(campaignId, worldId, actorId) {
  return campaignKey(campaignId, `managed-actor-media-cleanup:${sanitizeManagedActorId(worldId)}:${sanitizeManagedActorId(actorId)}`);
}

function managedActorProfileKey(campaignId, worldId, actorId) {
  return campaignKey(campaignId, `managed-actor-profile:${sanitizeManagedActorId(worldId)}:${sanitizeManagedActorId(actorId)}`);
}

function npcCategoryRegistryKey(campaignId = DEFAULT_CAMPAIGN_ID) {
  return campaignKey(campaignId, "npc-categories");
}

function itemCategoryRegistryKey(campaignId = DEFAULT_CAMPAIGN_ID) {
  return campaignKey(campaignId, "item-categories");
}

function managedActorProfileLinkKey(campaignId, legacyCharacterId) {
  return campaignKey(campaignId, `managed-actor-profile-link:${sanitizeAssetId(legacyCharacterId)}`);
}

function managedActorLegacyMigrationBackupKey(campaignId, worldId, actorId, legacyCharacterId, migrationId) {
  return campaignKey(campaignId, `managed-actor-migration-backup:${sanitizeManagedActorId(worldId)}:${sanitizeManagedActorId(actorId)}:${sanitizeAssetId(legacyCharacterId)}:${sanitizeAssetId(migrationId)}`);
}

function managedActorCommandQueueKey(campaignId, worldId) {
  return campaignKey(campaignId, `managed-actor-commands:${sanitizeManagedActorId(worldId)}`);
}
function managedActorCreateRequestQueueKey(campaignId) {
  return campaignKey(campaignId, "managed-actor-create-requests");
}


function inventoryKey(campaignId = DEFAULT_CAMPAIGN_ID) {
  return campaignKey(campaignId, "inventory/latest");
}

function sessionCurrentKey(campaignId = DEFAULT_CAMPAIGN_ID) {
  return campaignKey(campaignId, "session/current");
}

function sessionKey(campaignId, number) {
  return campaignKey(campaignId, `session/${number}`);
}

function sessionVotesKey(campaignId, number) {
  return campaignKey(campaignId, `session-votes/${number}`);
}

function sessionStartNotificationKey(campaignId, number) {
  return campaignKey(campaignId, `session/${number}/start-notified`);
}

async function handleSessionDiscordPollLink(request, fallbackCampaignId, env, corsHeaders) {
  if (!env.SIGILLO_KV) {
    return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
  }
  if (!env.JWT_SECRET) {
    return json({ ok: false, error: "Missing env.JWT_SECRET" }, 500, corsHeaders);
  }

  const user = await requireUser(request, env, corsHeaders);
  if (user instanceof Response) return user;

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: "Invalid JSON body" }, 400, corsHeaders);
  }

  const campaignId = sanitizeCampaignId(body?.campaignId || body?.campaign || fallbackCampaignId);
  const session = await loadSessionForDiscordAction(env, campaignId, body?.number);
  if (!session) {
    return json({ ok: false, error: "Session not found" }, 404, corsHeaders);
  }
  if (!canManageSessionDiscordAction(user, env, session)) {
    return json({ ok: false, error: "Forbidden: user must be campaign DM or poll manager" }, 403, corsHeaders);
  }
  if (session.disableDiscordNotifications) {
    return json({ ok: true, sent: false, disabled: true }, 200, corsHeaders);
  }

  const webhookUrl = getSessionDiscordWebhookUrl(env, campaignId);
  if (!webhookUrl) {
    return json({ ok: true, sent: false, missingWebhook: true }, 200, corsHeaders);
  }

  const pollUrl = getSessionPollUrlForDiscord(body, env, campaignId);
  await postDiscordJson(webhookUrl, {
    content: `@everyone Nuova sessione ${session.number} creata.\nVota qui: ${pollUrl}`
  });

  return json({ ok: true, sent: true }, 200, corsHeaders);
}

async function handleSessionDiscordCard(request, fallbackCampaignId, env, corsHeaders) {
  if (!env.SIGILLO_KV) {
    return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
  }
  if (!env.JWT_SECRET) {
    return json({ ok: false, error: "Missing env.JWT_SECRET" }, 500, corsHeaders);
  }

  const user = await requireUser(request, env, corsHeaders);
  if (user instanceof Response) return user;

  let formData;
  try {
    formData = await request.formData();
  } catch {
    return json({ ok: false, error: "Invalid multipart form data" }, 400, corsHeaders);
  }

  const campaignId = sanitizeCampaignId(formData.get("campaignId") || formData.get("campaign") || fallbackCampaignId);
  const session = await loadSessionForDiscordAction(env, campaignId, formData.get("number"));
  if (!session) {
    return json({ ok: false, error: "Session not found" }, 404, corsHeaders);
  }
  if (!canManageSessionDiscordAction(user, env, session)) {
    return json({ ok: false, error: "Forbidden: user must be campaign DM or poll manager" }, 403, corsHeaders);
  }
  if (session.disableDiscordNotifications) {
    return json({ ok: true, sent: false, disabled: true }, 200, corsHeaders);
  }

  const webhookUrl = getSessionDiscordWebhookUrl(env, campaignId);
  if (!webhookUrl) {
    return json({ ok: true, sent: false, missingWebhook: true }, 200, corsHeaders);
  }

  const file = formData.get("file");
  if (!isBlobLikeFile(file)) {
    return json({ ok: false, error: "Missing file" }, 400, corsHeaders);
  }
  if (Number(file.size || 0) > 8 * 1024 * 1024) {
    return json({ ok: false, error: "File too large: max 8 MB" }, 413, corsHeaders);
  }

  const discordForm = new FormData();
  discordForm.append("content", buildSessionCardDiscordContent(session));
  discordForm.append("file", file, sanitizeDiscordFilename(file.name || `sessione-${session.number}.png`));
  await postDiscordForm(webhookUrl, discordForm);

  return json({ ok: true, sent: true }, 200, corsHeaders);
}

async function handleDiscordShareCard(request, fallbackCampaignId, env, corsHeaders = {}) {
  if (!env.SIGILLO_KV) return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
  if (!env.JWT_SECRET) return json({ ok: false, error: "Missing env.JWT_SECRET" }, 500, corsHeaders);

  const user = await requireUser(request, env, corsHeaders);
  if (user instanceof Response) return user;

  let form;
  try {
    form = await request.formData();
  } catch {
    return json({ ok: false, error: "Invalid multipart form data" }, 400, corsHeaders);
  }

  const campaignId = sanitizeCampaignId(form.get("campaignId") || form.get("campaign") || fallbackCampaignId);
  const canPublish = isAuthenticatedGlobalAdmin(user, env)
    || await isAuthenticatedCampaignContentEditor(user, env, campaignId);
  if (!canPublish) {
    return json({ ok: false, error: "Forbidden: user must be the campaign DM or content editor" }, 403, corsHeaders);
  }

  const kind = String(form.get("kind") || "").trim().toLowerCase();
  if (!["npc", "item"].includes(kind)) return json({ ok: false, error: "Invalid share kind" }, 400, corsHeaders);
  const source = String(form.get("source") || (kind === "npc" ? "characters" : "items")).trim().toLowerCase();
  const entityId = sanitizeAssetId(form.get("entityId") || "");
  const worldId = sanitizeManagedActorId(form.get("worldId") || "");
  const actorId = sanitizeManagedActorId(form.get("actorId") || "");
  if (!entityId) return json({ ok: false, error: "Missing entity id" }, 400, corsHeaders);
  if (kind === "item" && source !== "items") return json({ ok: false, error: "Invalid item source" }, 400, corsHeaders);
  if (kind === "npc" && !["characters", "managed"].includes(source)) return json({ ok: false, error: "Invalid NPC source" }, 400, corsHeaders);
  if (source === "managed" && (!worldId || !actorId)) return json({ ok: false, error: "Missing managed actor identity" }, 400, corsHeaders);

  const exists = await discordShareEntityExists(env, campaignId, { kind, source, entityId, worldId, actorId });
  if (exists === false) return json({ ok: false, error: "Shared entity not found" }, 404, corsHeaders);

  const file = form.get("file");
  if (!isBlobLikeFile(file)) return json({ ok: false, error: "Missing file" }, 400, corsHeaders);
  const fileType = String(file.type || "").trim().toLowerCase();
  if (fileType && fileType !== "image/png") return json({ ok: false, error: "Only PNG cards are supported" }, 415, corsHeaders);
  if (Number(file.size || 0) > 8 * 1024 * 1024) return json({ ok: false, error: "File too large: max 8 MB" }, 413, corsHeaders);

  const channelId = getDiscordShareChannelId(env, campaignId, kind);
  if (!channelId) return json({ ok: true, sent: false, missingChannel: true }, 200, corsHeaders);
  if (!String(env.DISCORD_BOT_TOKEN || "").trim()) {
    return json({ ok: false, error: "Discord bot is not configured" }, 503, corsHeaders);
  }

  const publicUrl = buildDiscordSharePublicUrl(env, campaignId, { kind, source, entityId, worldId, actorId });
  const label = kind === "npc" ? "NPC" : "Oggetto";
  const result = await sendDiscordBotChannelCard(env, channelId, {
    content: "**" + label + " condiviso dalla wiki**\n" + publicUrl,
    file,
    filename: sanitizeDiscordFilename(file.name || (kind + "-" + entityId + ".png")),
    description: label + " della campagna " + campaignId,
  });
  if (!result.ok) {
    console.error("Discord share card failed", { campaignId, kind, status: result.status, error: result.error });
    return json({ ok: false, error: "Discord: " + String(result.error || "invio fallito").slice(0, 180) }, 502, corsHeaders);
  }

  const messageId = sanitizeDiscordShareChannelId(result.data?.id || "");
  const guildId = sanitizeDiscordShareChannelId(result.data?.guild_id || "");
  const discordUrl = messageId
    ? "https://discord.com/channels/" + (guildId || "@me") + "/" + channelId + "/" + messageId
    : "";
  return json({ ok: true, sent: true, messageId, discordUrl }, 200, corsHeaders);
}

async function discordShareEntityExists(env, campaignId, identity) {
  if (identity.source === "managed") {
    const raw = await env.SIGILLO_KV.get(managedActorDocumentKey(campaignId, identity.worldId, identity.actorId));
    const actor = safeJsonParse(raw);
    return Boolean(actor && String(actor.actorType || "npc").trim().toLowerCase() === "npc");
  }

  const collection = identity.kind === "item" ? "items" : "characters";
  const document = await readDataCollectionDocument(collection, campaignId, env);
  if (Array.isArray(document?.data)) return discordShareCollectionHasEntity(document.data, identity);

  const staticData = await loadDiscordShareStaticCollection(env, campaignId, collection);
  if (Array.isArray(staticData)) return discordShareCollectionHasEntity(staticData, identity);

  // A temporary static-catalog failure must not block an already authorized DM.
  return null;
}

function discordShareCollectionHasEntity(data, identity) {
  return data.some((entry) => {
    if (!entry || typeof entry !== "object") return false;
    if (identity.kind === "npc" && String(entry.type || "npc").trim().toLowerCase() !== "npc") return false;
    return sanitizeAssetId(entry.id || entry.actorId || entry.name || "") === identity.entityId;
  });
}

async function loadDiscordShareStaticCollection(env, campaignId, collection) {
  const base = String(env.FE_URL || "https://khuzoe.github.io/sigillo-del-male/").trim();
  const root = base.endsWith("/") ? base : base + "/";
  const cleanCampaignId = sanitizeCampaignId(campaignId);
  const relative = cleanCampaignId === DEFAULT_CAMPAIGN_ID
    ? "assets/data/" + collection + ".json"
    : "campaigns/" + cleanCampaignId + "/data/" + collection + ".json";
  try {
    const response = await fetch(new URL(relative, root).toString(), { cf: { cacheEverything: true, cacheTtl: 120 } });
    if (!response.ok) return null;
    const payload = await response.json();
    return Array.isArray(payload) ? payload : (Array.isArray(payload?.data) ? payload.data : null);
  } catch {
    return null;
  }
}

function getDiscordShareChannelId(env, campaignId, kind) {
  const cleanCampaignId = sanitizeCampaignId(campaignId);
  const campaignSuffix = cleanCampaignId.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
  const kindSuffix = kind.toUpperCase();
  const direct = sanitizeDiscordShareChannelId(
    env["DISCORD_SHARE_CHANNEL_" + campaignSuffix + "_" + kindSuffix]
      || env["DISCORD_SHARE_CHANNEL_" + campaignSuffix]
      || ""
  );
  if (direct) return direct;

  const raw = String(env.DISCORD_SHARE_CHANNELS || "").trim();
  if (!raw) return "";
  try {
    const map = JSON.parse(raw);
    if (map && typeof map === "object" && !Array.isArray(map)) {
      const campaign = map[cleanCampaignId];
      const candidate = campaign && typeof campaign === "object"
        ? campaign[kind] || campaign.default || campaign.channel
        : campaign;
      const nested = sanitizeDiscordShareChannelId(candidate || map[cleanCampaignId + "." + kind] || "");
      if (nested) return nested;
    }
  } catch {
    // Also accept campaign.kind=channel;campaign=channel.
  }

  for (const entry of raw.split(/[\r\n;]+/).map((value) => value.trim()).filter(Boolean)) {
    const separator = entry.includes("=") ? entry.indexOf("=") : entry.indexOf("|");
    if (separator <= 0) continue;
    const key = String(entry.slice(0, separator)).trim().toLowerCase();
    if (key !== cleanCampaignId + "." + kind && key !== cleanCampaignId) continue;
    const channelId = sanitizeDiscordShareChannelId(entry.slice(separator + 1));
    if (channelId) return channelId;
  }
  return "";
}

function sanitizeDiscordShareChannelId(value) {
  const id = String(value || "").trim();
  return /^\d{5,32}$/.test(id) ? id : "";
}

function buildDiscordSharePublicUrl(env, campaignId, identity) {
  const base = String(env.FE_URL || "https://khuzoe.github.io/sigillo-del-male/").trim();
  const root = base.endsWith("/") ? base : base + "/";
  let target;
  if (identity.kind === "item") {
    target = new URL("pages/oggetti.html", root);
    target.hash = identity.entityId;
  } else if (identity.source === "managed") {
    target = new URL("pages/characters/managed-actor.html", root);
    target.searchParams.set("world", identity.worldId);
    target.searchParams.set("actor", identity.actorId);
  } else {
    target = new URL("pages/characters/character.html", root);
    target.searchParams.set("id", identity.entityId);
    target.searchParams.set("type", "npc");
  }
  applyCampaignToFrontendUrl(target, campaignId);
  return target.toString();
}
function scrubSessionData(session) {
  if (!session || typeof session !== "object") return session;
  const copy = { ...session };
  delete copy.discordWebhookUrl;
  return copy;
}

async function loadPollIcons(campaignId, env) {
  const saved = safeJsonParse(await env.SIGILLO_KV.get(campaignKey(campaignId, "poll-icons")));
  return {
    campaignId,
    voteIcons: saved?.voteIcons || {},
    compositions: saved?.compositions || {},
    compositionVersion: 1,
    version: saved?.version || "",
    updatedAt: saved?.updatedAt || "",
  };
}

async function withPollIcons(session, campaignId, env) {
  const settings = await loadPollIcons(campaignId, env);
  return { ...scrubSessionData(session), voteIconOverrides: settings.voteIcons, voteIconCompositions: settings.compositions, voteIconsVersion: settings.version };
}

function pollStorage(env, campaignId) {
  const enabled = String(env.POLL_D1_CAMPAIGNS || "").split(/[,;\s]+/).includes(campaignId);
  return enabled ? new D1PollStore(env, campaignId) : null;
}

function pollWriteMaintenance(env, campaignId, corsHeaders) {
  const paused = String(env.POLL_WRITES_PAUSED_CAMPAIGNS || "").split(/[,;\s]+/).includes(campaignId);
  return paused ? json({ ok: false, code: "POLL_WRITES_PAUSED", error: "Sondaggi in manutenzione. Riprova tra poco." },
    503, { ...corsHeaders, "Cache-Control": "no-store", "Retry-After": "60" }) : null;
}

async function readPollSessionRaw(env, campaignId, number) {
  const storage = pollStorage(env, campaignId);
  let raw;
  if (storage) {
    const session = number == null ? await storage.getCurrentSession() : await storage.getSession(number);
    raw = session ? JSON.stringify(session) : null;
  } else {
    const key = number == null ? "session/current" : "session/" + number;
    raw = await getCampaignKv(env.SIGILLO_KV, campaignKey(campaignId, key), campaignId === DEFAULT_CAMPAIGN_ID ? key : "");
  }
  const campaign = raw && await directoryCampaign(env, campaignId);
  return campaign ? JSON.stringify({...JSON.parse(raw), dmAccountId: campaign.dm_account_id, dmDiscordId: ""}) : raw;
}

function validPollIconPath(path, campaignId) {
  const prefix = `media/campaigns/${campaignId}/poll-icons/`;
  return typeof path === "string" && path.startsWith(prefix)
    && /^[a-z0-9][a-z0-9_-]{0,179}\.webp$/.test(path.slice(prefix.length));
}

function validPollIconComposition(value, campaignId) {
  return value && typeof value === "object" && !Array.isArray(value) && value.version === 1
    && Object.keys(value).every(key => ["version", "sourcePath", "x", "y", "scale"].includes(key))
    && (value.sourcePath === null || validPollIconPath(value.sourcePath, campaignId))
    && typeof value.x === "number" && Number.isFinite(value.x) && Math.abs(value.x) <= 100
    && typeof value.y === "number" && Number.isFinite(value.y) && Math.abs(value.y) <= 100
    && typeof value.scale === "number" && Number.isFinite(value.scale) && value.scale >= 20 && value.scale <= 300;
}

async function handlePollIcons(request, campaignId, env, corsHeaders) {
  if (!env.SIGILLO_KV) return json({ ok: false, error: "Archivio non disponibile." }, 503, corsHeaders);
  if (request.method === "GET") {
    return json(await loadPollIcons(campaignId, env), 200, { ...corsHeaders, "Cache-Control": "no-store" });
  }
  const user = await requireUser(request, env, corsHeaders);
  if (user instanceof Response) return user;
  if (!isAuthenticatedGlobalAdmin(user, env)) {
    return json({ ok: false, error: "Solo l’admin può personalizzare le icone dei sondaggi." }, 403, corsHeaders);
  }
  const body = await request.json().catch(() => null);
  if (!body || (body.campaignId && body.campaignId !== campaignId) || typeof body.version !== "string"
      || !Array.isArray(body.changes) || !body.changes.length || body.changes.length > 150) {
    return json({ ok: false, error: "Configurazione icone non valida." }, 400, corsHeaders);
  }
  const seen = new Set();
  for (const change of body.changes) {
    if (!change || typeof change.playerId !== "string" || !/^[a-z0-9][a-z0-9_-]{0,99}$/.test(change.playerId)
        || ["constructor", "prototype", "__proto__"].includes(change.playerId)
        || !["yes", "maybe", "no"].includes(change.state) || seen.has(`${change.playerId}:${change.state}`)) {
      return json({ ok: false, error: "Partecipante o risposta non validi." }, 400, corsHeaders);
    }
    seen.add(`${change.playerId}:${change.state}`);
    if (change.path !== null && !validPollIconPath(change.path, campaignId)) {
      return json({ ok: false, error: "L’immagine deve appartenere alle icone di questa campagna." }, 400, corsHeaders);
    }
    if (change.composition !== undefined && (!change.path || !validPollIconComposition(change.composition, campaignId)
        || change.composition.sourcePath === change.path)) {
      return json({ ok: false, error: "Posizione o immagine originale non valide." }, 400, corsHeaders);
    }
  }
  // Changes are applied only after every supplied image has been verified.
  for (const change of body.changes) {
    if (change.path && (!env.MEDIA_BUCKET || !await env.MEDIA_BUCKET.head(change.path.slice(6)))) {
      return json({ ok: false, error: "Immagine non trovata. Ricaricala prima di salvare." }, 400, corsHeaders);
    }
    if (change.composition?.sourcePath && !await env.MEDIA_BUCKET.head(change.composition.sourcePath.slice(6))) {
      return json({ ok: false, error: "Immagine originale non trovata. Ricaricala prima di salvare." }, 400, corsHeaders);
    }
  }
  const settings = await loadPollIcons(campaignId, env);
  if (body.version !== settings.version) {
    return json({ ok: false, error: "Le icone sono state modificate altrove. Chiudi e riapri il pannello prima di riprovare." }, 409, corsHeaders);
  }
  for (const { playerId, state, path, composition } of body.changes) {
    if (path) settings.voteIcons[playerId] = { ...settings.voteIcons[playerId], [state]: path };
    else if (Object.hasOwn(settings.voteIcons, playerId)) {
      delete settings.voteIcons[playerId][state];
      if (!Object.keys(settings.voteIcons[playerId]).length) delete settings.voteIcons[playerId];
    }
    if (composition) settings.compositions[playerId] = { ...settings.compositions[playerId], [state]: composition };
    else if (Object.hasOwn(settings.compositions, playerId)) {
      delete settings.compositions[playerId][state];
      if (!Object.keys(settings.compositions[playerId]).length) delete settings.compositions[playerId];
    }
  }
  settings.version = crypto.randomUUID();
  settings.updatedAt = new Date().toISOString();
  await env.SIGILLO_KV.put(campaignKey(campaignId, "poll-icons"), JSON.stringify(settings));
  return json({ ok: true, ...settings }, 200, corsHeaders);
}

async function loadSessionForDiscordAction(env, campaignId, rawNumber) {
  const cleanCampaignId = sanitizeCampaignId(campaignId);
  const numberText = String(rawNumber || "").trim();
  const number = /^\d+$/.test(numberText) ? Number(numberText) : 0;
  const raw = number > 0
    ? await readPollSessionRaw(env, cleanCampaignId, number)
    : await readPollSessionRaw(env, cleanCampaignId);
  const session = safeJsonParse(raw);
  return session && typeof session === "object" ? { ...session, campaignId: session.campaignId || cleanCampaignId } : null;
}

function canManageSessionDiscordAction(user, env, session) {
  if (isAuthenticatedGlobalAdmin(user, env)) return true;
  const accountId = getAuthenticatedAccountId(user, env);
  const discordId = getAuthenticatedDiscordId(user);
  const dmAccountId = sanitizeAccountId(session?.dmAccountId || "");
  const dmDiscordId = String(session?.dmDiscordId || "").trim();
  const managerAccountIds = normalizeStringList(session?.pollManagerAccountIds || session?.sessionManagerAccountIds || []).map(sanitizeAccountId);
  const managerDiscordIds = normalizeDiscordIdList(session?.pollManagerDiscordIds || session?.sessionManagerDiscordIds || []);
  return (dmAccountId && accountId === dmAccountId)
    || (dmDiscordId && discordId === dmDiscordId)
    || (accountId && managerAccountIds.includes(accountId))
    || (discordId && managerDiscordIds.includes(discordId));
}

function getSessionPollUrlForDiscord(body, env, campaignId) {
  const candidate = String(body?.pollUrl || "").trim();
  if (/^https:\/\/khuzoe\.github\.io\/sigillo-del-male\//.test(candidate)) return candidate;
  const base = String(env.FE_URL || "https://khuzoe.github.io/sigillo-del-male/").trim() || "https://khuzoe.github.io/sigillo-del-male/";
  const root = base.endsWith("/") ? base : `${base}/`;
  const url = new URL("pages/sondaggio.html", root);
  applyCampaignToFrontendUrl(url, campaignId);
  return url.toString();
}

function getSessionDiscordWebhookUrl(env, campaignId) {
  const cleanCampaignId = sanitizeCampaignId(campaignId);
  const suffix = cleanCampaignId.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
  const direct = String(env[`SESSION_DISCORD_WEBHOOK_${suffix}`] || env[`DISCORD_WEBHOOK_${suffix}`] || "").trim();
  if (isDiscordWebhookUrl(direct)) return direct;

  const mapped = getCampaignWebhookFromMap(env.SESSION_DISCORD_WEBHOOKS || env.DISCORD_WEBHOOK_URLS || "", cleanCampaignId);
  if (mapped) return mapped;

  const defaultWebhook = String(env.SESSION_DISCORD_WEBHOOK_URL || env.DISCORD_WEBHOOK_URL || "").trim();
  return cleanCampaignId === DEFAULT_CAMPAIGN_ID && isDiscordWebhookUrl(defaultWebhook) ? defaultWebhook : "";
}

function getCampaignWebhookFromMap(rawValue, campaignId) {
  const raw = String(rawValue || "").trim();
  if (!raw) return "";
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const candidate = String(parsed[campaignId] || "").trim();
      return isDiscordWebhookUrl(candidate) ? candidate : "";
    }
  } catch {
    // Support delimited secrets: campaign=url;other-campaign=url
  }

  const entries = raw.split(/[\r\n;]+/).map((entry) => entry.trim()).filter(Boolean);
  for (const entry of entries) {
    const separatorIndex = entry.includes("=") ? entry.indexOf("=") : entry.indexOf("|");
    if (separatorIndex <= 0) continue;
    const key = sanitizeCampaignId(entry.slice(0, separatorIndex));
    const value = entry.slice(separatorIndex + 1).trim();
    if (key === campaignId && isDiscordWebhookUrl(value)) return value;
  }
  return "";
}

function buildSessionCardDiscordContent(session) {
  if (session?.isScheduled) {
    const date = String(session.date || "").trim();
    const timeStart = String(session.timeStart || "").trim();
    const timeEnd = String(session.timeEnd || "").trim();
    const range = timeStart && timeEnd ? `${timeStart} - ${timeEnd}` : timeStart;
    return `@everyone Sessione ${session.number} fissata: ${date}${range ? ` · ${range}` : ""}`;
  }
  return `Sessione ${session?.number || ""} - card generata`;
}

function isBlobLikeFile(value) {
  return value && typeof value === "object" && typeof value.arrayBuffer === "function" && typeof value.size === "number";
}

function sanitizeDiscordFilename(value) {
  const name = String(value || "sessione.png")
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
  return name || "sessione.png";
}

async function postDiscordJson(webhookUrl, body) {
  const response = await fetch(`${webhookUrl}?wait=true`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(`Discord webhook HTTP ${response.status}`);
  }
  return response.json().catch(() => null);
}

async function postDiscordForm(webhookUrl, formData) {
  const response = await fetch(`${webhookUrl}?wait=true`, {
    method: "POST",
    body: formData,
  });
  if (!response.ok) {
    throw new Error(`Discord webhook HTTP ${response.status}`);
  }
  return response.json().catch(() => null);
}
async function handleSessionStartNotifications(env) {
  if (!env.SIGILLO_KV) return;

  const campaigns = getSessionNotificationCampaignIds(env);
  await Promise.all(campaigns.map((campaignId) => handleSessionStartNotificationForCampaign(env, campaignId)));
}

function getSessionNotificationCampaignIds(env) {
  const raw = env.SESSION_START_NOTIFY_CAMPAIGNS || `${DEFAULT_CAMPAIGN_ID},mago-folle,oltre-il-velo`;
  return [...new Set(normalizeDelimitedStringList(raw).map(sanitizeCampaignId))];
}

async function handleSessionStartNotificationForCampaign(env, campaignId) {
  const raw = await readPollSessionRaw(env, campaignId);
  const session = safeJsonParse(raw);
  if (!session || typeof session !== "object") return;
  if (!session.isScheduled || session.disableDiscordNotifications) return;

  const number = Number(session.number);
  const webhookUrl = getSessionDiscordWebhookUrl(env, campaignId);
  if (!Number.isInteger(number) || number <= 0) return;
  if (!webhookUrl) return;

  const start = parseItalianSessionStart(session.date, session.timeStart);
  if (!start) return;

  const now = getRomeDateTimeParts();
  if (now.date !== start.date) return;

  const minutesFromStart = now.minutes - start.minutes;
  if (minutesFromStart < 0 || minutesFromStart > 15) return;

  const notifiedKey = sessionStartNotificationKey(campaignId, number);
  const alreadyNotified = await env.SIGILLO_KV.get(notifiedKey);
  if (alreadyNotified) return;

  const campaignName = String(session.campaignName || campaignId).trim();
  const timeEnd = String(session.timeEnd || "").trim();
  const content = [
    `@everyone La sessione ${number} di ${campaignName} inizia ora.`,
    timeEnd ? `Orario: ${session.timeStart} - ${timeEnd}` : `Orario: ${session.timeStart}`,
  ].join("\n");

  try {
    await postDiscordJson(webhookUrl, { content });
  } catch (error) {
    console.error("Session start Discord notification failed", {
      campaignId,
      number,
      message: error?.message || String(error),
    });
    return;
  }

  await env.SIGILLO_KV.put(
    notifiedKey,
    JSON.stringify({ campaignId, number, sentAt: new Date().toISOString() }),
    { expirationTtl: 60 * 60 * 24 * 45 }
  );
}

function isDiscordWebhookUrl(value) {
  return /^https:\/\/(?:canary\.|ptb\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9._-]+$/.test(String(value || "").trim());
}

function parseItalianSessionStart(dateLabel, timeStart) {
  const normalizedDate = normalizeTextForMatch(dateLabel);
  const dateMatch = normalizedDate.match(/\b(\d{1,2})\s+([a-z]+)\s+(\d{4})\b/);
  const timeMatch = String(timeStart || "").match(/\b(\d{1,2}):(\d{2})\b/);
  if (!dateMatch || !timeMatch) return null;

  const day = Number(dateMatch[1]);
  const month = ITALIAN_MONTHS[dateMatch[2]];
  const year = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);
  if (!Number.isInteger(day) || !Number.isInteger(month) || !Number.isInteger(year)) return null;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;

  return {
    date: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
    minutes: hour * 60 + minute,
  };
}

const ITALIAN_MONTHS = {
  gennaio: 1,
  febbraio: 2,
  marzo: 3,
  aprile: 4,
  maggio: 5,
  giugno: 6,
  luglio: 7,
  agosto: 8,
  settembre: 9,
  ottobre: 10,
  novembre: 11,
  dicembre: 12,
};

function normalizeTextForMatch(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function getRomeDateTimeParts() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Rome",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date());
  const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const hour = Number(map.hour === "24" ? "0" : map.hour);
  const minute = Number(map.minute || "0");
  return {
    date: `${map.year}-${map.month}-${map.day}`,
    minutes: hour * 60 + minute,
  };
}

const MISSION_TYPES = new Set(["main", "side", "personal", "faction"]);
const MISSION_STATUSES = new Set(["draft", "available", "active", "completed", "failed", "archived"]);
const MISSION_VISIBILITIES = new Set(["public", "players", "assigned", "dm"]);
const MISSION_OBJECTIVE_STATUSES = new Set(["pending", "active", "completed", "failed", "hidden", "archived"]);

function missionText(value, maxLength = 4000) {
  return String(value ?? "").trim().slice(0, maxLength);
}

function missionId(value, fallback = "") {
  const clean = String(value || fallback)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9:_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
  return clean || `mission-${crypto.randomUUID().slice(0, 12)}`;
}

function normalizeMissionEntityRef(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const id = missionId(value.id || value.actorId || value.characterId || value.slug || "", "entity");
  const type = ["npc", "player", "companion", "faction", "location"].includes(String(value.type || "").toLowerCase())
    ? String(value.type).toLowerCase()
    : "npc";
  const accountIds = [...new Set([
    value.accountId,
    ...(Array.isArray(value.accountIds) ? value.accountIds : []),
  ].map(sanitizeAccountId).filter(Boolean))].slice(0, 16);
  return {
    id,
    type,
    name: missionText(value.name || value.label || id, 120),
    accountIds,
    worldId: missionText(value.worldId, 96),
    actorId: missionText(value.actorId, 96),
  };
}

function normalizeMissionEntityRefs(value, max = 32) {
  const refs = Array.isArray(value) ? value : value ? [value] : [];
  const normalized = refs.map(normalizeMissionEntityRef).filter(Boolean).slice(0, max);
  return normalized.filter((entry, index) => normalized.findIndex((candidate) => candidate.id === entry.id && candidate.type === entry.type) === index);
}

function normalizeMissionObjective(value, index = 0, depth = 0, counter = { count: 0 }) {
  if (!value || typeof value !== "object" || Array.isArray(value) || depth > 6 || counter.count >= 320) return null;
  counter.count += 1;
  const statusValue = String(value.status || "pending").toLowerCase();
  const visibilityValue = String(value.visibility || (statusValue === "hidden" ? "dm" : "public")).toLowerCase();
  const target = Math.max(1, Math.min(999999, Number(value.progress?.target ?? value.target ?? 1) || 1));
  const current = Math.max(0, Math.min(target, Number(value.progress?.current ?? value.current ?? (statusValue === "completed" ? target : 0)) || 0));
  const childrenInput = value.subObjectives || value.children || value.subquests || [];
  const objective = {
    id: missionId(value.id || `objective-${depth + 1}-${index + 1}`, `objective-${depth + 1}-${index + 1}`),
    title: missionText(value.title || value.name || "Obiettivo senza titolo", 240),
    description: missionText(value.description, 6000),
    status: MISSION_OBJECTIVE_STATUSES.has(statusValue) ? statusValue : "pending",
    visibility: MISSION_VISIBILITIES.has(visibilityValue) ? visibilityValue : "public",
    required: value.required !== false && value.optional !== true,
    progress: { current, target },
    assigneeRefs: normalizeMissionEntityRefs(value.assigneeRefs || value.assignees || [], 16),
    reward: missionText(value.reward || value.rewards, 1000),
    subObjectives: [],
  };
  objective.subObjectives = (Array.isArray(childrenInput) ? childrenInput : [])
    .map((child, childIndex) => normalizeMissionObjective(child, childIndex, depth + 1, counter))
    .filter(Boolean);
  return objective;
}

function normalizeMissionRecord(value, options = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const typeValue = String(value.type || "side").toLowerCase();
  const statusValue = String(value.status || "draft").toLowerCase();
  const visibilityValue = String(value.visibility || "dm").toLowerCase();
  const objectiveCounter = { count: 0 };
  const objectivesInput = Array.isArray(value.objectives) ? value.objectives : [];
  const normalized = {
    id: missionId(value.id || options.fallbackId || value.title || ""),
    revision: Math.max(1, Number(value.revision || options.revision || 1) || 1),
    type: MISSION_TYPES.has(typeValue) ? typeValue : "side",
    status: MISSION_STATUSES.has(statusValue) ? statusValue : "draft",
    visibility: MISSION_VISIBILITIES.has(visibilityValue) ? visibilityValue : "dm",
    title: missionText(value.title || "Missione senza titolo", 240),
    summary: missionText(value.summary, 1200),
    description: missionText(value.description, 12000),
    dmNotes: missionText(value.dmNotes, 12000),
    giverRefs: normalizeMissionEntityRefs(value.giverRefs || value.giverRef || [], 12),
    assigneeRefs: normalizeMissionEntityRefs(value.assigneeRefs || value.assignees || [], 32),
    links: normalizeMissionEntityRefs(value.links || [], 32),
    tags: normalizeStringList(Array.isArray(value.tags) ? value.tags : []).slice(0, 24),
    rewards: missionText(value.rewards || value.reward, 4000),
    objectives: objectivesInput
      .map((objective, index) => normalizeMissionObjective(objective, index, 0, objectiveCounter))
      .filter(Boolean),
    createdAt: missionText(value.createdAt || options.now || new Date().toISOString(), 64),
    createdBy: missionText(value.createdBy || options.updatedBy, 120),
    updatedAt: missionText(value.updatedAt || options.now || new Date().toISOString(), 64),
    updatedBy: missionText(value.updatedBy || options.updatedBy, 120),
    legacySource: value.legacySource && typeof value.legacySource === "object" ? {
      collection: missionText(value.legacySource.collection, 40),
      id: missionText(value.legacySource.id, 120),
      copiedAt: missionText(value.legacySource.copiedAt, 64),
    } : null,
  };
  return normalized;
}

function missionReaderCanSeeRefList(refs, accountId) {
  if (!accountId) return false;
  return normalizeMissionEntityRefs(refs).some((ref) => ref.accountIds.includes(accountId) || sanitizeAccountId(ref.id) === accountId);
}

function missionVisibilityAllows(visibility, user, isEditor, accountId, assigneeRefs = []) {
  if (isEditor) return true;
  const normalized = MISSION_VISIBILITIES.has(String(visibility || "").toLowerCase())
    ? String(visibility).toLowerCase()
    : "dm";
  if (normalized === "public") return true;
  if (normalized === "players") return Boolean(user);
  if (normalized === "assigned") return Boolean(user && missionReaderCanSeeRefList(assigneeRefs, accountId));
  return false;
}

function publicMissionEntityRef(ref) {
  return {
    id: ref.id,
    type: ref.type,
    name: ref.name,
    worldId: ref.worldId,
    actorId: ref.actorId,
  };
}

function projectMissionObjectiveForReader(objective, reader, missionAssignees) {
  if (!objective || objective.status === "hidden" || objective.status === "archived") {
    return reader.isEditor ? objective : null;
  }
  const assignees = objective.assigneeRefs?.length ? objective.assigneeRefs : missionAssignees;
  if (!missionVisibilityAllows(objective.visibility, reader.user, reader.isEditor, reader.accountId, assignees)) return null;
  const projected = {
    ...objective,
    assigneeRefs: (objective.assigneeRefs || []).map(publicMissionEntityRef),
    subObjectives: (objective.subObjectives || [])
      .map((child) => projectMissionObjectiveForReader(child, reader, missionAssignees))
      .filter(Boolean),
  };
  return projected;
}

function projectMissionForReader(mission, reader) {
  if (!reader.isEditor && ["draft", "archived"].includes(mission.status)) return null;
  if (!missionVisibilityAllows(mission.visibility, reader.user, reader.isEditor, reader.accountId, mission.assigneeRefs)) return null;
  if (reader.isEditor) return mission;
  const projected = {
    ...mission,
    dmNotes: "",
    giverRefs: (mission.giverRefs || []).map(publicMissionEntityRef),
    assigneeRefs: (mission.assigneeRefs || []).map(publicMissionEntityRef),
    links: (mission.links || []).map(publicMissionEntityRef),
    objectives: (mission.objectives || [])
      .map((objective) => projectMissionObjectiveForReader(objective, reader, mission.assigneeRefs || []))
      .filter(Boolean),
  };
  delete projected.legacySource;
  return projected;
}

async function isMissionEditor(user, env, campaignId) {
  if (!user) return false;
  if (isAuthenticatedGlobalAdmin(user, env)) return true;
  const accountId = getAuthenticatedAccountId(user, env);
  const discordId = getAuthenticatedDiscordId(user);
  if (isExplicitDataAdmin(accountId, discordId, env)) return true;
  return isAuthenticatedCampaignContentEditor(user, env, campaignId);
}
async function getMissionReader(request, campaignId, env) {
  const user = await getOptionalAuthenticatedUser(request, env);
  const isEditor = Boolean(user && await isMissionEditor(user, env, campaignId));
  return {
    user,
    isEditor,
    accountId: user ? getAuthenticatedAccountId(user, env) : "",
  };
}

async function readMissionDocument(campaignId, env) {
  const raw = await env.SIGILLO_KV.get(dataCollectionKey("missions", campaignId));
  if (!raw) return null;
  const document = safeJsonParse(raw);
  return document && Array.isArray(document.data) ? document : { invalid: true };
}

async function requireMissionEditor(request, campaignId, env, corsHeaders) {
  const user = await requireUser(request, env, corsHeaders);
  if (user instanceof Response) return user;
  if (!await isMissionEditor(user, env, campaignId)) {
    return json({ ok: false, error: "Forbidden: mission editing requires campaign editor permissions" }, 403, corsHeaders);
  }
  return user;
}

async function handleMissionsGet(request, campaignId, env, corsHeaders = {}) {
  if (!env.SIGILLO_KV) return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
  const cleanCampaignId = sanitizeCampaignId(campaignId);
  const reader = await getMissionReader(request, cleanCampaignId, env);
  const document = await readMissionDocument(cleanCampaignId, env);
  if (document?.invalid) return json({ ok: false, error: "Stored missions document is invalid" }, 500, corsHeaders);
  if (!document) {
    return json({
      ok: true,
      campaignId: cleanCampaignId,
      schemaVersion: 2,
      source: "missing",
      version: 0,
      data: null,
      permissions: { canEdit: reader.isEditor },
    }, 200, { ...corsHeaders, "Cache-Control": "no-store" });
  }
  const normalized = document.data
    .map((mission, index) => normalizeMissionRecord(mission, { fallbackId: `mission-${index + 1}` }))
    .filter(Boolean);
  const visible = normalized.map((mission) => projectMissionForReader(mission, reader)).filter(Boolean);
  return json({
    ok: true,
    campaignId: cleanCampaignId,
    schemaVersion: 2,
    source: "kv",
    version: Number(document.version || 1),
    updatedAt: document.updatedAt || null,
    updatedBy: document.updatedBy || null,
    data: visible,
    permissions: { canEdit: reader.isEditor },
  }, 200, { ...corsHeaders, "Cache-Control": "no-store" });
}

async function handleMissionsBootstrap(request, fallbackCampaignId, env, corsHeaders = {}) {
  if (!env.SIGILLO_KV) return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
  let body;
  try { body = await request.json(); } catch (_) {
    return json({ ok: false, error: "Invalid JSON body" }, 400, corsHeaders);
  }
  const campaignId = sanitizeCampaignId(body?.campaignId || body?.campaign || fallbackCampaignId);
  const user = await requireMissionEditor(request, campaignId, env, corsHeaders);
  if (user instanceof Response) return user;
  const existing = await readMissionDocument(campaignId, env);
  if (existing?.invalid) return json({ ok: false, error: "Stored missions document is invalid" }, 500, corsHeaders);
  if (existing) {
    return json({ ok: true, created: false, campaignId, version: Number(existing.version || 1), data: existing.data }, 200, corsHeaders);
  }
  const input = Array.isArray(body?.data) ? body.data : null;
  if (!input) return json({ ok: false, error: "Expected { data: [...] }" }, 400, corsHeaders);
  if (input.length > 240) return json({ ok: false, error: "Too many missions" }, 413, corsHeaders);
  const now = new Date().toISOString();
  const updatedBy = missionText(user.global_name || user.username || user.sub, 120);
  const data = input.map((mission, index) => normalizeMissionRecord(mission, {
    fallbackId: `mission-${index + 1}`,
    revision: 1,
    now,
    updatedBy,
  })).filter(Boolean);
  const document = {
    schemaVersion: 2,
    version: 1,
    collection: "missions",
    campaignId,
    updatedAt: now,
    updatedBy,
    migratedFrom: {
      collection: "quests",
      version: Math.max(0, Number(body?.sourceVersion || 0) || 0),
      copiedAt: now,
      recordCount: data.length,
    },
    data,
  };
  const serialized = JSON.stringify(document);
  if (serialized.length > 1024 * 1024) return json({ ok: false, error: "Payload too large" }, 413, corsHeaders);
  await env.SIGILLO_KV.put(dataCollectionKey("missions", campaignId), serialized);
  return json({ ok: true, created: true, campaignId, version: 1, updatedAt: now, data }, 201, corsHeaders);
}

async function handleMissionUpsert(request, fallbackCampaignId, env, corsHeaders = {}) {
  if (!env.SIGILLO_KV) return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
  let body;
  try { body = await request.json(); } catch (_) {
    return json({ ok: false, error: "Invalid JSON body" }, 400, corsHeaders);
  }
  const campaignId = sanitizeCampaignId(body?.campaignId || body?.campaign || fallbackCampaignId);
  const user = await requireMissionEditor(request, campaignId, env, corsHeaders);
  if (user instanceof Response) return user;
  const document = await readMissionDocument(campaignId, env);
  if (document?.invalid) return json({ ok: false, error: "Stored missions document is invalid" }, 500, corsHeaders);
  if (!document) return json({ ok: false, code: "MIGRATION_REQUIRED", error: "Create the missions register before saving" }, 409, corsHeaders);
  const incoming = body?.mission;
  if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) {
    return json({ ok: false, error: "Expected { mission: {...} }" }, 400, corsHeaders);
  }
  const id = missionId(incoming.id || incoming.title || "");
  const index = document.data.findIndex((mission) => missionId(mission?.id || "") === id);
  const existing = index >= 0 ? document.data[index] : null;
  const currentRevision = Math.max(0, Number(existing?.revision || 0) || 0);
  const expectedRevision = Math.max(0, Number(body?.expectedRevision || 0) || 0);
  if (currentRevision !== expectedRevision) {
    return json({ ok: false, code: "REVISION_CONFLICT", error: "Mission changed online. Reload before saving.", id, currentRevision, expectedRevision }, 409, corsHeaders);
  }
  const now = new Date().toISOString();
  const updatedBy = missionText(user.global_name || user.username || user.sub, 120);
  const normalized = normalizeMissionRecord({ ...incoming, id }, {
    fallbackId: id,
    revision: currentRevision + 1,
    now,
    updatedBy,
  });
  normalized.revision = currentRevision + 1;
  normalized.createdAt = existing?.createdAt || normalized.createdAt || now;
  normalized.createdBy = existing?.createdBy || normalized.createdBy || updatedBy;
  normalized.updatedAt = now;
  normalized.updatedBy = updatedBy;
  const data = [...document.data];
  if (index >= 0) data[index] = normalized;
  else data.push(normalized);
  const next = {
    ...document,
    schemaVersion: 2,
    version: Math.max(0, Number(document.version || 0) || 0) + 1,
    collection: "missions",
    campaignId,
    updatedAt: now,
    updatedBy,
    data,
  };
  const serialized = JSON.stringify(next);
  if (serialized.length > 1024 * 1024) return json({ ok: false, error: "Payload too large" }, 413, corsHeaders);
  await env.SIGILLO_KV.put(dataCollectionKey("missions", campaignId), serialized);
  return json({ ok: true, campaignId, version: next.version, updatedAt: now, mission: normalized }, 200, corsHeaders);
}

function updateMissionObjective(objectives, objectiveId, patch) {
  let found = false;
  const updated = (Array.isArray(objectives) ? objectives : []).map((objective) => {
    if (found || !objective || typeof objective !== "object") return objective;
    if (missionId(objective.id || "") === objectiveId) {
      found = true;
      const target = Math.max(1, Math.min(999999, Number(patch?.progress?.target ?? objective.progress?.target ?? 1) || 1));
      const current = Math.max(0, Math.min(target, Number(patch?.progress?.current ?? objective.progress?.current ?? 0) || 0));
      const statusValue = String(patch?.status || objective.status || "pending").toLowerCase();
      return {
        ...objective,
        status: MISSION_OBJECTIVE_STATUSES.has(statusValue) ? statusValue : objective.status,
        progress: { current, target },
      };
    }
    const childResult = updateMissionObjective(objective.subObjectives, objectiveId, patch);
    if (childResult.found) {
      found = true;
      return { ...objective, subObjectives: childResult.objectives };
    }
    return objective;
  });
  return { found, objectives: updated };
}

async function handleMissionProgress(request, fallbackCampaignId, env, corsHeaders = {}) {
  if (!env.SIGILLO_KV) return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
  let body;
  try { body = await request.json(); } catch (_) {
    return json({ ok: false, error: "Invalid JSON body" }, 400, corsHeaders);
  }
  const campaignId = sanitizeCampaignId(body?.campaignId || body?.campaign || fallbackCampaignId);
  const user = await requireMissionEditor(request, campaignId, env, corsHeaders);
  if (user instanceof Response) return user;
  const document = await readMissionDocument(campaignId, env);
  if (!document || document.invalid) return json({ ok: false, code: "MIGRATION_REQUIRED", error: "Missions register is unavailable" }, 409, corsHeaders);
  const id = missionId(body?.missionId || "");
  const objectiveId = missionId(body?.objectiveId || "");
  const index = document.data.findIndex((mission) => missionId(mission?.id || "") === id);
  if (index < 0) return json({ ok: false, error: "Mission not found" }, 404, corsHeaders);
  const mission = normalizeMissionRecord(document.data[index], { fallbackId: id });
  const expectedRevision = Math.max(0, Number(body?.expectedRevision || 0) || 0);
  if (mission.revision !== expectedRevision) {
    return json({ ok: false, code: "REVISION_CONFLICT", error: "Mission changed online. Reload before saving.", id, currentRevision: mission.revision, expectedRevision }, 409, corsHeaders);
  }
  const result = updateMissionObjective(mission.objectives, objectiveId, body?.patch || {});
  if (!result.found) return json({ ok: false, error: "Objective not found" }, 404, corsHeaders);
  const now = new Date().toISOString();
  const updatedBy = missionText(user.global_name || user.username || user.sub, 120);
  const normalized = normalizeMissionRecord({
    ...mission,
    objectives: result.objectives,
    revision: mission.revision + 1,
    updatedAt: now,
    updatedBy,
  });
  normalized.revision = mission.revision + 1;
  normalized.updatedAt = now;
  normalized.updatedBy = updatedBy;
  const data = [...document.data];
  data[index] = normalized;
  const next = {
    ...document,
    schemaVersion: 2,
    version: Math.max(0, Number(document.version || 0) || 0) + 1,
    updatedAt: now,
    updatedBy,
    data,
  };
  await env.SIGILLO_KV.put(dataCollectionKey("missions", campaignId), JSON.stringify(next));
  return json({ ok: true, campaignId, version: next.version, updatedAt: now, mission: normalized }, 200, corsHeaders);
}

const SESSION_JOURNAL_STATUSES = new Set(["draft", "published", "archived"]);
const SESSION_JOURNAL_VISIBILITIES = new Set(["public", "players", "dm"]);
const SESSION_JOURNAL_EVENT_TYPES = new Set(["event", "encounter", "discovery", "decision", "consequence"]);
const SESSION_JOURNAL_REF_TYPES = new Set(["npc", "player", "companion", "mission", "item", "location"]);

function sessionJournalId(value, fallback = "") {
  const clean = String(value || fallback)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9:_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
  return clean || "session-" + crypto.randomUUID().slice(0, 12);
}

function normalizeSessionJournalDate(value, legacyValue = "") {
  const direct = missionText(value, 32);
  if (/^\d{4}-\d{2}-\d{2}$/.test(direct)) return direct;
  const legacy = missionText(legacyValue || value, 32);
  const match = legacy.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+-\s+.+)?$/);
  if (!match) return "";
  return match[3] + "-" + match[2].padStart(2, "0") + "-" + match[1].padStart(2, "0");
}

function sessionJournalDateLabel(date, fallback = "") {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return missionText(fallback, 32);
  const parts = date.split("-");
  return parts[2] + "/" + parts[1] + "/" + parts[0];
}

function normalizeSessionJournalRef(value, fallbackType = "npc") {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const typeValue = String(value.type || fallbackType).trim().toLowerCase();
  const type = SESSION_JOURNAL_REF_TYPES.has(typeValue) ? typeValue : fallbackType;
  const id = sessionJournalId(value.id || value.actorId || value.slug || value.name || "", type);
  return {
    id,
    type,
    name: missionText(value.name || value.label || value.title || id, 160),
    worldId: missionText(value.worldId, 96),
    actorId: missionText(value.actorId, 96),
  };
}

function normalizeSessionJournalRefs(value, fallbackType = "npc", max = 64) {
  const rows = Array.isArray(value) ? value : [];
  const refs = rows.map((entry) => normalizeSessionJournalRef(entry, fallbackType)).filter(Boolean).slice(0, max);
  return refs.filter((entry, index) => refs.findIndex((candidate) => candidate.id === entry.id && candidate.type === entry.type) === index);
}

function normalizeSessionJournalEvent(value, index = 0, seed = "session") {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const typeValue = String(value.type || "event").toLowerCase();
  const visibilityValue = String(value.visibility || "public").toLowerCase();
  return {
    id: sessionJournalId(value.id || seed + "-event-" + (index + 1), "event-" + (index + 1)),
    type: SESSION_JOURNAL_EVENT_TYPES.has(typeValue) ? typeValue : "event",
    visibility: visibilityValue === "dm" ? "dm" : "public",
    title: missionText(value.title || value.name || "Momento " + (index + 1), 240),
    text: missionText(value.text || value.description, 10000),
  };
}

function normalizeSessionJournalBonus(value) {
  return (Array.isArray(value) ? value : []).slice(0, 24).map((entry) => ({
    name: missionText(entry?.name, 120),
    amount: Math.max(0, Math.min(999999999, Number(entry?.amount || 0) || 0)),
  })).filter((entry) => entry.name);
}

function normalizeSessionJournalLines(value, max = 80, maxLength = 1000) {
  return (Array.isArray(value) ? value : []).slice(0, max)
    .map((entry) => missionText(entry, maxLength))
    .filter(Boolean);
}

function normalizeSessionPartyChanges(value) {
  return (Array.isArray(value) ? value : []).slice(0, 32).map((entry) => ({
    type: String(entry?.type || "").toLowerCase() === "out" ? "out" : "in",
    name: missionText(entry?.name, 120),
  })).filter((entry) => entry.name);
}

function normalizeSessionJournalRecord(value, options = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const number = Math.max(0, Math.min(9999, Number(value.number ?? value.sessionNumber ?? value.legacySource?.id ?? value.id ?? options.index + 1) || 0));
  const id = sessionJournalId(value.id && !Number.isFinite(Number(value.id)) ? value.id : "session-" + number, "session-" + number);
  const statusValue = String(value.status || "draft").toLowerCase();
  const visibilityValue = String(value.visibility || "dm").toLowerCase();
  const date = normalizeSessionJournalDate(value.date || value.dateIso, value.dateLabel || value.date);
  const events = (Array.isArray(value.events) ? value.events : [])
    .slice(0, 60)
    .map((entry, index) => normalizeSessionJournalEvent(entry, index, id))
    .filter(Boolean);
  const links = value.links && typeof value.links === "object" && !Array.isArray(value.links) ? value.links : {};
  const xp = value.xp && typeof value.xp === "object" ? value.xp : {};
  const now = options.now || new Date().toISOString();
  return {
    id,
    number,
    revision: Math.max(1, Number(value.revision || options.revision || 1) || 1),
    status: SESSION_JOURNAL_STATUSES.has(statusValue) ? statusValue : "draft",
    visibility: SESSION_JOURNAL_VISIBILITIES.has(visibilityValue) ? visibilityValue : "dm",
    title: missionText(value.title || "Sessione " + number, 240),
    date,
    dateLabel: sessionJournalDateLabel(date, value.dateLabel || value.date),
    teaser: missionText(value.teaser, 1200),
    summary: missionText(value.summary, 40000),
    events,
    participants: normalizeSessionJournalRefs(value.participants, "npc", 64),
    links: {
      missions: normalizeSessionJournalRefs(links.missions, "mission", 32),
      items: normalizeSessionJournalRefs(links.items, "item", 64),
      locations: normalizeSessionJournalRefs(links.locations, "location", 32),
    },
    xp: {
      total: Math.max(0, Math.min(999999999, Number(xp.total || 0) || 0)),
      each: Math.max(0, Math.min(999999999, Number(xp.each || 0) || 0)),
      bonus: normalizeSessionJournalBonus(xp.bonus),
    },
    loot: normalizeSessionJournalLines(value.loot, 80, 1200),
    consequences: normalizeSessionJournalLines(value.consequences, 80, 1600),
    partyChanges: normalizeSessionPartyChanges(value.partyChanges),
    levelUp: missionText(value.levelUp || value.levelup, 40),
    skillPoint: value.skillPoint === true,
    dmNotes: missionText(value.dmNotes, 20000),
    createdAt: missionText(value.createdAt || now, 64),
    createdBy: missionText(value.createdBy || options.updatedBy, 120),
    updatedAt: missionText(value.updatedAt || now, 64),
    updatedBy: missionText(value.updatedBy || options.updatedBy, 120),
    legacySource: value.legacySource && typeof value.legacySource === "object" ? {
      collection: missionText(value.legacySource.collection || "sessions", 48),
      id: missionText(value.legacySource.id || number, 120),
      copiedAt: missionText(value.legacySource.copiedAt, 64),
    } : null,
  };
}

function publicSessionJournalRef(ref) {
  return {
    id: ref.id,
    type: ref.type,
    name: ref.name,
    worldId: ref.worldId,
    actorId: ref.actorId,
  };
}

function projectSessionJournalForReader(session, reader) {
  if (!reader.isEditor) {
    if (session.status !== "published") return null;
    if (session.visibility === "dm") return null;
    if (session.visibility === "players" && !reader.user) return null;
  }
  if (reader.isEditor) return session;
  const projected = {
    ...session,
    dmNotes: "",
    participants: (session.participants || []).map(publicSessionJournalRef),
    links: {
      missions: (session.links?.missions || []).map(publicSessionJournalRef),
      items: (session.links?.items || []).map(publicSessionJournalRef),
      locations: (session.links?.locations || []).map(publicSessionJournalRef),
    },
    events: (session.events || []).filter((event) => event.visibility !== "dm"),
  };
  delete projected.legacySource;
  return projected;
}

async function getSessionJournalReader(request, campaignId, env) {
  const user = await getOptionalAuthenticatedUser(request, env);
  const isEditor = Boolean(user && await isMissionEditor(user, env, campaignId));
  return {
    user,
    isEditor,
    accountId: user ? getAuthenticatedAccountId(user, env) : "",
  };
}

async function readSessionJournalDocument(campaignId, env) {
  const raw = await env.SIGILLO_KV.get(dataCollectionKey("session-journal", campaignId));
  if (!raw) return null;
  const document = safeJsonParse(raw);
  return document && Array.isArray(document.data) ? document : { invalid: true };
}

async function requireSessionJournalEditor(request, campaignId, env, corsHeaders) {
  const user = await requireUser(request, env, corsHeaders);
  if (user instanceof Response) return user;
  if (!await isMissionEditor(user, env, campaignId)) {
    return json({ ok: false, error: "Forbidden: session journal editing requires campaign editor permissions" }, 403, corsHeaders);
  }
  return user;
}

async function handleSessionJournalGet(request, campaignId, env, corsHeaders = {}) {
  if (!env.SIGILLO_KV) return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
  const cleanCampaignId = sanitizeCampaignId(campaignId);
  const reader = await getSessionJournalReader(request, cleanCampaignId, env);
  const document = await readSessionJournalDocument(cleanCampaignId, env);
  if (document?.invalid) return json({ ok: false, error: "Stored session journal document is invalid" }, 500, corsHeaders);
  if (!document) {
    return json({
      ok: true,
      campaignId: cleanCampaignId,
      schemaVersion: 2,
      source: "missing",
      version: 0,
      data: null,
      permissions: { canEdit: reader.isEditor },
    }, 200, { ...corsHeaders, "Cache-Control": "no-store" });
  }
  const normalized = document.data
    .map((session, index) => normalizeSessionJournalRecord(session, { index }))
    .filter(Boolean);
  const visible = normalized.map((session) => projectSessionJournalForReader(session, reader)).filter(Boolean);
  return json({
    ok: true,
    campaignId: cleanCampaignId,
    schemaVersion: 2,
    source: "kv",
    version: Math.max(1, Number(document.version || 1) || 1),
    updatedAt: document.updatedAt || null,
    updatedBy: document.updatedBy || null,
    data: visible,
    permissions: { canEdit: reader.isEditor },
  }, 200, { ...corsHeaders, "Cache-Control": "no-store" });
}

async function handleSessionJournalBootstrap(request, fallbackCampaignId, env, corsHeaders = {}) {
  if (!env.SIGILLO_KV) return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
  let body;
  try { body = await request.json(); } catch (_) {
    return json({ ok: false, error: "Invalid JSON body" }, 400, corsHeaders);
  }
  const campaignId = sanitizeCampaignId(body?.campaignId || body?.campaign || fallbackCampaignId);
  const user = await requireSessionJournalEditor(request, campaignId, env, corsHeaders);
  if (user instanceof Response) return user;
  const existing = await readSessionJournalDocument(campaignId, env);
  if (existing?.invalid) return json({ ok: false, error: "Stored session journal document is invalid" }, 500, corsHeaders);
  if (existing) {
    return json({ ok: true, created: false, campaignId, version: Number(existing.version || 1), data: existing.data }, 200, corsHeaders);
  }
  const input = Array.isArray(body?.data) ? body.data : null;
  if (!input) return json({ ok: false, error: "Expected { data: [...] }" }, 400, corsHeaders);
  if (input.length > 600) return json({ ok: false, error: "Too many session records" }, 413, corsHeaders);
  const now = new Date().toISOString();
  const updatedBy = missionText(user.global_name || user.username || user.sub, 120);
  const data = input.map((session, index) => normalizeSessionJournalRecord(session, {
    index,
    revision: 1,
    now,
    updatedBy,
  })).filter(Boolean);
  const document = {
    schemaVersion: 2,
    version: 1,
    collection: "session-journal",
    campaignId,
    updatedAt: now,
    updatedBy,
    migratedFrom: {
      collection: "sessions",
      version: Math.max(0, Number(body?.sourceVersion || 0) || 0),
      copiedAt: now,
      recordCount: data.length,
    },
    data,
  };
  const serialized = JSON.stringify(document);
  if (serialized.length > 1024 * 1024) return json({ ok: false, error: "Payload too large" }, 413, corsHeaders);
  await env.SIGILLO_KV.put(dataCollectionKey("session-journal", campaignId), serialized);
  return json({ ok: true, created: true, campaignId, version: 1, updatedAt: now, data }, 201, corsHeaders);
}

async function handleSessionJournalUpsert(request, fallbackCampaignId, env, corsHeaders = {}) {
  if (!env.SIGILLO_KV) return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
  let body;
  try { body = await request.json(); } catch (_) {
    return json({ ok: false, error: "Invalid JSON body" }, 400, corsHeaders);
  }
  const campaignId = sanitizeCampaignId(body?.campaignId || body?.campaign || fallbackCampaignId);
  const user = await requireSessionJournalEditor(request, campaignId, env, corsHeaders);
  if (user instanceof Response) return user;
  const document = await readSessionJournalDocument(campaignId, env);
  if (document?.invalid) return json({ ok: false, error: "Stored session journal document is invalid" }, 500, corsHeaders);
  if (!document) return json({ ok: false, code: "MIGRATION_REQUIRED", error: "Create the session journal before saving" }, 409, corsHeaders);
  const incoming = body?.session;
  if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) {
    return json({ ok: false, error: "Expected { session: {...} }" }, 400, corsHeaders);
  }
  const id = sessionJournalId(incoming.id || "session-" + Number(incoming.number || 0));
  const index = document.data.findIndex((session) => sessionJournalId(session?.id || "session-" + Number(session?.number || 0)) === id);
  const expectedRevision = Math.max(0, Number(body?.expectedRevision || 0) || 0);
  const current = index >= 0 ? normalizeSessionJournalRecord(document.data[index], { index }) : null;
  if (current && current.revision !== expectedRevision) {
    return json({
      ok: false,
      code: "REVISION_CONFLICT",
      error: "Session changed online. Reload before saving.",
      id,
      currentRevision: current.revision,
      expectedRevision,
    }, 409, corsHeaders);
  }
  if (!current && expectedRevision !== 0) {
    return json({ ok: false, code: "REVISION_CONFLICT", error: "Session does not exist at the expected revision.", id, currentRevision: 0, expectedRevision }, 409, corsHeaders);
  }
  const now = new Date().toISOString();
  const updatedBy = missionText(user.global_name || user.username || user.sub, 120);
  const nextRevision = current ? current.revision + 1 : 1;
  const normalized = normalizeSessionJournalRecord({
    ...incoming,
    id,
    revision: nextRevision,
    createdAt: current?.createdAt || incoming.createdAt || now,
    createdBy: current?.createdBy || incoming.createdBy || updatedBy,
    updatedAt: now,
    updatedBy,
  }, { index: index >= 0 ? index : document.data.length, revision: nextRevision, now, updatedBy });
  normalized.revision = nextRevision;
  normalized.updatedAt = now;
  normalized.updatedBy = updatedBy;
  const data = [...document.data];
  if (index >= 0) data[index] = normalized;
  else data.push(normalized);
  const next = {
    ...document,
    schemaVersion: 2,
    version: Math.max(0, Number(document.version || 0) || 0) + 1,
    updatedAt: now,
    updatedBy,
    data,
  };
  const serialized = JSON.stringify(next);
  if (serialized.length > 1024 * 1024) return json({ ok: false, error: "Payload too large" }, 413, corsHeaders);
  await env.SIGILLO_KV.put(dataCollectionKey("session-journal", campaignId), serialized);
  return json({ ok: true, campaignId, version: next.version, updatedAt: now, session: normalized }, 200, corsHeaders);
}

async function handleDataCollectionGet(collection, campaignId, env, corsHeaders = {}) {
  if (!env.SIGILLO_KV) {
    return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
  }

  const storage = collection === "skill-tree-states" ? skillTreeStorage(env, campaignId)
    : collection === "skill-trees" ? skillTreeDefinitionStorage(env, campaignId) : null;
  if (storage) return json(await storage.getDocument(), 200, { ...corsHeaders, "Cache-Control": "no-store" });
  const key = dataCollectionKey(collection, campaignId);
  const raw = await env.SIGILLO_KV.get(key);
  if (!raw) {
    return json({ ok: true, collection, campaignId, source: "static", data: null }, 200, corsHeaders);
  }

  const doc = safeJsonParse(raw);
  if (!doc || !Array.isArray(doc.data)) {
    return json({ ok: false, error: "Stored data override is invalid JSON" }, 500, corsHeaders);
  }

  return json({
    ok: true,
    collection,
    campaignId,
    source: "kv",
    version: doc.version || 1,
    updatedAt: doc.updatedAt || null,
    updatedBy: doc.updatedBy || null,
    data: doc.data,
  }, 200, corsHeaders);
}

async function readDataCollectionDocument(collection, campaignId, env) {
  if (!env.SIGILLO_KV) return null;
  const storage = collection === "skill-tree-states" ? skillTreeStorage(env, campaignId)
    : collection === "skill-trees" ? skillTreeDefinitionStorage(env, campaignId) : null;
  if (storage) return storage.getDocument();
  const key = dataCollectionKey(collection, campaignId);
  const raw = await env.SIGILLO_KV.get(key);
  if (!raw) return {
    ok: true,
    collection,
    campaignId,
    source: "static",
    version: 0,
    updatedAt: null,
    updatedBy: null,
    data: null,
  };
  const doc = safeJsonParse(raw);
  if (!doc || !Array.isArray(doc.data)) {
    return {
      ok: false,
      collection,
      campaignId,
      source: "kv",
      error: "Stored data override is invalid JSON",
      data: null,
    };
  }
  return {
    ok: true,
    collection,
    campaignId,
    source: "kv",
    version: Number(doc.version || 1),
    updatedAt: doc.updatedAt || null,
    updatedBy: doc.updatedBy || null,
    data: doc.data,
  };
}

async function handleCharacterBootstrapGet(request, campaignId, env, corsHeaders = {}) {
  if (!env.SIGILLO_KV) {
    return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
  }

  const url = new URL(request.url);
  const characterId = sanitizeBootstrapId(url.searchParams.get("id") || url.searchParams.get("characterId") || "");
  const type = String(url.searchParams.get("type") || "player").trim().toLowerCase();
  const collections = [
    "characters",
    "items",
    ...(url.searchParams.get("skillTrees") === "separate" ? [] : ["skill-trees","skill-tree-states"]),
    "ability-overrides",
    "item-overrides",
    "media-overrides",
    "managed-actors",
    "transformations",
  ];

  const [inventoryRaw, ...documents] = await Promise.all([
    getCampaignKv(env.SIGILLO_KV, inventoryKey(campaignId), "inventory/latest"),
    ...collections.map((collection) => readDataCollectionDocument(collection, campaignId, env)),
  ]);

  const data = documents.reduce((acc, doc, index) => {
    acc[collections[index]] = doc;
    return acc;
  }, {});

  return json({
    ok: true,
    campaignId,
    characterId,
    type,
    inventory: safeJsonParse(inventoryRaw) || {},
    data,
  }, 200, corsHeaders);
}

async function handleSkillTreeSheetGet(url, campaignId, env, corsHeaders) {
  const character = (url.searchParams.get("id") || "").trim();
  if (!character || character.length > 256) return json({ok:false,error:"Personaggio non valido."},400,corsHeaders);
  const definitions = skillTreeDefinitionStorage(env,campaignId), states = skillTreeStorage(env,campaignId);
  const headers = {...corsHeaders,"Cache-Control":"no-store"};
  if (!definitions || !states) {
    const [trees,progress] = await Promise.all(["skill-trees","skill-tree-states"].map(key => readDataCollectionDocument(key,campaignId,env)));
    return json({ok:true,trees,progress},200,headers);
  }
  const slugify = value => String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
  const normalize = value => slugify(value).replace(/-/g,"");
  const id = normalize(character), slug = slugify(character);
  const legacy = normalize(url.searchParams.get("legacyKey")), npc = url.searchParams.get("type") === "npc";
  const trees = await definitions.forSheet(record => {
    const tree = record.tree || record;
    if (isSharedSkillTreeDefinition(record)) return !npc;
    const owners = [tree.characterId || record.characterId,tree.ownerCharacterId || record.ownerCharacterId || record.characterId,
      ...(Array.isArray(tree.characterIds) ? tree.characterIds : []),...(Array.isArray(tree.ownerCharacterIds) ? tree.ownerCharacterIds : [])].map(normalize).filter(Boolean);
    if (owners.length) return owners.includes(id);
    const key = normalize(record.id || record.key);
    return key === id || key === legacy || slugify(record.id || record.key).startsWith(slug+"-");
  });
  // Before the first online override the definitions still live in the site's static JSON.
  const subjects = trees.data?.map(record => skillTreeSubjectId(campaignId,{
    treeKey:record.id || record.key,characterId:character,shared:isSharedSkillTreeDefinition(record)
  }));
  const progress = subjects ? await states.forSubjects(subjects) : await states.getDocument();
  return json({ok:true,scoped:true,trees,progress},200,headers);
}

function handleVersionGet(env, corsHeaders = {}) {
  return json({
    ok: true,
    worker: "sigillo-api",
    version: String(env.WORKER_VERSION || WORKER_CODE_VERSION),
    codeVersion: WORKER_CODE_VERSION,
  }, 200, {
    ...corsHeaders,
    "Cache-Control": "no-store",
  });
}

async function handleSyncBootstrapGet(request, fallbackCampaignId, env, corsHeaders = {}) {
  if (!env.SIGILLO_KV) {
    return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
  }

  const url = new URL(request.url);
  const campaignId = getCampaignIdFromUrl(url) || fallbackCampaignId;
  const collections = getRequestedSyncCollections(url);
  const snapshot = await buildCampaignSyncSnapshot(campaignId, env, collections);
  return json({
    ok: true,
    ...snapshot,
  }, 200, {
    ...corsHeaders,
    "Cache-Control": "no-store",
  });
}

async function handleSyncStatusGet(request, fallbackCampaignId, env, corsHeaders = {}) {
  if (!env.SIGILLO_KV) {
    return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
  }

  const url = new URL(request.url);
  const campaignId = getCampaignIdFromUrl(url) || fallbackCampaignId;
  const snapshot = await buildCampaignSyncSnapshot(campaignId, env, SYNC_BOOTSTRAP_COLLECTIONS);
  return json({
    ok: true,
    campaignId,
    stateToken: snapshot.stateToken,
    updatedAt: snapshot.updatedAt,
    collections: snapshot.collections,
    inventory: snapshot.inventory,
    assetRegistry: snapshot.assetRegistry,
    mediaManifest: snapshot.mediaManifest,
  }, 200, {
    ...corsHeaders,
    "Cache-Control": "no-store",
  });
}

async function handleSyncChangesGet(request, fallbackCampaignId, env, corsHeaders = {}) {
  if (!env.SIGILLO_KV) {
    return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
  }

  const url = new URL(request.url);
  const campaignId = getCampaignIdFromUrl(url) || fallbackCampaignId;
  const since = sanitizeSyncSince(url.searchParams.get("since") || url.searchParams.get("sinceUpdatedAt") || "");
  const collections = getRequestedSyncCollections(url);
  const snapshot = await buildCampaignSyncSnapshot(campaignId, env, collections);
  const changedCollections = Object.values(snapshot.collections)
    .filter((entry) => !since || isIsoAfter(entry.updatedAt, since))
    .map((entry) => ({
      collection: entry.collection,
      source: entry.source,
      version: entry.version,
      updatedAt: entry.updatedAt,
      updatedBy: entry.updatedBy,
      count: entry.count,
    }));

  const inventoryChanged = !since || isIsoAfter(snapshot.inventory.updatedAt, since);
  const assetRegistryChanged = !since || isIsoAfter(snapshot.assetRegistry.updatedAt, since);

  return json({
    ok: true,
    campaignId,
    since: since || null,
    stateToken: snapshot.stateToken,
    updatedAt: snapshot.updatedAt,
    changes: {
      collections: changedCollections,
      inventory: inventoryChanged ? snapshot.inventory : null,
      assetRegistry: assetRegistryChanged ? snapshot.assetRegistry : null,
    },
  }, 200, {
    ...corsHeaders,
    "Cache-Control": "no-store",
  });
}

function getRequestedSyncCollections(url) {
  const requested = String(url.searchParams.get("collections") || "")
    .split(",")
    .map((value) => sanitizeDataCollection(value))
    .filter(Boolean);
  if (!requested.length) return SYNC_BOOTSTRAP_COLLECTIONS;
  return Array.from(new Set(requested));
}

async function buildCampaignSyncSnapshot(campaignId, env, collections = SYNC_BOOTSTRAP_COLLECTIONS) {
  const cleanCampaignId = sanitizeCampaignId(campaignId);
  const [inventoryRaw, ...documents] = await Promise.all([
    getCampaignKv(env.SIGILLO_KV, inventoryKey(cleanCampaignId), "inventory/latest"),
    ...collections.map((collection) => readDataCollectionDocument(collection, cleanCampaignId, env)),
  ]);

  const collectionSummaries = documents.reduce((acc, doc, index) => {
    const collection = collections[index];
    acc[collection] = summarizeDataCollectionDocument(collection, cleanCampaignId, doc);
    return acc;
  }, {});

  const inventory = summarizeInventorySnapshot(safeJsonParse(inventoryRaw) || {});
  const assetRegistry = collectionSummaries["asset-registry"] || {
    collection: "asset-registry",
    campaignId: cleanCampaignId,
    source: "static",
    version: 0,
    updatedAt: null,
    updatedBy: null,
    count: 0,
  };
  const updatedAt = maxSyncUpdatedAt([
    inventory.updatedAt,
    ...Object.values(collectionSummaries).map((entry) => entry.updatedAt),
  ]);

  return {
    campaignId: cleanCampaignId,
    stateToken: buildSyncStateToken(cleanCampaignId, collectionSummaries, inventory),
    updatedAt,
    collections: collectionSummaries,
    inventory,
    assetRegistry,
    mediaManifest: {
      source: "static-site",
      url: buildCampaignDataUrl(env, cleanCampaignId, "media-manifest.json"),
    },
  };
}

function summarizeDataCollectionDocument(collection, campaignId, doc) {
  const data = Array.isArray(doc?.data) ? doc.data : [];
  return {
    collection,
    campaignId,
    source: doc?.source || "static",
    ok: doc?.ok !== false,
    version: Number(doc?.version || 0),
    updatedAt: doc?.updatedAt || null,
    updatedBy: doc?.updatedBy || null,
    count: data.length,
    error: doc?.error || null,
  };
}

function summarizeInventorySnapshot(snapshot) {
  const actors = Array.isArray(snapshot?.actors) ? snapshot.actors : [];
  const companions = Array.isArray(snapshot?.companions) ? snapshot.companions : [];
  const players = Array.isArray(snapshot?.players) ? snapshot.players : [];
  const actorRecords = [...actors, ...companions, ...players];
  return {
    source: actorRecords.length ? "kv" : "empty",
    schemaVersion: snapshot?.schemaVersion || null,
    updatedAt: snapshot?.savedAt || snapshot?.updatedAt || null,
    savedAt: snapshot?.savedAt || null,
    actorCount: actors.length,
    companionCount: companions.length,
    playerCount: players.length,
    itemCount: actorRecords.reduce((sum, actor) => sum + (Array.isArray(actor?.inventory) ? actor.inventory.length : 0), 0),
  };
}

function buildSyncStateToken(campaignId, collections, inventory) {
  const collectionToken = Object.values(collections)
    .sort((a, b) => String(a.collection).localeCompare(String(b.collection)))
    .map((entry) => `${entry.collection}:${entry.version || 0}:${entry.updatedAt || ""}:${entry.count || 0}`)
    .join("|");
  return `${campaignId}|${inventory.updatedAt || ""}|${collectionToken}`;
}

function maxSyncUpdatedAt(values) {
  return values
    .filter(Boolean)
    .sort((a, b) => String(b).localeCompare(String(a)))[0] || null;
}

function sanitizeSyncSince(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

function isIsoAfter(value, since) {
  if (!value) return false;
  return String(value) > String(since);
}

function buildCampaignDataUrl(env, campaignId, filename) {
  const base = String(env.FE_URL || "").trim() || "https://khuzoe.github.io/sigillo-del-male/";
  const target = new URL(base.endsWith("/") ? base : `${base}/`);
  const cleanCampaignId = sanitizeCampaignId(campaignId);
  target.pathname = `${target.pathname.replace(/\/+$/, "")}/campaigns/${cleanCampaignId}/data/${String(filename || "").replace(/^\/+/, "")}`;
  return target.toString();
}

function sanitizeBootstrapId(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 128);
}


function matchManagedActorRoute(pathname) {
  const match = String(pathname || "").match(/^\/api\/managed-actors\/([A-Za-z0-9_-]{1,96})\/([A-Za-z0-9_-]{1,96})$/);
  if (!match) return null;
  const worldId = sanitizeManagedActorId(match[1]);
  const actorId = sanitizeManagedActorId(match[2]);
  return worldId && actorId ? { worldId, actorId } : null;
}


function matchManagedActorLegacyAdoptRoute(pathname) {
  const match = String(pathname || "").match(/^\/api\/managed-actors\/([A-Za-z0-9_-]{1,96})\/([A-Za-z0-9_-]{1,96})\/adopt-legacy$/);
  if (!match) return null;
  const worldId = sanitizeManagedActorId(match[1]);
  const actorId = sanitizeManagedActorId(match[2]);
  return worldId && actorId ? { worldId, actorId } : null;
}
function matchManagedActorProfileRoute(pathname) {
  const match = String(pathname || "").match(/^\/api\/managed-actors\/([A-Za-z0-9_-]{1,96})\/([A-Za-z0-9_-]{1,96})\/profile$/);
  if (!match) return null;
  const worldId = sanitizeManagedActorId(match[1]);
  const actorId = sanitizeManagedActorId(match[2]);
  return worldId && actorId ? { worldId, actorId } : null;
}

function matchManagedActorProfileResolveRoute(pathname) {
  const match = String(pathname || "").match(/^\/api\/managed-actor-profiles\/resolve\/([A-Za-z0-9_-]{1,128})$/);
  if (!match) return null;
  const legacyCharacterId = sanitizeAssetId(match[1]);
  return legacyCharacterId ? { legacyCharacterId } : null;
}

function matchManagedActorRuntimeRoute(pathname) {
  const match = String(pathname || "").match(/^\/api\/managed-actors\/([A-Za-z0-9_-]{1,96})\/([A-Za-z0-9_-]{1,96})\/runtime$/);
  if (!match) return null;
  const worldId = sanitizeManagedActorId(match[1]);
  const actorId = sanitizeManagedActorId(match[2]);
  return worldId && actorId ? { worldId, actorId } : null;
}

function matchManagedActorRelationshipRoute(pathname) {
  const match = String(pathname || "").match(/^\/api\/managed-actors\/([A-Za-z0-9_-]{1,96})\/([A-Za-z0-9_-]{1,96})\/relationship$/);
  if (!match) return null;
  const worldId = sanitizeManagedActorId(match[1]);
  const actorId = sanitizeManagedActorId(match[2]);
  return worldId && actorId ? { worldId, actorId } : null;
}

function matchManagedActorCommandRoute(pathname) {
  const match = String(pathname || "").match(/^\/api\/managed-actors\/([A-Za-z0-9_-]{1,96})\/([A-Za-z0-9_-]{1,96})\/commands$/);
  if (!match) return null;
  const worldId = sanitizeManagedActorId(match[1]);
  const actorId = sanitizeManagedActorId(match[2]);
  return worldId && actorId ? { worldId, actorId } : null;
}

function matchManagedActorCommandBatchRoute(pathname) {
  const match = String(pathname || "").match(/^\/api\/managed-actor-commands\/([A-Za-z0-9_-]{1,96})(?:\/(ack))?$/);
  if (!match) return null;
  const worldId = sanitizeManagedActorId(match[1]);
  return worldId ? { worldId, action: match[2] === "ack" ? "ack" : "list" } : null;
}
function sanitizeManagedActorId(value) {
  const id = String(value || "").trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/-+/g, "-").replace(/^-+|-+$/g, "");
  return id && id.length <= 96 ? id : "";
}

function managedActorVisibilityState(value) {
  const state = String(value?.state || value || "dm").trim().toLowerCase();
  return ["public", "players", "owners", "dm"].includes(state) ? state : "dm";
}
function normalizeManagedActorRelationshipType(value, actorType = "", ownerCharacterId = "") {
  const requested = String(value || "").trim().toLowerCase();
  if (["player", "companion"].includes(requested)) return requested;
  const type = String(actorType || "").trim().toLowerCase();
  if (ownerCharacterId && ["character", "player"].includes(type)) return "player";
  if (ownerCharacterId && type === "npc") return "companion";
  return "";
}


async function verifyWikiToken(token, env) {
  if (!env.JWT_SECRET) return null;
  const user = await verifyJWT(String(env.JWT_SECRET), token);
  return verifyDirectorySession(user, env, getAuthenticatedAccountId(user, env));
}
async function getOptionalAuthenticatedUser(request, env, campaignId = getCampaignIdFromUrl(new URL(request.url))) {
  const auth = String(request.headers.get("Authorization") || "");
  if (!auth.toLowerCase().startsWith("bearer ")) return null;
  return prepareRosterReader(await verifyWikiToken(auth.slice(7).trim(), env), env, campaignId);
}

function calendarServices({ requireRoster = false } = {}) {
  return {
    getOptionalAuthenticatedUser,
    requireUser,
    isAuthenticatedCampaignContentEditor,
    getAuthenticatedAccountId,
    isManagedActorOwner,
    async directoryMembership(user, env, campaignId) {
      // The campaign selected at login is only a navigation preference.
      // Chronicle needs a server-side assignment, even for static campaigns.
      if (!directoryEnabled(env)) return requireRoster ? false : null;
      const account = getAuthenticatedAccountId(user, env);
      const rows = await directoryPlayerRows(env, campaignId, user);
      if (rows.some(row => row.active && row.account_id === account)) return true;
      if ((await directoryCampaign(env, campaignId))?.custom) return false;
      if (!requireRoster) return null;
      // Managed actor ownership is checked separately by isParticipant.
      const roster = await directoryPlayers(env, campaignId, { actors: async () => [] });
      const discord = getAuthenticatedDiscordId(user);
      return roster.some(player => player.isActive !== false && player.pollParticipant !== false &&
        (player.accountId === account || (discord && String(player.discordId || "") === discord)));
    },
  };
}

function calendarRoute(request) {
  const path = new URL(request.url).pathname;
  if (request.method === "GET" && path === "/api/calendar") return handleCalendarGet;
  if (request.method !== "POST") return null;
  return ({ "/api/calendar/events/upsert": handleCalendarEventUpsert, "/api/calendar/events/archive": handleCalendarEventArchive,
    "/api/calendar/clock": handleCalendarClockPost, "/api/calendar/config": handleCalendarConfigPost })[path] || null;
}

export class CalendarStore extends CalendarStoreBase {
  storageEnvironment() {
    const { MANAGED_ACTOR_TRANSACTION, ...readEnvironment } = managedActorStorageEnvironment(this.env).env;
    return readEnvironment;
  }
  context(request) {
    return { campaignId: getCampaignIdFromUrl(new URL(request.url)), corsHeaders: corsHeadersFor(request, this.env),
      services: calendarServices(), handler: calendarRoute(request), readHandler: handleCalendarGet };
  }
}

function economyServices() {
  return {
    getOptionalAuthenticatedUser,
    requireUser,
    isAuthenticatedCampaignContentEditor,
    getAuthenticatedAccountId,
    isFoundrySyncSecretAuthorized,
    scheduleFoundryLiveInvalidation,
  };
}

function isFoundrySyncSecretAuthorized(request, env) {
  const expected = String(env.INVENTORY_SYNC_SECRET || "").trim();
  if (!expected) return false;
  const provided = String(
    request.headers.get("X-Cripta-Inventory-Secret")
    || request.headers.get("X-Inventory-Sync-Secret")
    || ""
  ).trim();
  return Boolean(provided && provided === expected && isFoundryV14Request(request));
}

function isFoundryV14Request(request) {
  const contractVersion = Math.floor(Number(request.headers.get("X-Khuzoe-Sync-Contract")) || 0);
  const generation = Math.floor(Number(request.headers.get("X-Khuzoe-Foundry-Generation")) || 0);
  return contractVersion === FOUNDRY_SYNC_CONTRACT_VERSION && generation >= 14;
}

function hasMatchingFoundrySyncSecret(request, env) {
  const expected = String(env.INVENTORY_SYNC_SECRET || "").trim();
  const provided = String(
    request.headers.get("X-Cripta-Inventory-Secret")
    || request.headers.get("X-Inventory-Sync-Secret")
    || ""
  ).trim();
  return Boolean(expected && provided && provided === expected);
}

async function authorizeFoundryLive(request, env, campaignId, corsHeaders = {}) {
  if (isFoundrySyncSecretAuthorized(request, env)) {
    return { source: "foundry-secret", accountId: "foundry" };
  }
  const user = await requireUser(request, env, corsHeaders);
  if (user instanceof Response) return user;
  if (!await isAuthenticatedCampaignContentEditor(user, env, campaignId)) {
    return json({ ok: false, error: "Forbidden: live sync requires campaign editor permissions" }, 403, corsHeaders);
  }
  return {
    source: "campaign-editor",
    accountId: getAuthenticatedAccountId(user, env) || "campaign-editor",
  };
}

async function handleFoundryLiveTicket(request, fallbackCampaignId, env, corsHeaders = {}) {
  if (!env.JWT_SECRET) return json({ ok: false, error: "Missing env.JWT_SECRET" }, 500, corsHeaders);
  if (!env.FOUNDRY_SYNC_HUB) return json({ ok: false, error: "Missing env.FOUNDRY_SYNC_HUB" }, 503, corsHeaders);
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: "Invalid JSON body" }, 400, corsHeaders);
  }
  const contract = normalizeFoundrySyncContract(body?.contract);
  if (!contract) {
    return json({ ok: false, error: "Unsupported Foundry sync contract", code: "CONTRACT_UNSUPPORTED" }, 426, corsHeaders);
  }
  const campaignId = sanitizeCampaignId(body?.campaignId || body?.campaign || fallbackCampaignId);
  const worldId = sanitizeManagedActorId(body?.worldId || "");
  const clientId = sanitizeManagedActorId(body?.clientId || "") || crypto.randomUUID();
  if (!worldId) return json({ ok: false, error: "Missing worldId" }, 400, corsHeaders);
  const authorization = await authorizeFoundryLive(request, env, campaignId, corsHeaders);
  if (authorization instanceof Response) return authorization;

  const now = Math.floor(Date.now() / 1000);
  const expiresIn = 90;
  const ticket = await makeJWT(String(env.JWT_SECRET), {
    purpose: "foundry-live",
    campaignId,
    worldId,
    clientId,
    accountId: authorization.accountId,
    source: authorization.source,
    jti: crypto.randomUUID(),
    iat: now,
    exp: now + expiresIn,
  });
  return json({
    ok: true,
    campaignId,
    worldId,
    clientId,
    ticket,
    expiresIn,
    socketUrl: new URL("/api/foundry/live", request.url).toString().replace(/^http/i, "ws"),
  }, 200, { ...corsHeaders, "Cache-Control": "private, no-store" });
}

async function handleFoundryLiveConnect(request, fallbackCampaignId, env, corsHeaders = {}) {
  if (!env.JWT_SECRET) return json({ ok: false, error: "Missing env.JWT_SECRET" }, 500, corsHeaders);
  if (!env.FOUNDRY_SYNC_HUB) return json({ ok: false, error: "Missing env.FOUNDRY_SYNC_HUB" }, 503, corsHeaders);
  if (String(request.headers.get("Upgrade") || "").toLowerCase() !== "websocket") {
    return json({ ok: false, error: "Expected WebSocket upgrade" }, 426, corsHeaders);
  }
  const url = new URL(request.url);
  const ticket = String(url.searchParams.get("ticket") || "").trim();
  const claims = ticket ? await verifyJWT(String(env.JWT_SECRET), ticket) : null;
  if (!claims || claims.purpose !== "foundry-live") {
    return json({ ok: false, error: "Invalid or expired live sync ticket" }, 401, corsHeaders);
  }
  const campaignId = sanitizeCampaignId(claims.campaignId);
  const requestedCampaignId = sanitizeCampaignId(url.searchParams.get("campaign") || fallbackCampaignId);
  const worldId = sanitizeManagedActorId(claims.worldId);
  const clientId = sanitizeManagedActorId(claims.clientId) || crypto.randomUUID();
  if (!campaignId || !worldId || requestedCampaignId !== campaignId) {
    return json({ ok: false, error: "Live sync ticket scope mismatch" }, 403, corsHeaders);
  }

  const id = env.FOUNDRY_SYNC_HUB.idFromName(campaignId);
  const stub = env.FOUNDRY_SYNC_HUB.get(id);
  return stub.fetch("https://foundry-sync-hub/connect", {
    method: "GET",
    headers: {
      Upgrade: "websocket",
      "X-Sigillo-Campaign": campaignId,
      "X-Sigillo-World": worldId,
      "X-Sigillo-Client": clientId,
    },
  });
}

async function handleFoundryLiveStatus(request, fallbackCampaignId, env, corsHeaders = {}) {
  if (!env.FOUNDRY_SYNC_HUB) return json({ ok: false, error: "Missing env.FOUNDRY_SYNC_HUB" }, 503, corsHeaders);
  const url = new URL(request.url);
  const campaignId = sanitizeCampaignId(url.searchParams.get("campaign") || fallbackCampaignId);
  const authorization = await authorizeFoundryLive(request, env, campaignId, corsHeaders);
  if (authorization instanceof Response) return authorization;
  const id = env.FOUNDRY_SYNC_HUB.idFromName(campaignId);
  const response = await env.FOUNDRY_SYNC_HUB.get(id).fetch("https://foundry-sync-hub/status");
  const payload = await response.json().catch(() => ({ ok: false, error: "Invalid live sync status" }));
  return json({ ...payload, campaignId }, response.status, { ...corsHeaders, "Cache-Control": "private, no-store" });
}

function scheduleFoundryLiveInvalidation(ctx, env, input = {}) {
  if (!env?.FOUNDRY_SYNC_HUB) return false;
  if (env.MANAGED_ACTOR_TRANSACTION) {
    const { MANAGED_ACTOR_TRANSACTION, ...committedEnv } = env;
    MANAGED_ACTOR_TRANSACTION.defer(() => scheduleFoundryLiveInvalidation(ctx, committedEnv, input));
    return true;
  }
  const campaignId = sanitizeCampaignId(input.campaignId);
  const collections = Array.from(new Set((Array.isArray(input.collections) ? input.collections : [])
    .map((value) => String(value || "").trim().toLowerCase())
    .filter(Boolean)));
  if (!campaignId || !collections.length) return false;
  const event = {
    type: "invalidate",
    schemaVersion: 1,
    eventId: crypto.randomUUID(),
    campaignId,
    worldId: sanitizeManagedActorId(input.worldId || ""),
    worldIds: Array.from(new Set((Array.isArray(input.worldIds) ? input.worldIds : [])
      .map(sanitizeManagedActorId)
      .filter(Boolean))),
    collections,
    actorIds: Array.from(new Set((Array.isArray(input.actorIds) ? input.actorIds : [])
      .map(sanitizeManagedActorId)
      .filter(Boolean))),
    reason: String(input.reason || "site-update").trim().slice(0, 96),
    revision: Math.max(0, Math.floor(Number(input.revision) || 0)),
    emittedAt: new Date().toISOString(),
  };
  const id = env.FOUNDRY_SYNC_HUB.idFromName(campaignId);
  const task = env.FOUNDRY_SYNC_HUB.get(id).fetch("https://foundry-sync-hub/publish", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(event),
  }).then(async (response) => {
    if (response.ok) return true;
    const detail = await response.text().catch(() => "");
    throw new Error(`Live sync publish HTTP ${response.status}${detail ? `: ${detail.slice(0, 240)}` : ""}`);
  }).catch((error) => {
    console.warn("sigillo-api | Notifica live Foundry rimandata al fallback.", {
      campaignId,
      collections,
      error: String(error?.message || error),
    });
    return false;
  });
  if (ctx?.waitUntil) ctx.waitUntil(task);
  return true;
}

async function authorizeManagedActorWrite(request, env, campaignId, corsHeaders, actor = null) {
  if (isFoundrySyncSecretAuthorized(request, env)) return { source: "foundry", user: null, isEditor: true, isOwner: false };
  const user = await requireUser(request, env, corsHeaders, campaignId);
  if (user instanceof Response) return user;
  const isEditor = await isAuthenticatedCampaignContentEditor(user, env, campaignId);
  const isOwner = isManagedActorOwner(actor, user, env);
  if (!isEditor && !isOwner) {
    return json({ ok: false, error: "Forbidden: managed actor editing requires campaign editor or actor owner permissions" }, 403, corsHeaders);
  }
  return { source: "site", user, isEditor, isOwner };
}

function managedActorIndexEntry(document, previousEntry = null) {
  const tokenState = normalizeManagedActorRuntimePolicy(document?.actorType, document?.definition, document, document?.runtimePolicy);
  return {
    id: document.id,
    worldId: document.worldId,
    actorId: document.actorId,
    foundryActorId: document.foundryActorId || document.actorId,
    name: document.name,
    actorType: document.actorType,
    entityKind: tokenState.entityKind,
    runtimePolicy: tokenState.runtimePolicy,
    actorLink: tokenState.actorLink,
    relationshipType: normalizeManagedActorRelationshipType(document.relationshipType, document.actorType, document.ownerCharacterId),
    ownerCharacterId: document.ownerCharacterId || "",
    ownerAccountIds: Array.isArray(document.ownerAccountIds) ? document.ownerAccountIds : [],
    visibility: document.visibility,
    capabilities: document?.definition?.merchant?.enabled ? ["mercante"] : [],
    relationshipRevision: Math.max(0, Math.floor(Number(document.relationshipRevision) || 0)),
    media: {
      avatar: document.media?.avatar || null,
      token: document.media?.token || null,
      idle: document.media?.idle || null,
      hover: document.media?.hover || null,
      card: document.media?.card || null,
    },
    profile: previousEntry?.profile || null,
    revision: document.revision,
    updatedAt: document.updatedAt,
  };
}

function managedActorIndexEntryComparable(entry) {
  if (!entry) return "";
  const { updatedAt, ...stable } = entry;
  return JSON.stringify(stable);
}

function canReadManagedActor(entry, user, isEditor, env) {
  const state = managedActorVisibilityState(entry?.visibility);
  if (state === "public" || entry?.visibility?.published === true) return true;
  if (isEditor) return true;
  if (!user) return false;
  if (state === "players") return true;
  return isManagedActorOwner(entry, user, env);
}

function canReadManagedPlayerSkillTrees(entry, user, isEditor, profile = entry?.profile) {
  return Boolean((user || isEditor)
    && entry?.ownerCharacterId
    && normalizeManagedActorRelationshipType(entry.relationshipType, entry.actorType, entry.ownerCharacterId) === "player"
    && (isEditor || String(profile?.lifecycle?.state || "active") !== "archived"));
}

function isManagedActorOwner(entry, user, env) {
  const accountId = getAuthenticatedAccountId(user, env);
  const assignment = assignedOwner(entry, user);
  if (assignment !== undefined) return Boolean(accountId && assignment === accountId);
  const owners = Array.isArray(entry?.ownerAccountIds) ? entry.ownerAccountIds.map(sanitizeAccountId) : [];
  return Boolean(accountId && owners.includes(accountId));
}

function canEditPublicManagedNpcStats(entry, user) {
  const actorType = String(entry?.actorType || "").trim().toLowerCase();
  return Boolean(user && actorType === "npc" && managedActorVisibilityState(entry?.visibility) === "public");
}

async function authorizeManagedActorStatsWrite(request, env, campaignId, corsHeaders, actor) {
  const user = await requireUser(request, env, corsHeaders, campaignId);
  if (user instanceof Response) return user;
  const isEditor = await isAuthenticatedCampaignContentEditor(user, env, campaignId);
  const isOwner = isManagedActorOwner(actor, user, env);
  const canEditPublicStats = canEditPublicManagedNpcStats(actor, user);
  if (!isEditor && !isOwner && !canEditPublicStats) {
    return json({ ok: false, error: "Forbidden: managed actor statistics are not editable" }, 403, corsHeaders);
  }
  return { source: "site", user, isEditor, isOwner, canEditPublicStats };
}

async function getManagedActorReader(request, env, campaignId) {
  if (isFoundrySyncSecretAuthorized(request, env)) return { user: null, isEditor: true };
  const user = await getOptionalAuthenticatedUser(request, env, campaignId);
  const isEditor = Boolean(user && await isAuthenticatedCampaignContentEditor(user, env, campaignId));
  return { user, isEditor };
}
async function handleCampaignAccessGet(request, campaignId, env, corsHeaders = {}) {
  const user = await getOptionalAuthenticatedUser(request, env);
  const isGlobalAdmin = Boolean(user && isAuthenticatedGlobalAdmin(user, env));
  const isEditor = Boolean(user && await isAuthenticatedCampaignContentEditor(user, env, campaignId));
  return json({
    ok: true,
    campaignId,
    authenticated: Boolean(user),
    permissions: { isEditor, canManageCampaign: isEditor, isGlobalAdmin },
  }, 200, {
    ...corsHeaders,
    "Cache-Control": user ? "private, no-store" : "public, max-age=60, must-revalidate",
  });
}

function sanitizeNpcCategoryId(value) {
  return sanitizeBootstrapId(value).slice(0, 80);
}

function normalizeNpcCategoryRecord(value, index = 0) {
  const input = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const name = String(input.name || input.label || "").trim().slice(0, 120);
  const id = sanitizeNpcCategoryId(input.id || name);
  const parentId = sanitizeNpcCategoryId(input.parentId || "");
  if (!id || !name) return null;
  const orderValue = Number(input.order);
  const color = /^#[0-9a-f]{6}$/i.test(String(input.color || ""))
    ? String(input.color).toLowerCase()
    : "#b99a45";
  const icon = String(input.icon || "fa-folder-open")
    .replace(/[^A-Za-z0-9_-]+/g, "")
    .slice(0, 64) || "fa-folder-open";
  const requestedRosterSection = String(input.rosterSection || "").trim().toLowerCase();
  const rosterSection = requestedRosterSection === "npc" || requestedRosterSection === "other" ? requestedRosterSection : "";
  return {
    id,
    name,
    ...(parentId ? { parentId } : {}),
    order: Number.isFinite(orderValue) ? Math.round(orderValue) : ((index + 1) * 10),
    color,
    icon,
    ...(rosterSection ? { rosterSection } : {}),
    archived: input.archived === true,
    mergedInto: sanitizeNpcCategoryId(input.mergedInto || ""),
  };
}

function normalizeNpcCategoryRegistryDocument(value, campaignId) {
  const input = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const seen = new Set();
  const categories = (Array.isArray(input.categories) ? input.categories : [])
    .slice(0, 160)
    .map(normalizeNpcCategoryRecord)
    .filter((category) => {
      if (!category || seen.has(category.id)) return false;
      seen.add(category.id);
      return true;
    })
    .sort((left, right) => left.order - right.order || left.name.localeCompare(right.name, "it"));
  return {
    schemaVersion: 1,
    campaignId,
    revision: Math.max(0, Math.floor(Number(input.revision) || 0)),
    updatedAt: input.updatedAt || null,
    updatedBy: String(input.updatedBy || "").slice(0, 120),
    categories,
  };
}

async function readNpcCategoryRegistry(env, campaignId) {
  const raw = await env.SIGILLO_KV.get(npcCategoryRegistryKey(campaignId));
  return normalizeNpcCategoryRegistryDocument(safeJsonParse(raw), campaignId);
}

function resolveNpcCategoryRecord(registry, requestedId, fallbackName = "") {
  const categories = Array.isArray(registry?.categories) ? registry.categories : [];
  const byId = new Map(categories.map((category) => [category.id, category]));
  let id = sanitizeNpcCategoryId(requestedId || fallbackName);
  const visited = new Set();
  while (id && byId.has(id) && !visited.has(id)) {
    visited.add(id);
    const category = byId.get(id);
    if (!category.mergedInto || !byId.has(category.mergedInto)) return category;
    id = category.mergedInto;
  }
  return byId.get(sanitizeNpcCategoryId(fallbackName)) || null;
}

function enrichManagedActorProfileCategory(profile, registry) {
  if (!profile || typeof profile !== "object") return profile;
  const sourceId = sanitizeNpcCategoryId(profile.categoryId || profile.category || "");
  const resolved = resolveNpcCategoryRecord(registry, sourceId, profile.category);
  if (!resolved) {
    return {
      ...profile,
      categoryId: sourceId,
      category: String(profile.category || "").trim().slice(0, 120),
    };
  }
  return {
    ...profile,
    categorySourceId: sourceId && sourceId !== resolved.id ? sourceId : "",
    categoryId: resolved.id,
    category: resolved.name,
    categoryOrder: resolved.order,
    categoryColor: resolved.color,
    categoryIcon: resolved.icon,
    categoryRosterSection: resolved.rosterSection === "other" ? "other" : "npc",
    categoryArchived: resolved.archived === true,
  };
}

function addNpcCategoryUsage(usage, categoryId, categoryName, order = null) {
  const name = String(categoryName || "").trim().slice(0, 120);
  const id = sanitizeNpcCategoryId(categoryId || name);
  if (!id || !name) return;
  const previous = usage.get(id) || { id, name, usageCount: 0, order: null };
  previous.usageCount += 1;
  if (!previous.name) previous.name = name;
  const numericOrder = Number(order);
  if (Number.isFinite(numericOrder) && (previous.order === null || numericOrder < previous.order)) {
    previous.order = Math.round(numericOrder);
  }
  usage.set(id, previous);
}

async function collectNpcCategoryUsage(env, campaignId) {
  const indexRaw = await env.SIGILLO_KV.get(managedActorIndexKey(campaignId));
  const storedIndex = safeJsonParse(indexRaw) || { version: 0, campaignId, data: [] };
  const indexDoc = await hydrateManagedActorProfileIndex(storedIndex, campaignId, env);
  const entries = Array.isArray(indexDoc.data) ? indexDoc.data : [];
  const usage = new Map();
  const managedLegacyIds = new Set();

  entries.forEach((entry) => {
    const profile = entry?.profile;
    if (!profile) return;
    const legacyId = sanitizeAssetId(profile.legacyCharacterId || "");
    if (legacyId) managedLegacyIds.add(legacyId);
    addNpcCategoryUsage(usage, profile.categoryId, profile.category, profile.categoryOrder);
  });

  const charactersDocument = await readDataCollectionDocument("characters", campaignId, env);
  (Array.isArray(charactersDocument?.data) ? charactersDocument.data : []).forEach((character) => {
    if (String(character?.type || "npc").trim().toLowerCase() !== "npc") return;
    const legacyId = sanitizeAssetId(character?.id || character?.name || "");
    if (legacyId && managedLegacyIds.has(legacyId)) return;
    const categoryName = character?.category || character?.group || character?.faction || "";
    addNpcCategoryUsage(usage, character?.categoryId, categoryName, character?.categoryPriority);
  });
  return usage;
}

async function buildNpcCategoryRegistryView(env, campaignId, storedRegistry = null) {
  const registry = storedRegistry || await readNpcCategoryRegistry(env, campaignId);
  const usage = await collectNpcCategoryUsage(env, campaignId);
  const storedIds = new Set(registry.categories.map((category) => category.id));
  const categories = registry.categories.map((category) => ({
    ...category,
    rosterSection: category.rosterSection === "other" ? "other" : "npc",
    inferred: false,
    usageCount: usage.get(category.id)?.usageCount || 0,
  }));
  usage.forEach((entry) => {
    if (storedIds.has(entry.id)) return;
    categories.push({
      id: entry.id,
      name: entry.name,
      order: entry.order ?? (1000 + (categories.length * 10)),
      color: "#b99a45",
      icon: "fa-folder-open",
      rosterSection: "npc",
      archived: false,
      mergedInto: "",
      inferred: true,
      usageCount: entry.usageCount,
    });
  });
  categories.sort((left, right) => left.order - right.order || left.name.localeCompare(right.name, "it"));
  return { ...registry, categories };
}

function validateNpcCategoryAliases(categories, { scopeNamesByParent = false } = {}) {
  const byId = new Map(categories.map((category) => [category.id, category]));
  const activeNames = new Set();
  for (const category of categories) {
    if (!category.archived && !category.mergedInto) {
      const nameKey = (scopeNamesByParent ? (category.parentId || "") + ":" : "") + sanitizeNpcCategoryId(category.name);
      if (activeNames.has(nameKey)) return scopeNamesByParent
        ? "Esiste già una cartella attiva con questo nome allo stesso livello."
        : "Non possono esistere due categorie attive con lo stesso nome.";
      activeNames.add(nameKey);
    }

    if (!category.mergedInto) continue;
    const target = byId.get(category.mergedInto);
    if (!target || target.id === category.id) return "Ogni unione deve indicare una categoria di destinazione valida.";
    const visited = new Set([category.id]);
    let cursor = target;
    while (cursor?.mergedInto) {
      if (visited.has(cursor.id)) return "Le unioni tra categorie non possono formare un ciclo.";
      visited.add(cursor.id);
      cursor = byId.get(cursor.mergedInto);
      if (!cursor) return "Una categoria unita punta a una destinazione inesistente.";
    }
  }
  return "";
}

function validateNpcCategoryHierarchy(categories) {
  const byId = new Map(categories.map((category) => [category.id, category]));
  for (const category of categories) {
    const parentId = sanitizeNpcCategoryId(category.parentId || "");
    if (!parentId) continue;
    if (parentId === category.id) return `La categoria ${category.name} non puo essere sottocategoria di se stessa.`;
    const parent = byId.get(parentId);
    if (!parent) return `Categoria principale non trovata per ${category.name}.`;
    if (parent.parentId) return "E consentito un solo livello di sottocategorie.";
    if (parent.archived || parent.mergedInto) return `La categoria principale ${parent.name} deve essere attiva.`;
    if (category.mergedInto) return `Rimuovi la categoria principale da ${category.name} prima di unirla.`;
  }
  return "";
}

async function authorizeNpcCategoryManagement(request, env, campaignId, corsHeaders) {
  if (isFoundrySyncSecretAuthorized(request, env)) return { source: "foundry", user: null };
  const user = await requireUser(request, env, corsHeaders);
  if (user instanceof Response) return user;
  if (!await isAuthenticatedCampaignContentEditor(user, env, campaignId)) {
    return json({ ok: false, error: "Forbidden: category management requires campaign editor permissions" }, 403, corsHeaders);
  }
  return { source: "site", user };
}

async function handleNpcCategoriesGet(request, campaignId, env, corsHeaders = {}) {
  if (!env.SIGILLO_KV) return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
  const authorization = await authorizeNpcCategoryManagement(request, env, campaignId, corsHeaders);
  if (authorization instanceof Response) return authorization;
  const data = await buildNpcCategoryRegistryView(env, campaignId);
  return json({ ok: true, campaignId, revision: data.revision, data }, 200, {
    ...corsHeaders,
    "Cache-Control": "private, no-store",
  });
}

async function handleNpcCategoriesPost(request, campaignId, env, corsHeaders = {}) {
  if (!env.SIGILLO_KV) return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
  const authorization = await authorizeNpcCategoryManagement(request, env, campaignId, corsHeaders);
  if (authorization instanceof Response) return authorization;
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: "Invalid JSON body" }, 400, corsHeaders);
  }
  if (JSON.stringify(body || {}).length > 120_000) {
    return json({ ok: false, error: "NPC category document is too large" }, 413, corsHeaders);
  }

  const existing = await readNpcCategoryRegistry(env, campaignId);
  const expectedRevision = Math.max(0, Math.floor(Number(body?.expectedRevision) || 0));
  if (expectedRevision !== existing.revision) {
    return json({ ok: false, error: "NPC category revision conflict", expectedRevision, currentRevision: existing.revision }, 409, corsHeaders);
  }

  const seen = new Set();
  const categories = (Array.isArray(body?.categories) ? body.categories : [])
    .slice(0, 160)
    .map(normalizeNpcCategoryRecord)
    .filter((category) => {
      if (!category || seen.has(category.id)) return false;
      seen.add(category.id);
      return true;
    });
  const aliasError = validateNpcCategoryAliases(categories);
  if (aliasError) return json({ ok: false, error: aliasError }, 400, corsHeaders);
  const hierarchyError = validateNpcCategoryHierarchy(categories);
  if (hierarchyError) return json({ ok: false, error: hierarchyError }, 400, corsHeaders);

  const usage = await collectNpcCategoryUsage(env, campaignId);
  const nextIds = new Set(categories.map((category) => category.id));
  const unsafeRemoval = existing.categories.find((category) => !nextIds.has(category.id) && (usage.get(category.id)?.usageCount || 0) > 0);
  if (unsafeRemoval) {
    return json({ ok: false, error: "La categoria " + unsafeRemoval.name + " e ancora assegnata: archiviarla o unirla prima di rimuoverla." }, 409, corsHeaders);
  }

  const now = new Date().toISOString();
  const next = normalizeNpcCategoryRegistryDocument({
    schemaVersion: 1,
    campaignId,
    revision: existing.revision + 1,
    updatedAt: now,
    updatedBy: authorization.source === "foundry"
      ? "foundry"
      : (getAuthenticatedAccountId(authorization.user, env) || "campaign-editor"),
    categories,
  }, campaignId);
  await env.SIGILLO_KV.put(npcCategoryRegistryKey(campaignId), JSON.stringify(next));
  const data = await buildNpcCategoryRegistryView(env, campaignId, next);
  return json({ ok: true, saved: true, campaignId, revision: next.revision, data }, 200, {
    ...corsHeaders,
    "Cache-Control": "private, no-store",
  });
}


async function readItemCategoryRegistry(env, campaignId) {
  const raw = await env.SIGILLO_KV.get(itemCategoryRegistryKey(campaignId));
  return normalizeNpcCategoryRegistryDocument(safeJsonParse(raw), campaignId);
}

async function collectItemCategoryUsage(env, campaignId) {
  const document = await readDataCollectionDocument("items", campaignId, env);
  const usage = new Map();
  for (const item of Array.isArray(document?.data) ? document.data : []) {
    const name = String(item?.category || item?.type || "Senza categoria").trim();
    addNpcCategoryUsage(usage, item?.categoryId, name);
  }
  return usage;
}

async function buildItemCategoryRegistryView(env, campaignId, storedRegistry = null) {
  const registry = storedRegistry || await readItemCategoryRegistry(env, campaignId);
  const usage = await collectItemCategoryUsage(env, campaignId);
  const storedIds = new Set(registry.categories.map((category) => category.id));
  const categories = registry.categories.map((category) => ({
    ...category,
    inferred: false,
    usageCount: usage.get(category.id)?.usageCount || 0,
  }));
  usage.forEach((entry) => {
    if (storedIds.has(entry.id)) return;
    categories.push({
      id: entry.id,
      name: entry.name,
      order: entry.order ?? (1000 + (categories.length * 10)),
      color: "#b99a45",
      icon: "fa-folder-open",
      archived: false,
      mergedInto: "",
      inferred: true,
      usageCount: entry.usageCount,
    });
  });
  categories.sort((left, right) => left.order - right.order || left.name.localeCompare(right.name, "it"));
  return { ...registry, categories };
}

async function handleItemCategoriesGet(_request, campaignId, env, corsHeaders = {}) {
  if (!env.SIGILLO_KV) return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
  const data = await buildItemCategoryRegistryView(env, campaignId);
  return json({ ok: true, campaignId, revision: data.revision, data }, 200, {
    ...corsHeaders,
    "Cache-Control": "public, max-age=30, must-revalidate",
  });
}

async function handleItemCategoriesPost(request, campaignId, env, corsHeaders = {}, ctx = null) {
  if (!env.SIGILLO_KV) return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
  const authorization = await authorizeNpcCategoryManagement(request, env, campaignId, corsHeaders);
  if (authorization instanceof Response) return authorization;
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: "Invalid JSON body" }, 400, corsHeaders);
  }
  if (JSON.stringify(body || {}).length > 120_000) {
    return json({ ok: false, error: "Item category document is too large" }, 413, corsHeaders);
  }

  const existing = await readItemCategoryRegistry(env, campaignId);
  const expectedRevision = Math.max(0, Math.floor(Number(body?.expectedRevision) || 0));
  if (expectedRevision !== existing.revision) {
    return json({ ok: false, error: "Item category revision conflict", expectedRevision, currentRevision: existing.revision }, 409, corsHeaders);
  }

  const seen = new Set();
  const categories = (Array.isArray(body?.categories) ? body.categories : [])
    .slice(0, 160)
    .map(normalizeNpcCategoryRecord)
    .filter((category) => {
      if (!category || seen.has(category.id)) return false;
      seen.add(category.id);
      return true;
    });
  const categoryError = validateNpcCategoryAliases(categories, { scopeNamesByParent: true }) || validateNpcCategoryHierarchy(categories);
  if (categoryError) return json({ ok: false, error: categoryError }, 400, corsHeaders);

  const usage = await collectItemCategoryUsage(env, campaignId);
  const nextIds = new Set(categories.map((category) => category.id));
  const unsafeRemoval = existing.categories.find((category) => !nextIds.has(category.id) && (usage.get(category.id)?.usageCount || 0) > 0);
  if (unsafeRemoval) {
    return json({ ok: false, error: "La categoria " + unsafeRemoval.name + " e ancora assegnata: archiviarla o unirla prima di rimuoverla." }, 409, corsHeaders);
  }

  const now = new Date().toISOString();
  const next = normalizeNpcCategoryRegistryDocument({
    schemaVersion: 1,
    campaignId,
    revision: existing.revision + 1,
    updatedAt: now,
    updatedBy: authorization.source === "foundry"
      ? "foundry"
      : (getAuthenticatedAccountId(authorization.user, env) || "campaign-editor"),
    categories,
  }, campaignId);
  await env.SIGILLO_KV.put(itemCategoryRegistryKey(campaignId), JSON.stringify(next));
  const data = await buildItemCategoryRegistryView(env, campaignId, next);
  if (authorization.source !== "foundry") {
    scheduleFoundryLiveInvalidation(ctx, env, {
      campaignId,
      collections: ["campaign-items"],
      reason: "item-categories-site-save",
      revision: next.revision,
    });
  }
  return json({ ok: true, saved: true, campaignId, revision: next.revision, data }, 200, {
    ...corsHeaders,
    "Cache-Control": "private, no-store",
  });
}

function normalizeManagedMerchantDescription(value) {
  if (typeof value === "string" || typeof value === "number") {
    const text = String(value).trim();
    return /^\[object\s+Object\]$/i.test(text) ? "" : text;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  for (const candidate of [value.value, value.chat, value.unidentified, value.description, value.text, value.html]) {
    const text = normalizeManagedMerchantDescription(candidate);
    if (text) return text;
  }
  return "";
}

function managedActorMerchantForProfile(actor) {
  const merchant = actor?.definition?.merchant;
  if (!merchant?.enabled) return null;
  const inventory = (Array.isArray(merchant.inventory) ? merchant.inventory : []).slice(0, 200).map((entry, index) => {
    const definition = entry?.definition && typeof entry.definition === "object" ? entry.definition : {};
    const price = entry?.price && typeof entry.price === "object" ? entry.price : {};
    const priceCurrencyId = String(price.denomination || "gp").trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").slice(0, 40) || "gp";
    const costComponents = (Array.isArray(entry?.cost?.components) ? entry.cost.components : [{ currencyId: priceCurrencyId, amount: price.value }])
      .slice(0, 12)
      .map((component) => ({
        currencyId: String(component?.currencyId || priceCurrencyId).trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").slice(0, 40) || priceCurrencyId,
        amount: Math.max(0, Number(component?.amount) || 0),
      }))
      .filter((component) => component.amount > 0);
    const campaignItemId = sanitizeManagedActorId(entry?.campaignItemId || "");
    const stock = entry?.stock === null || entry?.stock === undefined || entry?.stock === ""
      ? null
      : Math.max(0, Math.floor(Number(entry.stock) || 0));
    return {
      id: String(entry?.id || `item-${index + 1}`).slice(0, 120),
      ...(campaignItemId ? { campaignItemId } : {}),
      name: String(entry?.name || "Oggetto").slice(0, 160),
      type: String(entry?.type || "item").slice(0, 80),
      description: normalizeManagedMerchantDescription(entry?.description).slice(0, 6_000),
      price: {
        value: Math.max(0, Number(price.value) || 0),
        denomination: priceCurrencyId,
      },
      cost: { components: costComponents },
      stock,
      definition: {
        rarity: definition.rarity,
        weight: definition.weight,
        attuned: definition.attuned,
        attunement: definition.attunement,
        level: definition.level,
        activation: definition.activation,
        range: definition.range,
        requirements: definition.requirements,
        uses: definition.uses,
      },
    };
  });
  return {
    enabled: true,
    subtitle: String(merchant.subtitle || "").slice(0, 240),
    inventory,
  };
}

function managedActorProfileVisibilityState(value) {
  const state = String(value?.state || value || "dm").trim().toLowerCase();
  return state === "dm" ? "dm" : "public";
}

function normalizeManagedNpcLifeState(value, fallback = "") {
  const state = String(value || fallback || "").trim().toLowerCase();
  if (["none", "nessuno", "nessuna"].includes(state)) return "none";
  if (["alive", "vivo", "viva"].includes(state) || state.includes("viv")) return "alive";
  if (["dead", "morto", "morta"].includes(state) || state.includes("mort")) return "dead";
  return "unknown";
}

function normalizeManagedNpcKind(value, fallback = "person") {
  const kind = String(value || fallback || "person").trim().toLowerCase();
  return ["creature", "monster", "mostro", "bestia"].includes(kind) ? "creature" : "person";
}

function managedActorAutomaticProfileKind(actor) {
  if (String(actor?.entityKind || "").trim().toLowerCase() === "creature") return "creature";
  return normalizeManagedActorRuntimePolicy(actor?.actorType, actor?.definition, actor, actor?.runtimePolicy).entityKind;
}

function normalizeManagedNpcKindSource(value) {
  return String(value || "").trim().toLowerCase() === "manual" ? "manual" : "automatic";
}

function normalizeManagedNpcTags(value) {
  const source = Array.isArray(value) ? value : String(value || "").split(",");
  return Array.from(new Set(source
    .map((entry) => sanitizeAssetId(String(entry || "").trim()))
    .filter(Boolean)))
    .slice(0, 24);
}

function normalizeManagedNpcLifecycle(value, previous = null, updatedBy = "site", now = new Date().toISOString()) {
  const input = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const previousState = String(previous?.state || "active").trim().toLowerCase() === "archived" ? "archived" : "active";
  const requestedState = String(input.state || previousState).trim().toLowerCase() === "archived" ? "archived" : "active";
  if (requestedState !== "archived") return { state: "active", archivedAt: null, archivedBy: "" };
  return {
    state: "archived",
    archivedAt: previousState === "archived" ? (previous?.archivedAt || now) : now,
    archivedBy: previousState === "archived" ? String(previous?.archivedBy || updatedBy).slice(0, 120) : String(updatedBy || "site").slice(0, 120),
  };
}

function managedActorProfileBlockVisibility(value, hidden = false) {
  if (hidden === true) return "dm";
  const state = String(value?.state || value || "public").trim().toLowerCase();
  return state === "dm" ? "dm" : "public";
}

function managedActorProfileIndexMetadata(profile, actor = null) {
  if (!profile || typeof profile !== "object") return null;
  const blocks = Array.isArray(profile.blocks) ? profile.blocks : [];
  const kindSource = normalizeManagedNpcKindSource(profile.kindSource);
  const kind = kindSource === "manual" ? normalizeManagedNpcKind(profile.kind) : managedActorAutomaticProfileKind(actor);
  return {
    visibility: { state: managedActorProfileVisibilityState(profile.visibility) },
    legacyCharacterId: sanitizeAssetId(profile.legacyCharacterId || ""),
    categoryId: sanitizeNpcCategoryId(profile.categoryId || profile.category || ""),
    category: String(profile.category || "").trim().slice(0, 120),
    role: String(profile.role || "").trim().slice(0, 240),
    quote: String(profile.quote || "").trim().slice(0, 1_000),
    lifeState: normalizeManagedNpcLifeState(profile.lifeState, profile.status),
    status: String(profile.status || "").trim().slice(0, 80),
    kind,
    kindSource,
    tags: normalizeManagedNpcTags(profile.tags),
    lifecycle: normalizeManagedNpcLifecycle(profile.lifecycle, profile.lifecycle, profile.updatedBy, profile.updatedAt || undefined),
    hasContent: Boolean(profile.categoryId || profile.category || profile.role || profile.quote || blocks.length),
    revision: Math.max(0, Math.floor(Number(profile.revision) || 0)),
    updatedAt: profile.updatedAt || null,
  };
}

function canReadManagedActorProfileIndex(profile, user, isEditor, entry = null, env = null) {
  if (!profile) return false;
  return canReadManagedActorProfile(profile, user, isEditor, entry, env);
}

async function hydrateManagedActorProfileIndex(doc, campaignId, env) {
  if (Number(doc?.profileAccessVersion || 0) >= 2) return doc;
  const entries = Array.isArray(doc?.data) ? doc.data : [];
  const profileDocuments = await Promise.all(entries.map(async (entry) => {
    const raw = await env.SIGILLO_KV.get(managedActorProfileKey(campaignId, entry.worldId, entry.actorId));
    return safeJsonParse(raw);
  }));
  let changed = false;
  const data = entries.map((entry, index) => {
    const profile = managedActorProfileIndexMetadata(profileDocuments[index], entry);
    if (!profile) return entry;
    const nextEntry = { ...entry, profile };
    if (managedActorIndexEntryComparable(entry) !== managedActorIndexEntryComparable(nextEntry)) changed = true;
    return nextEntry;
  });
  const next = {
    ...doc,
    profileAccessVersion: 2,
    version: Number(doc?.version || 0) + 1,
    updatedAt: changed ? new Date().toISOString() : (doc?.updatedAt || null),
    data,
  };
  await env.SIGILLO_KV.put(managedActorIndexKey(campaignId), JSON.stringify(next));
  return next;
}

async function hydrateManagedActorClassificationIndex(doc, campaignId, env) {
  if (Number(doc?.actorLinkIndexVersion || 0) >= 1) return doc;
  const entries = Array.isArray(doc?.data) ? doc.data : [];
  const unresolved = entries.filter((entry) => (
    String(entry?.actorType || "").trim().toLowerCase() === "npc"
    && typeof entry?.actorLink !== "boolean"
    && entry?.worldId
    && entry?.actorId
  ));
  const documents = await Promise.all(unresolved.map(async (entry) => {
    const raw = await env.SIGILLO_KV.get(managedActorDocumentKey(campaignId, entry.worldId, entry.actorId));
    return safeJsonParse(raw);
  }));
  const tokenStateById = new Map();
  unresolved.forEach((entry, index) => {
    const document = documents[index];
    if (!document) return;
    const tokenState = normalizeManagedActorRuntimePolicy(
      document.actorType,
      document.definition,
      document,
      document.runtimePolicy,
    );
    if (typeof tokenState.actorLink === "boolean") tokenStateById.set(entry.id, tokenState);
  });
  let changed = false;
  const data = entries.map((entry) => {
    const indexedActorLink = typeof entry?.actorLink === "boolean" ? entry.actorLink : null;
    const tokenState = indexedActorLink === null
      ? tokenStateById.get(entry?.id)
      : normalizeManagedActorRuntimePolicy(
        entry.actorType,
        { prototypeToken: { actorLink: indexedActorLink } },
        entry,
        entry.runtimePolicy,
      );
    if (!tokenState) return entry;
    const nextEntry = {
      ...entry,
      entityKind: tokenState.entityKind,
      runtimePolicy: tokenState.runtimePolicy,
      actorLink: tokenState.actorLink,
    };
    if (managedActorIndexEntryComparable(entry) !== managedActorIndexEntryComparable(nextEntry)) changed = true;
    return nextEntry;
  });
  const next = {
    ...doc,
    actorLinkIndexVersion: 1,
    version: Number(doc?.version || 0) + 1,
    updatedAt: changed ? new Date().toISOString() : (doc?.updatedAt || null),
    data,
  };
  await env.SIGILLO_KV.put(managedActorIndexKey(campaignId), JSON.stringify(next));
  return next;
}
async function updateManagedActorProfileIndex(env, campaignId, actor, profile) {
  const indexKey = managedActorIndexKey(campaignId);
  const indexDoc = safeJsonParse(await env.SIGILLO_KV.get(indexKey)) || { version: 0, campaignId, data: [] };
  const entries = Array.isArray(indexDoc.data) ? indexDoc.data : [];
  const actorId = `${actor.worldId}:${actor.actorId}`;
  const previousEntry = entries.find((entry) => entry?.id === actorId) || null;
  const nextEntry = {
    ...managedActorIndexEntry(actor, previousEntry),
    profile: managedActorProfileIndexMetadata(profile, actor),
  };
  if (managedActorIndexEntryComparable(previousEntry) === managedActorIndexEntryComparable(nextEntry)) return false;
  const data = [...entries.filter((entry) => entry?.id !== actorId), nextEntry]
    .sort((left, right) => String(left.name || "").localeCompare(String(right.name || "")));
  await env.SIGILLO_KV.put(indexKey, JSON.stringify({
    ...indexDoc,
    version: Number(indexDoc.version || 0) + 1,
    campaignId,
    updatedAt: new Date().toISOString(),
    data,
  }));
  return true;
}

function normalizeManagedActorProfileText(value, maxLength = 50_000) {
  return String(value || "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .slice(0, maxLength);
}

function normalizeManagedActorProfileMediaPath(value) {
  const clean = normalizeGeneratedAvatarPath(String(value || "").trim().replace(/^\/+/, "")).slice(0, 1_000);
  if (!clean || clean.includes("..")) return "";
  if (/^https:\/\/sigillo-api\.khuzoe\.workers\.dev\/media\//i.test(clean)) return clean;
  if (/^(media|icons|systems|modules|worlds)\/[A-Za-z0-9_./%+@'() -]+\.(png|jpe?g|webp|gif|svg)$/i.test(clean)) return clean;
  return "";
}

function normalizeManagedActorProfileMediaSlot(value) {
  const input = typeof value === "string" ? { path: value } : value;
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const path = normalizeManagedActorProfileMediaPath(input.path || input.src);
  if (!path) return null;
  const presentation = normalizeManagedActorPresentation(input.presentation);
  return { path, ...(presentation ? { presentation } : {}) };
}

function normalizeManagedActorProfileMedia(value, fallback = {}) {
  const input = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const previous = fallback && typeof fallback === "object" ? fallback : {};
  return {
    avatar: normalizeManagedActorProfileMediaSlot(input.avatar) || normalizeManagedActorProfileMediaSlot(previous.avatar),
    idle: normalizeManagedActorProfileMediaSlot(input.idle) || normalizeManagedActorProfileMediaSlot(previous.idle),
    hover: normalizeManagedActorProfileMediaSlot(input.hover) || normalizeManagedActorProfileMediaSlot(previous.hover),
  };
}

function managedActorProfileMediaFromActor(actor) {
  return normalizeManagedActorProfileMedia({
    avatar: actor?.media?.avatar,
    idle: actor?.media?.idle,
    hover: actor?.media?.hover,
  });
}

function managedActorProfileMediaComparable(value) {
  return JSON.stringify(normalizeManagedActorProfileMedia(value));
}

function managedActorProfileWithCurrentMedia(profile, actor) {
  return {
    ...profile,
    media: managedActorProfileMediaFromActor(actor),
    name: String(actor?.name || profile?.name || "NPC").trim().slice(0, 180),
    mediaSyncVersion: 1,
    mediaUpdatedAt: actor?.updatedAt || profile?.mediaUpdatedAt || null,
  };
}

function managedActorProfileWithClassification(profile, actor) {
  const automaticKind = managedActorAutomaticProfileKind(actor);
  const kindSource = normalizeManagedNpcKindSource(profile?.kindSource);
  return {
    ...profile,
    automaticKind,
    kindSource,
    kind: kindSource === "manual" ? normalizeManagedNpcKind(profile?.kind) : automaticKind,
  };
}

async function syncStoredManagedActorProfileMedia(env, campaignId, route, actor) {
  const key = managedActorProfileKey(campaignId, route.worldId, route.actorId);
  const profile = safeJsonParse(await env.SIGILLO_KV.get(key));
  if (!profile) return false;
  const next = managedActorProfileWithCurrentMedia(profile, actor);
  if (Number(profile.mediaSyncVersion || 0) >= 1
    && managedActorProfileMediaComparable(profile.media) === managedActorProfileMediaComparable(next.media)
    && String(profile.name || "") === String(next.name || "")
    && String(profile.mediaUpdatedAt || "") === String(next.mediaUpdatedAt || "")) return false;
  await env.SIGILLO_KV.put(key, JSON.stringify(next));
  return true;
}

function normalizeManagedActorBannerHeight(value) {
  if (!["number", "string"].includes(typeof value) || value === "") return null;
  const height = Number(value);
  return Number.isFinite(height) && height > 0 ? Math.min(600, Math.max(120, Math.round(height))) : null;
}

function normalizeManagedActorProfileBlock(block, index = 0) {
  const input = block && typeof block === "object" && !Array.isArray(block) ? block : {};
  const allowedTypes = new Set(["lore", "image_box", "banner_box", "custom_box", "secret_dossier"]);
  const legacyTypeAliases = {
    text: "lore",
    image: "image_box",
    banner: "banner_box",
    custom: "custom_box",
    secret: "secret_dossier",
  };
  const rawType = String(input.type || (input.image ? "image_box" : "lore")).trim().toLowerCase();
  const requestedType = legacyTypeAliases[rawType] || rawType;
  const type = allowedTypes.has(requestedType) ? requestedType : "lore";
  const fallbackId = `blocco-${index + 1}`;
  const id = sanitizeAssetId(input.id || input.title || fallbackId) || fallbackId;
  const image = normalizeManagedActorProfileMediaPath(input.image);
  const banner = normalizeManagedActorProfileMediaPath(input.banner);
  const bannerHeight = type === "banner_box" ? normalizeManagedActorBannerHeight(input.bannerHeight) : null;
  const chronicle = type !== "secret_dossier" && chapterPolicy(input.chronicle);
  const text = normalizeManagedActorProfileText(input.markdownText ?? input.text ?? input.content ?? "");
  const tags = Array.isArray(input.tags)
    ? input.tags.map((tag) => String(tag || "").trim().slice(0, 40)).filter(Boolean).slice(0, 12)
    : [];
  return {
    id,
    type,
    title: String(input.title || "Informazioni").trim().slice(0, 180),
    icon: String(input.icon || (type === "image_box" ? "fa-book-open" : "fa-scroll")).trim().replace(/[^A-Za-z0-9_-]+/g, "").slice(0, 64),
    text,
    visibility: managedActorProfileBlockVisibility(input.visibility, input.hidden === true),
    ...(image ? { image } : {}),
    ...(banner ? { banner } : {}),
    ...(bannerHeight ? { bannerHeight } : {}),
    ...(chronicle ? { chronicle } : {}),
    ...(input.imageCaption || input.image_caption ? { imageCaption: String(input.imageCaption || input.image_caption).trim().slice(0, 500) } : {}),
    ...(input.borderColor ? { borderColor: String(input.borderColor).trim().slice(0, 32) } : {}),
    ...(tags.length ? { tags } : {}),
  };
}

function normalizeManagedActorProfileSummary(value) {
  const input = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  return {
    race: String(input.race || "").trim().slice(0, 120),
    birthYear: String(input.birthYear || input.birth_year || "").trim().slice(0, 80),
    age: String(input.age || "").trim().slice(0, 80),
    height: String(input.height || "").trim().slice(0, 80),
    weight: String(input.weight || "").trim().slice(0, 80),
  };
}

function managedActorProfileFromLegacy(character, actor, campaignId, route) {
  const source = character && typeof character === "object" ? character : {};
  const legacyBlocks = Array.isArray(source.content_blocks)
    ? source.content_blocks
    : (Array.isArray(source.blocks) ? source.blocks : []);
  const legacyImages = source.images && typeof source.images === "object" ? source.images : {};
  const actorMedia = actor?.media || {};
  const media = normalizeManagedActorProfileMedia({
    avatar: legacyImages.avatar || legacyImages.portrait || actorMedia.avatar,
    idle: legacyImages.idle || actorMedia.idle,
    hover: legacyImages.hover || actorMedia.hover,
  });
  return {
    schemaVersion: 1,
    id: `${route.worldId}:${route.actorId}:profile`,
    campaignId,
    worldId: route.worldId,
    actorId: route.actorId,
    legacyCharacterId: sanitizeAssetId(source.id || source.name || ""),
    categoryId: sanitizeNpcCategoryId(source.categoryId || source.category || source.group || source.faction || ""),
    category: String(source.category || source.group || source.faction || "").trim().slice(0, 120),
    name: String(source.name || actor?.name || "NPC").trim().slice(0, 180),
    role: String(source.role || source.subtitle || "").trim().slice(0, 240),
    quote: String(source.quote || "").trim().slice(0, 1_000),
    lifeState: normalizeManagedNpcLifeState(source.lifeState, source.status),
    status: String(source.status || "").trim().slice(0, 80),
    kind: String(source.kind || "").trim() ? normalizeManagedNpcKind(source.kind) : managedActorAutomaticProfileKind(actor),
    kindSource: String(source.kind || "").trim() ? "manual" : "automatic",
    tags: normalizeManagedNpcTags(source.tags),
    lifecycle: normalizeManagedNpcLifecycle(source.lifecycle, null, "legacy", source.updatedAt || undefined),
    visibility: { state: source.hidden === true ? "dm" : "public" },
    summary: normalizeManagedActorProfileSummary(source.summary),
    media,
    mediaSyncVersion: 1,
    mediaUpdatedAt: actor?.updatedAt || null,
    blocks: legacyBlocks.slice(0, 64).map(normalizeManagedActorProfileBlock),
    revision: 0,
    createdAt: null,
    updatedAt: source.updatedAt || null,
    updatedBy: "legacy",
  };
}

function emptyManagedActorProfile(actor, campaignId, route) {
  return {
    schemaVersion: 1,
    id: `${route.worldId}:${route.actorId}:profile`,
    campaignId,
    worldId: route.worldId,
    actorId: route.actorId,
    legacyCharacterId: "",
    categoryId: "",
    category: "",
    name: String(actor?.name || "NPC").trim().slice(0, 180),
    role: "",
    quote: "",
    lifeState: "unknown",
    status: "",
    kind: managedActorAutomaticProfileKind(actor),
    kindSource: "automatic",
    tags: [],
    lifecycle: { state: "active", archivedAt: null, archivedBy: "" },
    visibility: { state: "dm" },
    summary: normalizeManagedActorProfileSummary({}),
    media: managedActorProfileMediaFromActor(actor),
    mediaSyncVersion: 1,
    mediaUpdatedAt: actor?.updatedAt || null,
    blocks: [],
    revision: 0,
    createdAt: null,
    updatedAt: null,
    updatedBy: "site",
  };
}

function normalizeDossierDecoration(input, previous, campaignId, route) {
  if (input === null || (!input && !previous)) return null;
  const decoration = {};
  for (const slot of ["paper", "engraving"]) {
    const path = input?.[slot];
    if (path === null || path === "") continue;
    if (dossierDecorationKey(path, campaignId, route)) decoration[slot] = path;
    else if (dossierDecorationKey(previous?.[slot], campaignId, route)) decoration[slot] = previous[slot];
  }
  return Object.keys(decoration).length ? decoration : null;
}

function normalizeManagedActorProfileDocument(input, existing, actor, campaignId, route, updatedBy) {
  const now = new Date().toISOString();
  const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const previous = existing && typeof existing === "object" ? existing : {};
  const blocks = Array.isArray(source.blocks) ? source.blocks.slice(0, 64).map(normalizeManagedActorProfileBlock) : (previous.blocks || []);
  const kindSource = normalizeManagedNpcKindSource(source.kindSource ?? previous.kindSource);
  const kind = kindSource === "manual" ? normalizeManagedNpcKind(source.kind ?? previous.kind) : managedActorAutomaticProfileKind(actor);
  const decoration = normalizeDossierDecoration(source.decoration, previous.decoration, campaignId, route);
  return {
    schemaVersion: 1,
    id: `${route.worldId}:${route.actorId}:profile`,
    campaignId,
    worldId: route.worldId,
    actorId: route.actorId,
    legacyCharacterId: sanitizeAssetId(source.legacyCharacterId || previous.legacyCharacterId || ""),
    categoryId: sanitizeNpcCategoryId(source.categoryId !== undefined ? source.categoryId : (previous.categoryId || source.category || previous.category || "")),
    category: String(source.category ?? previous.category ?? "").trim().slice(0, 120),
    name: String(source.name || previous.name || actor?.name || "NPC").trim().slice(0, 180),
    role: String(source.role ?? previous.role ?? "").trim().slice(0, 240),
    quote: String(source.quote ?? previous.quote ?? "").trim().slice(0, 1_000),
    lifeState: normalizeManagedNpcLifeState(source.lifeState ?? previous.lifeState, source.status ?? previous.status),
    status: String(source.status ?? previous.status ?? "").trim().slice(0, 80),
    kind,
    kindSource,
    tags: normalizeManagedNpcTags(source.tags !== undefined ? source.tags : previous.tags),
    lifecycle: normalizeManagedNpcLifecycle(source.lifecycle, previous.lifecycle, updatedBy, now),
    visibility: { state: managedActorProfileVisibilityState(source.visibility || previous.visibility) },
    summary: normalizeManagedActorProfileSummary(source.summary || previous.summary),
    media: managedActorProfileMediaFromActor(actor),
    ...(decoration && { decoration }),
    mediaSyncVersion: 1,
    mediaUpdatedAt: actor?.updatedAt || previous.mediaUpdatedAt || null,
    blocks,
    revision: Number(previous.revision || 0) + 1,
    createdAt: previous.createdAt || now,
    updatedAt: now,
    updatedBy: String(updatedBy || "site").slice(0, 120),
  };
}

function canReadManagedActorProfile(profile, user, isEditor, actor = null, env = null) {
  if (isEditor) return true;
  if (String(profile?.lifecycle?.state || "active") === "archived") return false;
  if (isManagedActorOwner(actor, user, env)) return true;
  return managedActorProfileVisibilityState(profile?.visibility) === "public";
}

function filterManagedActorProfileForReader(profile, user, isEditor, actor = null, env = null) {
  if (isEditor || isManagedActorOwner(actor, user, env)) return profile;
  const blocks = (Array.isArray(profile?.blocks) ? profile.blocks : [])
    .filter((block) => managedActorProfileBlockVisibility(block?.visibility) === "public")
    .map(block => {
      if (user || !block.chronicle) return block;
      const { chronicle, ...publicBlock } = block;
      return publicBlock;
    });
  return { ...profile, blocks };
}
function preserveManagedProfileVisibilityForOwner(next, existing = null) {
  const profileState = existing
    ? managedActorProfileVisibilityState(existing.visibility)
    : "dm";
  const previousBlocks = new Map((Array.isArray(existing?.blocks) ? existing.blocks : [])
    .map((block) => [String(block?.id || ""), managedActorProfileBlockVisibility(block?.visibility, block?.hidden === true)]));
  const blocks = (Array.isArray(next?.blocks) ? next.blocks : []).map((block) => {
    const previousState = previousBlocks.get(String(block?.id || ""));
    const state = previousState || profileState;
    return { ...block, hidden: state === "dm", visibility: { state } };
  });
  return { ...next, legacyCharacterId: existing?.legacyCharacterId || "", categoryId: existing?.categoryId || "", category: existing?.category || "", kind: existing?.kind || "person", tags: normalizeManagedNpcTags(existing?.tags), lifecycle: normalizeManagedNpcLifecycle(existing?.lifecycle, existing?.lifecycle, existing?.updatedBy), visibility: { state: profileState }, blocks };
}

async function readManagedDossierProfile(actor, campaignId, route, env) {
  const key = managedActorProfileKey(campaignId, route.worldId, route.actorId);
  const profile = safeJsonParse(await env.SIGILLO_KV.get(key));
  if (profile) return profile;
  const characters = await readDataCollectionDocument("characters", campaignId, env);
  const legacy = findLegacyCharacterForManagedActor(characters?.data, actor);
  return legacy ? managedActorProfileFromLegacy(legacy, actor, campaignId, route) : emptyManagedActorProfile(actor, campaignId, route);
}

async function managedDossierOwnerVisibility(blocks, actor, campaignId, route, env) {
  const profile = await readManagedDossierProfile(actor, campaignId, route, env);
  const effective = preserveManagedProfileVisibilityForOwner({blocks:blocks.map(({id}) => ({id}))}, profile);
  return {defaultAudience:effective.visibility.state, audiences:effective.blocks.map(block => block.visibility.state)};
}



function legacyManagedActorMediaPath(value) {
  if (typeof value === "string") return value.trim();
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  return String(value.path || value.src || value.url || "").trim();
}

function managedActorLegacySourceKey(value, campaignId) {
  const extracted = extractMediaKeyFromValue(legacyManagedActorMediaPath(value));
  if (!extracted) return "";
  const campaignPrefix = `campaigns/${campaignId}/`;
  if (extracted.startsWith("campaigns/")) {
    return extracted.startsWith(campaignPrefix) ? extracted : "";
  }
  return sanitizeMediaKey(`${campaignPrefix}${extracted}`);
}

function managedActorLegacyPresentation(value, fallback = null) {
  const input = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  return normalizeManagedActorPresentation(input.presentation || input.adjust || fallback?.presentation);
}

function hasCuratedManagedActorProfile(profile) {
  if (!profile || Number(profile.revision || 0) < 1) return false;
  const summary = profile.summary && typeof profile.summary === "object" ? profile.summary : {};
  return Boolean(
    sanitizeAssetId(profile.legacyCharacterId || "")
    || String(profile.categoryId || profile.category || profile.role || profile.quote || profile.status || "").trim()
    || (Array.isArray(profile.blocks) && profile.blocks.length)
    || Object.values(summary).some((value) => String(value || "").trim())
  );
}

async function preflightManagedActorLegacyMedia(env, campaignId, entries) {
  if (!entries.length) return { ok: true, sources: new Map() };
  if (!env.MEDIA_BUCKET) return { ok: false, status: 500, error: "Missing env.MEDIA_BUCKET" };
  const sources = new Map();
  const missing = [];
  for (const entry of entries) {
    const sourceKey = managedActorLegacySourceKey(entry.source, campaignId);
    if (!sourceKey) {
      missing.push({ slot: entry.slot, path: legacyManagedActorMediaPath(entry.source), reason: "invalid-path" });
      continue;
    }
    const object = await env.MEDIA_BUCKET.head(sourceKey);
    if (!object) {
      missing.push({ slot: entry.slot, path: legacyManagedActorMediaPath(entry.source), key: sourceKey, reason: "not-found" });
      continue;
    }
    sources.set(entry.slot, { key: sourceKey, object });
  }
  return missing.length
    ? { ok: false, status: 422, error: "One or more legacy media files are missing", missing }
    : { ok: true, sources };
}

async function copyManagedActorLegacyMedia(env, options) {
  const {
    campaignId,
    route,
    migrationId,
    slot,
    source,
    destinationKey,
    required = true,
  } = options;
  if (!env.MEDIA_BUCKET) {
    if (!required) return { ok: false, slot, warning: "missing-media-bucket" };
    throw new Error("Missing env.MEDIA_BUCKET");
  }
  const sourceKey = managedActorLegacySourceKey(source, campaignId);
  if (!sourceKey) {
    if (!required) return { ok: false, slot, warning: "invalid-path", sourcePath: legacyManagedActorMediaPath(source) };
    throw new Error(`Invalid legacy media path for ${slot}`);
  }
  const sourceHead = await env.MEDIA_BUCKET.head(sourceKey);
  if (!sourceHead) {
    if (!required) return { ok: false, slot, warning: "not-found", sourceKey };
    throw new Error(`Legacy media not found for ${slot}`);
  }

  const destinationHead = await env.MEDIA_BUCKET.head(destinationKey);
  const sameObject = Boolean(
    destinationHead
    && Number(destinationHead.size || 0) === Number(sourceHead.size || 0)
    && normalizeHttpEtag(destinationHead.httpEtag)
    && normalizeHttpEtag(destinationHead.httpEtag) === normalizeHttpEtag(sourceHead.httpEtag)
  );
  if (sameObject) {
    return {
      ok: true,
      slot,
      copied: false,
      sourceKey,
      destinationKey,
      path: `media/${destinationKey}`,
      size: destinationHead.size,
      etag: destinationHead.httpEtag,
      backupKey: "",
    };
  }

  let backupKey = "";
  if (destinationHead) {
    const destinationObject = await env.MEDIA_BUCKET.get(destinationKey);
    if (!destinationObject) throw new Error(`Cannot back up existing ${slot} media`);
    const filename = destinationKey.split("/").pop();
    backupKey = `campaigns/${campaignId}/managed-actors/${route.worldId}/${route.actorId}/migration-backups/${migrationId}/${filename}`;
    await env.MEDIA_BUCKET.put(backupKey, destinationObject.body, {
      httpMetadata: destinationObject.httpMetadata,
      customMetadata: {
        ...(destinationObject.customMetadata || {}),
        migrationBackupOf: destinationKey,
        migrationId,
        backedUpAt: new Date().toISOString(),
      },
    });
    const storedBackup = await env.MEDIA_BUCKET.head(backupKey);
    if (!storedBackup || Number(storedBackup.size || 0) !== Number(destinationHead.size || 0)) {
      throw new Error(`R2 backup verification failed for ${slot}`);
    }
  }

  const sourceObject = await env.MEDIA_BUCKET.get(sourceKey);
  if (!sourceObject) throw new Error(`Legacy media disappeared during migration for ${slot}`);
  await env.MEDIA_BUCKET.put(destinationKey, sourceObject.body, {
    httpMetadata: {
      ...(sourceObject.httpMetadata || {}),
      contentType: sourceObject.httpMetadata?.contentType || "image/webp",
      cacheControl: mediaCacheControlForKey(destinationKey),
    },
    customMetadata: {
      ...(sourceObject.customMetadata || {}),
      campaignId,
      copiedFrom: sourceKey,
      copiedAt: new Date().toISOString(),
      migrationId,
      migrationSlot: slot,
      migrationType: "managed-actor-legacy-adoption",
    },
  });
  const stored = await env.MEDIA_BUCKET.head(destinationKey);
  if (!stored || Number(stored.size || 0) !== Number(sourceHead.size || 0)) {
    throw new Error(`R2 copy verification failed for ${slot}`);
  }
  return {
    ok: true,
    slot,
    copied: true,
    sourceKey,
    destinationKey,
    path: `media/${destinationKey}`,
    size: stored.size,
    etag: stored.httpEtag,
    backupKey,
  };
}

function managedActorLegacyMediaSlot(copy, previous, presentation) {
  return {
    path: copy.path,
    revision: Math.max(1, Math.floor(Number(previous?.revision) || 0) + 1),
    hash: String(copy.etag || "").slice(0, 160),
    source: "site",
    presentation: presentation || normalizeManagedActorPresentation(previous?.presentation),
  };
}

async function handleManagedActorLegacyAdopt(request, route, fallbackCampaignId, env, corsHeaders = {}) {
  if (!env.SIGILLO_KV) return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
  let body;
  try {
    body = await request.json();
  } catch (_) {
    return json({ ok: false, error: "Invalid JSON body" }, 400, corsHeaders);
  }
  if (JSON.stringify(body || {}).length > 500_000) {
    return json({ ok: false, error: "Legacy migration payload too large" }, 413, corsHeaders);
  }

  const campaignId = sanitizeCampaignId(body?.campaignId || body?.campaign || fallbackCampaignId);
  const actorKey = managedActorDocumentKey(campaignId, route.worldId, route.actorId);
  const profileKey = managedActorProfileKey(campaignId, route.worldId, route.actorId);
  const [actorRaw, profileRaw] = await Promise.all([
    env.SIGILLO_KV.get(actorKey),
    env.SIGILLO_KV.get(profileKey),
  ]);
  const actor = safeJsonParse(actorRaw);
  const existingProfile = safeJsonParse(profileRaw);
  if (!actor) return json({ ok: false, error: "Managed actor not found" }, 404, corsHeaders);
  const authorization = await authorizeManagedActorWrite(request, env, campaignId, corsHeaders, actor);
  if (authorization instanceof Response) return authorization;
  if (!authorization.isEditor) {
    return json({ ok: false, error: "Only a campaign editor can adopt legacy NPC data" }, 403, corsHeaders);
  }

  const expectedRevision = Number(body?.expectedRevision);
  if (!Number.isFinite(expectedRevision) || expectedRevision !== Number(actor.revision || 0)) {
    return json({
      ok: false,
      error: "Managed actor revision conflict",
      code: "VERSION_CONFLICT",
      currentRevision: Number(actor.revision || 0),
    }, 409, corsHeaders);
  }

  const requestedLegacyId = sanitizeAssetId(body?.legacyCharacterId || body?.legacyCharacter?.id || "");
  if (!requestedLegacyId) return json({ ok: false, error: "Missing legacyCharacterId" }, 400, corsHeaders);
  const charactersDocument = await readDataCollectionDocument("characters", campaignId, env);
  const storedLegacy = Array.isArray(charactersDocument?.data)
    ? charactersDocument.data.find((entry) => sanitizeAssetId(entry?.id || entry?.name || "") === requestedLegacyId)
    : null;
  const submittedLegacy = body?.legacyCharacter && typeof body.legacyCharacter === "object" && !Array.isArray(body.legacyCharacter)
    ? body.legacyCharacter
    : null;
  const legacy = storedLegacy || submittedLegacy;
  if (!legacy || sanitizeAssetId(legacy.id || legacy.name || "") !== requestedLegacyId) {
    return json({ ok: false, error: "Legacy NPC not found" }, 404, corsHeaders);
  }
  if (String(legacy.type || "npc").trim().toLowerCase() !== "npc") {
    return json({ ok: false, error: "The selected legacy character is not an NPC" }, 400, corsHeaders);
  }

  const previousLegacyId = sanitizeAssetId(existingProfile?.legacyCharacterId || "");
  if (previousLegacyId === requestedLegacyId) {
    return json({
      ok: true,
      alreadyUnified: true,
      campaignId,
      worldId: route.worldId,
      actorId: route.actorId,
      legacyCharacterId: requestedLegacyId,
      revision: actor.revision || 0,
      profileRevision: existingProfile.revision || 0,
      media: actor.media || {},
      safety: { legacyDataDeleted: false, legacyMediaDeleted: false },
    }, 200, { ...corsHeaders, "Cache-Control": "private, no-store" });
  }
  if (previousLegacyId && previousLegacyId !== requestedLegacyId) {
    return json({ ok: false, error: "This managed actor is already linked to another legacy NPC", legacyCharacterId: previousLegacyId }, 409, corsHeaders);
  }
  if (hasCuratedManagedActorProfile(existingProfile)) {
    return json({ ok: false, error: "This managed actor already has curated dossier data; automatic replacement was blocked" }, 409, corsHeaders);
  }

  const linkKey = managedActorProfileLinkKey(campaignId, requestedLegacyId);
  const linked = safeJsonParse(await env.SIGILLO_KV.get(linkKey));
  if (linked && (linked.worldId !== route.worldId || linked.actorId !== route.actorId)) {
    return json({ ok: false, error: "This legacy NPC is already linked to another managed actor", linkedActor: { worldId: linked.worldId, actorId: linked.actorId } }, 409, corsHeaders);
  }
  const indexDocument = safeJsonParse(await env.SIGILLO_KV.get(managedActorIndexKey(campaignId))) || {};
  const indexedLink = (Array.isArray(indexDocument.data) ? indexDocument.data : []).find((entry) => {
    if (sanitizeAssetId(entry?.profile?.legacyCharacterId || "") !== requestedLegacyId) return false;
    return sanitizeManagedActorId(entry?.worldId) !== route.worldId || sanitizeManagedActorId(entry?.actorId) !== route.actorId;
  });
  if (indexedLink) {
    return json({ ok: false, error: "This legacy NPC is already indexed by another managed actor", linkedActor: { worldId: indexedLink.worldId, actorId: indexedLink.actorId } }, 409, corsHeaders);
  }


  const legacyImages = legacy.images && typeof legacy.images === "object" ? legacy.images : {};
  const avatarSource = legacyImages.avatar || legacyImages.portrait || "";
  const explicitIdleSource = legacyImages.idle || "";
  const hoverSource = legacyImages.hover || "";
  const requiredMedia = [
    ...(avatarSource ? [{ slot: "avatar", source: avatarSource }] : []),
  ];
  const mediaPreflight = await preflightManagedActorLegacyMedia(env, campaignId, requiredMedia);
  if (!mediaPreflight.ok) {
    return json({ ok: false, error: mediaPreflight.error, missing: mediaPreflight.missing || [] }, mediaPreflight.status || 422, corsHeaders);
  }

  const now = new Date().toISOString();
  const nextActorRevision = Number(actor.revision || 0) + 1;
  const migrationId = sanitizeAssetId(`legacy-${requestedLegacyId}-r${nextActorRevision}`);
  const actorPrefix = `campaigns/${campaignId}/managed-actors/${route.worldId}/${route.actorId}`;
  const copies = [];
  const warnings = [];
  const nextMedia = {
    ...(actor.media || {}),
    variants: Array.isArray(actor.media?.variants) ? actor.media.variants : [],
  };

  if (avatarSource) {
    const avatarRevision = Math.max(1, Math.floor(Number(actor.media?.avatar?.revision) || 0) + 1);
    const copied = await copyManagedActorLegacyMedia(env, {
      campaignId, route, migrationId, slot: "avatar", source: avatarSource,
      destinationKey: `${actorPrefix}/base/avatar-site-r${avatarRevision}.webp`,
    });
    copies.push(copied);
    nextMedia.avatar = managedActorLegacyMediaSlot(
      copied,
      actor.media?.avatar,
      managedActorLegacyPresentation(avatarSource, actor.media?.avatar),
    );
    if (!explicitIdleSource) {
      nextMedia.idle = managedActorLegacyMediaSlot(
        copied,
        actor.media?.idle,
        managedActorLegacyPresentation(avatarSource, actor.media?.idle),
      );
    }
  }
  if (explicitIdleSource) {
    const copied = await copyManagedActorLegacyMedia(env, {
      campaignId, route, migrationId, slot: "idle", source: explicitIdleSource,
      destinationKey: `${actorPrefix}/site/idle.webp`,
      required: false,
    });
    if (copied.ok) {
      copies.push(copied);
      nextMedia.idle = managedActorLegacyMediaSlot(copied, actor.media?.idle, managedActorLegacyPresentation(explicitIdleSource, actor.media?.idle));
    } else {
      warnings.push(copied);
    }
  }
  if (hoverSource) {
    const copied = await copyManagedActorLegacyMedia(env, {
      campaignId, route, migrationId, slot: "hover", source: hoverSource,
      destinationKey: `${actorPrefix}/site/hover.webp`,
      required: false,
    });
    if (copied.ok) {
      copies.push(copied);
      nextMedia.hover = managedActorLegacyMediaSlot(copied, actor.media?.hover, managedActorLegacyPresentation(hoverSource, actor.media?.hover));
    } else {
      warnings.push(copied);
    }
  }

  const nextActor = {
    ...actor,
    media: nextMedia,
    site: {
      ...(actor.site || {}),
      profileId: requestedLegacyId,
      legacyCharacterId: requestedLegacyId,
      legacyMigration: { id: migrationId, source: "characters", migratedAt: now, nonDestructive: true },
    },
    revision: nextActorRevision,
    updatedAt: now,
    updatedBy: "legacy-migration",
  };

  const legacyProfile = managedActorProfileFromLegacy(legacy, nextActor, campaignId, route);
  for (const block of legacyProfile.blocks || []) {
    for (const field of ["image", "banner"]) {
      if (!block[field]) continue;
      const copied = await copyManagedActorLegacyMedia(env, {
        campaignId,
        route,
        migrationId,
        slot: `profile-${block.id}-${field}`,
        source: block[field],
        destinationKey: `${actorPrefix}/profile/${sanitizeAssetId(block.id) || "block"}-${field}-legacy.webp`,
        required: false,
      });
      if (copied.ok) {
        block[field] = copied.path;
        copies.push(copied);
      } else {
        warnings.push(copied);
      }
    }
  }
  const nextProfile = normalizeManagedActorProfileDocument(legacyProfile, existingProfile, nextActor, campaignId, route, "legacy-migration");
  const backupKey = managedActorLegacyMigrationBackupKey(campaignId, route.worldId, route.actorId, requestedLegacyId, migrationId);
  await env.SIGILLO_KV.put(backupKey, JSON.stringify({
    schemaVersion: 1,
    migrationId,
    campaignId,
    worldId: route.worldId,
    actorId: route.actorId,
    legacyCharacterId: requestedLegacyId,
    createdAt: now,
    previous: { actorMedia: actor.media || {}, actorSite: actor.site || {}, profile: existingProfile || null },
  }));

  await env.SIGILLO_KV.put(actorKey, JSON.stringify(nextActor));
  await env.SIGILLO_KV.put(profileKey, JSON.stringify(nextProfile));
  await env.SIGILLO_KV.put(linkKey, JSON.stringify({
    campaignId,
    legacyCharacterId: requestedLegacyId,
    worldId: route.worldId,
    actorId: route.actorId,
    name: nextProfile.name,
    visibility: nextProfile.visibility,
    updatedAt: now,
  }));
  await updateManagedActorProfileIndex(env, campaignId, nextActor, nextProfile);

  return json({
    ok: true,
    saved: true,
    campaignId,
    worldId: route.worldId,
    actorId: route.actorId,
    legacyCharacterId: requestedLegacyId,
    legacyName: nextProfile.name,
    revision: nextActor.revision,
    profileRevision: nextProfile.revision,
    media: nextActor.media,
    copies,
    warnings,
    backupKey,
    preserved: { token: true, tokenVariants: true, definition: true, runtime: true, system: true },
    safety: { legacyDataDeleted: false, legacyMediaDeleted: false },
  }, 200, { ...corsHeaders, "Cache-Control": "private, no-store" });

}
function findLegacyCharacterForManagedActor(data, actor) {
  if (!Array.isArray(data) || !actor) return null;
  const explicitId = sanitizeAssetId(actor?.site?.profileId || actor?.site?.legacyCharacterId || "");
  if (explicitId) {
    const explicit = data.find((entry) => sanitizeAssetId(entry?.id || entry?.name || "") === explicitId);
    if (explicit) return explicit;
  }
  const actorName = sanitizeManagedActorId(actor.name || "");
  if (!actorName) return null;
  return data.find((entry) => sanitizeManagedActorId(entry?.name || "") === actorName) || null;
}

async function handleManagedActorProfileGet(request, route, campaignId, env, corsHeaders = {}) {
  if (!env.SIGILLO_KV) return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
  const reader = await getManagedActorReader(request, env, campaignId);
  const [storedRaw, actorRaw] = await Promise.all([
    env.SIGILLO_KV.get(managedActorProfileKey(campaignId, route.worldId, route.actorId)),
    env.SIGILLO_KV.get(managedActorDocumentKey(campaignId, route.worldId, route.actorId)),
  ]);
  const actor = safeJsonParse(actorRaw);
  if (!actor) return json({ ok: false, error: "Managed actor not found" }, 404, corsHeaders);
  let profile = safeJsonParse(storedRaw);
  let source = "profile";

  if (profile && (Number(profile.mediaSyncVersion || 0) < 1
    || String(profile.name || "") !== String(actor.name || ""))) {
    profile = managedActorProfileWithCurrentMedia(profile, actor);
    await env.SIGILLO_KV.put(managedActorProfileKey(campaignId, route.worldId, route.actorId), JSON.stringify(profile));
  }
  if (!profile) {
    const charactersDocument = await readDataCollectionDocument("characters", campaignId, env);
    const legacy = findLegacyCharacterForManagedActor(charactersDocument?.data, actor);
    profile = legacy
      ? managedActorProfileFromLegacy(legacy, actor, campaignId, route)
      : emptyManagedActorProfile(actor, campaignId, route);
    source = legacy ? "legacy" : "empty";
  }
  // Read compatibility for already accepted AI avatars. The old profile snapshot
  // dropped the raw R2 key; recover its avatar from the actor without rewriting KV.
  const generatedAvatarPath = normalizeGeneratedAvatarPath(actor?.media?.avatar?.path);
  if (/^media\/campaigns\/.+\/base\/avatar-ai-[a-f0-9-]{36}\.webp$/i.test(generatedAvatarPath)
    && profile?.media?.avatar?.path !== generatedAvatarPath) {
    profile = { ...profile, media: { ...profile.media, avatar: normalizeManagedActorProfileMediaSlot(actor.media.avatar) } };
  }
  profile = managedActorProfileWithClassification(profile, actor);
  const categoryRegistry = await readNpcCategoryRegistry(env, campaignId);
  profile = enrichManagedActorProfileCategory(profile, categoryRegistry);

  const isOwner = isManagedActorOwner(actor, reader.user, env);
  const canReadProfile = canReadManagedActorProfile(profile, reader.user, reader.isEditor, actor, env);
  const canReadSkillTrees = canReadManagedPlayerSkillTrees(actor, reader.user, reader.isEditor, profile);
  if (!canReadProfile && !canReadSkillTrees) {
    return json({ ok: false, error: "Forbidden" }, 403, corsHeaders);
  }
  const filteredProfile = canReadProfile
    ? filterManagedActorProfileForReader(profile, reader.user, reader.isEditor, actor, env)
    : emptyManagedActorProfile(actor, campaignId, route);
  const merchant = canReadProfile ? managedActorMerchantForProfile(actor) : null;
  const data = merchant ? { ...filteredProfile, merchant } : filteredProfile;
  return json({
    ok: true,
    campaignId,
    source: canReadProfile ? source : "skill-trees",
    data,
    skillTreeActor: canReadSkillTrees ? {
      worldId: route.worldId,
      actorId: route.actorId,
      actorType: actor.actorType,
      relationshipType: "player",
      ownerCharacterId: actor.ownerCharacterId,
      name: actor.name,
      media: { avatar: filteredProfile.media?.avatar || null },
      permissions: { isEditor: reader.isEditor === true, isOwner },
    } : null,
    permissions: {
      canReadProfile, canReadSkillTrees, canEdit: canReadProfile && (reader.isEditor === true || isOwner),
      isEditor: reader.isEditor === true, isOwner, npcCategoryRevision: categoryRegistry.revision,
      ...(reader.user && reader.isEditor && eligibleNpc({ ...actor, profile }) ? { canManageForms: true } : {})
    },
  }, 200, {
    ...corsHeaders,
    "Cache-Control": reader.user || reader.isEditor ? "private, no-store" : "public, max-age=120, must-revalidate",
  });
}

async function handleManagedActorProfilePost(request, route, campaignId, env, corsHeaders = {}, ctx = null) {
  if (!env.SIGILLO_KV) return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: "Invalid JSON body" }, 400, corsHeaders);
  }
  if (JSON.stringify(body || {}).length > 300_000) return json({ ok: false, error: "Profile document is too large" }, 413, corsHeaders);

  const profileKey = managedActorProfileKey(campaignId, route.worldId, route.actorId);
  const [existingRaw, actorRaw] = await Promise.all([
    env.SIGILLO_KV.get(profileKey),
    env.SIGILLO_KV.get(managedActorDocumentKey(campaignId, route.worldId, route.actorId)),
  ]);
  let existing = safeJsonParse(existingRaw);
  const actor = safeJsonParse(actorRaw);
  if (!actor) return json({ ok: false, error: "Managed actor not found" }, 404, corsHeaders);
  const authorization = await authorizeManagedActorWrite(request, env, campaignId, corsHeaders, actor);
  if (authorization instanceof Response) return authorization;
  if (!existing) {
    const charactersDocument = await readDataCollectionDocument("characters", campaignId, env);
    const legacy = findLegacyCharacterForManagedActor(charactersDocument?.data, actor);
    existing = legacy
      ? managedActorProfileFromLegacy(legacy, actor, campaignId, route)
      : emptyManagedActorProfile(actor, campaignId, route);
  }
  const { isEditor, isOwner } = authorization;
  const expectedRevision = Math.max(0, Math.floor(Number(body?.expectedRevision) || 0));
  const currentRevision = Math.max(0, Math.floor(Number(existing?.revision) || 0));
  if (expectedRevision !== currentRevision) {
    return json({ ok: false, error: "Profile revision conflict", expectedRevision, currentRevision }, 409, corsHeaders);
  }

  let sourceData = body?.data || body;
  const requestedCategoryId = sanitizeNpcCategoryId(sourceData?.categoryId || "");
  if (requestedCategoryId) {
    const registry = await readNpcCategoryRegistry(env, campaignId);
    const resolvedCategory = resolveNpcCategoryRecord(registry, requestedCategoryId, sourceData?.category);
    if (resolvedCategory) {
      sourceData = { ...sourceData, categoryId: resolvedCategory.id, category: resolvedCategory.name };
    } else if (!String(sourceData?.category || "").trim()) {
      return json({ ok: false, error: "Categoria NPC non riconosciuta" }, 400, corsHeaders);
    }
  }
  const updatedBy = authorization.source === "foundry"
    ? "foundry"
    : (getAuthenticatedAccountId(authorization.user, env) || "campaign-editor");
  if (authorization.source === "foundry" && sourceData?.poseDraftId && actor.site?.poseDraftId !== sourceData.poseDraftId) {
    const draftId = sourceData.poseDraftId;
    const raw = await env.SIGILLO_KV.get(managedActorCreateRequestQueueKey(campaignId));
    const entry = readManagedActorCreateRequestQueue(raw, campaignId).requests.find(entry =>
      entry.id === draftId && entry.profile?.poseDraftId === draftId && entry.clientId === `ai-${draftId}` && entry.targetWorldId === route.worldId);
    if (!entry) return json({ ok: false, error: "Richiesta di creazione delle pose non trovata." }, 409, corsHeaders);
    const prefix = `campaigns/${campaignId}/managed-actors`;
    if (!actor.media.idle && !actor.media.hover) {
      const media = { ...actor.media };
      for (const part of ["idle", "hover"]) {
        const image = await env.MEDIA_BUCKET.get(`${prefix}/site-pending/${entry.clientId}/base/${part}.webp`);
        if (!image) return json({ ok: false, error: "Posa confermata non disponibile. La sincronizzazione può essere ripresa." }, 409, corsHeaders);
        const key = `${prefix}/${route.worldId}/${route.actorId}/site/${part}-${draftId}.webp`;
        await env.MEDIA_BUCKET.put(key, image.body, { httpMetadata: { contentType: "image/webp" } });
        media[part] = normalizeManagedActorMediaSlot({ path: `media/${key}`, source: "site" });
      }
      actor.media = media;
    }
    actor.site = { ...actor.site, poseDraftId: draftId };
    actor.revision = Number(actor.revision || 0) + 1;
    actor.updatedAt = new Date().toISOString();
    await env.SIGILLO_KV.put(managedActorDocumentKey(campaignId, route.worldId, route.actorId), JSON.stringify(actor));
  }
  let next = normalizeManagedActorProfileDocument(sourceData, existing, actor, campaignId, route, updatedBy);
  if (isOwner && !isEditor) next = preserveManagedProfileVisibilityForOwner(next, existing);
  await env.SIGILLO_KV.put(profileKey, JSON.stringify(next));
  await updateManagedActorProfileIndex(env, campaignId, actor, next);

  const previousLegacyId = sanitizeAssetId(existing?.legacyCharacterId || "");
  const nextLegacyId = sanitizeAssetId(next.legacyCharacterId || "");
  if (previousLegacyId && previousLegacyId !== nextLegacyId) {
    await env.SIGILLO_KV.delete(managedActorProfileLinkKey(campaignId, previousLegacyId));
  }
  const linkChanged = Boolean(nextLegacyId) && (
    !existing
    || previousLegacyId !== nextLegacyId
    || managedActorProfileVisibilityState(existing.visibility) !== managedActorProfileVisibilityState(next.visibility)
  );
  if (linkChanged) {
    await env.SIGILLO_KV.put(managedActorProfileLinkKey(campaignId, nextLegacyId), JSON.stringify({
      campaignId,
      legacyCharacterId: nextLegacyId,
      worldId: route.worldId,
      actorId: route.actorId,
      name: next.name,
      visibility: next.visibility,
      updatedAt: next.updatedAt,
    }));
  }

  if (authorization.source === "site") {
    scheduleFoundryLiveInvalidation(ctx, env, {
      campaignId,
      worldId: route.worldId,
      collections: ["managed-actors"],
      actorIds: [route.actorId],
      reason: "managed-actor-profile",
      revision: next.revision,
    });
  }
  return json({ ok: true, saved: true, campaignId, revision: next.revision, data: next }, 200, {
    ...corsHeaders,
    "Cache-Control": "private, no-store",
  });
}

async function handleManagedActorProfileResolveGet(request, route, campaignId, env, corsHeaders = {}) {
  if (!env.SIGILLO_KV) return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
  const reader = await getManagedActorReader(request, env, campaignId);
  const raw = await env.SIGILLO_KV.get(managedActorProfileLinkKey(campaignId, route.legacyCharacterId));
  const link = safeJsonParse(raw);
  if (!link) return json({ ok: false, error: "Managed actor profile link not found" }, 404, corsHeaders);
  const actorRaw = await env.SIGILLO_KV.get(managedActorDocumentKey(campaignId, link.worldId, link.actorId));
  const actor = safeJsonParse(actorRaw);
  const canReadProfile = canReadManagedActorProfile(link, reader.user, reader.isEditor, actor, env);
  const canReadStats = Boolean(actor && canReadManagedActor(actor, reader.user, reader.isEditor, env));
  const permissions = { canReadProfile, canReadStats, isEditor: reader.isEditor === true };
  if (!canReadProfile && !canReadStats) {
    return json({ ok: true, campaignId, hidden: true, data: { legacyCharacterId: route.legacyCharacterId }, permissions }, 200, {
      ...corsHeaders,
      "Cache-Control": reader.user || reader.isEditor ? "private, no-store" : "public, max-age=120, must-revalidate",
    });
  }
  const data = {
    campaignId,
    legacyCharacterId: route.legacyCharacterId,
    worldId: link.worldId,
    actorId: link.actorId,
    name: canReadProfile ? link.name : (actor?.name || link.name),
  };
  return json({ ok: true, campaignId, data, permissions }, 200, {
    ...corsHeaders,
    "Cache-Control": reader.user || reader.isEditor ? "private, no-store" : "public, max-age=120, must-revalidate",
  });
}

const MANAGED_ACTOR_ITEM_PATCH_PATHS = new Set([
  "name",
  "img",
  "system.description.value",
  "system.quantity",
  "system.equipped",
  "system.attuned",
  "system.attunement",
  "system.preparation.prepared",
  "system.preparation.mode",
  "system.uses.value",
  "system.uses.spent",
  "system.uses.max",
  "system.uses.per",
  "system.level",
  "system.school",
  "system.identifier",
  "system.requirements",
]);

const MANAGED_ACTOR_ITEM_OBJECT_PATCH_PATHS = new Set([
  "flags.khuzoe-automations.composition",
  "effects",
  "flags.midi-qol",
  "flags.dae",
  "flags.khuzoe-automations.npcRules",
  "flags.khuzoe-automations.midiRollConfig",
  "system.properties",
  "system.activation",
  "system.target",
  "system.range",
  "system.duration",
  "system.uses.recovery",
  "system.recharge",
  "system.damage",
  "system.attack",
  "system.save",
  "system.activities",
  "system.type",
  "system.materials",
  "system.weight",
  "system.price",
  "system.currency",
  "system.capacity",
]);

const MANAGED_ACTOR_EFFECT_PATCH_PATHS = new Set([
  "name",
  "img",
  "disabled",
  "duration",
  "changes",
  "statuses",
]);

const MANAGED_INCOMING_ROLL_PATHS = new Set([
  "flags.khuzoe-automations.midiRollConfig.incomingAttackLowChance",
  "flags.khuzoe-automations.midiRollConfig.incomingDamageLowChance",
]);
const MANAGED_ACTOR_UPDATE_STATIC_PATHS = new Set([
  ...MANAGED_INCOMING_ROLL_PATHS,
  "name",
  "system.attributes.hp.value",
  "system.attributes.hp.temp",
  "system.attributes.hp.max",
  "system.attributes.hp.tempmax",
  "system.attributes.ac.flat",
  "system.attributes.ac.calc",
  "system.attributes.init.bonus",
  "system.attributes.movement.walk",
  "system.attributes.movement.fly",
  "system.attributes.movement.swim",
  "system.attributes.movement.climb",
  "system.attributes.movement.burrow",
  "system.attributes.movement.units",
  "system.attributes.movement.hover",
  "system.details.cr",
  "system.traits.size",
]);

function isManagedActorUpdatePatchPath(path) {
  return MANAGED_ACTOR_UPDATE_STATIC_PATHS.has(path)
    || /^system\.abilities\.(str|dex|con|int|wis|cha)\.(value|proficient)$/.test(path)
    || /^system\.skills\.[a-z0-9_-]{2,16}\.value$/.test(path)
    || /^system\.traits\.(dr|di|dv|ci|languages)\.(value|bypasses|custom)$/.test(path)
    || /^system\.spells\.(spell[0-9]|pact)\.(value|spent|max|override)$/.test(path)
    || /^system\.currency\.[a-z0-9_-]{1,40}$/.test(path)
    || /^flags\.khuzoe-merchant\.wallet\.[a-z0-9_-]{1,40}$/.test(path);
}

function isManagedActorInstanceRuntimePatch(path) {
  return /^system\.attributes\.hp\.(value|temp)$/.test(String(path || ""))
    || /^system\.spells\.(spell[0-9]|pact)\.(value|spent)$/.test(String(path || ""));
}

function sanitizeManagedCommandObject(value, depth = 0) {
  if (depth > 12) return null;
  if (value === null || value === undefined) return null;
  if (["string", "number", "boolean"].includes(typeof value)) {
    if (typeof value === "string") return value.slice(0, 12_000);
    return typeof value === "number" && !Number.isFinite(value) ? null : value;
  }
  if (Array.isArray(value)) return value.slice(0, 256).map((entry) => sanitizeManagedCommandObject(entry, depth + 1));
  if (typeof value !== "object") return null;
  return Object.fromEntries(Object.entries(value).slice(0, 256)
    .filter(([key]) => /^[A-Za-z0-9_-]{1,96}$/.test(key) && !["__proto__", "prototype", "constructor"].includes(key))
    .map(([key, entry]) => [key, sanitizeManagedCommandObject(entry, depth + 1)]));
}

function normalizeManagedCommandObject(value, maxBytes = 64 * 1024) {
  if ((!value || typeof value !== "object") && !Array.isArray(value)) return { valid: false, value: null };
  const normalized = sanitizeManagedCommandObject(value);
  return JSON.stringify(normalized).length <= maxBytes ? { valid: true, value: normalized } : { valid: false, value: null };
}

function normalizeManagedMediaReference(value) {
  if (typeof value !== "string") return { valid: false, value: "" };
  const clean = String(value || "").trim().slice(0, 1_000);
  if (!clean) return { valid: true, value: "" };
  if (/^media\/campaigns\/[a-z0-9_-]+\/(managed-actors|items)\//.test(clean)) return { valid: true, value: clean };
  if (/^media\/items\/[A-Za-z0-9_./%+@-]+\.(png|jpe?g|webp|gif)$/i.test(clean) && !clean.includes("..")) return { valid: true, value: clean };
  if (/^https:\/\/sigillo-api\.khuzoe\.workers\.dev\/media\//i.test(clean)) return { valid: true, value: clean };
  if (/^(icons|systems|modules|worlds)\/[A-Za-z0-9_./%+@-]+\.(png|jpe?g|webp|gif|svg)$/i.test(clean) && !clean.includes("..")) return { valid: true, value: clean };
  return { valid: false, value: "" };
}

function normalizeManagedActorItemCommandValue(path, value) {
  if (path === "flags.khuzoe-automations.composition") {
    try {return {valid:true, value:structuredClone(validateKhuzoePlan(value))};}
    catch {return {valid:false, value:null};}
  }
  if (["effects", "flags.midi-qol", "flags.dae", "flags.khuzoe-automations.npcRules", "flags.khuzoe-automations.midiRollConfig"].includes(path)) {
    const normalized = normalizeManagedCommandObject(value);
    // A partial/truncated automation is dangerous. Reject it instead of silently dropping data.
    if (!normalized.valid || JSON.stringify(normalized.value) !== JSON.stringify(value)) return {valid: false, value: null};
    if (path === "effects") {
      const ids = new Set();
      if (!Array.isArray(value) || value.length > 64 || value.some(effect => {
        if (!effect || !/^[A-Za-z0-9]{16}$/.test(effect._id ?? "") || ids.has(effect._id)
          || typeof effect.name !== "string" || !effect.name.trim() || !Array.isArray(effect.statuses ?? [])) return true;
        ids.add(effect._id);
        return false;
      })) return {valid: false, value: null};
    } else if (Array.isArray(value)) return {valid: false, value: null};
    if (path === "flags.khuzoe-automations.npcRules" && !validManagedNpcRules(value)) return {valid: false, value: null};
    if (path === "flags.khuzoe-automations.midiRollConfig" && !validManagedMidiRollConfig(value)) return {valid: false, value: null};
    return normalized;
  }
  if (path === "name") return { valid: typeof value === "string" && Boolean(String(value).trim()), value: String(value || "").trim().slice(0, 180) };
  if (path === "img") return normalizeManagedMediaReference(value);
  if (path === "system.description.value") {
    if (typeof value !== "string") return { valid: false, value: "" };
    return { valid: true, value: String(value).replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<style[\s\S]*?<\/style>/gi, "").replace(/\son\w+\s*=\s*(["']).*?\1/gi, "").slice(0, 24_000) };
  }
  if (["system.equipped", "system.attuned", "system.preparation.prepared"].includes(path)) {
    return { valid: typeof value === "boolean", value: Boolean(value) };
  }
  if (path === "system.uses.max") {
    return {valid: typeof value === "string" ? value.length <= 180 : Number.isFinite(value) && value >= 0, value};
  }
  if (["system.quantity", "system.uses.value", "system.uses.spent", "system.level"].includes(path)) {
    const number = Number(value);
    return { valid: Number.isFinite(number), value: Math.max(0, Math.min(999_999, number)) };
  }
  if (["system.attunement", "system.uses.per", "system.school", "system.identifier", "system.requirements", "system.preparation.mode"].includes(path)) {
    if (!["string", "number", "boolean"].includes(typeof value)) return { valid: false, value: null };
    return { valid: true, value: typeof value === "string" ? value.trim().slice(0, 180) : value };
  }
  if (MANAGED_ACTOR_ITEM_OBJECT_PATCH_PATHS.has(path)) return normalizeManagedCommandObject(value);
  return { valid: false, value: null };
}

function validManagedMidiRollConfig(config, activities) {
  const object = value => value && typeof value === "object" && !Array.isArray(value);
  if (!object(config) || (config.version !== undefined && config.version !== 1)
    || Object.keys(config).some(key => !["version", "activities"].includes(key))
    || !object(config.activities) || Object.keys(config.activities).length > 32) return false;
  return Object.entries(config.activities).every(([id, rule]) => {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || ["__proto__", "constructor", "prototype"].includes(id)
      || (activities && !Object.hasOwn(activities, id)) || !object(rule)
      || Object.keys(rule).some(key => !["enabled", "attackMaxChance", "damageMaxChance"].includes(key))
      || (rule.enabled !== undefined && typeof rule.enabled !== "boolean")) return false;
    for (const field of ["attackMaxChance", "damageMaxChance"]) {
      const value = rule[field];
      if (value !== undefined && value !== null && (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 100)) return false;
    }
    return !activities || ((rule.attackMaxChance == null || activities[id].type === "attack")
      && (rule.damageMaxChance == null || ["attack", "save", "damage"].includes(activities[id].type)));
  });
}

function stripManagedMidiRollConfig(value) {
  if (Array.isArray(value)) return value.map(stripManagedMidiRollConfig);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !key.split(".").includes("midiRollConfig"))
    .map(([key, entry]) => [key, stripManagedMidiRollConfig(entry)]));
}

function validManagedNpcRules(value) {
  const conditions = new Set(["blinded", "charmed", "deafened", "frightened", "grappled", "incapacitated", "invisible", "paralyzed", "petrified", "poisoned", "prone", "restrained", "stunned", "unconscious"]);
  if (value?.version !== 1 || !value.activities || typeof value.activities !== "object" || Array.isArray(value.activities)
    || Object.keys(value).some(key => !["version", "activities"].includes(key)) || Object.keys(value.activities).length > 32) return false;
  return Object.entries(value.activities).every(([id, rule]) => /^[A-Za-z0-9_-]{1,64}$/.test(id)
    && rule && typeof rule === "object" && !Array.isArray(rule)
    && Object.keys(rule).every(key => ["healing", "healingTypes", "conditions", "rounds", "expiry"].includes(key))
    && Array.isArray(rule.healingTypes ?? []) && (rule.healingTypes ?? []).length <= 13
    && (rule.healingTypes ?? []).every(type => ["acid","bludgeoning","cold","fire","force","lightning","necrotic","piercing","poison","psychic","radiant","slashing","thunder"].includes(type))
    && [0, 0.5, 1].includes(rule.healing ?? 0)
    && Array.isArray(rule.conditions ?? []) && (rule.conditions ?? []).length <= 14
    && (rule.conditions ?? []).every(id => conditions.has(id))
    && Number.isInteger(rule.rounds ?? 1) && (rule.rounds ?? 1) >= 0 && (rule.rounds ?? 1) <= 100
    && ["turnStart", "turnEnd"].includes(rule.expiry ?? "turnEnd"));
}

function normalizeManagedActorEffectCommandValue(path, value) {
  if (path === "name") return { valid: typeof value === "string" && Boolean(String(value).trim()), value: String(value).trim().slice(0, 180) };
  if (path === "img") return normalizeManagedMediaReference(value);
  if (path === "disabled") return { valid: typeof value === "boolean", value: value };
  if (["duration", "changes"].includes(path)) return normalizeManagedCommandObject(value, 32 * 1024);
  if (path === "statuses") {
    if (!Array.isArray(value)) return { valid: false, value: [] };
    return { valid: true, value: Array.from(new Set(value.map((entry) => String(entry || "").trim().slice(0, 96)).filter(Boolean))).slice(0, 64) };
  }
  return { valid: false, value: null };
}

function normalizeManagedActorUpdateCommandValue(path, value) {
  if (MANAGED_INCOMING_ROLL_PATHS.has(path)) {
    return {valid: value === null || (Number.isFinite(value) && value >= 0 && value <= 100), value};
  }
  if (path === "name") return { valid: typeof value === "string" && Boolean(String(value).trim()), value: String(value || "").trim().slice(0, 180) };
  if (path === "system.attributes.movement.hover") return { valid: typeof value === "boolean", value: Boolean(value) };
  if (/^system\.traits\.(dr|di|dv|ci|languages)\.(value|bypasses)$/.test(path)) {
    if (!Array.isArray(value)) return { valid: false, value: [] };
    const values = Array.from(new Set(value.map((entry) => String(entry || "").trim().slice(0, 80)).filter(Boolean))).slice(0, 64);
    return { valid: true, value: values };
  }
  if (/^system\.traits\.(dr|di|dv|ci|languages)\.custom$/.test(path)) {
    return { valid: typeof value === "string", value: String(value || "").trim().slice(0, 2_000) };
  }
  if (path === "system.details.cr") {
    if (typeof value === "string") return { valid: Boolean(value.trim()), value: value.trim().slice(0, 16) };
    const number = Number(value);
    return { valid: Number.isFinite(number), value: Math.max(0, Math.min(99, number)) };
  }
  if (["system.attributes.ac.calc", "system.attributes.movement.units", "system.traits.size"].includes(path)) {
    return { valid: typeof value === "string", value: String(value || "").trim().slice(0, 40) };
  }
  if (/^system\.abilities\.(str|dex|con|int|wis|cha)\.proficient$/.test(path)) {
    const number = Number(value);
    return { valid: [0, 1].includes(number), value: number };
  }
  if (/^system\.skills\.[a-z0-9_-]{2,16}\.value$/.test(path)) {
    const number = Number(value);
    return { valid: [0, 0.5, 1, 2].includes(number), value: number };
  }
  if (/^system\.abilities\.(str|dex|con|int|wis|cha)\.value$/.test(path)) {
    const number = Number(value);
    return { valid: Number.isFinite(number), value: Math.max(0, Math.min(99, Math.round(number))) };
  }
  if (path === "system.attributes.init.bonus") {
    const number = Number(value);
    return { valid: Number.isFinite(number), value: Math.max(-99, Math.min(99, number)) };
  }
  if (path === "system.attributes.ac.flat" || path === "system.attributes.prof") {
    const number = Number(value);
    return { valid: Number.isFinite(number), value: Math.max(0, Math.min(99, number)) };
  }
  if (/^system\.currency\.[a-z0-9_-]{1,40}$/.test(path)
    || /^flags\.khuzoe-merchant\.wallet\.[a-z0-9_-]{1,40}$/.test(path)) {
    const number = Number(value);
    return { valid: Number.isFinite(number), value: Math.max(0, Math.min(999_999_999_999, number)) };
  }
  if (/^system\.attributes\.hp\.(value|temp|max|tempmax)$/.test(path)
    || /^system\.attributes\.movement\.(walk|fly|swim|climb|burrow)$/.test(path)
    || /^system\.spells\.(spell[0-9]|pact)\.(value|spent|max|override)$/.test(path)) {
    const number = Number(value);
    return { valid: Number.isFinite(number), value: Math.max(0, Math.min(999_999, number)) };
  }
  return { valid: false, value: null };
}

function normalizeManagedActorCommandPatch(input, kind = "item.update") {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const path = String(input.path || "").trim();
  let normalizeValue;
  if (kind === "actor.update") {
    if (!isManagedActorUpdatePatchPath(path)) return null;
    normalizeValue = normalizeManagedActorUpdateCommandValue;
  } else if (kind === "item.update") {
    if (!MANAGED_ACTOR_ITEM_PATCH_PATHS.has(path) && !MANAGED_ACTOR_ITEM_OBJECT_PATCH_PATHS.has(path)) return null;
    normalizeValue = normalizeManagedActorItemCommandValue;
  } else if (kind === "effect.update") {
    if (!MANAGED_ACTOR_EFFECT_PATCH_PATHS.has(path)) return null;
    normalizeValue = normalizeManagedActorEffectCommandValue;
  } else return null;
  const normalized = normalizeValue(path, input.value);
  if (!normalized.valid) return null;
  const baseIsEmpty = input.baseValue === null || input.baseValue === undefined || input.baseValue === "";
  const base = baseIsEmpty
    ? { valid: true, value: path === "system.attributes.init.bonus" ? 0 : null }
    : normalizeValue(path, input.baseValue);
  if ((path === "effects" || path.startsWith("flags.")) && !base.valid) return null;
  return { path, value: normalized.value, baseValue: base.valid ? base.value : null };
}

function normalizeManagedCreateDocument(input, kind) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  if (kind === "item.create") {
    const name = String(input.name || "").trim().slice(0, 180);
    const type = String(input.type || "").trim().toLowerCase();
    if (!name || !["weapon", "equipment", "consumable", "tool", "loot", "container", "feat", "spell", "background", "class", "subclass"].includes(type)) return null;
    const img = input.img ? normalizeManagedMediaReference(input.img) : { valid: true, value: "" };
    const system = normalizeManagedCommandObject(input.system || {}, 96 * 1024);
    const effects = normalizeManagedCommandObject(Array.isArray(input.effects) ? input.effects : [], 64 * 1024);
    if (!img.valid || !system.valid || !effects.valid) return null;
    // Creation accepts only the declarative NPC presets, never arbitrary module flags/macros.
    if (input.flags?.["khuzoe-automations"]?.program !== undefined) return null;
    const rules = input.flags?.["khuzoe-automations"]?.npcRules;
    const composition = input.flags?.["khuzoe-automations"]?.composition;
    if (composition !== undefined) {
      try {validateKhuzoePlan(composition,system.value.activities ?? {});} catch {return null;}
    }
    if (rules !== undefined && (!validManagedNpcRules(rules) || Object.keys(rules.activities).some(id => !Object.hasOwn(system.value.activities || {}, id)))) return null;
    return { name, type, img: img.value, system: system.value, effects: effects.value,
      ...(rules !== undefined || composition !== undefined ? {flags: {"khuzoe-automations": {
        ...(rules !== undefined ? {npcRules: structuredClone(rules)} : {}),
        ...(composition !== undefined ? {composition: structuredClone(composition)} : {})
      }}} : {}),
      campaignItemId: sanitizeAssetId(input.campaignItemId || ""), transferId: String(input.transferId || "").trim().slice(0, 180) };
  }
  if (kind === "effect.create") {
    const name = String(input.name || "").trim().slice(0, 180);
    if (!name) return null;
    const img = input.img ? normalizeManagedMediaReference(input.img) : { valid: true, value: "" };
    const duration = normalizeManagedCommandObject(input.duration || {}, 16 * 1024);
    const changes = normalizeManagedCommandObject(Array.isArray(input.changes) ? input.changes : [], 32 * 1024);
    const statuses = normalizeManagedActorEffectCommandValue("statuses", Array.isArray(input.statuses) ? input.statuses : []);
    if (!img.valid || !duration.valid || !changes.valid || !statuses.valid) return null;
    return { name, img: img.value, disabled: input.disabled === true, duration: duration.value, changes: changes.value, statuses: statuses.value, clientId: String(input.clientId || "").trim().slice(0, 96) };
  }
  return null;
}
function normalizeManagedActorCommandTarget(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const transferId = String(input.transferId || "").trim().slice(0, 180);
  const itemId = String(input.itemId || "").trim().slice(0, 96);
  const effectId = String(input.effectId || "").trim().slice(0, 96);
  const clientId = String(input.clientId || "").trim().slice(0, 96);
  return transferId || itemId || effectId || clientId ? { transferId, itemId, effectId, clientId } : null;
}

function normalizeManagedActorLinkCommandDocument(input, kind) {
  const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  if (kind === "actor-link.inspect") return { requestedActorLink: true };
  if (kind === "actor-link.rollback") return { restoreBackup: true };
  const inspectionId = String(source.inspectionId || "").trim().slice(0, 96);
  if (kind === "actor-link.cancel") return inspectionId ? { inspectionId } : null;
  if (kind !== "actor-link.apply") return null;
  const sourceId = String(source.sourceId || "").trim().replace(/[^A-Za-z0-9:._-]+/g, "").slice(0, 240);
  const snapshotHash = String(source.snapshotHash || "").trim().replace(/[^A-Za-z0-9:_-]+/g, "").slice(0, 160);
  return inspectionId && sourceId && snapshotHash ? { inspectionId, sourceId, snapshotHash, acceptStructural: source.acceptStructural === true } : null;
}

function normalizeManagedActorLinkDifferenceValue(value) {
  if (value === undefined || value === null || value === "") return "—";
  if (["string", "number", "boolean"].includes(typeof value)) return String(value).trim().slice(0, 160);
  return "—";
}
function normalizeManagedActorLinkItemDifferences(input) {
  return (Array.isArray(input) ? input : []).slice(0, 32).map((entry) => {
    const value = entry && typeof entry === "object" && !Array.isArray(entry) ? entry : {};
    const changes = (Array.isArray(value.changes) ? value.changes : []).slice(0, 8).map((change) => ({
      label: String(change?.label || "Variazione").trim().slice(0, 120),
      before: normalizeManagedActorLinkDifferenceValue(change?.before),
      after: normalizeManagedActorLinkDifferenceValue(change?.after),
    }));
    if (!changes.length) return null;
    return {
      name: String(value.name || "Elemento").trim().slice(0, 180),
      type: String(value.type || "item").trim().slice(0, 48),
      kind: ["added", "missing", "changed"].includes(value.kind) ? value.kind : "changed",
      structural: value.structural === true,
      changes,
    };
  }).filter(Boolean);
}

function normalizeManagedActorLinkEffectDifferences(input) {
  return (Array.isArray(input) ? input : []).slice(0, 24).map((entry) => {
    const value = entry && typeof entry === "object" && !Array.isArray(entry) ? entry : {};
    return {
      name: String(value.name || "Effetto").trim().slice(0, 180),
      kind: ["added", "missing", "changed"].includes(value.kind) ? value.kind : "changed",
      detail: String(value.detail || "Stato differente").trim().slice(0, 180),
    };
  });
}
function normalizeManagedActorLinkDefinitionDifferences(input) {
  return (Array.isArray(input) ? input : []).slice(0, 96).map((entry) => {
    const value = entry && typeof entry === "object" && !Array.isArray(entry) ? entry : {};
    return {
      label: String(value.label || "Statistica").trim().slice(0, 120),
      before: String(value.before ?? "—").trim().slice(0, 120),
      after: String(value.after ?? "—").trim().slice(0, 120),
      group: ["ability", "proficiency", "stat", "movement", "trait"].includes(value.group) ? value.group : "stat",
    };
  });
}
function normalizeManagedActorLinkReview(input) {
  const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const snapshotHash = String(source.snapshotHash || "").trim().replace(/[^A-Za-z0-9:_-]+/g, "").slice(0, 160);
  const sources = (Array.isArray(source.sources) ? source.sources : []).slice(0, 65).map((entry) => {
    const value = entry && typeof entry === "object" && !Array.isArray(entry) ? entry : {};
    const id = String(value.id || "").trim().replace(/[^A-Za-z0-9:._-]+/g, "").slice(0, 240);
    if (!id) return null;
    return {
      id,
      kind: value.kind === "token" ? "token" : "actor",
      label: String(value.label || (value.kind === "token" ? "Token" : "Actor originale")).trim().slice(0, 180),
      sceneId: sanitizeManagedActorId(value.sceneId || ""),
      sceneName: String(value.sceneName || "").trim().slice(0, 180),
      tokenId: sanitizeManagedActorId(value.tokenId || ""),
      tokenName: String(value.tokenName || "").trim().slice(0, 180),
      actorLink: value.actorLink === true,
      currentScene: value.currentScene === true,
      runtime: normalizeManagedActorRuntime(value.runtime || {}),
      itemStateChanges: Math.max(0, Math.min(999, Math.floor(Number(value.itemStateChanges) || 0))),
      itemStateDifferences: normalizeManagedActorLinkItemDifferences(value.itemStateDifferences),
      effectDifferences: normalizeManagedActorLinkEffectDifferences(value.effectDifferences),
      definitionDifferences: normalizeManagedActorLinkDefinitionDifferences(value.definitionDifferences),
      structuralDifferences: value.structuralDifferences === true,
      effectCount: Math.max(0, Math.min(999, Math.floor(Number(value.effectCount) || 0))),
    };
  }).filter(Boolean);
  return snapshotHash && sources.length ? {
    actorLink: source.actorLink === true,
    snapshotHash,
    inspectedAt: String(source.inspectedAt || new Date().toISOString()).slice(0, 64),
    tokenCount: Math.max(0, Math.min(999, Math.floor(Number(source.tokenCount) || Math.max(0, sources.length - 1)))),
    sources,
  } : null;
}

function readManagedActorCommandQueue(raw, campaignId, worldId) {
  const parsed = typeof raw === "string" ? safeJsonParse(raw) : raw;
  return {
    schemaVersion: 1,
    campaignId,
    worldId,
    version: Number(parsed?.version || 0),
    updatedAt: parsed?.updatedAt || null,
    commands: Array.isArray(parsed?.commands) ? parsed.commands.slice(0, 256) : [],
  };
}

async function writeManagedActorCommandQueue(env, queue) {
  await env.SIGILLO_KV.put(managedActorCommandQueueKey(queue.campaignId, queue.worldId), JSON.stringify(queue), { expirationTtl: 60 * 24 * 60 * 60 });
}


function readManagedActorCreateRequestQueue(raw, campaignId) {
  const parsed = typeof raw === "string" ? safeJsonParse(raw) : raw;
  return {
    schemaVersion: 1,
    campaignId,
    version: Number(parsed?.version || 0),
    updatedAt: parsed?.updatedAt || null,
    requests: Array.isArray(parsed?.requests) ? parsed.requests.slice(0, 128) : [],
  };
}

async function writeManagedActorCreateRequestQueue(env, queue) {
  await env.SIGILLO_KV.put(managedActorCreateRequestQueueKey(queue.campaignId), JSON.stringify(queue), { expirationTtl: 60 * 24 * 60 * 60 });
}

function publicManagedActorCreateRequest(request) {
  return {
    id: request.id,
    kind: "actor.create",
    clientId: request.clientId || "",
    targetWorldId: request.targetWorldId || "",
    legacyCharacterId: request.legacyCharacterId || "",
    document: request.document,
    profile: request.profile && typeof request.profile === "object" ? request.profile : undefined,
    status: request.status,
    error: request.error || "",
    current: request.current && typeof request.current === "object" ? request.current : undefined,
    createdAt: request.createdAt,
    updatedAt: request.updatedAt,
  };
}

async function cleanupManagedActorCreateDraftMedia(env, campaignId, clientId) {
  if (managedActorD1Enabled(env, campaignId)) return 0;
  const cleanClientId = sanitizeAssetId(clientId);
  if (!env.MEDIA_BUCKET || !cleanClientId) return 0;
  const prefix = `campaigns/${campaignId}/managed-actors/site-pending/${cleanClientId}/`;
  let cursor;
  let deleted = 0;
  do {
    const listed = await env.MEDIA_BUCKET.list({ prefix, cursor, limit: 100 });
    cursor = listed.truncated ? listed.cursor : undefined;
    const keys = (listed.objects || []).map((entry) => entry.key).filter(Boolean);
    if (keys.length) {
      await env.MEDIA_BUCKET.delete(keys);
      deleted += keys.length;
    }
  } while (cursor);
  return deleted;
}

function managedActorCreateMediaSource(value) {
  const clean = String(value || "").trim().replace(/\\/g, "/").slice(0, 1_000);
  if (!clean || clean.includes("..")) return "";
  if (/^media\/[A-Za-z0-9_./%+@-]+$/i.test(clean)) return clean;
  if (/^https:\/\/sigillo-api\.khuzoe\.workers\.dev\/media\//i.test(clean)) return clean;
  return "";
}

function normalizeManagedActorCreateRequestDocument(input, legacy = null) {
  const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const legacyImages = legacy?.images && typeof legacy.images === "object" ? legacy.images : {};
  const mediaInput = source.media && typeof source.media === "object" ? source.media : {};
  const avatar = managedActorCreateMediaSource(mediaInput.avatar || legacyImages.avatar || legacyImages.portrait || "");
  const token = managedActorCreateMediaSource(mediaInput.token || legacyImages.token || avatar);
  const systemInput = source.system && typeof source.system === "object" ? source.system : {};
  const hpMax = Math.max(1, Math.min(999999, Math.floor(Number(systemInput?.attributes?.hp?.max ?? source.hpMax ?? 1) || 1)));
  const hpValue = Math.max(0, Math.min(hpMax, Math.floor(Number(systemInput?.attributes?.hp?.value ?? source.hpValue ?? hpMax) || hpMax)));
  const ac = Math.max(0, Math.min(99, Math.floor(Number(systemInput?.attributes?.ac?.flat ?? source.ac ?? 10) || 10)));
  const speed = Math.max(0, Math.min(9999, Math.floor(Number(systemInput?.attributes?.movement?.walk ?? source.speed ?? 30) || 30)));
  const crRaw = systemInput?.details?.cr ?? source.cr ?? 0;
  const cr = typeof crRaw === "string" ? crRaw.trim().slice(0, 16) : Math.max(0, Math.min(99, Number(crRaw) || 0));
  const size = ["tiny", "sm", "med", "lg", "huge", "grg"].includes(String(systemInput?.traits?.size || source.size || "med"))
    ? String(systemInput?.traits?.size || source.size || "med")
    : "med";
  return {
    name: String(source.name || legacy?.name || "Nuovo NPC").trim().slice(0, 180) || "Nuovo NPC",
    actorType: "npc",
    folderName: "Cripta Wiki NPC",
    media: { avatar, token: token || avatar },
    system: {
      attributes: { hp: { value: hpValue, max: hpMax, temp: 0, tempmax: 0 }, ac: { calc: "flat", flat: ac }, movement: { walk: speed, units: "ft", hover: false } },
      details: { cr },
      traits: { size },
    },
  };
}

function normalizeManagedActorCreateRequestProfile(input, document) {
  const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  return {
    name: String(source.name || document.name || "Nuovo NPC").trim().slice(0, 180) || "Nuovo NPC",
    role: String(source.role || "").trim().slice(0, 240),
    quote: String(source.quote || "").trim().slice(0, 1000),
    categoryId: sanitizeNpcCategoryId(source.categoryId || source.category || ""),
    category: String(source.category || "").trim().slice(0, 120),
    lifeState: normalizeManagedNpcLifeState(source.lifeState, source.status),
    status: String(source.status || "").trim().slice(0, 80),
    kind: normalizeManagedNpcKind(source.kind),
    kindSource: "manual",
    tags: normalizeManagedNpcTags(source.tags),
    lifecycle: { state: "active", archivedAt: null, archivedBy: "" },
    visibility: { state: managedActorProfileVisibilityState(source.visibility) },
    summary: normalizeManagedActorProfileSummary(source.summary),
    blocks: (Array.isArray(source.blocks) ? source.blocks : []).slice(0, 16).map(normalizeManagedActorProfileBlock),
  };
}

async function enqueueManagedActorRelationshipCommand(env, campaignId, actor, relationship, createdBy) {
  const queueKey = managedActorCommandQueueKey(campaignId, actor.worldId);
  const queue = readManagedActorCommandQueue(await env.SIGILLO_KV.get(queueKey), campaignId, actor.worldId);
  const now = new Date().toISOString();
  const pendingIndex = queue.commands.findIndex((command) =>
    command.status === "pending"
    && command.kind === "relationship.update"
    && command.actorId === actor.actorId
  );
  const document = {
    relationshipType: relationship.relationshipType || "",
    ownerCharacterId: relationship.ownerCharacterId || "",
    ownerAccountIds: Array.isArray(relationship.ownerAccountIds) ? relationship.ownerAccountIds : [],
    relationshipRevision: Number(relationship.relationshipRevision || 0),
  };
  if (pendingIndex >= 0) {
    queue.commands[pendingIndex] = {
      ...queue.commands[pendingIndex],
      document,
      baseRevision: Number(actor.revision || 0),
      updatedAt: now,
    };
  } else {
    queue.commands.push({
      id: crypto.randomUUID(),
      kind: "relationship.update",
      campaignId,
      worldId: actor.worldId,
      actorId: actor.actorId,
      foundryActorId: String(actor.foundryActorId || actor.actorId).slice(0, 96),
      baseRevision: Number(actor.revision || 0),
      target: {},
      patches: [],
      document,
      status: "pending",
      createdAt: now,
      updatedAt: now,
      createdBy,
    });
  }
  queue.version += 1;
  queue.updatedAt = now;
  await writeManagedActorCommandQueue(env, queue);
  return queue;
}

function normalizeManagedActorLinkDiagnostics(input) {
  return (Array.isArray(input) ? input : []).map((entry) => {
    const value = entry && typeof entry === "object" && !Array.isArray(entry) ? entry : {};
    const clean = (candidate, maximum = 32000) => String(candidate ?? "").trim().slice(0, maximum);
    const category = clean(value.category ?? value.Categoria ?? "Scheda", 120) || "Scheda";
    const field = clean(value.field ?? value.Percorso ?? "Campo non riconosciuto", 500) || "Campo non riconosciuto";
    return {
      category,
      field,
      path: clean(value.path ?? value.PercorsoTecnico, 1000),
      expected: clean(value.expected ?? value.Atteso ?? "\u2014"),
      actual: clean(value.actual ?? value.Ottenuto ?? "\u2014"),
      instruction: clean(value.instruction ?? value.Istruzione, 1000),
    };
  });
}
function publicManagedActorCommand(command) {
  return {
    ...(command.nativeEditorVersion ? {nativeEditorVersion:command.nativeEditorVersion} : {}),
    ...(command.nativeSheetVersion ? {nativeSheetVersion:command.nativeSheetVersion,summary:command.summary,campaignId:command.campaignId,worldId:command.worldId} : {}),
    ...(command.nativeAbilityVersion ? {nativeAbilityVersion:command.nativeAbilityVersion,campaignId:command.campaignId,worldId:command.worldId} : {}),
    ...(command.nativeEditorVersion || command.nativeSheetVersion ? {nativePermissions:command.nativePermissions} : {}),
    id: command.id,
    kind: command.kind,
    baseRevision: Number(command.baseRevision || 0),
    actorId: command.actorId,
    foundryActorId: command.foundryActorId,
    target: command.target,
    patches: command.patches,
    document: command.document,
    status: command.status,
    error: command.error || "",
    current: command.current && typeof command.current === "object" ? command.current : undefined,
    diagnostics: Array.isArray(command.diagnostics) ? command.diagnostics : undefined,
    createdAt: command.createdAt,
    updatedAt: command.updatedAt,
  };
}

function managedActorCommandForReader(command, canReadMidiRolls) {
  const result = publicManagedActorCommand(command);
  if(command.nativeSheetVersion){delete result.document;delete result.patches;delete result.current;delete result.diagnostics;return result;}
  const privatePatch = patch => String(patch.path).split(".").includes("midiRollConfig") || (command.nativeEditorVersion && JSON.stringify(patch).includes('"midiRollConfig"'));
  if (canReadMidiRolls || !result.patches?.some(privatePatch)) return result;
  result.patches = command.nativeEditorVersion
    ? result.patches.filter(patch=>!String(patch.path).split(".").includes("midiRollConfig")).map(stripManagedMidiRollConfig)
    : result.patches.filter(patch => !privatePatch(patch));
  if (!result.patches.length) return null;
  result.current = stripManagedMidiRollConfig(result.current);
  // Diagnostics can contain complete compared values of the private patch.
  result.diagnostics = undefined;
  result.error = result.error ? "Verifica le modifiche in attesa con l’admin." : "";
  return result;
}

function mergeManagedPendingPatch(previous, patch) {
  let value = structuredClone(previous.value);
  // Two editors can change separate fields of the same activities object.
  // Carry only the second editor's intent onto the already queued value.
  for (const path of managedActorCommandChangedPaths(patch.baseValue, patch.value)) {
    if (!path.length) { value = structuredClone(patch.value); continue; }
    if (!value || typeof value !== "object") value = /^\d+$/.test(path[0]) ? [] : {};
    let cursor = value;
    for (let index = 0; index < path.length - 1; index++) {
      const key = path[index];
      if (!cursor[key] || typeof cursor[key] !== "object") cursor[key] = /^\d+$/.test(path[index + 1]) ? [] : {};
      cursor = cursor[key];
    }
    const desired = path.reduce((entry, key) => entry?.[key], patch.value);
    if (desired === undefined) delete cursor[path.at(-1)];
    else cursor[path.at(-1)] = structuredClone(desired);
  }
  return { ...patch, value, baseValue: previous.baseValue };
}

async function enqueueNpcDropItems(env, ctx, campaignId, route, actor, user, records) {
  if (!records.length) return json({ ok: true, commands: [] });
  const { worldId, actorId } = route;
  const key = managedActorCommandQueueKey(campaignId, worldId);
  const queue = readManagedActorCommandQueue(await env.SIGILLO_KV.get(key), campaignId, worldId);
  if (queue.commands.some(command => command.actorId === actorId && command.status === "pending" && command.nativeSheetVersion)) {
    return json({ ok: false, error: "Attendi il completamento della modifica completa dell’NPC, poi riprova la conferma." }, 409);
  }
  const commands = [];
  const now = new Date().toISOString();
  let changed = false;
  for (const record of records) {
    const transferId = record.id;
    if (actor.definition?.items?.some(item => item.transferId === transferId)) continue;
    const prior = queue.commands.find(command => command.actorId === actorId && command.kind === "item.create" && command.target?.transferId === transferId);
    if (prior?.status === "pending" || prior?.status === "applied") {
      commands.push(prior);
      continue;
    }
    const description = String(record.summary || "").replace(/[&<>"']/g, char => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    })[char]);
    const rarity = ({ Comune: "common", "Non comune": "uncommon", Raro: "rare", "Molto raro": "veryRare", Leggendario: "legendary", Artefatto: "artifact" })[record.rarity] || "";
    const document = normalizeManagedCreateDocument({
      name: record.name, type: "loot", img: record.image, campaignItemId: record.id, transferId,
      system: { description: { value: "<p>" + description + "</p>" }, rarity, quantity: 1, type: { value: "material" } },
    }, "item.create");
    if (!document) return json({ ok: false, error: "Il materiale non può essere aggiunto all’inventario." }, 409);
    if (prior) queue.commands = queue.commands.filter(command => command.id !== prior.id);
    if (queue.commands.length >= 256) return json({ ok: false, error: "Coda Foundry piena. Riprova la conferma dopo la sincronizzazione." }, 429);
    const command = {
      id: crypto.randomUUID(), kind: "item.create", campaignId, worldId, actorId,
      foundryActorId: String(actor.foundryActorId || actor.actorId || actorId).slice(0, 96),
      baseRevision: Number(actor.revision || 0), status: "pending", document, patches: [],
      target: { transferId, itemId: "", effectId: "", clientId: "" },
      createdAt: now, updatedAt: now, createdBy: getAuthenticatedAccountId(user, env) || "editor",
    };
    queue.commands.push(command);
    commands.push(command);
    changed = true;
  }
  if (changed) {
    queue.version += 1;
    queue.updatedAt = now;
    await writeManagedActorCommandQueue(env, queue);
  }
  if (commands.length) scheduleFoundryLiveInvalidation(ctx, env, {
    campaignId, worldId, collections: ["managed-actors"], actorIds: [actorId],
    reason: "managed-actor-command:item.create", revision: queue.version,
  });
  return json({ ok: true, commands: commands.map(command => managedActorCommandForReader(command, false)) }, 202);
}

async function handleManagedActorCommandEnqueue(request, route, fallbackCampaignId, env, corsHeaders = {}, ctx = null, aiRequestId = '') {
  if (!env.SIGILLO_KV) return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
  let body;
  try {
    body = await request.json();
  } catch (_) {
    return json({ ok: false, error: "Invalid JSON body" }, 400, corsHeaders);
  }
  if (JSON.stringify(body || {}).length > 128 * 1024) return json({ ok: false, error: "Managed actor command too large" }, 413, corsHeaders);
  const campaignId = sanitizeCampaignId(body?.campaignId || body?.campaign || fallbackCampaignId);
  const actorRaw = await env.SIGILLO_KV.get(managedActorDocumentKey(campaignId, route.worldId, route.actorId));
  const actor = safeJsonParse(actorRaw);
  if (!actor) return json({ ok: false, error: "Managed actor not found" }, 404, corsHeaders);



  const authorization = await authorizeManagedActorStatsWrite(request, env, campaignId, corsHeaders, actor);
  if (authorization instanceof Response) return authorization;
  if (authorization.source !== "site") return json({ ok: false, error: "Managed actor commands must originate from the site" }, 400, corsHeaders);
  // This id comes only from a validated AI job through the internal callback.
  // Request body fields cannot opt a normal manual edit into this path.
  if (aiRequestId) {
    const queue = readManagedActorCommandQueue(await env.SIGILLO_KV.get(managedActorCommandQueueKey(campaignId,route.worldId)),campaignId,route.worldId);
    const duplicate = queue.commands.find(command => command.actorId === route.actorId && command.clientRequestId === aiRequestId);
    if (duplicate) return json({ok:true,queued:true,command:managedActorCommandForReader(duplicate,isAuthenticatedGlobalAdmin(authorization.user,env))},202,corsHeaders);
  }
  const midiConfigPath = "flags.khuzoe-automations.midiRollConfig";
  const midiPatches = Array.isArray(body?.patches) ? body.patches.filter(patch => String(patch?.path || "").trim() === midiConfigPath) : [];
  const midiPatch = midiPatches[0];
  const incomingPatch = Array.isArray(body?.patches) && body.patches.some(patch => MANAGED_INCOMING_ROLL_PATHS.has(String(patch?.path || "").trim()));
  if ((midiPatch || incomingPatch) && !isAuthenticatedGlobalAdmin(authorization.user, env)) {
    return json({ ok: false, error: "Solo l’admin può configurare le probabilità dei tiri." }, 403, corsHeaders);
  }
  const expectedRevision = Number(body?.expectedRevision);
  if (!Number.isFinite(expectedRevision) || expectedRevision !== Number(actor.revision || 0)) {
    return json({ ok: false, error: "Managed actor revision conflict", code: "VERSION_CONFLICT", currentRevision: actor.revision || 0 }, 409, corsHeaders);
  }

  const kind = String(body?.kind || "item.update").trim().toLowerCase();
  if (kind === "command.discard") {
    if (!authorization.isEditor) return json({ok:false,error:"Solo il DM o l’admin può scartare una richiesta."},403,corsHeaders);
    const id = String(body.commandId || "");
    if (!id || id.length > 96) return json({ok:false,error:"Richiesta non valida."},400,corsHeaders);
    const queue = readManagedActorCommandQueue(await env.SIGILLO_KV.get(managedActorCommandQueueKey(campaignId, route.worldId)), campaignId, route.worldId);
    const command = queue.commands.find(entry => entry.id === id && entry.actorId === route.actorId);
    if (command && !["failed", "conflict"].includes(command.status)) return json({ok:false,error:"Puoi scartare solo richieste fallite o in conflitto."},409,corsHeaders);
    if (command) {
      queue.commands = queue.commands.filter(entry => entry !== command);
      queue.version++; queue.updatedAt = new Date().toISOString();
      await writeManagedActorCommandQueue(env, queue);
      scheduleFoundryLiveInvalidation(ctx, env, {campaignId, worldId:route.worldId, collections:["managed-actors"], actorIds:[route.actorId], reason:"managed-command-discard", revision:queue.version});
    }
    return json({ok:true,discarded:true,commandId:id,queueVersion:queue.version},200,{...corsHeaders,"Cache-Control":"private, no-store"});
  }
  const allowedKinds = new Set(["actor.update", "item.update", "item.create", "item.delete", "effect.update", "effect.create", "effect.delete", "actor-link.inspect", "actor-link.apply", "actor-link.rollback", "actor-link.cancel"]);
  if (!allowedKinds.has(kind)) return json({ ok: false, error: "Unsupported managed actor command" }, 400, corsHeaders);

  const isActorLinkKind = kind.startsWith("actor-link.");
  if (isActorLinkKind && !authorization.isEditor) {
    return json({ ok: false, error: "Only a campaign DM or admin can change Link Actor Data" }, 403, corsHeaders);
  }
  const isUpdate = kind.endsWith(".update");
  const isCreate = kind.endsWith(".create");
  const isDelete = kind.endsWith(".delete");
  const isItemKind = kind.startsWith("item.");
  const isEffectKind = kind.startsWith("effect.");
  let document = isActorLinkKind
    ? normalizeManagedActorLinkCommandDocument(body?.document, kind)
    : (isCreate ? normalizeManagedCreateDocument(body?.document, kind) : null);
  let target = (kind === "actor.update" || isActorLinkKind) ? {} : normalizeManagedActorCommandTarget(body?.target);
  if (kind === "item.create" && document) {
    document.transferId ||= `item-${crypto.randomUUID()}`;
    target = { transferId: document.transferId, itemId: "", effectId: "", clientId: "" };
  }
  if (body.nativeAbilityVersion !== undefined) {
    if (body.nativeAbilityVersion !== 1 || kind !== "item.create" || !npcNativeSnapshotD1Enabled(env,campaignId)) return json({ok:false,error:"Creazione nativa non attiva per questa campagna."},400,corsHeaders);
    const native = safeJsonParse(await env.SIGILLO_KV.get(npcNativeSnapshotKey(campaignId,route.worldId,route.actorId)));
    if (native?.snapshot?.versions?.nativeAbilityCreate !== 1) return json({ok:false,error:"Ricarica Foundry con Wiki Sync aggiornato prima di creare la capacità."},409,corsHeaders);
    try {
      const input=body.document;
      if(!input||Object.keys(input).some(key=>!["name","type","system","effects","flags","img","transferId"].includes(key)))throw new Error("Documento della capacità non valido.");
      validateNativeAbilityItem({name:input.name,type:input.type,system:input.system,effects:input.effects,flags:input.flags});
      if(!document)throw new Error("Documento della capacità non valido.");
    } catch(error) {return json({ok:false,error:error.message},400,corsHeaders);}
  }
  if (kind === "effect.create" && document) {
    document.clientId ||= `effect-${crypto.randomUUID()}`;
    target = { transferId: "", itemId: "", effectId: "", clientId: document.clientId };
  }
  const binding = Array.isArray(body?.patches) && body.patches.find(p => isNpcLink(p?.path));
  const npcPlan = body?.npcLink===1 && body.patches?.[0]?.path==="flags.khuzoe-automations.composition";
  if (body?.npcLink!==undefined && (body.npcLink!==1 || !(binding || npcPlan)))
    return json({ok:false,code:"INVALID_PATCH",error:"Collegamento NPC non valido."},400,corsHeaders);
  let patches;
  if (binding || npcPlan) {
    if (!authorization.isEditor || aiRequestId || actor.actorType !== "npc" || !matchManagedActorCommandRoute(new URL(request.url).pathname))
      return json({ok:false,error:"Solo il DM può collegare un programma a un NPC."},403,corsHeaders);
    if (body.kind !== "item.update" || !Array.isArray(body.patches) || body.patches.length !== 1 ||
        (npcPlan ? !nativeEqual(body.patches[0].baseValue,{version:1,rules:[]}) : binding.baseValue !== null) ||
        !target?.itemId || target.itemId !== body.target.itemId || target.transferId !== (body.target.transferId ?? "") ||
        target.clientId || target.effectId || !Number.isInteger(body.expectedRevision))
      return json({ok:false,code:"INVALID_PATCH",error:"Seleziona un solo elemento dell’NPC senza automazioni."},400,corsHeaders);
    const meta = actor.definition?.editor?.automation;
    if (!npcPlan && (meta?.program !== 1 || !meta.sdk || meta.sdk !== binding.value?.sdk || body.npcLink===1 && meta.programRevision!==2))
      return json({ok:false,code:"NPC_PROGRAM_VERSION",error:"Aggiorna i moduli Khuzoe e sincronizza di nuovo la scheda."},409,corsHeaders);
    const items = Array.isArray(actor.definition.items) ? actor.definition.items : [];
    const rows = items.filter(row=>row?.itemId === target.itemId || (target.transferId && row?.transferId === target.transferId));
    const row = rows[0];
    if (rows.length !== 1 || row.itemId !== target.itemId || (row.transferId ?? "") !== target.transferId || !row.definition)
      return json({ok:false,code:"NPC_PROGRAM_TARGET",error:"La capacità non è più identificabile sulla scheda. Aggiornala prima di riprovare."},409,corsHeaders);
    const flags = row.definition.flags?.["khuzoe-automations"];
    if (flags?.program != null || flags?.profileSetup!=null || flags?.composition?.rules?.length || Object.keys(flags?.npcRules?.activities ?? {}).length ||
        row.definition.programManaged || (binding?.path!==NPC_PROFILE_PATH && row.definition.khuzoeProfile))
      return json({ok:false,code:"NPC_PROGRAM_EXISTS",error:"Questa capacità ha già automazioni. Controlla la scheda prima di procedere."},409,corsHeaders);
    if(npcPlan){
      const patch=normalizeManagedActorCommandPatch(body.patches[0],kind);
      if(!patch?.value?.rules?.length || !nativeEqual(patch.value,body.patches[0].value))
        return json({ok:false,code:"INVALID_PATCH",error:"Composizione non valida."},400,corsHeaders);
      patches=[patch];
    } else if (binding.path===NPC_PROFILE_PATH) {
      const info=row.definition.khuzoeProfile;
      const offer=info?.offer??(Array.isArray(info?.choices)?info.choices.find(c=>nativeEqual(c?.offer,binding.value))?.offer:null);
      if (meta.programRevision!==2 || info?.state!=="setup" || !offer || flags?.profileSetup!=null ||
          offer.version!==1 || !nativeEqual(offer,binding.value))
        return json({ok:false,code:"NPC_PROFILE_CHANGED",error:"Profilo cambiato. Sincronizza di nuovo la scheda."},409,corsHeaders);
    } else try {
      validateBinding(binding.value,row.definition.activities ?? {},{item:row,revision:meta.programRevision??1});
      checkManifest(binding.value.manifest);
    } catch (error) {
      return json({ok:false,code:"INVALID_PATCH",error:error.message},400,corsHeaders);
    }
    if(binding)patches = [{path:binding.path,baseValue:null,value:binding.value}];
  } else patches = isUpdate
    ? (Array.isArray(body?.patches) ? body.patches : []).slice(0, 64).map((patch) => normalizeManagedActorCommandPatch(patch, kind)).filter(Boolean)
    : [];
  if (isUpdate && (!Array.isArray(body?.patches) || patches.length !== body.patches.length)) {
    return json({ ok: false, error: "La richiesta contiene campi non modificabili o valori non validi. Nessuna modifica è stata accodata.", code: "INVALID_PATCH" }, 400, corsHeaders);
  }
  const plans = patches.filter(p => p.path === "flags.khuzoe-automations.composition");
  if (kind === "item.update" && target && !binding) {
    const activities = patches.find(p=>p.path==="system.activities");
    const preset = plans.length || patches.some(p=>p.path==="flags.khuzoe-automations.npcRules");
    if (activities || preset) for (const row of actor.definition?.items ?? []) {
      if (!(target.itemId && target.itemId === row.itemId) && !(target.transferId && target.transferId === row.transferId)) continue;
      const current = row.definition?.flags?.["khuzoe-automations"]?.program;
      if (current && (preset || (current.activity && row.definition.activities?.[current.activity]?.type !== activities.value?.[current.activity]?.type)))
        return json({ok:false,code:"NPC_PROGRAM_EXISTS",error:"L’attività è già usata da un programma Khuzoe."},409,corsHeaders);
    }
  }
  const hasPlan = document?.flags?.["khuzoe-automations"]?.composition !== undefined;
  if (hasPlan || plans.length) {
    if (actor.definition?.editor?.automation?.composition !== 1)
      return json({ok:false,error:"Risincronizza la scheda da un mondo con Khuzoe attivo."},409,corsHeaders);
    if (hasPlan && (kind!=="item.create" || document.campaignItemId))
      return json({ok:false,error:"Creazione non compatibile."},400,corsHeaders);
    const scope={catalog:[2,3,4].includes(actor.definition.editor.automation.catalog)?actor.definition.editor.automation.catalog:1,items:actor.definition.items??[]};
    if(hasPlan){
      try {validateKhuzoePlan(document.flags["khuzoe-automations"].composition,document.system?.activities??{},scope);}
      catch(error){return json({ok:false,error:error.message},400,corsHeaders);}
    }
    if (plans.length) {
      const row = (actor.definition?.items || []).find(entry =>
        (target?.itemId || target?.transferId) && (!target.itemId || entry.itemId === target.itemId) &&
        (!target.transferId || entry.transferId === target.transferId));
      if (!row || plans.length!==1 || kind!=="item.update" || !plans[0].baseValue)
        return json({ok:false,error:"Elemento o versione iniziale mancanti."},400,corsHeaders);
      try {validateKhuzoePlan(plans[0].value,patches.find(p=>p.path==="system.activities")?.value ?? row.definition?.activities ?? {},{...scope,except:row.itemId});}
      catch(error){return json({ok:false,error:error.message},400,corsHeaders);}
    }
  }
  if (midiPatch) {
    const item = (actor.definition?.items || []).find(entry =>
      (target?.itemId && entry.itemId === target.itemId) || (target?.transferId && entry.transferId === target.transferId));
    const activities = patches.find(patch => patch.path === "system.activities")?.value ?? item?.definition?.activities;
    if (midiPatches.length !== 1 || kind !== "item.update" || !item || !activities || !validManagedMidiRollConfig(midiPatch.value, activities)) {
      return json({ ok: false, error: "Configurazione tiri o attività non valida.", code: "INVALID_PATCH" }, 400, corsHeaders);
    }
  }
  if (kind === "actor.update" && !managedActorHasSharedRuntime(actor)) {
    patches = patches.filter((patch) => !isManagedActorInstanceRuntimePatch(patch.path));
  }
  if ((isUpdate && !patches.length) || ((isItemKind || isEffectKind) && !target) || (isCreate && !document) || (isActorLinkKind && !document) || (!isActorLinkKind && !isUpdate && !isCreate && !isDelete)) {
    return json({ ok: false, error: "Managed actor command has no valid target or payload" }, 400, corsHeaders);
  }

  const queueKey = managedActorCommandQueueKey(campaignId, route.worldId);
  const queue = readManagedActorCommandQueue(await env.SIGILLO_KV.get(queueKey), campaignId, route.worldId);
  if(queue.commands.some(command=>command.actorId===route.actorId&&command.status==='pending'&&command.nativeSheetVersion))return json({ok:false,error:'Attendi il completamento della modifica completa di questo NPC.'},409,corsHeaders);
  // Never merge a binding with a pending edit or erase a failed approval.
  if (isItemKind) {
    for (const previous of queue.commands) {
      if (previous.actorId !== route.actorId) continue;
      const prior = previous.patches?.find(p=>isNpcLink(p.path));
      const priorPlan=previous.patches?.find(p=>p.path==="flags.khuzoe-automations.composition");
      if (!binding && !prior && !plans.length && !priorPlan) continue;
      const other = previous.target ?? {};
      const sameItem = (target.itemId && (other.itemId === target.itemId || (other.type === "Item" && other.id === target.itemId))) ||
        (target.transferId && other.transferId === target.transferId);
      if (!sameItem && !((binding||npcPlan) && previous.kind.startsWith("actor-link.") && previous.status === "pending")) continue;
      if (npcPlan && priorPlan && previous.patches?.length===1 && nativeEqual(priorPlan.baseValue,plans[0].baseValue) &&
          previous.status==="pending" && previous.baseRevision===expectedRevision &&
          other.itemId===target.itemId && other.transferId===target.transferId && nativeEqual(priorPlan.value,plans[0].value))
        return json({ok:true,queued:true,campaignId,worldId:route.worldId,actorId:route.actorId,queueVersion:queue.version,
          command:managedActorCommandForReader(previous,false)},202,corsHeaders);
      if (binding && prior && prior.path===binding.path && previous.status === "pending" && previous.baseRevision === expectedRevision &&
          other.itemId === target.itemId && other.transferId === target.transferId && nativeEqual(prior.value,binding.value))
        return json({ok:true,queued:true,campaignId,worldId:route.worldId,actorId:route.actorId,queueVersion:queue.version,
          command:managedActorCommandForReader(previous,false)},202,corsHeaders);
      return json({ok:false,code:"NPC_PROGRAM_PENDING",error:"Ci sono modifiche da risolvere per questa capacità. Controlla la sincronizzazione con Foundry."},409,corsHeaders);
    }
  }
  const now = new Date().toISOString();
  if (kind === "actor-link.cancel") {
    const previousLength = queue.commands.length;
    queue.commands = queue.commands.filter((entry) => !(
      entry.actorId === route.actorId
      && (entry.id === document.inspectionId || entry.document?.inspectionId === document.inspectionId)
      && String(entry.kind || "").startsWith("actor-link.")
    ));
    if (queue.commands.length !== previousLength) {
      queue.version += 1;
      queue.updatedAt = now;
      await writeManagedActorCommandQueue(env, queue);
      scheduleFoundryLiveInvalidation(ctx, env, {
        campaignId,
        worldId: route.worldId,
        collections: ["managed-actors"],
        actorIds: [route.actorId],
        reason: "managed-actor-command:actor-link.cancel",
        revision: queue.version,
      });
    }
    return json({ ok: true, cancelled: true, campaignId, worldId: route.worldId, actorId: route.actorId, queueVersion: queue.version }, 200, { ...corsHeaders, "Cache-Control": "private, no-store" });
  }
  if (kind === "actor-link.inspect") {
    // A new inspection is authoritative for this Actor. Keeping an older review
    // or failed apply beside it makes the UI reuse an obsolete snapshot.
    queue.commands = queue.commands.filter((entry) => !(
      entry.actorId === route.actorId
      && String(entry.kind || "").startsWith("actor-link.")
    ));
  }
  if (kind === "actor-link.rollback") {
    // A rollback supersedes stale inspections and failed conversions for this
    // Actor, but remains an explicit Foundry command with its own ACK.
    queue.commands = queue.commands.filter((entry) => !(
      entry.actorId === route.actorId
      && String(entry.kind || "").startsWith("actor-link.")
    ));
  }
  if (kind === "actor-link.apply") {
    const inspection = queue.commands.find((entry) => entry.id === document.inspectionId && entry.actorId === route.actorId && entry.kind === "actor-link.inspect" && entry.status === "review");
    if (!inspection) return json({ ok: false, error: "Actor Link inspection is no longer available", code: "INSPECTION_MISSING" }, 409, corsHeaders);
    if (String(inspection.current?.snapshotHash || "") !== document.snapshotHash) {
      return json({ ok: false, error: "Actor Link inspection is outdated", code: "INSPECTION_STALE" }, 409, corsHeaders);
    }
  }
  const entityMatches = (command) => {
    if (command.nativeEditorVersion || command.nativeSheetVersion) return false;
    if (command.actorId !== route.actorId) return false;
    if (kind === "actor.update") return command.kind === "actor.update";
    if (isActorLinkKind) return String(command.kind || "") === kind;
    if (isItemKind && !String(command.kind || "").startsWith("item.")) return false;
    if (isEffectKind && !String(command.kind || "").startsWith("effect.")) return false;
    if (target.transferId) return command.target?.transferId === target.transferId;
    if (target.itemId) return command.target?.itemId === target.itemId;
    if (target.effectId) return command.target?.effectId === target.effectId;
    return Boolean(target.clientId && command.target?.clientId === target.clientId);
  };
  const sameTarget = (command) => command.kind === kind && entityMatches(command);
  const pendingIndex = queue.commands.findIndex((command) => command.status === "pending" && sameTarget(command));
  let command;
  if (pendingIndex >= 0) {
    const previous = queue.commands[pendingIndex];
    if (isUpdate) {
      const byPath = new Map((Array.isArray(previous.patches) ? previous.patches : []).map((patch) => [patch.path, patch]));
      for (const patch of patches) {
        const existingPatch = byPath.get(patch.path);
        byPath.set(patch.path, existingPatch ? mergeManagedPendingPatch(existingPatch, patch) : patch);
      }
      // An older GM fetch may still be applying the previous payload. Its ACK
      // must never remove or mark a newer edit as completed.
      command = { ...previous, id: crypto.randomUUID(), patches: Array.from(byPath.values()), updatedAt: now };
      queue.commands[pendingIndex] = command;
    } else command = previous;
  } else {
    const commands = queue.commands.filter((entry) => {
      if (sameTarget(entry) && ["conflict", "failed"].includes(entry.status)) return false;
      if (isDelete && entry.status === "pending" && entityMatches(entry)) return false;
      return true;
    });
    if (commands.length >= 256) return json({ ok: false, error: "Managed actor command queue is full" }, 429, corsHeaders);
    command = {
      id: crypto.randomUUID(),
      kind,
      ...(aiRequestId ? {clientRequestId:aiRequestId} : {}),
      ...(body.nativeAbilityVersion===1?{nativeAbilityVersion:1}:{}),
      ...(body.npcLink===1?{npcLink:1}:{}),
      campaignId,
      worldId: route.worldId,
      actorId: route.actorId,
      foundryActorId: String(actor.foundryActorId || actor.actorId || route.actorId).slice(0, 96),
      baseRevision: Number(actor.revision || 0),
      target,
      patches,
      ...(document ? { document } : {}),
      status: "pending",
      createdAt: now,
      updatedAt: now,
      createdBy: getAuthenticatedAccountId(authorization.user, env) || "editor",
    };
    queue.commands = [...commands, command];
  }  queue.version += 1;
  queue.updatedAt = now;
  await writeManagedActorCommandQueue(env, queue);
  scheduleFoundryLiveInvalidation(ctx, env, {
    campaignId,
    worldId: route.worldId,
    collections: ["managed-actors"],
    actorIds: [route.actorId],
    reason: `managed-actor-command:${kind}`,
    revision: queue.version,
  });
  return json({ ok: true, queued: true, campaignId, worldId: route.worldId, actorId: route.actorId, queueVersion: queue.version, command: managedActorCommandForReader(command, isAuthenticatedGlobalAdmin(authorization.user, env)) }, 202, { ...corsHeaders, "Cache-Control": "private, no-store" });
}


async function managedActorCreateNameConflict(env, campaignId, targetWorldId, name, { queue, clientId, legacyCharacterId } = {}) {
  const worldId = sanitizeManagedActorId(targetWorldId);
  const normalize = value => String(value || "").trim().normalize("NFKC").toLowerCase();
  const key = normalize(name);
  const [index, rawQueue] = await Promise.all([
    env.SIGILLO_KV.get(managedActorIndexKey(campaignId)),
    queue ? null : env.SIGILLO_KV.get(managedActorCreateRequestQueueKey(campaignId)),
  ]);
  if ((safeJsonParse(index)?.data || []).some(actor => actor.worldId === worldId && normalize(actor.name) === key)) {
    return "Esiste già una scheda con questo nome nel mondo scelto. Scegli un nome distinto, per esempio aggiungendo la forma.";
  }
  const requests = queue || readManagedActorCreateRequestQueue(rawQueue, campaignId);
  const reserved = requests.requests.some(entry => (!entry.targetWorldId || entry.targetWorldId === worldId)
    && !(clientId && entry.clientId === clientId) && !(legacyCharacterId && entry.legacyCharacterId === legacyCharacterId)
    && normalize(entry.document?.name) === key);
  return reserved ? "Una richiesta di creazione usa già questo nome nel mondo scelto. Scegli un nome distinto." : "";
}

async function handleManagedActorCreateRequestEnqueue(request, fallbackCampaignId, env, corsHeaders = {}, ctx = null, { creationRequestId, renameRequestId, includePoses } = {}) {
  if (!env.SIGILLO_KV) return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
  let body;
  try {
    body = await request.json();
  } catch (_) {
    return json({ ok: false, error: "Invalid JSON body" }, 400, corsHeaders);
  }
  if (JSON.stringify(body || {}).length > 128 * 1024) return json({ ok: false, error: "Managed actor create request too large" }, 413, corsHeaders);

  const campaignId = sanitizeCampaignId(body?.campaignId || body?.campaign || fallbackCampaignId);
  const user = await requireUser(request, env, corsHeaders);
  if (user instanceof Response) return user;
  if (!await isAuthenticatedCampaignContentEditor(user, env, campaignId)) {
    return json({ ok: false, error: "Only a campaign editor can create Foundry actors" }, 403, corsHeaders);
  }

  if (renameRequestId) {
    const queue = readManagedActorCreateRequestQueue(await env.SIGILLO_KV.get(managedActorCreateRequestQueueKey(campaignId)), campaignId);
    const entry = queue.requests.find(request => request.id === renameRequestId);
    if (!entry || entry.legacyCharacterId || entry.status !== "conflict" || !entry.current?.actorIds?.length || entry.document.name !== body.previousName) {
      return json({ ok: false, error: "La richiesta è cambiata. Aggiorna l’elenco degli NPC." }, 409, corsHeaders);
    }
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name || name.length > 180 || name.normalize("NFKC").toLowerCase() === entry.document.name.trim().normalize("NFKC").toLowerCase()) {
      return json({ ok: false, error: "Scegli un nome diverso, lungo al massimo 180 caratteri." }, 400, corsHeaders);
    }
    const conflict = await managedActorCreateNameConflict(env, campaignId, entry.targetWorldId, name, { queue, clientId: entry.clientId });
    if (conflict) return json({ ok: false, code: "NPC_NAME_TAKEN", error: conflict }, 409, corsHeaders);
    entry.document.name = name;
    if (entry.profile) entry.profile.name = name;
    entry.status = "pending";
    entry.error = "";
    delete entry.current;
    return saveManagedActorCreateRequest(env, ctx, queue, entry, corsHeaders);
  }

  const legacyCharacterId = sanitizeAssetId(body?.legacyCharacterId || body?.characterId || "");
  const clientId = sanitizeAssetId(body?.clientId || body?.requestId || "") || sanitizeAssetId(crypto.randomUUID());
  const targetWorldId = sanitizeManagedActorId(body?.targetWorldId || body?.worldId || "");
  let legacy = null;
  if (legacyCharacterId) {
    const charactersDocument = await readDataCollectionDocument("characters", campaignId, env);
    legacy = Array.isArray(charactersDocument?.data)
      ? charactersDocument.data.find((entry) => sanitizeAssetId(entry?.id || entry?.name || "") === legacyCharacterId)
      : null;
    if (!legacy) return json({ ok: false, error: "NPC profile not found" }, 404, corsHeaders);
    if (String(legacy.type || "npc").trim().toLowerCase() !== "npc") {
      return json({ ok: false, error: "Only NPC profiles can create a Foundry NPC" }, 400, corsHeaders);
    }
    const linked = safeJsonParse(await env.SIGILLO_KV.get(managedActorProfileLinkKey(campaignId, legacyCharacterId)));
    if (linked?.worldId && linked?.actorId) {
      return json({ ok: true, alreadyLinked: true, campaignId, legacyCharacterId, actor: linked }, 200, { ...corsHeaders, "Cache-Control": "private, no-store" });
    }
  } else if (!targetWorldId) {
    return json({ ok: false, error: "Scegli il mondo Foundry in cui creare l'NPC" }, 400, corsHeaders);
  }

  const document = normalizeManagedActorCreateRequestDocument(body?.document || {}, legacy);
  if (!document.name) return json({ ok: false, error: "Missing NPC name" }, 400, corsHeaders);
  const profile = legacy ? null : normalizeManagedActorCreateRequestProfile(body?.profile || {}, document);
  if (profile && creationRequestId && includePoses) profile.poseDraftId = creationRequestId;
  const queue = readManagedActorCreateRequestQueue(
    await env.SIGILLO_KV.get(managedActorCreateRequestQueueKey(campaignId)),
    campaignId,
  );
  const now = new Date().toISOString();
  const existingIndex = queue.requests.findIndex((entry) => (
    (legacyCharacterId && entry.legacyCharacterId === legacyCharacterId)
    || (!legacyCharacterId && entry.clientId === clientId)
  ));
  // A delivery can be retried while Foundry is already publishing the new Actor.
  const existing = queue.requests[existingIndex];
  if (existing?.status === "pending" && existing.targetWorldId === targetWorldId
      && JSON.stringify(existing.document) === JSON.stringify(document) && JSON.stringify(existing.profile || null) === JSON.stringify(profile)) {
    return json({ ok: true, queued: true, campaignId, queueVersion: queue.version, request: publicManagedActorCreateRequest(existing) }, 202, { ...corsHeaders, "Cache-Control": "private, no-store" });
  }
  if (targetWorldId) {
    const conflict = await managedActorCreateNameConflict(env, campaignId, targetWorldId, document.name, { queue, clientId, legacyCharacterId });
    if (conflict) return json({ ok: false, code: "NPC_NAME_TAKEN", error: conflict }, 409, corsHeaders);
  }
  let createRequest;
  if (existingIndex >= 0) {
    const previous = queue.requests[existingIndex];
    createRequest = { ...previous, clientId, targetWorldId, legacyCharacterId, document, ...(profile ? { profile } : {}), status: "pending", error: "", current: undefined, updatedAt: now };
    queue.requests[existingIndex] = createRequest;
  } else {
    if (queue.requests.length >= 128) return json({ ok: false, error: "Managed actor create queue is full" }, 429, corsHeaders);
    createRequest = {
      id: creationRequestId || crypto.randomUUID(),
      kind: "actor.create",
      campaignId,
      clientId,
      targetWorldId,
      legacyCharacterId,
      document,
      ...(profile ? { profile } : {}),
      status: "pending",
      createdAt: now,
      updatedAt: now,
      createdBy: getAuthenticatedAccountId(user, env) || "editor",
    };
    queue.requests.push(createRequest);
  }
  return saveManagedActorCreateRequest(env, ctx, queue, createRequest, corsHeaders);
}

async function saveManagedActorCreateRequest(env, ctx, queue, createRequest, corsHeaders) {
  const { campaignId, targetWorldId } = createRequest;
  queue.version += 1;
  createRequest.updatedAt = new Date().toISOString();
  queue.updatedAt = createRequest.updatedAt;
  await writeManagedActorCreateRequestQueue(env, queue);
  scheduleFoundryLiveInvalidation(ctx, env, {
    campaignId,
    ...(targetWorldId ? { worldId: targetWorldId } : {}),
    collections: ["managed-actors"],
    reason: "managed-actor-create",
    revision: queue.version,
  });
  return json({ ok: true, queued: true, campaignId, queueVersion: queue.version, request: publicManagedActorCreateRequest(createRequest) }, 202, { ...corsHeaders, "Cache-Control": "private, no-store" });
}
async function handleManagedActorCommandList(request, route, campaignId, env, corsHeaders = {}) {
  if (!env.SIGILLO_KV) return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
  if (!isFoundrySyncSecretAuthorized(request, env)) return json({ ok: false, error: "Forbidden" }, 403, corsHeaders);
  if (managedActorWritesPaused(env, campaignId)) return json({ ok: false, code: "MANAGED_ACTOR_WRITES_PAUSED",
    error: "Coda NPC temporaneamente sospesa per la migrazione." }, 503, { ...corsHeaders, "Retry-After": "60", "Cache-Control": "no-store" });
  const [commandRaw, createRaw] = await Promise.all([
    env.SIGILLO_KV.get(managedActorCommandQueueKey(campaignId, route.worldId)),
    env.SIGILLO_KV.get(managedActorCreateRequestQueueKey(campaignId)),
  ]);
  const queue = readManagedActorCommandQueue(commandRaw, campaignId, route.worldId);
  const createQueue = readManagedActorCreateRequestQueue(createRaw, campaignId);
  const commands = queue.commands.filter((command) => command.status === "pending").map(publicManagedActorCommand);
  const createRequests = createQueue.requests.filter((entry) => entry.status === "pending" && (!entry.targetWorldId || entry.targetWorldId === route.worldId)).map(publicManagedActorCreateRequest);
  return json({ ok: true, campaignId, worldId: route.worldId, version: queue.version, createVersion: createQueue.version, commands, createRequests }, 200, { ...corsHeaders, "Cache-Control": "private, no-store" });
}

async function handleManagedActorCommandAck(request, route, fallbackCampaignId, env, corsHeaders = {}, ctx = null) {
  if (!env.SIGILLO_KV) return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
  if (!isFoundrySyncSecretAuthorized(request, env)) return json({ ok: false, error: "Forbidden" }, 403, corsHeaders);
  let body;
  try {
    body = await request.json();
  } catch (_) {
    return json({ ok: false, error: "Invalid JSON body" }, 400, corsHeaders);
  }
  const campaignId = sanitizeCampaignId(body?.campaignId || body?.campaign || fallbackCampaignId);
  const [commandRaw, createRaw] = await Promise.all([
    env.SIGILLO_KV.get(managedActorCommandQueueKey(campaignId, route.worldId)),
    env.SIGILLO_KV.get(managedActorCreateRequestQueueKey(campaignId)),
  ]);
  const queue = readManagedActorCommandQueue(commandRaw, campaignId, route.worldId);
  const createQueue = readManagedActorCreateRequestQueue(createRaw, campaignId);
  const results = new Map((Array.isArray(body?.results) ? body.results : []).slice(0, 256).map((result) => [String(result?.id || ""), result]));
  const createResults = new Map((Array.isArray(body?.createResults) ? body.createResults : []).slice(0, 128).map((result) => [String(result?.id || ""), result]));
  if (!results.size && !createResults.size) return json({ ok: false, error: "Missing command results" }, 400, corsHeaders);

  const now = new Date().toISOString();
  const affectedActorIds = Array.from(new Set(queue.commands.filter((command) => results.has(command.id)).map((command) => command.actorId).filter(Boolean)));
  const completedInspections = new Set(queue.commands.flatMap((command) => {
    const result = results.get(command.id);
    return command.kind === "actor-link.apply" && String(result?.status || "").toLowerCase() === "applied" && command.document?.inspectionId
      ? [String(command.document.inspectionId)]
      : [];
  }));
  const refreshedInspections = new Map(queue.commands.flatMap((command) => {
    const result = results.get(command.id);
    const status = String(result?.status || "").toLowerCase();
    if (command.kind !== "actor-link.apply" || !["conflict", "failed"].includes(status) || !command.document?.inspectionId) return [];
    const current = normalizeManagedActorLinkReview(result.current);
    return current ? [[String(command.document.inspectionId), current]] : [];
  }));
  let changed = false;
  queue.commands = queue.commands.flatMap((command) => {
    if (completedInspections.has(String(command.id || ""))) {
      changed = true;
      return [];
    }
    const refreshedInspection = refreshedInspections.get(String(command.id || ""));
    if (command.kind === "actor-link.inspect" && refreshedInspection) {
      changed = true;
      return [{ ...command, status: "review", error: "", current: refreshedInspection, updatedAt: now }];
    }
    const result = results.get(command.id);
    if (!result) return [command];
    const status = String(result.status || "").toLowerCase();
    if (status === "review" && command.kind === "actor-link.inspect") {
      const current = normalizeManagedActorLinkReview(result.current);
      changed = true;
      return current
        ? [{ ...command, status: "review", error: "", current, updatedAt: now }]
        : [{ ...command, status: "failed", error: "Foundry ha restituito un inventario istanze non valido", updatedAt: now }];
    }
    if (status === "applied") {
      changed = true;
      return [];
    }
    if (["conflict", "failed"].includes(status)) {
      changed = true;
      const current = command.kind === "actor-link.apply" ? normalizeManagedActorLinkReview(result.current) : (result.current && typeof result.current === "object" ? result.current : undefined);
      const diagnostics = command.kind === "actor-link.apply"
        ? normalizeManagedActorLinkDiagnostics(result.diagnostics)
        : [];
      return [{ ...command, status, error: String(result.error || result.message || status).slice(0, 800), current, diagnostics, updatedAt: now }];
    }
    return [command];
  });

  let createChanged = false;
  const appliedCreateDrafts = [];
  createQueue.requests = createQueue.requests.flatMap((entry) => {
    const result = createResults.get(entry.id);
    if (!result) return [entry];
    const status = String(result.status || "").toLowerCase();
    if (status === "applied") {
      createChanged = true;
      if (entry.clientId) appliedCreateDrafts.push(entry.clientId);
      return [];
    }
    if (["conflict", "failed"].includes(status)) {
      createChanged = true;
      return [{ ...entry, status, error: String(result.error || result.message || status).slice(0, 800), current: result.current && typeof result.current === "object" ? result.current : undefined, updatedAt: now }];
    }
    return [entry];
  });

  if (changed) {
    queue.version += 1;
    queue.updatedAt = now;
    await writeManagedActorCommandQueue(env, queue);
    scheduleFoundryLiveInvalidation(ctx, env, {
      campaignId,
      worldId: route.worldId,
      collections: ["managed-actors"],
      actorIds: affectedActorIds,
      reason: "managed-actor-command-ack",
      revision: queue.version,
    });
  }
  if (createChanged) {
    createQueue.version += 1;
    createQueue.updatedAt = now;
    await writeManagedActorCreateRequestQueue(env, createQueue);
    if (env.MEDIA_BUCKET && appliedCreateDrafts.length) {
      await Promise.all(appliedCreateDrafts.map((clientId) => cleanupManagedActorCreateDraftMedia(env, campaignId, clientId)));
    }
  }
  env.MANAGED_ACTOR_TRANSACTION?.recordAcknowledgements(campaignId, route.worldId, body);
  return json({
    ok: true,
    campaignId,
    worldId: route.worldId,
    acknowledged: changed,
    createAcknowledged: createChanged,
    queueVersion: queue.version,
    createQueueVersion: createQueue.version,
  }, 200, { ...corsHeaders, "Cache-Control": "private, no-store" });
}

function normalizeManagedActorPresentation(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const result = {};
  const finiteOr = (candidate, fallback) => Number.isFinite(Number(candidate)) ? Number(candidate) : fallback;
  if (["x", "y", "scale"].some((key) => Object.prototype.hasOwnProperty.call(value, key))) {
    result.x = Math.max(0, Math.min(100, finiteOr(value.x, 50)));
    result.y = Math.max(0, Math.min(100, finiteOr(value.y, 50)));
    result.scale = Math.max(.5, Math.min(3, finiteOr(value.scale, 1)));
  }
  const circle = value.frameCircle;
  if (circle && typeof circle === "object" && !Array.isArray(circle)) {
    const x = Number(circle.x);
    const y = Number(circle.y);
    const radius = Number(circle.radius);
    if ([x, y, radius].every(Number.isFinite)) {
      result.frameCircle = {
        x: Math.max(0, Math.min(1, x)),
        y: Math.max(0, Math.min(1, y)),
        radius: Math.max(.03, Math.min(.5, radius)),
      };
    }
  }
  return Object.keys(result).length ? result : undefined;
}

function normalizeManagedActorMediaSlot(slot) {
  if (!slot || typeof slot !== "object" || Array.isArray(slot)) return null;
  const path = normalizeGeneratedAvatarPath(slot.path || slot.src);
  if (!path) return null;
  return {
    path,
    revision: Math.max(1, Math.floor(Number(slot.revision) || 1)),
    hash: String(slot.hash || "").slice(0, 160),
    source: String(slot.source || "foundry").slice(0, 24),
    presentation: normalizeManagedActorPresentation(slot.presentation),
  };
}

function preserveManagedActorFrameCircleForSameMedia(slot, previousSlot) {
  if (!slot || !previousSlot || slot.path !== previousSlot.path) return slot;
  if (Number(slot.revision || 1) !== Number(previousSlot.revision || 1)) return slot;
  const nextHash = String(slot.hash || "");
  const previousHash = String(previousSlot.hash || "");
  if (nextHash && previousHash && nextHash !== previousHash) return slot;
  const previousCircle = normalizeManagedActorPresentation(previousSlot.presentation)?.frameCircle;
  const nextPresentation = normalizeManagedActorPresentation(slot.presentation);
  if (!previousCircle || nextPresentation?.frameCircle) return slot;
  return {
    ...slot,
    presentation: {
      ...(nextPresentation || {}),
      frameCircle: previousCircle,
    },
  };
}

function normalizeManagedActorFoundryBaseMediaSlot(submittedSlot, existingSlot, allowFoundryWrite = false) {
  const incoming = normalizeManagedActorMediaSlot(submittedSlot);
  if (existingSlot?.source === "site") {
    // Foundry echoes media received from the site during the next document sync.
    // The same path is an acknowledgement, not a new Foundry-owned image.
    if (!incoming || incoming.path === existingSlot.path) return existingSlot;
    // A different path may replace site media only when the module reports an
    // explicit avatar/token edit. Unrelated Actor syncs cannot reclaim media.
    if (!allowFoundryWrite) return existingSlot;
  }
  return preserveManagedActorFrameCircleForSameMedia(incoming, existingSlot)
    || existingSlot
    || null;
}

function normalizeManagedActorMedia(media, existingMedia = {}, source = "foundry", variantOptions = {}) {
  const submitted = media && typeof media === "object" && !Array.isArray(media) ? media : {};
  const mediaWriteTargets = new Set((Array.isArray(variantOptions.mediaWriteTargets) ? variantOptions.mediaWriteTargets : [])
    .map((target) => String(target || "").trim().toLowerCase())
    .filter((target) => target === "avatar" || target === "token"));
  const variants = Array.isArray(submitted.variants)
    ? submitted.variants.slice(0, 128).map((variant) => {
      if (!variant || typeof variant !== "object") return null;
      const normalized = normalizeManagedActorMediaSlot(variant);
      if (!normalized) return null;
      return {
        ...normalized,
        id: sanitizeAssetId(variant.id),
        name: String(variant.name || "Variante").trim().slice(0, 160),
        width: Math.max(0.5, Math.min(12, Number(variant.width) || 1)),
        height: Math.max(0.5, Math.min(12, Number(variant.height) || Number(variant.width) || 1)),
      };
    }).filter((variant) => variant?.id)
    : [];
  const mode = ["replace", "merge"].includes(variantOptions.mode) ? variantOptions.mode : "preserve";
  const existingVariants = Array.isArray(existingMedia.variants) ? existingMedia.variants : [];
  let canonicalVariants = existingVariants;
  if (mode === "replace") {
    canonicalVariants = variants;
  } else if (mode === "merge") {
    const upsertIds = new Set((Array.isArray(variantOptions.upsertIds) ? variantOptions.upsertIds : []).map(sanitizeAssetId).filter(Boolean));
    const removedIds = new Set((Array.isArray(variantOptions.removedIds) ? variantOptions.removedIds : []).map(sanitizeAssetId).filter(Boolean));
    const byId = new Map(existingVariants.filter((variant) => variant?.id && !removedIds.has(variant.id)).map((variant) => [variant.id, variant]));
    for (const variant of variants) {
      if (upsertIds.has(variant.id)) byId.set(variant.id, variant);
    }
    canonicalVariants = Array.from(byId.values()).slice(0, 128);
  }
  const hasAvatar = Object.prototype.hasOwnProperty.call(submitted, "avatar");
  const hasToken = Object.prototype.hasOwnProperty.call(submitted, "token");
  const hasIdle = Object.prototype.hasOwnProperty.call(submitted, "idle");
  const hasHover = Object.prototype.hasOwnProperty.call(submitted, "hover");
  return {
    avatar: source === "foundry"
      ? normalizeManagedActorFoundryBaseMediaSlot(submitted.avatar, existingMedia.avatar, mediaWriteTargets.has("avatar"))
      : (hasAvatar ? (normalizeManagedActorMediaSlot(submitted.avatar) || existingMedia.avatar || null) : (existingMedia.avatar || null)),
    token: source === "foundry"
      ? normalizeManagedActorFoundryBaseMediaSlot(submitted.token, existingMedia.token, mediaWriteTargets.has("token"))
      : (hasToken ? (normalizeManagedActorMediaSlot(submitted.token) || existingMedia.token || null) : (existingMedia.token || null)),
    idle: source === "site" ? (hasIdle ? normalizeManagedActorMediaSlot(submitted.idle) : (existingMedia.idle || null)) : (existingMedia.idle || null),
    hover: source === "site" ? (hasHover ? normalizeManagedActorMediaSlot(submitted.hover) : (existingMedia.hover || null)) : (existingMedia.hover || null),
    card: source === "site" && Object.hasOwn(submitted, "card") ? normalizeManagedActorMediaSlot(submitted.card) : (existingMedia.card || null),
    variants: canonicalVariants,
  };
}

async function preserveExistingMediaWhenFoundryObjectIsMissing(next, existing, source, env, campaignId, route, mediaWriteTargets = []) {
  if (source !== "foundry" || !env.MEDIA_BUCKET) return [];
  const actorPrefix = `campaigns/${campaignId}/managed-actors/${route.worldId}/${route.actorId}/`;
  const explicitTargets = new Set((Array.isArray(mediaWriteTargets) ? mediaWriteTargets : [])
    .map((slot) => String(slot || "").trim().toLowerCase())
    .filter((slot) => slot === "avatar" || slot === "token"));
  const ignored = [];
  for (const slot of ["avatar", "token"]) {
    const candidate = next?.media?.[slot] || null;
    const previous = existing?.media?.[slot] || null;
    if (!candidate?.path || (candidate.path === previous?.path && !explicitTargets.has(slot))) continue;
    const key = extractMediaKeyFromValue(candidate.path);
    if (!key || !key.startsWith(actorPrefix)) continue;
    const object = await env.MEDIA_BUCKET.head(key);
    if (object) continue;
    next.media[slot] = previous;
    ignored.push({ slot, path: candidate.path, reason: "missing-r2-object" });
  }
  return ignored;
}

function managedRuntimeNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function normalizeManagedActorRuntime(input = {}) {
  const runtime = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const hp = runtime.hp && typeof runtime.hp === "object" ? runtime.hp : {};
  const xp = runtime.xp && typeof runtime.xp === "object" ? runtime.xp : {};
  const weight = runtime.weight && typeof runtime.weight === "object" ? runtime.weight : {};
  const death = runtime.death && typeof runtime.death === "object" ? runtime.death : {};
  const resources = Object.fromEntries(Object.entries(runtime.resources && typeof runtime.resources === "object" ? runtime.resources : {})
    .slice(0, 32)
    .map(([key, value]) => [sanitizeAssetId(key), {
      value: managedRuntimeNumber(value?.value),
      max: managedRuntimeNumber(value?.max),
    }])
    .filter(([key]) => key));
  const spellSlots = Object.fromEntries(Object.entries(runtime.spellSlots && typeof runtime.spellSlots === "object" ? runtime.spellSlots : {})
    .filter(([key]) => key === "pact" || /^spell\d+$/.test(key))
    .slice(0, 12)
    .map(([key, value]) => [key, {
      value: managedRuntimeNumber(value?.value),
      spent: managedRuntimeNumber(value?.spent),
      max: managedRuntimeNumber(value?.max),
    }]));
  return {
    hp: {
      value: managedRuntimeNumber(hp.value),
      temp: managedRuntimeNumber(hp.temp),
      max: managedRuntimeNumber(hp.max),
      tempmax: managedRuntimeNumber(hp.tempmax),
    },
    inspiration: typeof runtime.inspiration === "boolean" ? runtime.inspiration : null,
    xp: {
      value: managedRuntimeNumber(xp.value),
      max: managedRuntimeNumber(xp.max),
    },
    weight: {
      value: managedRuntimeNumber(weight.value),
      max: managedRuntimeNumber(weight.max),
      pct: managedRuntimeNumber(weight.pct),
      encumbered: typeof weight.encumbered === "boolean" ? weight.encumbered : null,
    },
    death: {
      success: managedRuntimeNumber(death.success),
      failure: managedRuntimeNumber(death.failure),
    },
    resources,
    spellSlots,
  };
}

function mergeManagedActorRuntime(base = {}, overlay = {}) {
  return {
    ...base,
    ...overlay,
    hp: { ...(base.hp || {}), ...(overlay.hp || {}) },
    death: { ...(base.death || {}), ...(overlay.death || {}) },
    resources: { ...(base.resources || {}), ...(overlay.resources || {}) },
    spellSlots: { ...(base.spellSlots || {}), ...(overlay.spellSlots || {}) },
  };
}
function normalizeManagedActorRuntimePolicy(actorType, definition = {}, existing = null, requestedPolicy = "") {
  const type = String(actorType || "").trim().toLowerCase();
  const directActorLink = definition?.prototypeToken?.actorLink;
  const previousActorLink = existing?.definition?.prototypeToken?.actorLink;
  const actorLink = typeof directActorLink === "boolean"
    ? directActorLink
    : (typeof previousActorLink === "boolean" ? previousActorLink : null);
  const explicitPolicy = ["shared", "per-instance"].includes(String(requestedPolicy || "").trim().toLowerCase())
    ? String(requestedPolicy).trim().toLowerCase()
    : "";
  const perInstance = type === "npc"
    && (typeof actorLink === "boolean" ? actorLink === false : explicitPolicy === "per-instance");
  return {
    actorLink,
    runtimePolicy: perInstance ? "per-instance" : "shared",
    entityKind: perInstance ? "creature" : "person",
  };
}

function managedActorHasSharedRuntime(actor) {
  if (!actor || typeof actor !== "object") return true;
  const type = String(actor.actorType || "").trim().toLowerCase();
  const actorLink = actor?.definition?.prototypeToken?.actorLink;
  if (type === "npc" && typeof actorLink === "boolean") return actorLink;
  const explicitPolicy = String(actor.runtimePolicy || "").trim().toLowerCase();
  if (explicitPolicy === "per-instance") return false;
  if (explicitPolicy === "shared") return true;
  return true;
}
function normalizeManagedActorDocument(input, existing, campaignId, route, source) {
  const now = new Date().toISOString();
  const writeScopes = new Set((Array.isArray(input.writeScopes) ? input.writeScopes : []).map((scope) => String(scope || "").trim().toLowerCase()).filter((scope) => ["content", "media"].includes(scope)));
  const foundryWritesContent = source === "foundry" && (!existing || writeScopes.size === 0 || writeScopes.has("content"));
  const requestedVariantMode = String(input.variantSyncMode || "").toLowerCase();
  const variantMode = !existing
    ? "replace"
    : ["replace", "merge"].includes(requestedVariantMode)
      ? requestedVariantMode
      : (input.variantSync === true ? "replace" : "preserve");
  const ownerAccountIds = Array.from(new Set(
    (Array.isArray(input.ownerAccountIds) ? input.ownerAccountIds : [])
      .map(sanitizeAccountId)
      .filter(Boolean)
  )).slice(0, 16);
  const actorType = String(foundryWritesContent ? (input.actorType || input.type || existing?.actorType || "npc") : (existing?.actorType || "npc")).trim().slice(0, 48);
  const relationshipIsCanonical = Boolean(existing && Number(existing.relationshipRevision || 0) > 0);
  const relationshipOwnerCharacterId = sanitizeAssetId(relationshipIsCanonical
    ? (existing?.ownerCharacterId || "")
    : (foundryWritesContent ? (input.ownerCharacterId || existing?.ownerCharacterId || "") : (existing?.ownerCharacterId || "")));
  const relationshipAccounts = relationshipIsCanonical ? (existing?.ownerAccountIds || []) : (foundryWritesContent ? ownerAccountIds : (existing?.ownerAccountIds || ownerAccountIds));
  const requestedVisibility = input.visibility && typeof input.visibility === "object" ? input.visibility : {};
  const existingVisibility = existing?.visibility && typeof existing.visibility === "object" ? existing.visibility : null;
  const visibility = source === "site" || !existingVisibility
    ? {
      state: managedActorVisibilityState(requestedVisibility),
      published: requestedVisibility.published === true || managedActorVisibilityState(requestedVisibility) === "public",
    }
    : existingVisibility;
  const definition = foundryWritesContent && input.definition && typeof input.definition === "object"
    ? input.definition
    : (existing?.definition || {});
  const requestedRuntimePolicy = foundryWritesContent ? input.runtimePolicy : existing?.runtimePolicy;
  const tokenState = normalizeManagedActorRuntimePolicy(actorType, definition, existing, requestedRuntimePolicy);
  const submittedRuntime = foundryWritesContent && input.runtime && typeof input.runtime === "object"
    ? input.runtime
    : (existing?.runtime || {});
  let site = source === "site" && input.site && typeof input.site === "object" ? input.site : (existing?.site || {});
  for (const historyKey of ["avatarHistory", "tokenHistory", "idleHistory", "hoverHistory"]) if (Array.isArray(existing?.site?.[historyKey])) {
    // An editor opened before generation must not remove retained artwork.
    const history = new Map([...existing.site[historyKey], ...(Array.isArray(site[historyKey]) ? site[historyKey] : [])]
      .filter((entry) => entry?.path).map((entry) => [entry.path, entry]));
    site = { ...site, [historyKey]: [...history.values()] };
  }
  return {
    schemaVersion: Math.max(1, Math.floor(Number(input.schemaVersion) || 1)),
    contract: source === "foundry"
      ? (normalizeFoundrySyncContract(input.contract) || existing?.contract || undefined)
      : (existing?.contract || undefined),
    id: `${route.worldId}:${route.actorId}`,
    campaignId,
    worldId: route.worldId,
    actorId: route.actorId,
    actorUuid: String(foundryWritesContent ? (input.actorUuid || `Actor.${route.actorId}`) : (existing?.actorUuid || `Actor.${route.actorId}`)).slice(0, 180),
    foundryActorId: String(foundryWritesContent ? (input.foundryActorId || input.actorId || route.actorId) : (existing?.foundryActorId || route.actorId)).trim().slice(0, 96),
    name: String(foundryWritesContent ? (input.name || existing?.name || "Actor") : (existing?.name || "Actor")).trim().slice(0, 180),
    actorType,
    entityKind: tokenState.entityKind,
    runtimePolicy: tokenState.runtimePolicy,
    relationshipType: normalizeManagedActorRelationshipType(relationshipIsCanonical ? existing?.relationshipType : (foundryWritesContent ? (input.relationshipType || existing?.relationshipType || "") : (existing?.relationshipType || "")), actorType, relationshipOwnerCharacterId),
    ownerCharacterId: relationshipOwnerCharacterId,
    ownerAccountIds: relationshipAccounts,
    relationshipRevision: Math.max(0, Math.floor(Number(existing?.relationshipRevision) || 0)),
    relationshipUpdatedAt: existing?.relationshipUpdatedAt || null,
    relationshipUpdatedBy: existing?.relationshipUpdatedBy || "",
    visibility,
    media: normalizeManagedActorMedia(input.media, existing?.media || {}, source, {
      mode: variantMode,
      upsertIds: input.variantUpsertIds,
      removedIds: input.removedVariantIds,
      mediaWriteTargets: input.mediaWriteTargets,
    }),
    definition,
    runtime: tokenState.runtimePolicy === "shared" ? submittedRuntime : (existing?.runtime || {}),
    runtimeUpdatedAt: tokenState.runtimePolicy === "shared" && foundryWritesContent ? now : (existing?.runtimeUpdatedAt || existing?.updatedAt || now),
    system: foundryWritesContent && input.system && typeof input.system === "object" ? input.system : (existing?.system || {}),
    site,
    contentHash: String(foundryWritesContent ? (input.contentHash || "") : (existing?.contentHash || "")).slice(0, 160),
    mediaHash: String(source === "foundry" ? (input.mediaHash || "") : (existing?.mediaHash || "")).slice(0, 160),
    revision: Number(existing?.revision || 0) + 1,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
    updatedBy: source,
  };
}

const MANAGED_ACTOR_MEDIA_DELETE_GRACE_MS = 14 * 24 * 60 * 60 * 1000;

async function reconcileManagedActorMediaCleanup(env, campaignId, route, existing, next) {
  // Keep the rollback snapshot's R2 references usable throughout the pilot.
  if (managedActorD1Enabled(env, campaignId)) return { scheduled: [], deleted: [] };
  if (!env.MEDIA_BUCKET || !env.SIGILLO_KV) return { scheduled: [], deleted: [] };
  const cleanupKey = managedActorMediaCleanupKey(campaignId, route.worldId, route.actorId);
  const queueRaw = safeJsonParse(await env.SIGILLO_KV.get(cleanupKey));
  const now = Date.now();
  const nextKeys = collectMediaKeysFromValue(next);
  const previousKeys = collectMediaKeysFromValue(existing);
  const actorPrefix = `campaigns/${campaignId}/managed-actors/${route.worldId}/${route.actorId}/`;
  const byKey = new Map();

  for (const entry of Array.isArray(queueRaw?.entries) ? queueRaw.entries : []) {
    const key = sanitizeMediaKey(entry?.key || "");
    if (!key || !key.startsWith(actorPrefix) || nextKeys.has(key)) continue;
    byKey.set(key, {
      key,
      deleteAfter: Math.max(now, Number(entry.deleteAfter || 0) || now),
      attempts: Math.max(0, Number(entry.attempts || 0) || 0),
      lastError: String(entry.lastError || "").slice(0, 300)
    });
  }

  const scheduled = [];
  for (const key of previousKeys) {
    if (!key.startsWith(actorPrefix) || nextKeys.has(key) || byKey.has(key)) continue;
    byKey.set(key, { key, deleteAfter: now + MANAGED_ACTOR_MEDIA_DELETE_GRACE_MS, attempts: 0, lastError: "" });
    scheduled.push(key);
  }

  const deleted = [];
  for (const [key, entry] of Array.from(byKey.entries())) {
    if (entry.deleteAfter > now || nextKeys.has(key)) continue;
    try {
      await env.MEDIA_BUCKET.delete(key);
      byKey.delete(key);
      deleted.push(key);
    } catch (error) {
      byKey.set(key, {
        ...entry,
        deleteAfter: now + (24 * 60 * 60 * 1000),
        attempts: entry.attempts + 1,
        lastError: String(error?.message || error).slice(0, 300)
      });
    }
  }

  const entries = Array.from(byKey.values())
    .sort((left, right) => Number(left.deleteAfter || 0) - Number(right.deleteAfter || 0))
    .slice(0, 256);
  if (entries.length) {
    await env.SIGILLO_KV.put(cleanupKey, JSON.stringify({
      version: Number(queueRaw?.version || 0) + 1,
      campaignId,
      worldId: route.worldId,
      actorId: route.actorId,
      updatedAt: new Date(now).toISOString(),
      entries
    }));
  } else if (queueRaw) {
    await env.SIGILLO_KV.delete(cleanupKey);
  }
  return { scheduled, deleted };
}

// Internal to the AI review flow: one queued group, one acknowledgement. It is
// deliberately not an endpoint accepting arbitrary document replacements.
async function handleNpcNativeSheet(request,route,campaignId,env,corsHeaders,ctx,body){
  const headers={...corsHeaders,'Cache-Control':'private, no-store'},user=await requireUser(request,env,headers);
  if(user instanceof Response)return user;
  if(!await isAuthenticatedCampaignContentEditor(user,env,campaignId))return json({ok:false,error:'Forbidden'},403,headers);
  if(!npcNativeSnapshotD1Enabled(env,campaignId))return json({ok:false,error:'Editor non attivo per questa campagna.'},409,headers);
  const actor=safeJsonParse(await env.SIGILLO_KV.get(managedActorDocumentKey(campaignId,route.worldId,route.actorId))),record=safeJsonParse(await env.SIGILLO_KV.get(npcNativeSnapshotKey(campaignId,route.worldId,route.actorId)));
  if(!actor||actor.actorType!=='npc'||record?.snapshot?.versions?.nativeSheetEditor!==1)return json({ok:false,error:'Ricarica Foundry con Wiki Sync aggiornato e sincronizza questo NPC.'},409,headers);
  if(body.version!==1||!/^[a-f0-9-]{36}$/i.test(body.requestId||'')||!Array.isArray(body.plan)||!body.plan.length||body.plan.length>256||new TextEncoder().encode(JSON.stringify(body)).length>2*1024*1024)return json({ok:false,error:'Proposta della scheda non valida.'},400,headers);
  const queue=readManagedActorCommandQueue(await env.SIGILLO_KV.get(managedActorCommandQueueKey(campaignId,route.worldId)),campaignId,route.worldId),duplicate=queue.commands.find(command=>command.actorId===route.actorId&&command.clientRequestId===body.requestId&&command.nativeSheetVersion===1);
  if(duplicate)return json({ok:true,command:managedActorCommandForReader(duplicate,false)},202,headers);
  if(queue.commands.some(command=>command.actorId===route.actorId&&command.status==='pending'))return json({ok:false,error:'Attendi le modifiche già in coda per questo NPC. La proposta è conservata.'},409,headers);
  const source=record.snapshot.actor,permissions={isAdmin:false,embeddedEffects:true,sharedRuntime:managedActorHasSharedRuntime(actor),...npcPlanAccess(record)},seen=new Set();
  try{
    requireLegendaryReceiver(body.plan,record.snapshot.versions?.legendaryUse);
    for(const operation of body.plan){
      const target=operation.target,key=target&&nativeTargetKey(target),current=target&&nativeFindDocument(source,target);
      if(!target||!['Actor','Item','ActiveEffect'].includes(target.type)||!/^[A-Za-z0-9]{16}$/.test(target.id)||target.itemId||seen.has(key))throw new Error('Destinazione mancante o duplicata.');seen.add(key);
      if(operation.operation==='update'){
        if(!current)throw new Error('Un elemento della proposta non esiste più.');
        nativeValidateChanges(current,target,operation.patches,permissions);
        if(operation.patches.some(patch=>nativePatchConflict(nativeEditorSource(current,target.type),patch)))return json({ok:false,error:'Alcuni campi sono cambiati. La proposta è conservata e nessuna modifica è stata inviata.'},409,headers);
      }else if(operation.operation==='create'){
        const doc=operation.document;
        if(doc?.flags?.["khuzoe-automations"]?.program!==undefined)throw new Error('Collega il programma dalla revisione delle automazioni.');
        if(target.type==='Item'&&doc?.flags?.["khuzoe-automations"]?.composition!==undefined)checkNpcPlan(doc,permissions);
        if(target.type==='Actor'||current||doc?._id!==target.id||typeof doc.name!=='string'||!doc.name.trim()||Object.hasOwn(doc,'ownership')||Object.hasOwn(doc,'_stats'))throw new Error('Nuovo elemento non valido.');
      }else if(operation.operation==='delete'){
        if(target.type==='Actor'||!current||!nativeEqual(nativeEditorSource(current,target.type),operation.baseValue))throw new Error('L’elemento da rimuovere è cambiato.');
      }else throw new Error('Operazione non valida.');
    }
  }catch(error){return json({ok:false,error:error.message},409,headers);}
  if(queue.commands.length>=256)return json({ok:false,error:'Coda piena. Attendi Foundry.'},429,headers);
  const now=new Date().toISOString(),command={id:crypto.randomUUID(),nativeSheetVersion:1,clientRequestId:body.requestId,kind:'actor.update',campaignId,worldId:route.worldId,actorId:route.actorId,foundryActorId:source._id,baseRevision:Number(actor.revision||0),target:{type:'Actor',id:source._id},document:{version:1,operations:body.plan},summary:body.summary,nativePermissions:permissions,status:'pending',createdAt:now,updatedAt:now,createdBy:getAuthenticatedAccountId(user,env)};
  if(body.supersedesCommandId)queue.commands=queue.commands.filter(previous=>!(previous.id===body.supersedesCommandId&&previous.actorId===route.actorId&&previous.nativeSheetVersion===1&&['failed','conflict'].includes(previous.status)));
  queue.commands.push(command);queue.version++;queue.updatedAt=now;await writeManagedActorCommandQueue(env,queue);
  scheduleFoundryLiveInvalidation(ctx,env,{campaignId,worldId:route.worldId,collections:['managed-actors'],actorIds:[route.actorId],reason:'npc-sheet-editor',revision:queue.version});
  return json({ok:true,command:managedActorCommandForReader(command,false)},202,headers);
}

async function handleNpcNativeEditor(request, route, campaignId, env, corsHeaders = {}, ctx = null, fromAssistant = false) {
  const headers = {...corsHeaders,"Cache-Control":"private, no-store"};
  if (!["GET","POST"].includes(request.method)) return json({ok:false,error:"Method not allowed"},405,headers);
  const user = await requireUser(request,env,headers);
  if (user instanceof Response) return user;
  if (!npcNativeSnapshotD1Enabled(env,campaignId)) return json({ok:false,code:"NPC_EDITOR_DISABLED",error:"Editor completo non ancora attivo per questa campagna."},404,headers);
  const actor = safeJsonParse(await env.SIGILLO_KV.get(managedActorDocumentKey(campaignId,route.worldId,route.actorId)));
  if (!actor || actor.actorType !== "npc") return json({ok:false,error:"NPC non trovato."},404,headers);
  // A public statblock is never sufficient permission to read module flags.
  if (!await isAuthenticatedCampaignContentEditor(user,env,campaignId) && !isManagedActorOwner(actor,user,env)) return json({ok:false,error:"Forbidden"},403,headers);
  const record = safeJsonParse(await env.SIGILLO_KV.get(npcNativeSnapshotKey(campaignId,route.worldId,route.actorId)));
  if (!record?.snapshot?.actor) return json({ok:false,code:"NPC_SNAPSHOT_PENDING",error:"La scheda completa non è ancora arrivata da Foundry."},404,headers);
  const permissions = {isAdmin:isAuthenticatedGlobalAdmin(user,env),sharedRuntime:managedActorHasSharedRuntime(actor),embeddedEffects:record.snapshot.versions?.nativeAbilityEdit===1,...(fromAssistant?npcPlanAccess(record):{})};
  const source = record.snapshot.actor;
  const queue = readManagedActorCommandQueue(await env.SIGILLO_KV.get(managedActorCommandQueueKey(campaignId,route.worldId)),campaignId,route.worldId);
  const commands = queue.commands.filter(command => command.actorId === route.actorId);
  const canApply = record.snapshot.versions?.nativeEditor === NPC_NATIVE_EDITOR_VERSION;
  const origin = new URL(request.url).origin;
  if (request.method === "GET") {
    const animationMedia = Object.fromEntries((actor.definition?.items || []).filter(item=>item.media?.animations).map(item=>[item.itemId,item.media.animations]));
    for (const item of source.items || []) {
      const previews = activityAnimationPreviews(item.system?.activities, animationMedia[item._id], campaignId, route, origin);
      if (Object.keys(previews).length) animationMedia[item._id] = previews;
    }
    return json({ok:true,data:{version:NPC_NATIVE_EDITOR_VERSION,canApply,permissions,
      receivedAt:record.receivedAt,capabilities:{activityAnimations:1,healingTypes:record.snapshot.versions?.npcRulesHealingTypes===1?1:0,abilityEditing:record.snapshot.versions?.nativeAbilityEdit===1?1:0,legendaryUse:record.snapshot.versions?.legendaryUse===1?1:0},entities:nativeEntities(source,permissions),animationMedia,
      commands:commands.map(command => managedActorCommandForReader(command,permissions.isAdmin)).filter(Boolean)}},200,headers);
  }
  if (!canApply) return json({ok:false,code:"NPC_EDITOR_UPGRADE",error:"Ricarica Foundry con Wiki Sync aggiornato prima di inviare le modifiche."},409,headers);
  let body;
  try { const text = await request.text(); if (new TextEncoder().encode(text).length > 768*1024) return json({ok:false,error:"Modifiche troppo grandi."},413,headers); body=JSON.parse(text); }
  catch { return json({ok:false,error:"Richiesta non valida."},400,headers); }
  if (body.version !== NPC_NATIVE_EDITOR_VERSION || !/^[a-f0-9-]{36}$/i.test(body.requestId || "") || !Array.isArray(body.changes) || !body.changes.length || body.changes.length > 64) return json({ok:false,error:"Modifiche non valide."},400,headers);
  const duplicate = commands.filter(command => command.clientRequestId === body.requestId);
  if (duplicate.length) return json({ok:true,commands:duplicate.map(command=>managedActorCommandForReader(command,permissions.isAdmin))},202,headers);
  if (commands.some(command=>command.status === "pending" && (command.kind.startsWith("actor-link.")||command.nativeSheetVersion))) return json({ok:false,error:"Attendi il completamento delle modifiche già inviate a questo NPC."},409,headers);
  const batch = [],seen = new Set(),now = new Date().toISOString();
  try {
    for (const change of body.changes) {
      const target = change?.target;
      if (!target || !["Actor","Item","ActiveEffect"].includes(target.type) || typeof target.id !== "string" || (target.type !== "ActiveEffect" && target.itemId)) throw new Error("Destinazione non valida.");
      const document = nativeFindDocument(source,target),key = nativeTargetKey(target);
      if (!document || seen.has(key)) throw new Error("Elemento mancante o duplicato.");
      seen.add(key);
      const pending = commands.some(command => command.status === "pending" && (command.nativeEditorVersion
        ? nativeTargetKey(command.target) === key
        : target.type === "Actor" ? command.kind === "actor.update"
          : target.type === "Item" ? command.target?.itemId === target.id || (command.target?.transferId && command.target.transferId === document.flags?.["cripta-wiki-sync"]?.transferId)
            : command.target?.effectId === target.id));
      if (pending) return json({ok:false,code:"NPC_EDITOR_PENDING",error:"Questo elemento ha già modifiche in attesa. Attendi la sincronizzazione e aggiorna la scheda."},409,headers);
      const next = nativeValidateChanges(document,target,change.patches,permissions);
      if(change.patches.some(patch=>patch.path==='flags.cripta-wiki-sync.legendaryUse') && record.snapshot.versions?.legendaryUse!==1)throw new Error("Aggiorna Wiki Sync e sincronizza il PNG per configurare l’uso leggendario.");
      if (change.patches.some(patch=>nativePatchConflict(nativeEditorSource(document,target.type),patch))) return json({ok:false,code:"NPC_EDITOR_CONFLICT",error:`${document.name}: alcuni campi sono cambiati. Aggiorna la scheda prima di riprovare.`},409,headers);
      if (target.type === "Item") {
        await prepareActivityAnimationPatches(nativeEditorSource(document,target.type).system?.activities, next, change.patches, {
          campaign:campaignId, route, origin, bucket:env.MEDIA_BUCKET, canInstall:record.snapshot.versions?.activityAnimations === 1
        });
        const config = next.flags?.["khuzoe-automations"]?.midiRollConfig;
        if (config && !nativeEqual(config,document.flags?.["khuzoe-automations"]?.midiRollConfig) && !validManagedMidiRollConfig(config,next.system?.activities)) throw new Error("Configurazione delle probabilità non valida.");
        const rules = next.flags?.["khuzoe-automations"]?.npcRules;
        if (rules && !nativeEqual(rules,document.flags?.["khuzoe-automations"]?.npcRules) && !validManagedNpcRules(rules)) throw new Error("Regole della capacità non valide.");
        if(Object.values(rules?.activities||{}).some(rule=>rule.healingTypes?.length)&&record.snapshot.versions?.npcRulesHealingTypes!==1)throw new Error("Aggiorna Khuzoe Automations e sincronizza l’NPC per usare la cura da tipi di danno selezionati.");
      }
      batch.push({id:crypto.randomUUID(),nativeEditorVersion:NPC_NATIVE_EDITOR_VERSION,clientRequestId:body.requestId,
        kind:target.type === "Actor" ? "actor.update" : target.type === "Item" ? "item.update" : "effect.update",
        campaignId,worldId:route.worldId,actorId:route.actorId,foundryActorId:source._id,baseRevision:Number(actor.revision || 0),
        target:{type:target.type,id:target.id,...(target.itemId?{itemId:target.itemId}:{})},patches:change.patches,
        nativePermissions:permissions,status:"pending",createdAt:now,updatedAt:now,createdBy:getAuthenticatedAccountId(user,env)});
    }
  } catch(error) { return json({ok:false,code:"INVALID_PATCH",error:error.message},400,headers); }
  if (queue.commands.length + batch.length > 256) return json({ok:false,error:"Coda piena. Attendi Foundry."},429,headers);
  queue.commands.push(...batch);queue.version++;queue.updatedAt=now;
  await writeManagedActorCommandQueue(env,queue);
  scheduleFoundryLiveInvalidation(ctx,env,{campaignId,worldId:route.worldId,collections:["managed-actors"],actorIds:[route.actorId],reason:"npc-editor",revision:queue.version});
  return json({ok:true,commands:batch.map(command=>managedActorCommandForReader(command,permissions.isAdmin))},202,headers);
}

async function handleNpcNativeSnapshot(request, route, campaignId, env, corsHeaders = {}) {
  const headers = { ...corsHeaders, "Cache-Control": "private, no-store" };
  if (!["GET", "POST"].includes(request.method)) return json({ ok: false, error: "Method not allowed" }, 405, headers);
  if (request.method === "GET") {
    const user = await requireUser(request, env, headers);
    if (user instanceof Response) return user;
    if (!isAuthenticatedGlobalAdmin(user, env)) return json({ ok: false, error: "Forbidden" }, 403, headers);
  } else {
    if (!hasMatchingFoundrySyncSecret(request, env)) return json({ ok: false, error: "Only Foundry can submit native NPC snapshots" }, 403, headers);
    if (!isFoundryV14Request(request)) return json({ ok: false, error: "Unsupported Foundry sync contract", code: "CONTRACT_UNSUPPORTED" }, 426, headers);
  }
  if (!npcNativeSnapshotD1Enabled(env, campaignId)) return json({ ok: false, error: "Snapshot NPC non abilitati per questa campagna.", code: "NPC_SNAPSHOT_DISABLED" }, 404, headers);
  const actor = safeJsonParse(await env.SIGILLO_KV.get(managedActorDocumentKey(campaignId, route.worldId, route.actorId)));
  if (!actor || actor.actorType !== "npc") return json({ ok: false, error: "Managed NPC not found" }, 404, headers);
  if (request.method === "GET") {
    const raw = await env.SIGILLO_KV.get(npcNativeSnapshotKey(campaignId, route.worldId, route.actorId));
    if (!raw) return json({ ok: false, error: "Il JSON completo di questo NPC non è ancora arrivato da Foundry.", code: "NPC_SNAPSHOT_PENDING" }, 404, headers);
    return json({ ok: true, campaignId, data: JSON.parse(raw) }, 200, headers);
  }
  const maximumBodyBytes = NPC_NATIVE_SNAPSHOT_MAX_BYTES + 65536;
  if (Number(request.headers.get("Content-Length")) > maximumBodyBytes) return json({ ok: false, error: "Snapshot NPC troppo grande. Nessun dato è stato troncato.", code: "NPC_SNAPSHOT_TOO_LARGE" }, 413, headers);
  let body;
  try {
    const text = await request.text();
    if (new TextEncoder().encode(text).length > maximumBodyBytes) return json({ ok: false, error: "Snapshot NPC troppo grande. Nessun dato è stato troncato.", code: "NPC_SNAPSHOT_TOO_LARGE" }, 413, headers);
    body = JSON.parse(text);
  } catch { return json({ ok: false, error: "Invalid snapshot JSON", code: "NPC_SNAPSHOT_INVALID" }, 400, headers); }
  const snapshotContract = normalizeFoundrySyncContract(body?.contract);
  if (body?.campaignId !== campaignId || !snapshotContract) return json({ ok: false, error: "Identità o contratto snapshot NPC non valido.", code: "NPC_SNAPSHOT_INVALID" }, 400, headers);
  if (new TextEncoder().encode(JSON.stringify(body.snapshot || {})).length > NPC_NATIVE_SNAPSHOT_MAX_BYTES) return json({ ok: false, error: "Snapshot NPC troppo grande. Nessun dato è stato troncato.", code: "NPC_SNAPSHOT_TOO_LARGE" }, 413, headers);
  try {
    const snapshot = await validateNpcNativeSnapshot(body.snapshot, campaignId, route, actor, snapshotContract);
    const result = await saveNpcNativeSnapshot(env, campaignId, route, actor, snapshot);
    return json({ ok: true, campaignId, worldId: route.worldId, actorId: route.actorId, actorRevision:Number(actor.revision||0), ...result }, 200, headers);
  } catch (error) {
    if (error instanceof ManagedActorStorageError) throw error;
    if (error?.status) return json({ ok: false, error: error.message, code: error.code }, error.status, headers);
    throw error;
  }
}

export class ActorCardStore extends ActorCardGeneration {
  async readActor(context, env = managedActorStorageEnvironment(this.env).env) {
    return safeJsonParse(await env.SIGILLO_KV.get(managedActorDocumentKey(context.campaignId, context.worldId, context.actorId)));
  }
  async saveCard(job, previewKey) {
    const {context} = job, {campaignId} = context;
    const {env} = managedActorStorageEnvironment(this.env);
    if (managedActorWritesPaused(env, campaignId)) return json({error:"Salvataggi temporaneamente sospesi."}, 503);
    const actor = await this.readActor(context, env);
    const key = cardKey(job), path = "media/" + key;
    if (actor?.media?.card?.path === path) return json({ok:true, card:actor.media.card, revision:actor.revision});
    if (!matchesCardSource(job, actor) || job.status === "accepted"
      || (job.referenceEtag && (await env.MEDIA_BUCKET.head(job.referenceKey))?.etag !== job.referenceEtag)) {
      return json({error:"Il nome, l’avatar o la card sono cambiati.", code:"CARD_SOURCE_CHANGED"}, 409);
    }
    const image = await env.MEDIA_BUCKET.get(previewKey);
    if (!image) return json({error:"Anteprima non disponibile."}, 404);
    await env.MEDIA_BUCKET.put(key, image.body, {httpMetadata:{contentType:"image/webp"}});
    const card = {path, source:"site", revision:Number(actor.media?.card?.revision || 0) + 1};
    const result = await finishManagedActorMutation(persistManagedActor({...actor, media:{card}, expectedRevision:actor.revision},
      actor, campaignId, context, {source:"site"}, env, {}, this.state), env, {});
    if (!result.ok) return result;
    return json({ok:true, card, revision:(await result.json()).revision});
  }
}

async function handleManagedActorPost(request, route, fallbackCampaignId, env, corsHeaders = {}, ctx = null) {
  if (!env.SIGILLO_KV) return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
  if (hasMatchingFoundrySyncSecret(request, env) && !isFoundryV14Request(request)) {
    return json({ ok: false, error: "Unsupported Foundry sync contract", code: "CONTRACT_UNSUPPORTED" }, 426, corsHeaders);
  }
  let body;
  try {
    body = await request.json();
  } catch (_) {
    return json({ ok: false, error: "Invalid JSON body" }, 400, corsHeaders);
  }
  const serialized = JSON.stringify(body || {});
  if (serialized.length > 4 * 1024 * 1024) return json({ ok: false, error: "Managed actor payload too large" }, 413, corsHeaders);
  const campaignId = sanitizeCampaignId(body?.campaignId || body?.campaign || fallbackCampaignId);
  const key = managedActorDocumentKey(campaignId, route.worldId, route.actorId);
  const existing = safeJsonParse(await env.SIGILLO_KV.get(key));
  const authorization = await authorizeManagedActorWrite(request, env, campaignId, corsHeaders, existing);
  if (authorization instanceof Response) return authorization;
  if (authorization.source === "foundry" && !normalizeFoundrySyncContract(body?.contract)) {
    return json({ ok: false, error: "Unsupported Foundry sync contract", code: "CONTRACT_UNSUPPORTED" }, 426, corsHeaders);
  }
  if (authorization.source === "site" && !existing) return json({ ok: false, error: "Managed actor not found" }, 404, corsHeaders);
  return persistManagedActor(body, existing, campaignId, route, authorization, env, corsHeaders, ctx);
}

async function persistManagedActor(body, existing, campaignId, route, authorization, env, corsHeaders, ctx) {
  const key = managedActorDocumentKey(campaignId, route.worldId, route.actorId);
  const expectedRevision = Number(body?.expectedRevision);
  const hasExpectedRevision = body?.expectedRevision !== undefined && body?.expectedRevision !== null && body?.expectedRevision !== "";
  if (existing && hasExpectedRevision && Number.isFinite(expectedRevision) && expectedRevision !== Number(existing.revision || 0)) {
    return json({ ok: false, error: "Managed actor revision conflict", code: "VERSION_CONFLICT", currentRevision: existing.revision || 0 }, 409, corsHeaders);
  }
  const next = normalizeManagedActorDocument(body, existing, campaignId, route, authorization.source);
  const ignoredMissingMedia = await preserveExistingMediaWhenFoundryObjectIsMissing(
    next,
    existing,
    authorization.source,
    env,
    campaignId,
    route,
    body?.mediaWriteTargets
  );
  if (ignoredMissingMedia.length) {
    return json({
      ok: false,
      error: "Managed actor media object is missing from R2",
      code: "MEDIA_OBJECT_MISSING",
      currentRevision: Number(existing?.revision || 0),
      media: ignoredMissingMedia,
    }, 409, corsHeaders);
  }
  if (authorization.source === "site" && authorization.isOwner && !authorization.isEditor && existing?.visibility) {
    next.visibility = existing.visibility;
  }
  const unchanged = existing
    && authorization.source === "foundry"
    && next.contentHash
    && next.contentHash === existing.contentHash
    && next.mediaHash === existing.mediaHash;

  const indexKey = managedActorIndexKey(campaignId);
  const indexDoc = safeJsonParse(await env.SIGILLO_KV.get(indexKey)) || { version: 0, data: [] };
  const currentEntries = Array.isArray(indexDoc.data) ? indexDoc.data : [];
  const storedDocument = unchanged ? existing : next;
  const previousIndexEntry = currentEntries.find((entry) => entry?.id === storedDocument.id) || null;
  const nextIndexEntry = managedActorIndexEntry(storedDocument, previousIndexEntry);
  const indexChanged = managedActorIndexEntryComparable(previousIndexEntry) !== managedActorIndexEntryComparable(nextIndexEntry);
  const profileMediaChanged = Boolean(existing) && !unchanged
    && managedActorProfileMediaComparable(existing.media) !== managedActorProfileMediaComparable(next.media);
  if (!unchanged) await env.SIGILLO_KV.put(key, JSON.stringify(next));
  const profileNameChanged = Boolean(existing) && !unchanged
    && String(existing.name || "") !== String(next.name || "");
  if (indexChanged) {
    const data = [...currentEntries.filter((entry) => entry?.id !== nextIndexEntry.id), nextIndexEntry]
      .sort((left, right) => String(left.name || "").localeCompare(String(right.name || "")));
    await env.SIGILLO_KV.put(indexKey, JSON.stringify({
      ...indexDoc,
      version: Number(indexDoc.version || 0) + 1,
      campaignId,
      updatedAt: new Date().toISOString(),
      data,
    }));
  }
  const profileMediaSynced = profileMediaChanged || profileNameChanged
    ? await syncStoredManagedActorProfileMedia(env, campaignId, route, next)
    : false;
  const mediaCleanup = !unchanged && existing
    ? await reconcileManagedActorMediaCleanup(env, campaignId, route, existing, next)
    : { scheduled: [], deleted: [] };
  const deletedMedia = mediaCleanup.deleted;

  const stored = unchanged ? existing : next;
  if (authorization.source === "site") {
    scheduleFoundryLiveInvalidation(ctx, env, {
      campaignId,
      worldId: route.worldId,
      collections: ["managed-actors"],
      actorIds: [route.actorId],
      reason: "managed-actor-document",
      revision: stored?.revision || 0,
    });
  }
  return json({
    ok: true,
    saved: !unchanged,
    indexChanged,
    profileMediaSynced,
    ignoredMissingMedia,
    campaignId,
    worldId: route.worldId,
    actorId: route.actorId,
    revision: stored?.revision || 0,
    updatedAt: stored?.updatedAt || null,
    deletedMedia,
    scheduledMediaCleanup: mediaCleanup.scheduled,
  }, 200, corsHeaders);
}

async function handleManagedActorRuntimePost(request, route, fallbackCampaignId, env, corsHeaders = {}) {
  if (!env.SIGILLO_KV) return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
  if (!isFoundrySyncSecretAuthorized(request, env)) return json({ ok: false, error: "Forbidden" }, 403, corsHeaders);
  let body;
  try {
    body = await request.json();
  } catch (_) {
    return json({ ok: false, error: "Invalid JSON body" }, 400, corsHeaders);
  }
  if (JSON.stringify(body || {}).length > 64 * 1024) return json({ ok: false, error: "Managed actor runtime payload too large" }, 413, corsHeaders);
  const campaignId = sanitizeCampaignId(body?.campaignId || body?.campaign || fallbackCampaignId);
  const actorKey = managedActorDocumentKey(campaignId, route.worldId, route.actorId);
  const actor = safeJsonParse(await env.SIGILLO_KV.get(actorKey));
  if (!actor) return json({ ok: false, error: "Managed actor not found" }, 404, corsHeaders);
  if (!managedActorHasSharedRuntime(actor)) {
    return json({ ok: true, saved: false, ignored: "per-instance-runtime", campaignId, worldId: route.worldId, actorId: route.actorId }, 200, {
      ...corsHeaders,
      "Cache-Control": "private, no-store",
    });
  }
  const updatedAt = new Date().toISOString();
  const runtime = normalizeManagedActorRuntime(body?.runtime);
  const runtimeKey = managedActorRuntimeKey(campaignId, route.worldId, route.actorId);
  const previous = safeJsonParse(await env.SIGILLO_KV.get(runtimeKey));
  if (previous && managedActorCommandValuesEqual(previous.runtime, runtime)) {
    return json({ok: true, saved: false, campaignId, worldId: route.worldId, actorId: route.actorId, runtimeUpdatedAt: previous.updatedAt}, 200, {
      ...corsHeaders, "Cache-Control": "private, no-store",
    });
  }
  await env.SIGILLO_KV.put(runtimeKey, JSON.stringify({
    schemaVersion: 1,
    campaignId,
    worldId: route.worldId,
    actorId: route.actorId,
    runtime,
    updatedAt,
  }));
  return json({ ok: true, saved: true, campaignId, worldId: route.worldId, actorId: route.actorId, runtimeUpdatedAt: updatedAt }, 200, {
    ...corsHeaders,
    "Cache-Control": "private, no-store",
  });
}
async function handleManagedActorRelationshipPost(request, route, fallbackCampaignId, env, corsHeaders = {}, ctx = null) {
  if (!env.SIGILLO_KV) return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
  let body;
  try {
    body = await request.json();
  } catch (_) {
    return json({ ok: false, error: "Invalid JSON body" }, 400, corsHeaders);
  }
  const campaignId = sanitizeCampaignId(body?.campaignId || body?.campaign || fallbackCampaignId);
  const actorKey = managedActorDocumentKey(campaignId, route.worldId, route.actorId);
  const indexKey = managedActorIndexKey(campaignId);
  const [actorRaw, indexRaw] = await Promise.all([
    env.SIGILLO_KV.get(actorKey),
    env.SIGILLO_KV.get(indexKey),
  ]);
  const actor = safeJsonParse(actorRaw);
  if (!actor) return json({ ok: false, error: "Managed actor not found" }, 404, corsHeaders);
  const authorization = await authorizeManagedActorWrite(request, env, campaignId, corsHeaders, actor);
  if (authorization instanceof Response) return authorization;
  if (authorization.source === "site" && !authorization.isEditor) {
    return json({ ok: false, error: "Forbidden: companion relationships require campaign editor permissions" }, 403, corsHeaders);
  }
  if (String(actor.actorType || "").trim().toLowerCase() !== "npc") {
    return json({ ok: false, error: "Only NPC actors can be linked as companions" }, 400, corsHeaders);
  }

  const currentRelationshipRevision = Math.max(0, Math.floor(Number(actor.relationshipRevision) || 0));
  const hasExpectedRelationshipRevision = body?.expectedRelationshipRevision !== undefined && body?.expectedRelationshipRevision !== null;
  const expectedRelationshipRevision = Number(body?.expectedRelationshipRevision);
  if (authorization.source === "site" && !Number.isFinite(expectedRelationshipRevision)) {
    return json({ ok: false, error: "Missing expected relationship revision" }, 400, corsHeaders);
  }
  if (hasExpectedRelationshipRevision && (!Number.isFinite(expectedRelationshipRevision) || Math.floor(expectedRelationshipRevision) !== currentRelationshipRevision)) {
    return json({
      ok: false,
      error: "Managed actor relationship conflict",
      code: "RELATIONSHIP_VERSION_CONFLICT",
      currentRelationshipRevision,
    }, 409, corsHeaders);
  }

  const requestedOwnerCharacterId = sanitizeAssetId(body?.ownerCharacterId || "");
  const requestedRelationshipType = requestedOwnerCharacterId
    ? normalizeManagedActorRelationshipType(body?.relationshipType || "companion", actor.actorType, requestedOwnerCharacterId)
    : "";
  if (requestedOwnerCharacterId && requestedRelationshipType !== "companion") {
    return json({ ok: false, error: "Invalid companion relationship" }, 400, corsHeaders);
  }

  const indexDoc = safeJsonParse(indexRaw) || { version: 0, campaignId, data: [] };
  const currentEntries = Array.isArray(indexDoc.data) ? indexDoc.data : [];
  let ownerAccountIds = [];
  if (requestedOwnerCharacterId) {
    const playerEntry = currentEntries.find((entry) => {
      if (sanitizeManagedActorId(entry?.worldId) !== route.worldId) return false;
      if (sanitizeAssetId(entry?.ownerCharacterId || "") !== requestedOwnerCharacterId) return false;
      const type = String(entry?.actorType || "").trim().toLowerCase();
      const relationship = normalizeManagedActorRelationshipType(entry?.relationshipType, type, entry?.ownerCharacterId);
      return relationship === "player" || ["character", "player"].includes(type);
    });
    if (!playerEntry) {
      return json({ ok: false, error: "Target player character is not managed in this world" }, 400, corsHeaders);
    }
    ownerAccountIds = Array.from(new Set((Array.isArray(playerEntry.ownerAccountIds) ? playerEntry.ownerAccountIds : [])
      .map(sanitizeAccountId)
      .filter(Boolean))).slice(0, 16);
  }

  const unchanged = normalizeManagedActorRelationshipType(actor.relationshipType, actor.actorType, actor.ownerCharacterId) === requestedRelationshipType
    && sanitizeAssetId(actor.ownerCharacterId || "") === requestedOwnerCharacterId
    && JSON.stringify((actor.ownerAccountIds || []).map(sanitizeAccountId).filter(Boolean).sort()) === JSON.stringify([...ownerAccountIds].sort());
  if (unchanged) {
    return json({
      ok: true,
      saved: false,
      queued: false,
      campaignId,
      data: managedActorIndexEntry(actor, currentEntries.find((entry) => entry?.id === actor.id) || null),
    }, 200, { ...corsHeaders, "Cache-Control": "private, no-store" });
  }

  const now = new Date().toISOString();
  const updatedBy = authorization.source === "foundry"
    ? "foundry"
    : (getAuthenticatedAccountId(authorization.user, env) || "campaign-editor");
  const next = {
    ...actor,
    relationshipType: requestedRelationshipType,
    ownerCharacterId: requestedOwnerCharacterId,
    ownerAccountIds,
    relationshipRevision: currentRelationshipRevision + 1,
    relationshipUpdatedAt: now,
    relationshipUpdatedBy: updatedBy,
    revision: Number(actor.revision || 0),
    updatedAt: now,
    updatedBy: authorization.source,
  };
  const previousIndexEntry = currentEntries.find((entry) => entry?.id === next.id) || null;
  const nextIndexEntry = managedActorIndexEntry(next, previousIndexEntry);
  const nextEntries = [...currentEntries.filter((entry) => entry?.id !== next.id), nextIndexEntry]
    .sort((left, right) => String(left.name || "").localeCompare(String(right.name || "")));

  await Promise.all([
    env.SIGILLO_KV.put(actorKey, JSON.stringify(next)),
    env.SIGILLO_KV.put(indexKey, JSON.stringify({
      ...indexDoc,
      version: Number(indexDoc.version || 0) + 1,
      campaignId,
      updatedAt: now,
      data: nextEntries,
    })),
  ]);
  let queued = false;
  if (authorization.source === "site") {
    await enqueueManagedActorRelationshipCommand(env, campaignId, next, next, updatedBy);
    queued = true;
  }
  if (authorization.source === "site") {
    scheduleFoundryLiveInvalidation(ctx, env, {
      campaignId,
      worldId: route.worldId,
      collections: ["managed-actors"],
      actorIds: [route.actorId],
      reason: "managed-actor-relationship",
      revision: next.relationshipRevision,
    });
  }
  return json({
    ok: true,
    saved: true,
    queued,
    campaignId,
    worldId: route.worldId,
    actorId: route.actorId,
    relationshipRevision: next.relationshipRevision,
    revision: next.revision,
    data: nextIndexEntry,
  }, 200, { ...corsHeaders, "Cache-Control": "private, no-store" });
}
function managedActorDirectoryEntry(entry) {
  const media = entry?.media && typeof entry.media === "object" ? entry.media : {};
  return {
    id: entry.id,
    campaignId: entry.campaignId,
    worldId: entry.worldId,
    actorId: entry.actorId,
    foundryActorId: entry.foundryActorId,
    name: entry.name,
    actorType: entry.actorType,
    entityKind: entry.entityKind || "person",
    runtimePolicy: entry.runtimePolicy || "shared",
    actorLink: typeof entry.actorLink === "boolean" ? entry.actorLink : null,
    relationshipType: entry.relationshipType || "",
    ownerCharacterId: entry.ownerCharacterId || "",
    ...(entry.rosterActive !== undefined && {rosterActive: entry.rosterActive}),
    visibility: entry.visibility,
    capabilities: Array.isArray(entry.capabilities) ? entry.capabilities : [],
    media: { avatar: media.avatar || null, token: media.token || null, idle: media.idle || null, hover: media.hover || null, card: media.card || null },
    profile: entry.profile || null,
    revision: Number(entry.revision || 0),
    updatedAt: entry.updatedAt || null,
    permissions: entry.permissions,
    ...(entry.formLabels?.length ? { formLabels: entry.formLabels } : {}),
    ...(entry.sync ? { sync: entry.sync } : {}),
  };
}

async function readNpcForms(env, campaignId) {
  const raw = await env.SIGILLO_KV.get(campaignKey(campaignId, "managed-actor-forms"));
  return raw ? JSON.parse(raw) : { version: 0, groups: [] };
}

function npcFormAccess(reader, env) {
  return entry => ({
    stats: canReadManagedActor(entry, reader.user, reader.isEditor, env),
    profile: canReadManagedActorProfileIndex(entry.profile, reader.user, reader.isEditor, entry, env)
  });
}

async function handleNpcForms(request, route, campaignId, env, corsHeaders) {
  const headers = { ...corsHeaders, "Cache-Control": "private, no-store" };
  const reply = (data, status = 200) => json({ ok: status === 200, ...data }, status, headers);
  const write = request.method === "POST";
  const candidates = new URL(request.url).searchParams.get("candidates") === "1";
  const key = npcFormKey(route);
  const registry = await readNpcForms(env, campaignId);
  const group = groupFor(registry, key);
  if (!write && !candidates && !group) return reply({ group: null });
  const reader = await getManagedActorReader(request, env, campaignId);
  if ((write || candidates) && !(reader.user && reader.isEditor)) return reply({ error: "Permesso DM richiesto." }, 403);
  const index = safeJsonParse(await env.SIGILLO_KV.get(managedActorIndexKey(campaignId))) || { data: [] };
  const { data } = await hydrateManagedActorProfileIndex(index, campaignId, env);
  const actors = new Map(data.map(entry => [npcFormKey(entry), normalizeGeneratedAvatarDocument(entry)]));
  if (write) {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") return reply({ error: "Richiesta forme non valida." }, 400);
    const result = updateForms(registry, key, body, actors);
    if (result.error) return reply({ error: result.error }, result.status);
    await env.SIGILLO_KV.put(campaignKey(campaignId, "managed-actor-forms"), JSON.stringify(result.registry));
    return reply({ saved: true });
  }
  if (candidates) {
    const linked = new Set(registry.groups.flatMap(entry => entry.forms.map(form => form.key)));
    return reply({ candidates: Array.from(actors.values()).filter(actor => eligibleNpc(actor) && npcFormKey(actor) !== key && !linked.has(npcFormKey(actor)))
      .map(actor => ({ key: npcFormKey(actor), name: actor.name, worldId: actor.worldId })) });
  }
  const forms = visibleForms(group, actors, npcFormAccess(reader, env), reader.isEditor);
  if (!forms.some(form => form.key === key)) return reply({ error: "Scheda non disponibile." }, 403);
  if (!reader.isEditor && forms.length === 1 && forms[0].key === group.owner) return reply({ group: null });
  const owner = actors.get(group.owner);
  return reply({ group: {
    owner: { worldId: owner.worldId, actorId: owner.actorId, name: owner.name, entityKind: owner.entityKind },
    forms, ...(reader.isEditor ? { revision: group.revision } : {})
  } });
}

async function handleManagedActorIndexGet(request, campaignId, env, corsHeaders = {}) {
  if (!env.SIGILLO_KV) return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
  const reader = await getManagedActorReader(request, env, campaignId);
  const view = new URL(request.url).searchParams.get("view");
  const directoryView = view === "directory";
  const siteIndex = directoryView || view === "search";
  const [raw, categoryRegistry, createRaw, formsRegistry, rosterRows] = await Promise.all([
    env.SIGILLO_KV.get(managedActorIndexKey(campaignId)),
    readNpcCategoryRegistry(env, campaignId),
    reader.isEditor && directoryView ? env.SIGILLO_KV.get(managedActorCreateRequestQueueKey(campaignId)) : Promise.resolve(null),
    siteIndex ? readNpcForms(env, campaignId) : null,
    siteIndex ? directoryPlayerRows(env, campaignId, reader.user) : [],
  ]);
  const storedDoc = safeJsonParse(raw) || { version: 0, campaignId, data: [] };
  const profileDoc = await hydrateManagedActorProfileIndex(storedDoc, campaignId, env);
  const doc = await hydrateManagedActorClassificationIndex(profileDoc, campaignId, env);
  const entries = Array.isArray(doc.data) ? doc.data : [];
  const groups = formsRegistry?.groups || [];
  const actors = new Map(groups.length ? entries.map(entry => [npcFormKey(entry), normalizeGeneratedAvatarDocument(entry)]) : []);
  const members = new Map(groups.flatMap(group => group.forms.map(form => [form.key, group])));
  const managedLegacyCharacterIds = Array.from(new Set(entries
    .map((entry) => sanitizeAssetId(entry?.profile?.legacyCharacterId || ""))
    .filter(Boolean)));
  const archivedLegacyCharacterIds = Array.from(new Set(entries
    .filter((entry) => String(entry?.profile?.lifecycle?.state || "active") === "archived")
    .map((entry) => sanitizeAssetId(entry?.profile?.legacyCharacterId || ""))
    .filter(Boolean)));

  const syncByActor = new Map();
  if (reader.isEditor && directoryView) {
    const worldIds = Array.from(new Set(entries.map((entry) => sanitizeManagedActorId(entry?.worldId || "")).filter(Boolean)));
    const queues = await Promise.all(worldIds.map(async (worldId) => readManagedActorCommandQueue(
      await env.SIGILLO_KV.get(managedActorCommandQueueKey(campaignId, worldId)), campaignId, worldId,
    )));
    for (const queue of queues) {
      for (const command of queue.commands.filter((entry) => ["pending", "review", "conflict", "failed"].includes(entry.status))) {
        const key = `${queue.worldId}:${command.actorId}`;
        const current = syncByActor.get(key) || { pending: 0, conflicts: 0, failed: 0, updatedAt: queue.updatedAt || null };
        if (command.status === "pending" || command.status === "review") current.pending += 1;
        else if (command.status === "conflict") current.conflicts += 1;
        else current.failed += 1;
        syncByActor.set(key, current);
      }
    }
  }

  const rosterById = new Map(rosterRows.map(row => [row.id, row]));
  const data = entries.flatMap((storedEntry) => {
    const entry = normalizeGeneratedAvatarDocument(storedEntry);
    const key = npcFormKey(entry), group = members.get(key);
    if (group && key !== group.owner) return [];
    const archived = String(entry?.profile?.lifecycle?.state || "active") === "archived";
    if (archived && (!reader.isEditor || !directoryView)) return [];
    const canReadStats = canReadManagedActor(entry, reader.user, reader.isEditor, env);
    const canReadProfile = canReadManagedActorProfileIndex(entry.profile, reader.user, reader.isEditor, entry, env);
    const canReadSkillTrees = canReadManagedPlayerSkillTrees(entry, reader.user, reader.isEditor);
    if (!canReadStats && !canReadProfile && !canReadSkillTrees) return [];
    const roster = entry.relationshipType === "player" && rosterById.get(entry.ownerCharacterId);
    const value = {
      ...entry,
      ...(roster && {name: roster.name, rosterActive: Boolean(roster.active)}),
      profile: canReadProfile ? enrichManagedActorProfileCategory(entry.profile, categoryRegistry) : null,
      permissions: { canReadStats, canReadProfile, canReadSkillTrees, isEditor: reader.isEditor === true },
      ...(syncByActor.has(`${entry.worldId}:${entry.actorId}`) ? { sync: syncByActor.get(`${entry.worldId}:${entry.actorId}`) } : {}),
    };
    if (group) {
      const forms = visibleForms(group, actors, npcFormAccess(reader, env), reader.isEditor);
      const selected = forms.find(form => form.current) || forms[0];
      if (selected) {
        value.media = selected.media;
        if (forms.length > 1) value.formLabels = forms.map(form => form.label);
        value.permissions.canReadStats = selected.canReadStats;
      }
    }
    return [siteIndex ? managedActorDirectoryEntry(value) : value];
  });
  const visibleCategoryIds = new Set(data.flatMap((entry) => [
    sanitizeNpcCategoryId(entry?.profile?.categoryId || ""),
    sanitizeNpcCategoryId(entry?.profile?.categorySourceId || ""),
  ]).filter(Boolean));
  const npcCategories = categoryRegistry.categories.filter((category) => reader.isEditor || visibleCategoryIds.has(category.id));
  const createQueue = readManagedActorCreateRequestQueue(createRaw, campaignId);
  const pendingCreates = reader.isEditor && directoryView
    ? createQueue.requests.filter((entry) => ["pending", "conflict", "failed"].includes(entry.status)).map(publicManagedActorCreateRequest)
    : [];
  const worldIds = Array.from(new Set(entries.map((entry) => sanitizeManagedActorId(entry?.worldId || "")).filter(Boolean))).sort();
  return json({ ok: true, campaignId, version: Number(doc.version || 0), directoryVersion: directoryView ? 1 : 0, updatedAt: doc.updatedAt || null, managedLegacyCharacterIds, archivedLegacyCharacterIds, npcCategoryRevision: categoryRegistry.revision, npcCategories, worldIds, pendingCreates, data }, 200, {
    ...corsHeaders,
    "Cache-Control": reader.user || reader.isEditor ? "private, no-store" : "public, max-age=60, must-revalidate",
  });
}
function normalizeManagedActorCommandComparable(value) {
  if (value === null || value === undefined || value === "") return undefined;
  if (Array.isArray(value)) return value.map(normalizeManagedActorCommandComparable).filter((entry) => entry !== undefined);
  if (typeof value === "string") {
    const clean = value.trim();
    if (clean && /^-?(?:\d+(?:\.\d+)?|\.\d+)$/.test(clean)) {
      const number = Number(clean);
      if (Number.isFinite(number)) return number;
    }
    return value;
  }
  if (typeof value === "object") {
    return Object.fromEntries(Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => [key, normalizeManagedActorCommandComparable(entry)])
      .filter(([, entry]) => entry !== undefined));
  }
  return value;
}

// A binding is an explicit, create-only DM approval, never a generic Item field.
const NPC_PROGRAM_PATH = "flags.khuzoe-automations.program";
const NPC_PROFILE_PATH = "flags.khuzoe-automations.profileSetup";
function isNpcLink(path){return path===NPC_PROGRAM_PATH || path===NPC_PROFILE_PATH;}
function managedActorCommandValuesEqual(left, right) {
  return JSON.stringify(normalizeManagedActorCommandComparable(left)) === JSON.stringify(normalizeManagedActorCommandComparable(right));
}
function managedActorCommandPatchValuesEqual(path, left, right) {
  if (path === "system.attributes.init.bonus") {
    const normalizeInitiative = (value) => (
      value === null || value === undefined || value === "" || Number(value) === 0
        ? 0
        : value
    );
    return managedActorCommandValuesEqual(normalizeInitiative(left), normalizeInitiative(right));
  }
  return managedActorCommandValuesEqual(left, right);
}


function managedActorCommandItem(document, target = {}) {
  const items = Array.isArray(document?.definition?.items) ? document.definition.items : [];
  const transferId = String(target.transferId || "");
  const itemId = String(target.itemId || "");
  return items.find((item) => (transferId && String(item?.transferId || "") === transferId)
    || (!transferId && itemId && String(item?.itemId || "") === itemId)) || null;
}

function managedActorCommandItemValue(item, path) {
  if(path===NPC_PROGRAM_PATH) return item?.definition?.flags?.["khuzoe-automations"]?.program ?? null;
  if(path===NPC_PROFILE_PATH) return item?.definition?.flags?.["khuzoe-automations"]?.profileSetup ?? null;
  if(path==="flags.khuzoe-automations.composition") return item?.definition?.flags?.["khuzoe-automations"]?.composition ?? {version:1,rules:[]};
  const definition = item?.definition && typeof item.definition === "object" ? item.definition : {};
  const state = item?.state && typeof item.state === "object" ? item.state : {};
  if (path === "name") return item?.name || "";
  if (path === "img") return definition.img || "";
  if (path === "system.description.value") return definition.description || "";
  if (path === "system.quantity") return state.quantity ?? definition.quantity;
  if (path === "system.equipped") return state.equipped ?? definition.equipped;
  if (path === "system.attuned") return state.attuned ?? definition.attuned;
  if (path === "system.preparation.prepared") return state.prepared ?? definition.preparation?.prepared;
  if (path === "system.uses.value") return state.uses?.value;
  if (path === "system.uses.spent") return state.uses?.spent;
  const keys = String(path || "").replace(/^system\./, "").split(".").filter(Boolean);
  return keys.reduce((value, key) => value?.[key], definition);
}
function managedActorCommandActorValue(document, path) {
  if (path === "name") return document?.name || "";
  if (path === "system.attributes.hp.value") return document?.runtime?.hp?.value;
  if (path === "system.attributes.hp.temp") return document?.runtime?.hp?.temp;
  const spell = String(path || "").match(/^system\.spells\.(spell[0-9]|pact)\.(value|spent|max|override)$/);
  if (spell) {
    if (["value", "spent"].includes(spell[2])) return document?.runtime?.spellSlots?.[spell[1]]?.[spell[2]];
    return document?.definition?.spellSlots?.[spell[1]]?.[spell[2]];
  }
  const customCurrency = String(path || "").match(/^flags\.khuzoe-merchant\.wallet\.([a-z0-9_-]+)$/);
  if (customCurrency) return document?.definition?.currency?.[customCurrency[1]];
  const nativeCurrency = String(path || "").match(/^system\.currency\.([a-z0-9_-]+)$/);
  if (nativeCurrency) return document?.definition?.currency?.[nativeCurrency[1]];
  const keys = String(path || "").replace(/^system\./, "").split(".").filter(Boolean);
  return keys.reduce((value, key) => value?.[key], document?.definition);
}


function managedActorCommandChangedPaths(baseValue, desiredValue, path = [], output = []) {
  if (managedActorCommandValuesEqual(baseValue, desiredValue)) return output;
  if (Array.isArray(baseValue) && Array.isArray(desiredValue) && baseValue.length === desiredValue.length) {
    baseValue.forEach((entry, index) => managedActorCommandChangedPaths(entry, desiredValue[index], [...path, String(index)], output));
    return output;
  }
  const baseObject = baseValue && typeof baseValue === "object" && !Array.isArray(baseValue);
  const desiredObject = desiredValue && typeof desiredValue === "object" && !Array.isArray(desiredValue);
  if (baseObject && desiredObject) {
    const keys = new Set([...Object.keys(baseValue), ...Object.keys(desiredValue)]);
    keys.forEach((key) => managedActorCommandChangedPaths(baseValue[key], desiredValue[key], [...path, key], output));
    return output;
  }
  output.push(path);
  return output;
}

function managedActorCommandRelativeValue(value, path) {
  return path.reduce((entry, key) => entry?.[key], value);
}

function managedActorCommandPatchIsSatisfied(currentValue, patch) {
  // SDK operands are typed. Never coerce numeric strings when comparing programs.
  if (isNpcLink(patch?.path) || patch?.path==="flags.khuzoe-automations.composition") return nativeEqual(currentValue,patch.value);
  if (managedActorCommandPatchValuesEqual(patch?.path, currentValue, patch.value)) return true;
  const changedPaths = managedActorCommandChangedPaths(patch.baseValue, patch.value);
  return changedPaths.length === 0 || changedPaths.every((path) => managedActorCommandPatchValuesEqual(patch?.path,
    managedActorCommandRelativeValue(currentValue, path),
    managedActorCommandRelativeValue(patch.value, path),
  ));
}

function managedActorCommandIsSatisfied(document, command) {
  if (command?.nativeEditorVersion || command?.nativeSheetVersion) return false;
  const patches = Array.isArray(command?.patches) ? command.patches : [];
  if (command?.kind === "actor.update") {
    return Boolean(patches.length && patches.every((patch) => managedActorCommandPatchIsSatisfied(
      managedActorCommandActorValue(document, patch.path),
      patch,
    )));
  }
  if (command?.kind !== "item.update") return false;
  const item = managedActorCommandItem(document, command.target || {});
  if (patches.some(p=>isNpcLink(p.path)||p.path==="flags.khuzoe-automations.composition") &&
      ((command.target?.itemId && item?.itemId !== command.target.itemId) ||
       (command.target?.transferId && item?.transferId !== command.target.transferId))) return false;

  return Boolean(item && patches.length && patches.every((patch) => managedActorCommandPatchIsSatisfied(
    managedActorCommandItemValue(item, patch.path),
    patch,
  )));
}
async function handleManagedActorGet(request, route, campaignId, env, corsHeaders = {}) {
  if (!env.SIGILLO_KV) return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
  const reader = await getManagedActorReader(request, env, campaignId);
  const canConfigureMidiRolls = Boolean(isAuthenticatedGlobalAdmin(reader.user, env));
  const canReadMidiRolls = canConfigureMidiRolls || isFoundrySyncSecretAuthorized(request, env);
  const [documentRaw, runtimeRaw, profileRaw] = await Promise.all([
    env.SIGILLO_KV.get(managedActorDocumentKey(campaignId, route.worldId, route.actorId)),
    env.SIGILLO_KV.get(managedActorRuntimeKey(campaignId, route.worldId, route.actorId)),
    env.SIGILLO_KV.get(managedActorProfileKey(campaignId, route.worldId, route.actorId)),
  ]);
  const document = normalizeGeneratedAvatarDocument(safeJsonParse(documentRaw));
  const runtimeRecord = safeJsonParse(runtimeRaw);
  const profile = safeJsonParse(profileRaw);
  if (!document) return json({ ok: false, error: "Managed actor not found" }, 404, corsHeaders);
  if (String(profile?.lifecycle?.state || "active") === "archived" && !reader.isEditor) return json({ ok: false, error: "Managed actor archived" }, 404, corsHeaders);
  if (!canReadManagedActor(document, reader.user, reader.isEditor, env)) return json({ ok: false, error: "Forbidden" }, 403, corsHeaders);
  const isOwner = isManagedActorOwner(document, reader.user, env);
  const canEdit = Boolean(reader.isEditor || isOwner);
  const canEditStats = Boolean(canEdit || canEditPublicManagedNpcStats(document, reader.user));
  const baselineRuntimeAt = Date.parse(document.runtimeUpdatedAt || document.updatedAt || "") || 0;
  const overlayRuntimeAt = Date.parse(runtimeRecord?.updatedAt || "") || 0;
  const sharedRuntime = managedActorHasSharedRuntime(document);
  const runtimeData = !sharedRuntime
    ? {
      ...document,
      runtime: {},
      runtimePolicy: "per-instance",
    }
    : runtimeRecord && overlayRuntimeAt >= baselineRuntimeAt
      ? {
        ...document,
        runtime: mergeManagedActorRuntime(document.runtime || {}, runtimeRecord.runtime || {}),
        runtimeUpdatedAt: runtimeRecord.updatedAt,
      }
      : document;
  const canReadProfile = canReadManagedActorProfile(profile, reader.user, reader.isEditor, document, env);
  const readableData = canReadProfile || !runtimeData?.definition?.merchant
    ? runtimeData
    : { ...runtimeData, definition: { ...(runtimeData.definition || {}), merchant: undefined } };
  const commandRaw = canEditStats
    ? await env.SIGILLO_KV.get(managedActorCommandQueueKey(campaignId, route.worldId))
    : null;
  let commandQueue = canEditStats ? readManagedActorCommandQueue(commandRaw, campaignId, route.worldId) : null;
  if (commandQueue) {
    const staleIds = new Set(commandQueue.commands
      .filter((command) => command.actorId === route.actorId
        && ["conflict", "failed"].includes(command.status)
        && managedActorCommandIsSatisfied(runtimeData, command))
      .map((command) => command.id));
    if (staleIds.size) {
      commandQueue = {
        ...commandQueue,
        version: Number(commandQueue.version || 0) + 1,
        updatedAt: new Date().toISOString(),
        commands: commandQueue.commands.filter((command) => !staleIds.has(command.id)),
      };
      await writeManagedActorCommandQueue(env, commandQueue);
    }
  }
  const commands = commandQueue
    ? commandQueue.commands.filter((command) => command.actorId === route.actorId && ["pending", "review", "conflict", "failed"].includes(command.status)).map(command => managedActorCommandForReader(command, canReadMidiRolls)).filter(Boolean).slice(0, 64)
    : [];
  const owner = assignedOwner(document, reader.user);
  const data = {
    ...(canReadMidiRolls ? readableData : stripManagedMidiRollConfig(readableData)),
    ...(owner !== undefined && {ownerAccountIds: owner ? [owner] : []}),
    permissions: {
      canEdit,
      canEditStats,
      isEditor: reader.isEditor,
      isOwner,
      canManageVisibility: reader.isEditor,
      canConfigureMidiRolls,
    },
    ...(commands.length ? { sync: { queueVersion: commandQueue.version, commands } } : {}),
  };
  if (data.actorType === 'npc') {
    const origin = new URL(request.url).origin;
    for (const item of data.definition?.items || []) {
      const previews = activityAnimationPreviews(item.definition?.activities, item.media?.animations, campaignId, route, origin);
      if (Object.keys(previews).length) item.media = {...item.media, animations:previews};
    }
  }
  return json({ ok: true, campaignId, data }, 200, {
    ...corsHeaders,
    "Cache-Control": reader.user || reader.isEditor ? "private, no-store" : "public, max-age=60, must-revalidate",
  });
}

async function handleFoundryAssetSnapshot(request, fallbackCampaignId, env, corsHeaders = {}) {
  if (!env.SIGILLO_KV) {
    return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
  }

  const inventoryAuth = requireInventorySyncSecret(request, env, corsHeaders);
  if (inventoryAuth instanceof Response) return inventoryAuth;

  let body;
  try {
    body = await request.json();
  } catch (_) {
    return json({ ok: false, error: "Invalid JSON body" }, 400, corsHeaders);
  }

  try {
    const result = await saveFoundryAssetSnapshotDocument(body, fallbackCampaignId, env);
    return json(result, 200, corsHeaders);
  } catch (error) {
    const status = Number(error?.status || 500);
    return json({ ok: false, error: error?.message || "Asset snapshot failed" }, status, corsHeaders);
  }
}

async function saveFoundryAssetSnapshotDocument(body, fallbackCampaignId, env) {
  const campaignId = sanitizeCampaignId(body?.campaignId || body?.campaign || fallbackCampaignId);
  const submittedAssets = Array.isArray(body?.assets) ? body.assets : [];
  if (!submittedAssets.length) {
    const error = new Error("Expected { assets: [...] }");
    error.status = 400;
    throw error;
  }

  const normalizedAssets = submittedAssets
    .map((asset) => normalizeFoundryAssetRecord(asset, campaignId))
    .filter(Boolean);

  if (!normalizedAssets.length) {
    const error = new Error("No valid assets in snapshot");
    error.status = 400;
    throw error;
  }

  const serializedAssets = JSON.stringify(normalizedAssets);
  if (serializedAssets.length > 1024 * 1024) {
    const error = new Error("Asset snapshot too large");
    error.status = 413;
    throw error;
  }

  const collection = "asset-registry";
  const key = dataCollectionKey(collection, campaignId);
  const existing = safeJsonParse(await env.SIGILLO_KV.get(key)) || {};
  const existingData = Array.isArray(existing.data) ? existing.data : [];
  const now = new Date().toISOString();
  const byId = new Map(existingData
    .filter((record) => record && typeof record === "object" && record.id)
    .map((record) => [String(record.id), record]));

  let created = 0;
  let updated = 0;
  let unchanged = 0;

  for (const asset of normalizedAssets) {
    const previous = byId.get(asset.id);
    if (!previous) {
      created += 1;
      byId.set(asset.id, {
        id: asset.id,
        campaignId,
        entityType: asset.entityType,
        entityId: asset.entityId,
        slot: asset.slot,
        label: asset.label,
        foundry: asset.foundry,
        foundryState: asset.state,
        syncStatus: asset.state?.hash ? "foundry-only" : "unlinked",
        createdAt: now,
        updatedAt: now,
        updatedBy: "foundry",
      });
      continue;
    }

    const next = {
      ...previous,
      campaignId,
      entityType: asset.entityType || previous.entityType,
      entityId: asset.entityId || previous.entityId,
      slot: asset.slot || previous.slot,
      label: asset.label || previous.label,
      foundry: { ...(previous.foundry || {}), ...(asset.foundry || {}) },
      foundryState: asset.state,
      syncStatus: getAssetSyncStatus(previous, asset),
      updatedAt: now,
      updatedBy: "foundry",
    };

    if (assetRecordsEquivalent(previous, next)) {
      unchanged += 1;
      continue;
    }

    updated += 1;
    byId.set(asset.id, next);
  }

  const nextData = Array.from(byId.values()).sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const currentVersion = Number(existing.version || 0);

  if (!created && !updated) {
    return {
      ok: true,
      saved: false,
      campaignId,
      collection,
      version: currentVersion,
      received: normalizedAssets.length,
      created,
      updated,
      unchanged,
      skipped: submittedAssets.length - normalizedAssets.length,
    };
  }

  const doc = {
    version: currentVersion + 1,
    collection,
    campaignId,
    updatedAt: now,
    updatedBy: "foundry",
    data: nextData,
  };

  await env.SIGILLO_KV.put(key, JSON.stringify(doc));

  return {
    ok: true,
    saved: true,
    campaignId,
    collection,
    version: doc.version,
    received: normalizedAssets.length,
    created,
    updated,
    unchanged,
    skipped: submittedAssets.length - normalizedAssets.length,
  };
}

function normalizeFoundryAssetRecord(asset, campaignId) {
  if (!asset || typeof asset !== "object") return null;
  const entityType = sanitizeAssetToken(asset.entityType);
  const entityId = sanitizeAssetId(asset.entityId);
  const slot = sanitizeAssetToken(asset.slot);
  if (!entityType || !entityId || !slot) return null;
  const id = sanitizeAssetRecordId(asset.id) || `${campaignId}:${entityType}:${entityId}:${slot}`;
  const value = String(asset.value || asset.path || "").trim();
  const hash = sanitizeAssetHash(asset.hash);
  return {
    id,
    campaignId,
    entityType,
    entityId,
    slot,
    label: String(asset.label || "").trim().slice(0, 160),
    foundry: normalizeAssetFoundryRef(asset.foundry),
    state: {
      value: value.slice(0, 500),
      hash,
      source: "foundry",
      updatedAt: String(asset.updatedAt || "").trim() || new Date().toISOString(),
    },
  };
}

function normalizeAssetFoundryRef(foundry) {
  const raw = foundry && typeof foundry === "object" ? foundry : {};
  return {
    worldId: String(raw.worldId || "").trim().slice(0, 100),
    actorId: String(raw.actorId || "").trim().slice(0, 100),
    actorName: String(raw.actorName || "").trim().slice(0, 160),
    itemId: String(raw.itemId || "").trim().slice(0, 100),
    itemName: String(raw.itemName || "").trim().slice(0, 160),
    uuid: String(raw.uuid || "").trim().slice(0, 300),
  };
}

function getAssetSyncStatus(previous, asset) {
  const foundryHash = asset?.state?.hash || "";
  const previousFoundryHash = previous?.foundryState?.hash || "";
  const siteHash = previous?.siteState?.hash || "";
  if (siteHash && foundryHash && siteHash === foundryHash) return "in-sync";
  if (siteHash && foundryHash && siteHash !== foundryHash) return "different";
  if (previousFoundryHash && foundryHash && previousFoundryHash !== foundryHash) return "foundry-updated";
  return foundryHash ? "foundry-only" : "unlinked";
}

function assetRecordsEquivalent(previous, next) {
  return JSON.stringify({
    entityType: previous.entityType,
    entityId: previous.entityId,
    slot: previous.slot,
    label: previous.label,
    foundry: previous.foundry || {},
    foundryState: previous.foundryState || {},
    syncStatus: previous.syncStatus || "",
  }) === JSON.stringify({
    entityType: next.entityType,
    entityId: next.entityId,
    slot: next.slot,
    label: next.label,
    foundry: next.foundry || {},
    foundryState: next.foundryState || {},
    syncStatus: next.syncStatus || "",
  });
}

function sanitizeAssetToken(value) {
  return String(value || "").trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
}

function managedNpcSkillTreeSubject(actor) {
  if (String(actor?.actorType || "").toLowerCase() !== "npc" || !actor.worldId || !(actor.actorId || actor.foundryActorId)) return "";
  const slug = value => String(value).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return `npc-${slug(actor.worldId)}-${slug(actor.actorId || actor.foundryActorId)}`;
}

function skillTreeEditableSubjectId(value) {
  const id = String(value || "");
  return id.startsWith("npc-") ? id : sanitizeAssetToken(id);
}

function sanitizeAssetId(value) {
  return String(value || "").trim().toLowerCase().replace(/[^a-z0-9:_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 180);
}

function sanitizeAssetRecordId(value) {
  return String(value || "").trim().toLowerCase().replace(/[^a-z0-9:_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 260);
}

function sanitizeAssetHash(value) {
  const hash = String(value || "").trim().toLowerCase();
  return /^[a-z0-9:_-]{4,128}$/.test(hash) ? hash : "";
}

function skillTreeStorage(env, campaignId) {
  const enabled = String(env.SKILL_TREE_D1_CAMPAIGNS || "").split(/[,;\s]+/).includes(campaignId);
  return enabled ? new SkillTreeStateStore(env, campaignId) : null;
}

function skillTreeDefinitionStorage(env, campaignId) {
  const enabled = String(env.SKILL_TREE_DEFINITION_D1_CAMPAIGNS || "").split(/[,;\s]+/).includes(campaignId);
  return enabled ? new SkillTreeDefinitionStore(env, campaignId) : null;
}

function assertSkillTreeDefinitionWritesAllowed(env, campaignId) {
  if (String(env.SKILL_TREE_DEFINITION_WRITES_PAUSED_CAMPAIGNS || "").split(/[,;\s]+/).includes(campaignId)) {
    throw new PollStorageError("Struttura alberi in manutenzione. Riprova tra poco.", 503, "SKILL_TREE_DEFINITION_WRITES_PAUSED");
  }
}

function personalNpcSkillTreeOwner(tree) {
  if (!tree || tree.tree || isSharedSkillTreeDefinition(tree)) return "";
  const owners = [...new Set([tree.characterId, tree.ownerCharacterId,
    ...(Array.isArray(tree.characterIds) ? tree.characterIds : []),
    ...(Array.isArray(tree.ownerCharacterIds) ? tree.ownerCharacterIds : [])].filter(Boolean).map(String))];
  return owners.length === 1 && owners[0].startsWith("npc-") ? owners[0] : "";
}

function canWriteOwnedNpcTree(tree, existing, owned) {
  const owner = personalNpcSkillTreeOwner(tree);
  const id = tree?.id || tree?.key;
  return Boolean(typeof id === "string" && id.trim() === id && id.length > 0 && id.length <= 180 && Array.isArray(tree.nodes)
    && owner && owned.has(owner) && (!existing || personalNpcSkillTreeOwner(existing) === owner));
}

function mergeOwnedNpcTrees(existing, submitted, owned) {
  const previous = new Map(existing.map(tree => [String(tree.id || tree.key || ""), tree]));
  for (const tree of submitted) {
    const old = previous.get(String(tree?.id || tree?.key || ""));
    if (old && owned.has(personalNpcSkillTreeOwner(old)) && !canWriteOwnedNpcTree(tree, old, owned)) {
      throw new PollStorageError("Modifica albero non consentita: nessun dato salvato.", 403, "SKILL_TREE_OWNER_REQUIRED");
    }
  }
  const kept = existing.filter(tree => !owned.has(personalNpcSkillTreeOwner(tree)));
  const own = submitted.filter(tree => canWriteOwnedNpcTree(tree, previous.get(String(tree?.id || tree?.key || "")), owned));
  if (new Set(own.map(tree => String(tree.id || tree.key))).size !== own.length) {
    throw new PollStorageError("ID albero duplicato: nessun dato salvato.", 400, "SKILL_TREE_DEFINITION_INVALID");
  }
  return [...kept, ...own];
}

async function initialOwnedSkillTrees(env, campaignId, id, submitted, owned) {
  // The owner's client cannot authorize the other rows in a first static import.
  const root = String(env.FE_URL || "https://khuzoe.github.io/sigillo-del-male/").replace(/\/+$/,"")+"/";
  const read = path => fetch(new URL(path,root),{signal:AbortSignal.timeout(15000)});
  let response = await read("campaigns/"+encodeURIComponent(campaignId)+"/data/skills.json");
  if (response.status === 404 && !(await directoryCampaign(env, campaignId))?.custom) response = await read("assets/data/skills.json");
  if (!response.ok && response.status !== 404) throw new PollStorageError("Impossibile leggere gli alberi iniziali.",503);
  const content = response.ok ? await response.json() : {};
  if (!content || typeof content !== "object") throw new PollStorageError("Alberi iniziali non validi.",503);
  const baseline = Array.isArray(content) ? content : Object.entries(content).map(([key,tree])=>({...tree,id:key}));
  const current = baseline.find(tree => (tree.id || tree.key) === id);
  const change = submitted.find(tree => (tree.id || tree.key) === id);
  if (!canWriteOwnedNpcTree(change || current,current,owned)) throw new PollStorageError("Albero non modificabile.",403);
  if (!change) return baseline.filter(tree => tree !== current);
  return current ? baseline.map(tree => tree === current ? change : tree) : [...baseline,change];
}

async function handleSkillTreeDefinitionD1Post(body, campaignId, user, env, corsHeaders, ctx, owned = null) {
  const storage = skillTreeDefinitionStorage(env, campaignId);
  const attribution = { updatedAt: new Date().toISOString(), updatedBy: String(user.global_name || user.username || user.sub || ""), updatedByDiscordId: String(user.sub || "") };
  const tree = body?.tree;
  const targeted = tree && typeof tree === "object" && !Array.isArray(tree);
  let data = targeted ? [tree] : body?.data;
  if (!Array.isArray(data)) return json({ ok: false, error: "Expected { tree: {...} } or { data: [...] }." }, 400, corsHeaders);
  if (JSON.stringify(data).length > 1024 * 1024) return json({ ok: false, error: "Payload too large" }, 413, corsHeaders);
  if (owned) {
    if (targeted) {
      if (!canWriteOwnedNpcTree(tree, await storage.getTree(tree.id || tree.key), owned)) {
        return json({ok: false, error: "Forbidden: albero non appartenente a un tuo companion."}, 403, corsHeaders);
      }
    } else {
      const current = await storage.getDocument();
      data = current.source === "static" && body.staticTreeId
        ? await initialOwnedSkillTrees(env,campaignId,body.staticTreeId,data,owned)
        : mergeOwnedNpcTrees(current.data || [],data,owned);
    }
  }
  let saved;
  if (targeted && Object.hasOwn(body, "expectedTreeRevision")) {
    saved = await storage.saveTree(tree, body.expectedTreeRevision, attribution, body.responseMode === "revision");
  } else {
    let next = data;
    if (targeted) {
      const current = await storage.getDocument();
      const existing = current.data || [];
      const index = existing.findIndex(entry => String(entry.id || entry.key || "") === tree.id);
      next = index < 0 ? [...existing, tree] : existing.map((entry, i) => i === index ? tree : entry);
    }
    saved = await storage.replaceCollection(next, body?.expectedVersion, attribution);
  }
  scheduleFoundryLiveInvalidation(ctx, env, { campaignId, collections: ["light-sync"], reason: "data:skill-trees", revision: saved.version });
  return json({ ...saved, saved: true, ...(saved.data && {count:saved.data.length}) }, 200, { ...corsHeaders, "Cache-Control": "no-store" });
}

async function handleSkillTreeStateD1Post(body, campaignId, user, isEditor, env, corsHeaders, ctx) {
  if (String(env.SKILL_TREE_WRITES_PAUSED_CAMPAIGNS || "").split(/[,;\s]+/).includes(campaignId)) {
    return json({ ok: false, error: "Progressi in manutenzione. Riprova tra poco.", code: "SKILL_TREE_WRITES_PAUSED" }, 503,
      { ...corsHeaders, "Cache-Control": "no-store", "Retry-After": "60" });
  }
  const storage = skillTreeStorage(env, campaignId);
  const accountId = getAuthenticatedAccountId(user, env);
  const attribution = { updatedAt: new Date().toISOString(), updatedBy: String(user.global_name || user.username || user.sub || ""),
    updatedByDiscordId: String(user.sub || "") };
  let saved;
  if (body?.state && typeof body.state === "object" && !Array.isArray(body.state)) {
    let record = body.state;
    if (JSON.stringify(record).length > 1024 * 1024) return json({ ok: false, error: "Payload too large" }, 413, corsHeaders);
    if (!isEditor) {
      const existing = await storage.getDocument();
      const definitions = (await readDataCollectionDocument("skill-trees", campaignId, env))?.data;
      const owned = await getEditableCharacterIdsForAccount(env, campaignId, accountId);
      const allowed = mergeUserSkillTreeStates(existing.data || [], [record], accountId, definitions, owned)
        .find(entry => entry.id === record.id && sanitizeAccountId(entry.ownerAccountId) === accountId);
      if (!allowed || allowed.scope !== "character" || allowed.shared !== false || !owned.has(skillTreeEditableSubjectId(record.characterId))) return json({ ok: false, error: "Forbidden: progresso non modificabile." }, 403, corsHeaders);
      record = allowed;
    }
    saved = await storage.saveState(record, body.expectedStateRevision, attribution, body.responseMode === 'revision');
  } else {
    if (!Array.isArray(body?.data)) return json({ ok: false, error: "Expected { state: {...} } or { data: [...] }." }, 400, corsHeaders);
    if (JSON.stringify(body.data).length > 1024 * 1024) return json({ ok: false, error: "Payload too large" }, 413, corsHeaders);
    const definitions = !isEditor ? (await readDataCollectionDocument("skill-trees", campaignId, env))?.data : [];
    const next = isEditor ? body.data : mergeUserSkillTreeStates((await storage.getDocument()).data || [], body.data, accountId, definitions,
      await getEditableCharacterIdsForAccount(env, campaignId, accountId));
    saved = await storage.replaceCollection(next, body.expectedVersion, attribution);
  }
  scheduleFoundryLiveInvalidation(ctx, env, { campaignId, collections: ["light-sync"], reason: "data:skill-tree-states", revision: saved.version });
  return json({ ...saved, saved: true, ...(saved.data && {count:saved.data.length}) }, 200, { ...corsHeaders, "Cache-Control": "no-store" });
}

async function handleDataCollectionPost(request, collection, fallbackCampaignId, env, corsHeaders = {}, ctx = null) {
  if (!env.SIGILLO_KV) {
    return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
  }

  const user = await requireUser(request, env, corsHeaders);
  if (user instanceof Response) return user;

  let body;
  try {
    body = await request.json();
  } catch (_) {
    return json({ ok: false, error: "Invalid JSON body" }, 400, corsHeaders);
  }

  const campaignId = sanitizeCampaignId(body?.campaignId || body?.campaign || fallbackCampaignId);
  const isCampaignEditor = await isAuthenticatedCampaignEditor(user, env, campaignId);
  let ownedNpcTreeSubjects = null;
  if (collection === "skill-trees") {
    if (!isCampaignEditor) {
      const owned = await getEditableCharacterIdsForAccount(env, campaignId, getAuthenticatedAccountId(user, env));
      ownedNpcTreeSubjects = new Set([...owned].filter(id => id.startsWith("npc-")));
      if (!ownedNpcTreeSubjects.size) return json({ ok: false, error: "Forbidden: nessun companion di proprietà." }, 403, corsHeaders);
    }
    assertSkillTreeDefinitionWritesAllowed(env, campaignId);
    if (skillTreeDefinitionStorage(env, campaignId)) return handleSkillTreeDefinitionD1Post(body, campaignId, user, env, corsHeaders, ctx, ownedNpcTreeSubjects);
  }
  if (collection === "skill-tree-states") {
    if (String(env.SKILL_TREE_WRITES_PAUSED_CAMPAIGNS || "").split(/[,;\s]+/).includes(campaignId)) {
      return json({ ok: false, error: "Progressi in manutenzione. Riprova tra poco.", code: "SKILL_TREE_WRITES_PAUSED" }, 503,
        { ...corsHeaders, "Cache-Control": "no-store", "Retry-After": "60" });
    }
    if (skillTreeStorage(env, campaignId)) return handleSkillTreeStateD1Post(body, campaignId, user, isCampaignEditor, env, corsHeaders, ctx);
  }
  const isUserScopedCollection = ["calendar", "transformations", "skill-trees", "skill-tree-states", "ability-overrides", "item-overrides", "media-overrides"].includes(collection);
  if (!isCampaignEditor && !isUserScopedCollection) {
    return json({ ok: false, error: "Forbidden: data editing requires campaign editor permissions" }, 403, corsHeaders);
  }

  const skillTreePatch = collection === "skill-trees"
    && body?.tree
    && typeof body.tree === "object"
    && !Array.isArray(body.tree);
  const data = skillTreePatch
    ? [body.tree]
    : Array.isArray(body)
      ? body
      : body?.data;
  if (!Array.isArray(data)) {
    return json({ ok: false, error: "Expected an array, { data: [...] }, or { tree: {...} } for skill trees" }, 400, corsHeaders);
  }

  const serializedData = JSON.stringify(data);
  if (serializedData.length > 1024 * 1024) {
    return json({ ok: false, error: "Payload too large" }, 413, corsHeaders);
  }

  const key = dataCollectionKey(collection, campaignId);
  const existing = safeJsonParse(await env.SIGILLO_KV.get(key)) || {};
  const existingData = Array.isArray(existing.data) ? existing.data : [];
  const expectedVersion = Number(body?.expectedVersion);
  const currentVersion = Number(existing.version || 0);
  if (ownedNpcTreeSubjects && (!Number.isInteger(body?.expectedVersion) || body.expectedVersion < 0)) {
    return json({ok: false, error: "Ricarica gli alberi prima di salvare.", code: "VERSION_CONFLICT"}, 409, corsHeaders);
  }
  if (collection === "skill-tree-states" && (typeof body?.expectedVersion !== "number" || !Number.isInteger(expectedVersion) || expectedVersion < 0)) {
    return json({ok: false, error: "Ricarica la pagina per leggere i progressi prima di salvarli.", code: "VERSION_CONFLICT", collection, campaignId, currentVersion}, 409, corsHeaders);
  }
  if (Number.isFinite(expectedVersion) && expectedVersion !== currentVersion) {
    return json({
      ok: false,
      error: "Data conflict: online data changed since this editor loaded. Reload before saving.",
      code: "VERSION_CONFLICT",
      collection,
      campaignId,
      currentVersion,
      expectedVersion,
      updatedAt: existing.updatedAt || null,
      updatedBy: existing.updatedBy || null,
    }, 409, corsHeaders);
  }

  const authenticatedAccountId = getAuthenticatedAccountId(user, env);
  let nextData = collection === "transformations" && !isCampaignEditor
    ? mergeUserTransformations(existingData, data, authenticatedAccountId)
    : collection === "skill-tree-states" && !isCampaignEditor
      ? mergeUserSkillTreeStates(existingData, data, authenticatedAccountId, (await readDataCollectionDocument("skill-trees", campaignId, env))?.data,
        await getEditableCharacterIdsForAccount(env, campaignId, authenticatedAccountId))
      : collection === "calendar" && !isCampaignEditor
        ? mergeUserCalendarNotes(existingData, data, authenticatedAccountId, user)
      : ["ability-overrides", "item-overrides", "media-overrides"].includes(collection) && !isCampaignEditor
        ? await mergeUserOwnedOverrides(existingData, data, authenticatedAccountId, env, campaignId, collection)
        : data;

  if (skillTreePatch) {
    const treeId = String(body.tree.id || "").trim().slice(0, 180);
    if (!treeId) {
      return json({ ok: false, error: "Skill tree id is required" }, 400, corsHeaders);
    }
    let nextTree = { ...body.tree, id: treeId };
    const existingIndex = existingData.findIndex((entry) => String(entry?.id || "") === treeId);
    if (ownedNpcTreeSubjects && !canWriteOwnedNpcTree(nextTree, existingData[existingIndex], ownedNpcTreeSubjects)) {
      return json({ok: false, error: "Forbidden: albero non appartenente a un tuo companion."}, 403, corsHeaders);
    }
    if (existingData[existingIndex]?.tree && !nextTree.tree) nextTree = {...existingData[existingIndex],tree:nextTree};
    nextData = existingIndex >= 0
      ? existingData.map((entry, index) => index === existingIndex ? nextTree : entry)
      : [...existingData, nextTree];
  } else if (ownedNpcTreeSubjects) {
    nextData = !Array.isArray(existing.data) && body.staticTreeId
      ? await initialOwnedSkillTrees(env,campaignId,body.staticTreeId,data,ownedNpcTreeSubjects)
      : mergeOwnedNpcTrees(existingData, data, ownedNpcTreeSubjects);
  }

  const removedTransformationMedia = collection === "transformations"
    ? getRemovedTransformationMediaKeys(existingData, nextData)
    : [];
  if (collection === "transformations") {
    nextData = normalizeTransformationRecords(existingData, nextData);
  }
  if (collection === "items") {
    if (nextData.length > 2000) return json({ ok: false, error: "Il catalogo supera il limite di 2000 oggetti." }, 413, corsHeaders);
    nextData = normalizeCampaignItemsForSiteSave(existingData, nextData);
  }

  const now = new Date().toISOString();
  const doc = {
    version: currentVersion + 1,
    collection,
    campaignId,
    updatedAt: now,
    updatedBy: String(user.global_name || user.username || user.sub || ""),
    updatedByDiscordId: String(user.sub || ""),
    data: nextData,
  };

  await env.SIGILLO_KV.put(key, JSON.stringify(doc));
  if (collection === "items") {
    const pendingItems = nextData.filter((record) => record?.sync?.pendingFoundry === true);
    if (pendingItems.length) {
      scheduleFoundryLiveInvalidation(ctx, env, {
        campaignId,
        worldIds: pendingItems.map((record) => record?.foundry?.worldId).filter(Boolean),
        collections: ["campaign-items"],
        reason: "campaign-items-site-save",
        revision: doc.version,
      });
    }
  } else if ([
    "transformations",
    "skill-trees",
    "skill-tree-states",
    "ability-overrides",
    "item-overrides",
    "media-overrides",
  ].includes(collection)) {
    scheduleFoundryLiveInvalidation(ctx, env, {
      campaignId,
      collections: ["light-sync"],
      reason: `data:${collection}`,
      revision: doc.version,
    });
  }

  const deletedMedia = [];
  const failedMediaDeletes = [];
  if (collection === "transformations" && env.MEDIA_BUCKET) {
    for (const mediaKey of removedTransformationMedia) {
      try {
        await env.MEDIA_BUCKET.delete(mediaKey);
        deletedMedia.push(mediaKey);
      } catch (error) {
        failedMediaDeletes.push({
          key: mediaKey,
          error: String(error?.message || error),
        });
      }
    }
  }

  return json({
    ok: true,
    saved: true,
    collection,
    campaignId,
    version: doc.version,
    updatedAt: doc.updatedAt,
    count: nextData.length,
    deletedMedia,
    failedMediaDeletes,
  }, 200, corsHeaders);
}

async function handleAssetCleanupDryRun(request, fallbackCampaignId, env, corsHeaders = {}) {
  if (!env.SIGILLO_KV) {
    return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
  }
  const user = await requireUser(request, env, corsHeaders);
  if (user instanceof Response) return user;

  const url = new URL(request.url);
  const campaignId = sanitizeCampaignId(url.searchParams.get("campaign") || fallbackCampaignId);
  if (!(await isAuthenticatedCampaignEditor(user, env, campaignId))) {
    return json({ ok: false, error: "Forbidden: cleanup requires campaign editor permissions" }, 403, corsHeaders);
  }

  const plan = await buildAssetCleanupPlan(campaignId, env);
  return json({ ok: true, ...plan }, 200, corsHeaders);
}

async function handleAssetCleanupApply(request, fallbackCampaignId, env, corsHeaders = {}) {
  if (!env.SIGILLO_KV) {
    return json({ ok: false, error: "Missing env.SIGILLO_KV" }, 500, corsHeaders);
  }
  if (!env.MEDIA_BUCKET) {
    return json({ ok: false, error: "Missing env.MEDIA_BUCKET" }, 500, corsHeaders);
  }
  const user = await requireUser(request, env, corsHeaders);
  if (user instanceof Response) return user;

  let body;
  try {
    body = await request.json();
  } catch (_) {
    return json({ ok: false, error: "Invalid JSON body" }, 400, corsHeaders);
  }

  const campaignId = sanitizeCampaignId(body?.campaignId || body?.campaign || fallbackCampaignId);
  if (!(await isAuthenticatedCampaignEditor(user, env, campaignId))) {
    return json({ ok: false, error: "Forbidden: cleanup requires campaign editor permissions" }, 403, corsHeaders);
  }

  const selectedKvIds = new Set(normalizeCleanupStringArray(body?.kvIds || [], 320));
  const selectedR2Keys = new Set(normalizeCleanupStringArray(body?.r2Keys || [], 260).map(sanitizeMediaKey).filter(Boolean));
  if (!selectedKvIds.size && !selectedR2Keys.size) {
    return json({ ok: false, error: "No cleanup candidates selected" }, 400, corsHeaders);
  }

  const plan = await buildAssetCleanupPlan(campaignId, env);
  const allowedKv = new Map(plan.kvCandidates.map((candidate) => [candidate.id, candidate]));
  const allowedR2 = new Map(plan.r2Candidates.map((candidate) => [candidate.key, candidate]));
  const rejected = [];
  const kvByCollection = new Map();
  const r2Keys = [];

  selectedKvIds.forEach((id) => {
    const candidate = allowedKv.get(id);
    if (!candidate) {
      rejected.push({ type: "kv", id, reason: "Not in dry-run candidates" });
      return;
    }
    if (!kvByCollection.has(candidate.collection)) kvByCollection.set(candidate.collection, []);
    kvByCollection.get(candidate.collection).push(candidate);
  });

  selectedR2Keys.forEach((key) => {
    const candidate = allowedR2.get(key);
    if (!candidate) {
      rejected.push({ type: "r2", key, reason: "Not in dry-run candidates or still referenced" });
      return;
    }
    r2Keys.push(key);
  });

  const updatedCollections = [];
  for (const [collection, candidates] of kvByCollection.entries()) {
    const doc = await readDataCollectionDocument(collection, campaignId, env);
    const data = Array.isArray(doc?.data) ? doc.data : [];
    const before = data.length;
    const removeKeys = new Set(candidates.map((candidate) => candidate.matchKey));
    const nextData = data.filter((entry) => !removeKeys.has(getCleanupRecordMatchKey(collection, entry)));
    if (nextData.length === before) continue;
    await writeDataCollectionDocument(collection, campaignId, nextData, user, env, doc.version);
    updatedCollections.push({ collection, removed: before - nextData.length });
  }

  const deletedR2 = [];
  for (const key of r2Keys) {
    await env.MEDIA_BUCKET.delete(key);
    deletedR2.push(key);
  }

  return json({
    ok: true,
    campaignId,
    deletedKv: updatedCollections.reduce((sum, entry) => sum + entry.removed, 0),
    deletedR2: deletedR2.length,
    updatedCollections,
    deletedR2Keys: deletedR2,
    rejected,
  }, 200, corsHeaders);
}

async function writeDataCollectionDocument(collection, campaignId, data, user, env, expectedVersion) {
  if (collection === "skill-trees") {
    assertSkillTreeDefinitionWritesAllowed(env, campaignId);
    const storage = skillTreeDefinitionStorage(env, campaignId);
    if (storage) return storage.replaceCollection(data, expectedVersion, { updatedAt: new Date().toISOString(),
      updatedBy: String(user?.global_name || user?.username || user?.sub || "cleanup"), updatedByDiscordId: String(user?.sub || "") });
  }
  if (collection === "skill-tree-states") {
    if (String(env.SKILL_TREE_WRITES_PAUSED_CAMPAIGNS || "").split(/[,;\s]+/).includes(campaignId)) {
      throw new PollStorageError("Progressi in manutenzione.", 503, "SKILL_TREE_WRITES_PAUSED");
    }
    const storage = skillTreeStorage(env, campaignId);
    if (storage) return storage.replaceCollection(data, expectedVersion, { updatedAt: new Date().toISOString(),
      updatedBy: String(user?.global_name || user?.username || user?.sub || "cleanup"), updatedByDiscordId: String(user?.sub || "") });
  }
  const key = dataCollectionKey(collection, campaignId);
  const existing = safeJsonParse(await env.SIGILLO_KV.get(key)) || {};
  const now = new Date().toISOString();
  const doc = {
    version: Number(existing.version || 0) + 1,
    collection,
    campaignId,
    updatedAt: now,
    updatedBy: String(user?.global_name || user?.username || user?.sub || "cleanup"),
    updatedByDiscordId: String(user?.sub || ""),
    data,
  };
  await env.SIGILLO_KV.put(key, JSON.stringify(doc));
  return doc;
}

function normalizeCleanupStringArray(value, maxLength = 260) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value
    .map((entry) => String(entry || "").trim())
    .filter((entry) => entry && entry.length <= maxLength && !/[\r\n]/.test(entry))
  )];
}

async function buildAssetCleanupPlan(campaignId, env) {
  const archiveDoc = await readDataCollectionDocument("asset-sync-archive", campaignId, env);
  const archive = Array.isArray(archiveDoc?.data) ? archiveDoc.data : [];
  const collections = [
    "media-overrides",
    "ability-overrides",
    "item-overrides",
    "asset-registry",
    "characters",
    "items",
    "bestiary",
    "skill-trees",
    "transformations",
  ];
  const docs = {};
  for (const collection of collections) {
    docs[collection] = await readDataCollectionDocument(collection, campaignId, env);
  }

  const liveReferences = buildLiveMediaReferenceIndex(docs, archive);
  const kvCandidates = [];
  const blockedKv = [];
  const r2ByKey = new Map();
  const blockedR2 = new Map();

  for (const archived of archive) {
    const sourceCandidates = getArchivedKvCandidates(archived, docs);
    if (!sourceCandidates.length) {
      blockedKv.push({
        archiveId: archived?.id || "",
        label: archived?.label || "",
        reason: "No matching live override found",
      });
    }
    sourceCandidates.forEach((candidate) => kvCandidates.push(candidate));

    getArchivedMediaKeys(archived).forEach((key) => {
      const references = liveReferences.get(key) || [];
      if (references.length) {
        blockedR2.set(key, {
          key,
          label: archived?.label || "",
          references,
          reason: "Still referenced by live data",
        });
        return;
      }
      if (!r2ByKey.has(key)) {
        r2ByKey.set(key, {
          key,
          label: archived?.label || "",
          archiveIds: [],
        });
      }
      r2ByKey.get(key).archiveIds.push(archived?.id || "");
    });
  }

  return {
    campaignId,
    archiveCount: archive.length,
    kvCandidates,
    r2Candidates: Array.from(r2ByKey.values()).sort((a, b) => a.key.localeCompare(b.key)),
    blockedKv,
    blockedR2: Array.from(blockedR2.values()).sort((a, b) => a.key.localeCompare(b.key)),
    counts: {
      kvCandidates: kvCandidates.length,
      r2Candidates: r2ByKey.size,
      blockedKv: blockedKv.length,
      blockedR2: blockedR2.size,
    },
  };
}

function getArchivedKvCandidates(archived, docs) {
  const integrityStatus = sanitizeAssetToken(archived?.integrityStatus || archived?.record?.integrityStatus || "");
  if (!["legacy", "orphan", "partial"].includes(integrityStatus)) return [];
  const entityType = sanitizeAssetToken(archived?.entityType || archived?.record?.entityType || "");
  if (entityType === "ability") return findArchivedOverrideCandidates("ability-overrides", archived, docs["ability-overrides"]);
  if (entityType === "item") return findArchivedOverrideCandidates("item-overrides", archived, docs["item-overrides"]);
  if (entityType === "player" || entityType === "companion") return findArchivedMediaOverrideCandidates(archived, docs["media-overrides"]);
  return [];
}

function findArchivedOverrideCandidates(collection, archived, doc) {
  const data = Array.isArray(doc?.data) ? doc.data : [];
  const record = archived?.record || {};
  const foundry = record.foundry || {};
  const actorId = String(foundry.actorId || "").trim();
  const itemId = String(foundry.itemId || "").trim();
  const slot = sanitizeAssetToken(archived?.slot || record.slot || "");
  const candidates = [];
  data.forEach((entry) => {
    const sameActor = actorId && String(entry?.actorId || "").trim() === actorId;
    const sameItem = itemId && String(entry?.itemId || entry?.abilityId || "").trim() === itemId;
    if (!sameActor || !sameItem) return;
    if (slot === "description" && !entry?.description) return;
    if ((slot === "image" || slot === "icon") && !entry?.image) return;
    candidates.push({
      id: `${collection}:${getCleanupRecordMatchKey(collection, entry)}:${slot}`,
      collection,
      archiveId: archived?.id || "",
      assetId: archived?.assetId || "",
      label: archived?.label || entry?.itemName || entry?.abilityName || "",
      slot,
      matchKey: getCleanupRecordMatchKey(collection, entry),
      actorId,
      itemId,
    });
  });
  return candidates;
}

function findArchivedMediaOverrideCandidates(archived, doc) {
  const data = Array.isArray(doc?.data) ? doc.data : [];
  const record = archived?.record || {};
  const foundry = record.foundry || {};
  const actorId = String(foundry.actorId || "").trim();
  const entityType = sanitizeAssetToken(archived?.entityType || record.entityType || "");
  const slot = sanitizeAssetToken(archived?.slot || record.slot || "");
  const candidates = [];
  data.forEach((entry) => {
    if (entityType && sanitizeAssetToken(entry?.entityType || "") !== entityType) return;
    if (actorId && String(entry?.actorId || "").trim() !== actorId) return;
    const images = entry?.images || {};
    const hasSlot = slot === "avatar"
      ? Boolean(images.avatar || images.portrait)
      : slot === "token"
        ? Boolean(images.token)
        : false;
    if (!hasSlot) return;
    candidates.push({
      id: `media-overrides:${getCleanupRecordMatchKey("media-overrides", entry)}:${slot}`,
      collection: "media-overrides",
      archiveId: archived?.id || "",
      assetId: archived?.assetId || "",
      label: archived?.label || entry?.name || "",
      slot,
      matchKey: getCleanupRecordMatchKey("media-overrides", entry),
      actorId,
    });
  });
  return candidates;
}

function getCleanupRecordMatchKey(collection, entry) {
  if (!entry || typeof entry !== "object") return "";
  if (collection === "ability-overrides") {
    return [
      entry.actorId || "",
      entry.abilityId || "",
      entry.key || entry.id || "",
    ].join("|");
  }
  if (collection === "item-overrides") {
    return [
      entry.actorId || "",
      entry.itemId || "",
      entry.key || entry.id || "",
    ].join("|");
  }
  if (collection === "media-overrides") {
    return [
      entry.entityType || "",
      entry.actorId || "",
      entry.entityId || entry.key || entry.id || "",
    ].join("|");
  }
  return String(entry.id || entry.key || "");
}

function getArchivedMediaKeys(archived) {
  const values = [
    archived?.record?.siteValue,
    archived?.record?.foundryValue,
    archived?.siteValue,
    archived?.foundryValue,
  ];
  const keys = new Set();
  values.forEach((value) => {
    const key = extractMediaKeyFromValue(value);
    if (key) keys.add(key);
  });
  return Array.from(keys);
}

function extractMediaKeyFromValue(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  if (!/\.(webp|png|jpe?g|gif|avif)(\?|$)/i.test(raw)) return "";
  let text = raw.replace(/\\/g, "/");
  try {
    const url = new URL(text);
    text = url.pathname;
  } catch (_) {
    // Keep path-like values as-is.
  }
  text = decodeURIComponent(text)
    .replace(/^\/+/, "")
    .replace(/^media\//, "")
    .split("?")[0]
    .split("#")[0];
  return sanitizeMediaKey(text);
}

function buildLiveMediaReferenceIndex(docs, archive) {
  const archivedValues = new Set();
  (Array.isArray(archive) ? archive : []).forEach((entry) => {
    [entry?.record?.siteValue, entry?.record?.foundryValue, entry?.siteValue, entry?.foundryValue].forEach((value) => {
      const key = extractMediaKeyFromValue(value);
      if (key) archivedValues.add(key);
    });
  });

  const references = new Map();
  Object.entries(docs || {}).forEach(([collection, doc]) => {
    const data = Array.isArray(doc?.data) ? doc.data : [];
    data.forEach((entry, index) => {
      collectMediaKeysFromValue(entry).forEach((key) => {
        if (!archivedValues.has(key)) return;
        if (!references.has(key)) references.set(key, []);
        references.get(key).push({
          collection,
          index,
          id: String(entry?.id || entry?.key || ""),
          label: String(entry?.name || entry?.label || entry?.itemName || entry?.abilityName || ""),
        });
      });
    });
  });
  return references;
}

function collectMediaKeysFromValue(value, keys = new Set()) {
  if (typeof value === "string") {
    const key = extractMediaKeyFromValue(value);
    if (key) keys.add(key);
    return keys;
  }
  if (Array.isArray(value)) {
    value.forEach((item) => collectMediaKeysFromValue(item, keys));
    return keys;
  }
  if (value && typeof value === "object") {
    Object.values(value).forEach((item) => collectMediaKeysFromValue(item, keys));
  }
  return keys;
}

function normalizeTransformationRecords(existingData, nextData) {
  const existingById = new Map((Array.isArray(existingData) ? existingData : [])
    .filter((entry) => entry && typeof entry === "object")
    .map((entry) => [String(entry.id || ""), entry]));

  return (Array.isArray(nextData) ? nextData : []).map((entry) => {
    if (!entry || typeof entry !== "object") return entry;
    const id = String(entry.id || "");
    const previous = existingById.get(id) || null;
    const previousImage = String(previous?.tokenImage || previous?.image || "").trim();
    const nextImage = String(entry.tokenImage || entry.image || "").trim();
    const previousRevision = normalizePositiveRevision(previous?.revision || previous?.imageRevision);
    const submittedRevision = normalizePositiveRevision(entry.revision || entry.imageRevision);
    const revision = previous && previousImage !== nextImage
      ? Math.max(previousRevision + 1, submittedRevision)
      : Math.max(previousRevision, submittedRevision);

    return {
      ...entry,
      revision,
    };
  });
}

function getRemovedTransformationMediaKeys(existingData, nextData) {
  const current = collectTransformationMediaKeys(existingData);
  const next = collectTransformationMediaKeys(nextData);
  return Array.from(current).filter((key) => !next.has(key));
}

function collectTransformationMediaKeys(records) {
  const keys = new Set();
  for (const entry of Array.isArray(records) ? records : []) {
    const key = extractMediaKeyFromValue(entry?.tokenImage || entry?.image || "");
    if (!key) continue;
    if (key.includes("/transformations/") || key.includes("/companion-transformations/")) {
      keys.add(key);
    }
  }
  return keys;
}

function normalizePositiveRevision(value) {
  const revision = Math.floor(Number(value));
  return Number.isFinite(revision) && revision > 0 ? revision : 1;
}

function mergeUserTransformations(existingData, submittedData, accountId) {
  const cleanAccountId = sanitizeAccountId(accountId);
  if (!cleanAccountId) return existingData;
  const belongsToUser = (entry) => sanitizeAccountId(entry?.ownerAccountId || entry?.accountId || "") === cleanAccountId;
  const kept = (Array.isArray(existingData) ? existingData : []).filter((entry) => !belongsToUser(entry));
  const own = (Array.isArray(submittedData) ? submittedData : [])
    .filter((entry) => entry && typeof entry === "object" && belongsToUser(entry))
    .map((entry) => ({
      ...entry,
      ownerAccountId: cleanAccountId,
    }));
  return [...kept, ...own];
}

function isSharedSkillTreeDefinition(entry) {
  const tree = entry?.tree && typeof entry.tree === "object" ? entry.tree : entry;
  if (!tree || typeof tree !== "object") return false;
  const scope = String(tree.scope || entry.scope || tree.treeScope || entry.treeScope || tree.visibility || "").trim().toLowerCase();
  const key = String(entry.id || entry.key || entry.treeKey || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return tree.shared === true || entry.shared === true || tree.campaignShared === true || entry.campaignShared === true
    || tree.global === true || entry.global === true
    || ["campaign", "campagna", "shared", "condiviso", "global"].includes(scope)
    || /^(campaign|campagna)(-|$)|^(shared|condiviso)-/.test(key);
}

function isSharedSkillTreeStateEntry(entry, sharedTreeKeys = new Set()) {
  if (!entry || typeof entry !== "object") return false;
  const scope = String(entry.scope || entry.stateScope || entry.visibility || "").trim().toLowerCase();
  const characterId = sanitizeAssetId(entry.characterId || entry.subjectId || "").replace(/^_+|_+$/g, "");
  return entry.shared === true
    || entry.campaignShared === true
    || entry.global === true
    || sharedTreeKeys.has(sanitizeAssetToken(entry.treeKey))
    || ["campaign", "campagna", "shared", "condiviso", "global"].includes(scope)
    || ["campaign", "campagna", "global", "all", "tutti"].includes(characterId);
}

function mergeUserSkillTreeStates(existingData, submittedData, accountId, trees = [], ownedSubjects = new Set()) {
  const cleanAccountId = sanitizeAccountId(accountId);
  if (!cleanAccountId) return existingData;
  const belongsToUser = (entry) => String(entry?.characterId || "").startsWith("npc-")
    ? ownedSubjects.has(String(entry.characterId))
    : sanitizeAccountId(entry?.ownerAccountId || entry?.accountId || "") === cleanAccountId;
  const sharedTreeKeys = new Set((Array.isArray(trees) ? trees : []).filter(isSharedSkillTreeDefinition)
    .map(entry => sanitizeAssetToken(entry.id || entry.key || entry.treeKey)).filter(Boolean));
  const isShared = entry => isSharedSkillTreeStateEntry(entry, sharedTreeKeys)
    || isSharedSkillTreeDefinition({id: entry?.treeKey});
  const kept = (Array.isArray(existingData) ? existingData : []).filter((entry) => isShared(entry) || !belongsToUser(entry));
  const protectedKeys = new Set(kept.flatMap(entry => [entry?.id, entry?.key]).filter(Boolean).map(String));
  const subjectKey = entry => entry?.treeKey && (entry.characterId || entry.subjectId)
    ? JSON.stringify([sanitizeAssetToken(entry.treeKey), skillTreeEditableSubjectId(entry.characterId || entry.subjectId)]) : '';
  const protectedSubjects = new Set(kept.map(subjectKey).filter(Boolean));
  const own = (Array.isArray(submittedData) ? submittedData : [])
    .filter((entry) => entry && typeof entry === "object" && belongsToUser(entry) && !isShared(entry)
      && !protectedSubjects.has(subjectKey(entry))
      && ![entry.id, entry.key].some(key => key && protectedKeys.has(String(key))))
    .map((entry) => ({
      ...entry,
      ownerAccountId: cleanAccountId,
      scope: "character",
      shared: false,
      unlocked: normalizeStringList(entry.unlocked || entry.unlockedNodeIds || []).slice(0, 500),
    }));
  return [...kept, ...own];
}

function mergeUserCalendarNotes(existingData, submittedData, accountId, user = {}) {
  const cleanAccountId = sanitizeAccountId(accountId);
  if (!cleanAccountId) return existingData;
  const displayName = String(user.global_name || user.username || user.sub || "").trim();
  const belongsToUser = (entry) => (
    entry?.type === "note"
    && sanitizeAccountId(entry?.ownerAccountId || entry?.accountId || "") === cleanAccountId
  );
  const kept = (Array.isArray(existingData) ? existingData : []).filter((entry) => !belongsToUser(entry));
  const own = (Array.isArray(submittedData) ? submittedData : [])
    .filter((entry) => entry && typeof entry === "object" && belongsToUser(entry))
    .map((entry) => ({
      type: "note",
      id: sanitizeAssetId(entry.id) || `note-${crypto.randomUUID()}`,
      date: sanitizeCalendarDateKey(entry.date),
      title: String(entry.title || "").trim().slice(0, 160),
      text: String(entry.text || "").trim().slice(0, 4000),
      visibility: entry.visibility === "private" ? "private" : "shared",
      ownerAccountId: cleanAccountId,
      ownerDiscordId: String(user.sub || entry.ownerDiscordId || "").trim(),
      ownerName: String(entry.ownerName || displayName).trim().slice(0, 80),
      updatedAt: String(entry.updatedAt || new Date().toISOString())
    }))
    .filter((entry) => entry.date && (entry.title || entry.text));
  return [...kept, ...own];
}

function sanitizeCalendarDateKey(value) {
  const clean = String(value || "").trim();
  return /^-?\d{1,8}-\d{1,4}-\d{1,4}$/.test(clean) ? clean : "";
}

async function mergeUserOwnedOverrides(existingData, submittedData, accountId, env, campaignId, collection) {
  const cleanAccountId = sanitizeAccountId(accountId);
  if (!cleanAccountId) return existingData;

  const ownedCharacterIds = await getEditableCharacterIdsForAccount(env, campaignId, cleanAccountId);
  if (!ownedCharacterIds.size) return existingData;

  const isOwned = (entry) => isUserOwnedOverrideEntry(entry, collection, cleanAccountId, ownedCharacterIds);
  const kept = (Array.isArray(existingData) ? existingData : []).filter((entry) => !isOwned(entry));
  const own = (Array.isArray(submittedData) ? submittedData : [])
    .filter((entry) => entry && typeof entry === "object" && isOwned(entry))
    .map((entry) => ({
      ...entry,
      ownerAccountId: entry.ownerAccountId || cleanAccountId,
    }));
  return [...kept, ...own];
}

function isUserOwnedOverrideEntry(entry, collection, accountId, ownedCharacterIds) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false;
  const cleanAccountId = sanitizeAccountId(accountId);
  const explicitOwner = sanitizeAccountId(entry.ownerAccountId || entry.accountId || "");
  if (explicitOwner && explicitOwner !== cleanAccountId) return false;

  const candidateCharacterIds = [
    entry.characterId,
    entry.ownerCharacterId,
    collection === "media-overrides" && entry.entityType === "player" ? entry.entityId : "",
  ].map(sanitizeAssetToken).filter(Boolean);

  if (candidateCharacterIds.some((id) => ownedCharacterIds.has(id))) return true;

  const key = sanitizeAssetId(entry.key || entry.id || "");
  return [...ownedCharacterIds].some((characterId) => (
    key === characterId
    || key.startsWith(`${characterId}:`)
    || key.startsWith(`player:${characterId}`)
    || key.startsWith(`companion:${characterId}-`)
  ));
}

async function getEditableCharacterIdsForAccount(env, campaignId, accountId) {
  const cleanAccountId = sanitizeAccountId(accountId);
  const ids = new Set();
  if (!cleanAccountId || !env.SIGILLO_KV) return ids;

  const addId = (value) => {
    const id = sanitizeAssetToken(value);
    if (id) ids.add(id);
  };

  const charactersDoc = safeJsonParse(await env.SIGILLO_KV.get(dataCollectionKey("characters", campaignId))) || {};
  const characters = Array.isArray(charactersDoc.data) ? charactersDoc.data : [];
  for (const character of characters) {
    const ownerAccountId = sanitizeAccountId(character?.accountId || character?.ownerAccountId || "");
    if (ownerAccountId === cleanAccountId) addId(character?.id || character?.characterId || character?.name);
  }

  const inventoryRaw = await getCampaignKv(
    env.SIGILLO_KV,
    inventoryKey(campaignId),
    sanitizeCampaignId(campaignId) === DEFAULT_CAMPAIGN_ID ? "inventory/latest" : ""
  );
  const inventory = safeJsonParse(inventoryRaw) || {};
  const actors = [
    ...(Array.isArray(inventory.actors) ? inventory.actors : []),
    ...(Array.isArray(inventory.players) ? inventory.players : []),
  ];
  for (const actor of actors) {
    const ownerAccountId = sanitizeAccountId(actor?.ownerAccountId || actor?.accountId || "");
    if (ownerAccountId === cleanAccountId) addId(actor?.ownerCharacterId || actor?.characterId || actor?.id || actor?.name);
  }

  const companions = Array.isArray(inventory.companions) ? inventory.companions : [];
  for (const companion of companions) {
    const ownerAccountId = sanitizeAccountId(companion?.ownerAccountId || companion?.accountId || "");
    if (ownerAccountId === cleanAccountId) addId(companion?.ownerCharacterId || companion?.characterId);
  }

  // Use current campaign ownership, never a client-supplied owner on a tree record.
  const managed = safeJsonParse(await env.SIGILLO_KV.get(managedActorIndexKey(campaignId))) || {};
  const assignments = playerOwnership(await directoryPlayerRows(env, campaignId));
  for (const actor of Array.isArray(managed.data) ? managed.data : []) {
    const assigned = assignments.get(actor?.ownerCharacterId);
    const owners = assigned !== undefined ? [assigned] : (actor?.ownerAccountIds || []).map(sanitizeAccountId);
    const subject = managedNpcSkillTreeSubject(actor);
    if (subject && owners.includes(cleanAccountId)) ids.add(subject);
    if (actor.relationshipType === "player" && owners.includes(cleanAccountId)) addId(actor.ownerCharacterId);
  }

  for (const [id, owner] of assignments) {
    if (owner === cleanAccountId) ids.add(id);
    else ids.delete(id);
  }
  return ids;
}

async function canAuthenticatedUserUploadMedia(user, env, campaignId, folder, filename) {
  const accountId = getAuthenticatedAccountId(user, env);
  const parts = String(folder || "").split("/");
  const root = parts[0] || "";

  if (root === "managed-actors") {
    await prepareRosterReader(user, env, campaignId);
    const worldId = sanitizeManagedActorId(parts[1] || "");
    const actorId = sanitizeManagedActorId(parts[2] || "");
    if (!worldId || !actorId || !env.SIGILLO_KV) return false;
    const actor = safeJsonParse(await env.SIGILLO_KV.get(managedActorDocumentKey(campaignId, worldId, actorId)));
    return isManagedActorOwner(actor, user, env);
  }

  const ownedCharacterIds = await getEditableCharacterIdsForAccount(env, campaignId, accountId);
  if (!ownedCharacterIds.size) return false;

  if (root === "skill-trees" && parts.length === 2) {
    const definitions = (await readDataCollectionDocument("skill-trees", campaignId, env))?.data;
    const tree = (Array.isArray(definitions) ? definitions : []).find(entry => String(entry.id || entry.key || "") === parts[1]);
    return Boolean(tree && ownedCharacterIds.has(personalNpcSkillTreeOwner(tree)));
  }

  if (folder === "transformations" || folder.startsWith("transformations/")) return true;
  if (folder === "companion-transformations" || folder.startsWith("companion-transformations/")) return true;

  const scopedCharacterId = sanitizeAssetToken(parts[1] || "");

  if (["ability-overrides", "item-overrides", "companions"].includes(root)) {
    return Boolean(scopedCharacterId && ownedCharacterIds.has(scopedCharacterId));
  }

  if (root === "players") {
    const name = String(filename || "").replace(/\.webp$/i, "");
    return [...ownedCharacterIds].some((characterId) => (
      name === characterId
      || name.startsWith(`${characterId}-`)
      || name.startsWith(`${characterId}_`)
    ));
  }

  return false;
}
function requireInventorySyncSecret(request, env, corsHeaders = {}) {
  const expected = String(env.INVENTORY_SYNC_SECRET || "").trim();
  if (!expected) {
    return json({ ok: false, error: "Foundry sync is not configured" }, 503, corsHeaders);
  }

  const provided = String(
    request.headers.get("X-Cripta-Inventory-Secret") ||
    request.headers.get("X-Inventory-Sync-Secret") ||
    ""
  ).trim();

  if (provided && provided === expected && !isFoundryV14Request(request)) {
    return json({ ok: false, error: "Unsupported Foundry sync contract", code: "CONTRACT_UNSUPPORTED" }, 426, corsHeaders);
  }
  if (provided && provided === expected) return true;
  return json({ ok: false, error: "Unauthorized inventory sync" }, 401, corsHeaders);
}

async function handleMediaUpload(request, env, corsHeaders = {}) {
  if (!env.MEDIA_BUCKET) {
    return json({ ok: false, error: "Missing env.MEDIA_BUCKET" }, 500, corsHeaders);
  }

  let user = null;

  const contentLength = Number(request.headers.get("Content-Length") || "0");
  const maxBytes = 5 * 1024 * 1024;
  if (contentLength && contentLength > maxBytes) {
    return json({ ok: false, error: "File too large: max 5 MB" }, 413, corsHeaders);
  }

  const form = await request.formData();
  const file = form.get("file");
  if (!(file instanceof File)) {
    return json({ ok: false, error: "Missing file" }, 400, corsHeaders);
  }
  if (file.size > maxBytes) {
    return json({ ok: false, error: "File too large: max 5 MB" }, 413, corsHeaders);
  }
  if (!String(file.type || "").startsWith("image/")) {
    return json({ ok: false, error: "Unsupported file type: expected image/*" }, 415, corsHeaders);
  }

  const url = new URL(request.url);
  const campaignId = getCampaignIdFromBodyOrUrl(
    { campaignId: form.get("campaignId") || form.get("campaign") },
    url
  );
  const folder = sanitizeMediaFolder(form.get("folder") || url.searchParams.get("folder") || "items");
  if (!folder) {
    return json({ ok: false, error: "Invalid media folder" }, 400, corsHeaders);
  }

  const requestedName = String(form.get("filename") || file.name || "").trim();
  const filename = sanitizeWebpFilename(requestedName || "image.webp");
  if (!filename) {
    return json({ ok: false, error: "Invalid filename: expected .webp" }, 400, corsHeaders);
  }

  const isManagedActorFolder = folder.startsWith("managed-actors/");
  const foundrySyncAuthorized = (isManagedActorFolder || folder === "items") && isFoundrySyncSecretAuthorized(request, env);
  if (!foundrySyncAuthorized) {
    user = await requireUser(request, env, corsHeaders);
    if (user instanceof Response) return user;
  }
  if (folder === "poll-icons" && !isAuthenticatedGlobalAdmin(user, env)) {
    return json({ ok: false, error: "Solo l’admin può caricare le icone dei sondaggi." }, 403, corsHeaders);
  }
  const isCampaignEditor = foundrySyncAuthorized || (isManagedActorFolder
    ? await isAuthenticatedCampaignContentEditor(user, env, campaignId)
    : await isAuthenticatedCampaignEditor(user, env, campaignId));
  if (!isCampaignEditor && !(await canAuthenticatedUserUploadMedia(user, env, campaignId, folder, filename))) {
    return json({ ok: false, error: "Forbidden: media upload requires campaign editor permissions" }, 403, corsHeaders);
  }

  const key = mediaStorageKey(campaignId, folder, filename);
  const bytes = await file.arrayBuffer();
  await env.MEDIA_BUCKET.put(key, bytes, {
    httpMetadata: {
      contentType: "image/webp",
      cacheControl: mediaCacheControlForKey(key),
    },
    customMetadata: {
      uploadedBy: foundrySyncAuthorized ? "foundry-sync" : getAuthenticatedAccountId(user, env),
      campaignId,
      originalName: String(file.name || ""),
      uploadedAt: new Date().toISOString(),
    },
  });
  const stored = await env.MEDIA_BUCKET.head(key);
  if (!stored || stored.size !== bytes.byteLength) {
    return json(
      {
        ok: false,
        error: "R2 upload verification failed",
        key,
        expectedSize: bytes.byteLength,
        storedSize: stored?.size || 0,
      },
      500,
      corsHeaders
    );
  }

  return json(
    {
      ok: true,
      key,
      path: `media/${key}`,
      url: `${new URL(request.url).origin}/media/${key}`,
      size: bytes.byteLength,
      storedSize: stored.size,
      etag: stored.httpEtag,
    },
    200,
    corsHeaders
  );
}

async function handleMediaCopyFolder(request, env, corsHeaders = {}) {
  if (!env.MEDIA_BUCKET) {
    return json({ ok: false, error: "Missing env.MEDIA_BUCKET" }, 500, corsHeaders);
  }

  const user = await requireUser(request, env, corsHeaders);
  if (user instanceof Response) return user;

  let body;
  try {
    body = await request.json();
  } catch (_) {
    return json({ ok: false, error: "Invalid JSON body" }, 400, corsHeaders);
  }

  const url = new URL(request.url);
  const campaignId = getCampaignIdFromBodyOrUrl(body, url);
  if (!(await isAuthenticatedCampaignEditor(user, env, campaignId))) {
    return json({ ok: false, error: "Forbidden: media folder copy requires campaign editor permissions" }, 403, corsHeaders);
  }

  const fromFolder = sanitizeMediaFolder(body?.fromFolder || body?.from || "");
  const toFolder = sanitizeMediaFolder(body?.toFolder || body?.to || "");
  if (!fromFolder || !toFolder || fromFolder === toFolder) {
    return json({ ok: false, error: "Invalid media folders" }, 400, corsHeaders);
  }
  if (!fromFolder.startsWith("characters/") || !toFolder.startsWith("characters/")) {
    return json({ ok: false, error: "Only character media folders can be copied" }, 400, corsHeaders);
  }

  const fromPrefix = mediaFolderStoragePrefix(campaignId, fromFolder);
  const toPrefix = mediaFolderStoragePrefix(campaignId, toFolder);
  const copied = [];
  const skipped = [];
  let cursor;

  do {
    const listed = await env.MEDIA_BUCKET.list({ prefix: fromPrefix, cursor, limit: 1000 });
    cursor = listed.truncated ? listed.cursor : undefined;
    for (const entry of listed.objects || []) {
      if (!entry?.key || !entry.key.startsWith(fromPrefix)) continue;
      const suffix = entry.key.slice(fromPrefix.length);
      if (!suffix || suffix.includes("/") || !sanitizeWebpFilename(suffix)) {
        skipped.push(entry.key);
        continue;
      }
      const destinationKey = `${toPrefix}${suffix}`;
      const sourceObject = await env.MEDIA_BUCKET.get(entry.key);
      if (!sourceObject) {
        skipped.push(entry.key);
        continue;
      }
      await env.MEDIA_BUCKET.put(destinationKey, sourceObject.body, {
        httpMetadata: sourceObject.httpMetadata,
        customMetadata: {
          ...(sourceObject.customMetadata || {}),
          copiedFrom: entry.key,
          copiedAt: new Date().toISOString(),
        },
      });
      copied.push({
        from: entry.key,
        to: destinationKey,
        fromPath: `media/${entry.key}`,
        toPath: `media/${destinationKey}`,
      });
    }
  } while (cursor);

  return json({
    ok: true,
    campaignId,
    fromFolder,
    toFolder,
    copied,
    skipped,
    copiedCount: copied.length,
    skippedCount: skipped.length,
  }, 200, corsHeaders);
}

async function handleMediaCheck(request, env, corsHeaders = {}) {
  if (!env.MEDIA_BUCKET) {
    return json({ ok: false, error: "Missing env.MEDIA_BUCKET" }, 500, corsHeaders);
  }

  const url = new URL(request.url);
  let body = {};
  if (request.method === "POST") {
    try {
      body = await request.json();
    } catch (_) {
      return json({ ok: false, error: "Invalid JSON body" }, 400, corsHeaders);
    }
  }

  const rawEntries = request.method === "GET"
    ? [url.searchParams.get("path") || url.searchParams.get("key") || ""]
    : [
        ...(Array.isArray(body?.paths) ? body.paths : []),
        ...(Array.isArray(body?.keys) ? body.keys : []),
        ...(Array.isArray(body?.media) ? body.media : []),
      ];
  const exact = request.method === "GET"
    ? url.searchParams.get("exact") === "1" || url.searchParams.get("exact") === "true"
    : body?.exact === true;
  const entries = Array.from(new Set(rawEntries.map(normalizeMediaCheckInput).filter(Boolean))).slice(0, 100);
  if (!entries.length) {
    return json({ ok: false, error: "Expected at least one media path/key" }, 400, corsHeaders);
  }

  const results = await Promise.all(entries.map(async (entry) => {
    const checked = await getMediaHead(env.MEDIA_BUCKET, entry.key, exact);
    const object = checked?.object || null;
    return {
      input: entry.input,
      key: checked?.key || entry.key,
      path: `media/${checked?.key || entry.key}`,
      exists: Boolean(object),
      size: object?.size || 0,
      etag: object?.httpEtag || null,
      uploadedAt: object?.uploaded?.toISOString?.() || null,
      contentType: object?.httpMetadata?.contentType || null,
      cacheControl: object?.httpMetadata?.cacheControl || mediaCacheControlForKey(checked?.key || entry.key),
      customMetadata: object?.customMetadata || null,
    };
  }));

  return json({
    ok: true,
    exact,
    count: results.length,
    found: results.filter((result) => result.exists).length,
    missing: results.filter((result) => !result.exists).length,
    results,
  }, 200, {
    ...corsHeaders,
    "Cache-Control": "no-store",
  });
}

async function handleMediaGet(request, env, corsHeaders = {}) {
  if (!env.MEDIA_BUCKET) {
    return json({ ok: false, error: "Missing env.MEDIA_BUCKET" }, 500, corsHeaders);
  }

  const url = new URL(request.url);
  const key = sanitizeMediaKey(decodeURIComponent(url.pathname.replace(/^\/media\//, "")));
  if (!key) {
    return json({ ok: false, error: "Invalid media key" }, 400, corsHeaders);
  }

  const exact = url.searchParams.get("exact") === "1" || url.searchParams.get("exact") === "true";
  const mediaResult = exact
    ? { key, object: await env.MEDIA_BUCKET.get(key) }
    : await getMediaObject(env.MEDIA_BUCKET, key);
  const object = mediaResult?.object || null;
  if (!object) {
    return json({ ok: false, error: "Media not found" }, 404, {
      ...corsHeaders,
      "Cache-Control": "no-store",
    });
  }

  const headers = new Headers(corsHeaders);
  object.writeHttpMetadata(headers);
  headers.set("Content-Type", headers.get("Content-Type") || "image/webp");
  headers.set("Cache-Control", mediaCacheControlForRequest(url, mediaResult.key || key));
  if (object.httpEtag) headers.set("ETag", object.httpEtag);
  headers.set("X-Cripta-Media-Key", mediaResult.key);
  headers.set("X-Cripta-Media-Size", String(object.size || ""));
  headers.set("Access-Control-Expose-Headers", "ETag, X-Cripta-Media-Key, X-Cripta-Media-Size");
  if (object.httpEtag && ifNoneMatchIncludes(request.headers.get("If-None-Match"), object.httpEtag)) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(request.method === "HEAD" ? null : object.body, { headers });
}

function normalizeMediaCheckInput(value) {
  const input = String(value?.path || value?.key || value || "").trim();
  if (!input) return null;
  const key = sanitizeMediaKey(input.replace(/^https?:\/\/[^/]+\/media\//i, "").replace(/^\/?media\//i, ""));
  return key ? { input, key } : null;
}

async function getMediaHead(bucket, key, exact = false) {
  const candidates = exact ? [key] : getMediaKeyCandidates(key);
  for (const candidate of candidates) {
    const object = await bucket.head(candidate);
    if (object) return { key: candidate, object };
  }
  return null;
}

function mediaCacheControlForRequest(url, key) {
  const version = String(url?.searchParams?.get("v") || "").trim();
  if (version) return "public, max-age=31536000, immutable";
  return mediaCacheControlForKey(key);
}

function mediaCacheControlForKey(key) {
  const cleanKey = String(key || "");
  const mutableSegments = [
    "players",
    "characters",
    "companions",
    "ability-overrides",
    "item-overrides",
    "media-overrides",
    "managed-actors",
    "transformations",
    "skill-trees",
    "locations",
    "items",
  ];
  if (
    mutableSegments.some((segment) => mediaKeyHasSegment(cleanKey, segment))
    || cleanKey.includes("creatures/bestiary/")
  ) {
    return "no-cache, must-revalidate";
  }
  // Static wiki media can be cached briefly, but most assets are edited in-place.
  return "public, max-age=300, must-revalidate";
}

function mediaKeyHasSegment(key, segment) {
  const cleanKey = String(key || "").replace(/^\/+|\/+$/g, "");
  const cleanSegment = String(segment || "").replace(/^\/+|\/+$/g, "");
  return cleanKey === cleanSegment || cleanKey.startsWith(`${cleanSegment}/`) || cleanKey.includes(`/${cleanSegment}/`);
}

function ifNoneMatchIncludes(header, etag) {
  const requested = String(header || "").trim();
  const current = normalizeHttpEtag(etag);
  if (!requested || !current) return false;
  if (requested === "*") return true;
  return requested
    .split(",")
    .some((value) => normalizeHttpEtag(value) === current);
}

function normalizeHttpEtag(value) {
  return String(value || "")
    .trim()
    .replace(/^W\//i, "")
    .replace(/^"|"$/g, "");
}

async function getMediaObject(bucket, key) {
  const candidates = getMediaKeyCandidates(key);
  for (const candidate of candidates) {
    const object = await bucket.get(candidate);
    if (object) return { key: candidate, object };
  }
  return null;
}

function getMediaKeyCandidates(key) {
  const cleanKey = String(key || "").replace(/^\/+/, "");
  if (!cleanKey) return [];
  if (cleanKey.startsWith("campaigns/")) return [cleanKey];
  if (cleanKey.startsWith("ui/")) return [cleanKey, `campaigns/${DEFAULT_CAMPAIGN_ID}/${cleanKey}`];
  return [`campaigns/${DEFAULT_CAMPAIGN_ID}/${cleanKey}`];
}

function mediaStorageKey(campaignId, folder, filename) {
  const cleanCampaignId = sanitizeCampaignId(campaignId);
  return `campaigns/${cleanCampaignId}/${folder}/${filename}`;
}

function mediaFolderStoragePrefix(campaignId, folder) {
  const cleanCampaignId = sanitizeCampaignId(campaignId);
  const cleanFolder = sanitizeMediaFolder(folder);
  return `campaigns/${cleanCampaignId}/${cleanFolder}/`;
}

function sanitizeMediaFolder(value) {
  const folder = String(value || "").trim().toLowerCase().replace(/[^a-z0-9/_-]+/g, "-").replace(/^\/+|\/+$/g, "");
  if (/^characters(\/[a-z0-9_-]+)?$/.test(folder)) return folder;
  if (/^managed-actors(?:\/[a-z0-9_-]+){2,5}$/.test(folder)) return folder;
  if (/^ability-icons(\/[a-z0-9_-]+)?$/.test(folder)) return folder;
  if (/^ability-overrides(\/[a-z0-9_-]+)?$/.test(folder)) return folder;
  if (/^item-overrides(\/[a-z0-9_-]+)?$/.test(folder)) return folder;
  if (/^transformations(\/[a-z0-9_-]+)?$/.test(folder)) return folder;
  if (/^companion-transformations(\/[a-z0-9_-]+)?$/.test(folder)) return folder;
  if (/^companions(\/[a-z0-9_-]+)?$/.test(folder)) return folder;
  if (/^skill-trees(\/[a-z0-9_-]+)?$/.test(folder)) return folder;
  const allowed = new Set([
    "poll-icons",
    "economy/currencies",
    "items",
    "bestiary",
    "players",
    "creatures",
    "creatures/bestiary",
    "creatures/bestiary/tokens",
    "monster-abilities",
    "monster-conditions",
    "creatures/transp",
    "documents",
    "maps",
    "maps/main_maps",
    "ui",
    "drops",
  ]);
  return allowed.has(folder) ? folder : "";
}

function sanitizeWebpFilename(value) {
  const raw = String(value || "").trim().replace(/\\/g, "/").split("/").pop();
  const withoutExt = raw.replace(/\.[^.]+$/, "");
  const slug = withoutExt
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!slug || slug.length > 120) return "";
  return `${slug}.webp`;
}

function sanitizeMediaKey(value) {
  const key = String(value || "").trim().replace(/\\/g, "/").replace(/^\/+/, "");
  if (key.startsWith("_private/")) return "";
  if (!key || key.includes("..") || key.length > 260) return "";
  if (key.startsWith("campaigns/")) {
    const [, rawCampaignId, folder, ...rest] = key.split("/");
    const campaignId = sanitizeCampaignId(rawCampaignId);
    const policyFolder = ["managed-actors", "economy"].includes(folder) ? [folder, ...rest.slice(0, -1)].join("/") : folder;
    if (!campaignId || campaignId !== rawCampaignId || !sanitizeMediaFolder(policyFolder) || rest.length < 1) return "";
    const filename = sanitizeWebpFilename(rest[rest.length - 1]);
    if (!filename || filename !== rest[rest.length - 1].toLowerCase()) return "";
    const subfolders = rest.slice(0, -1).map((part) => {
      const clean = String(part || "")
        .trim()
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9_-]+/g, "-")
        .replace(/-+/g, "-")
        .replace(/^-+|-+$/g, "");
      return clean;
    });
    if (subfolders.some((part) => !part)) return "";
    return ["campaigns", campaignId, folder, ...subfolders, filename].join("/");
  }
  const [folder, ...rest] = key.split("/");
  const policyFolder = ["managed-actors", "economy"].includes(folder) ? [folder, ...rest.slice(0, -1)].join("/") : folder;
  if (!sanitizeMediaFolder(policyFolder) || rest.length < 1) return "";
  const filename = sanitizeWebpFilename(rest[rest.length - 1]);
  if (!filename || filename !== rest[rest.length - 1].toLowerCase()) return "";
  const subfolders = rest.slice(0, -1).map((part) => {
    const clean = String(part || "")
      .trim()
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-+|-+$/g, "");
    return clean;
  });
  if (subfolders.some((part) => !part)) return "";
  return [folder, ...subfolders, filename].join("/");
}

function compactInventoryObject(obj) {
  return Object.fromEntries(Object.entries(obj).filter(([, value]) => {
    if (value === undefined || value === null) return false;
    if (typeof value === "string") return value.trim() !== "";
    if (Array.isArray(value)) return value.length > 0;
    if (typeof value === "object") return Object.keys(value).length > 0;
    return true;
  }));
}

function normalizeInventoryText(value, maxLength = 2400) {
  if (value === undefined || value === null) return "";
  const text = String(value)
    .replace(/\s(?:class|style|data-[\w-]+)="[^"]*"/gi, "")
    .replace(/\s(?:class|style|data-[\w-]+)='[^']*'/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  return text.length > maxLength ? `${text.slice(0, maxLength).trim()}...` : text;
}

function normalizeInventoryRecord(value, maxKeys = 32) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).slice(0, maxKeys).filter(([, entry]) => {
    if (entry === undefined || entry === null) return false;
    if (typeof entry === "string") return entry.trim() !== "";
    if (Array.isArray(entry)) return false;
    if (typeof entry === "object") return Object.keys(entry).length > 0;
    return true;
  }));
}

function normalizeInventoryItem(item) {
  if (!item || typeof item !== "object" || Array.isArray(item)) return null;
  const normalized = compactInventoryObject({
    id: String(item.id || ""),
    name: String(item.name || "Elemento"),
    type: item.type ? String(item.type) : undefined,
    quantity: item.quantity,
    container: normalizeInventoryRecord(item.container, 4),
    description: normalizeInventoryText(item.description),
    level: item.level,
    school: item.school,
    activation: normalizeInventoryRecord(item.activation, 4),
    range: normalizeInventoryRecord(item.range, 4),
    duration: normalizeInventoryRecord(item.duration, 4),
    prepared: item.prepared,
    concentration: item.concentration,
    rarity: item.rarity,
    identified: item.identified,
    equipped: item.equipped,
    attuned: item.attuned,
    attunement: item.attunement,
    uses: normalizeInventoryRecord(item.uses, 4),
  });
  return normalized.name ? normalized : null;
}

function normalizeStatusItems(items, max = 100, options = {}) {
  if (!Array.isArray(items)) return [];
  return items.slice(0, max).map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    if (options.onlyAttuned && item.attuned !== true) return null;
    return compactInventoryObject({
      id: String(item.id || ""),
      name: String(item.name || "Elemento"),
      type: item.type ? String(item.type) : undefined,
      quantity: item.quantity,
      container: normalizeInventoryRecord(item.container, 4),
      equipped: item.equipped,
      attuned: item.attuned,
      attunement: item.attunement,
    });
  }).filter(Boolean);
}

function normalizeSpellSlots(slots) {
  if (!slots || typeof slots !== "object" || Array.isArray(slots)) return {};
  return compactInventoryObject({
    perLevel: Array.isArray(slots.perLevel)
      ? slots.perLevel.slice(0, 12).map((slot) => normalizeInventoryRecord(slot, 8)).filter((slot) => Object.keys(slot).length)
      : [],
    totals: normalizeInventoryRecord(slots.totals, 8),
  });
}

function normalizeInventoryActor(actor) {
  const inventory = Array.isArray(actor.inventory)
    ? actor.inventory.slice(0, 500).map(normalizeInventoryItem).filter(Boolean)
    : [];

  return compactInventoryObject({
    id: String(actor.id || ""),
    name: String(actor.name || "Senza nome"),
    displayName: actor.displayName ? String(actor.displayName) : undefined,
    type: actor.type ? String(actor.type) : undefined,
    img: actor.img ? String(actor.img) : undefined,
    token: normalizeInventoryRecord(actor.token, 8),
    ownerCharacterId: actor.ownerCharacterId ? String(actor.ownerCharacterId) : undefined,
    ownerAccountId: actor.ownerAccountId ? String(actor.ownerAccountId) : undefined,
    ownerDiscordId: actor.ownerDiscordId ? String(actor.ownerDiscordId) : undefined,
    foundryName: actor.foundryName ? String(actor.foundryName) : undefined,
    owners: Array.isArray(actor.owners)
      ? actor.owners.slice(0, 8).map((owner) => compactInventoryObject({
        id: String(owner?.id || ""),
        name: String(owner?.name || ""),
      })).filter((owner) => owner.name)
      : [],
    details: normalizeInventoryRecord(actor.details, 12),
    vitals: normalizeInventoryRecord(actor.vitals, 16),
    xp: normalizeInventoryRecord(actor.xp, 8),
    abilities: normalizeInventoryRecord(actor.abilities, 12),
    resources: normalizeInventoryRecord(actor.resources, 12),
    currency: normalizeInventoryRecord(actor.currency, 16),
    spellSlots: normalizeSpellSlots(actor.spellSlots),
    equippedItems: normalizeStatusItems(actor.equippedItems),
    attunementItems: normalizeStatusItems(actor.attunementItems, 100, { onlyAttuned: true }),
    weight: normalizeInventoryRecord(actor.weight, 8),
    inventory,
  });
}

function normalizeInventorySnapshot(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, error: "Invalid inventory snapshot: expected object" };
  }

  const actors = Array.isArray(input.actors) ? input.actors : null;
  if (!actors) return { ok: false, error: "Invalid inventory snapshot: actors must be an array" };
  if (actors.length > 32) return { ok: false, error: "Invalid inventory snapshot: too many actors" };
  const companions = Array.isArray(input.companions) ? input.companions : [];
  if (companions.length > 64) return { ok: false, error: "Invalid inventory snapshot: too many companions" };

  const normalizedActors = actors
    .filter((actor) => actor && typeof actor === "object" && !Array.isArray(actor))
    .map(normalizeInventoryActor);
  const normalizedCompanions = companions
    .filter((actor) => actor && typeof actor === "object" && !Array.isArray(actor))
    .map(normalizeInventoryActor);

  const now = new Date().toISOString();
  return {
    ok: true,
    data: {
      schemaVersion: Number(input.schemaVersion) || 1,
      contract: normalizeFoundrySyncContract(input.contract) || undefined,
      moduleId: String(input.moduleId || "unknown"),
      world: normalizeInventoryRecord(input.world, 8),
      gm: normalizeInventoryRecord(input.gm, 8),
      generatedAt: input.generatedAt || now,
      savedAt: now,
      actors: normalizedActors,
      companions: normalizedCompanions,
      summary: {
        actorCount: normalizedActors.length,
        companionCount: normalizedCompanions.length,
        itemCount: [...normalizedActors, ...normalizedCompanions].reduce((sum, actor) => sum + (actor.inventory?.length || 0), 0),
      },
    },
  };
}

async function requireUser(request, env, corsHeaders = {}, campaignId = getCampaignIdFromUrl(new URL(request.url))) {
  let token = "";
  const auth = request.headers.get("Authorization");

  if (auth && auth.toLowerCase().startsWith("bearer ")) {
    token = auth.slice(7).trim();
  }

  if (!token) {
    return json({ ok: false, error: "Unauthorized: missing bearer token" }, 401, corsHeaders);
  }

  const user = await verifyWikiToken(token, env);

  if (!user) {
    return json({ ok: false, error: "Unauthorized: invalid or expired token" }, 401, corsHeaders);
  }

  return prepareRosterReader(user, env, campaignId);
}

function sanitizePageSlug(value) {
  const slug = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9/_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-/]+|[-/]+$/g, "");

  if (!slug) return "";
  if (slug.length > 160) return "";

  return slug;
}

function sanitizeNoteOwnerId(value) {
  const id = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");

  if (!id) return "";
  if (id.length > 80) return "";
  return id;
}

function isNotesAdmin(discordId, env) {
  const raw = [env.NOTES_ADMIN_ACCOUNT_IDS, env.NOTES_ADMIN_DISCORD_IDS]
    .map((value) => String(value || "").trim())
    .filter(Boolean)
    .join(",");
  if (!raw) return false;

  const ids = raw
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);

  return ids.includes(String(discordId));
}

function isAuthenticatedGlobalAdmin(user, env) {
  if (!user) return false;
  return isExplicitDataAdmin(
    getAuthenticatedAccountId(user, env),
    getAuthenticatedDiscordId(user),
    env
  );
}

function isAuthenticatedAdmin(user, env) {
  return isAuthenticatedGlobalAdmin(user, env)
    || isNotesAdmin(getAuthenticatedAccountId(user, env), env)
    || isNotesAdmin(getAuthenticatedDiscordId(user), env);
}

async function isAuthenticatedCampaignContentEditor(user, env, campaignId) {
  if (isAuthenticatedGlobalAdmin(user, env)) return true;

  const cleanCampaignId = sanitizeCampaignId(campaignId);
  const accountId = getAuthenticatedAccountId(user, env);
  const campaign = await directoryCampaign(env, cleanCampaignId);
  if (campaign) return Boolean(accountId && accountId === campaign.dm_account_id);
  const discordId = getAuthenticatedDiscordId(user);
  if (isExplicitCampaignEditor(cleanCampaignId, accountId, discordId, env)) return true;
  if (!env.SIGILLO_KV) return false;

  const raw = await readPollSessionRaw(env, cleanCampaignId);
  const session = safeJsonParse(raw);
  if (!session || typeof session !== "object") return false;

  const dmAccountId = sanitizeAccountId(session.dmAccountId || "");
  const dmDiscordId = String(session.dmDiscordId || "").trim();
  return Boolean(
    (dmAccountId && accountId === dmAccountId)
    || (dmDiscordId && discordId === dmDiscordId)
  );
}


async function isAuthenticatedCampaignEditor(user, env, campaignId) {
  if (isAuthenticatedGlobalAdmin(user, env)) return true;

  const cleanCampaignId = sanitizeCampaignId(campaignId);
  const accountId = getAuthenticatedAccountId(user, env);
  const campaign = await directoryCampaign(env, cleanCampaignId);
  const discordId = getAuthenticatedDiscordId(user);
  if (campaign ? (accountId && accountId === campaign.dm_account_id) : isExplicitCampaignEditor(cleanCampaignId, accountId, discordId, env)) return true;

  if (!env.SIGILLO_KV) return false;

  const raw = await readPollSessionRaw(env, cleanCampaignId);
  const session = safeJsonParse(raw);
  if (!session || typeof session !== "object") return false;

  const dmAccountId = sanitizeAccountId(session.dmAccountId || "");
  const dmDiscordId = String(session.dmDiscordId || "").trim();
  const pollManagerAccountIds = normalizeStringList(session.pollManagerAccountIds || session.sessionManagerAccountIds || [])
    .map(sanitizeAccountId);
  const pollManagerDiscordIds = normalizeDiscordIdList(session.pollManagerDiscordIds || session.sessionManagerDiscordIds || []);

  return (dmAccountId && accountId === dmAccountId)
    || (dmDiscordId && discordId === dmDiscordId)
    || pollManagerAccountIds.includes(accountId)
    || (discordId && pollManagerDiscordIds.includes(discordId));
}

function isExplicitDataAdmin(accountId, discordId, env) {
  const accountIds = normalizeDelimitedStringList([
    env.GLOBAL_ADMIN_ACCOUNT_IDS,
    env.DATA_ADMIN_ACCOUNT_IDS,
    env.SITE_ADMIN_ACCOUNT_IDS,
  ].filter(Boolean).join(","))
    .map(sanitizeAccountId);
  const discordIds = normalizeDelimitedStringList([
    env.GLOBAL_ADMIN_DISCORD_IDS,
    env.DATA_ADMIN_DISCORD_IDS,
    env.SITE_ADMIN_DISCORD_IDS,
  ].filter(Boolean).join(","))
    .filter((entry) => /^\d{5,32}$/.test(entry));
  return (accountId && accountIds.includes(accountId))
    || (discordId && discordIds.includes(discordId));
}

function isExplicitCampaignEditor(campaignId, accountId, discordId, env) {
  const accountIds = getCampaignScopedList(env.CAMPAIGN_EDITOR_ACCOUNT_IDS || env.CAMPAIGN_DATA_EDITOR_ACCOUNT_IDS || "", campaignId)
    .map(sanitizeAccountId);
  const discordIds = getCampaignScopedList(env.CAMPAIGN_EDITOR_DISCORD_IDS || env.CAMPAIGN_DATA_EDITOR_DISCORD_IDS || "", campaignId)
    .filter((entry) => /^\d{5,32}$/.test(entry));

  return (accountId && accountIds.includes(accountId))
    || (discordId && discordIds.includes(discordId));
}

function getCampaignScopedList(value, campaignId) {
  const cleanCampaignId = sanitizeCampaignId(campaignId);
  const entries = String(value || "")
    .split(/[\r\n;]+/)
    .map((entry) => entry.trim())
    .filter(Boolean);
  const out = [];

  for (const entry of entries) {
    const [rawCampaignId, rawIds = ""] = entry.split(":", 2);
    if (sanitizeCampaignId(rawCampaignId) !== cleanCampaignId) continue;
    out.push(...normalizeDelimitedStringList(rawIds));
  }

  return [...new Set(out)];
}

function normalizeDelimitedStringList(value) {
  return [...new Set(
    String(value || "")
      .split(/[\s,;]+/)
      .map((entry) => entry.trim())
      .filter(Boolean)
  )];
}

function normalizeDeviceCode(value) {
  return String(value || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "");
}

function normalizeStringList(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(
    value
      .map((entry) => String(entry || "").trim())
      .filter((entry) => entry && entry.length <= 80 && !/[\r\n]/.test(entry))
  )];
}

function normalizeDiscordIdList(value) {
  return normalizeStringList(value).filter((entry) => /^\d{5,32}$/.test(entry));
}

function sanitizeAccountId(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

function getAuthenticatedAccountId(user, env) {
  const explicitAccountId = sanitizeAccountId(user?.accountId || "");
  if (explicitAccountId) return explicitAccountId;

  const rawId = String(user?.id || user?.sub || "").trim();
  if (rawId && !/^\d{5,32}$/.test(rawId)) return sanitizeAccountId(rawId);

  const mappedAccount = findDeviceLoginAccountByDiscordId(getAuthenticatedDiscordId(user), env);
  if (mappedAccount?.accountId) return mappedAccount.accountId;

  return sanitizeAccountId(rawId);
}

function getAuthenticatedDiscordId(user) {
  const id = String(user?.discordId || "").trim();
  if (/^\d{5,32}$/.test(id)) return id;
  const legacyId = String(user?.id || user?.sub || "").trim();
  return /^\d{5,32}$/.test(legacyId) ? legacyId : "";
}

function deviceLoginCodeEntries(env) {
  // Keep the primary registry authoritative; the optional extra registry only
  // adds codes and never replaces the existing secret or its Discord mappings.
  return [
    env.DEVICE_LOGIN_CODES_SECRET || env.DEVICE_LOGIN_CODES || "",
    env.DEVICE_LOGIN_CODES_EXTRA_SECRET || "",
  ].flatMap((raw) => String(raw)
    .split(/\r?\n|;/)
    .map((entry) => entry.trim())
    .filter(Boolean));
}

function findDeviceLoginAccount(code, env) {
  if (!code) return null;

  const globalAdminCode = normalizeDeviceCode(env.GLOBAL_ADMIN_DEVICE_CODE || "");
  if (globalAdminCode.length >= 20 && code === globalAdminCode) {
    const accountId = normalizeDelimitedStringList(env.GLOBAL_ADMIN_ACCOUNT_IDS || "")
      .map(sanitizeAccountId)
      .find(Boolean);
    if (accountId) {
      return {
        accountId,
        discordId: "",
        username: accountId,
        globalName: "ADMIN",
      };
    }
  }

  for (const entry of deviceLoginCodeEntries(env)) {
    const [rawCode, rawDiscordId, rawAccountId, rawGlobalName] = entry
      .split("|")
      .map((part) => String(part || "").trim());

    if (normalizeDeviceCode(rawCode) !== code) continue;

    const discordId = String(rawDiscordId || "").trim();
    if (discordId && !/^\d{5,32}$/.test(discordId)) return null;

    const accountId = sanitizeAccountId(rawAccountId || discordId || rawCode);
    if (!accountId) return null;

    return {
      accountId,
      discordId,
      username: accountId,
      globalName: rawGlobalName || accountId,
    };
  }

  return null;
}

function findDeviceLoginAccountByDiscordId(discordId, env) {
  const id = String(discordId || "").trim();
  if (!/^\d{5,32}$/.test(id)) return null;

  for (const entry of deviceLoginCodeEntries(env)) {
    const [rawCode, rawDiscordId, rawAccountId, rawGlobalName] = entry
      .split("|")
      .map((part) => String(part || "").trim());

    if (String(rawDiscordId || "").trim() !== id) continue;

    const accountId = sanitizeAccountId(rawAccountId || id || rawCode);
    if (!accountId) return null;

    return {
      accountId,
      discordId: id,
      username: accountId,
      globalName: rawGlobalName || accountId,
    };
  }

  return null;
}

function noteUserKey(discordId, page, campaignId = "") {
  const key = `notes:user:${String(discordId)}:${page}`;
  return campaignId ? campaignKey(campaignId, key) : key;
}

function noteSharedKey(page, campaignId = "") {
  const key = `notes:shared:${page}`;
  return campaignId ? campaignKey(campaignId, key) : key;
}

function parseStoredNoteDocument(raw) {
  if (!raw) {
    return { notes: [], updatedAt: null };
  }

  try {
    const parsed = JSON.parse(raw);
    return normalizeIncomingNoteDocument(parsed);
  } catch {
    return { notes: [], updatedAt: null };
  }
}

function normalizeIncomingNoteDocument(content) {
  let doc = content;

  if (typeof content === "string") {
    try {
      doc = JSON.parse(content);
    } catch {
      doc = { notes: [], text: content };
    }
  }

  if (!doc || typeof doc !== "object" || Array.isArray(doc)) {
    doc = { notes: [] };
  }

  if (!Array.isArray(doc.notes)) {
    doc.notes = [];
  }

  doc.notes = doc.notes
    .filter((note) => note && typeof note === "object" && !Array.isArray(note))
    .map((note, index) => ({
      ...note,
      id: String(note.id || note.noteId || `note-${index}`),
      shared: note.shared === true,
    }));

  return doc;
}

function mergeNoteDocuments(personalDoc, sharedDoc) {
  const personalNotes = Array.isArray(personalDoc?.notes) ? personalDoc.notes : [];
  const sharedNotes = Array.isArray(sharedDoc?.notes) ? sharedDoc.notes : [];

  return {
    ...personalDoc,
    notes: [...personalNotes, ...sharedNotes.map((note) => ({ ...note, shared: true }))],
    updatedAt: maxIsoDate(personalDoc?.updatedAt, sharedDoc?.updatedAt),
  };
}

function splitIncomingNotes(incomingDoc, options) {
  const authenticatedDiscordId = String(options.authenticatedDiscordId);
  const authenticatedUsername = options.authenticatedUsername || null;
  const targetDiscordId = String(options.targetDiscordId);
  const existingSharedDoc = options.existingSharedDoc || { notes: [] };

  const incomingNotes = Array.isArray(incomingDoc?.notes) ? incomingDoc.notes : [];
  const incomingPersonalNotes = [];
  const incomingSharedNotes = [];

  for (const note of incomingNotes) {
    if (note.shared === true) {
      const authorDiscordId = String(
        note.authorDiscordId || note.ownerDiscordId || authenticatedDiscordId
      );

      const authorUsername =
        note.authorUsername || note.ownerUsername || authenticatedUsername;

      incomingSharedNotes.push({
        ...note,
        shared: true,
        authorDiscordId,
        authorUsername,
        ownerDiscordId: authorDiscordId,
        ownerUsername: authorUsername,
      });
    } else {
      incomingPersonalNotes.push({
        ...note,
        shared: false,
        ownerDiscordId: targetDiscordId,
      });
    }
  }

  const existingSharedById = new Map();
  for (const note of existingSharedDoc.notes || []) {
    existingSharedById.set(String(note.id), note);
  }

  const incomingSharedById = new Map();
  for (const note of incomingSharedNotes) {
    incomingSharedById.set(String(note.id), note);
  }

  // Se un appunto condiviso esistente sparisce dalla richiesta, significa delete.
  // Solo il suo autore può eliminarlo.
  // Se non è autore, lo preserviamo.
  for (const existing of existingSharedDoc.notes || []) {
    const id = String(existing.id);

    if (!incomingSharedById.has(id)) {
      const existingAuthor = String(existing.authorDiscordId || existing.ownerDiscordId || "");

      if (existingAuthor && existingAuthor !== authenticatedDiscordId) {
        incomingSharedById.set(id, existing);
      }
    }
  }

  const finalSharedNotes = [];

  for (const [id, note] of incomingSharedById.entries()) {
    const existing = existingSharedById.get(id);

    if (existing) {
      const existingAuthor = String(existing.authorDiscordId || existing.ownerDiscordId || "");

      // Nota condivisa esistente di un altro autore:
      // non blocchiamo il salvataggio con 403, ma preserviamo la versione salvata.
      if (existingAuthor && existingAuthor !== authenticatedDiscordId) {
        finalSharedNotes.push(existing);
        continue;
      }

      const authorDiscordId = existingAuthor || String(
        note.authorDiscordId || note.ownerDiscordId || authenticatedDiscordId
      );

      const authorUsername =
        note.authorUsername ||
        note.ownerUsername ||
        existing.authorUsername ||
        existing.ownerUsername ||
        authenticatedUsername;

      finalSharedNotes.push({
        ...existing,
        ...note,
        shared: true,
        authorDiscordId,
        authorUsername,
        ownerDiscordId: authorDiscordId,
        ownerUsername: authorUsername,
      });
    } else {
      // Nuova nota condivisa:
      // l'autore viene sempre forzato all'utente autenticato.
      finalSharedNotes.push({
        ...note,
        shared: true,
        authorDiscordId: authenticatedDiscordId,
        authorUsername: authenticatedUsername,
        ownerDiscordId: authenticatedDiscordId,
        ownerUsername: authenticatedUsername,
      });
    }
  }

  return {
    personalNotes: incomingPersonalNotes,
    sharedNotes: finalSharedNotes,
  };
}

function maxIsoDate(a, b) {
  if (!a) return b || null;
  if (!b) return a || null;

  return new Date(a).getTime() >= new Date(b).getTime() ? a : b;
}

function safeJsonParse(value) {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function sanitizeBridgeState(value) {
  const state = String(value || "").trim();
  return /^[A-Za-z0-9_-]{8,128}$/.test(state) ? state : "";
}

function foundryAuthKey(state) {
  return `foundry-auth:${state}`;
}

function parseCookies(request) {
  const cookie = request.headers.get("Cookie") || "";
  const out = {};

  for (const part of cookie.split(";")) {
    const p = part.trim();
    if (!p) continue;

    const i = p.indexOf("=");
    if (i === -1) continue;

    const k = p.slice(0, i);
    const v = p.slice(i + 1);

    out[k] = decodeURIComponent(v);
  }

  return out;
}

function randomState(len = 24) {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  return b64url(bytes);
}

function b64url(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);

  return btoa(s)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function b64urlFromString(str) {
  return b64url(new TextEncoder().encode(str));
}

function bytesFromB64url(str) {
  const b64 = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);

  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }

  return bytes;
}

async function hmacSHA256(secret, data) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  return b64url(new Uint8Array(sig));
}

async function makeJWT(secret, payload) {
  const header = { alg: "HS256", typ: "JWT" };
  const h = b64urlFromString(JSON.stringify(header));
  const p = b64urlFromString(JSON.stringify(payload));
  const unsigned = `${h}.${p}`;
  const s = await hmacSHA256(secret, unsigned);

  return `${unsigned}.${s}`;
}

async function verifyJWT(secret, token) {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;

    const [h, p, s] = parts;
    const unsigned = `${h}.${p}`;
    const expected = await hmacSHA256(secret, unsigned);

    if (expected !== s) return null;

    const payloadJson = new TextDecoder().decode(bytesFromB64url(p));
    const payload = JSON.parse(payloadJson);

    const now = Math.floor(Date.now() / 1000);
    if (typeof payload.exp === "number" && now > payload.exp) return null;

    return payload;
  } catch {
    return null;
  }
}

function corsHeadersFor(request) {
  const origin = String(request.headers.get("Origin") || "").trim();
  const allowedOrigin = normalizeAllowedCorsOrigin(origin);
  return {
    ...(allowedOrigin ? { "Access-Control-Allow-Origin": allowedOrigin, "Vary": "Origin" } : {}),
    "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, Cache-Control, X-Cripta-Inventory-Secret, X-Inventory-Sync-Secret, X-Khuzoe-Sync-Contract, X-Khuzoe-Foundry-Generation",
    "Access-Control-Max-Age": "86400",
  };
}

function isPublicMediaReadRequest(request, url = new URL(request.url)) {
  const requestedMethod = request.method === "OPTIONS"
    ? String(request.headers.get("Access-Control-Request-Method") || "").toUpperCase()
    : String(request.method || "GET").toUpperCase();
  return url.pathname.startsWith("/media/") && ["GET", "HEAD"].includes(requestedMethod);
}

function publicMediaCorsHeaders() {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,HEAD,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Cache-Control, If-None-Match, Range",
    "Access-Control-Max-Age": "86400",
    "Cross-Origin-Resource-Policy": "cross-origin",
  };
}

function normalizeAllowedCorsOrigin(origin) {
  origin = String(origin || "").trim();
  if (!origin) return "";
  let url;
  try { url = new URL(origin); }
  catch (_) { return ""; }

  // Foundry can legitimately be reached through a changing public IP, a
  // private address, Tailscale, or a stable hostname. CORS is therefore an
  // interoperability boundary here, not an authentication boundary: private
  // routes remain protected by explicit Bearer JWTs or sync secrets.
  if (!["http:", "https:"].includes(url.protocol)) return "";
  if (!url.hostname || url.origin === "null" || url.username || url.password) return "";

  // Echo only the normalized origin. Do not enable Access-Control-Allow-Credentials:
  // the Foundry client authenticates explicitly with its Bearer token.
  return url.origin;
}
