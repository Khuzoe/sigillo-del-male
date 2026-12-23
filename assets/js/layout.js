const SIDEBAR_CACHE_KEY = "wiki_sidebar_html_v5";
const SIDEBAR_ASSET_VERSION = "20261222-automazioni-web";
const SIDEBAR_COLLAPSED_KEY = "wiki_sidebar_collapsed_v1";
const SIDEBAR_MOBILE_QUERY = "(max-width: 900px)";
const DISCORD_WORKER_URL = "https://sigillo-api.khuzoe.workers.dev";
const DISCORD_TOKEN_KEY = "discord_jwt";
const DEFAULT_CAMPAIGN_ID = "cripta-di-sangue";
const EMBED_SCRIPT_WARMUP_PATHS = [
    "assets/js/pages/index.js",
    "assets/js/pages/npcs.js",
    "assets/js/pages/giocatori.js",
    "assets/js/pages/missioni.js",
    "assets/js/pages/sessioni.js",
    "assets/js/pages/cronache.js",
    "assets/js/pages/legami.js",
    "assets/js/pages/oggetti.js",
    "assets/js/pages/appunti.js",
    "assets/js/pages/calendar.js",
    "assets/js/pages/famiglia-von-t.js",
    "assets/js/pages/locations.js",
    "assets/js/pages/location-detail.js",
    "assets/js/pages/asset-sync.js"
];
const prefetchedUrls = new Set();
const loadedSpaScripts = new Set();
const pageScopes = new Map();
const initialInlineHeadStyles = new WeakSet();
const spaScrollPositions = new Map();
const navigationLeaveGuards = new Map();
let discordAuthCache = null;
let discordAuthPromise = null;
const dmIdentityCache = new Map();
let dmIdentityPromise = null;
const jsonCache = new Map();
const directoryFallbacks = new Map();
const apiResponseCache = new Map();
let wikiSearchCache = null;
const API_GET_CACHE_TTL_MS = 45 * 1000;
const isEmbedMode = new URLSearchParams(window.location.search).get("embed") === "1";
const isEmbeddedRuntime = isEmbedMode || window.self !== window.top;
const EMBEDDED_PARENT_ORIGIN_KEY = "cripta_embedded_parent_origin_v1";
const TRUSTED_FOUNDRY_PARENT_ORIGINS = new Set([
    "https://desktop-5bh5mve.tail197377.ts.net"
]);
const embeddedParentOrigin = resolveEmbeddedParentOrigin();
let embeddedDiscordToken = "";
let embeddedDiscordPopup = null;
let spaNavigationInProgress = false;
let currentCampaignId = DEFAULT_CAMPAIGN_ID;
let currentCampaignConfig = null;
let campaignConfigPromise = null;
let currentSpaUrl = window.location.href;
let activeSidebarSectionOverride = { url: "", section: "" };
let sidebarLastFocus = null;
let sidebarNavigationBound = false;

document.addEventListener("error", (event) => {
    const link = event.target;
    if (!link.matches?.('link[rel~="stylesheet"][data-retry-style]')) return;
    link.removeAttribute("data-retry-style");
    const href = link.href;
    window.setTimeout(() => {
        if (!link.isConnected || link.href !== href) return;
        const retryUrl = new URL(href);
        retryUrl.searchParams.set("_retry", "1");
        link.href = retryUrl.href;
    }, 400);
}, true);

document.addEventListener("DOMContentLoaded", async function () {
    const scriptTag = document.querySelector('script[src*="layout.js"]');
    let basePath = "";

    if (scriptTag) {
        const src = scriptTag.getAttribute("src") || "";
        const cleanSrc = src.split(/[?#]/)[0];
        basePath = cleanSrc.replace("assets/js/layout.js", "");
    }

    window.CriptaBasePath = basePath;
    currentCampaignId = resolveCurrentCampaignId();
    document.documentElement.dataset.campaign = currentCampaignId;
    document.body.classList.toggle("is-embed", isEmbeddedRuntime);
    restoreSidebarPreference();
    await consumeDeviceCodeFromQuery();
    await applyCurrentCampaignConfig(basePath);

    ensurePerformanceHints();
    markInitialInlineHeadStyles();
    ensureFavicon(basePath);
    if (!isEmbeddedRuntime) {
        ensureTopAuthBar();
        initCommandPalette();
        initSidebarNavigation();
    }
    bindPrefetchForLinks(document);
    setDmOnlyVisibility(false);
    window.addEventListener("message", handleEmbeddedAuthMessage);
    postEmbeddedParentMessage({ type: "cripta-embed-ready" });
    loadSidebar(basePath);
    warmEmbedSectionScripts(basePath);
    initPageAccessControls(basePath);
    markInitialSpaScripts();
    initSpaNavigation();
    saveSpaScrollPosition(currentSpaUrl);
    window.requestAnimationFrame(() => {
        document.body.classList.add("page-ready");
        notifyEmbeddedLocation();
    });
});

function getCurrentPageId(url = window.location.href) {
    const target = new URL(url, window.location.href);
    if (target.pathname.endsWith("/")) return "index";

    const pathname = target.pathname.replace(/\/+$/, "");
    const filename = pathname.split("/").pop() || "index.html";
    if (!filename || filename === "index.html") return "index";
    if (filename === "character.html") return "character";
    return filename.replace(/\.html$/i, "");
}

function onPageReady(pageId, init) {
    if (typeof init !== "function") return;

    const run = async (event) => {
        if (pageId && getCurrentPageId() !== pageId) return;
        if (getCampaignId() !== DEFAULT_CAMPAIGN_ID && currentCampaignConfig?.id !== getCampaignId()) {
            const pageUrl = window.location.href;
            await waitForCurrentCampaignConfig();
            if (pageUrl !== window.location.href) return;
        }
        init(event);
    };

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", run, { once: true });
    } else if (!spaNavigationInProgress) {
        run({ type: "initial" });
    }

    document.addEventListener("cripta:spa-ready", run);
}

function initSpaNavigation() {
    if ("scrollRestoration" in history) {
        history.scrollRestoration = "manual";
    }

    document.addEventListener("click", (event) => {
        const link = event.target?.closest?.("a[href]");
        if (!shouldHandleSpaClick(event, link)) return;

        const targetUrl = buildSpaTargetUrl(link.href);
        if (!targetUrl) return;

        event.preventDefault();
        navigateSpa(targetUrl, { push: true });
    });

    window.addEventListener("popstate", () => {
        saveSpaScrollPosition(currentSpaUrl);
        navigateSpa(window.location.href, { push: false, historyTraversal: true });
    });

    window.addEventListener("beforeunload", (event) => {
        saveSpaScrollPosition(currentSpaUrl);
        if (!getNavigationLeaveBlockers().length) return;
        event.preventDefault();
        event.returnValue = "";
    });
}

function addNavigationLeaveGuard(id, guard) {
    const key = String(id || "").trim();
    if (!key || typeof guard !== "function") return () => {};
    navigationLeaveGuards.set(key, guard);
    return () => {
        if (navigationLeaveGuards.get(key) === guard) navigationLeaveGuards.delete(key);
    };
}

function removeNavigationLeaveGuard(id) {
    navigationLeaveGuards.delete(String(id || "").trim());
}

function getNavigationLeaveBlockers() {
    const blockers = [];
    navigationLeaveGuards.forEach((guard, id) => {
        try {
            const result = guard();
            if (!result || result.active === false) return;
            if (result === true) {
                blockers.push({ id });
                return;
            }
            if (typeof result === "string") {
                blockers.push({ id, message: result });
                return;
            }
            blockers.push({ id, ...result });
        } catch (error) {
            console.warn("Controllo modifiche non salvate fallito:", error);
        }
    });
    return blockers;
}

function confirmNavigationLeave() {
    const blockers = getNavigationLeaveBlockers();
    if (!blockers.length) return true;
    const message = blockers.find((entry) => entry.message)?.message
        || "Hai modifiche non salvate. Se lasci questa pagina andranno perse. Continuare senza salvare?";
    if (!window.confirm(message)) return false;
    blockers.forEach((entry) => {
        try {
            entry.discard?.();
        } catch (error) {
            console.warn("Pulizia modifiche non salvate fallita:", error);
        }
    });
    return true;
}

function shouldHandleSpaClick(event, link) {
    if (!link) return false;
    if (event.defaultPrevented || event.button !== 0) return false;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
    if (link.target && link.target !== "_self") return false;
    if (link.hasAttribute("download")) return false;

    const rawHref = link.getAttribute("href") || "";
    if (!rawHref || rawHref.startsWith("#")) return false;
    if (/^(mailto|tel|javascript):/i.test(rawHref)) return false;

    try {
        const target = new URL(link.href, window.location.href);
        const current = new URL(window.location.href);
        if (target.origin !== current.origin) return false;
        if (!/\.html$/i.test(target.pathname) && !target.pathname.endsWith("/")) return false;
        if (target.pathname === current.pathname && target.search === current.search) return true;
        return true;
    } catch (_) {
        return false;
    }
}

function buildSpaTargetUrl(href) {
    try {
        const target = new URL(href, window.location.href);
        applyCampaignToUrl(target);
        if (isEmbedMode && !target.searchParams.has("embed")) {
            target.searchParams.set("embed", "1");
        }
        return target.toString();
    } catch (_) {
        return "";
    }
}

async function navigateSpa(targetUrl, options = {}) {
    const { push = true, historyTraversal = false } = options;
    const target = new URL(targetUrl, window.location.href);
    const current = new URL(currentSpaUrl, window.location.href);
    const targetScroll = getSpaScrollPosition(target.toString());

    if (target.pathname === current.pathname && target.search === current.search) {
        if (target.hash && target.hash !== current.hash) {
            if (push) history.pushState({}, "", target.toString());
            scrollToCurrentHash();
        }
        return;
    }

    if (!confirmNavigationLeave()) {
        if (historyTraversal) history.pushState({}, "", currentSpaUrl);
        return;
    }

    const currentMain = document.querySelector("main");
    if (!currentMain || spaNavigationInProgress) {
        window.location.href = target.toString();
        return;
    }

    spaNavigationInProgress = true;
    document.body.classList.add("spa-loading");
    currentMain.setAttribute("aria-busy", "true");
    saveSpaScrollPosition(currentSpaUrl);

    try {
        const response = await fetch(target.toString(), {
            headers: { Accept: "text/html" },
            credentials: "same-origin"
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);

        const html = await response.text();
        const nextDocument = new DOMParser().parseFromString(html, "text/html");
        const nextMain = nextDocument.querySelector("main");
        if (!nextMain) throw new Error("Pagina senza contenuto principale.");

        const importedMain = document.importNode(nextMain, true);
        const nextScripts = getSpaScriptSources(nextDocument, target);

        await runSpaExitTransition(currentMain);

        if (push) {
            history.pushState({}, "", target.toString());
        }
        currentSpaUrl = target.toString();

        currentCampaignId = resolveCurrentCampaignId(target);
        document.documentElement.dataset.campaign = currentCampaignId;
        document.title = nextDocument.title || document.title;
        await applyCurrentCampaignConfig(computeBasePathForUrl(target));
        syncSpaHead(nextDocument, target);
        ensurePerformanceHints();
        syncBodyState(nextDocument);
        disposePageScopes();
        removeSpaExtras();
        currentMain.replaceWith(importedMain);

        window.CriptaBasePath = computeBasePathForUrl(target);
        syncSidebarContainer(nextDocument, importedMain, window.CriptaBasePath);
        applyCampaignSidebarConfig(document.getElementById("sidebar-container"), window.CriptaBasePath);
        initCampaignSwitcher(document.getElementById("sidebar-container"));
        appendSpaExtras(nextDocument);
        ensureFavicon(window.CriptaBasePath);
        fixPaths(document.getElementById("sidebar-container"), window.CriptaBasePath);
        bindPrefetchForLinks(document.querySelector("main"));
        setActiveLink();
        setDmOnlyVisibility(false);
        initPageAccessControls(window.CriptaBasePath);
        runSpaEnterTransition();

        await loadSpaScripts(nextScripts);
        document.dispatchEvent(new CustomEvent("cripta:spa-ready", {
            detail: {
                pageId: getCurrentPageId(target.toString()),
                url: target.toString()
            }
        }));
        notifyEmbeddedLocation();

        if (target.hash) scrollToCurrentHash();
        else if (!push && targetScroll) window.scrollTo({ top: targetScroll.y, left: targetScroll.x, behavior: "auto" });
        else window.scrollTo({ top: 0, left: 0, behavior: "auto" });
    } catch (error) {
        console.error("Errore navigazione SPA:", error);
        window.location.href = target.toString();
    } finally {
        currentSpaUrl = window.location.href;
        spaNavigationInProgress = false;
        document.body.classList.remove("spa-loading");
        document.querySelector("main")?.removeAttribute("aria-busy");
    }
}

function getSpaUrlKey(url = window.location.href) {
    const target = new URL(url, window.location.href);
    target.hash = "";
    return target.toString();
}

function saveSpaScrollPosition(url = window.location.href) {
    spaScrollPositions.set(getSpaUrlKey(url), {
        x: window.scrollX || 0,
        y: window.scrollY || 0
    });
}

function getSpaScrollPosition(url = window.location.href) {
    return spaScrollPositions.get(getSpaUrlKey(url)) || null;
}

function computeBasePathForUrl(url) {
    const target = new URL(url, window.location.href);
    const parts = target.pathname.split("/").filter(Boolean);
    const file = parts[parts.length - 1] || "";
    if (!file || file === "index.html") return "";
    const toolsIndex = parts.lastIndexOf("tools");
    if (toolsIndex !== -1) {
        const depthBelowTools = Math.max(0, parts.length - toolsIndex - 2);
        return "../".repeat(depthBelowTools + 1);
    }
    const pageIndex = parts.lastIndexOf("pages");
    if (pageIndex === -1) return "";
    const depthBelowPages = Math.max(0, parts.length - pageIndex - 2);
    return "../".repeat(depthBelowPages + 1);
}

function syncBodyState(nextDocument) {
    const nextClassName = nextDocument.body?.className || "";
    document.body.className = nextClassName;
    document.body.classList.toggle("is-embed", isEmbeddedRuntime);
    restoreSidebarPreference();
    document.body.classList.add("page-ready");
    document.body.style.cssText = nextDocument.body?.style?.cssText || "";
}

function markInitialInlineHeadStyles() {
    document.head.querySelectorAll("style").forEach((style) => {
        initialInlineHeadStyles.add(style);
    });
}

async function applyCurrentCampaignConfig(basePath = getBasePath()) {
    currentCampaignConfig = await loadCampaignConfig(getCampaignId());
    document.documentElement.dataset.campaign = currentCampaignConfig.id || getCampaignId();
    const name = currentCampaignConfig.name;
    if (name) {
        document.title = getCurrentPageId() === 'index'
            ? `${name} - Home`
            : document.title.replace(/ \| (?:Cripta di Sangue|Sigillo del Male)$/i, () => ` | ${name}`);
    }
    loadCampaignTheme(currentCampaignConfig, basePath);
}

async function waitForCurrentCampaignConfig() {
    const campaignId = sanitizeCampaignId(getCampaignId());
    if (currentCampaignConfig && sanitizeCampaignId(currentCampaignConfig.id) === campaignId) return currentCampaignConfig;
    await applyCurrentCampaignConfig(getBasePath());
    return currentCampaignConfig;
}

async function loadCampaignConfig(campaignId = getCampaignId()) {
    const campaigns = await loadEnabledCampaigns();
    const id = sanitizeCampaignId(campaignId);
    return campaigns.find((campaign) => campaign.id === id)
        || { id, name: id, theme: DEFAULT_CAMPAIGN_ID, hiddenPages: [] };
}

function loadCampaignTheme(campaign, basePath = getBasePath()) {
    const theme = sanitizeCampaignId(campaign?.theme || campaign?.id || "");
    document.querySelectorAll("link[data-campaign-theme]").forEach((node) => node.remove());
    if (!theme || theme === DEFAULT_CAMPAIGN_ID) return;

    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = new URL(`${basePath || ""}assets/css/themes/${theme}.css`, window.location.href).toString();
    link.dataset.campaignTheme = theme;
    document.head.appendChild(link);
}

function syncSpaHead(nextDocument, targetUrl) {
    document.head.querySelectorAll("[data-spa-head], link[data-page-style]").forEach((node) => {
        if (node.dataset.campaignTheme) return;
        node.remove();
    });
    removeInitialPageStyles();

    nextDocument.head.querySelectorAll("style").forEach((style) => {
        const clone = document.importNode(style, true);
        clone.dataset.spaHead = "true";
        document.head.appendChild(clone);
    });

    nextDocument.head.querySelectorAll('link[rel~="stylesheet"]').forEach((link) => {
        const href = link.getAttribute("href") || "";
        if (!href) return;

        const absoluteHref = new URL(href, targetUrl || window.location.href).toString();
        const alreadyLoaded = Array.from(document.head.querySelectorAll('link[rel~="stylesheet"]'))
            .some((currentLink) => currentLink.href === absoluteHref);
        if (alreadyLoaded) return;

        const clone = document.importNode(link, true);
        clone.href = absoluteHref;
        clone.dataset.spaHead = "true";
        document.head.appendChild(clone);
    });
}

function ensurePerformanceHints() {
    ensureHeadLink("preconnect", DISCORD_WORKER_URL, { crossOrigin: "anonymous" });
    ensureHeadLink("dns-prefetch", "//sigillo-api.khuzoe.workers.dev");
    ensureHeadLink("dns-prefetch", "//cdnjs.cloudflare.com");
}

function ensureHeadLink(rel, href, attributes = {}) {
    const selector = `link[rel="${rel}"][href="${href}"]`;
    if (document.head.querySelector(selector)) return;

    const link = document.createElement("link");
    link.rel = rel;
    link.href = href;
    link.dataset.performanceHint = "true";
    Object.entries(attributes).forEach(([key, value]) => {
        if (value === undefined || value === null || value === false) return;
        link[key] = value === true ? "" : value;
    });
    document.head.appendChild(link);
}

function removeInitialPageStyles() {
    document.head.querySelectorAll("style").forEach((style) => {
        if (initialInlineHeadStyles.has(style)) {
            style.remove();
        }
    });
}

function removeSpaExtras() {
    document.querySelectorAll("[data-spa-extra]").forEach((node) => node.remove());
}

function appendSpaExtras(nextDocument) {
    const bodyChildren = Array.from(nextDocument.body?.children || []);
    const firstScript = Array.from(document.body.children).find((node) => node.tagName === "SCRIPT") || null;

    bodyChildren.forEach((child) => {
        if (child.matches?.("main, script, #sidebar-container")) return;
        const clone = document.importNode(child, true);
        clone.dataset.spaExtra = "true";
        document.body.insertBefore(clone, firstScript);
    });
}

function syncSidebarContainer(nextDocument, mainNode, basePath) {
    const nextHasSidebar = Boolean(nextDocument.querySelector("#sidebar-container"));
    const currentSidebar = document.getElementById("sidebar-container");

    if (!nextHasSidebar) {
        currentSidebar?.remove();
        return;
    }

    if (!currentSidebar) {
        const sidebar = document.createElement("nav");
        sidebar.className = "sidebar";
        sidebar.id = "sidebar-container";
        mainNode?.parentNode?.insertBefore(sidebar, mainNode);
        loadSidebar(basePath);
        return;
    }

    if (!currentSidebar.children.length) {
        loadSidebar(basePath);
    }
}

function getSpaScriptSources(nextDocument, targetUrl) {
    return Array.from(nextDocument.querySelectorAll("script[src]"))
        .map((script) => script.getAttribute("src") || "")
        .filter((src) => src && src.includes("assets/js/") && !src.includes("assets/js/layout.js"))
        .map((src) => new URL(src, targetUrl).toString());
}

function markInitialSpaScripts() {
    document.querySelectorAll("script[src]").forEach((script) => {
        const src = script.getAttribute("src") || "";
        if (src.includes("assets/js/") && !src.includes("assets/js/layout.js")) {
            loadedSpaScripts.add(normalizeScriptUrl(script.src));
        }
    });
}

async function loadSpaScripts(scriptUrls) {
    for (const scriptUrl of scriptUrls) {
        await loadSpaScript(scriptUrl);
    }
}

function loadSpaScript(scriptUrl) {
    const normalizedUrl = normalizeScriptUrl(scriptUrl);
    if (loadedSpaScripts.has(normalizedUrl)) {
        return Promise.resolve();
    }

    return new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = scriptUrl;
        script.async = false;
        script.dataset.spaScript = "true";
        script.addEventListener("load", () => {
            loadedSpaScripts.add(normalizedUrl);
            resolve();
        }, { once: true });
        script.addEventListener("error", () => reject(new Error(`Impossibile caricare ${scriptUrl}`)), { once: true });
        document.body.appendChild(script);
    });
}

