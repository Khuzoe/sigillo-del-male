const ITEMS_DATA_API_URL = () => window.CriptaApp?.urls?.api?.("api/data/items") || "https://sigillo-api.khuzoe.workers.dev/api/data/items";
const ITEMS_DISCORD_TOKEN_KEY = "discord_jwt";
let currentMaterialTagSuggestions = [];
let currentEconomyRegistry = null;
let currentItemCategoryRegistry = { categories: [] };
const ITEM_IMAGE_ADJUST_DATASET_KEYS = { x: "itemAdjustX", y: "itemAdjustY", size: "itemAdjustSize" };
const ITEM_IMAGE_ADJUST_CSS_VARS = { x: "--item-img-x", y: "--item-img-y", size: "--item-img-scale" };
const ITEM_IMAGE_ADJUST_FRAME_SELECTORS = ["[data-item-image-preview]", ".item-card-media"];
const ITEM_CREATION_FOLDERS = {
    weapon: ["Armi", "Arma"], armor: ["Armature", "Armatura"],
    consumable: ["Consumabili", "Consumabile"], equipment: ["Equipaggiamento", "Oggetto meraviglioso"],
    tool: ["Strumenti", "Strumento"], material: ["Materiali", "Materiale"],
    loot: ["Bottino"], container: ["Contenitori", "Contenitore"]
};
const ITEM_CREATION_SUBTYPES = {
    weapon: "simpleM", armor: "light", consumable: "potion", equipment: "wondrous", material: "material"
};
let WEAPON_STARTERS;
const ITEM_DAMAGE_TYPES = {
    bludgeoning: "Contundente", piercing: "Perforante", slashing: "Tagliente", acid: "Acido", cold: "Freddo",
    fire: "Fuoco", force: "Forza", lightning: "Fulmine", necrotic: "Necrotico", poison: "Veleno",
    psychic: "Psichico", radiant: "Radioso", thunder: "Tuono"
};

window.CriptaApp.onPageReady("oggetti", async () => {
    ({weaponProfiles:WEAPON_STARTERS} = await import('../shared/catalog-weapon-rules.mjs'));
    const grid = document.getElementById("items-grid");
    const count = document.getElementById("items-count");
    const search = document.getElementById("items-search");
    const rarityFilters = document.getElementById("items-rarity-filters");
    const typeFilters = document.getElementById("items-type-filters");
    const attunementFilters = document.getElementById("items-attunement-filters");
    const lifecycleFilters = document.getElementById("items-lifecycle-filters");
    const lifecycleRow = document.getElementById("items-lifecycle-row");
    const categoryFilters = document.getElementById("items-category-filters");
    const filterToggle = document.getElementById("items-filter-toggle");
    const filterPanel = document.getElementById("items-filter-panel");
    const activeFilterCount = document.getElementById("items-active-filter-count");
    const filterReset = document.getElementById("items-filter-reset");
    const createButton = document.getElementById("items-create-button");
    const configControlsButton = document.getElementById("items-config-controls-button");
    if (!grid) return;

    try {
        const [rawItems, canSeeHidden, economyPayload, categoryRegistry] = await Promise.all([
            loadItemsData(),
            canCurrentUserSeeHiddenItems(),
            window.CriptaEconomyService?.load?.().catch(() => null),
            window.CriptaItemCategories?.load?.().catch(() => ({ categories: [] }))
        ]);
        currentEconomyRegistry = economyPayload?.registry || null;
        const items = filterVisibleItems(rawItems, { includeHidden: canSeeHidden, includeArchived: canSeeHidden });
        currentItemCategoryRegistry = withInferredItemCategories(categoryRegistry, items);
        const state = {
            query: "",
            rarity: "all",
            type: "all",
            attunement: "all",
            lifecycle: "active",
            showConfigurationControls: false,
            canEditItems: canSeeHidden,
            category: "all",
            items,
            editingItemId: "",
            itemDraft: null,
            loadedVersion: null,
            categoryRegistry: currentItemCategoryRegistry
        };

        const controls = { grid, count, search, rarityFilters, typeFilters, categoryFilters, attunementFilters, lifecycleFilters, lifecycleRow, filterToggle, filterPanel, activeFilterCount, filterReset };
        initItemFilters(items, state, controls);
        initCreateItemButton(createButton, state, controls);
        initConfigurationControlsButton(configControlsButton, state, controls);
        window.CriptaItemCategoryManager?.init?.({
            isEditor: canSeeHidden,
            getInferredFolders: () => state.categoryRegistry.categories.filter(category => category.inferred),
            onSaved: (registry) => {
                state.categoryRegistry = withInferredItemCategories(registry, state.items);
                currentItemCategoryRegistry = state.categoryRegistry;
                renderItemCategoryFilters(categoryFilters, state);
                updateItemsView(state.items, state, grid, count);
                updateItemFilterPanelState(state, controls);
            }
        });
        updateItemsView(state.items, state, grid, count);
        initItemImageModal();
        openLinkedItem(grid);
    } catch (error) {
        console.error("Errore nel caricamento degli oggetti:", error);
        grid.innerHTML = '<p class="items-state items-state--error">Impossibile caricare gli oggetti.</p>';
    }
});

async function loadItemsData() {
    try {
        if (typeof window.CriptaApp?.api?.get === "function") {
            const payload = await window.CriptaApp.api.get("api/data/items");
            if (Array.isArray(payload?.data)) return payload.data;
        }
    } catch (error) {
        console.warn("KV items non disponibile, uso JSON statico.", error);
    }

    const data = await window.CriptaApp?.data?.json?.("items.json").catch(() => []);
    return Array.isArray(data) ? data : data?.data || [];
}

const ITEM_FAMILIES = window.CriptaItemNormalize.ITEM_FAMILIES;
const ITEM_TYPES = window.CriptaItemNormalize.ITEM_TYPES;
const foundryTypeForClassification = window.CriptaItemNormalize.foundryTypeForClassification;
const getItemClassificationMeta = window.CriptaItemNormalize.getItemClassificationMeta;
const getItemSubtypeOptions = window.CriptaItemNormalize.getItemSubtypeOptions;
const legacyTypeForClassification = window.CriptaItemNormalize.legacyTypeForClassification;
const normalizeItemClassification = window.CriptaItemNormalize.normalizeItemClassification;
const ITEM_RARITIES = window.CriptaItemNormalize.ITEM_RARITIES.filter(entry => String(entry?.value || "").toLowerCase() !== "epico");

function resolveImageUrl(path) {
    const value = String(path || "").trim();
    if (!value) return "";
    if (/^(https?:|data:|blob:)/i.test(value)) return value;
    if (value.startsWith("media/")) return window.CriptaApp.urls.api(value);
    if (value.startsWith("/media/")) return window.CriptaApp.urls.api(value.slice(1));
    if (value.startsWith("assets/")) return `../${value}`;
    return `../assets/${value}`;
}

function filterVisibleItems(items, { includeHidden = false, includeArchived = false } = {}) {
    return window.CriptaItemNormalize.filterVisibleItems(items, { includeHidden, includeArchived });
}

