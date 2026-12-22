window.CriptaApp.onPageReady("giocatori", async function() {
    const container = document.getElementById("player-list-container");
    const basePath = "../assets/";
    const dataUrl = (pathname) => window.CriptaApp?.urls?.data?.(pathname) || `../assets/data/${String(pathname || "").replace(/^\/+/, "")}`;
    if (!container) return;
    window.CriptaRosterMedia?.initPortraitTilt(container, window.CriptaApp.getPageSignal("player-frames"));

    function escapeHtml(value) {
        return window.CriptaApp.utils.escapeHtml(value);
    }

    function normalizeText(value) {
        return window.CriptaApp.utils.normalizeKey(value);
    }

    function normalizeRosterSearch(value) {
        return String(value || "")
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .toLocaleLowerCase("it")
            .trim();
    }

    function slugify(value) {
        return window.CriptaApp.utils.slugify(value, "personaggio");
    }

    function getCurrentCampaignId() {
        return window.CriptaApp?.campaigns?.currentId?.() || "cripta-di-sangue";
    }

    function getSyncedPlayerImagePath(player, variant) {
        const playerId = slugify(player?.id || player?.name || "personaggio");
        const campaignId = getCurrentCampaignId();
        const suffix = variant === "token" ? "-token" : "-idle";
        return `media/campaigns/${campaignId}/players/${playerId}${suffix}.webp`;
    }

    function getLegacyPlayerIdle(player) {
        const images = player.images || {};
        return images.idle || images.card || images.list || images.showcase || getSyncedPlayerImagePath(player, "idle");
    }

    function getPlayerImages(player) {
        const images = player.images || {};
        const media = player._managedActor?.media;
        const legacy = getCurrentCampaignId() === "cripta-di-sangue"
            ? "media/players/" + slugify(player.id || player.name || "personaggio") : "";
        const syncedToken = getSyncedPlayerImagePath(player, "token");
        const token = media?.token?.path || media?.avatar?.path || images.token || syncedToken;
        const idle = media ? media.idle?.path : player._hasIdleImage && getLegacyPlayerIdle(player);
        const tokenFallback = images.tokenFallback || (legacy && token === syncedToken ? legacy + "-token.webp" : "");
        return {
            portrait: media?.avatar?.path || images.portrait || images.avatar,
            main: idle || token,
            fallback: idle && token !== idle ? token : tokenFallback,
            dedicated: Boolean(idle),
            adjust: images.idleAdjust || images.cardAdjust || images.listAdjust || images.tokenAdjust || images.avatarAdjust,
            frameCircle: (idle ? media?.idle : media?.token || media?.avatar)?.presentation?.frameCircle
        };
    }

    async function resolvePlayerCardImageAvailability(players) {
        await Promise.all(players.map(async (player) => {
            if (player._managedActor?.media) return;
            player._hasIdleImage = await imageExists(resolvePlayerImageUrl(player, getLegacyPlayerIdle(player)));
        }));
    }

    function imageExists(url) {
        if (!url) return Promise.resolve(false);
        return new Promise((resolve) => {
            const image = new Image();
            image.onload = () => resolve(true);
            image.onerror = () => resolve(false);
            image.src = url;
        });
    }

    function buildImageStyle(kind, adjust, counterpartAdjust) {
        return window.CriptaImageAdjust.buildNpcImageStyle(kind, adjust, counterpartAdjust);
    }

    function resolveImageUrl(path) {
        const value = String(path || "").trim();
        if (!value) return "";
        if (/^(https?:|data:|blob:)/i.test(value)) return value;
        if (value.startsWith("media/")) return window.CriptaApp.urls.api(value);
        if (value.startsWith("/media/")) return window.CriptaApp.urls.api(value.slice(1));
        if (value.startsWith("assets/")) return `../${value}`;
        return `${basePath}${value}`;
    }

    function resolvePlayerImageUrl(player, path) {
        const resolved = resolveImageUrl(path);
        if (!resolved) return "";
        const version = player?._managedActor?.updatedAt || player?.updatedAt || "";
        return version && typeof window.CriptaApp?.utils?.appendAssetVersion === "function"
            ? window.CriptaApp.utils.appendAssetVersion(resolved, version)
            : resolved;
    }

    function resolvePublicImageUrl(path) {
        const value = String(path || "").trim();
        if (!value) return "";
        if (/^(https?:|data:|blob:)/i.test(value)) return value;
        if (value.startsWith("media/")) return window.CriptaApp.urls.api(value);
        if (value.startsWith("/media/")) return window.CriptaApp.urls.api(value.slice(1));
        if (value.startsWith("assets/")) return `../${value}`;
        if (value.startsWith("campaigns/")) return `../${value}`;
        if (value.startsWith("img/")) return window.CriptaApp.urls.api(value);
        return "";
    }

    function buildFallbackImageErrorHandler(fallbackPath, placeholderText, hideOnFailure = false) {
        const fallbackUrl = resolveImageUrl(fallbackPath);
        const placeholderUrl = `https://placehold.co/200x200/1a1a1a/gold?text=${encodeURIComponent(String(placeholderText || "?").charAt(0))}`;
        const failureAction = hideOnFailure ? "this.style.display='none';" : `this.src='${placeholderUrl}';`;
        if (fallbackUrl) {
            return `if(this.dataset.fallbackSrc){this.src=this.dataset.fallbackSrc;this.dataset.fallbackSrc='';}else{${failureAction}}`;
        }
        return failureAction;
    }

    function getAvatarVariantPath(path) {
        const value = String(path || "").trim();
        if (!value || !/\.webp(?:[?#].*)?$/i.test(value)) return "";
        return value.replace(/(?:-token)?\.webp(?=([?#].*)?$)/i, "-avatar.webp");
    }

    async function fetchJson(url, fallback) {
        try {
            if (typeof window.CriptaApp?.fetchJson === "function") {
                return await window.CriptaApp.fetchJson(url, { clone: true });
            }
            const response = await fetch(url);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return response.json();
        } catch (error) {
            console.warn(`Impossibile caricare ${url}`, error);
            return fallback;
        }
    }

    async function loadInventorySnapshot() {
        try {
            if (typeof window.CriptaApp?.api?.get === "function") {
                return await window.CriptaApp.api.get("api/inventory");
            }
            const inventoryUrl = new URL("https://sigillo-api.khuzoe.workers.dev/api/inventory");
            inventoryUrl.searchParams.set("campaign", window.CriptaApp?.campaigns?.currentId?.() || "cripta-di-sangue");
            const response = await fetch(inventoryUrl.toString());
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return response.json();
        } catch (error) {
            console.warn("Inventory API non disponibile per lista giocatori.", error);
            return null;
        }
    }


    async function loadManagedPlayerIndex() {
        try {
            if (typeof window.CriptaApp?.api?.get !== "function") {
                return { available: false, entries: [] };
            }
            const token = String(window.CriptaDiscordAuth?.getToken?.() || "").trim();
            const payload = await window.CriptaApp.api.get("api/managed-actors?view=directory", {
                cache: false,
                ...(token ? { token } : {})
            });
            return {
                available: true,
                entries: Array.isArray(payload?.data) ? payload.data : []
            };
        } catch (error) {
            console.warn("Actor gestiti non disponibili per la lista giocatori.", error);
            return { available: false, entries: [] };
        }
    }

    function getManagedPlayerCharacterId(entry) {
        const rawCharacterId = String(entry?.ownerCharacterId || entry?.characterId || "").trim();
        return rawCharacterId ? window.CriptaApp.utils.slugify(rawCharacterId, "") : "";
    }

    function isManagedPlayerEntry(entry) {
        if (!entry || typeof entry !== "object") return false;
        const relationship = normalizeText(entry.relationshipType);
        return Boolean(getManagedPlayerCharacterId(entry))
            && relationship === "player";
    }

    function managedPlayerPriority(entry) {
        const relationship = normalizeText(entry?.relationshipType);
        const revision = Math.max(0, Number(entry?.revision) || 0);
        const updatedAt = Date.parse(entry?.updatedAt || "") || 0;
        return [relationship === "player" ? 1 : 0, revision, updatedAt];
    }

    function isHigherPriorityManagedPlayer(candidate, current) {
        const left = managedPlayerPriority(candidate);
        const right = managedPlayerPriority(current);
        for (let index = 0; index < left.length; index += 1) {
            if (left[index] !== right[index]) return left[index] > right[index];
        }
        return false;
    }

    function buildPlayerRoster(rosterPlayers, managedResult) {
        const legacyPlayers = Array.isArray(rosterPlayers) ? rosterPlayers : [];
        const managedAvailable = managedResult?.available === true;
        const managedEntries = Array.isArray(managedResult?.entries) ? managedResult.entries : [];

        // Se il Worker e temporaneamente irraggiungibile, il vecchio elenco resta
        // un fallback di sola lettura: non e piu la fonte autorevole del roster.
        if (!managedAvailable) return legacyPlayers.map((player) => ({ ...player }));

        const legacyById = new Map();
        legacyPlayers.forEach((player) => {
            const id = slugify(player?.id || "");
            if (id && !legacyById.has(id)) legacyById.set(id, player);
        });

        const managedByCharacterId = new Map();
        managedEntries.filter(isManagedPlayerEntry).forEach((entry) => {
            const id = getManagedPlayerCharacterId(entry);
            const current = managedByCharacterId.get(id);
            if (!current || isHigherPriorityManagedPlayer(entry, current)) {
                managedByCharacterId.set(id, entry);
            }
        });

        return Array.from(managedByCharacterId, ([id, actor]) => {
            const metadata = legacyById.get(id) || {};
            const lifecycle = normalizeText(actor?.profile?.lifecycle?.state || "active");
            return {
                ...metadata,
                id,
                name: (metadata.directoryConfigured && metadata.name) || actor?.name || metadata.name || id,
                role: actor?.profile?.role || metadata.role || "Protagonista",
                description: metadata.description || "",
                hidden: metadata.hidden === true,
                isActive: lifecycle !== "archived" && actor.rosterActive !== false && metadata.isActive !== false,
                _managedActor: actor
            };
        }).concat(legacyPlayers.filter(player => player.standalonePlayer && !managedByCharacterId.has(player.id)));
    }

    function applyPlayerPortraits(root, roster, entries) {
        const cards = Array.from(root.querySelectorAll(".player-card"));
        roster.forEach(({ player, companions }, index) => {
            const card = cards[index];
            if (!card) return;
            const images = getPlayerImages(player);
            window.CriptaRosterMedia?.decoratePortrait?.(
                card.querySelector(":scope > .player-art .player-illustration"),
                images.portrait ? resolvePlayerImageUrl(player, images.portrait) : "",
                player.name
            );
            card.querySelectorAll(".player-companion .player-illustration").forEach((plate, i) => {
                const companion = companions[i];
                const { portraits, tokens } = getCompanionImages(companion, entries, player._managedActor?.worldId);
                window.CriptaRosterMedia?.decoratePortrait?.(plate, portraits, companion.displayName || companion.name, tokens);
            });
            const idleCircle = window.CriptaImageAdjust?.normalizeFrameCircle?.(images.frameCircle);
            if (!idleCircle) return;
            const host = card.querySelector(".npc-avatar-container");
            const idleImage = card.querySelector(".img-main");
            if (host) host.dataset.frameCircleHost = "true";
            if (idleImage) window.CriptaImageAdjust.setFrameCircleDataset(idleImage, idleCircle);
        });
        window.CriptaImageAdjust?.initFrameCircleImages?.(root);
    }
    function findPlayerActor(inventorySnapshot, player) {
        const actors = Array.isArray(inventorySnapshot?.actors) ? inventorySnapshot.actors : [];
        if (!actors.length) return null;
        const playerId = normalizeText(player.id);
        const byCharacterId = actors.find((actor) => {
            const ownerCharacterId = normalizeText(actor.ownerCharacterId || actor.characterId);
            return ownerCharacterId && ownerCharacterId === playerId;
        });
        if (byCharacterId) return byCharacterId;

        const keys = new Set([
            normalizeText(player.name),
            normalizeText(player.id),
            normalizeText(player.inventory_api_name)
        ].filter(Boolean));

        if (Array.isArray(player.inventory_api_aliases)) {
            player.inventory_api_aliases.forEach((alias) => keys.add(normalizeText(alias)));
        }

        const exact = actors.find((actor) => keys.has(normalizeText(actor.name)));
        if (exact) return exact;

        return actors.find((actor) => {
            const actorKey = normalizeText(actor.name);
            if (!actorKey) return false;
            return [...keys].some((key) => key && (actorKey.includes(key) || key.includes(actorKey)));
        }) || null;
    }

    function getPlayerCompanions(inventorySnapshot, player) {
        const companions = Array.isArray(inventorySnapshot?.companions) ? inventorySnapshot.companions : [];
        if (!companions.length || !player) return [];
        const playerId = normalizeText(player.id);
        const playerName = normalizeText(player.name);
        return companions
            .filter((companion) => {
                const ownerCharacterId = normalizeText(companion.ownerCharacterId);
                if (!ownerCharacterId) return false;
                return ownerCharacterId === playerId || ownerCharacterId === playerName;
            })
            .sort((left, right) => String(left.displayName || left.name || "").localeCompare(String(right.displayName || right.name || ""), "it"));
    }

    function buildReadableAssetSlug(...parts) {
        const seen = new Set();
        return parts
            .map((part) => slugify(part || ""))
            .filter(Boolean)
            .filter((part) => {
                if (seen.has(part)) return false;
                seen.add(part);
                return true;
            })
            .join("-");
    }

    function getCompanionReadableEntityId(ownerCharacterId, companion) {
        const companionActorId = companion?.actorId || companion?.id || "";
        const companionName = companion?.foundryName || companion?.name || companion?.displayName || "companion";
        return buildReadableAssetSlug(ownerCharacterId || "personaggio", companionName, companionActorId);
    }

    function getCompanionImages(companion, entries, worldId) {
        const actorId = companion.actorId || companion.id;
        const managed = actorId && entries.find(entry =>
            entry.relationshipType === "companion" && (!worldId || entry.worldId === worldId)
            && normalizeText(entry.ownerCharacterId) === normalizeText(companion.ownerCharacterId)
            && String(entry.actorId || entry.foundryActorId).toLowerCase() === String(actorId).toLowerCase()
        );
        const media = managed?.media || companion.media || {};
        const path = slot => typeof slot === "string" ? slot : slot?.path;
        const managedToken = path(media.token);
        const tokenPath = companion?.token?.img || managedToken || "";
        const avatarVariant = getAvatarVariantPath(tokenPath);
        const ownerCharacterId = slugify(companion?.ownerCharacterId || companion?.characterId || "");
        const syncedEntityId = ownerCharacterId ? getCompanionReadableEntityId(ownerCharacterId, companion) : "";
        const campaignId = getCurrentCampaignId();
        const companionFolder = `campaigns/${campaignId}/companions/${ownerCharacterId}`;
        const legacyCompanionFolder = campaignId === "cripta-di-sangue" ? `companions/${ownerCharacterId}` : "";
        const syncedToken = syncedEntityId ? `media/${companionFolder}/${syncedEntityId}-token.webp` : "";
        const syncedAvatar = syncedEntityId ? `media/${companionFolder}/${syncedEntityId}-avatar.webp` : "";
        const legacySyncedToken = syncedEntityId && legacyCompanionFolder ? `media/${legacyCompanionFolder}/${syncedEntityId}-token.webp` : "";
        const legacySyncedAvatar = syncedEntityId && legacyCompanionFolder ? `media/${legacyCompanionFolder}/${syncedEntityId}-avatar.webp` : "";
        const tokens = [managedToken, tokenPath, syncedToken, legacySyncedToken].map(resolvePublicImageUrl).filter(Boolean);
        const portraits = [path(media.avatar), companion.img, syncedAvatar, legacySyncedAvatar, path(media.idle), avatarVariant]
            .map(resolvePublicImageUrl).filter(url => url && !tokens.includes(url));
        return { portraits, tokens };
    }

    function renderCompanions(companions) {
        if (!companions.length) return "";
        const portraits = companions.map((companion) => {
            const companionTitle = companion.displayName || companion.name || "Companion";
            return `
                <li class="player-companion">
                    <span class="player-art">
                        <span class="player-illustration" aria-hidden="true"></span>
                    </span>
                    <span>${escapeHtml(companionTitle)}</span>
                </li>
            `;
        }).join("");
        return `
            <div class="player-companions">
                <span class="player-companions-label"><i class="fas fa-paw" aria-hidden="true"></i>${companions.length === 1 ? "Compagno" : "Compagni"}</span>
                <ul class="player-companions-list">${portraits}</ul>
            </div>
        `;
    }

    function formatDateTime(value) {
        if (!value) return "mai";
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) return "data non valida";
        return new Intl.DateTimeFormat("it-IT", {
            day: "2-digit",
            month: "2-digit",
            hour: "2-digit",
            minute: "2-digit"
        }).format(date);
    }

    function renderPlayerCard(player, actor, companions) {
        const images = getPlayerImages(player);
        const isInactive = player.isActive === false;
        const cardClasses = `npc-card player-card ${isInactive ? "player-card--inactive" : ""}`.trim();
        const statusBadge = isInactive
            ? `<span class="player-status-badge">${escapeHtml(player.statusLabel || "Fuori dal gruppo")}</span>`
            : "";
        const listUrl = resolvePlayerImageUrl(player, images.main);
        const listFallback = resolvePlayerImageUrl(player, images.fallback);
        const playerUrl = window.CriptaApp?.urls?.player?.(player, player._managedActor ? [player._managedActor] : [])
            || `../pages/characters/character.html?id=${encodeURIComponent(player.id)}&type=player`;

        const rosterSearch = normalizeRosterSearch([
            player.name,
            player.role,
            player.description,
            ...(Array.isArray(actor?.equippedItems) ? actor.equippedItems.map((item) => item?.name) : []),
            ...(Array.isArray(actor?.attunementItems) ? actor.attunementItems.map((item) => item?.name) : [])
        ].filter(Boolean).join(" "));

        return `
            <a href="${escapeHtml(playerUrl)}" class="${cardClasses}" data-roster-card="player" data-roster-state="${isInactive ? "inactive" : "active"}" data-roster-search="${escapeHtml(rosterSearch)}">
                <div class="player-art">
                    <div class="player-illustration">
                        <div class="npc-avatar-container">
                            <img src="${escapeHtml(listUrl)}" data-original-src="${escapeHtml(listUrl)}" ${listFallback ? `data-fallback-src="${escapeHtml(listFallback)}"` : ""} data-media-dedicated="${images.dedicated ? "true" : "false"}" alt="" class="npc-img-pop img-main" loading="eager" decoding="async" fetchpriority="auto" style="${buildImageStyle("avatar", images.adjust)}">
                        </div>
                    </div>
                </div>
                <div class="npc-info">
                    <h3 class="npc-name">${escapeHtml(player.name)}</h3>
                    ${player.role ? `<span class="npc-role">${escapeHtml(player.role)}</span>` : ""}
                    ${statusBadge}
                </div>
                ${renderCompanions(companions)}
            </a>
        `;
    }

    function initPlayerRosterControls(root) {
        const search = document.getElementById("players-search");
        const filters = document.getElementById("players-state-filters");
        const countTargets = [document.getElementById("players-count"), document.getElementById("players-section-count")].filter(Boolean);
        const collection = root.closest(".roster-collection");
        const empty = document.getElementById("players-filter-empty");
        const state = { query: "", status: "all" };

        const apply = () => {
            const query = normalizeRosterSearch(state.query);
            const cards = Array.from(root.querySelectorAll('[data-roster-card="player"]'));
            let visibleTotal = 0;
            cards.forEach((card) => {
                const matchesQuery = !query || String(card.dataset.rosterSearch || "").includes(query);
                const matchesStatus = state.status === "all" || card.dataset.rosterState === state.status;
                card.hidden = !(matchesQuery && matchesStatus);
                if (!card.hidden) visibleTotal += 1;
            });
            const label = `${visibleTotal} ${visibleTotal === 1 ? "personaggio" : "personaggi"}`;
            countTargets.forEach((target) => { target.textContent = label; });
            if (collection) collection.hidden = visibleTotal === 0;
            if (empty) empty.hidden = visibleTotal !== 0;
        };

        search?.addEventListener("input", (event) => {
            state.query = event.target.value;
            apply();
        });
        filters?.addEventListener("click", (event) => {
            const button = event.target.closest("[data-roster-filter]");
            if (!button) return;
            state.status = button.dataset.rosterFilter || "all";
            filters.querySelectorAll("[data-roster-filter]").forEach((entry) => {
                const active = entry === button;
                entry.classList.toggle("is-active", active);
                entry.setAttribute("aria-pressed", active ? "true" : "false");
            });
            apply();
        });
        apply();
    }

    try {
        const [rosterPlayers, inventorySnapshot, managedResult] = await Promise.all([
            fetchJson(dataUrl("players.json"), []),
            loadInventorySnapshot(),
            loadManagedPlayerIndex()
        ]);
        const syncStamp = document.getElementById("players-sync");
        const syncedAt = inventorySnapshot?.savedAt || inventorySnapshot?.generatedAt;
        if (syncStamp && syncedAt) syncStamp.textContent = `Foundry · ${formatDateTime(syncedAt)}`;
        const players = buildPlayerRoster(rosterPlayers, managedResult);
        const visiblePlayers = window.WikiSpoiler ? window.WikiSpoiler.filterVisible(players) : players;

        if (!visiblePlayers.length) {
            container.innerHTML = "<p>Nessun giocatore trovato.</p>";
            return;
        }

        visiblePlayers.sort((a, b) => {
            const aInactive = a.isActive === false ? 1 : 0;
            const bInactive = b.isActive === false ? 1 : 0;
            if (aInactive !== bInactive) return aInactive - bInactive;
            return String(a.name || "").localeCompare(String(b.name || ""), "it");
        });

        await resolvePlayerCardImageAvailability(visiblePlayers);

        const roster = visiblePlayers.map(player => ({ player, companions: getPlayerCompanions(inventorySnapshot, player) }));
        container.innerHTML = roster
            .map(({ player, companions }) => renderPlayerCard(player, findPlayerActor(inventorySnapshot, player), companions))
            .join("");
        applyPlayerPortraits(container, roster, managedResult.entries);
        initPlayerRosterControls(container);
        window.CriptaRosterMedia?.init(container);
    } catch (error) {
        console.error("Errore nel caricamento dei dati dei giocatori:", error);
        container.innerHTML = '<p style="color: var(--status-dead);">Impossibile caricare i dati dei giocatori. Controlla la console per maggiori dettagli.</p>';
    }
});