function normalizeScriptUrl(scriptUrl) {
    const url = new URL(scriptUrl, window.location.href);
    url.hash = "";
    url.search = "";
    return url.toString();
}

function scrollToCurrentHash() {
    const id = decodeURIComponent(window.location.hash || "").replace(/^#/, "");
    if (!id) return;
    const target = document.getElementById(id);
    if (target) {
        target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
}

function prefersReducedMotion() {
    return window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true;
}

function wait(ms) {
    return new Promise(resolve => window.setTimeout(resolve, ms));
}

async function runSpaExitTransition(main) {
    if (prefersReducedMotion()) return;
    main.classList.add("spa-page-exit");
    await wait(110);
}

function runSpaEnterTransition() {
    if (prefersReducedMotion()) return;
    const main = document.querySelector("main");
    if (!main) return;
    main.classList.add("spa-page-enter");
    window.requestAnimationFrame(() => {
        main.classList.add("spa-page-enter-active");
        window.setTimeout(() => {
            main.classList.remove("spa-page-enter", "spa-page-enter-active");
        }, 260);
    });
}

function notifyEmbeddedLocation() {
    if (!isEmbeddedRuntime) return;
    postEmbeddedParentMessage({
        type: "cripta-spa-navigate",
        url: window.location.href,
        pageId: getCurrentPageId()
    });
}

function createPageScope(pageId) {
    const id = String(pageId || getCurrentPageId());
    pageScopes.get(id)?.abort();

    const controller = new AbortController();
    pageScopes.set(id, controller);

    return {
        signal: controller.signal,
        listen(target, type, handler, options = {}) {
            if (!target || typeof target.addEventListener !== "function") return;
            target.addEventListener(type, handler, {
                ...options,
                signal: controller.signal
            });
        }
    };
}

function disposePageScopes() {
    pageScopes.forEach((controller) => controller.abort());
    pageScopes.clear();
}

function getPageSignal(pageId) {
    return createPageScope(pageId).signal;
}

function ensureFavicon(basePath) {
    const faviconHref = new URL(`${basePath}assets/img/ui/tab_icon.webp`, window.location.href).href;
    const iconSelectors = [
        { rel: "icon", type: "image/webp" },
        { rel: "shortcut icon", type: "image/webp" }
    ];

    iconSelectors.forEach(({ rel, type }) => {
        const link = document.head.querySelector(`link[rel="${rel}"]`) || document.createElement("link");
        link.rel = rel;
        link.type = type;
        if (link.href !== faviconHref) link.href = faviconHref;
        if (!link.isConnected) document.head.appendChild(link);
    });
}

function loadSidebar(basePath) {
    if (window.SIDEBAR_HTML) {
        cacheSidebar(window.SIDEBAR_HTML);
        initSidebar(window.SIDEBAR_HTML, basePath);
        return;
    }

    const cached = readSidebarCache();
    if (cached) {
        initSidebar(cached, basePath);
        fetchSidebar(basePath, cached);
        return;
    }

    renderSidebarSkeleton();
    fetchSidebar(basePath, "");
}

function fetchSidebar(basePath, previousHtml) {
    const sidebarUrl = basePath + "sidebar.html?v=" + SIDEBAR_ASSET_VERSION;

    fetch(sidebarUrl)
        .then(response => {
            if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
            return response.text();
        })
        .then(html => {
            if (!html) return;
            cacheSidebar(html);

            // If there was no cache, render now.
            // If cache exists but differs, refresh rendered sidebar.
            if (!previousHtml || previousHtml !== html) {
                initSidebar(html, basePath);
            }
        })
        .catch(err => {
            if (!previousHtml) {
                console.error("Errore caricamento sidebar:", err);
            }
        });
}

function readSidebarCache() {
    try {
        return window.sessionStorage.getItem(SIDEBAR_CACHE_KEY) || "";
    } catch (_) {
        return "";
    }
}

function cacheSidebar(html) {
    try {
        window.sessionStorage.setItem(SIDEBAR_CACHE_KEY, html);
    } catch (_) {
        // Ignore quota or privacy mode errors
    }
}

function initSidebar(html, basePath) {
    const container = document.getElementById("sidebar-container");
    if (!container) return;

    container.setAttribute("aria-label", "Navigazione principale");
    container.innerHTML = html;
    fixPaths(container, basePath);
    applyCampaignSidebarConfig(container, basePath);
    initCampaignSwitcher(container);
    setActiveLink();
    bindPrefetchForLinks(container);
    initSidebarNavigation(container);
    initPageAccessControls(basePath);
}

function applyCampaignSidebarConfig(container, basePath) {
    if (!container) return;
    const campaign = currentCampaignConfig || {};
    const hiddenPages = new Set(Array.isArray(campaign.hiddenPages) ? campaign.hiddenPages.map((page) => String(page || "").trim()) : []);

    container.querySelectorAll("[data-page]").forEach((node) => {
        const page = String(node.getAttribute("data-page") || "").trim();
        const item = node.closest("li") || node;
        item.hidden = hiddenPages.has(page);
    });

    container.querySelectorAll("[data-sidebar-nav-section]").forEach((section) => {
        section.hidden = !Array.from(section.querySelectorAll("li")).some((item) => !item.hidden);
    });

    const logoPath = String(campaign.logo || "").trim();
    if (logoPath) {
        const logoUrl = new URL((basePath || "") + logoPath, window.location.href).toString();
        container.querySelectorAll(".logo-img, .sidebar-mobile-brand img").forEach((logoImg) => {
            logoImg.dataset.originalSrc = logoPath;
            logoImg.setAttribute("src", logoUrl);
        });
    }

    const campaignName = String(campaign.name || campaign.siteTitle || "Campagna").trim();
    container.querySelectorAll("[data-sidebar-mobile-campaign]").forEach((node) => {
        node.textContent = campaignName;
    });
}

async function initCampaignSwitcher(container) {
    const campaigns = await loadEnabledCampaigns();
    if (!container) return;

    const currentId = getCampaignId();
    const currentCampaign = campaigns.find((campaign) => campaign.id === currentId)
        || currentCampaignConfig
        || campaigns[0]
        || { id: currentId, name: currentId };
    const campaignName = String(currentCampaign.name || currentCampaign.siteTitle || currentId || "Campagna").trim();

    container.querySelectorAll("[data-sidebar-mobile-campaign]").forEach((node) => {
        node.textContent = campaignName;
    });

    container.querySelector(".campaign-switcher")?.remove();
    if (campaigns.length <= 1) return;

    const switcher = document.createElement("div");
    switcher.className = "campaign-switcher";
    switcher.innerHTML = [
        '<label class="campaign-switcher__label" for="campaign-switcher-select">',
        '<i class="fas fa-layer-group" aria-hidden="true"></i>',
        '<span>Campagna attiva</span>',
        '</label>',
        '<div class="campaign-switcher__control">',
        '<span class="campaign-switcher__compact-icon" aria-hidden="true"><i class="fas fa-layer-group"></i></span>',
        '<select id="campaign-switcher-select" class="campaign-switcher__select" aria-label="Cambia campagna" title="Cambia campagna">',
        campaigns.map((campaign) => (
            '<option value="' + escapeHtml(campaign.id) + '"' + (campaign.id === currentCampaign.id ? ' selected' : '') + '>'
            + escapeHtml(campaign.name)
            + '</option>'
        )).join(""),
        '</select>',
        '<i class="fas fa-chevron-down campaign-switcher__chevron" aria-hidden="true"></i>',
        '</div>'
    ].join("");

    const slot = container.querySelector("[data-sidebar-campaign-slot]") || container;
    slot.appendChild(switcher);

    const select = switcher.querySelector("select");
    select?.addEventListener("change", () => {
        const campaignId = sanitizeCampaignId(select.value);
        if (!campaignId || campaignId === getCampaignId()) return;
        navigateToCampaign(campaignId);
    });
}
async function loadEnabledCampaigns() {
    if (campaignConfigPromise) return campaignConfigPromise;

    campaignConfigPromise = (async () => {
    try {
        const data = await fetchJsonWithCache(resolveGlobalDataUrl("campaigns.json"));
        const campaigns = Array.isArray(data?.campaigns) ? data.campaigns : [];
        return campaigns
            .filter((campaign) => campaign?.enabled !== false && campaign?.id)
            .map((campaign) => ({
                id: sanitizeCampaignId(campaign.id),
                name: String(campaign.name || campaign.id).trim(),
                siteTitle: String(campaign.siteTitle || campaign.name || "").trim(),
                dataPath: String(campaign.dataPath || "").trim(),
                hasNpcRecency: campaign.hasNpcRecency === true,
                theme: String(campaign.theme || campaign.id || "").trim(),
                logo: String(campaign.logo || "").trim(),
                legacyCharacters: campaign.legacyCharacters !== false,
                dynamic: campaign.dynamic === true,
                hiddenPages: Array.isArray(campaign.hiddenPages) ? campaign.hiddenPages : []
            }))
            .filter((campaign) => campaign.id && campaign.name);
    } catch (error) {
        console.warn("Impossibile caricare elenco campagne:", error);
        return [];
    }
    })();

    return campaignConfigPromise;
}

function navigateToCampaign(campaignId) {
    const target = buildCampaignNavigationTarget(campaignId);
    if (sanitizeCampaignId(campaignId) === DEFAULT_CAMPAIGN_ID) {
        target.searchParams.delete("campaign");
        target.searchParams.delete("campaignId");
    } else {
        target.searchParams.set("campaign", sanitizeCampaignId(campaignId));
        target.searchParams.delete("campaignId");
    }

    if (isEmbedMode && !target.searchParams.has("embed")) {
        target.searchParams.set("embed", "1");
    }

    if (typeof navigateSpa === "function" && !isEmbeddedRuntime) {
        navigateSpa(target.toString(), { push: true });
        return;
    }

    window.location.href = target.toString();
}

function buildCampaignNavigationTarget(campaignId) {
    const pageId = getCurrentPageId();
    if (pageId === "creature") {
        return new URL(`${getBasePath()}pages/npcs.html`, window.location.href);
    }

    if (pageId === "managed-actor") {
        const section = document.documentElement.dataset.campaignSection || getSidebarSectionForLocation();
        const listPage = section === "giocatori" ? "giocatori.html" : "npcs.html";
        return new URL(`${getBasePath()}pages/${listPage}`, window.location.href);
    }

    if (pageId !== "character") return new URL(window.location.href);

    const params = new URLSearchParams(window.location.search);
    const type = String(params.get("type") || "").toLowerCase();
    const listPage = type === "player" ? "giocatori.html" : "npcs.html";
    return new URL(`${getBasePath()}pages/${listPage}`, window.location.href);
}

function ensureTopAuthBar() {
    let authBar = document.getElementById("top-auth-bar");
    if (!authBar) {
        authBar = document.createElement("div");
        authBar.id = "top-auth-bar";
        authBar.className = "top-auth-bar discord-auth";
        authBar.setAttribute("aria-label", "Accesso wiki");
        authBar.innerHTML = `
            <p class="discord-auth-status" data-auth-status>Non loggato</p>
            <div class="discord-auth-actions">
                <button type="button" class="discord-auth-btn discord-auth-btn--login" data-discord-login aria-label="Login con Discord" title="Login con Discord">
                    <i class="fab fa-discord" aria-hidden="true"></i>
                </button>
                <button type="button" class="discord-auth-btn discord-auth-btn--login" data-device-login aria-label="Login con codice" title="Login con codice">
                    <i class="fas fa-user" aria-hidden="true"></i>
                </button>
            </div>
            <button type="button" class="discord-auth-account-btn" data-auth-menu-toggle aria-label="Menu account" title="Menu account" hidden>
                <i class="fas fa-user" aria-hidden="true"></i>
            </button>
            <div class="discord-auth-menu" data-auth-menu hidden>
                <div class="discord-auth-menu__user" data-auth-menu-user>Account wiki</div>
                <a class="discord-auth-menu__action" data-admin-directory hidden>
                    <i class="fas fa-users-gear" aria-hidden="true"></i> Utenti e campagne
                </a>
                <a class="discord-auth-menu__action" data-admin-ai hidden>
                    <i class="fas fa-sliders" aria-hidden="true"></i> Prompt e modelli AI
                </a>
                <button type="button" class="discord-auth-menu__action" data-discord-notification-settings>
                    <i class="fas fa-bell" aria-hidden="true"></i>
                    Notifiche
                </button>
                <button type="button" class="discord-auth-menu__logout" data-discord-logout>
                    <i class="fas fa-right-from-bracket" aria-hidden="true"></i>
                    Logout
                </button>
            </div>
        `;
        document.body.appendChild(authBar);
    }

    initDiscordAuth(authBar);
    return authBar;
}

function renderSidebarSkeleton() {
    const container = document.getElementById("sidebar-container");
    if (!container) return;
    if (container.children.length > 0) return;

    container.innerHTML = `
        <div class="sidebar-skeleton" aria-hidden="true">
            <div class="skel-logo shimmer"></div>
            <div class="skel-group">
                <div class="skel-line shimmer"></div>
                <div class="skel-line shimmer"></div>
                <div class="skel-line shimmer"></div>
                <div class="skel-line shimmer"></div>
                <div class="skel-line shimmer"></div>
                <div class="skel-line shimmer"></div>
            </div>
            <div class="skel-footer shimmer"></div>
        </div>
    `;
}

function fixPaths(container, basePath) {
    if (!container) return;

    const links = container.querySelectorAll("a");
    links.forEach(link => {
        const href = link.dataset.originalHref || link.getAttribute("href") || "";
        if (!href) return;
        link.dataset.originalHref = href;
        if (isUnresolvedRelativePath(href)) {
            const target = new URL(`${basePath || ""}${href}`, window.location.href);
            if (target.origin === window.location.origin && (/\.html$/i.test(target.pathname) || target.pathname.endsWith("/"))) {
                applyCampaignToUrl(target);
            }
            link.setAttribute("href", target.toString());
        }
    });

    const images = container.querySelectorAll("img");
    images.forEach(img => {
        const src = img.dataset.originalSrc || img.getAttribute("src") || "";
        if (!src) return;
        img.dataset.originalSrc = src;
        if (isUnresolvedRelativePath(src)) {
            img.setAttribute("src", new URL(`${basePath || ""}${src}`, window.location.href).toString());
        }
    });
}

function isUnresolvedRelativePath(value) {
    return Boolean(value)
        && !/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(value);
}

function getSidebarSectionForLocation(url = window.location.href) {
    const target = new URL(url, window.location.href);
    if (target.pathname.endsWith("/automazioni.html")) {
        const view = target.hash.slice(1);
        return "automazioni-" + (["catalogo", "simulatore"].includes(view) ? view : "editor");
    }
    const locationKey = target.pathname + target.search;
    if (activeSidebarSectionOverride.url === locationKey) {
        return activeSidebarSectionOverride.section;
    }

    const page = target.pathname.split("/").pop() || "index.html";
    const directSections = {
        "npcs.html": "npcs",
        "giocatori.html": "giocatori",
        "missioni.html": "missioni",
        "sessioni.html": "sessioni",
        "cronache.html": "cronache",
        "legami.html": "legami",
        "oggetti.html": "oggetti",
        "economia.html": "economia",
        "crafting.html": "crafting",
        "appunti.html": "appunti",
        "calendario.html": "calendario",
        "mappa.html": "mappa",
        "famiglia-von-t.html": "famiglia-von-t",
        "cerca.html": "cerca"
    };
    if (directSections[page]) return directSections[page];

    if (page === "managed-actor.html") {
        return target.searchParams.has("character") ? "giocatori" : "npcs";
    }
    if (page === "character.html") {
        return String(target.searchParams.get("type") || "").toLowerCase() === "player"
            ? "giocatori"
            : "npcs";
    }
    if (page === "creature.html") return "npcs";
    if (page === "location.html") return "mappa";
    return "";
}

function setActiveNavigationSection(section) {
    activeSidebarSectionOverride = {
        url: window.location.pathname + window.location.search,
        section: String(section || "").trim()
    };
    setActiveLink();
}

function setActiveLink() {
    const section = getSidebarSectionForLocation();
    const allLinks = Array.from(document.querySelectorAll(".sidebar [data-page]"));
    let targetLink = null;

    allLinks.forEach((link) => {
        const active = Boolean(section && link.dataset.page === section);
        link.classList.toggle("active", active);
        if (active) {
            link.setAttribute("aria-current", "page");
            targetLink = link;
        } else {
            link.removeAttribute("aria-current");
        }
    });

    document.querySelectorAll("[data-sidebar-nav-section]").forEach((group) => {
        group.classList.toggle("has-active", Boolean(group.querySelector("a.active")));
    });
    return targetLink;
}

function isMobileSidebar() {
    return window.matchMedia(SIDEBAR_MOBILE_QUERY).matches;
}

function readSidebarCollapsed() {
    try {
        return window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1";
    } catch (_) {
        return false;
    }
}

function restoreSidebarPreference() {
    document.body.classList.toggle("sidebar-collapsed", readSidebarCollapsed());
}

function setSidebarCollapsed(collapsed, persist = false) {
    const nextCollapsed = Boolean(collapsed);
    document.body.classList.toggle("sidebar-collapsed", nextCollapsed);
    if (persist) {
        try {
            window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, nextCollapsed ? "1" : "0");
        } catch (_) {
            // Ignore storage restrictions.
        }
    }

    document.querySelectorAll("[data-sidebar-collapse]").forEach((button) => {
        button.setAttribute("aria-expanded", String(!nextCollapsed));
        button.setAttribute("aria-label", nextCollapsed ? "Espandi navigazione" : "Comprimi navigazione");
        button.setAttribute("title", nextCollapsed ? "Espandi navigazione" : "Comprimi navigazione");
        const icon = button.querySelector("i");
        icon?.classList.toggle("fa-angles-left", !nextCollapsed);
        icon?.classList.toggle("fa-angles-right", nextCollapsed);
    });
}

function openMobileSidebar(trigger = null) {
    if (!isMobileSidebar()) return;
    sidebarLastFocus = trigger instanceof HTMLElement ? trigger : document.activeElement;
    document.body.classList.add("sidebar-mobile-open");
    const panel = document.querySelector("[data-sidebar-panel]");
    if (panel) {
        panel.setAttribute("aria-hidden", "false");
        panel.removeAttribute("inert");
    }
    document.querySelectorAll("[data-sidebar-open]").forEach((button) => {
        button.setAttribute("aria-expanded", "true");
    });
    window.requestAnimationFrame(() => {
        document.querySelector("[data-sidebar-dismiss].sidebar-mobile-close")?.focus();
    });
}

function closeMobileSidebar(options = {}) {
    const { restoreFocus = true } = options;
    const wasOpen = document.body.classList.contains("sidebar-mobile-open");
    document.body.classList.remove("sidebar-mobile-open");
    const panel = document.querySelector("[data-sidebar-panel]");
    if (panel) {
        const hidden = isMobileSidebar();
        panel.setAttribute("aria-hidden", String(hidden));
        panel.toggleAttribute("inert", hidden);
    }
    document.querySelectorAll("[data-sidebar-open]").forEach((button) => {
        button.setAttribute("aria-expanded", "false");
    });
    if (wasOpen && restoreFocus && sidebarLastFocus instanceof HTMLElement && sidebarLastFocus.isConnected) {
        sidebarLastFocus.focus();
    }
    sidebarLastFocus = null;
}

function syncSidebarNavigationUi() {
    setSidebarCollapsed(readSidebarCollapsed());
    const mobile = isMobileSidebar();
    const open = mobile && document.body.classList.contains("sidebar-mobile-open");
    const panel = document.querySelector("[data-sidebar-panel]");
    if (panel) {
        const hidden = mobile && !open;
        panel.setAttribute("aria-hidden", String(hidden));
        panel.toggleAttribute("inert", hidden);
    }
    document.querySelectorAll("[data-sidebar-open]").forEach((button) => {
        button.setAttribute("aria-expanded", String(open));
    });
}

function trapSidebarFocus(event) {
    if (event.key !== "Tab" || !document.body.classList.contains("sidebar-mobile-open")) return;
    const panel = document.querySelector("[data-sidebar-panel]");
    if (!panel) return;
    const focusable = Array.from(panel.querySelectorAll('a[href], button:not([disabled]), select:not([disabled])'))
        .filter((node) => !node.hidden && node.getClientRects().length > 0);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
    }
}