async function canCurrentUserSeeHiddenItems() {
    try {
        if (typeof window.CriptaDiscordAuth?.isCurrentUserDm === "function") {
            return Boolean(await window.CriptaDiscordAuth.isCurrentUserDm(window.CriptaBasePath || "../"));
        }
        const authState = await window.CriptaApp?.auth?.verify?.();
        const accountId = getAuthAccountId(authState);
        const discordId = getAuthDiscordId(authState);
        if (!accountId && !discordId) return false;

        const nextSession = typeof window.CriptaApp?.data?.json === "function"
            ? await window.CriptaApp.data.json("next-session.json")
            : await window.CriptaApp.fetchJson(window.CriptaApp?.urls?.data?.("next-session.json") || "../assets/data/next-session.json", { clone: true });
        const dmAccountId = String(nextSession?.dmAccountId || "").trim();
        const dmDiscordId = String(nextSession?.dmDiscordId || "").trim();
        return Boolean(dmAccountId && accountId === dmAccountId)
            || Boolean(dmDiscordId && discordId === dmDiscordId);
    } catch (_) {
        return false;
    }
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

function isHiddenItem(item) {
    return window.CriptaItemNormalize.isHiddenItem(item);
}

function isArchivedItem(item) {
    return window.CriptaItemNormalize.isArchivedItem?.(item) === true;
}

function initItemFilters(items, state, elements) {
    renderItemFilter(elements.rarityFilters, "items-rarity", [
        { value: "all", label: "Tutte", icon: "fa-layer-group" },
        ...ITEM_RARITIES.map(item => ({ ...item, label: item.value }))
    ], state.rarity);

    const families = uniqueSorted(items.map(item => normalizeItemClassification(item).family).filter(Boolean));
    renderItemFilter(elements.typeFilters, "items-type", [
        { value: "all", label: "Tutti", icon: "fa-box-open" },
        ...families.map(family => {
            const meta = ITEM_FAMILIES.find(entry => entry.value === family);
            return { value: family, label: meta?.label || family, icon: meta?.icon || "fa-box-open" };
        })
    ], state.type);

    renderItemCategoryFilters(elements.categoryFilters, state);

    renderItemFilter(elements.attunementFilters, "items-attunement", [
        { value: "all", label: "Tutti", icon: "fa-layer-group" },
        { value: "yes", label: "Sintonia", icon: "fa-link" },
        { value: "no", label: "Senza sintonia", icon: "fa-link-slash" }
    ], state.attunement);
    if (state.canEditItems) {
        if (elements.lifecycleRow) elements.lifecycleRow.hidden = false;
        renderItemFilter(elements.lifecycleFilters, "items-lifecycle", [
            { value: "active", label: "Attivi", icon: "fa-box-open" },
            { value: "archived", label: "Archiviati", icon: "fa-box-archive" },
            { value: "all", label: "Tutti", icon: "fa-layer-group" }
        ], state.lifecycle);
    }

    elements.search?.addEventListener("input", event => {
        state.query = event.target.value.trim();
        updateItemsView(state.items, state, elements.grid, elements.count);
    });

    bindFilterGroup(elements.rarityFilters, "itemsRarity", value => {
        state.rarity = value;
        updateItemsView(state.items, state, elements.grid, elements.count);
        updateItemFilterPanelState(state, elements);
    });
    bindFilterGroup(elements.typeFilters, "itemsType", value => {
        state.type = value;
        updateItemsView(state.items, state, elements.grid, elements.count);
        updateItemFilterPanelState(state, elements);
    });
    bindFilterGroup(elements.categoryFilters, "itemsCategory", value => {
        state.category = value;
        updateItemsView(state.items, state, elements.grid, elements.count);
        updateItemFilterPanelState(state, elements);
    });
    bindFilterGroup(elements.attunementFilters, "itemsAttunement", value => {
        state.attunement = value;
        updateItemsView(state.items, state, elements.grid, elements.count);
        updateItemFilterPanelState(state, elements);
    });
    bindFilterGroup(elements.lifecycleFilters, "itemsLifecycle", value => {
        state.lifecycle = value;
        updateItemsView(state.items, state, elements.grid, elements.count);
        updateItemFilterPanelState(state, elements);
    });

    initItemFilterPanel(state, elements);
    updateItemFilterPanelState(state, elements);
}

function initItemFilterPanel(state, elements) {
    if (!elements.filterToggle || !elements.filterPanel) return;

    const setOpen = (open) => {
        elements.filterPanel.hidden = !open;
        elements.filterToggle.setAttribute("aria-expanded", open ? "true" : "false");
        elements.filterToggle.classList.toggle("is-open", open);
    };

    elements.filterToggle.addEventListener("click", () => {
        setOpen(elements.filterPanel.hidden);
    });

    elements.filterReset?.addEventListener("click", () => {
        state.rarity = "all";
        state.type = "all";
        state.category = "all";
        state.attunement = "all";
        state.lifecycle = "active";
        setFilterGroupActive(elements.rarityFilters, "itemsRarity", state.rarity);
        setFilterGroupActive(elements.typeFilters, "itemsType", state.type);
        setFilterGroupActive(elements.categoryFilters, "itemsCategory", state.category);
        setFilterGroupActive(elements.attunementFilters, "itemsAttunement", state.attunement);
        setFilterGroupActive(elements.lifecycleFilters, "itemsLifecycle", state.lifecycle);
        updateItemsView(state.items, state, elements.grid, elements.count);
        updateItemFilterPanelState(state, elements);
    });

    document.addEventListener("keydown", event => {
        if (event.key === "Escape" && !elements.filterPanel.hidden) {
            setOpen(false);
            elements.filterToggle.focus();
        }
    });
}

function updateItemFilterPanelState(state, elements = {}) {
    const count = [
        state.rarity !== "all",
        state.type !== "all",
        state.category !== "all",
        state.attunement !== "all",
        state.canEditItems && state.lifecycle !== "active"
    ].filter(Boolean).length;
    const badge = elements.activeFilterCount || document.getElementById("items-active-filter-count");
    const reset = elements.filterReset || document.getElementById("items-filter-reset");
    const toggle = elements.filterToggle || document.getElementById("items-filter-toggle");
    if (badge) {
        badge.textContent = String(count);
        badge.hidden = count === 0;
    }
    if (reset) reset.hidden = count === 0;
    if (toggle) {
        toggle.classList.toggle("has-active-filters", count > 0);
        toggle.title = count ? `${count} ${count === 1 ? "filtro attivo" : "filtri attivi"}` : "Apri i filtri";
    }
}
function withInferredItemCategories(registry, items) {
    const normalized = registry && typeof registry === "object" ? { ...registry } : { categories: [] };
    const categories = (Array.isArray(normalized.categories) ? normalized.categories : []).map(category => ({ ...category }));
    const ids = new Set(categories.map(category => String(category?.id || "")));
    for (const item of Array.isArray(items) ? items : []) {
        const name = String(item?.category || getItemCategory(item) || "Senza categoria").trim();
        const id = window.CriptaItemCategories?.normalizeId?.(item?.categoryId || name) || slugify(item?.categoryId || name);
        if (!id || !name || ids.has(id)) continue;
        ids.add(id);
        categories.push({ id, name, order: 1000 + categories.length * 10, color: "#b99a45", icon: "fa-folder-open", inferred: true, usageCount: 0 });
    }
    normalized.categories = categories;
    return normalized;
}
function renderItemCategoryFilters(container, state) {
    const byId = new Map();
    for (const category of Array.isArray(state.categoryRegistry?.categories) ? state.categoryRegistry.categories : []) {
        if (!category?.archived && !category?.mergedInto && category?.id && category?.name) byId.set(category.id, category);
    }
    for (const item of state.items || []) {
        const category = getItemCatalogCategory(item, state.categoryRegistry);
        if (!byId.has(category.id)) byId.set(category.id, category);
    }
    const categories = [...byId.values()].sort((left, right) => Number(left.order || 9999) - Number(right.order || 9999)
        || String(left.name).localeCompare(String(right.name), "it"));
    renderItemFilter(container, "items-category", [
        { value: "all", label: "Tutte", icon: "fa-layer-group" },
        ...categories.map(category => ({ value: category.id, label: itemFolderLabel(category, state.categoryRegistry), icon: category.icon || "fa-folder-open" }))
    ], state.category);
}
function renderItemFilter(container, dataName, filters, activeValue) {
    if (!container) return;
    container.innerHTML = filters.map(filter => `
        <button class="items-filter ${filter.value === activeValue ? "is-active" : ""}" type="button"
            data-${dataName}="${escapeHtml(filter.value)}" aria-pressed="${filter.value === activeValue ? "true" : "false"}">
            <i class="fas ${escapeHtml(filter.icon)}" aria-hidden="true"></i>
            <span>${escapeHtml(filter.label)}</span>
        </button>
    `).join("");
}

function bindFilterGroup(container, datasetKey, onChange) {
    container?.addEventListener("click", event => {
        const button = event.target.closest("button");
        const value = button?.dataset?.[datasetKey];
        if (!value) return;
        container.querySelectorAll("button").forEach(item => {
            const active = item === button;
            item.classList.toggle("is-active", active);
            item.setAttribute("aria-pressed", active ? "true" : "false");
        });
        onChange(value);
    });
}

function initCreateItemButton(button, state, elements) {
    if (!button || !state.canEditItems) return;
    button.hidden = false;
    button.addEventListener("click", () => {
        if (state.itemSaving) return;
        if (!state.creatingItem) {
            state.itemDraft = createEmptyItemDraft();
            state.editingItemId = state.itemDraft.id;
            state.creatingItem = true;
            resetItemFiltersForCreation(elements, state);
            updateItemsView(state.items, state, elements.grid, elements.count);
        }
        const form = elements.grid.querySelector("[data-item-creation]");
        form?.scrollIntoView({ block: "start" });
        form?.querySelector('[data-item-field="name"]')?.focus({ preventScroll: true });
    });
}

function resetItemFiltersForCreation(elements, state) {
    state.query = "";
    state.rarity = "all";
    state.type = "all";
    state.category = "all";
    state.attunement = "all";
    state.lifecycle = "active";
    if (elements.search) elements.search.value = "";
    setFilterGroupActive(elements.rarityFilters, "itemsRarity", "all");
    setFilterGroupActive(elements.typeFilters, "itemsType", "all");
    setFilterGroupActive(elements.categoryFilters, "itemsCategory", "all");
    setFilterGroupActive(elements.attunementFilters, "itemsAttunement", "all");
    setFilterGroupActive(elements.lifecycleFilters, "itemsLifecycle", "active");
    updateItemFilterPanelState(state, elements);
}

function initConfigurationControlsButton(button, state, elements) {
    if (!button || !state.canEditItems) return;
    const storageKey = `cripta-items-config-controls:${getItemsCampaignId()}`;
    try {
        state.showConfigurationControls = window.localStorage.getItem(storageKey) === "1";
    } catch (_) {
        state.showConfigurationControls = false;
    }
    const apply = () => {
        elements.grid?.classList.toggle("is-configuration-visible", state.showConfigurationControls);
        button.setAttribute("aria-pressed", state.showConfigurationControls ? "true" : "false");
        button.classList.toggle("is-active", state.showConfigurationControls);
        const label = button.querySelector("span");
        if (label) label.textContent = state.showConfigurationControls
            ? "Nascondi bottoni configurazione"
            : "Mostra bottoni configurazione";
    };
    button.hidden = false;
    button.addEventListener("click", () => {
        state.showConfigurationControls = !state.showConfigurationControls;
        try {
            window.localStorage.setItem(storageKey, state.showConfigurationControls ? "1" : "0");
        } catch (_) {}
        apply();
    });
    apply();
}

function setFilterGroupActive(container, datasetKey, value) {
    container?.querySelectorAll("button").forEach(button => {
        const active = button.dataset?.[datasetKey] === value;
        button.classList.toggle("is-active", active);
        button.setAttribute("aria-pressed", active ? "true" : "false");
    });
}

function createEmptyItemDraft() {
    return {
        id: `nuovo-oggetto-${crypto.randomUUID()}`,
        name: "",
        rarity: "Sconosciuta",
        summary: "",
        notes: "",
        properties: []
    };
}

function updateItemsView(items, state, grid, count) {
    grid.classList.toggle("is-configuration-visible", state.showConfigurationControls === true);
    const filtered = filterItems(items, state);
    currentMaterialTagSuggestions = collectMaterialTagSuggestions(items);
    if (count) count.textContent = `${filtered.length} ${filtered.length === 1 ? "voce" : "voci"}`;

    if (!filtered.length && !state.creatingItem) {
        grid.innerHTML = '<p class="items-state">Nessun oggetto corrisponde ai filtri.</p>';
        return;
    }

    const existingCreation = state.creatingItem ? grid.querySelector("[data-item-creation]") : null;
    const creation = state.creatingItem && !existingCreation
        ? `<section class="item-card item-card--editing" data-item-creation>${renderItemInlineEditor(state.itemDraft, true)}</section>` : "";
    grid.innerHTML = creation + renderItemsGrid(filtered, {
        canEdit: state.canEditItems,
        editingItemId: state.editingItemId,
        itemDraft: state.itemDraft,
        categoryRegistry: state.categoryRegistry
    });
    bindItemExpansion(grid);
    bindItemInlineEditor(grid, state, count);
    bindItemDiscordSharing(grid, state);
    bindItemArchiveActions(grid, state, count);
    bindItemCategoryDrag(grid, state, count);
    initItemAdjustedImages(grid);
    window.CriptaApp?.chronicle?.items(grid);
    if (existingCreation) grid.prepend(existingCreation);
}

function renderItemsGrid(items, { canEdit = false, editingItemId = "", itemDraft = null, categoryRegistry = null } = {}) {
    const groups = new Map();
    for (const item of [...items].sort(compareItems)) {
        const category = getItemCatalogCategory(item, categoryRegistry);
        if (!groups.has(category.id)) groups.set(category.id, { ...category, items: [] });
        groups.get(category.id).items.push(item);
    }
    const byId = new Map((categoryRegistry?.categories || []).map(category => [category.id, category]));
    const sort = (left, right) => Number(left.order || 9999) - Number(right.order || 9999)
        || left.name.localeCompare(right.name, "it") || left.id.localeCompare(right.id);
    const sections = [...groups.values()].sort((left, right) => {
        const leftRoot = byId.get(left.parentId) || left;
        const rightRoot = byId.get(right.parentId) || right;
        return sort(leftRoot, rightRoot) || Number(Boolean(left.parentId)) - Number(Boolean(right.parentId)) || sort(left, right);
    });
    const sectionMarkup = sections.map(section => `
        <section class="items-grid-section items-grid-section--category ${section.parentId ? "items-grid-section--subfolder" : ""}" data-item-category-id="${escapeHtml(section.id)}"
            style="--item-category-accent:${escapeHtml(section.color || "#b99a45")}">
            ${renderItemsSectionHeader(itemFolderLabel(section, categoryRegistry), section.items.length, section.icon || "fa-folder-open")}
            <div class="items-grid-section-cards">
                ${section.items.map(item => renderItemCard(item, {
                    canEdit,
                    isEditing: getItemId(item) === editingItemId,
                    draft: getItemId(item) === editingItemId ? itemDraft : null
                })).join("")}
            </div>
        </section>
    `).join("");
    return sectionMarkup + renderItemCategoryDropDock(categoryRegistry, canEdit);
}

function renderItemCategoryDropDock(registry, canEdit) {
    if (!canEdit) return "";
    const categories = (Array.isArray(registry?.categories) ? registry.categories : [])
        .filter(category => category?.id && category?.name && !category.archived && !category.mergedInto)
        .sort((left, right) => Number(left.order || 9999) - Number(right.order || 9999)
            || String(left.name).localeCompare(String(right.name), "it"));
    if (!categories.length) return "";
    return `
        <aside class="item-category-drop-dock" aria-label="Sposta oggetto in una categoria">
            <span class="item-category-drop-dock__label"><i class="fas fa-folder-tree" aria-hidden="true"></i>Sposta in</span>
            <div class="item-category-drop-dock__targets">
                ${categories.map(category => `
                    <button type="button" data-item-category-drop-id="${escapeHtml(category.id)}"
                        style="--item-category-accent:${escapeHtml(category.color || "#b99a45")}">
                        <i class="fas ${escapeHtml(category.icon || "fa-folder-open")}" aria-hidden="true"></i>
                        <span>${escapeHtml(itemFolderLabel(category, registry))}</span>
                    </button>
                `).join("")}
            </div>
        </aside>
    `;
}

function renderItemsSectionHeader(title, count, icon) {
    return `
        <header class="items-grid-section-header">
            <span><i class="fas ${escapeHtml(icon)}" aria-hidden="true"></i>${escapeHtml(title)}</span>
            <small>${count} ${count === 1 ? "voce" : "voci"}</small>
        </header>
    `;
}

function bindItemExpansion(grid) {
    grid.querySelectorAll(".item-card").forEach(card => {
        card.addEventListener("toggle", () => {
            if (!card.open) return;
            grid.querySelectorAll(".item-card[open]").forEach(otherCard => {
                if (otherCard !== card) otherCard.open = false;
            });
        });
    });
}

function openLinkedItem(grid) {
    const id = decodeURIComponent(window.location.hash || "").replace(/^#/, "");
    if (!id) return;
    const target = grid.querySelector(`#${CSS.escape(id)}`);
    if (!target) return;
    target.open = true;
    target.scrollIntoView({ block: "center" });
}

function filterItems(items, state) {
    const query = normalizeSearch(state.query);
    return items.filter(item => {
        const archived = isArchivedItem(item);
        if (state.lifecycle === "active" && archived) return false;
        if (state.lifecycle === "archived" && !archived) return false;
        const visibleProperties = getVisibleItemProperties(item, { includeHidden: state.canEditItems, includeUnidentified: state.canEditItems });
        const materialTags = getVisibleMaterialTags(item);
        if (state.rarity !== "all" && normalizeItemRarityLabel(item.rarity) !== state.rarity) return false;
        if (state.type !== "all" && normalizeItemClassification(item).family !== state.type) return false;
        const folder = getItemCatalogCategory(item, state.categoryRegistry);
        if (state.category !== "all" && folder.id !== state.category && folder.parentId !== state.category) return false;
        if (state.attunement === "yes" && item.attunement !== true) return false;
        if (state.attunement === "no" && item.attunement === true) return false;
        if (!query) return true;
        return normalizeSearch([
            item.name,
            getItemCategory(item),
            itemFolderLabel(folder, state.categoryRegistry),
            item.type,
            item.subtype,
            getItemClassificationMeta(item).familyLabel,
            getItemClassificationMeta(item).subtypeLabel,
            normalizeItemClassification(item).baseItem,
            item.rarity,
            item.owner,
            item.summary,
            item.notes,
            formatItemCost(item),
            item.weight,
            ...visibleProperties.flatMap(property => [
                property.name,
                property.charges,
                property.description,
                property.negative ? "negativo malus" : "",
                property.genial ? "geniale" : ""
            ]),
            ...materialTags.flatMap(tag => [
                tag.name,
                tag.description
            ])
        ].filter(Boolean).join(" ")).includes(query);
    });
}

function renderItemCard(item, { canEdit = false, isEditing = false, draft = null } = {}) {
    const classification = getItemClassificationMeta(item);
    const isMaterial = classification.family === "material";
    const type = classification;
    const rarity = getItemRarityMeta(item.rarity);
    const properties = getVisibleItemProperties(item, { includeHidden: canEdit, includeUnidentified: canEdit });
    const materialTags = isMaterial ? getVisibleMaterialTags(item) : [];
    const hidden = isHiddenItem(item);
    const archived = isArchivedItem(item);
    const itemId = getItemId(item);
    const detailCount = isMaterial ? materialTags.length : properties.length;
    const quickFacts = [
        item.owner ? `<span><i class="fas fa-user-shield" aria-hidden="true"></i>${escapeHtml(item.owner)}</span>` : "",
        itemHasCost(item) ? `<span><i class="fas fa-coins" aria-hidden="true"></i>${escapeHtml(formatItemCost(item))}</span>` : "",
        item.weight !== undefined && item.weight !== "" ? `<span><i class="fas fa-weight-hanging" aria-hidden="true"></i>${escapeHtml(formatWeightValue(item.weight))}</span>` : "",
        detailCount ? `<span><i class="fas fa-sparkles" aria-hidden="true"></i>${detailCount} proprietà</span>` : ""
    ].filter(Boolean).join("");
    const content = isEditing ? renderItemInlineEditor(draft || item) : `
        <div class="item-card-content-heading">
            <span><i class="fas fa-wand-sparkles" aria-hidden="true"></i>Proprietà e dettagli</span>
            <small>${detailCount ? `${detailCount} elementi registrati` : "Scheda essenziale"}</small>
        </div>
        ${item.unidentified === true ? '<p class="item-notes item-notes--unidentified">Le proprietà di questo oggetto non sono ancora identificate.</p>' : ""}
        ${isMaterial ? renderMaterialMeta(item) : ""}
        ${isMaterial && materialTags.length ? `
            <ul class="item-material-tags">
                ${materialTags.map(tag => `<li>${renderMaterialTag(tag)}</li>`).join("")}
            </ul>
        ` : ""}
        ${!isMaterial && properties.length ? `
            <section class="item-properties-block" aria-label="Proprietà">
                <h4>Proprietà</h4>
                <div class="cripta-catalog-properties">${properties.map(renderItemProperty).join("")}</div>
            </section>
        ` : ""}
        ${item.notes ? `<div class="item-notes"><i class="fas fa-bookmark" aria-hidden="true"></i><div class="item-formatted-text">${renderCatalogItemText(item.notes)}</div></div>` : ""}
        <section data-chronicle-item="${escapeHtml(itemId)}" data-chronicle-name="${escapeHtml(item.name || "")}" hidden></section>
    `;

    return `
        <details class="item-card item-card--${slugify(rarity.label)} ${isMaterial ? "item-card--material" : ""} ${hidden ? "item-card--dm-hidden" : ""} ${archived ? "item-card--archived" : ""} ${isEditing ? "item-card--editing" : ""}" id="${escapeHtml(itemId)}" ${isEditing ? "open" : ""}>
            <summary class="item-card-summary">
                <div class="item-card-visual">
                    ${renderItemMedia(item, type, rarity)}
                    <span class="item-card-rarity-dot" title="${escapeHtml(rarity.label)}"></span>
                </div>
                <div class="item-card-text">
                    <div class="item-card-kicker">
                        <span><i class="fas ${escapeHtml(type.icon)}" aria-hidden="true"></i>${escapeHtml(formatItemTypeLabel(item))}</span>
                        <span><i class="fas ${escapeHtml(rarity.icon)}" aria-hidden="true"></i>${escapeHtml(rarity.label)}</span>
                        ${!isMaterial && item.attunement ? '<span><i class="fas fa-link" aria-hidden="true"></i>Sintonia</span>' : ""}
                        ${item.unidentified === true ? '<span><i class="fas fa-eye-slash" aria-hidden="true"></i>Non identificato</span>' : ""}
                        ${hidden ? '<span class="item-card-dm-badge"><i class="fas fa-user-shield" aria-hidden="true"></i>Solo DM</span>' : ""}
                        ${archived ? '<span class="item-card-archive-badge"><i class="fas fa-box-archive" aria-hidden="true"></i>Archiviato</span>' : ""}
                        ${item?.sync?.pendingFoundry ? '<span class="item-card-sync-badge item-card-sync-badge--pending"><i class="fas fa-clock" aria-hidden="true"></i>Attesa Foundry</span>' : item?.sync?.managed ? '<span class="item-card-sync-badge"><i class="fas fa-circle-check" aria-hidden="true"></i>Sincronizzato</span>' : ""}
                    </div>
                    <h3>${escapeHtml(item.name || "Oggetto senza nome")}</h3>
                    ${item.summary ? `<div class="item-summary item-formatted-text">${renderCatalogItemText(item.summary)}</div>` : '<p class="item-summary item-summary--empty">Nessuna descrizione breve.</p>'}
                    ${quickFacts ? `<div class="item-card-quickfacts">${quickFacts}</div>` : ""}
                </div>
                <div class="item-card-summary-actions">
                    ${canEdit && !isEditing && !archived ? `<span class="item-card-category-drag" role="button" tabindex="0" draggable="true" data-item-category-drag="${escapeHtml(itemId)}" title="Sposta in una categoria diversa" aria-label="Sposta elemento in una categoria diversa"><i class="fas fa-grip-vertical" aria-hidden="true"></i></span>` : ""}
                    ${canEdit && !isEditing && !archived ? `
                        <button class="item-card-edit-link item-card-discord-link" type="button" data-item-discord-share="${escapeHtml(itemId)}" title="Condividi su Discord">
                            <i class="fab fa-discord" aria-hidden="true"></i>
                            <span>Condividi</span>
                        </button>
                    ` : ""}
                    ${canEdit && !isEditing ? `
                        <button class="item-card-edit-link item-card-archive-link ${archived ? "is-restore" : ""}" type="button"
                            data-item-archive-action="${archived ? "restore" : "archive"}" data-item-archive-id="${escapeHtml(itemId)}"
                            title="${archived ? "Ripristina nel catalogo" : "Archivia senza cancellare dati"}">
                            <i class="fas ${archived ? "fa-rotate-left" : "fa-box-archive"}" aria-hidden="true"></i>
                            <span>${archived ? "Ripristina" : "Archivia"}</span>
                        </button>
                    ` : ""}
                    ${canEdit ? `
                        <button class="item-card-edit-link" type="button" data-item-edit="${escapeHtml(itemId)}" title="Modifica questo oggetto">
                            <i class="fas fa-pen" aria-hidden="true"></i>
                            <span>Modifica</span>
                        </button>
                    ` : ""}
                    <span class="item-card-toggle-icon" aria-hidden="true">
                        <i class="fas fa-chevron-down"></i>
                    </span>
                </div>
            </summary>
            <div class="item-card-content">
                ${content}
            </div>
        </details>
    `;
}
function bindItemArchiveActions(grid, state, count) {
    if (!state.canEditItems) return;
    grid.querySelectorAll("[data-item-archive-action]").forEach(button => {
        button.addEventListener("click", async event => {
            event.preventDefault();
            event.stopPropagation();
            const itemId = String(button.dataset.itemArchiveId || "").trim();
            const archive = button.dataset.itemArchiveAction === "archive";
            const item = state.items.find(entry => getItemId(entry) === itemId);
            const token = readItemsAuthToken();
            if (!item || !token) return;
            if (archive && !window.confirm(`Archiviare “${item.name || "questo oggetto"}”?\n\nSparirà dal catalogo pubblico e Foundry lo sposterà in _ARCHIVIATI. Nessuna scheda o immagine verrà cancellata.`)) return;
            button.disabled = true;
            try {
                const loaded = await loadItemsDocumentForSave();
                const archivedAt = new Date().toISOString();
                const nextData = loaded.data.map(entry => {
                    if (getItemId(entry) !== itemId) return entry;
                    const next = { ...entry };
                    if (archive) {
                        next.archived = true;
                        next.archivedAt = archivedAt;
                    } else {
                        delete next.archived;
                        delete next.archivedAt;
                    }
                    return next;
                });
                const response = await fetch(withItemsCampaign(ITEMS_DATA_API_URL(), { force: true }), {
                    method: "POST",
                    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
                    body: JSON.stringify({
                        data: nextData,
                        expectedVersion: loaded.source === "kv" ? (loaded.version ?? 0) : 0,
                        campaignId: getItemsCampaignId()
                    })
                });
                const payload = await response.json().catch(() => null);
                if (!response.ok || payload?.ok === false) throw new Error(payload?.error || `HTTP ${response.status}`);
                state.items = nextData.map(entry => getItemId(entry) !== itemId ? entry : {
                    ...entry,
                    sync: {
                        ...(entry.sync || {}),
                        managed: true,
                        pendingFoundry: true,
                        source: "site",
                        siteRevision: Number(entry.sync?.siteRevision || 0) + 1
                    }
                });
                state.loadedVersion = payload?.version ?? loaded.version ?? state.loadedVersion;
                state.lifecycle = archive ? "archived" : "active";
                setFilterGroupActive(document.getElementById("items-lifecycle-filters"), "itemsLifecycle", state.lifecycle);
                updateItemsView(state.items, state, grid, count);
                updateItemFilterPanelState(state);
                const card = grid.querySelector(`#${CSS.escape(itemId)}`);
                if (card) {
                    card.open = true;
                    card.scrollIntoView({ block: "center" });
                }
            } catch (error) {
                console.error("Archiviazione oggetto fallita:", error);
                window.alert(`Operazione non riuscita: ${error?.message || error}`);
                button.disabled = false;
            }
        });
    });
}

function bindItemCategoryDrag(grid, state, count) {
    if (!state.canEditItems) return;
    let draggedItemId = "";
    const handleAutoScroll = (event) => {
        if (!draggedItemId) return;
        const edge = Math.min(120, Math.max(72, Math.round(window.innerHeight * 0.12)));
        const speed = 18;
        if (event.clientY < edge) window.scrollBy(0, -speed);
        else if (event.clientY > window.innerHeight - edge) window.scrollBy(0, speed);
    };
    const clear = () => {
        draggedItemId = "";
        grid.classList.remove("is-item-category-dragging");
        grid.querySelectorAll(".is-item-category-drop-target").forEach(target => target.classList.remove("is-item-category-drop-target"));
        document.removeEventListener("dragover", handleAutoScroll);
    };

    grid.querySelectorAll("[data-item-category-drag]").forEach(handle => {
        handle.addEventListener("click", event => {
            event.preventDefault();
            event.stopPropagation();
        });
        handle.addEventListener("dragstart", event => {
            draggedItemId = String(handle.dataset.itemCategoryDrag || "");
            if (!draggedItemId) return;
            event.stopPropagation();
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData("text/plain", draggedItemId);
            grid.classList.add("is-item-category-dragging");
            document.addEventListener("dragover", handleAutoScroll);
        });
        handle.addEventListener("dragend", clear);
    });

    grid.querySelectorAll("[data-item-category-id], [data-item-category-drop-id]").forEach(target => {
        const categoryId = () => String(target.dataset.itemCategoryId || target.dataset.itemCategoryDropId || "");
        target.addEventListener("dragover", event => {
            if (!draggedItemId || !categoryId()) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
            grid.querySelectorAll(".is-item-category-drop-target").forEach(entry => entry.classList.remove("is-item-category-drop-target"));
            target.classList.add("is-item-category-drop-target");
        });
        target.addEventListener("dragleave", event => {
            if (!target.contains(event.relatedTarget)) target.classList.remove("is-item-category-drop-target");
        });
        target.addEventListener("drop", async event => {
            if (!draggedItemId || !categoryId()) return;
            event.preventDefault();
            const itemId = draggedItemId;
            const nextCategoryId = categoryId();
            clear();
            await moveItemToCategory(itemId, nextCategoryId, state, grid, count);
        });
    });
}

async function moveItemToCategory(itemId, categoryId, state, grid, count) {
    const token = readItemsAuthToken();
    if (!token) return;
    const category = window.CriptaItemCategories?.resolve?.(state.categoryRegistry, categoryId, "");
    const localItem = state.items.find(item => getItemId(item) === itemId);
    if (!category || !localItem || getItemCatalogCategory(localItem, state.categoryRegistry).id === category.id) return;
    try {
        const loaded = await loadItemsDocumentForSave();
        const nextData = Array.isArray(loaded.data) ? loaded.data.map(item => {
            if (getItemId(item) !== itemId) return item;
            return { ...item, categoryId: category.id, category: category.name };
        }) : [];
        const response = await fetch(withItemsCampaign(ITEMS_DATA_API_URL(), { force: true }), {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
            body: JSON.stringify({
                data: nextData,
                expectedVersion: loaded.source === "kv" ? (loaded.version ?? 0) : 0,
                campaignId: getItemsCampaignId()
            })
        });
        const payload = await response.json().catch(() => null);
        if (!response.ok || payload?.ok === false) throw new Error(payload?.error || `HTTP ${response.status}`);
        state.items = state.items.map(item => getItemId(item) === itemId ? {
            ...item,
            categoryId: category.id,
            category: category.name,
            sync: { ...(item.sync || {}), managed: true, pendingFoundry: true, source: "site", siteRevision: Number(item.sync?.siteRevision || 0) + 1 }
        } : item);
        updateItemsView(state.items, state, grid, count);
    } catch (error) {
        console.error("Spostamento categoria oggetto fallito:", error);
        window.alert(`Spostamento non riuscito: ${error?.message || error}`);
    }
}
function bindItemDiscordSharing(grid, state) {
    grid.querySelectorAll("[data-item-discord-share]").forEach(button => {
        button.addEventListener("click", event => {
            event.preventDefault();
            event.stopPropagation();
            const itemId = String(button.dataset.itemDiscordShare || "").trim();
            const item = state.items.find(entry => getItemId(entry) === itemId);
            if (!item || !state.canEditItems || !window.CriptaDiscordShare) return;
            const unidentified = item.unidentified === true;
            const publicSections = buildDiscordItemSections(item, { unidentified });
            const publicName = unidentified
                ? String(item.unidentifiedName || "Oggetto non identificato").trim()
                : String(item.name || "Oggetto senza nome").trim();
            const publicDescription = unidentified
                ? String(item.unidentifiedDescription || "Le proprietà di questo oggetto non sono ancora state identificate.").trim()
                : String(item.summary || "").trim();
            const link = new URL(window.location.href);
            link.hash = itemId;
            window.CriptaDiscordShare.open({
                kind: "item",
                source: "items",
                campaignId: getItemsCampaignId(),
                entityId: itemId,
                name: publicName,
                subtitle: unidentified ? "Oggetto non identificato" : formatItemTypeLabel(item),
                description: publicDescription,
                imageUrl: item.image ? resolveImageUrl(item.image) : "",
                badges: unidentified ? ["Non identificato"] : [getItemRarityMeta(item.rarity).label, item.attunement ? "Richiede sintonia" : ""],
                facts: unidentified ? [] : [
                    item.owner ? `Provenienza: ${item.owner}` : "",
                    itemHasCost(item) ? `Valore: ${formatItemCost(item)}` : "",
                    item.weight !== undefined && item.weight !== "" ? `Peso: ${formatWeightValue(item.weight)}` : ""
                ],
                sections: publicSections,
                hidden: isHiddenItem(item),
                unidentified,
                pageUrl: link.toString()
            });
        });
    });
}
function buildDiscordItemSections(item, { unidentified = false } = {}) {
    if (unidentified) return [];
    const isMaterial = getItemCategory(item) === "Materiali";
    const properties = isMaterial ? [] : getVisibleItemProperties(item, { includeHidden: false, includeUnidentified: false });
    const materialTags = isMaterial ? getVisibleMaterialTags(item) : [];
    return [
        ...properties.map(property => ({
            title: property.name || "Proprietà",
            meta: formatDiscordPropertyCharges(property.charges),
            description: property.description || "",
            tone: isNegativeItemProperty(property) ? "negative" : isGenialItemProperty(property) ? "arcane" : "default"
        })),
        ...materialTags.map(tag => ({
            title: tag.name || "Materiale",
            description: tag.description || "",
            tone: "material"
        })),
        item.notes ? {
            title: "Note della campagna",
            description: String(item.notes).trim(),
            tone: "note"
        } : null
    ].filter(section => section && (section.title || section.meta || section.description));
}

function formatDiscordPropertyCharges(value) {
    const charges = String(value || "").trim();
    if (!charges) return "";
    const amount = Number(charges);
    if (!Number.isFinite(amount)) return charges;
    return `${charges} ${amount === 1 ? "carica" : "cariche"}`;
}
function renderItemInlineEditor(item, creating = false) {
    const imagePath = String(item.image || "").trim();
    const imageAdjust = normalizeItemImageAdjust(item.imageAdjust);
    const preview = imagePath
        ? `<img src="${escapeHtml(resolveImageUrl(imagePath))}" alt="" loading="lazy" decoding="async" ${renderItemAdjustedImageAttributes(imageAdjust)}>`
        : '<span class="item-inline-editor-preview-empty"><i class="fas fa-image"></i>Nessuna immagine</span>';
    const fileName = getFileNameFromPath(imagePath);
    return `
        <div class="item-inline-editor" data-item-inline-editor${creating ? ' data-new-item' : ""}>
            <header class="item-inline-editor-header">
                <div class="item-inline-editor-heading">
                    <span>${creating ? "Catalogo" : "Modifica oggetto"}</span>
                    <strong>${escapeHtml(creating ? "Nuovo oggetto" : item.name || "Oggetto senza nome")}</strong>
                    ${creating ? "" : renderItemSyncBadge(item)}
                </div>
                <div class="item-inline-editor-actions">
                    <button type="button" class="item-card-edit-link item-card-edit-link--visible" data-item-ai="whole">Rivedi oggetto con AI</button>
                    <button type="button" class="item-card-edit-link item-card-edit-link--visible" data-item-ai="foundry">Azioni Foundry con AI</button>
                </div>
            </header>
            <details class="catalog-effect-icons" data-effect-icons hidden></details>
            <div class="item-inline-editor-layout">
                <aside class="item-inline-editor-media">
                    <button class="item-inline-editor-preview" type="button" data-item-image-dropzone>
                        <span data-item-image-preview>${preview}</span>
                        <span class="item-inline-editor-preview-action"><i class="fas fa-cloud-arrow-up"></i><b>Sostituisci immagine</b><small>Click oppure trascina qui</small></span>
                    </button>
                    <button type="button" class="item-card-edit-link item-card-edit-link--visible" data-item-ai="image"><i class="fas fa-palette" aria-hidden="true"></i>Genera immagine</button>
                    <small class="item-inline-editor-file-name" data-item-image-file-name>${escapeHtml(fileName || "Nessun file selezionato")}</small>
                    <input type="hidden" data-item-field="image" value="${escapeHtml(imagePath)}">
                    <details class="item-inline-image-adjust">
                        <summary>Regola inquadratura</summary>
                        ${renderItemImageAdjustControl("x", "X", imageAdjust.x, 0, 100, 1)}
                        ${renderItemImageAdjustControl("y", "Y", imageAdjust.y, 0, 100, 1)}
                        ${renderItemImageAdjustControl("size", "Zoom", imageAdjust.size, 0.75, 2.5, 0.01)}
                    </details>
                    <div class="item-inline-editor-checks">
                        ${renderItemEditCheck("Richiede sintonia", "attunement", item.attunement === true)}
                        ${renderItemEditCheck("Non identificato", "unidentified", item.unidentified === true)}
                        ${renderItemEditCheck("Visibile solo al DM", "hidden", item.hidden === true)}
                    </div>
                </aside>
                <div class="item-inline-editor-main">
                    <section class="item-inline-editor-section">
                        <div class="item-inline-editor-section-title">
                            <i class="fas fa-fingerprint" aria-hidden="true"></i>
                            <span><small>Catalogo</small><h4>Identità</h4></span>
                        </div>
                        <div class="item-inline-editor-grid">
                            ${renderItemEditInput("Nome", "name", item.name || "", "item-inline-editor-field--wide")}
                            ${renderItemClassificationEditor(item, creating)}
                            ${renderItemEditSelect("Cartella del catalogo", "categoryId", creating ? "" : getItemCatalogCategory(item).id, creating
                                ? [{ value: "", label: "Automatica in base al tipo" }, ...getItemCategoryOptions()]
                                : getItemCategoryOptions(item))}
                            <small class="item-editor-help" data-item-folder-hint>${creating ? "Scegli il tipo per vedere la cartella suggerita." : "La cartella organizza il catalogo e viene sincronizzata in Foundry."}</small>
                            ${renderItemEditSelect("Rarità", "rarity", normalizeItemRarityLabel(item.rarity), getItemRarityOptions(item.rarity))}
                            ${renderItemEditInput("Provenienza / portatore", "owner", item.owner || "")}
                            ${renderItemCostEditor(item)}
                            ${renderItemEditInput("Peso", "weight", item.weight ?? "")}
                        </div>
                    </section>
                    ${creating ? '<div data-item-guided-mechanics hidden></div>' : ""}
                    <section class="item-inline-editor-section">
                        <div class="item-inline-editor-section-title">
                            <i class="fas fa-feather-pointed" aria-hidden="true"></i>
                            <span><small>Presentazione</small><h4>Descrizione</h4></span>
                        </div>
                        <div class="item-inline-editor-grid">
                            ${renderItemEditArea("Descrizione identificata", "summary", item.summary || "", "item-inline-editor-field--wide", 4)}
                            ${renderItemEditInput("Nome non identificato", "unidentifiedName", item.unidentifiedName || "", "item-inline-editor-field--wide")}
                            ${renderItemEditArea("Descrizione non identificata", "unidentifiedDescription", item.unidentifiedDescription || "", "item-inline-editor-field--wide", 4)}
                            ${renderItemEditArea("Note della campagna", "notes", item.notes || "", "item-inline-editor-field--wide", 4)}
                        </div>
                    </section>
                    <section class="item-inline-editor-section">
                        <div class="item-inline-editor-section-head">
                            <div class="item-inline-editor-section-title">
                                <i class="fas fa-wand-sparkles" aria-hidden="true"></i>
                                <span><small>Effetti leggibili</small><h4>Proprietà</h4></span>
                            </div>
                            <button class="item-card-edit-link item-card-edit-link--visible" type="button" data-item-edit-action="add-property">
                                <i class="fas fa-plus" aria-hidden="true"></i><span>Aggiungi proprietà</span>
                            </button>
                        </div>
                        <div class="item-inline-editor-list" data-item-properties-list>
                            ${renderItemPropertyEditors(item.properties)}
                        </div>
                    </section>
                    <section class="item-inline-editor-section">
                        <div class="item-inline-editor-section-head">
                            <div class="item-inline-editor-section-title">
                                <i class="fas fa-cubes-stacked" aria-hidden="true"></i>
                                <span><small>Classificazione</small><h4>Tag e materiali</h4></span>
                            </div>
                            <button class="item-card-edit-link item-card-edit-link--visible" type="button" data-item-edit-action="add-material-tag">
                                <i class="fas fa-plus" aria-hidden="true"></i><span>Aggiungi tag</span>
                            </button>
                        </div>
                        <div class="item-inline-editor-list" data-item-material-tags-list>
                            ${renderItemMaterialTagEditors(item.materialTags || item.tags)}
                        </div>
                    </section>
                    <details class="item-inline-editor-section item-inline-editor-advanced item-inline-editor-foundry">
                        <summary>
                            <span><i class="fas fa-gears" aria-hidden="true"></i><b>Opzioni avanzate Foundry</b><small>Identità tecnica, meccaniche ed effetti</small></span>
                            <i class="fas fa-chevron-down" aria-hidden="true"></i>
                        </summary>
                        <div class="item-foundry-intro">
                            <i class="fas fa-wand-magic-sparkles"></i>
                            <span>Questi dati descrivono il documento condiviso. Aprili soltanto quando serve intervenire sulla struttura Foundry.</span>
                        </div>
                        <div class="item-inline-editor-grid">
                            ${renderItemEditInput("ID stabile", "id", getItemId(item), "", creating || item?.sync?.managed === true)}
                            ${renderItemEditInput("Stato tecnico", "status", item.status || "")}
                            ${creating ? "" : renderItemEditSelect("Tipo documento", "foundryType", getItemFoundryType(item), getFoundryTypeOptions(getItemFoundryType(item)))}
                            ${renderItemEditJsonObject("Dati meccanici", "foundrySystem", getItemFoundrySystem(item), "item-inline-editor-field--wide item-foundry-json", 12)}
                            ${renderItemEditJsonObject("Effetti attivi", "foundryEffects", getItemFoundryEffects(item), "item-inline-editor-field--wide item-foundry-json", 8)}
                            ${renderItemEditJson("Nomi riconosciuti in Foundry", "foundryNames", item.foundryNames || [], "item-inline-editor-field--wide")}
                            ${renderItemEditJson("Alias", "aliases", item.aliases || [], "item-inline-editor-field--wide")}
                        </div>
                    </details>
                </div>
            </div>
            <footer class="catalog-editor-savebar">
                <p role="status" data-item-editor-status></p>
                <button class="item-card-edit-link item-card-edit-link--visible" type="button" data-item-edit-action="cancel">Annulla</button>
                <button class="item-card-edit-link item-card-edit-link--visible" type="button" data-item-edit-action="save">${creating ? "Crea oggetto" : "Salva modifiche"}</button>
            </footer>
        </div>
    `;
}
function renderItemImageAdjustControl(key, label, value, min, max, step) {
    return `
        <label class="item-inline-image-adjust-control">
            <span>${escapeHtml(label)}</span>
            <input type="range" min="${escapeHtml(min)}" max="${escapeHtml(max)}" step="${escapeHtml(step)}" value="${escapeHtml(value)}" data-item-image-adjust="${escapeHtml(key)}">
        </label>
    `;
}

function renderItemClassificationEditor(item, creating = false) {
    const classification = creating ? {} : normalizeItemClassification(item);
    const familyOptions = ITEM_FAMILIES.map(entry => ({ value: entry.value, label: entry.label }));
    if (creating) familyOptions.unshift({ value: "", label: "Scegli il tipo di oggetto" });
    const subtypeOptions = getClassificationSubtypeOptions(classification.family, classification.subtype);
    return `
        <div class="item-classification-editor item-inline-editor-field--wide" data-item-classification-editor>
            <div class="item-classification-editor__heading">
                <span><i class="fas fa-sitemap" aria-hidden="true"></i><b>${creating ? "Tipo e regole di gioco" : "Classificazione meccanica"}</b></span>
                <small data-item-foundry-type-hint>Il tipo determina il documento creato in Foundry.</small>
            </div>
            <div class="item-classification-editor__grid">
                ${renderItemClassificationSelect("Tipo di oggetto", "family", classification.family || "", familyOptions)}
                ${renderItemClassificationSelect("Sottotipo", "subtype", classification.subtype || "", subtypeOptions, true)}
                ${creating ? "" : `<label class="item-inline-editor-field">
                    <span>Oggetto base <small>(opzionale)</small></span>
                    <input data-item-classification="baseItem" value="${escapeHtml(classification.baseItem || "")}" placeholder="Es. longsword, halfplate, shield">
                </label>`}
            </div>
        </div>
    `;
}

function renderItemClassificationSelect(label, field, selectedValue, options, allowEmpty = false) {
    const values = Array.isArray(options) ? options : [];
    return `
        <label class="item-inline-editor-field">
            <span>${escapeHtml(label)}</span>
            <select data-item-classification="${escapeHtml(field)}">
                ${allowEmpty ? `<option value="" ${selectedValue ? "" : "selected"}>Non specificato</option>` : ""}
                ${values.map(option => `<option value="${escapeHtml(option.value)}" ${option.value === selectedValue ? "selected" : ""}>${escapeHtml(option.label)}</option>`).join("")}
            </select>
        </label>
    `;
}

function getClassificationSubtypeOptions(family, currentValue = "") {
    const options = getItemSubtypeOptions(family);
    const current = String(currentValue || "").trim();
    if (current && !options.some(entry => entry.value === current)) {
        options.push({ value: current, label: `Personalizzato: ${current}` });
    }
    return options;
}

function getSuggestedItemFolder(family) {
    const names = ITEM_CREATION_FOLDERS[family] || [];
    const registry = currentItemCategoryRegistry;
    for (const name of names) {
        const category = window.CriptaItemCategories?.resolve?.(registry, slugify(name), name)
            || registry.categories?.find(entry => !entry.parentId && normalizeSearch(entry.name) === normalizeSearch(name));
        if (category && !category.parentId && !category.archived && !category.mergedInto) return category;
    }
    const availableName = names.find(name => !registry.categories?.some(category =>
        category.id === slugify(name) || normalizeSearch(category.name) === normalizeSearch(name)));
    return getItemCatalogCategory({ category: availableName || "Senza categoria" }, { categories: [] });
}

function renderGuidedItemMechanics(family) {
    const input = (label, key, attributes = "") => '<label class="item-inline-editor-field"><span>' + label
        + '</span><input data-item-mechanic="' + key + '" ' + attributes + '></label>';
    const select = (label, key, choices, empty) => '<label class="item-inline-editor-field"><span>' + label
        + '</span><select data-item-mechanic="' + key + '"><option value="">' + empty + '</option>'
        + Object.entries(choices).map(([value, name]) => '<option value="' + value + '">' + escapeHtml(name) + '</option>').join("")
        + '</select></label>';
    const fields = {
        weapon: () => [
            select("Modello di partenza", "starter", Object.fromEntries(Object.entries(WEAPON_STARTERS).map(([key, value]) => [key, value.label])), "Arma personalizzata"),
            input("Dadi di danno", "dice", 'placeholder="Es. 1d8" maxlength="8"'),
            select("Tipo di danno", "damage", ITEM_DAMAGE_TYPES, "Seleziona il danno"),
            input("Gittata normale (ft)", "range", 'type="number" min="0" max="9999"'),
            input("Gittata lunga (ft)", "longRange", 'type="number" min="0" max="9999"')
        ].join(""),
        armor: () => input("CA base / bonus scudo", "armor", 'type="number" min="0" max="99"'),
        consumable: () => input("Utilizzi massimi", "uses", 'type="number" min="1" max="999" value="1"')
    }[family];
    return fields ? '<section class="item-inline-editor-section"><div class="item-inline-editor-section-title">'
        + '<i class="fas fa-dice-d20" aria-hidden="true"></i><span><small>D&amp;D 5e</small><h4>Meccaniche</h4></span></div>'
        + '<div class="item-inline-editor-grid">' + fields() + '</div></section>' : "";
}

function bindItemClassificationEditor(editor) {
    const form = editor.closest("[data-item-inline-editor]");
    const creating = form.hasAttribute("data-new-item");
    const family = editor.querySelector('[data-item-classification="family"]');
    const subtype = editor.querySelector('[data-item-classification="subtype"]');
    const foundryType = form.querySelector('[data-item-field="foundryType"]');
    const mechanics = form.querySelector("[data-item-guided-mechanics]");
    const folder = form.querySelector('[data-item-field="categoryId"]');
    const folderHint = form.querySelector("[data-item-folder-hint]");
    const typeHint = editor.querySelector("[data-item-foundry-type-hint]");
    const updateFolder = () => {
        const suggested = getSuggestedItemFolder(family.value);
        folder.options[0].textContent = family.value ? "Automatica · " + suggested.name : "Automatica in base al tipo";
        folderHint.textContent = folder.value
            ? "Cartella scelta: " + folder.selectedOptions[0].textContent + ". La scelta resta se cambi tipo."
            : family.value ? "Cartella in catalogo e in Foundry: " + suggested.name + "." : "Scegli il tipo per vedere la cartella suggerita.";
    };
    const readMechanic = key => mechanics?.querySelector('[data-item-mechanic="' + key + '"]');
    const updateSubtype = () => {
        const starter = readMechanic("starter");
        if (starter?.value && WEAPON_STARTERS[starter.value]?.subtype !== subtype.value) starter.value = "";
        const uses = readMechanic("uses");
        if (uses) {
            uses.disabled = subtype.value === "ammo";
            uses.closest("label").hidden = uses.disabled;
        }
    };
    family.addEventListener("change", () => {
        const options = getClassificationSubtypeOptions(family.value);
        subtype.innerHTML = '<option value="">Non specificato</option>'
            + options.map(option => '<option value="' + escapeHtml(option.value) + '">' + escapeHtml(option.label) + '</option>').join("");
        subtype.value = creating ? ITEM_CREATION_SUBTYPES[family.value] || "" : "";
        subtype.disabled = creating && (!options.length || family.value === "material");
        if (foundryType?.dataset.itemFoundryTypeEdited !== "true" && foundryType?.dataset.followClassification === "true") {
            foundryType.value = foundryTypeForClassification({ family: family.value });
        }
        if (!creating) return;
        typeHint.textContent = family.value ? "In Foundry: " + foundryTypeForClassification({ family: family.value }) + "." : "Il tipo determina il documento creato in Foundry.";
        updateFolder();
        mechanics.innerHTML = renderGuidedItemMechanics(family.value);
        mechanics.hidden = !mechanics.innerHTML;
        updateSubtype();
        readMechanic("starter")?.addEventListener("change", event => {
            const starter = WEAPON_STARTERS[event.target.value];
            if (!starter) return;
            subtype.value = starter.subtype;
            readMechanic("dice").value = starter.dice;
            readMechanic("damage").value = starter.damage;
            readMechanic("range").value = starter.range?.[0] || "";
            readMechanic("longRange").value = starter.range?.[1] || "";
        });
    });
    if (creating) {
        subtype.disabled = true;
        subtype.addEventListener("change", updateSubtype);
        folder.addEventListener("change", updateFolder);
    }
}
function renderItemEditInput(label, field, value, extraClass = "", readOnly = false) {
    return `
        <label class="item-inline-editor-field ${extraClass}">
            <span>${escapeHtml(label)}</span>
            <input data-item-field="${escapeHtml(field)}" value="${escapeHtml(value)}" ${readOnly ? "readonly aria-readonly=\"true\"" : ""}>
        </label>
    `;
}

function renderItemEditArea(label, field, value, extraClass = "", rows = 3) {
    return `
        <div class="item-inline-editor-field ${extraClass}">
            <label><span>${escapeHtml(label)}</span>
                <textarea data-item-field="${escapeHtml(field)}" rows="${escapeHtml(rows)}">${escapeHtml(value)}</textarea>
            </label>
            <button type="button" class="item-ai-refine" data-item-ai="${escapeHtml(field)}">${field === "notes" ? "Migliora testo con AI" : "Scrivi o migliora con AI"}</button>
        </div>
    `;
}

function renderItemEditJson(label, field, value, extraClass = "") {
    return `
        <label class="item-inline-editor-field ${extraClass}">
            <span>${escapeHtml(label)}</span>
            <textarea data-item-json-field="${escapeHtml(field)}" rows="5" spellcheck="false">${escapeHtml(JSON.stringify(Array.isArray(value) ? value : [], null, 2))}</textarea>
        </label>
    `;
}

function renderItemEditJsonObject(label, field, value, extraClass = "", rows = 8) {
    return `
        <label class="item-inline-editor-field ${extraClass}">
            <span>${escapeHtml(label)}</span>
            <textarea data-item-foundry-json="${escapeHtml(field)}" rows="${escapeHtml(rows)}" spellcheck="false">${escapeHtml(JSON.stringify(value ?? {}, null, 2))}</textarea>
        </label>
    `;
}

function renderItemSyncBadge(item) {
    if (item?.sync?.pendingFoundry) return '<span class="item-sync-badge item-sync-badge--pending"><i class="fas fa-clock"></i> In attesa di Foundry</span>';
    if (item?.sync?.managed) return '<span class="item-sync-badge item-sync-badge--linked"><i class="fas fa-link"></i> Collegato</span>';
    return '<span class="item-sync-badge"><i class="fas fa-plus"></i> Verrà collegato al salvataggio</span>';
}

function getItemFoundryType(item) {
    return String(item?.foundry?.document?.type || item?.foundryType || foundryTypeForClassification(normalizeItemClassification(item || {})) || mapSiteTypeToFoundry(item?.type));
}

function getFoundryTypeOptions(current = "") {
    return [...new Set(["equipment", "weapon", "consumable", "tool", "loot", "container", String(current || "")].filter(Boolean))];
}

function mapSiteTypeToFoundry(value) {
    const type = String(value || "").toLowerCase();
    if (type.includes("arma")) return "weapon";
    if (type.includes("pozione") || type.includes("pergamena") || type.includes("consum")) return "consumable";
    if (type.includes("strument")) return "tool";
    if (type.includes("bottino")) return "loot";
    if (type.includes("conten")) return "container";
    return "equipment";
}

function getItemFoundrySystem(item) {
    const existing = item?.foundry?.document?.system;
    if (existing && typeof existing === "object" && !Array.isArray(existing)) return existing;
    return buildInitialFoundrySystem(item);
}

function getItemFoundryEffects(item) {
    return Array.isArray(item?.foundry?.document?.effects) ? item.foundry.document.effects : [];
}

function buildInitialFoundrySystem(item) {
    const description = buildFoundryItemDescription(item);
    return {
        description: { value: description, unidentified: renderCatalogItemText(item?.unidentifiedDescription, {inlineWhenSimple: true}), chat: "" },
        quantity: 1,
        rarity: mapSiteRarityToFoundry(item?.rarity),
        identified: item?.unidentified !== true,
        attunement: item?.attunement === true ? "required" : "",
        attuned: false
    };
}

function mapSiteRarityToFoundry(value) {
    const key = normalizeSearch(value).replace(/\s+/g, "");
    return ({ comune: "common", noncomune: "uncommon", raro: "rare", moltoraro: "veryRare", epico: "veryRare", leggendario: "legendary", artefatto: "artifact" })[key] || "";
}
function renderItemEditSelect(label, field, selectedValue, options) {
    return `
        <label class="item-inline-editor-field">
            <span>${escapeHtml(label)}</span>
            <select data-item-field="${escapeHtml(field)}">
                ${(Array.isArray(options) ? options : []).map(option => {
                    const value = option && typeof option === "object" ? String(option.value || "") : String(option || "");
                    const optionLabel = option && typeof option === "object" ? String(option.label || value) : value;
                    return `<option value="${escapeHtml(value)}" ${value === selectedValue ? "selected" : ""}>${escapeHtml(optionLabel)}</option>`;
                }).join("")}
            </select>
        </label>
    `;
}

function renderItemEditCheck(label, field, checked) {
    return `
        <label class="item-inline-editor-check">
            <input type="checkbox" data-item-field="${escapeHtml(field)}" ${checked ? "checked" : ""}>
            <span>${escapeHtml(label)}</span>
        </label>
    `;
}

function renderItemPropertyEditors(properties) {
    const normalized = normalizeItemProperties(properties);
    if (!normalized.length) return '<p class="item-inline-editor-empty">Nessuna proprieta registrata.</p>';
    return normalized.map(renderItemPropertyEditor).join("");
}

function renderItemPropertyEditor(property = {}) {
    return `
        <article class="item-inline-editor-row" data-item-property-row>
            <div class="item-inline-editor-row-grid catalog-property-writing">
                ${renderInlineRowInput("Nome", "name", property.name || "")}
                ${renderInlineRowInput("Cariche o condizione", "charges", property.charges || "")}
                ${renderInlineRowArea("Descrizione", "description", property.description || "", "item-inline-editor-field--wide", 5)}
            </div>
            <div class="catalog-property-tools">
                ${renderInlineRowCheck("Geniale", "genial", property.genial === true)}
                ${renderInlineRowCheck("Negativa", "negative", property.negative === true)}
                ${renderInlineRowCheck("Solo DM", "hidden", property.hidden === true)}
                <button type="button" class="item-ai-refine" data-item-ai="description">Migliora testo con AI</button>
                <button class="item-card-edit-link item-card-edit-link--visible" type="button" data-item-edit-action="remove-row">
                    <span>Rimuovi</span>
                </button>
            </div>
            <div class="item-property-order"></div>
        </article>
    `;
}

function renderItemMaterialTagEditors(tags) {
    const normalized = normalizeMaterialTags(tags);
    if (!normalized.length) return '<p class="item-inline-editor-empty">Nessun tag materiale registrato.</p>';
    return normalized.map(renderItemMaterialTagEditor).join("");
}

function renderItemMaterialTagEditor(tag = {}) {
    const suggestions = currentMaterialTagSuggestions
        .filter(option => normalizeSearch(option.name) !== normalizeSearch(tag.name))
        .slice(0, 80);
    const suggestionSelect = suggestions.length ? `
        <label class="item-inline-editor-field item-inline-editor-field--wide">
            <span>Usa tag esistente</span>
            <select data-material-tag-template>
                <option value="">Scegli un tag...</option>
                ${suggestions.map(option => `<option value="${escapeHtml(option.name)}">${escapeHtml(option.name)}</option>`).join("")}
            </select>
        </label>
    ` : "";
    return `
        <article class="item-inline-editor-row" data-item-material-tag-row>
            <div class="item-inline-editor-row-grid">
                ${suggestionSelect}
                ${renderInlineRowInput("Nome", "name", tag.name || "")}
                ${renderInlineRowArea("Descrizione", "description", tag.description || "", "item-inline-editor-field--wide", 4)}
            </div>
            <div class="item-inline-editor-row-actions">
                ${renderInlineRowCheck("Nascosto", "hidden", tag.hidden === true)}
                <button class="item-card-edit-link item-card-edit-link--visible" type="button" data-item-edit-action="remove-row">
                    <span>Rimuovi</span>
                </button>
            </div>
        </article>
    `;
}

function renderInlineRowCheck(label, field, checked) {
    return `
        <label class="item-inline-editor-check">
            <input type="checkbox" data-row-field="${escapeHtml(field)}" ${checked ? "checked" : ""}>
            <span>${escapeHtml(label)}</span>
        </label>
    `;
}

function renderInlineRowInput(label, field, value, extraClass = "") {
    return `
        <label class="item-inline-editor-field ${extraClass}">
            <span>${escapeHtml(label)}</span>
            <input data-row-field="${escapeHtml(field)}" value="${escapeHtml(value)}">
        </label>
    `;
}

function renderInlineRowArea(label, field, value, extraClass = "", rows = 3) {
    return `
        <label class="item-inline-editor-field ${extraClass}">
            <span>${escapeHtml(label)}</span>
            <textarea data-row-field="${escapeHtml(field)}" rows="${escapeHtml(rows)}">${escapeHtml(value)}</textarea>
        </label>
    `;
}

function getItemTypeOptions(currentValue = "") {
    const values = [...ITEM_TYPES.map(entry => entry.value), String(currentValue || "").trim()]
        .filter(Boolean);
    return [...new Set(values)];
}

function getItemRarityOptions(currentValue = "") {
    const values = [...ITEM_RARITIES.map(entry => entry.value), normalizeItemRarityLabel(currentValue)]
        .filter(Boolean);
    return [...new Set(values)];
}

function normalizeItemRarityLabel(value) {
    const label = String(value || "").trim();
    if (!label) return "Sconosciuta";
    return label.toLowerCase() === "epico" ? "Molto raro" : label;
}

function bindItemInlineEditor(grid, state, count) {
    grid.querySelectorAll('[data-item-field="foundryType"]').forEach(field => {
        const family = field.closest("[data-item-inline-editor]")?.querySelector('[data-item-classification="family"]')?.value;
        field.dataset.followClassification = String(field.value === foundryTypeForClassification({ family }));
        field.addEventListener("change", () => {
            field.dataset.itemFoundryTypeEdited = "true";
        });
    });
    grid.querySelectorAll("[data-item-classification-editor]").forEach(bindItemClassificationEditor);
    grid.querySelectorAll("[data-item-edit]").forEach(button => {
        button.addEventListener("click", event => {
            event.preventDefault();
            event.stopPropagation();
            if (state.itemSaving) return;
            const id = button.dataset.itemEdit || "";
            const item = state.items.find(entry => getItemId(entry) === id);
            if (!item) return;
            state.creatingItem = false;
            state.editingItemId = id;
            state.itemDraft = structuredCloneSafe(item);
            updateItemsView(state.items, state, grid, count);
            grid.querySelector(`#${CSS.escape(id)}`)?.scrollIntoView({ block: "center" });
        });
    });

    grid.querySelectorAll("[data-item-edit-action]").forEach(button => {
        button.addEventListener("click", event => {
            event.preventDefault();
            event.stopPropagation();
            const action = button.dataset.itemEditAction;
            if (action === "cancel") {
                if (state.itemSaving) return;
                state.creatingItem = false;
                state.editingItemId = "";
                state.itemDraft = null;
                updateItemsView(state.items, state, grid, count);
                return;
            }
            if (action === "add-property") {
                const list = button.closest("[data-item-inline-editor]")?.querySelector("[data-item-properties-list]");
                appendInlineEditorRow(list, renderItemPropertyEditor({}));
                return;
            }
            if (action === "add-material-tag") {
                const list = button.closest("[data-item-inline-editor]")?.querySelector("[data-item-material-tags-list]");
                appendInlineEditorRow(list, renderItemMaterialTagEditor({}));
                return;
            }
            if (action === "remove-row") {
                const list = button.closest("[data-item-properties-list]");
                button.closest("[data-item-property-row], [data-item-material-tag-row]")?.remove();
                refreshCatalogPropertyOrder(list);
                return;
            }
            if (action === "save") {
                saveInlineItemEdit(button.closest("[data-item-inline-editor]"), state, grid, count);
            }
        });
    });

    grid.querySelectorAll("[data-material-tag-template]").forEach(select => {
        select.addEventListener("change", () => {
            applyMaterialTagSuggestion(select);
        });
    });

    grid.querySelectorAll("[data-item-image-adjust]").forEach(input => {
        input.addEventListener("input", () => updateItemImageAdjustPreview(input));
        input.addEventListener("change", () => updateItemImageAdjustPreview(input));
    });

    grid.querySelectorAll("[data-item-inline-editor]").forEach(form => {
        const effectIcons = form.querySelector('[data-effect-icons]');
        const effectsField = form.querySelector('[data-item-foundry-json="foundryEffects"]');
        const readEffects = () => parseItemFoundryJson(form, 'foundryEffects', 'Effetti attivi', []);
        renderCatalogEffectIcons(effectIcons, readEffects());
        effectsField.addEventListener('input', () => {
            try { renderCatalogEffectIcons(effectIcons, readEffects()); }
            catch { effectIcons.hidden = true; }
        });
        const layout = form.querySelector('.item-inline-editor-layout');
        const sectionOf = field => form.querySelector(field).closest('.item-inline-editor-section');
        const tags = document.createElement('details');
        tags.className = 'catalog-editor-tags';
        tags.innerHTML = '<summary>Tag e materiali</summary>';
        tags.open = Boolean(form.querySelector('[data-item-material-tag-row]')) || form.querySelector('[data-item-classification="family"]')?.value === 'material';
        tags.append(sectionOf('[data-item-material-tags-list]'));
        mountCatalogEditorTabs(form, layout, [
            ['identity', 'Scheda', [layout]],
            ['texts', 'Descrizioni', [sectionOf('[data-item-field="summary"]')]],
            ['properties', 'Proprietà', [sectionOf('[data-item-properties-list]'), tags]],
            ['foundry', 'Foundry', [form.querySelector('.item-inline-editor-foundry')]]
        ]);
        form.querySelector('.item-inline-editor-foundry').open = true;
        form.addEventListener('input', event => {
            if (event.target.matches('input, select, textarea') && !state.itemSaving) setItemEditorStatus(form, 'Modifiche da salvare.');
        });
        enhanceCatalogTextFields(form);
        refreshCatalogPropertyOrder(form.querySelector('[data-item-properties-list]'));
        form.addEventListener("click", async event => {
            const move = event.target.closest('[data-property-move]');
            if (move && !state.itemSaving) {
                const change = moveCatalogProperty(move);
                if (change) setItemEditorStatus(form, 'Proprietà spostata in posizione ' + (change.to + 1) + '.');
                return;
            }
            const button = event.target.closest("[data-item-ai]");
            if (!button || state.itemSaving) return;
            const item = state.itemDraft;
            try {
                const { openItemAiEditor } = await import("../shared/item-ai-editor.mjs?v=20261217-astra");
                await openItemAiEditor({button, form, item, token: readItemsAuthToken(), campaignId: getItemsCampaignId(),
                    resolveImage: resolveImageUrl, isCurrent: () => item === state.itemDraft,
                    readEffects, writeEffects: effects => {
                        effectsField.value = JSON.stringify(effects, null, 2);
                        effectsField.dispatchEvent(new Event('input', {bubbles:true}));
                        setItemEditorStatus(form, 'Icona aggiunta alla bozza. Salva per sincronizzarla con Foundry.');
                    },
                    readFoundry: () => {
                        const classification = collectItemClassification(form, normalizeItemClassification(item));
                        const system = parseItemFoundryJson(form, 'foundrySystem', 'Dati meccanici', {});
                        if (!system || typeof system !== 'object' || Array.isArray(system)) throw new Error('Dati meccanici: serve un oggetto JSON.');
                        if (classification.family === 'weapon') {
                            if (classification.baseItem) system.type = {...system.type, value:classification.subtype, baseItem:classification.baseItem};
                            if (form.querySelector('[data-item-mechanic="dice"]')?.value && form.querySelector('[data-item-mechanic="damage"]')?.value) {
                                applyGuidedItemMechanics(form, classification, system);
                            }
                        }
                        const guidedUses = form.querySelector('[data-item-mechanic="uses"]:enabled')?.value;
                        if (guidedUses) system.uses = {...system.uses, max:guidedUses};
                        const effects = readEffects();
                        return {type:classification.family && getEditedFoundryType(form, item, classification), subtype:classification.subtype, system, effects};
                    },
                    writeFoundry: ({system, effects}, profileChanged) => {
                        if (profileChanged) {
                            form.querySelector('[data-item-classification="subtype"]').value = system.type.value;
                            const baseItem = form.querySelector('[data-item-classification="baseItem"]');
                            if (baseItem) baseItem.value = system.type.baseItem;
                            const starter = form.querySelector('[data-item-mechanic="starter"]');
                            if (starter) {
                                starter.value = system.type.baseItem;
                                const base = system.damage.base;
                                const values = {dice:base.number + 'd' + base.denomination, damage:base.types[0],
                                    range:system.range?.value, longRange:system.range?.long};
                                for (const [key, value] of Object.entries(values)) {
                                    const field = form.querySelector('[data-item-mechanic="' + key + '"]');
                                    if (value != null && !field.value) field.value = value;
                                }
                            }
                        }
                        const field = form.querySelector('[data-item-foundry-json="foundrySystem"]');
                        field.value = JSON.stringify(system, null, 2);
                        const addedEffects = effects.length > effectIcons.querySelectorAll('button').length;
                        effectsField.value = JSON.stringify(effects, null, 2);
                        renderCatalogEffectIcons(effectIcons, effects, {expand:addedEffects});
                        field.dispatchEvent(new Event('input', {bubbles:true}));
                        setItemEditorStatus(form, 'Azioni aggiunte alla bozza. Salva per sincronizzarle con Foundry.');
                    },
                    appendProperties: properties => {
                        const list = form.querySelector('[data-item-properties-list]');
                        for (const property of properties) appendInlineEditorRow(list, renderItemPropertyEditor(property), false);
                        setItemEditorStatus(form, 'Nuove proprietà aggiunte alla bozza. Salva le modifiche per confermare.');
                    },
                    applyImage: path => applyInlineImagePath(path, form, item)});
            } catch (error) { setItemEditorStatus(form, error.message, true); }
        });
    });
    grid.querySelectorAll("[data-item-image-dropzone]").forEach((dropzone) => {
        bindItemImageDropzone(dropzone, state);
    });
}

function appendInlineEditorRow(list, html, focus = true) {
    if (!list) return;
    list.querySelector(".item-inline-editor-empty")?.remove();
    list.insertAdjacentHTML("beforeend", html);
    bindInlineRowRemoveAction(list.lastElementChild);
    enhanceCatalogTextFields(list.lastElementChild);
    refreshCatalogPropertyOrder(list, new Set([list.querySelectorAll('[data-item-property-row]').length - 1]));
    if (focus) list.lastElementChild?.querySelector('[data-row-field="name"]')?.focus();
}

function bindInlineRowRemoveAction(row) {
    row?.querySelectorAll('[data-item-edit-action="remove-row"]').forEach(button => {
        button.addEventListener("click", event => {
            event.preventDefault();
            event.stopPropagation();
            const list = row.parentElement;
            button.closest("[data-item-property-row], [data-item-material-tag-row]")?.remove();
            refreshCatalogPropertyOrder(list);
        });
    });
    row?.querySelector("[data-material-tag-template]")?.addEventListener("change", event => {
        applyMaterialTagSuggestion(event.currentTarget);
    });
}

function updateItemImageAdjustPreview(input) {
    const form = input.closest("[data-item-inline-editor]");
    if (!form) return;
    const adjust = readItemImageAdjust(form);
    const previewImage = form.querySelector("[data-item-image-preview] img");
    if (previewImage) {
        setItemAdjustedImageDataset(previewImage, adjust);
        applyItemAdjustedImageLayout(previewImage);
    }
}

function applyMaterialTagSuggestion(select) {
    const name = String(select?.value || "").trim();
    if (!name) return;
    const suggestion = currentMaterialTagSuggestions.find(tag => normalizeSearch(tag.name) === normalizeSearch(name));
    if (!suggestion) return;
    const row = select.closest("[data-item-material-tag-row]");
    const nameInput = row?.querySelector('[data-row-field="name"]');
    const descriptionInput = row?.querySelector('[data-row-field="description"]');
    if (nameInput) nameInput.value = suggestion.name || "";
    if (descriptionInput) descriptionInput.value = suggestion.description || "";
}

function bindItemImageDropzone(dropzone, state) {
    if (!dropzone) return;
    const form = dropzone.closest("[data-item-inline-editor]");
    const pickFile = () => {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = "image/*";
        input.addEventListener("change", () => {
            const file = input.files?.[0];
            if (file) applyItemImageFile(file, form, state);
        }, { once: true });
        input.click();
    };
    dropzone.addEventListener("click", (event) => {
        event.preventDefault();
        pickFile();
    });
    dropzone.addEventListener("dragover", (event) => {
        event.preventDefault();
        dropzone.classList.add("is-dragging");
    });
    dropzone.addEventListener("dragleave", (event) => {
        if (dropzone.contains(event.relatedTarget)) return;
        dropzone.classList.remove("is-dragging");
    });
    dropzone.addEventListener("drop", (event) => {
        event.preventDefault();
        dropzone.classList.remove("is-dragging");
        const file = Array.from(event.dataTransfer?.files || []).find((entry) => entry.type?.startsWith("image/"));
        if (file) applyItemImageFile(file, form, state);
    });
}

async function applyItemImageFile(file, form, state) {
    if (!file || !form || !state.itemDraft) return;
    const item = state.itemDraft;
    try {
        setItemEditorStatus(form, "Caricamento immagine...");
        const path = await uploadItemImageFile(file, item);
        if (item === state.itemDraft && form.isConnected) applyInlineImagePath(path, form, item);
    } catch (error) {
        console.error("Upload immagine oggetto fallito:", error);
        setItemEditorStatus(form, `Upload fallito: ${error?.message || error}`, true);
    }
}

function applyInlineImagePath(path, form, item) {
    item.image = path;
    const field = form.querySelector('[data-item-field="image"]');
    const preview = form.querySelector("[data-item-image-preview]");
    const fileName = form.querySelector("[data-item-image-file-name]");
    if (field) field.value = path;
    if (preview) {
        preview.innerHTML = `<img src="${escapeHtml(resolveImageUrl(path))}" alt="" ${renderItemAdjustedImageAttributes(readItemImageAdjust(form))}>`;
        initItemAdjustedImages(preview);
    }
    if (fileName) fileName.textContent = getFileNameFromPath(path);
    setItemEditorStatus(form, "Immagine caricata. Salva l'oggetto per confermare.");
}

async function uploadItemImageFile(file, item) {
    const fileName = buildItemImageFileName(file, item);
    const payload = await window.CriptaMedia.uploadImageFile(file, {
        folder: "items",
        fileName,
        token: readItemsAuthToken(),
        quality: 0.96,
        authError: "Login richiesto per caricare immagini."
    });
    if (payload.etag) item.imageEtag = payload.etag;
    return payload.path;
}

function buildItemImageFileName(file, item) {
    const originalName = String(file?.name || "").replace(/\.[^.]+$/, "");
    const base = slugify(item?.id || item?.name || originalName || "oggetto");
    return `${base || "oggetto"}.webp`;
}

function getFileNameFromPath(path) {
    return String(path || "").split(/[\\/]/).pop() || "";
}

async function saveInlineItemEdit(form, state, grid, count) {
    if (!form || !state.itemDraft || state.itemSaving) return;
    const save = form.querySelector('[data-item-edit-action="save"]');
    if (save?.disabled) return;
    const token = readItemsAuthToken();
    if (!token) {
        setItemEditorStatus(form, "Login richiesto: accedi come DM prima di salvare.", true);
        return;
    }

    let draft;
    try {
        draft = collectItemDraft(form, state.itemDraft);
    } catch (error) {
        setItemEditorStatus(form, error?.message || "Dati non validi.", true);
        return;
    }

    try {
        state.itemSaving = true;
        if (save) save.disabled = true;
        setItemEditorStatus(form, "Salvataggio online...");
        const loaded = await loadItemsDocumentForSave();
        const nextData = Array.isArray(loaded.data) ? loaded.data.slice() : [];
        const previousId = state.editingItemId;
        const nextId = getItemId(draft);
        let index = nextData.findIndex(item => getItemId(item) === previousId);
        if (index < 0) index = nextData.findIndex(item => getItemId(item) === nextId);
        if (index >= 0) nextData[index] = draft;
        else nextData.push(draft);

        const response = await fetch(withItemsCampaign(ITEMS_DATA_API_URL(), { force: true }), {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`
            },
            body: JSON.stringify({
                data: nextData,
                expectedVersion: loaded.source === "kv" ? (loaded.version ?? 0) : 0,
                campaignId: getItemsCampaignId()
            })
        });
        const payload = await response.json().catch(() => null);
        if (!response.ok || payload?.ok === false) throw new Error(payload?.error || `HTTP ${response.status}`);

        draft.sync = {
            ...(draft.sync || {}),
            managed: true,
            pendingFoundry: true,
            source: "site",
            siteRevision: Number(draft.sync?.siteRevision || 0) + 1
        };
        state.items = nextData;
        if (state.creatingItem) {
            state.categoryRegistry = withInferredItemCategories(state.categoryRegistry, state.items);
            currentItemCategoryRegistry = state.categoryRegistry;
            renderItemCategoryFilters(document.getElementById("items-category-filters"), state);
        }
        state.loadedVersion = payload?.version ?? loaded.version ?? state.loadedVersion;
        state.creatingItem = false;
        state.editingItemId = "";
        state.itemDraft = null;
        updateItemsView(state.items, state, grid, count);
        const nextCard = grid.querySelector(`#${CSS.escape(nextId)}`);
        if (nextCard) {
            nextCard.open = true;
            nextCard.scrollIntoView({ block: "center" });
        }
    } catch (error) {
        console.error("Salvataggio oggetto fallito:", error);
        setItemEditorStatus(form, `Salvataggio fallito: ${error?.message || error}`, true);
    } finally {
        state.itemSaving = false;
        if (save) save.disabled = false;
    }
}

function collectItemDraft(form, original) {
    const creating = form.hasAttribute("data-new-item");
    const draft = structuredCloneSafe(original || {});
    form.querySelectorAll("[data-item-field]").forEach(field => {
        const key = field.dataset.itemField;
        if (!key) return;
        const value = field.type === "checkbox" ? field.checked : field.value;
        setItemDraftField(draft, key, value);
    });
    const originalClassification = normalizeItemClassification(original || {});
    const classification = collectItemClassification(form, originalClassification);
    if (creating) {
        if (!draft.name) throw new Error("Inserisci il nome dell’oggetto.");
        if (!classification.family) throw new Error("Scegli il tipo di oggetto.");
    }
    const classificationChanged = itemClassificationFingerprint(classification) !== itemClassificationFingerprint(originalClassification);
    draft.classification = classification;
    if (classificationChanged || !String(draft.type || "").trim()) {
        draft.type = legacyTypeForClassification(classification);
        const classificationMeta = getItemClassificationMeta({ classification });
        if (classificationMeta.subtypeLabel) draft.subtype = classificationMeta.subtypeLabel;
        else delete draft.subtype;
    }
    const selectedCategory = creating && !draft.categoryId
        ? getSuggestedItemFolder(classification.family)
        : getItemCatalogCategory(draft, currentItemCategoryRegistry);
    draft.categoryId = selectedCategory.id;
    draft.category = selectedCategory.name;
    const costAmount = Math.max(0, Number(form.querySelector("[data-item-cost-amount]")?.value) || 0);
    const costCurrencyId = String(form.querySelector("[data-item-cost-currency]")?.value || "gp").trim().toLowerCase();
    if (costAmount > 0) {
        draft.cost = { components: [{ currencyId: costCurrencyId, amount: costAmount }] };
        if (costCurrencyId === "gp") draft.valueGold = costAmount;
        else delete draft.valueGold;
    } else {
        delete draft.cost;
        delete draft.valueGold;
    }
    form.querySelectorAll("[data-item-json-field]").forEach(field => {
        const key = field.dataset.itemJsonField;
        if (!key) return;
        const text = field.value.trim();
        try {
            draft[key] = text ? JSON.parse(text) : [];
        } catch (_) {
            throw new Error(`${key}: JSON non valido.`);
        }
    });
    draft.properties = collectItemPropertyRows(form);
    draft.materialTags = collectItemMaterialTagRows(form);
    draft.imageAdjust = readItemImageAdjust(form);
    const foundrySystem = parseItemFoundryJson(form, "foundrySystem", "Dati meccanici", {});
    const foundryEffects = parseItemFoundryJson(form, "foundryEffects", "Effetti attivi", []);
    if (!foundrySystem || typeof foundrySystem !== "object" || Array.isArray(foundrySystem)) throw new Error("Dati meccanici: serve un oggetto JSON.");
    const foundryFlags = structuredCloneSafe(original?.foundry?.document?.flags || {});
    foundryFlags["khuzoe-merchant"] = {
        ...(foundryFlags["khuzoe-merchant"] || {}),
        cost: draft.cost || null
    };
    if (draft.cost?.components?.length) {
        const price = draft.cost.components[0];
        const currency = window.CriptaEconomyService?.currencyMap?.(currentEconomyRegistry)?.get(price.currencyId);
        if (currency?.storage?.kind === "system" || String(currency?.storage?.path || "").startsWith("system.currency.")) {
            foundrySystem.price = { value: price.amount, denomination: price.currencyId };
        }
    }
    if (!Array.isArray(foundryEffects)) throw new Error("Effetti attivi: serve un array JSON.");
    synchronizeFoundrySystemFromSite(draft, original, foundrySystem);
    if (creating) applyGuidedItemMechanics(form, classification, foundrySystem);
    draft.foundryType = getEditedFoundryType(form, original, classification);
    draft.foundry = {
        ...(draft.foundry || {}),
        document: {
            name: String(draft.name || original?.name || "Oggetto di campagna"),
            type: draft.foundryType,
            img: String(draft.image || original?.foundry?.document?.img || ""),
            system: foundrySystem,
            effects: foundryEffects,
            flags: foundryFlags
        }
    };
    delete draft.tags;
    draft.id = getItemId(draft);
    if (!draft.name) draft.name = draft.id || "Oggetto senza nome";
    pruneInlineItem(draft);
    return draft;
}

function getEditedFoundryType(form, original, classification) {
    const typeField = form.querySelector('[data-item-field="foundryType"]');
    const existingType = getItemFoundryType(original || {});
    const followedSite = !original?.foundry?.document || existingType === foundryTypeForClassification(normalizeItemClassification(original));
    return !form.hasAttribute('data-new-item') && (typeField?.dataset.itemFoundryTypeEdited === 'true' || !followedSite)
        ? (typeField?.value || existingType) : foundryTypeForClassification(classification);
}

function collectItemClassification(form, fallback = {}) {
    const read = (field) => String(form.querySelector(`[data-item-classification="${field}"]`)?.value || "").trim();
    const creating = form.hasAttribute("data-new-item");
    const selected = read("family");
    const family = creating ? (ITEM_FAMILIES.some(option => option.value === selected) ? selected : "") : selected || fallback.family || "equipment";
    const subtype = family === "material" ? "material" : read("subtype");
    const starterId = String(form.querySelector('[data-item-mechanic="starter"]')?.value || "");
    const baseItem = creating ? (family === "weapon" && WEAPON_STARTERS[starterId]?.subtype === subtype ? starterId : "") : read("baseItem");
    return {
        version: 1,
        family,
        ...(subtype ? { subtype } : {}),
        ...(baseItem ? { baseItem } : {})
    };
}

function applyGuidedItemMechanics(form, classification, system) {
    const { family, subtype, baseItem } = classification;
    const read = key => String(form.querySelector('[data-item-mechanic="' + key + '"]')?.value || "").trim();
    const integer = (key, label, min, max) => {
        const raw = read(key);
        if (!raw) return null;
        const value = Number(raw);
        if (!Number.isInteger(value) || value < min || value > max) throw new Error(label + " non valido.");
        return value;
    };
    if (family === "container") delete system.type;
    else {
        system.type = { ...system.type, value: subtype || "", baseItem: baseItem || "" };
        if (["material", "loot", "consumable"].includes(family)) delete system.type.baseItem;
    }
    if (family === "weapon") {
        if (!subtype) throw new Error("Scegli il sottotipo dell’arma.");
        const dice = /^([1-9]\d?)d(4|6|8|10|12|20|100)$/i.exec(read("dice"));
        const damageType = read("damage");
        if (!dice || !Object.hasOwn(ITEM_DAMAGE_TYPES, damageType)) throw new Error("Imposta i dadi e il tipo di danno dell’arma. Esempio di dadi: 1d8.");
        const range = integer("range", "Gittata normale", 0, 9999);
        const long = integer("longRange", "Gittata lunga", 0, 9999);
        if (["simpleR", "martialR"].includes(subtype) && !range) throw new Error("Inserisci la gittata normale dell’arma a distanza.");
        if (long !== null && (range === null || long < range)) throw new Error("La gittata lunga richiede una gittata normale uguale o inferiore.");
        const starter = WEAPON_STARTERS[baseItem];
        const base = { ...system.damage?.base, number: Number(dice[1]), denomination: Number(dice[2]), types: [damageType] };
        system.damage = { ...system.damage, base };
        if (starter?.versatile) system.damage.versatile = { ...system.damage.versatile, number: base.number, denomination: starter.versatile, types: [damageType] };
        if (starter) system.properties = [...new Set([...(Array.isArray(system.properties) ? system.properties : []), ...starter.properties])];
        if (starter?.ammunition) system.ammunition = { ...system.ammunition, type: starter.ammunition };
        if (range !== null) system.range = { ...system.range, value: range, long, units: "ft" };
    } else if (family === "armor") {
        if (!subtype) throw new Error("Scegli il sottotipo dell’armatura.");
        const value = integer("armor", "Valore di CA", 0, 99);
        if (value === null) throw new Error("Inserisci la CA base o il bonus dello scudo.");
        system.armor = { ...system.armor, value };
    } else if (family === "consumable" && subtype !== "ammo") {
        const max = integer("uses", "Numero di utilizzi", 1, 999);
        if (max !== null) system.uses = { ...system.uses, max: String(max), spent: 0 };
    }
}

function itemClassificationFingerprint(value) {
    const classification = value?.family ? value : normalizeItemClassification(value || {});
    return JSON.stringify({
        family: String(classification.family || ""),
        subtype: String(classification.subtype || ""),
        baseItem: String(classification.baseItem || "")
    });
}
function synchronizeFoundrySystemFromSite(draft, original, foundrySystem) {
    const system = foundrySystem && typeof foundrySystem === "object" && !Array.isArray(foundrySystem)
        ? foundrySystem
        : {};
    const description = system.description && typeof system.description === "object" && !Array.isArray(system.description)
        ? system.description
        : {};
    const currentDescription = String(description.value || "").trim();
    const narrativeChanged = itemNarrativeFingerprint(draft) !== itemNarrativeFingerprint(original);
    if (narrativeChanged || !currentDescription) {
        system.description = {
            ...description,
            value: buildFoundryItemDescription(draft)
        };
    } else if (description.value === original?.foundry?.document?.system?.description?.value) {
        description.value = repairLegacyCatalogPropertyTones(description.value, draft.properties, escapeHtml);
    }

    const unidentified = system.unidentified && typeof system.unidentified === "object" && !Array.isArray(system.unidentified)
        ? system.unidentified
        : {};
    system.unidentified = {
        ...unidentified,
        description: renderCatalogItemText(draft?.unidentifiedDescription, {inlineWhenSimple: true})
    };
    if (Object.prototype.hasOwnProperty.call(description, "unidentified")) {
        system.description.unidentified = system.unidentified.description;
    }

    system.rarity = mapSiteRarityToFoundry(draft?.rarity);
    system.identified = draft?.unidentified !== true;
    system.attunement = draft?.attunement === true ? "required" : "";

    const classification = draft?.classification || normalizeItemClassification(draft || {});
    const originalClassification = normalizeItemClassification(original || {});
    const classificationChanged = itemClassificationFingerprint(classification) !== itemClassificationFingerprint(originalClassification);
    const currentMechanicalType = system.type && typeof system.type === "object" && !Array.isArray(system.type)
        ? system.type
        : {};
    if (classificationChanged || !String(currentMechanicalType.value || "").trim()) {
        system.type = {
            ...currentMechanicalType,
            value: String(classification.subtype || ""),
            baseItem: String(classification.baseItem || "")
        };
    }

    const rawWeight = String(draft?.weight ?? "").trim();
    const originalWeight = String(original?.weight ?? "").trim();
    if (rawWeight !== originalWeight || (rawWeight !== "" && Number.isFinite(Number(rawWeight)))) {
        const currentWeight = system.weight && typeof system.weight === "object" && !Array.isArray(system.weight)
            ? system.weight
            : {};
        const weightValue = rawWeight !== "" && Number.isFinite(Number(rawWeight))
            ? Math.max(0, Number(rawWeight))
            : 0;
        system.weight = { ...currentWeight, value: weightValue };
    }
    return system;
}

function itemNarrativeFingerprint(item) {
    return JSON.stringify({
        summary: String(item?.summary || "").trim(),
        notes: String(item?.notes || "").trim(),
        properties: normalizeItemProperties(item?.properties).map(property => ({
            name: property.name,
            charges: property.charges,
            description: property.description,
            genial: property.genial === true,
            negative: property.negative === true,
            hidden: property.hidden === true
        }))
    });
}

function buildFoundryItemDescription(item) {
    const summary = renderCatalogItemText(item?.summary);
    const properties = normalizeItemProperties(item?.properties).filter(property => property.hidden !== true);
    const propertyCards = properties.map(renderItemProperty).join("");
    const notes = renderCatalogItemText(item?.notes);
    const parts = [
        summary ? '<section class="cripta-catalog-summary">' + summary + "</section>" : "",
        propertyCards ? '<div class="cripta-catalog-properties">' + propertyCards + "</div>" : "",
        notes ? '<aside class="cripta-catalog-notes"><h4>Note della campagna</h4>' + notes + "</aside>" : ""
    ].filter(Boolean);
    return parts.length ? '<div class="cripta-catalog-description">' + parts.join("") + "</div>" : "";
}

function parseItemFoundryJson(form, fieldName, label, fallback) {
    const field = form.querySelector(`[data-item-foundry-json="${fieldName}"]`);
    if (!field) return structuredCloneSafe(fallback);
    const text = String(field.value || "").trim();
    if (!text) return structuredCloneSafe(fallback);
    try { return JSON.parse(text); }
    catch (_) { throw new Error(`${label}: JSON non valido.`); }
}
function collectItemPropertyRows(form) {
    return Array.from(form.querySelectorAll("[data-item-property-row]"))
        .map((row) => ({
            name: readInlineRowValue(row, "name"),
            charges: readInlineRowValue(row, "charges"),
            description: readInlineRowValue(row, "description"),
            genial: readInlineRowChecked(row, "genial"),
            negative: readInlineRowChecked(row, "negative"),
            hidden: readInlineRowChecked(row, "hidden")
        }))
        .map((property) => {
            if (!property.name && !property.charges && !property.description) return null;
            if (property.genial !== true || property.negative === true) delete property.genial;
            if (property.negative !== true) delete property.negative;
            if (property.hidden !== true) delete property.hidden;
            return property;
        })
        .filter(Boolean);
}

function collectItemMaterialTagRows(form) {
    return Array.from(form.querySelectorAll("[data-item-material-tag-row]"))
        .map((row) => ({
            name: readInlineRowValue(row, "name"),
            description: readInlineRowValue(row, "description"),
            hidden: readInlineRowChecked(row, "hidden")
        }))
        .map((tag) => {
            if (!tag.name && !tag.description) return null;
            if (tag.hidden !== true) delete tag.hidden;
            return tag;
        })
        .filter(Boolean);
}

function readInlineRowValue(row, field) {
    return String(row.querySelector(`[data-row-field="${field}"]`)?.value || "").trim();
}

function readInlineRowChecked(row, field) {
    return row.querySelector(`[data-row-field="${field}"]`)?.checked === true;
}

function setItemDraftField(item, key, value) {
    if (key === "hidden" || key === "attunement" || key === "unidentified") {
        item[key] = value === true;
        return;
    }
    item[key] = typeof value === "string" ? value.trim() : value;
}

function pruneInlineItem(item) {
    ["type", "subtype", "rarity", "owner", "summary", "image", "notes", "valueGold", "weight"].forEach(key => {
        if (item[key] === "") delete item[key];
    });
    ["hidden", "attunement", "unidentified"].forEach(key => {
        if (item[key] !== true) delete item[key];
    });
    if (Array.isArray(item.properties) && !item.properties.length) delete item.properties;
    if (Array.isArray(item.materialTags) && !item.materialTags.length) delete item.materialTags;
    if (Array.isArray(item.foundryNames) && !item.foundryNames.length) delete item.foundryNames;
    if (Array.isArray(item.aliases) && !item.aliases.length) delete item.aliases;
    if (isDefaultItemImageAdjust(item.imageAdjust)) delete item.imageAdjust;
}

async function loadItemsDocumentForSave() {
    const response = await fetch(withItemsCampaign(ITEMS_DATA_API_URL(), { cacheBust: true }));
    const payload = await response.json().catch(() => null);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    let data = Array.isArray(payload) ? payload : payload?.data;
    if (!Array.isArray(data) && payload?.source === "static" && payload?.data == null) {
        const staticPayload = await window.CriptaApp?.data?.json?.("items.json", { cache: false });
        data = Array.isArray(staticPayload) ? staticPayload : staticPayload?.data;
    }
    if (!Array.isArray(data)) throw new Error("Formato items non valido.");
    return {
        data,
        source: payload?.source || "kv",
        version: payload?.source === "kv" ? Number(payload?.version || 0) : 0
    };
}

function setItemEditorStatus(form, message, isError = false) {
    const status = form?.querySelector("[data-item-editor-status]");
    if (!status) return;
    status.textContent = message || "";
    status.classList.toggle("is-error", Boolean(isError));
}

function getItemId(item) {
    return String(item?.id || slugify(item?.name || "")).trim();
}

function readItemsAuthToken() {
    try {
        return window.localStorage.getItem(ITEMS_DISCORD_TOKEN_KEY) || window.sessionStorage.getItem(ITEMS_DISCORD_TOKEN_KEY) || "";
    } catch (_) {
        return "";
    }
}

function getItemsCampaignId() {
    return window.CriptaApp?.campaigns?.currentId?.() || "cripta-di-sangue";
}

function withItemsCampaign(url, options = {}) {
    const target = new URL(url, window.location.href);
    const campaignId = getItemsCampaignId();
    if (options.force === true || campaignId !== "cripta-di-sangue") {
        target.searchParams.set("campaign", campaignId);
    }
    if (options.cacheBust === true) target.searchParams.set("_", Date.now().toString());
    return target.toString();
}

function structuredCloneSafe(value) {
    return window.CriptaApp.utils.structuredCloneSafe(value);
}

function normalizeItemProperties(properties) {
    if (!Array.isArray(properties)) return [];
    return properties
        .map(property => {
            if (typeof property === "string") {
                const text = property.trim();
                return text ? { description: text } : null;
            }
            if (!property || typeof property !== "object") return null;
            const name = String(property.name || "").trim();
            const charges = String(property.charges ?? "").trim();
            const description = String(property.description || "").trim();
            const negative = property.negative === true;
            const genial = property.genial === true && !negative;
            const hidden = property.hidden === true;
            if (!name && !charges && !description) return null;
            return { name, charges, description, genial, negative, hidden };
        })
        .filter(Boolean);
}
function isGenialItemProperty(property) {
    return property?.genial === true && !isNegativeItemProperty(property);
}
function isNegativeItemProperty(property) {
    return property?.negative === true;
}


function getVisibleItemProperties(item, { includeHidden = false, includeUnidentified = false } = {}) {
    if (item?.unidentified === true && !includeUnidentified) return [];
    return normalizeItemProperties(item?.properties).filter(property => includeHidden || property.hidden !== true);
}

function normalizeMaterialTags(value) {
    return window.CriptaItemNormalize.normalizeMaterialTags(value);
}

function getVisibleMaterialTags(item) {
    return window.CriptaItemNormalize.getVisibleMaterialTags(item);
}

function collectMaterialTagSuggestions(items) {
    const byKey = new Map();
    (Array.isArray(items) ? items : [])
        .filter(item => getItemCategory(item) === "Materiali")
        .flatMap(item => normalizeMaterialTags(item.materialTags || item.tags || item.properties))
        .filter(tag => tag.name)
        .forEach(tag => {
            const key = normalizeSearch(tag.name);
            const existing = byKey.get(key);
            if (!existing || String(tag.description || "").length > String(existing.description || "").length) {
                byKey.set(key, { name: tag.name, description: tag.description || "" });
            }
        });
    return Array.from(byKey.values()).sort((left, right) => String(left.name || "").localeCompare(String(right.name || ""), "it"));
}

function renderMaterialMeta(item) {
    const rows = [
        itemHasCost(item) ? { icon: "fa-coins", label: "Valore", value: formatItemCost(item) } : null,
        item.weight !== undefined && item.weight !== "" ? { icon: "fa-weight-hanging", label: "Peso", value: formatWeightValue(item.weight) } : null
    ].filter(Boolean);
    if (!rows.length) return "";
    return `
        <dl class="item-material-meta">
            ${rows.map(row => `
                <div>
                    <dt><i class="fas ${escapeHtml(row.icon)}" aria-hidden="true"></i>${escapeHtml(row.label)}</dt>
                    <dd>${escapeHtml(row.value)}</dd>
                </div>
            `).join("")}
        </dl>
    `;
}

function renderMaterialTag(tag) {
    const description = tag.description ? `<p>${escapeHtml(tag.description)}</p>` : "";
    return `
        <span>${escapeHtml(tag.name || "Tag")}</span>
        ${description}
    `;
}

function formatGoldValue(value) {
    const text = String(value ?? "").trim();
    if (!text) return "";
    return /^-?\d+(?:[.,]\d+)?$/.test(text) ? `${text.replace(".", ",")} mo` : text;
}


function getItemCostComponents(item) {
    const explicit = Array.isArray(item?.cost?.components) ? item.cost.components : [];
    const normalized = explicit.map(component => ({
        currencyId: String(component?.currencyId || "").trim().toLowerCase(),
        amount: Math.max(0, Number(component?.amount) || 0)
    })).filter(component => component.currencyId && component.amount > 0);
    if (normalized.length) return normalized;

    const foundryPrice = item?.foundry?.document?.system?.price;
    const amount = Number(foundryPrice?.value ?? item?.valueGold ?? 0);
    if (!(amount > 0)) return [];
    return [{
        currencyId: String(foundryPrice?.denomination || "gp").trim().toLowerCase() || "gp",
        amount
    }];
}

function itemHasCost(item) {
    return getItemCostComponents(item).length > 0;
}

function formatItemCost(item) {
    const components = getItemCostComponents(item);
    if (!components.length) return "";
    return window.CriptaEconomyService?.formatCost?.({ components }, currentEconomyRegistry)
        || components.map(component => `${component.amount} ${component.currencyId}`).join(" + ");
}

function renderItemCostEditor(item) {
    const configuredCurrencies = window.CriptaEconomyService?.currencies?.(currentEconomyRegistry) || [];
    const currencies = configuredCurrencies.length ? configuredCurrencies
        : [{ id: "gp", name: "Monete d'oro", symbol: "mo", precision: 2 }];
    const [cost = { currencyId: "gp", amount: "" }] = getItemCostComponents(item);
    const selectedId = currencies.some(currency => currency.id === cost.currencyId)
        ? cost.currencyId
        : currencies[0]?.id || "gp";
    return `
        <fieldset class="item-inline-editor-field item-inline-editor-field--wide item-cost-editor">
            <legend>Valore</legend>
            <label>
                <span>Quantit&agrave;</span>
                <input type="number" min="0" step="any" inputmode="decimal" data-item-cost-amount value="${escapeHtml(cost.amount ?? "")}">
            </label>
            <label>
                <span>Valuta</span>
                <select data-item-cost-currency>
                    ${currencies.map(currency => `<option value="${escapeHtml(currency.id)}" ${currency.id === selectedId ? "selected" : ""}>${escapeHtml(currency.name)}${currency.symbol ? ` &middot; ${escapeHtml(currency.symbol)}` : ""}</option>`).join("")}
                </select>
            </label>
        </fieldset>
    `;
}
function formatWeightValue(value) {
    return window.CriptaItemNormalize.formatWeightValue(value);
}

function renderItemProperty(property) {
    const tone = isNegativeItemProperty(property) ? "negative" : isGenialItemProperty(property) ? "genial" : "normal";
    const label = tone === "negative" ? "Negativa" : tone === "genial" ? "Geniale" : "";
    const charges = String(property.charges ?? "").trim();
    const unit = charges && Number.isFinite(Number(charges)) ? (Number(charges) === 1 ? "carica" : "cariche") : "";
    const badge = charges ? '<small class="cripta-catalog-property-charges"' + (unit ? ' data-unit="' + unit + '"' : '')
        + '>' + escapeHtml(charges) + '</small>' : '';
    const heading = property.name || badge ? '<h3><span>' + escapeHtml(property.name || "") + '</span>' + badge + '</h3>' : '';
    return '<section class="cripta-catalog-property cripta-catalog-property--' + tone + '"'
        + (label ? ' aria-label="' + label + '"' : '') + '>' + heading + renderCatalogItemText(property.description) + '</section>';
}

function renderItemMedia(item, type, rarity) {
    const rarityClass = getItemRarityFrameClass(rarity.label);
    if (item.image) {
        const imageUrl = resolveImageUrl(item.image);
        return `
            <button class="item-card-media ${escapeHtml(rarityClass)}" type="button" data-item-image="${escapeHtml(imageUrl)}" data-item-name="${escapeHtml(item.name || "Oggetto")}" aria-label="Ingrandisci immagine: ${escapeHtml(item.name || "Oggetto")}">
                <img src="${escapeHtml(imageUrl)}" alt="${escapeHtml(item.name || "Oggetto")}" loading="lazy" decoding="async" ${renderItemAdjustedImageAttributes(item.imageAdjust)}>
            </button>
        `;
    }
    return `
        <div class="item-card-icon ${escapeHtml(rarityClass)}" aria-hidden="true">
            <i class="fas ${escapeHtml(item.icon || type.icon)}"></i>
        </div>
    `;
}

function readItemImageAdjust(form) {
    const values = {};
    form?.querySelectorAll("[data-item-image-adjust]").forEach(input => {
        const key = input.dataset.itemImageAdjust;
        if (!key) return;
        values[key] = input.value;
    });
    return normalizeItemImageAdjust(values);
}

function normalizeItemImageAdjust(adjust) {
    return window.CriptaImageAdjust.normalizePercentAdjust(adjust);
}

function isDefaultItemImageAdjust(adjust) {
    return window.CriptaImageAdjust.isDefaultPercentAdjust(adjust);
}

function buildItemImageStyle(adjust) {
    return window.CriptaImageAdjust.buildPercentCssVars(adjust, ITEM_IMAGE_ADJUST_CSS_VARS);
}

function renderItemAdjustedImageAttributes(adjust) {
    const normalized = normalizeItemImageAdjust(adjust);
    return [
        "data-item-adjusted-image",
        `data-item-adjust-x="${escapeHtml(normalized.x)}"`,
        `data-item-adjust-y="${escapeHtml(normalized.y)}"`,
        `data-item-adjust-size="${escapeHtml(normalized.size)}"`,
        `style="${buildItemImageStyle(normalized)}"`
    ].join(" ");
}

function setItemAdjustedImageDataset(image, adjust) {
    window.CriptaImageAdjust.setDatasetAdjust(image, adjust, ITEM_IMAGE_ADJUST_DATASET_KEYS, ITEM_IMAGE_ADJUST_CSS_VARS);
}

function initItemAdjustedImages(root = document) {
    window.CriptaImageAdjust.initContainedImages(root, {
        selector: "[data-item-adjusted-image]",
        bindingKey: "item-adjusted-images",
        boundDatasetKey: "itemAdjustedBound",
        datasetKeys: ITEM_IMAGE_ADJUST_DATASET_KEYS,
        frameSelectors: ITEM_IMAGE_ADJUST_FRAME_SELECTORS
    });
}

function applyItemAdjustedImageLayout(image) {
    window.CriptaImageAdjust.applyContainedImageLayout(image, {
        datasetKeys: ITEM_IMAGE_ADJUST_DATASET_KEYS,
        frameSelectors: ITEM_IMAGE_ADJUST_FRAME_SELECTORS
    });
}

function formatItemTypeLabel(item) {
    const classification = getItemClassificationMeta(item);
    return classification.label || getItemTypeMeta(getItemCategory(item)).label;
}

function getItemCatalogCategory(item, registry = currentItemCategoryRegistry) {
    const fallbackName = String(item?.category || getItemCategory(item) || "Senza categoria").trim();
    const fallbackId = window.CriptaItemCategories?.normalizeId?.(item?.categoryId || fallbackName) || slugify(fallbackName);
    const resolved = window.CriptaItemCategories?.resolve?.(registry, item?.categoryId || fallbackId, fallbackName);
    return resolved || {
        id: fallbackId || "senza-categoria",
        name: fallbackName || "Senza categoria",
        order: 9999,
        color: "#b99a45",
        icon: "fa-folder-open"
    };
}

function getItemCategoryOptions(item) {
    const current = item ? getItemCatalogCategory(item) : null;
    const categories = (Array.isArray(currentItemCategoryRegistry?.categories) ? currentItemCategoryRegistry.categories : [])
        .filter(category => !category.archived && !category.mergedInto)
        .map(category => ({ value: category.id, label: itemFolderLabel(category, currentItemCategoryRegistry) }));
    if (current && !categories.some(category => category.value === current.id)) categories.push({ value: current.id, label: itemFolderLabel(current, currentItemCategoryRegistry) });
    return categories.sort((left, right) => left.label.localeCompare(right.label, "it"));
}

function itemFolderLabel(category, registry) {
    return window.CriptaItemCategories?.pathLabel?.(category, registry) || category.name;
}
function getItemCategory(item) {
    return window.CriptaItemNormalize.getItemCategory(item);
}

function getItemTypeMeta(type) {
    return window.CriptaItemNormalize.getItemTypeMeta(type);
}

function getItemRarityMeta(rarity) {
    return window.CriptaItemNormalize.getItemRarityMeta(normalizeItemRarityLabel(rarity));
}

function getItemRarityFrameClass(rarity) {
    return window.CriptaItemNormalize.getItemRarityFrameClass(rarity);
}

function initItemImageModal() {
    let modal = document.getElementById("item-image-modal");
    if (!modal) {
        modal = document.createElement("div");
        modal.id = "item-image-modal";
        modal.className = "item-image-modal";
        modal.hidden = true;
        modal.innerHTML = `
            <button class="item-image-modal-backdrop" type="button" data-close-item-image aria-label="Chiudi"></button>
            <figure class="item-image-modal-frame">
                <button class="item-image-modal-close" type="button" data-close-item-image aria-label="Chiudi">
                    <i class="fas fa-xmark" aria-hidden="true"></i>
                </button>
                <img id="item-image-modal-img" alt="">
                <figcaption id="item-image-modal-caption"></figcaption>
            </figure>
        `;
        document.body.appendChild(modal);
    }

    document.addEventListener("click", event => {
        const trigger = event.target.closest("[data-item-image]");
        if (!trigger) return;
        event.preventDefault();
        event.stopPropagation();
        const image = modal.querySelector("#item-image-modal-img");
        const caption = modal.querySelector("#item-image-modal-caption");
        image.src = trigger.dataset.itemImage;
        image.alt = trigger.dataset.itemName || "Oggetto";
        caption.textContent = trigger.dataset.itemName || "";
        modal.hidden = false;
        document.body.classList.add("item-image-modal-open");
    });

    modal.addEventListener("click", event => {
        if (!event.target.closest("[data-close-item-image]")) return;
        closeItemImageModal(modal);
    });

    document.addEventListener("keydown", event => {
        if (event.key === "Escape" && !modal.hidden) closeItemImageModal(modal);
    });
}

function closeItemImageModal(modal) {
    modal.hidden = true;
    const image = modal.querySelector("#item-image-modal-img");
    if (image) image.removeAttribute("src");
    document.body.classList.remove("item-image-modal-open");
}

function compareItems(a, b) {
    return String(a.name || "").localeCompare(String(b.name || ""), "it", { sensitivity: "base" });
}

function uniqueSorted(values) {
    return [...new Set(values)].sort((a, b) => a.localeCompare(b, "it", { sensitivity: "base" }));
}

function normalizeSearch(value) {
    return window.CriptaItemNormalize.normalizeSearch(value);
}

function slugify(value) {
    return window.CriptaItemNormalize.slugify(value, "item");
}

function escapeHtml(value) {
    return window.CriptaApp.utils.escapeHtml(value);
}
