window.CriptaApp.onPageReady("index", () => {
    const fetchJson = (url, label) => {
        if (typeof window.CriptaApp?.fetchJson === "function") {
            return window.CriptaApp.fetchJson(url);
        }

        return fetch(url).then(response => {
            if (!response.ok) {
                throw new Error(`${label} (${response.status})`);
            }
            return response.json();
        });
    };

    function resolveImageUrl(path, fallback = 'assets/img/logo.webp') {
        const value = String(path || '').trim();
        if (!value) return fallback;
        if (/^(https?:|data:|blob:)/i.test(value)) return value;
        if (value.startsWith('media/')) return window.CriptaApp.urls.api(value);
        if (value.startsWith('/media/')) return window.CriptaApp.urls.api(value.slice(1));
        if (value.startsWith('assets/')) return value;
        return `assets/${value}`;
    }

    function slugify(value) {
        return window.CriptaApp.utils.slugify(value, 'personaggio');
    }

    function escapeHtml(value) {
        return window.CriptaApp.utils.escapeHtml(value);
    }

    function getCurrentCampaignId() {
        return window.CriptaApp?.campaigns?.currentId?.() || 'cripta-di-sangue';
    }

    function buildSiteUrl(path) {
        if (typeof window.CriptaApp?.urls?.site === 'function') {
            return window.CriptaApp.urls.site(path);
        }
        const url = new URL(path, window.location.href);
        const campaignId = getCurrentCampaignId();
        if (campaignId && campaignId !== 'cripta-di-sangue') {
            url.searchParams.set('campaign', campaignId);
        }
        return url.toString();
    }

    async function loadManagedPlayerIndex() {
        try {
            if (typeof window.CriptaApp?.api?.get !== 'function') return { actors: [], archivedLegacyCharacterIds: [] };
            const token = String(window.CriptaDiscordAuth?.getToken?.() || '').trim();
            const payload = await window.CriptaApp.api.get('api/managed-actors?view=directory', {
                cache: false,
                ...(token ? { token } : {})
            });
            return {
                actors: Array.isArray(payload?.data) ? payload.data : [],
                managedLegacyCharacterIds: payload?.managedLegacyCharacterIds || [],
                archivedLegacyCharacterIds: Array.isArray(payload?.archivedLegacyCharacterIds) ? payload.archivedLegacyCharacterIds : []
            };
        } catch (error) {
            console.info('Schede gestite non disponibili nella home:', error);
            return { actors: [], archivedLegacyCharacterIds: [] };
        }
    }

    function getSyncedPlayerImagePath(player, variant = 'hover') {
        if (typeof window.CriptaMedia?.buildPlayerMediaPath === 'function') {
            return window.CriptaMedia.buildPlayerMediaPath(player, variant, { campaignId: getCurrentCampaignId() });
        }
        const playerId = slugify(player?.id || player?.name || 'personaggio');
        return `media/campaigns/${getCurrentCampaignId()}/players/${playerId}-${variant}.webp`;
    }

    function getSyncedNpcImagePath(npc, variant = 'hover') {
        if (typeof window.CriptaMedia?.buildNpcMediaPath === 'function') {
            return window.CriptaMedia.buildNpcMediaPath(npc, variant, { campaignId: getCurrentCampaignId() });
        }
        const npcId = slugify(npc?.id || npc?.name || 'npc');
        return `media/campaigns/${getCurrentCampaignId()}/characters/${npcId}/${variant}.webp`;
    }

    function addImageCandidate(candidates, path) {
        const url = resolveImageUrl(path, '');
        if (url && !candidates.includes(url)) candidates.push(url);
    }

    function addManagedImageEntry(entries, descriptor) {
        const url = resolveImageUrl(descriptor?.path, '');
        if (!url || entries.some((entry) => entry.url === url)) return;
        entries.push({
            url,
            frameCircle: window.CriptaImageAdjust?.normalizeFrameCircle?.(descriptor?.presentation?.frameCircle) || null
        });
    }

    function getManagedPlayerImageEntries(player) {
        const media = player?._managedActor?.media || null;
        if (!media) return [];
        const entries = [];
        addManagedImageEntry(entries, media.idle);
        addManagedImageEntry(entries, media.token);
        addManagedImageEntry(entries, media.avatar);
        addManagedImageEntry(entries, media.hover);
        entries.push({ url: resolveImageUrl('assets/img/logo.webp'), frameCircle: null });
        return entries;
    }

    function getPlayerImageCandidates(player) {
        const managedEntries = getManagedPlayerImageEntries(player);
        if (managedEntries.length) return managedEntries.map((entry) => entry.url);

        const candidates = [];
        const images = player?.images || {};
        addImageCandidate(candidates, images.hover || images.cardHover || images.listHover || images.showcaseHover);
        addImageCandidate(candidates, getSyncedPlayerImagePath(player, 'hover'));
        addImageCandidate(candidates, images.idle || images.card || images.list || images.showcase);
        addImageCandidate(candidates, getSyncedPlayerImagePath(player, 'idle'));
        addImageCandidate(candidates, images.token);
        addImageCandidate(candidates, getSyncedPlayerImagePath(player, 'token'));
        addImageCandidate(candidates, images.avatar || images.portrait);
        addImageCandidate(candidates, getSyncedPlayerImagePath(player, 'avatar'));

        if (getCurrentCampaignId() === 'cripta-di-sangue') {
            const playerId = slugify(player?.id || player?.name || 'personaggio');
            addImageCandidate(candidates, `media/players/${playerId}_animation.webp`);
            addImageCandidate(candidates, `media/players/${playerId}_transp.webp`);
            addImageCandidate(candidates, `media/players/${playerId}.webp`);
        }

        addImageCandidate(candidates, 'assets/img/logo.webp');
        return candidates;
    }

    function buildFrameCircleAttributes(circle) {
        if (!circle) return '';
        return ` data-frame-circle="1" data-frame-circle-x="${circle.x}" data-frame-circle-y="${circle.y}" data-frame-circle-radius="${circle.radius}"`;
    }

    function resetHomeFrameCircleLayout(image) {
        [
            'position', 'inset', 'left', 'top', 'width', 'height', 'maxWidth', 'maxHeight',
            'objectFit', 'objectPosition', 'transform', 'transformOrigin'
        ].forEach((property) => image.style[property] = '');
    }

    function setupHomePlayerImages(container) {
        container.querySelectorAll('img[data-home-player-media]').forEach((image) => {
            const applyFrame = () => window.CriptaImageAdjust?.applyFrameCircleLayout?.(image);
            image.addEventListener('load', applyFrame);
            image.addEventListener('error', () => {
                let fallbacks = [];
                try {
                    fallbacks = JSON.parse(image.dataset.homePlayerFallbacks || '[]');
                } catch (_) {
                    fallbacks = [];
                }
                const next = fallbacks.shift();
                image.dataset.homePlayerFallbacks = JSON.stringify(fallbacks);
                if (!next?.url) {
                    image.style.display = 'none';
                    return;
                }
                resetHomeFrameCircleLayout(image);
                window.CriptaImageAdjust?.setFrameCircleDataset?.(image, next.frameCircle || null);
                image.src = next.url;
            });
            applyFrame();
        });
        window.CriptaImageAdjust?.initFrameCircleImages?.(container);
    }

    function buildImageFallbackAttributes(urls) {
        const candidates = Array.isArray(urls) ? urls.filter(Boolean) : [];
        const fallbacks = candidates.slice(1);
        if (!fallbacks.length) {
            return ` onerror="this.style.display='none'"`;
        }
        return ` data-fallback-srcs='${escapeHtml(JSON.stringify(fallbacks))}' onerror="var f=JSON.parse(this.dataset.fallbackSrcs||'[]');var n=f.shift();this.dataset.fallbackSrcs=JSON.stringify(f);if(n){this.src=n;}else{this.style.display='none';this.onerror=null;}"`;
    }

    function buildImageFallbackHandler(fallbackUrl) {
        const value = String(fallbackUrl || '').replace(/'/g, "\\'");
        return value ? ` onerror="this.onerror=null;this.src='${value}'"` : '';
    }

    function updateHeroMetric(id, value) {
        const element = document.getElementById(id);
        if (element) element.textContent = String(Number.isFinite(Number(value)) ? Number(value) : 0);
    }

    // Keep callbacks bound to this view, even when changing campaigns during loading.
    const cover = document.querySelector('.archive-hero--home');
    if (!cover) return;
    const campaignId = getCurrentCampaignId();
    const isCurrent = () => cover.isConnected && campaignId === getCurrentCampaignId();
    document.querySelector('.home-hero__quote').hidden = campaignId !== 'cripta-di-sangue';
    window.CriptaApp.campaigns.ready().then(campaign => {
        if (isCurrent() && campaign?.name) cover.querySelector('h1').textContent = campaign.name;
    });

    // Read the same journal as Sessioni. Never bootstrap or edit it from the dashboard.
    window.CriptaSessions.load().then(journal => {
        if (!isCurrent()) return;
        const published = journal.sessions.filter(s => s.status === 'published')
            .sort((a, b) => b.date.localeCompare(a.date) || Number(!!b.chronicle) - Number(!!a.chronicle) || b.number - a.number);
        updateHeroMetric('home-session-count', published.length);
        setupLatestSession(published[0], document.getElementById('latest-events-section'));
        const record = published[0]?.chronicle;
        const resume = document.getElementById('kc-resume');
        if (resume && record && (record.resume.where || record.resume.situation || record.deadlines.length)) {
            resume.innerHTML = `<div><span>Da dove ripartiamo</span>
                <h2 id="kc-resume-heading">${escapeHtml(record.resume.where || record.title)}</h2>
                <p>${escapeHtml(record.resume.situation)}</p>
                <a class="kc-link" href="${escapeHtml(buildSiteUrl('pages/cronache.html'))}">Segui le indagini <i class="fa-solid fa-arrow-right"></i></a></div>
                ${record.deadlines.length ? `<aside><span>Da ricordare</span>${record.deadlines.slice(0, 3).map(d =>
                    `<p>${escapeHtml([d.when, d.time, d.title].filter(Boolean).join(" · "))}</p>`).join("")}</aside>` : ""}`;
            resume.hidden = false;
        }
    }).catch(() => {
        if (isCurrent()) document.getElementById('latest-events-section').hidden = true;
    });

    Promise.all([
        fetchJson(window.CriptaApp?.urls?.data?.('players.json') || 'assets/data/players.json', 'Errore caricamento players.json').catch((error) => {
            console.info('Player non disponibili per questa campagna:', error);
            return [];
        }),
        loadManagedPlayerIndex()
    ]).then(([playersData, managedDirectory]) => {
        if (!isCurrent()) return;
        setupHomePlayers(playersData, managedDirectory.actors);
        setupRecentNpcs(managedDirectory);
    });

    const sessionContainer = document.getElementById('next-session-container');
    window.CriptaNextSession.loadConfig({ fallbackPath: window.CriptaApp.urls.data('next-session.json') })
        .then(config => isCurrent() && window.CriptaNextSession.render(config, sessionContainer))
        .catch(() => { sessionContainer.textContent = 'Prossima sessione non disponibile.'; });

    function setupLatestSession(session, container) {
        if (!container) return;
        container.hidden = !session;
        if (session) {
            let summaryText = (session.teaser || session.events.find(event => event.visibility !== 'dm')?.text || session.title)
                .replace(/\s+/g, ' ').trim();
            if (summaryText.length > 250) {
                summaryText = summaryText.substring(0, 250) + '...';
            }

            const number = session.chronicle ? "Ultima cronaca" : `Sessione ${session.number}`;
            const anchor = session.chronicle ? session.id : 'session-' + session.number;
            const title = session.title?.trim() || number;
            container.innerHTML = `
            <div class="cover-chapter">
                <span>${title === number ? 'Ultima sessione' : escapeHtml(number)}</span>
                <span>${escapeHtml(window.CriptaSessions.dateLabel(session.date, session.dateLabel))}</span>
            </div>
            <h2 id="home-events-title">${escapeHtml(title)}</h2>
            ${summaryText && summaryText !== title ? `<p>${escapeHtml(summaryText)}</p>` : ''}
            <a href="${escapeHtml(buildSiteUrl('pages/sessioni.html#' + anchor))}" class="read-more">Leggi il riassunto completo <i class="fa-solid fa-arrow-right" aria-hidden="true"></i></a>
        `;
        }
    }

    function setupCover(players, managedPlayers) {
        const party = cover.querySelector('.home-hero__party');
        const art = cover.querySelector('.home-hero__art');
        const signature = cover.querySelector('.home-hero__signature');
        let selected;
        function select(player, button) {
            if (selected === button) return;
            selected?.setAttribute('aria-pressed', 'false');
            selected = button;
            button.setAttribute('aria-pressed', 'true');
            signature.textContent = player.name;
            signature.href = window.CriptaApp.urls.player(player, managedPlayers);
            signature.hidden = false;
            const full = resolveImageUrl(player._managedActor?.media?.avatar?.path || player.images?.portrait, '');
            const thumbnail = button.querySelector('img');
            const show = (image, token) => {
                if (selected !== button || !isCurrent()) return;
                image.classList.toggle('is-token', token);
                image.classList.toggle('is-tall', image.naturalHeight > image.naturalWidth * 1.65);
                // The soft backdrop fills wide covers without magnifying a portrait past the face.
                if (token) {
                    art.replaceChildren(image);
                } else {
                    const backdrop = image.cloneNode(false);
                    backdrop.className = 'home-hero__backdrop';
                    art.replaceChildren(backdrop, image);
                }
                cover.classList.add('has-portrait');
            };
            // Use the already requested thumbnail until the full illustration is ready.
            let portraitReady = false;
            const preview = () => {
                if (portraitReady || selected !== button || !isCurrent()) return;
                if (thumbnail?.naturalWidth && thumbnail.getAttribute('src') !== 'assets/img/logo.webp') {
                    show(thumbnail.cloneNode(false), true);
                } else {
                    art.replaceChildren();
                    cover.classList.remove('has-portrait');
                }
            };
            if (!thumbnail || thumbnail.naturalWidth) preview();
            else {
                thumbnail.addEventListener('load', preview, { once: true });
                art.replaceChildren();
                cover.classList.remove('has-portrait');
            }
            if (!full) return;
            const image = new Image();
            image.alt = '';
            image.decoding = 'async';
            image.fetchPriority = 'high';
            image.onload = () => {
                portraitReady = true;
                show(image, image.naturalHeight === image.naturalWidth || image.naturalWidth < 400);
            };
            image.src = full;
        }
        players.forEach(player => {
            const candidates = getPlayerImageCandidates(player);
            const button = document.createElement('button');
            button.type = 'button';
            button.title = player.name;
            button.setAttribute('aria-label', player.name);
            button.setAttribute('aria-pressed', 'false');
            const thumb = new Image();
            thumb.alt = '';
            thumb.onerror = () => {
                if (candidates.length) thumb.src = candidates.shift();
                else thumb.replaceWith(player.name.slice(0, 1));
            };
            thumb.src = candidates.shift();
            button.append(thumb);
            button.addEventListener('click', () => select(player, button));
            party.append(button);
        });
        party.hidden = players.length < 2;
        if (players.length) select(players[0], party.firstElementChild);
    }

    async function setupRecentNpcs(directory) {
        const container = document.getElementById('recent-npcs-row');
        if (!container) return;
        const panel = container.closest('.home-npcs-panel');
        if (panel) panel.hidden = false;

        try {
            const data = await fetchJson(window.CriptaApp?.urls?.data?.('home-recent-npcs.json') || 'assets/data/home-recent-npcs.json', 'Lista NPC recenti non trovata');
            if (!isCurrent()) return;
            const archivedIds = new Set(directory.archivedLegacyCharacterIds);
            const managedIds = new Set(directory.managedLegacyCharacterIds || []);
            const visible = new Map(directory.actors.filter(actor => actor.profile?.legacyCharacterId)
                .map(actor => [actor.profile.legacyCharacterId, actor]));
            const items = (data.items || []).flatMap(npc => {
                const id = slugify(npc.id || npc.entityId || '');
                if (archivedIds.has(id) || (managedIds.has(id) && !visible.has(id))) return [];
                const actor = visible.get(id);
                if (!actor?.formLabels?.length) return [npc];
                const media = actor.media || {};
                const params = new URLSearchParams({ world: actor.worldId, actor: actor.actorId });
                if (!actor.permissions?.canReadStats) params.set('profile', '1');
                return [{ ...npc, name: actor.name, role: actor.profile.role,
                    managedImage: media.hover?.path || media.idle?.path || media.token?.path || media.avatar?.path || 'assets/img/logo.webp',
                    url: `pages/characters/managed-actor.html?${params}` }];
            });
            if (items.length === 0) {
                container.innerHTML = '';
                if (panel) panel.hidden = true;
                return;
            }

            container.innerHTML = items.slice(0, 4).map(npc => renderRecentNpcCard(npc)).join('');
        } catch (error) {
            if (!/HTTP 404/i.test(String(error?.message || error))) {
                console.warn('Impossibile caricare NPC recenti:', error);
            }
            container.innerHTML = '';
            if (panel) panel.hidden = true;
        }
    }

    function buildManagedHomePlayers(rosterPlayers, managedPlayers) {
        const roster = Array.isArray(rosterPlayers) ? rosterPlayers : [];
        const rosterById = new Map(roster.map((player, index) => [slugify(player?.id || ''), { player, index }]));
        return (Array.isArray(managedPlayers) ? managedPlayers : [])
            .filter((actor) => {
                const relationshipType = String(actor?.relationshipType || '').trim().toLowerCase();
                const actorType = String(actor?.actorType || '').trim().toLowerCase();
                const ownerCharacterId = String(actor?.ownerCharacterId || '').trim();
                return Boolean(ownerCharacterId) && (relationshipType === 'player' || actorType === 'character' || actorType === 'player');
            })
            .map((actor) => {
                const id = slugify(actor.ownerCharacterId);
                const rosterEntry = rosterById.get(id);
                const legacyMetadata = rosterEntry?.player || {};
                const archived = String(actor?.profile?.lifecycle?.state || 'active').toLowerCase() === 'archived';
                return {
                    id,
                    name: (legacyMetadata.directoryConfigured && legacyMetadata.name) || actor.name || legacyMetadata.name || id,
                    role: actor?.profile?.role || legacyMetadata.role || 'Protagonista',
                    hidden: legacyMetadata.hidden === true,
                    isActive: !archived && actor.rosterActive !== false && legacyMetadata.isActive !== false,
                    _managedActor: actor,
                    _rosterOrder: Number.isInteger(rosterEntry?.index) ? rosterEntry.index : Number.MAX_SAFE_INTEGER
                };
            })
            .concat(roster.filter(player => player.standalonePlayer).map(player => ({...player, _rosterOrder: rosterById.get(slugify(player.id)).index})))
            .sort((left, right) => {
                if (left._rosterOrder !== right._rosterOrder) return left._rosterOrder - right._rosterOrder;
                return String(left.name || '').localeCompare(String(right.name || ''), 'it');
            });
    }

    function setupHomePlayers(players, managedPlayers = []) {
        const container = document.getElementById('home-players-row');
        if (!container) return;

        const activePlayers = buildManagedHomePlayers(players, managedPlayers)
            .filter((player) => !player.hidden && player.isActive !== false);
        const items = activePlayers.slice(0, 4);

        updateHeroMetric('home-player-count', activePlayers.length);
        setupCover(activePlayers, managedPlayers);
        if (items.length === 0) {
            container.closest('.home-protagonists-panel').hidden = true;
            return;
        }

        container.innerHTML = items.map((player) => renderHomePlayerCard(player, managedPlayers)).join('');
        setupHomePlayerImages(container);
    }

    function renderHomePlayerCard(player, managedPlayers = []) {
        const managedEntries = getManagedPlayerImageEntries(player);
        const imageCandidates = managedEntries.length
            ? managedEntries.map((entry) => entry.url)
            : getPlayerImageCandidates(player);
        const primaryEntry = managedEntries[0] || { url: imageCandidates[0], frameCircle: null };
        const avatarPath = primaryEntry.url || resolveImageUrl('', 'assets/img/logo.webp');
        const fallbackEntries = managedEntries.length
            ? managedEntries.slice(1)
            : imageCandidates.slice(1).map((url) => ({ url, frameCircle: null }));
        const playerUrl = window.CriptaApp?.urls?.player?.(player, managedPlayers)
            || buildSiteUrl(`pages/characters/character.html?id=${encodeURIComponent(player.id)}&type=player`);
        return `
            <a href="${escapeHtml(playerUrl)}" class="home-char-card home-char-card--player mini">
                <div class="home-char-avatar" data-frame-circle-host="true"><img src="${escapeHtml(avatarPath)}" alt="${escapeHtml(player.name)}" loading="eager" fetchpriority="high" decoding="async" data-home-player-media data-home-player-fallbacks='${escapeHtml(JSON.stringify(fallbackEntries))}'${buildFrameCircleAttributes(primaryEntry.frameCircle)}></div>
                <div class="home-char-info">
                    <h4 class="name">${escapeHtml(player.name)}</h4>
                    <span class="role">${escapeHtml(player.role || 'Protagonista')}</span>
                </div>
                <span class="home-char-card__arrow" aria-hidden="true"><i class="fa-solid fa-chevron-right"></i></span>
            </a>
        `;
    }

    function renderRecentNpcCard(npc) {
        const avatarPath = resolveImageUrl(npc.managedImage || getSyncedNpcImagePath(npc, 'hover'));
        const fallbackPath = resolveImageUrl(npc.managedImage ? '' : npc.hoverFallback || npc.token || npc.avatar);
        const rawUrl = npc.url || `pages/characters/character.html?id=${encodeURIComponent(npc.id || '')}`;
        const url = buildSiteUrl(rawUrl);
        return `
            <a href="${escapeHtml(url)}" class="home-char-card home-char-card--npc mini">
                <div class="home-char-avatar"><img src="${escapeHtml(avatarPath)}" alt="${escapeHtml(npc.name || 'NPC')}" loading="eager" decoding="async"${buildImageFallbackHandler(fallbackPath)}></div>
                <div class="home-char-info">
                    <h4 class="name">${escapeHtml(npc.name || 'NPC')}</h4>
                    <span class="role">${escapeHtml(npc.role || 'NPC')}</span>
                </div>
                <span class="home-char-card__arrow" aria-hidden="true"><i class="fa-solid fa-chevron-right"></i></span>
            </a>
        `;
    }
});