function initSidebarNavigation(container = document.getElementById("sidebar-container")) {
    if (container) syncSidebarNavigationUi();
    if (sidebarNavigationBound) return;
    sidebarNavigationBound = true;

    document.addEventListener("click", (event) => {
        const openButton = event.target.closest("[data-sidebar-open]");
        if (openButton) {
            event.preventDefault();
            openMobileSidebar(openButton);
            return;
        }

        if (event.target.closest("[data-sidebar-dismiss]")) {
            event.preventDefault();
            closeMobileSidebar();
            return;
        }

        const collapseButton = event.target.closest("[data-sidebar-collapse]");
        if (collapseButton) {
            event.preventDefault();
            setSidebarCollapsed(!document.body.classList.contains("sidebar-collapsed"), true);
            return;
        }

        if (isMobileSidebar() && event.target.closest(".sidebar-panel a[href]")) {
            closeMobileSidebar({ restoreFocus: false });
        }
    });

    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && document.body.classList.contains("sidebar-mobile-open")) {
            event.preventDefault();
            closeMobileSidebar();
            return;
        }
        trapSidebarFocus(event);
    });

    const media = window.matchMedia(SIDEBAR_MOBILE_QUERY);
    const handleModeChange = () => {
        closeMobileSidebar({ restoreFocus: false });
        syncSidebarNavigationUi();
    };
    if (typeof media.addEventListener === "function") media.addEventListener("change", handleModeChange);
    else media.addListener?.(handleModeChange);
}
function bindPrefetchForLinks(scope) {
    if (isEmbeddedRuntime) return;
    const links = scope.querySelectorAll ? scope.querySelectorAll("a[href]") : [];
    links.forEach(link => {
        const prime = () => prefetchUrl(link.href, link.getAttribute("href") || "");
        link.addEventListener("mouseenter", prime, { once: true });
        link.addEventListener("touchstart", prime, { once: true, passive: true });
        link.addEventListener("focus", prime, { once: true });
    });
}

function prefetchUrl(absoluteUrl, rawHref) {
    if (!rawHref) return;
    if (rawHref.startsWith("#") || rawHref.startsWith("mailto:") || rawHref.startsWith("tel:")) return;

    try {
        const target = new URL(absoluteUrl, window.location.href);
        const current = new URL(window.location.href);

        if (target.origin !== current.origin) return;
        if (target.hash && target.pathname === current.pathname && target.search === current.search) return;
        if (target.protocol !== "http:" && target.protocol !== "https:") return;
        if (target.href === current.href) return;
        if (prefetchedUrls.has(target.href)) return;

        const hint = document.createElement("link");
        hint.rel = "prefetch";
        hint.as = "document";
        hint.href = target.href;
        document.head.appendChild(hint);

        prefetchedUrls.add(target.href);
    } catch (_) {
        // Ignore malformed URLs
    }
}

function warmEmbedSectionScripts(basePath) {
    if (!isEmbeddedRuntime) return;

    const run = () => {
        EMBED_SCRIPT_WARMUP_PATHS.forEach((path, index) => {
            window.setTimeout(() => warmEmbedScript(basePath, path), 250 + index * 350);
        });
    };

    if (typeof window.requestIdleCallback === "function") {
        window.requestIdleCallback(run, { timeout: 1500 });
    } else {
        window.setTimeout(run, 750);
    }
}

function initCommandPalette() {
    ensureCommandPalette();

    document.addEventListener("keydown", (event) => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
            event.preventDefault();
            openCommandPalette();
        }
        if (event.key === "Escape") {
            closeCommandPalette();
        }
    });

    document.addEventListener("click", (event) => {
        if (event.target.closest("[data-command-palette-open]")) {
            event.preventDefault();
            openCommandPalette();
            return;
        }

        if (event.target.closest("[data-command-result]")) {
            closeCommandPalette();
            return;
        }

        const overlay = document.getElementById("command-palette");
        if (overlay && event.target === overlay) {
            closeCommandPalette();
        }
    });
}

function ensureCommandPalette() {
    if (document.getElementById("command-palette")) return;

    const overlay = document.createElement("div");
    overlay.id = "command-palette";
    overlay.className = "command-palette";
    overlay.hidden = true;
    overlay.innerHTML = `
        <div class="command-palette__panel" role="dialog" aria-modal="true" aria-label="Cerca nella wiki">
            <div class="command-palette__search">
                <i class="fas fa-magnifying-glass" aria-hidden="true"></i>
                <input type="search" data-command-input placeholder="Cerca NPC, missioni, oggetti, sessioni..." autocomplete="off">
                <kbd>Esc</kbd>
            </div>
            <div class="command-palette__meta" data-command-meta>Scrivi almeno due lettere.</div>
            <div class="command-palette__results" data-command-results></div>
        </div>
    `;
    document.body.appendChild(overlay);

    const input = overlay.querySelector("[data-command-input]");
    input.addEventListener("input", () => {
        renderCommandResults(input.value);
    });
}

async function openCommandPalette() {
    const overlay = ensureCommandPalette() || document.getElementById("command-palette");
    const palette = document.getElementById("command-palette");
    if (!palette) return;

    palette.hidden = false;
    document.body.classList.add("command-palette-open");
    const input = palette.querySelector("[data-command-input]");
    input.value = "";
    renderCommandResults("");
    window.setTimeout(() => input.focus(), 0);
    loadSearchIndex().then(() => renderCommandResults(input.value)).catch(() => {
        const meta = palette.querySelector("[data-command-meta]");
        if (meta) meta.textContent = "Indice ricerca non disponibile.";
    });
}

function closeCommandPalette() {
    const palette = document.getElementById("command-palette");
    if (!palette || palette.hidden) return;
    palette.hidden = true;
    document.body.classList.remove("command-palette-open");
}

async function renderCommandResults(query) {
    const palette = document.getElementById("command-palette");
    if (!palette || palette.hidden) return;

    const resultsEl = palette.querySelector("[data-command-results]");
    const metaEl = palette.querySelector("[data-command-meta]");
    const raw = String(query || "").trim();
    if (!raw || raw.length < 2) {
        metaEl.textContent = "Scrivi almeno due lettere.";
        resultsEl.innerHTML = renderCommandQuickLinks();
        return;
    }

    metaEl.textContent = "Ricerca...";
    const { items, fuse } = await loadSearchIndex();
    const results = fuse
        ? fuse.search(raw).slice(0, 10).map(result => result.item)
        : fallbackSearch(items, raw).slice(0, 10);

    metaEl.textContent = results.length ? `${results.length} risultati` : "Nessun risultato.";
    resultsEl.innerHTML = results.map(renderCommandItem).join("");
}

function renderCommandQuickLinks() {
    const links = [
        { title: "Home", subtitle: "Dashboard campagna", type: "Pagina", url: "index.html", icon: "fa-house" },
        { title: "Sessioni", subtitle: "Diario delle sessioni", type: "Pagina", url: "pages/sessioni.html", icon: "fa-scroll" },
        { title: "Cronache", subtitle: "Indagini, legami e scadenze", type: "Pagina", url: "pages/cronache.html", icon: "fa-feather-pointed" },
        { title: "Mappa dei legami", subtitle: "Personaggi, NPC, oggetti, luoghi e missioni", type: "Pagina", url: "pages/legami.html", icon: "fa-diagram-project" },
        { title: "Missioni", subtitle: "Registro delle imprese", type: "Pagina", url: "pages/missioni.html", icon: "fa-flag" },
        { title: "Appunti", subtitle: "Note personali e condivise", type: "Pagina", url: "pages/appunti.html", icon: "fa-note-sticky" }
    ];
    return links.map(renderCommandItem).join("");
}

function renderCommandItem(item) {
    const type = item.type || "Voce";
    const icon = item.icon || getCommandIcon(type);
    return `
        <a class="command-palette__item" href="${resolveSiteUrl(item.url || "index.html")}" data-command-result>
            <i class="fas ${escapeHtml(icon)}" aria-hidden="true"></i>
            <span>
                <strong>${escapeHtml(item.title || "Senza titolo")}</strong>
                <small>${escapeHtml(item.subtitle || type)}${item.content ? ` · ${escapeHtml(trimPreviewText(item.content, 96))}` : ""}</small>
            </span>
            <em>${escapeHtml(type)}</em>
        </a>
    `;
}

function getCommandIcon(type) {
    const normalized = String(type || "").toLowerCase();
    if (normalized.includes("npc")) return "fa-skull";
    if (normalized.includes("gioc")) return "fa-dice-d20";
    if (normalized.includes("mission") || normalized.includes("quest")) return "fa-flag";
    if (normalized.includes("session")) return "fa-scroll";
    if (normalized.includes("oggetto") || normalized.includes("item")) return "fa-wand-sparkles";
    if (normalized.includes("creature")) return "fa-book-dead";
    return "fa-circle-dot";
}

async function loadWikiSearchItems() {
    const token = readStoredToken();
    const campaign = getCampaignId();
    if (wikiSearchCache?.token === token && wikiSearchCache.campaign === campaign && wikiSearchCache.expires > Date.now()) {
        return wikiSearchCache.items;
    }
    const items = buildWikiSearchItems(token).then(rows =>
        token === readStoredToken() && campaign === getCampaignId() ? rows : []);
    wikiSearchCache = { token, campaign, expires: Date.now() + API_GET_CACHE_TTL_MS, items };
    try { return await items; }
    catch (error) {
        if (wikiSearchCache?.items === items) wikiSearchCache = null;
        throw error;
    }
}

async function buildWikiSearchItems(token) {
    const [data, chronicles, directory] = await Promise.all([
        fetchCampaignJson("search-index.json").catch(() => ({ items: [] })),
        token ? chronicleView((module, records) => module.asSearchItems(records)) : [],
        requestApi("api/managed-actors", { token, cache: false, query: { view: "search" } }).catch(() => null)
    ]);
    const managedIds = new Set(directory?.managedLegacyCharacterIds || []);
    const original = (data.items || []).filter(item => !item.tags?.includes("hidden")
        && (!window.WikiSpoiler || window.WikiSpoiler.isVisible(item)));
    const legacy = new Map(original.filter(item => item.type === "npc").map(item => [String(item.entityId || "").toLowerCase(), item]));
    const items = original.filter(item => !(item.type === "npc" && (!directory || managedIds.has(String(item.entityId || "").toLowerCase()))));
    for (const actor of directory?.data || []) {
        if (actor.actorType !== "npc" || actor.profile?.lifecycle?.state === "archived") continue;
        const params = new URLSearchParams({ world: actor.worldId, actor: actor.actorId });
        if (!actor.permissions?.canReadStats && actor.permissions?.canReadProfile) params.set("profile", "1");
        const story = legacy.get(actor.profile?.legacyCharacterId);
        items.push({ type: "npc", title: actor.name, subtitle: actor.profile?.role || story?.subtitle || "NPC",
            content: [actor.profile?.quote, story?.content].filter(Boolean).join(" "),
            tags: [...(actor.formLabels || []), ...(actor.profile?.tags || []), ...(story?.tags || [])],
            url: `pages/characters/managed-actor.html?${params}` });
    }
    return items.concat(chronicles);
}

async function loadSearchIndex() {
    const items = await loadWikiSearchItems();
    const fuse = window.Fuse ? new window.Fuse(items, {
        keys: [
            { name: "title", weight: 0.55 }, { name: "subtitle", weight: 0.25 },
            { name: "tags", weight: 0.15 }, { name: "content", weight: 0.05 }
        ],
        threshold: 0.36, ignoreLocation: true, minMatchCharLength: 2
    }) : null;
    return { items, fuse };
}

function fallbackSearch(items, query) {
    const term = normalizeText(query);
    if (!term) return [];
    return items
        .map(item => {
            const haystack = normalizeText(`${item.title || ""} ${item.subtitle || ""} ${(item.tags || []).join(" ")} ${item.content || ""}`);
            const title = normalizeText(item.title || "");
            let score = 0;
            if (title.startsWith(term)) score += 80;
            if (title.includes(term)) score += 40;
            if (haystack.includes(term)) score += 15;
            return { item, score };
        })
        .filter(result => result.score > 0)
        .sort((left, right) => right.score - left.score)
        .map(result => result.item);
}

function initLinkPreviews() {
    const preview = document.createElement("div");
    preview.id = "link-preview";
    preview.className = "link-preview";
    preview.hidden = true;
    document.body.appendChild(preview);

    let hoverTimer = null;
    let activeLink = null;

    document.addEventListener("mouseover", (event) => {
        const link = event.target.closest("a[href]");
        if (!link || !isPreviewableLink(link)) return;
        activeLink = link;
        window.clearTimeout(hoverTimer);
        hoverTimer = window.setTimeout(() => showLinkPreview(link, preview), 260);
    });

    document.addEventListener("mouseout", (event) => {
        if (!activeLink || !event.target.closest?.("a[href]")) return;
        if (activeLink.contains(event.relatedTarget)) return;
        activeLink = null;
        window.clearTimeout(hoverTimer);
        hideLinkPreview(preview);
    });

    document.addEventListener("scroll", () => hideLinkPreview(preview), { passive: true });
}

function isPreviewableLink(link) {
    if (link.closest(".sidebar, .top-auth-bar, .command-palette")) return false;
    try {
        const target = new URL(link.href, window.location.href);
        return target.origin === window.location.origin && target.pathname.endsWith(".html");
    } catch (_) {
        return false;
    }
}

async function showLinkPreview(link, preview) {
    try {
        const match = await findPreviewItem(link.href);
        if (!match) return;

        preview.innerHTML = `
            <div class="link-preview__type">${escapeHtml(match.type || "Voce")}</div>
            <strong>${escapeHtml(match.title || "Senza titolo")}</strong>
            <p>${escapeHtml(trimPreviewText(match.content || match.subtitle || "", 180))}</p>
        `;
        const rect = link.getBoundingClientRect();
        const top = Math.min(window.innerHeight - 170, Math.max(16, rect.bottom + 10));
        const left = Math.min(window.innerWidth - 340, Math.max(16, rect.left));
        preview.style.top = `${top}px`;
        preview.style.left = `${left}px`;
        preview.hidden = false;
    } catch (_) {
        hideLinkPreview(preview);
    }
}

function hideLinkPreview(preview) {
    preview.hidden = true;
}

async function findPreviewItem(href) {
    const { items } = await loadSearchIndex();
    const target = new URL(href, window.location.href);
    const targetPath = normalizePreviewUrl(target);
    return items.find(item => normalizePreviewUrl(new URL(resolveSiteUrl(item.url || ""), window.location.href)) === targetPath)
        || items.find(item => targetPath.endsWith(normalizePreviewUrl(new URL(resolveSiteUrl(item.url || ""), window.location.href))));
}

function normalizePreviewUrl(url) {
    return `${url.pathname.replace(/\/index\.html$/i, "/")}${url.search || ""}${url.hash || ""}`.replace(/\/+/g, "/");
}

function normalizeText(value) {
    return String(value || "")
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "");
}

function normalizeKey(value) {
    return String(value || "")
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, "");
}

function slugifyText(value, fallback = "voce") {
    const slug = String(value || "")
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
    return slug || fallback;
}

function trimPreviewText(value, maxLength) {
    const text = String(value || "").replace(/\s+/g, " ").trim();
    return text.length > maxLength ? `${text.slice(0, maxLength).trim()}...` : text;
}

function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        "\"": "&quot;",
        "'": "&#039;"
    })[char]);
}

function resolveImageUrl(path, options = {}) {
    const settings = typeof options === "string" ? { fallback: options } : (options || {});
    const fallback = String(settings.fallback || "");
    const value = String(path || "").trim();
    if (!value && fallback) {
        const fallbackSettings = { ...settings, fallback: "" };
        const fallbackValue = fallback.trim();
        if (!fallbackValue) return "";
        if (/^(https?:|data:|blob:)/i.test(fallbackValue)) return fallbackValue;
        if (fallbackValue.startsWith("media/")) return applyCampaignToUrl(new URL(buildWorkerUrl(fallbackValue))).toString();
        if (fallbackValue.startsWith("/media/")) return applyCampaignToUrl(new URL(buildWorkerUrl(fallbackValue.slice(1)))).toString();
        if (fallbackValue.startsWith("assets/")) return resolveSiteUrl(fallbackValue);
        if (/^\.\.?\//.test(fallbackValue) || fallbackValue.startsWith("/")) return new URL(fallbackValue, window.location.href).toString();

        const fallbackAssetBase = String(fallbackSettings.assetBase || "assets/").replace(/^\/+/, "").replace(/\/?$/, "/");
        return resolveSiteUrl(`${fallbackAssetBase}${fallbackValue.replace(/^\/+/, "")}`);
    }
    if (!value) return "";
    if (/^(https?:|data:|blob:)/i.test(value)) return value;
    if (value.startsWith("media/")) return applyCampaignToUrl(new URL(buildWorkerUrl(value))).toString();
    if (value.startsWith("/media/")) return applyCampaignToUrl(new URL(buildWorkerUrl(value.slice(1)))).toString();
    if (value.startsWith("assets/")) return resolveSiteUrl(value);
    if (/^\.\.?\//.test(value) || value.startsWith("/")) return new URL(value, window.location.href).toString();

    const assetBase = String(settings.assetBase || "assets/").replace(/^\/+/, "").replace(/\/?$/, "/");
    return resolveSiteUrl(`${assetBase}${value.replace(/^\/+/, "")}`);
}

function appendAssetVersion(url, version) {
    const stamp = String(version || "").trim();
    if (!url || !stamp || /^(data:|blob:)/i.test(url)) return url;
    try {
        const nextUrl = new URL(url, window.location.href);
        nextUrl.searchParams.set("v", stamp);
        return nextUrl.toString();
    } catch (_) {
        return `${url}${url.includes("?") ? "&" : "?"}v=${encodeURIComponent(stamp)}`;
    }
}

function structuredCloneSafe(value) {
    if (typeof structuredClone === "function") return structuredClone(value);
    return JSON.parse(JSON.stringify(value));
}

function warmEmbedScript(basePath, path) {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timeout = controller
        ? window.setTimeout(() => controller.abort(), 8000)
        : null;

    fetch(new URL(path, new URL(basePath || "./", window.location.href)).toString(), {
        cache: "force-cache",
        ...(controller ? { signal: controller.signal } : {})
    })
        .catch(() => {})
        .finally(() => {
            if (timeout) window.clearTimeout(timeout);
        });
}

function initDiscordAuth(scope) {
    const status = scope.querySelector("[data-auth-status], #auth-status");
    const loginBtn = scope.querySelector("[data-discord-login], #discord-login");
    const deviceLoginBtn = scope.querySelector("[data-device-login], #device-login");
    const logoutBtn = scope.querySelector("[data-discord-logout], #discord-logout");
    const notificationSettingsBtn = scope.querySelector("[data-discord-notification-settings]");
    const menuToggle = scope.querySelector("[data-auth-menu-toggle]");
    const menu = scope.querySelector("[data-auth-menu]");
    if (!status || !loginBtn || !logoutBtn) return;

    const didConsumeToken = consumeTokenFromHash();
    if (didConsumeToken) {
        window.location.replace(window.location.pathname + window.location.search);
        return;
    }

    loginBtn.addEventListener("click", () => {
        redirectToDiscordLogin();
    });

    deviceLoginBtn?.addEventListener("click", () => {
        promptDeviceLogin();
    });

    menuToggle?.addEventListener("click", (event) => {
        event.stopPropagation();
        toggleAuthMenu(scope);
    });

    document.addEventListener("click", (event) => {
        if (!scope.contains(event.target)) closeAuthMenu(scope);
    });

    notificationSettingsBtn?.addEventListener("click", () => {
        closeAuthMenu(scope);
        openDiscordNotificationSettings();
    });

    logoutBtn.addEventListener("click", () => {
        closeAuthMenu(scope);
        logoutDiscord();
    });

    refreshAuthUI(scope);
}

function tokenFromHash() {
    const hash = window.location.hash.startsWith("#")
        ? window.location.hash.slice(1)
        : "";
    if (!hash) return "";

    const params = new URLSearchParams(hash);
    return params.get("token") || "";
}

function consumeTokenFromHash() {
    const token = tokenFromHash();
    if (!token) return false;

    storeToken(token);
    history.replaceState(null, "", window.location.pathname + window.location.search);
    return true;
}

async function refreshAuthUI(scope) {
    const status = scope.querySelector("[data-auth-status], #auth-status");
    const loginBtn = scope.querySelector("[data-discord-login], #discord-login");
    const deviceLoginBtn = scope.querySelector("[data-device-login], #device-login");
    const logoutBtn = scope.querySelector("[data-discord-logout], #discord-logout");
    const menuToggle = scope.querySelector("[data-auth-menu-toggle]");
    const menuUser = scope.querySelector("[data-auth-menu-user]");
    const aiLink = scope.querySelector("[data-admin-ai]");
    const directoryLink = scope.querySelector("[data-admin-directory]");
    if (directoryLink) directoryLink.hidden = true;
    if (aiLink) aiLink.hidden = true;
    if (!status || !loginBtn || !logoutBtn) return;

    const token = readStoredToken();
    if (!token) {
        setLoggedOutState(status, loginBtn, logoutBtn);
        showPendingDeviceCodeLoginError(status);
        setDmOnlyVisibility(false);
        return;
    }

    setAuthState(status, "checking");
    status.textContent = "Verifica login...";
    loginBtn.hidden = true;
    if (deviceLoginBtn) deviceLoginBtn.hidden = true;
    if (menuToggle) menuToggle.hidden = false;

    try {
        const authState = await verifyDiscordAuth();
        if (!authState?.user) {
            setLoggedOutState(status, loginBtn, logoutBtn);
            showPendingDeviceCodeLoginError(status);
            setDmOnlyVisibility(false);
            return;
        }
        const username = authState.user.global_name || authState.user.username || authState.user.accountId || "utente";
        setAuthState(status, "logged-in");
        status.textContent = `Loggato come ${username}`;
        if (menuUser) menuUser.textContent = username;
        if (directoryLink && authState.isGlobalAdmin && token === readStoredToken()) {
            directoryLink.href = resolveSiteUrl("pages/admin-directory.html");
            directoryLink.hidden = false;
        }
        if (aiLink && authState.isGlobalAdmin && token === readStoredToken()) {
            aiLink.href = new URL(getBasePath() + "pages/admin-ai.html", window.location.href).href;
            aiLink.hidden = false;
        }
        loginBtn.hidden = true;
        if (deviceLoginBtn) deviceLoginBtn.hidden = true;
        if (menuToggle) menuToggle.hidden = false;
        await updateDmOnlyVisibility(window.CriptaBasePath || "");
    } catch (_) {
        setAuthState(status, "error");
        status.textContent = "Errore verifica login";
        loginBtn.hidden = true;
        if (deviceLoginBtn) deviceLoginBtn.hidden = true;
        if (menuToggle) menuToggle.hidden = false;
        setDmOnlyVisibility(false);
    }
}

function showPendingDeviceCodeLoginError(status) {
    let message = "";
    try {
        message = window.sessionStorage.getItem("cripta-device-code-login-error") || "";
        window.sessionStorage.removeItem("cripta-device-code-login-error");
    } catch (_) {
        message = "";
    }

    if (!message || !status) return;
    setAuthState(status, "error");
    status.textContent = message;
}

function setLoggedOutState(status, loginBtn, logoutBtn) {
    setAuthState(status, "logged-out");
    const scope = status.closest(".discord-auth");
    const menuToggle = scope?.querySelector("[data-auth-menu-toggle]");
    status.textContent = "Non loggato";
    loginBtn.hidden = false;
    const deviceLoginBtn = loginBtn.parentElement?.querySelector("[data-device-login], #device-login");
    if (deviceLoginBtn) deviceLoginBtn.hidden = false;
    if (logoutBtn) logoutBtn.hidden = false;
    if (menuToggle) menuToggle.hidden = true;
    closeAuthMenu(scope);
}

function setAuthState(status, state) {
    status?.closest?.(".discord-auth")?.setAttribute("data-auth-state", state);
}

function toggleAuthMenu(scope) {
    const menu = scope?.querySelector("[data-auth-menu]");
    if (!menu) return;
    menu.hidden = !menu.hidden;
}

function closeAuthMenu(scope) {
    const menu = scope?.querySelector("[data-auth-menu]");
    if (menu) menu.hidden = true;
}

function openDiscordNotificationSettings() {
    const token = readStoredToken();
    if (!token) {
        redirectToDiscordLogin();
        return;
    }

    const modal = ensureDiscordNotificationSettingsModal();
    const status = modal.querySelector("[data-discord-notification-status]");
    modal.hidden = false;
    modal.dataset.loading = "true";
    setDiscordNotificationStatus(status, "Caricamento preferenze...");

    requestApi("api/discord-bot/preferences", { token, cache: false })
        .then((payload) => {
            fillDiscordNotificationSettings(modal, payload?.preferences || {});
            setDiscordNotificationStatus(status, "");
        })
        .catch((error) => {
            setDiscordNotificationStatus(status, error?.message || "Impossibile caricare le preferenze.", true);
        })
        .finally(() => {
            delete modal.dataset.loading;
        });
}

function ensureDiscordNotificationSettingsModal() {
    let modal = document.querySelector("[data-discord-notification-modal]");
    if (modal) return modal;

    modal = document.createElement("div");
    modal.className = "discord-notification-modal";
    modal.dataset.discordNotificationModal = "true";
    modal.hidden = true;
    modal.innerHTML = `
        <div class="discord-notification-modal__backdrop" data-discord-notification-close></div>
        <section class="discord-notification-modal__panel" role="dialog" aria-modal="true" aria-labelledby="discord-notification-title">
            <header class="discord-notification-modal__header">
                <h2 id="discord-notification-title">Notifiche bot</h2>
                <button type="button" class="discord-notification-modal__icon" data-discord-notification-close aria-label="Chiudi">
                    <i class="fas fa-xmark" aria-hidden="true"></i>
                </button>
            </header>
            <div class="discord-notification-modal__body">
                <label class="discord-notification-toggle">
                    <input type="checkbox" data-discord-pref="dmEnabled">
                    <span>Ricevere gli altri promemoria del bot</span>
                </label>
                <p>I promemoria dei sondaggi sono obbligatori: arrivano in privato su Discord finché non hai risposto a tutte le caselle, anche in caso di voto parziale.</p>
                <label class="discord-notification-toggle">
                    <input type="checkbox" data-discord-pref="sessionDayReminderEnabled">
                    <span>Promemoria sessione del giorno alle 10</span>
                </label>
                <label class="discord-notification-toggle">
                    <input type="checkbox" data-discord-pref="sessionAdvanceReminderEnabled">
                    <span>Promemoria personalizzato prima della sessione</span>
                </label>
                <label class="discord-notification-field">
                    <span>Minuti prima della sessione</span>
                    <input type="number" min="1" max="1440" step="5" data-discord-pref="sessionReminderMinutes">
                </label>
                <p class="discord-notification-modal__status" data-discord-notification-status></p>
            </div>
            <footer class="discord-notification-modal__footer">
                <button type="button" class="discord-notification-modal__secondary" data-discord-notification-close>Chiudi</button>
                <button type="button" class="discord-notification-modal__primary" data-discord-notification-save>Salva</button>
            </footer>
        </section>
    `;
    document.body.appendChild(modal);

    modal.querySelectorAll("[data-discord-notification-close]").forEach((button) => {
        button.addEventListener("click", () => {
            modal.hidden = true;
        });
    });

    modal.querySelector("[data-discord-notification-save]")?.addEventListener("click", () => {
        saveDiscordNotificationSettings(modal);
    });

    modal.addEventListener("keydown", (event) => {
        if (event.key === "Escape") modal.hidden = true;
    });

    return modal;
}

function fillDiscordNotificationSettings(modal, preferences) {
    const defaults = {
        dmEnabled: true,
        sessionDayReminderEnabled: true,
        sessionAdvanceReminderEnabled: false,
        sessionReminderMinutes: 60
    };
    const values = { ...defaults, ...(preferences || {}) };
    modal.querySelector('[data-discord-pref="dmEnabled"]').checked = values.dmEnabled !== false;
    modal.querySelector('[data-discord-pref="sessionDayReminderEnabled"]').checked = values.sessionDayReminderEnabled !== false;
    modal.querySelector('[data-discord-pref="sessionAdvanceReminderEnabled"]').checked = values.sessionAdvanceReminderEnabled === true;
    modal.querySelector('[data-discord-pref="sessionReminderMinutes"]').value = String(Number(values.sessionReminderMinutes) || 60);
}

async function saveDiscordNotificationSettings(modal) {
    const token = readStoredToken();
    const status = modal.querySelector("[data-discord-notification-status]");
    if (!token) {
        setDiscordNotificationStatus(status, "Login richiesto.", true);
        return;
    }

    const minutesInput = modal.querySelector('[data-discord-pref="sessionReminderMinutes"]');
    const sessionReminderMinutes = Math.max(0, Math.min(1440, Math.round(Number(minutesInput?.value || 0))));
    const body = {
        dmEnabled: modal.querySelector('[data-discord-pref="dmEnabled"]')?.checked === true,
        pollRemindersEnabled: true,
        sessionDayReminderEnabled: modal.querySelector('[data-discord-pref="sessionDayReminderEnabled"]')?.checked === true,
        sessionAdvanceReminderEnabled: modal.querySelector('[data-discord-pref="sessionAdvanceReminderEnabled"]')?.checked === true && sessionReminderMinutes > 0,
        sessionReminderMinutes
    };

    modal.dataset.saving = "true";
    setDiscordNotificationStatus(status, "Salvataggio...");
    try {
        const payload = await requestApi("api/discord-bot/preferences", {
            method: "POST",
            token,
            body,
            cache: false
        });
        fillDiscordNotificationSettings(modal, payload?.preferences || body);
        setDiscordNotificationStatus(status, "Preferenze salvate.");
    } catch (error) {
        setDiscordNotificationStatus(status, error?.message || "Salvataggio fallito.", true);
    } finally {
        delete modal.dataset.saving;
    }
}

function setDiscordNotificationStatus(node, message, isError = false) {
    if (!node) return;
    node.textContent = message || "";
    node.classList.toggle("is-error", Boolean(isError));
}
function readStoredToken() {
    if (embeddedDiscordToken) return embeddedDiscordToken;
    try {
        return window.localStorage.getItem(DISCORD_TOKEN_KEY) || "";
    } catch (_) {
        return "";
    }
}

function storeToken(token) {
    embeddedDiscordToken = String(token || "");
    try {
        window.localStorage.setItem(DISCORD_TOKEN_KEY, token);
        discordAuthCache = null;
        discordAuthPromise = null;
    } catch (_) {
        // Ignore storage restrictions
    }
}

function clearStoredToken() {
    embeddedDiscordToken = "";
    try {
        window.localStorage.removeItem(DISCORD_TOKEN_KEY);
        discordAuthCache = null;
        discordAuthPromise = null;
    } catch (_) {
        // Ignore storage restrictions
    }
}

function getBasePath() {
    return typeof window.CriptaBasePath === "string" ? window.CriptaBasePath : "";
}

function sanitizeCampaignId(value) {
    const campaignId = String(value || "")
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, "-")
        .replace(/-+/g, "-")
        .replace(/^-+|-+$/g, "");
    return campaignId || DEFAULT_CAMPAIGN_ID;
}

function resolveCurrentCampaignId(url = window.location.href) {
    try {
        const target = url instanceof URL ? url : new URL(url, window.location.href);
        return sanitizeCampaignId(target.searchParams.get("campaign") || target.searchParams.get("campaignId") || DEFAULT_CAMPAIGN_ID);
    } catch (_) {
        return DEFAULT_CAMPAIGN_ID;
    }
}

function getCampaignId() {
    return currentCampaignId || DEFAULT_CAMPAIGN_ID;
}

function isDefaultCampaign(campaignId = getCampaignId()) {
    return sanitizeCampaignId(campaignId) === DEFAULT_CAMPAIGN_ID;
}

function applyCampaignToUrl(url, options = {}) {
    const campaignId = sanitizeCampaignId(options.campaignId || getCampaignId());
    if (campaignId !== DEFAULT_CAMPAIGN_ID) {
        url.searchParams.set("campaign", campaignId);
    } else if (options.force === true) {
        url.searchParams.set("campaign", campaignId);
    }
    return url;
}

function resolveSiteUrl(relativePath) {
    const cleanPath = String(relativePath || "").replace(/^\/+/, "");
    const url = new URL(`${getBasePath()}${cleanPath}`, window.location.href);
    return applyCampaignToUrl(url).toString();
}

function isManagedPrimaryPlayerEntry(entry, characterId = "") {
    if (!entry || typeof entry !== "object") return false;
    const relationshipType = normalizeText(entry.relationshipType || "");
    const ownerCharacterId = slugifyText(entry.ownerCharacterId || entry.characterId || "");
    const expectedCharacterId = slugifyText(characterId || "");
    if (relationshipType !== "player" || !ownerCharacterId) return false;
    return !expectedCharacterId || ownerCharacterId === expectedCharacterId;
}

function findManagedPlayerEntry(entries, characterId) {
    const values = Array.isArray(entries) ? entries : [];
    return values.find((entry) => isManagedPrimaryPlayerEntry(entry, characterId)) || null;
}

function buildPlayerPageUrl(playerOrId, managedEntries = []) {
    const player = playerOrId && typeof playerOrId === "object" ? playerOrId : null;
    const characterId = slugifyText(player?.id || player?.ownerCharacterId || playerOrId || "");
    const attachedEntry = player?._managedActor;
    const managedEntry = isManagedPrimaryPlayerEntry(attachedEntry, characterId)
        ? attachedEntry
        : findManagedPlayerEntry(managedEntries, characterId);
    const worldId = String(managedEntry?.worldId || "").trim();
    const actorId = String(managedEntry?.actorId || managedEntry?.foundryActorId || "").trim().toLowerCase();

    if (worldId && actorId) {
        const target = new URL(resolveSiteUrl("pages/characters/managed-actor.html"));
        target.searchParams.set("world", worldId);
        target.searchParams.set("actor", actorId);
        if (managedEntry?.permissions?.canReadStats === false) target.searchParams.set("profile", "1");
        if (characterId) target.searchParams.set("character", characterId);
        return target.toString();
    }

    const legacyTarget = new URL(resolveSiteUrl("pages/characters/character.html"));
    if (characterId) legacyTarget.searchParams.set("id", characterId);
    legacyTarget.searchParams.set("type", "player");
    return legacyTarget.toString();
}

function resolveDataUrl(dataPath, options = {}) {
    const cleanPath = String(dataPath || "").replace(/^\/+/, "").replace(/^assets\/data\//, "");
    const campaignId = sanitizeCampaignId(options.campaignId || getCampaignId());
    const configuredPath = currentCampaignConfig && sanitizeCampaignId(currentCampaignConfig.id) === campaignId
        ? String(currentCampaignConfig.dataPath || "").replace(/^\/+|\/+$/g, "")
        : "";
    const basePath = configuredPath || (campaignId === DEFAULT_CAMPAIGN_ID ? "assets/data" : `campaigns/${campaignId}/data`);
    const baseDataPath = `${basePath}/${cleanPath}`;
    const staticUrl = resolveSiteUrl(baseDataPath);
    if (cleanPath === "players.json" || cleanPath === "next-session.json") {
        return directoryDataUrl(cleanPath.slice(0, -5), campaignId, staticUrl);
    }
    if (currentCampaignConfig?.id === campaignId && currentCampaignConfig.dynamic && /^[a-z-]+\.json$/.test(cleanPath)) {
        return directoryDataUrl("data/" + cleanPath, campaignId, staticUrl);
    }
    return staticUrl;
}

function resolveGlobalDataUrl(dataPath) {
    const cleanPath = String(dataPath || "").replace(/^\/+/, "").replace(/^assets\/data\//, "");
    if (cleanPath === "campaigns.json") return directoryDataUrl("campaigns", "", resolveSiteUrl("assets/data/campaigns.json"));
    return resolveSiteUrl(`assets/data/${cleanPath}`);
}

function directoryDataUrl(resource, campaignId, fallback) {
    const url = new URL(buildWorkerUrl("api/directory/" + resource));
    if (campaignId) url.searchParams.set("campaign", campaignId);
    directoryFallbacks.set(url.href, fallback);
    return url.href;
}

function buildWorkerUrl(pathname) {
    const cleanPath = String(pathname || "").replace(/^\/+/, "");
    return `${DISCORD_WORKER_URL}/${cleanPath}`;
}

function getSitePollUrl(campaignId = getCampaignId()) {
    const url = new URL(`${getBasePath()}pages/sondaggio.html`, window.location.href);
    return applyCampaignToUrl(url, { campaignId }).toString();
}

function redirectToDiscordLogin() {
    const loginUrl = new URL(buildWorkerUrl("auth/discord/login"));
    applyCampaignToUrl(loginUrl, { force: true });
    if (isEmbeddedRuntime) {
        embeddedDiscordPopup = window.open(
            "about:blank",
            "cripta-discord-auth",
            "popup=yes,width=640,height=900,resizable=yes,scrollbars=yes"
        );
        postEmbeddedParentMessage({
            type: "cripta-discord-login",
            url: loginUrl.toString(),
            popupOpened: Boolean(embeddedDiscordPopup)
        });
        return;
    }
    window.location.href = loginUrl.toString();
}

async function loginWithDeviceCode(code) {
    const cleanCode = String(code || "").trim();
    if (!cleanCode) {
        throw new Error("Inserisci un codice accesso.");
    }

    const response = await requestApi("auth/device/login", {
        method: "POST",
        body: { code: cleanCode, campaignId: getCampaignId() }
    });

    if (!response?.token) {
        throw new Error("Risposta login non valida.");
    }

    storeToken(String(response.token));
    discordAuthCache = response.user ? { ok: true, user: response.user } : null;

    if (isEmbeddedRuntime) {
        postEmbeddedParentMessage({
            type: "cripta-auth-token",
            token: response.token,
            user: response.user || null
        });
    }

    return response;
}

async function consumeDeviceCodeFromQuery() {
    const params = new URLSearchParams(window.location.search);
    const code = params.get("code") || "";
    if (!code) return false;

    params.delete("code");
    const cleanUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ""}${window.location.hash || ""}`;

    try {
        await loginWithDeviceCode(code);
    } catch (error) {
        console.error("Login con codice da URL non riuscito:", error);
        window.sessionStorage?.setItem?.("cripta-device-code-login-error", error?.message || "Login non riuscito.");
    } finally {
        history.replaceState(null, "", cleanUrl);
    }

    return true;
}

function promptDeviceLogin() {
    const code = window.prompt("Codice accesso personale");
    if (code === null) return;

    loginWithDeviceCode(code)
        .then(() => {
            window.location.reload();
        })
        .catch((error) => {
            window.alert(error?.message || String(error || "Login non riuscito."));
        });
}

function handleEmbeddedAuthMessage(event) {
    const data = event?.data;
    if (data?.type === "cripta-discord-auth-start" && data?.authUrl) {
        if (event.source !== embeddedDiscordPopup || event.origin !== new URL(DISCORD_WORKER_URL).origin) return;
        if (embeddedDiscordPopup && !embeddedDiscordPopup.closed) {
            const authUrl = new URL(String(data.authUrl), window.location.href);
            applyCampaignToUrl(authUrl, { force: true });
            embeddedDiscordPopup.location.href = authUrl.toString();
            try {
                embeddedDiscordPopup.focus();
            } catch (_) {
                // Ignore focus errors.
            }
        }
        return;
    }

    if (event.source !== window.parent || !embeddedParentOrigin || event.origin !== embeddedParentOrigin) return;
    if (data?.type !== "cripta-auth-token" || !data?.token) return;

    // Foundry sends authentication again after iframe load or navigation.
    // Receiving the same session must not start another page reload.
    if (String(data.token) === readStoredToken()) return;

    storeToken(String(data.token));
    try {
        embeddedDiscordPopup?.close();
    } catch (_) {
        // Ignore close errors.
    }
    embeddedDiscordPopup = null;
    window.location.reload();
}

function resolveEmbeddedParentOrigin() {
    if (!isEmbeddedRuntime || window.self === window.top) return "";
    const stored = String(window.sessionStorage?.getItem?.(EMBEDDED_PARENT_ORIGIN_KEY) || "");
    if (isTrustedFoundryParentOrigin(stored)) return stored;
    try {
        const referrerOrigin = new URL(document.referrer).origin;
        if (!isTrustedFoundryParentOrigin(referrerOrigin)) return "";
        window.sessionStorage?.setItem?.(EMBEDDED_PARENT_ORIGIN_KEY, referrerOrigin);
        return referrerOrigin;
    } catch (_) {
        return "";
    }
}

function isTrustedFoundryParentOrigin(value) {
    let url;
    try { url = new URL(String(value || "")); }
    catch (_) { return false; }
    if (!["http:", "https:"].includes(url.protocol)) return false;
    if (TRUSTED_FOUNDRY_PARENT_ORIGINS.has(url.origin)) return true;
    const host = url.hostname.toLowerCase();
    if (["localhost", "127.0.0.1", "[::1]", "::1"].includes(host)) return true;
    if (/^10\./.test(host) || /^192\.168\./.test(host)) return true;
    const match = host.match(/^172\.(\d{1,3})\./);
    const octet = Number(match?.[1]);
    return Number.isInteger(octet) && octet >= 16 && octet <= 31;
}

function postEmbeddedParentMessage(message) {
    if (!isEmbeddedRuntime || !embeddedParentOrigin || window.parent === window) return false;
    window.parent.postMessage(message, embeddedParentOrigin);
    return true;
}

function logoutDiscord() {
    clearStoredToken();
    window.location.replace(window.location.pathname + window.location.search);
}

async function fetchJsonWithCache(url, options = {}) {
    const key = String(url || "");
    const useCache = options.cache !== false;

    if (useCache && jsonCache.has(key)) {
        return jsonCache.get(key);
    }

    const read = async () => {
        const fallback = directoryFallbacks.get(key);
        try {
            const response = await fetch(key, options.fetchOptions);
            if (response.ok || !fallback) return response;
        } catch (error) {
            if (!fallback) throw error;
        }
        return fetch(fallback, options.fetchOptions);
    };
    const requestPromise = read()
        .then((response) => {
            if (!response.ok) {
                throw new Error(`HTTP ${response.status}`);
            }
            return response.json();
        })
        .catch((error) => {
            if (useCache) {
                jsonCache.delete(key);
            }
            throw error;
        });

    if (useCache) {
        jsonCache.set(key, requestPromise);
    }

    const payload = await requestPromise;
    return options.clone ? structuredCloneSafe(payload) : payload;
}

function clearJsonCache(url) {
    if (!url) {
        jsonCache.clear();
        return;
    }
    jsonCache.delete(String(url));
}

function buildJsonReadOptions(options = {}) {
    return {
        cache: options.cache,
        fetchOptions: options.fetchOptions,
        clone: options.clone !== false
    };
}

function fetchCampaignJson(pathname, options = {}) {
    return fetchJsonWithCache(resolveDataUrl(pathname, options.urlOptions), buildJsonReadOptions(options));
}

function fetchGlobalJson(pathname, options = {}) {
    return fetchJsonWithCache(resolveGlobalDataUrl(pathname), buildJsonReadOptions(options));
}

async function requestApi(pathname, options = {}) {
    const {
        method = "GET",
        headers = {},
        body,
        token,
        expectJson = true,
        query
    } = options;

    const url = new URL(buildWorkerUrl(pathname));
    const campaignId = sanitizeCampaignId(options.campaignId || getCampaignId());
    if (query && typeof query === "object") {
        Object.entries(query).forEach(([key, value]) => {
            if (value === undefined || value === null || value === "") return;
            url.searchParams.set(key, String(value));
        });
    }
    if (options.withCampaign !== false && !url.searchParams.has("campaign")) {
        url.searchParams.set("campaign", campaignId);
    }

    const requestHeaders = {
        Accept: "application/json",
        ...headers
    };

    if (token) {
        requestHeaders.Authorization = `Bearer ${token}`;
    }

    let requestBody = body;
    if (body !== undefined && body !== null && typeof body === "object" && !(body instanceof FormData)) {
        requestHeaders["Content-Type"] = requestHeaders["Content-Type"] || "application/json";
        if (!Array.isArray(requestBody) && !("campaignId" in requestBody) && options.withCampaign !== false) {
            requestBody = { ...requestBody, campaignId };
        }
        requestBody = requestHeaders["Content-Type"].includes("application/json")
            ? JSON.stringify(requestBody)
            : body;
    }

    const requestMethod = String(method || "GET").toUpperCase();
    const canUseCache = requestMethod === "GET" && expectJson && options.cache !== false;
    const cacheKey = canUseCache ? buildApiCacheKey(url) : "";
    const now = Date.now();
    if (canUseCache && apiResponseCache.has(cacheKey)) {
        const cached = apiResponseCache.get(cacheKey);
        if (cached && cached.expiresAt > now) return cached.promise;
        apiResponseCache.delete(cacheKey);
    }

    const requestPromise = fetch(url.toString(), {
        method,
        headers: requestHeaders,
        ...(requestBody !== undefined ? { body: requestBody } : {})
    })
        .then(async (response) => {
            if (!expectJson) {
                return response;
            }

            let payload = null;
            try {
                payload = await response.json();
            } catch (_) {
                payload = null;
            }

            if (!response.ok) {
                const apiMessage = payload?.error || payload?.message || payload?.details || "";
                const error = new Error(apiMessage ? `HTTP ${response.status}: ${apiMessage}` : `HTTP ${response.status}`);
                error.status = response.status;
                error.code = String(payload?.code || "");
                error.payload = payload;
                throw error;
            }

            return payload;
        })
        .catch((error) => {
            if (cacheKey) apiResponseCache.delete(cacheKey);
            throw error;
        });

    if (canUseCache) {
        apiResponseCache.set(cacheKey, {
            expiresAt: now + Number(options.cacheTtlMs || API_GET_CACHE_TTL_MS),
            promise: requestPromise
        });
    }

    const result = await requestPromise;
    if (requestMethod !== "GET") invalidateApiCache(url);
    return result;
}

function buildApiCacheKey(url) {
    const normalized = new URL(url.toString());
    normalized.searchParams.delete("_");
    normalized.searchParams.delete("_ts");
    return normalized.toString();
}

function invalidateApiCache(url = null) {
    wikiSearchCache = null;
    if (!url) {
        apiResponseCache.clear();
        return;
    }
    const target = new URL(url.toString());
    const campaign = target.searchParams.get("campaign") || "";
    const pathname = target.pathname || "";
    for (const key of Array.from(apiResponseCache.keys())) {
        const cachedUrl = new URL(key);
        const sameCampaign = !campaign || cachedUrl.searchParams.get("campaign") === campaign;
        const sameCollection = pathname.startsWith("/api/data/")
            ? cachedUrl.pathname === pathname || cachedUrl.pathname.startsWith("/api/bootstrap/")
            : cachedUrl.pathname === pathname;
        if (sameCampaign && sameCollection) apiResponseCache.delete(key);
    }
}

function getSyncCampaignId(options = {}) {
    return sanitizeCampaignId(options.campaignId || options.campaign || getCampaignId());
}

function apiCacheOptions(options = {}, defaultCache = false) {
    return {
        cache: options.cache !== undefined ? options.cache : defaultCache,
        cacheTtlMs: options.cacheTtlMs,
        campaignId: getSyncCampaignId(options),
        query: options.query
    };
}

function getWorkerVersion(options = {}) {
    return requestApi("api/version", apiCacheOptions(options, false));
}

function getSyncBootstrap(options = {}) {
    return requestApi("api/sync/bootstrap", apiCacheOptions({
        ...options,
        query: {
            ...(options.collections ? { collections: Array.isArray(options.collections) ? options.collections.join(",") : options.collections } : {}),
            ...(options.query || {})
        }
    }, false));
}

function getSyncStatus(options = {}) {
    return requestApi("api/sync/status", apiCacheOptions(options, false));
}

function getSyncChanges(options = {}) {
    return requestApi("api/sync/changes", apiCacheOptions({
        ...options,
        query: {
            ...(options.since ? { since: options.since } : {}),
            ...(options.collections ? { collections: Array.isArray(options.collections) ? options.collections.join(",") : options.collections } : {}),
            ...(options.query || {})
        }
    }, false));
}

function checkMedia(paths, options = {}) {
    const list = Array.isArray(paths) ? paths : [paths];
    return requestApi("api/media/check", {
        ...apiCacheOptions(options, false),
        method: "POST",
        body: {
            paths: list.map((path) => String(path || "").trim()).filter(Boolean),
            exact: options.exact === true,
            campaignId: getSyncCampaignId(options)
        }
    });
}

async function verifyDiscordAuth() {
    if (discordAuthCache?.user) {
        return discordAuthCache;
    }

    if (discordAuthPromise) {
        return discordAuthPromise;
    }

    const token = readStoredToken();
    if (!token) {
        return null;
    }

    discordAuthPromise = (async () => {
        try {
            const verifyUrl = new URL(`${DISCORD_WORKER_URL}/auth/discord/verify`);
            applyCampaignToUrl(verifyUrl, { force: true });
            const response = await fetch(verifyUrl.toString(), {
                method: "GET",
                headers: { Authorization: `Bearer ${token}` }
            });

            if (!response.ok) {
                if (response.status === 401 || response.status === 403) {
                    clearStoredToken();
                }
                return null;
            }

            const data = await response.json();
            if (!data?.user) {
                clearStoredToken();
                return null;
            }

            discordAuthCache = data;
            return data;
        } finally {
            discordAuthPromise = null;
        }
    })();

    return discordAuthPromise;
}

function initPageAccessControls(basePath) {
    const dmOnlyNodes = document.querySelectorAll("[data-requires-dm]");
    if (!dmOnlyNodes.length) return;
    setDmOnlyVisibility(false);
    updateDmOnlyVisibility(basePath).catch(() => {
        setDmOnlyVisibility(false);
    });
}

function setDmOnlyVisibility(isVisible) {
    document.querySelectorAll("[data-requires-dm]").forEach((node) => {
        node.hidden = !isVisible;
    });
}

async function updateDmOnlyVisibility(basePath) {
    const isDm = await isCurrentUserDm(basePath);
    setDmOnlyVisibility(isDm);
    return isDm;
}

async function isCurrentUserDm(basePath) {
    const authState = await verifyDiscordAuth().catch(() => null);
    const currentAccountId = getAuthAccountId(authState);
    const currentDiscordId = getAuthDiscordId(authState);
    if (!currentAccountId && !currentDiscordId) {
        return false;
    }

    try {
        const access = await requestApi("api/campaign/access", {
            token: readStoredToken(),
            cache: false
        });
        const canManageCampaign = access?.permissions?.canManageCampaign;
        if (typeof canManageCampaign === "boolean") return canManageCampaign;
    } catch (_) {
        // Worker precedenti: continua con l identita DM pubblicata nei dati campagna.
    }

    const dmIdentity = await getDmIdentity(basePath);
    return Boolean(dmIdentity.accountId && currentAccountId === dmIdentity.accountId)
        || Boolean(dmIdentity.discordId && currentDiscordId === dmIdentity.discordId);
}

function getAuthAccountId(authState) {
    return String(authState?.user?.accountId || authState?.user?.id || authState?.user?.sub || "").trim();
}

function getAuthDiscordId(authState) {
    const explicitId = String(authState?.user?.discordId || "").trim();
    if (explicitId) return explicitId;
    const legacyId = String(authState?.user?.id || authState?.user?.sub || "").trim();
    return /^\d{5,32}$/.test(legacyId) ? legacyId : "";
}

async function getDmIdentity(basePath) {
    const campaignId = getCampaignId();
    if (dmIdentityCache.has(campaignId)) return dmIdentityCache.get(campaignId);
    if (dmIdentityPromise) return dmIdentityPromise;

    dmIdentityPromise = (async () => {
        try {
            const data = await fetchJsonWithCache(resolveDataUrl("next-session.json"));
            const identity = {
                accountId: String(data?.dmAccountId || "").trim(),
                discordId: String(data?.dmDiscordId || "").trim()
            };
            dmIdentityCache.set(campaignId, identity);
            return identity;
        } catch (_) {
            const identity = { accountId: "", discordId: "" };
            dmIdentityCache.set(campaignId, identity);
            return identity;
        } finally {
            dmIdentityPromise = null;
        }
    })();

    return dmIdentityPromise;
}

window.CriptaDiscordAuth = {
    getToken: readStoredToken,
    verify: verifyDiscordAuth,
    consumeTokenFromHash,
    clearToken: clearStoredToken,
    login: redirectToDiscordLogin,
    loginWithDeviceCode,
    promptDeviceLogin,
    logout: logoutDiscord,
    isCurrentUserDm
};

// Optional read-only projections fail independently of the underlying wiki.
// A dossier can be opened before it has appeared in a Chronicle session.
// Pass only a typed reference. The map resolves it using the current reader's catalog.
function addRelationshipLink(parent, type, entity) {
    if (!parent || !entity || entity.hidden || entity.archived || entity.lifecycle?.state === "archived" ||
        ["draft", "archived", "hidden"].includes(entity.status) ||
        (entity.visibility?.state || entity.visibility) === "dm") return;
    const managedId = entity.worldId && entity.actorId ? entity.worldId + ":" + entity.actorId : "";
    const id = managedId || entity.id || entity.legacyCharacterId;
    if (!id) return;
    const link = parent.querySelector(":scope > .kc-explore") || document.createElement("a");
    link.className = "kc-link kc-explore";
    link.href = resolveSiteUrl("pages/legami.html?focus=" + encodeURIComponent(type + ":" + id));
    link.innerHTML = '<i class="fa-solid fa-diagram-project" aria-hidden="true"></i> Esplora legami';
    if (!link.parentElement) parent.append(link);
}

async function chronicleView(project) {
    const token = readStoredToken();
    const campaign = getCampaignId();
    if (!token) return [];
    try {
        const module = await import("./shared/chronicle.js");
        if (token !== readStoredToken() || campaign !== getCampaignId()) return [];
        return project(module, await module.read());
    } catch (error) {
        console.info("Cronache non disponibili.", error.message);
        return [];
    }
}

window.CriptaApp = {
    chronicle: {
        read: () => chronicleView((module, records) => records),
        calendar: definition => chronicleView((module, records) => module.calendarEvents(records, definition, window.CriptaCalendarEngine)),
        dossier(panel, type, entity, editing) {
            if (!panel) return;
            if (!editing) addRelationshipLink(panel, type, entity);
            return chronicleView((module, records) => module.dossier(panel, records, type, entity, editing));
        },
        history(parent, type, entity) {
            if (!parent) return;
            addRelationshipLink(parent, type, entity);
            if (!readStoredToken()) return;
            const target = document.createElement("section");
            target.hidden = true;
            parent.append(target);
            return chronicleView((module, records) => module.mount(target, records, type, entity));
        },
        items(parent) {
            if (!parent) return;
            const targets = parent.querySelectorAll("[data-chronicle-item]");
            for (const target of targets) {
                if (!target.closest(".item-card--dm-hidden, .item-card--archived")) {
                    addRelationshipLink(target.parentElement, "item", { id: target.dataset.chronicleItem });
                }
            }
            return chronicleView((module, records) => targets.forEach(target => module.mount(target, records, "item", {
                id: target.dataset.chronicleItem, name: target.dataset.chronicleName
            })));
        }
    },
    auth: window.CriptaDiscordAuth,
    api: {
        request: requestApi,
        get(pathname, options = {}) {
            return requestApi(pathname, { ...options, method: "GET" });
        },
        post(pathname, body, options = {}) {
            return requestApi(pathname, { ...options, method: "POST", body });
        },
        clearCache(pathname = null, options = {}) {
            if (!pathname) {
                invalidateApiCache();
                return;
            }
            const url = new URL(buildWorkerUrl(pathname));
            if (options.query && typeof options.query === "object") {
                Object.entries(options.query).forEach(([key, value]) => {
                    if (value === undefined || value === null || value === "") return;
                    url.searchParams.set(key, String(value));
                });
            }
            if (options.withCampaign !== false) {
                applyCampaignToUrl(url, {
                    campaignId: options.campaignId || getCampaignId(),
                    force: true
                });
            }
            invalidateApiCache(url);
        }
    },
    data: {
        searchItems: loadWikiSearchItems,
        json: fetchCampaignJson,
        globalJson: fetchGlobalJson,
        clearCache: clearJsonCache
    },
    sync: {
        version: getWorkerVersion,
        bootstrap: getSyncBootstrap,
        status: getSyncStatus,
        changes: getSyncChanges
    },
    media: {
        check: checkMedia
    },
    config: {
        workerOrigin: DISCORD_WORKER_URL,
        tokenStorageKey: DISCORD_TOKEN_KEY,
        embeddedParentOrigin
    },
    embedded: {
        parentOrigin: embeddedParentOrigin,
        postMessage: postEmbeddedParentMessage
    },
    utils: {
        appendAssetVersion,
        escapeHtml,
        normalizeKey,
        normalizeText,
        resolveImageUrl,
        structuredCloneSafe,
        slugify: slugifyText
    },
    urls: {
        api(pathname) {
            const url = new URL(buildWorkerUrl(pathname));
            return applyCampaignToUrl(url).toString();
        },
        site(pathname) {
            return resolveSiteUrl(pathname);
        },
        data(pathname, options) {
            return resolveDataUrl(pathname, options);
        },
        globalData(pathname) {
            return resolveGlobalDataUrl(pathname);
        },
        pollPage(campaignId) {
            return getSitePollUrl(campaignId);
        },
        player(playerOrId, managedEntries = []) {
            return buildPlayerPageUrl(playerOrId, managedEntries);
        }
    },
    campaigns: {
        defaultId: DEFAULT_CAMPAIGN_ID,
        currentId: getCampaignId,
        isDefault: isDefaultCampaign,
        ready() {
            return waitForCurrentCampaignConfig();
        },
        applyToUrl: applyCampaignToUrl,
        dataUrl: resolveDataUrl
    },
    navigation: {
        setActiveSection: setActiveNavigationSection,
        refresh: setActiveLink,
        open: openMobileSidebar,
        close: closeMobileSidebar,
        setCollapsed: setSidebarCollapsed,
        addLeaveGuard: addNavigationLeaveGuard,
        removeLeaveGuard: removeNavigationLeaveGuard
    },
    fetchJson: fetchJsonWithCache,
    getBasePath,
    onPageReady,
    createPageScope,
    getPageSignal
};
