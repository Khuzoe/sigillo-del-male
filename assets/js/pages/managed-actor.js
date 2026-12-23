(() => {
    // Svuotare il messaggio per riattivare l'automazione dalla scheda.
    const npcAutomationPause = "funzionalità temporaneamente disabilitata";
    let currentDocument = null;
    let currentCanEdit = false;
    let currentCanManageActor = false;
    let managedEditMode = false;
    let currentProfile = null;
    let currentProfileCategoryIcon = "";
    let formGroup = null;
    let viewedForm = null;
    let currentProfilePermissions = { canEdit: false, isEditor: false };
    let campaignItemCatalog = [];
    let npcCategoryRegistry = { revision: 0, categories: [] };
    let managedEconomyRegistry = null;
    let managedProfileDirty = false;
    let managedProfileSource = "empty";
    let managedProfileOpenBlockId = null;
    const managedPreviewUrls = new Map();
    const managedProfileFiles = new Map();
    const managedDecorationFiles = new Map();
    const managedProfilePreviewUrls = new Map();
    let managedActorLinkRefreshTimer = 0;
    let managedActorLinkPollAttempts = 0;
    let managedActorLinkExpectedActorLink = null;
    let managedActorLinkPreferredSourceId = "";
    let managedCommandRefreshTimer = 0;
    let managedCommandPollAttempts = 0;
    let managedEditorSnapshot = null;
    let managedSaveInProgress = false;
    const managedFieldBaselines = new WeakMap();
    const incomingRollLabels = {
        "flags.khuzoe-automations.midiRollConfig.incomingAttackLowChance": "Forza 1–7 sul d20 di chi attacca (%)",
        "flags.khuzoe-automations.midiRollConfig.incomingDamageLowChance": "Forza la metà inferiore del dado di danno ricevuto (%)"
    };

    window.CriptaApp.onPageReady("managed-actor", async () => {
        const root = document.querySelector("[data-managed-actor-root]");
        if (!root) return;
        const params = new URLSearchParams(window.location.search);
        let worldId = params.get("world") || "";
        let actorId = params.get("actor") || "";
        if (!worldId || !actorId) {
            root.innerHTML = '<div class="managed-load-state"><i class="fas fa-triangle-exclamation"></i><strong>Identità Actor mancante</strong><span>Apri la scheda dal collegamento presente nella wiki.</span></div>';
            return;
        }
        currentDocument = null;
        managedEditMode = false;
        formGroup = null;
        viewedForm = null;
        const token = getToken();
        const options = { cache: false, ...(token ? { token } : {}) };
        try {
            const [payload] = await Promise.all([
                window.CriptaApp.api.get(`api/managed-actors/${encodeURIComponent(worldId)}/${encodeURIComponent(actorId)}/forms`, options),
                loadManagedEconomyRegistry()
            ]);
            formGroup = payload.group || null;
        } catch (error) {
            if (error.status !== 404) {
                root.innerHTML = `<div class="managed-load-state"><strong>Scheda non disponibile</strong><span>${escapeHtml(error.message || "Riprova tra poco.")}</span></div>`;
                return;
            }
        }
        if (formGroup) {
            const direct = `${worldId}:${actorId}`.toLowerCase();
            const owner = `${formGroup.owner.worldId}:${formGroup.owner.actorId}`;
            const requested = params.get("form") || (direct !== owner ? direct : "");
            viewedForm = formGroup.forms.find(form => form.key === requested)
                || formGroup.forms.find(form => form.current) || formGroup.forms[0];
            ({ worldId, actorId } = viewedForm);
        }
        const dossierActor = formGroup?.owner || { worldId, actorId };
        const showDossier = async () => {
            const profilePayload = await window.CriptaApp.api.get(`api/managed-actors/${encodeURIComponent(dossierActor.worldId)}/${encodeURIComponent(dossierActor.actorId)}/profile`, options);
            currentProfile = normalizeManagedProfile(profilePayload.data, dossierActor);
            currentProfileCategoryIcon = profilePayload.data?.categoryIcon || "";
            currentProfilePermissions = profilePayload.permissions || { canEdit: false, isEditor: false };
            managedProfileSource = profilePayload.source || "profile";
            if (currentProfile?.merchant?.enabled) await loadCampaignItemCatalog(token);
            syncManagedActorNavigation(null);
            renderManagedProfileOnly(root, currentProfile, profilePayload.skillTreeActor);
        };
        if (viewedForm ? !viewedForm.canReadStats : params.get("profile") === "1") {
            try { await showDossier(); return; }
            catch (error) { console.warn("Vista dossier non disponibile.", error); }
        }
        try {
            const payload = await window.CriptaApp.api.get(`api/managed-actors/${encodeURIComponent(worldId)}/${encodeURIComponent(actorId)}`, options);
            currentDocument = payload.data;
            syncManagedActorNavigation(currentDocument);
            const permissions = currentDocument?.permissions || {};
            currentCanManageActor = permissions.canEdit === true;
            currentCanEdit = permissions.canEditStats === true || currentCanManageActor;
            managedEditMode = false;
            await Promise.all([
                loadManagedActorProfile(currentDocument, token),
                currentCanEdit || currentDocument?.definition?.merchant?.enabled ? loadCampaignItemCatalog(token) : Promise.resolve([])
            ]);
            renderManagedActor(root, currentDocument, currentCanEdit, managedEditMode, currentCanManageActor);
        } catch (error) {
            console.error("Managed Actor non disponibile", error);
            root.innerHTML = `<div class="managed-load-state"><i class="fas fa-lock"></i><strong>Scheda non disponibile</strong><span>${escapeHtml(error.message || "Non è stato possibile caricare questo Actor.")}</span></div>`;
            try {
                await showDossier();
                return;
            } catch (profileError) {
                console.warn("Dossier NPC non disponibile", profileError);
            }
        }
    });

    function mountNpcForms(root, actor) {
        root.classList.toggle("has-npc-forms", Boolean(formGroup));
        window.CriptaNpcForms?.mount(root, {
            group: formGroup, selected: viewedForm, owner: formGroup?.owner || actor,
            canManage: currentProfilePermissions.canManageForms === true,
            token: getToken(), escape: escapeAttr, hasDraft: () => hasManagedUnsavedChanges(root)
        });
    }

    async function loadManagedEconomyRegistry() {
        try {
            const payload = await window.CriptaEconomyService?.load?.();
            managedEconomyRegistry = payload?.registry || null;
        } catch (error) {
            managedEconomyRegistry = null;
            console.warn("Registro valute non disponibile; uso le sigle legacy.", error);
        }
    }

    function getManagedActorRelationshipType(actor) {
        const requested = String(actor?.relationshipType || "").trim().toLowerCase();
        if (requested === "player" || requested === "companion") return requested;
        const actorType = String(actor?.actorType || "").trim().toLowerCase();
        if (actor?.ownerCharacterId && (actorType === "character" || actorType === "player")) return "player";
        if (actor?.ownerCharacterId && actorType === "npc") return "companion";
        return "";
    }

    function getManagedActorAutomaticKind(actor) {
        if (String(actor?.entityKind || "").trim().toLowerCase() === "creature") return "creature";
        const actorType = String(actor?.actorType || "").trim().toLowerCase();
        return actorType === "npc" && actor?.definition?.prototypeToken?.actorLink === false ? "creature" : "person";
    }

    function managedActorHasSharedRuntime(actor) {
        const actorType = String(actor?.actorType || "").trim().toLowerCase();
        const actorLink = actor?.definition?.prototypeToken?.actorLink;
        if (actorType === "npc" && typeof actorLink === "boolean") return actorLink;
        const explicitPolicy = String(actor?.runtimePolicy || "").trim().toLowerCase();
        if (explicitPolicy === "per-instance") return false;
        if (explicitPolicy === "shared") return true;
        return true;
    }

    function getManagedActorLinkCommands(actor = currentDocument) {
        return (Array.isArray(actor?.sync?.commands) ? actor.sync.commands : []).filter((command) => String(command.kind || "").startsWith("actor-link."));
    }

    function getManagedActorLinkState(actor = currentDocument) {
        const commands = getManagedActorLinkCommands(actor);
        const apply = commands.find((command) => command.kind === "actor-link.apply") || null;
        const rollback = commands.find((command) => command.kind === "actor-link.rollback") || null;
        const inspection = commands.find((command) => command.kind === "actor-link.inspect") || null;
        const review = apply?.current?.sources?.length ? apply.current : (inspection?.current?.sources?.length ? inspection.current : null);
        const actual = actor?.definition?.prototypeToken?.actorLink !== false;
        const finalizing = managedActorLinkExpectedActorLink === true && !actual && apply?.status !== "pending";
        const restoring = managedActorLinkExpectedActorLink === false && actual && rollback?.status !== "pending";
        return {
            actual,
            finalizing,
            restoring,
            inspection,
            apply,
            rollback,
            review,
            busy: finalizing || restoring || [inspection, apply, rollback].some((command) => command?.status === "pending")
        };
    }

    function managedActorLinkSameValue(left, right) {
        return JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
    }

    function managedActorLinkValue(value) {
        if (value === undefined || value === null || value === "") return "—";
        if (typeof value === "boolean") return value ? "Si" : "No";
        if (value instanceof Set) value = Array.from(value);
        if (value instanceof Map) value = Object.fromEntries(value.entries());
        if (Array.isArray(value)) return value.map((entry) => managedActorLinkValue(entry)).join(", ") || "\u2014";
        if (typeof value === "object") {
            const main = Array.isArray(value.value) ? value.value.join(", ") : value.value;
            if (main !== undefined && main !== null && main !== "") return String(main);
            try { return JSON.stringify(value); } catch (_) { return "Configurazione differente"; }
        }
        return String(value);
    }

    function managedActorLinkDisplayValue(label, value) {
        const text = managedActorLinkValue(value);
        if (!/danni/i.test(String(label || "")) || !/^\s*[\[{]/.test(text)) return text;
        const formulas = Array.from(text.matchAll(/"formula":\s*"([^"\\]*(?:\\.[^"\\]*)*)"/g))
            .map((match) => match[1].replace(/\\"/g, '"').trim())
            .filter(Boolean);
        const numbers = Array.from(text.matchAll(/"number":\s*(\d+)/g)).map((match) => Number(match[1]));
        const denominations = Array.from(text.matchAll(/"denomination":\s*(\d+)/g)).map((match) => Number(match[1]));
        const bonuses = Array.from(text.matchAll(/"bonus":\s*"([^"\\]*(?:\\.[^"\\]*)*)"/g)).map((match) => match[1].trim());
        const parts = formulas.length ? formulas : numbers.flatMap((number, index) => {
            const denomination = denominations[index];
            if (!(number > 0) || !(denomination > 0)) return [];
            const bonus = bonuses[index] || "";
            return [`${number}d${denomination}${bonus ? `${bonus.startsWith("-") ? " " : " + "}${bonus}` : ""}`];
        });
        if (!parts.length) return "Configurazione dei danni differente";
        return `${/"includeBase":\s*true/.test(text) ? "Danno base incluso + " : ""}${parts.join(" + ")}`;
    }

    function managedActorLinkResourceLabel(key) {
        return String(currentDocument?.definition?.resources?.[key]?.label || key || "Risorsa");
    }

    function managedActorLinkSlotLabel(key) {
        if (key === "pact") return "Slot Patto";
        const level = Number(String(key || "").replace("spell", ""));
        return Number.isFinite(level) && level > 0 ? `Slot livello ${level}` : String(key || "Slot");
    }

    function managedActorLinkRuntimeDifferences(source, baseline) {
        if (!source || !baseline || source.id === baseline.id) return [];
        const current = source.runtime || {};
        const base = baseline.runtime || {};
        const differences = [];
        const add = (label, before, after, icon = "fa-arrow-right-arrow-left") => {
            if (managedActorLinkSameValue(before, after)) return;
            differences.push({ label, before: managedActorLinkValue(before), after: managedActorLinkValue(after), icon, kind: "runtime" });
        };
        add("PF attuali", base.hp?.value, current.hp?.value, "fa-heart-pulse");
        add("PF massimi", base.hp?.max, current.hp?.max, "fa-heart");
        add("PF temporanei", base.hp?.temp, current.hp?.temp, "fa-shield-heart");
        add("Massimo temporanei", base.hp?.tempmax, current.hp?.tempmax, "fa-shield");
        add("Ispirazione", base.inspiration, current.inspiration, "fa-star");
        add("Successi morte", base.death?.success, current.death?.success, "fa-heart-crack");
        add("Fallimenti morte", base.death?.failure, current.death?.failure, "fa-skull");

        const resourceKeys = Array.from(new Set([
            ...Object.keys(base.resources || {}),
            ...Object.keys(current.resources || {})
        ]));
        for (const key of resourceKeys) {
            const before = base.resources?.[key] || {};
            const after = current.resources?.[key] || {};
            const beforeText = `${managedActorLinkValue(before.value)}/${managedActorLinkValue(before.max)}`;
            const afterText = `${managedActorLinkValue(after.value)}/${managedActorLinkValue(after.max)}`;
            add(managedActorLinkResourceLabel(key), beforeText, afterText, "fa-bolt");
        }

        const slotKeys = Array.from(new Set([
            ...Object.keys(base.spellSlots || {}),
            ...Object.keys(current.spellSlots || {})
        ])).sort();
        for (const key of slotKeys) {
            const before = base.spellSlots?.[key] || {};
            const after = current.spellSlots?.[key] || {};
            const beforeText = before.spent !== null && before.spent !== undefined
                ? `${managedActorLinkValue(before.spent)} spesi / ${managedActorLinkValue(before.max)}`
                : `${managedActorLinkValue(before.value)}/${managedActorLinkValue(before.max)}`;
            const afterText = after.spent !== null && after.spent !== undefined
                ? `${managedActorLinkValue(after.spent)} spesi / ${managedActorLinkValue(after.max)}`
                : `${managedActorLinkValue(after.value)}/${managedActorLinkValue(after.max)}`;
            add(managedActorLinkSlotLabel(key), beforeText, afterText, "fa-wand-sparkles");
        }
        return differences;
    }

    function managedActorLinkAllDifferences(source, baseline) {
        const differences = managedActorLinkRuntimeDifferences(source, baseline);
        const definitionIcons = {
            ability: "fa-dumbbell",
            proficiency: "fa-award",
            stat: "fa-gauge-high",
            movement: "fa-person-running",
            trait: "fa-shield-halved"
        };
        for (const difference of Array.isArray(source?.definitionDifferences) ? source.definitionDifferences : []) {
            const group = ["ability", "proficiency", "stat", "movement", "trait"].includes(difference.group) ? difference.group : "stat";
            differences.push({
                label: difference.label || "Statistica",
                before: managedActorLinkValue(difference.before),
                after: managedActorLinkValue(difference.after),
                icon: definitionIcons[group],
                kind: group
            });
        }
        for (const item of Array.isArray(source?.itemStateDifferences) ? source.itemStateDifferences : []) {
            for (const change of Array.isArray(item.changes) ? item.changes : []) {
                differences.push({
                    label: `${item.name || "Elemento"} · ${change.label || "Variazione"}`,
                    before: managedActorLinkValue(change.before),
                    after: managedActorLinkValue(change.after),
                    icon: item.structural ? "fa-triangle-exclamation" : "fa-briefcase",
                    kind: item.structural ? "structural" : "item"
                });
            }
        }
        for (const effect of Array.isArray(source?.effectDifferences) ? source.effectDifferences : []) {
            const before = effect.kind === "added" ? "Assente" : "Prototype";
            const after = effect.kind === "missing" ? "Assente" : (effect.detail || "Differente");
            differences.push({
                label: `Effetto · ${effect.name || "Effetto"}`,
                before,
                after,
                icon: "fa-wand-magic-sparkles",
                kind: "structural"
            });
        }
        return differences;
    }

    function formatManagedActorLinkSource(source, baseline) {
        const hp = source?.runtime?.hp || {};
        const parts = [`PF ${hp.value ?? "—"}/${hp.max ?? "—"}`];
        if (Number(hp.temp || 0) > 0) parts.push(`+${Number(hp.temp)} temporanei`);
        const differences = managedActorLinkAllDifferences(source, baseline);
        if (source?.id === baseline?.id) parts.push("riferimento");
        else parts.push(differences.length ? `${differences.length} differenze` : "identico al prototype");
        return parts.join(" · ");
    }

    function renderManagedActorLinkDifferenceRow(difference) {
        const label = difference.label || "Variazione";
        const before = managedActorLinkDisplayValue(label, difference.before);
        const after = managedActorLinkDisplayValue(label, difference.after);
        const expanded = Math.max(before.length, after.length) > 34;
        return `<div class="managed-actor-link-difference is-${escapeAttr(difference.kind || "runtime")} ${expanded ? "has-detailed-values" : ""}"><i class="fas ${escapeAttr(difference.icon || "fa-arrow-right-arrow-left")}"></i><span><strong>${escapeHtml(label)}</strong><small><span class="managed-actor-link-value is-before"><em>Prima</em><del title="${escapeAttr(before)}">${escapeHtml(before)}</del></span><i class="fas fa-arrow-right"></i><span class="managed-actor-link-value is-after"><em>Dopo</em><b title="${escapeAttr(after)}">${escapeHtml(after)}</b></span></small></span></div>`;
    }

    function renderManagedActorLinkDifferences(source, baseline) {
        if (source?.id === baseline?.id) {
            return '<div class="managed-actor-link-baseline"><i class="fas fa-bullseye"></i><span>Valori dell\'Actor originale usati come riferimento.</span></div>';
        }
        const differences = managedActorLinkAllDifferences(source, baseline);
        if (!differences.length) {
            return '<div class="managed-actor-link-baseline is-equal"><i class="fas fa-equals"></i><span>Nessuna differenza di stato rispetto al prototype.</span></div>';
        }
        const primary = differences.slice(0, 5);
        const remaining = differences.slice(5);
        return `<div class="managed-actor-link-differences">${primary.map(renderManagedActorLinkDifferenceRow).join("")}${remaining.length ? `<details><summary><i class="fas fa-plus"></i> Altre ${remaining.length} differenze</summary><div>${remaining.map(renderManagedActorLinkDifferenceRow).join("")}</div></details>` : ""}</div>`;
    }

    function renderManagedActorLinkSource(source, baseline, checked = false) {
        const badges = [
            source.currentScene ? '<span class="is-current"><i class="fas fa-location-dot"></i> Scena corrente</span>' : "",
            source.actorLink ? '<span><i class="fas fa-link"></i> Collegato</span>' : (source.kind === "token" ? '<span><i class="fas fa-link-slash"></i> Indipendente</span>' : ""),
            source.structuralDifferences ? '<span class="is-warning"><i class="fas fa-triangle-exclamation"></i> Differenze strutturali</span>' : ""
        ].filter(Boolean).join("");
        return `<article class="managed-actor-link-source ${source.structuralDifferences ? "has-structural-differences" : ""}"><label class="managed-actor-link-source-selector"><input type="radio" name="managed-actor-link-source" value="${escapeAttr(source.id)}" ${checked ? "checked" : ""}><span class="managed-actor-link-source-check"><i class="fas fa-check"></i></span><span class="managed-actor-link-source-body"><strong>${escapeHtml(source.label || (source.kind === "token" ? "Token" : "Actor originale"))}</strong><small>${escapeHtml(formatManagedActorLinkSource(source, baseline))}</small><span class="managed-actor-link-source-badges">${badges}</span></span></label>${renderManagedActorLinkDifferences(source, baseline)}</article>`;
    }
    function normalizeManagedActorLinkFailureDiagnostics(command) {
        return (Array.isArray(command?.diagnostics) ? command.diagnostics : []).map((entry) => ({
            category: String(entry?.category || entry?.Categoria || "Scheda").trim() || "Scheda",
            field: String(entry?.field || entry?.Percorso || "Campo non riconosciuto").trim() || "Campo non riconosciuto",
            path: String(entry?.path || entry?.PercorsoTecnico || "").trim(),
            expected: String(entry?.expected ?? entry?.Atteso ?? "—"),
            actual: String(entry?.actual ?? entry?.Ottenuto ?? "—"),
            instruction: String(entry?.instruction || entry?.Istruzione || "Riallinea questo campo sul token scelto e salvalo.").trim()
        }));
    }

    function managedActorLinkDiagnosticIcon(category) {
        const value = String(category || "").toLowerCase();
        if (value.includes("oggetto") || value.includes("capacit") || value.includes("incantesimo")) return "fa-wand-sparkles";
        if (value.includes("effetto")) return "fa-burst";
        if (value.includes("token")) return "fa-circle-dot";
        if (value.includes("stato")) return "fa-heart-pulse";
        if (value.includes("statistic") || value.includes("meccanic")) return "fa-sliders";
        return "fa-file-lines";
    }

    function renderManagedActorLinkFailureHelp(command) {
        const diagnostics = normalizeManagedActorLinkFailureDiagnostics(command);
        const error = '<div class="managed-actor-link-error"><i class="fas fa-triangle-exclamation"></i><span>' + escapeHtml(command?.error || "La conversione richiede una nuova verifica.") + '</span></div>';
        if (!diagnostics.length) return error;
        const groups = new Map();
        diagnostics.forEach((entry) => {
            const entries = groups.get(entry.category) || [];
            entries.push(entry);
            groups.set(entry.category, entries);
        });
        const groupsHtml = Array.from(groups.entries()).map(([category, entries]) => {
            const rows = entries.map((entry) => (
                '<article class="managed-actor-link-manual-row">'
                + '<header><span><i class="fas ' + escapeAttr(managedActorLinkDiagnosticIcon(category)) + '"></i><strong>' + escapeHtml(entry.field) + '</strong></span>'
                + (entry.path ? '<code>' + escapeHtml(entry.path) + '</code>' : '') + '</header>'
                + '<div class="managed-actor-link-manual-values">'
                + '<span><em>Sul token scelto</em><code>' + escapeHtml(entry.expected) + '</code></span>'
                + '<i class="fas fa-arrow-right"></i>'
                + '<span><em>Accettato da Foundry</em><code>' + escapeHtml(entry.actual) + '</code></span>'
                + '</div><p><i class="fas fa-screwdriver-wrench"></i>' + escapeHtml(entry.instruction) + '</p></article>'
            )).join("");
            return '<details class="managed-actor-link-manual-group" open><summary><span>' + escapeHtml(category) + '</span><b>' + entries.length + '</b><i class="fas fa-chevron-down"></i></summary><div>' + rows + '</div></details>';
        }).join("");
        return error
            + '<details class="managed-actor-link-manual-help" open>'
            + '<summary><span><i class="fas fa-life-ring"></i><b>Correzione manuale guidata</b><small>Elenco completo: ' + diagnostics.length + ' ' + (diagnostics.length === 1 ? 'campo non conservato' : 'campi non conservati') + '</small></span><i class="fas fa-chevron-down"></i></summary>'
            + '<div class="managed-actor-link-manual-body">'
            + '<p>La conversione \u00E8 stata annullata e il backup ripristinato. Sul <strong>token che avevi scelto</strong>, porta ogni campo dal valore attuale a quello accettato da Foundry e salvalo. Poi richiedi una nuova ispezione e seleziona di nuovo lo stesso token. Se il valore accettato non \u00E8 quello che vuoi conservare, non correggerlo: il caso richiede una modifica al modulo.</p>'
            + '<div class="managed-actor-link-manual-groups">' + groupsHtml + '</div>'
            + '<button type="button" class="managed-command-secondary managed-actor-link-reinspect" data-managed-actor-link-reinspect><i class="fas fa-rotate"></i> Nuova ispezione dopo le correzioni</button>'
            + '</div></details>';
    }
    function renderManagedActorLinkPanel(actor, editable = false) {
        if (String(actor?.actorType || "").toLowerCase() !== "npc" || actor?.permissions?.isEditor !== true) return "";
        const state = getManagedActorLinkState(actor);
        if (!editable && !state.inspection && !state.apply && !state.rollback) return "";
        const inspectionStatus = String(state.inspection?.status || "");
        const applyStatus = String(state.apply?.status || "");
        const awaitingInspection = inspectionStatus === "pending";
        const applying = applyStatus === "pending";
        const rollingBack = state.rollback?.status === "pending";
        const failed = [state.inspection, state.apply, state.rollback].find((command) => ["failed", "conflict"].includes(String(command?.status || "")));
        const review = state.review;
        const sources = Array.isArray(review?.sources) ? review.sources : [];
        const structuralConflicts = sources.filter((source) => source.kind === "token" && source.structuralDifferences).length;
        const rememberedSourceId = state.apply?.document?.sourceId || managedActorLinkPreferredSourceId;
        const defaultSourceId = sources.some((source) => source.id === rememberedSourceId)
            ? rememberedSourceId
            : (sources.find((source) => source.currentScene && !source.structuralDifferences)?.id || sources.find((source) => source.kind === "actor")?.id || sources[0]?.id || "");
        const switchChecked = (state.actual || state.finalizing || Boolean(state.inspection || state.apply)) && !state.restoring;
        const switchDisabled = applying || rollingBack || state.finalizing || state.restoring;
        const status = state.restoring
            ? { icon: "fa-arrows-rotate", title: "Ripristino della scheda", text: "Foundry ha ripristinato il backup; sto rileggendo lo stato delle istanze.", tone: "pending" }
            : rollingBack
                ? { icon: "fa-clock-rotate-left", title: "Ripristino in corso", text: "Foundry sta recuperando Actor e token dal backup completo precedente alla conversione.", tone: "pending" }
            : state.finalizing
            ? { icon: "fa-arrows-rotate", title: "Aggiornamento della scheda", text: "Foundry ha completato la conversione; sto rileggendo automaticamente lo stato condiviso.", tone: "pending" }
            : applying
                ? { icon: "fa-arrows-rotate", title: "Conversione in corso", text: "Foundry sta applicando lo stato selezionato e verificando i token.", tone: "pending" }
            : awaitingInspection
                ? { icon: "fa-magnifying-glass", title: "Foundry sta cercando le istanze", text: "Il flag reale non e ancora stato modificato.", tone: "pending" }
                : review
                    ? { icon: "fa-list-check", title: `${Number(review.tokenCount || 0)} istanze trovate`, text: structuralConflicts ? `${structuralConflicts} istanze contengono differenze strutturali: scegli la fonte e conferma l'unificazione.` : "Scegli quale stato deve diventare quello condiviso.", tone: structuralConflicts ? "warning" : "review" }
                    : state.actual
                        ? { icon: "fa-link", title: "Token collegati", text: "Actor e token condividono lo stesso stato corrente.", tone: "linked" }
                        : { icon: "fa-link-slash", title: "Token indipendenti", text: "Ogni istanza puo conservare uno stato differente.", tone: "idle" };
        return `<section id="managed-actor-link" class="managed-panel managed-panel--wide managed-actor-link-panel is-${status.tone}" data-managed-actor-link-panel>
            <header><div><span class="managed-panel-kicker">Foundry · sicurezza istanze</span><h2><i class="fas fa-diagram-project"></i> Link Actor Data</h2></div><button type="button" class="managed-actor-link-switch" role="switch" aria-checked="${switchChecked}" ${switchDisabled || !editable ? "disabled" : ""} data-managed-actor-link-toggle><span></span><b>${switchChecked ? "Attivo" : "Disattivo"}</b></button></header>
            <div class="managed-actor-link-status"><i class="fas ${status.icon}"></i><span><strong>${escapeHtml(status.title)}</strong><small>${escapeHtml(status.text)}</small></span></div>
            ${failed ? renderManagedActorLinkFailureHelp(failed) : ""}
            ${review ? `<div class="managed-actor-link-review"><div class="managed-actor-link-review-head"><strong>Stato corrente autorevole</strong><span>Ispezione ${escapeHtml(formatUpdatedAt(review.inspectedAt))}</span></div><div class="managed-actor-link-sources">${sources.map((source) => renderManagedActorLinkSource(source, sources.find((entry) => entry.kind === "actor") || sources[0], source.id === defaultSourceId)).join("")}</div>${editable && !failed ? `<div class="managed-actor-link-actions"><button type="button" class="managed-command-secondary" data-managed-actor-link-cancel><i class="fas fa-xmark"></i> Annulla richiesta</button><button type="button" class="managed-command-primary" data-managed-actor-link-apply><i class="fas fa-link"></i> ${structuralConflicts ? "Conferma e uniforma" : "Collega usando questo stato"}</button></div>` : ""}</div>` : ""}
            ${editable && !state.actual && state.inspection && !applying && !review ? `<div class="managed-actor-link-actions"><button type="button" class="managed-command-secondary" data-managed-actor-link-cancel><i class="fas fa-xmark"></i> Annulla richiesta</button></div>` : ""}
        </section>`;
    }

    function syncManagedActorNavigation(actor, fallback = "") {
        const defaultSection = fallback || (new URLSearchParams(window.location.search).has("character") ? "giocatori" : "npcs");
        const relationshipType = getManagedActorRelationshipType(actor);
        const actorType = String(actor?.actorType || "").trim().toLowerCase();
        const playerContext = relationshipType === "player"
            || relationshipType === "companion"
            || actorType === "character"
            || actorType === "player";
        const section = playerContext ? "giocatori" : defaultSection;
        document.documentElement.dataset.campaignSection = section;
        window.CriptaApp?.navigation?.setActiveSection(section);
    }

    function isPrimaryManagedPlayer(actor) {
        return getManagedActorRelationshipType(actor) === "player";
    }

    function renderManagedActor(root, actor, canEdit, editing = false, canManageActor = false) {
        root._managedNpcReaderCleanup?.();
        root._managedNpcReader = null;
        root._managedNpcReaderLoad = null;
        root._managedCompleteEditor = null;
        root._managedCompleteLoad = null;
        root.classList.remove("has-complete-editor");
        root._managedDossierCleanup?.();
        if (managedActorLinkRefreshTimer) window.clearTimeout(managedActorLinkRefreshTimer);
        managedActorLinkRefreshTimer = 0;
        const editMode = Boolean(canEdit && editing);
        const primaryPlayer = isPrimaryManagedPlayer(actor);
        const sharedRuntime = managedActorHasSharedRuntime(actor);
        clearManagedImagePreviews();
        root.classList.toggle("is-editing", editMode);
        root.classList.toggle("is-viewing", !editMode);
        root.classList.toggle("is-npc", String(actor.actorType || "").toLowerCase() === "npc");
        root.classList.toggle("is-npc-folio", !editMode && !primaryPlayer && root.classList.contains("is-npc"));
        root.classList.toggle("is-player-folio", !editMode && (primaryPlayer || ["character", "player"].includes(actor.actorType)));
        root.dataset.managedDirty = "false";
        managedEditorSnapshot = structuredCloneManaged(actor);
        document.querySelectorAll("body > [data-managed-image-lightbox]").forEach((lightbox) => lightbox.remove());
        document.querySelectorAll("body > [data-managed-frame-circle-dialog]").forEach((entry) => {
            if (entry._managedFrameCircleResizeHandler) {
                window.removeEventListener("resize", entry._managedFrameCircleResizeHandler);
            }
            entry._managedFrameCircleResizeObserver?.disconnect?.();
            entry.remove();
        });
        document.body.classList.remove("managed-frame-circle-open");
        document.body.classList.remove("managed-image-lightbox-open");
        const dossierName = formGroup?.owner.name || actor.name || "Actor";
        document.title = `${dossierName} - Cripta di Sangue`;
        const definition = actor.definition || {};
        const attributes = definition.attributes || {};
        const details = definition.details || {};
        const actorDetailsLabel = formatDetails(details);
        const media = actor.media || {};
        const avatarPath = media.avatar?.path || media.token?.path || "";
        root.classList.toggle("has-npc-art", Boolean(avatarPath));
        const tokenPath = media.token?.path || avatarPath;
        const entries = getManagedVisibleEntries(actor);
        const abilities = definition.abilities || {};
        const skills = definition.skills || {};
        const traits = definition.traits || {};
        const effects = Array.isArray(definition.effects) ? definition.effects : [];
        const currency = definition.currency && typeof definition.currency === "object" ? definition.currency : {};
        const merchant = definition.merchant?.enabled ? definition.merchant : null;
        const variants = Array.isArray(media.variants) ? media.variants : [];
        const attackEntries = entries.filter((entry) => ["weapon", "feat"].includes(entry.type));
        const spellEntries = entries.filter((entry) => entry.type === "spell");
        const identityEntries = entries.filter((entry) => String(entry.type || "").toLowerCase() === "race");
        const inventoryEntries = entries.filter((entry) => ["weapon", "equipment", "consumable", "loot", "tool", "container", "backpack", "item"].includes(String(entry.type || "").toLowerCase()));
        for (const command of actor.sync?.commands || []) {
            const item = command.document;
            if (command.kind !== "item.create" || command.status === "applied" || !item?.transferId?.startsWith("ai-drop-")
                || inventoryEntries.some(entry => entry.transferId === item.transferId)) continue;
            inventoryEntries.push({
                name: item.name, type: "loot", campaignItemId: item.campaignItemId, transferId: item.transferId,
                definition: { img: item.img, description: item.system?.description?.value, rarity: item.system?.rarity, quantity: 1 },
                pendingDrop: true,
            });
        }

        root.innerHTML = `
            <nav class="managed-actor-breadcrumb" aria-label="Navigazione scheda">
                <a href="${escapeAttr(buildActorBackLink(actor))}"><i class="fas fa-arrow-left"></i> Torna alla wiki</a>
                <span><i class="fas fa-cloud"></i> Scheda collegata a Foundry</span>
            </nav>
            <section class="managed-actor-hero">
                <div class="managed-actor-art">
                    <div class="managed-actor-aura" aria-hidden="true"></div>
                    <div class="managed-actor-avatar">${renderManagedAvatarArtwork(media, avatarPath, actor.name || "Actor")}</div>
                    ${renderManagedTokenArtwork(tokenPath, actor.name || "Actor")}
                </div>
                <div class="managed-actor-title">
                    <h1>${editMode ? renderManagedActorControl("name", "text", actor.name || "Actor", { className: "managed-actor-name-input" }) : escapeHtml(dossierName)}</h1>
                    ${currentProfile?.role ? `<p class="managed-profile-role">${escapeHtml(currentProfile.role)}</p>` : ""}
                    ${currentProfile?.quote ? `<blockquote class="managed-profile-quote">${escapeHtml(currentProfile.quote)}</blockquote>` : ""}
                    ${renderManagedHeroVitals(attributes, details, actor.runtime || {}, actor.actorType, sharedRuntime, skills.prc?.passive)}
                    ${renderManagedMediaDock(media, actor.name || "Actor")}
                    <div class="managed-actor-chips">
                        ${actorDetailsLabel ? `<span class="managed-chip"><i class="fas fa-dna"></i> ${escapeHtml(actorDetailsLabel)}</span>` : ""}
                        ${!sharedRuntime ? `<span class="managed-chip"><i class="fas fa-dragon"></i> Creatura ? stato per token</span>` : ""}
                        <span class="managed-chip"><i class="fas fa-eye"></i> ${escapeHtml(formatVisibility(actor.visibility))}</span>
                        <span class="managed-chip"><i class="fas fa-code-branch"></i> revisione ${Number(actor.revision || 0)}</span>
                        <span class="managed-chip"><i class="fas fa-clock"></i> ${escapeHtml(formatUpdatedAt(actor.updatedAt))}</span>
                    </div>
                </div>
            </section>
            ${renderManagedCommandBar({ abilities, skills, traits, identityEntries, variants, effects, merchant, attackEntries, spellEntries, inventoryEntries, canEdit, editMode, actor, canManageActor })}
            ${editMode ? '<p class="managed-editor-help">Salva scheda invia statistiche, abilità, oggetti ed effetti modificati. Le nuove creazioni hanno il proprio pulsante Crea. Foundry applica gli invii quando un GM è collegato e la ricezione dal sito è abilitata.</p>' : ""}
            ${editMode && currentProfile && canEdit && currentProfilePermissions.canEdit ? renderManagedProfileEditorToolbar() : ""}
            <div class="managed-actor-panels">
                ${renderManagedActorLinkPanel(actor, Boolean(editMode && actor.permissions?.isEditor === true))}
                ${renderManagedProfileSection(currentProfile, editMode, Boolean(canEdit && currentProfilePermissions.canEdit))}
                ${merchant ? renderManagedMerchantShop(merchant) : ""}
                ${editMode && canManageActor ? renderAdmin(actor) : ""}
                ${renderCoreStats(attributes, details, actor.runtime || {}, actor.actorType, traits, definition.spellSlots || {}, definition.resources || {}, editMode, sharedRuntime)}
                ${renderManagedCurrency(currency, editMode)}
                ${renderAbilities(abilities, editMode)}
                ${primaryPlayer ? `<div id="managed-companions" class="managed-player-extensions managed-player-extensions--companions" data-managed-player-companions></div>` : ""}
                <div id="managed-player-skill-trees" class="managed-player-extensions managed-player-extensions--skill-trees" data-managed-player-skill-trees></div>
                ${renderSkills(skills, editMode)}
                ${renderTraits(traits, editMode, identityEntries)}
                ${renderEntries("Attacchi e capacità", attackEntries, editMode, "managed-capabilities")}
                ${renderEntries("Incantesimi", spellEntries, editMode, "managed-spells")}
                ${renderEntries("Inventario", inventoryEntries, editMode, "managed-inventory")}
                ${variants.length || (editMode && canManageActor) ? renderManagedVariantsEditor(variants, editMode && canManageActor) : ""}
                ${effects.length || editMode ? renderManagedEffects(effects, editMode) : ""}
            </div>
            ${editMode && canManageActor ? renderManagedFrameCircleDialog() : ""}
            ${renderManagedImageLightbox()}
        `;

        setupManagedNpcWorkspace(root, actor, editMode);
        if (!editMode) bindChronicleDossier(root, currentProfile, actor, false);
        if (!editMode) setupReadingEntryIcons(root);
        if (root.classList.contains("is-player-folio")) {
            decorateDossierCover(root.querySelector(".managed-actor-hero .managed-actor-title"), currentProfile, true);
        }
        mountNpcForms(root, actor);
        root.querySelector("[data-npc-automations]:enabled")?.addEventListener("click", async event => {
            const button = event.currentTarget;
            button.disabled = true;
            try {
                const { openNpcPanel } = await import("../shared/khuzoe-blocks/editor/npc-panel.mjs?v=2");
                const active = () => button.isConnected && actor.worldId === currentDocument?.worldId &&
                    actor.actorId === currentDocument?.actorId && currentDocument.permissions?.isEditor === true && !managedEditMode;
                if (active()) {
                    const campaign = () => document.documentElement.dataset.campaign || "default";
                    const initialCampaign=campaign();
                    const bridge = {
                        active,campaign,current:()=>currentDocument,token:getToken,
                        accept(doc,command) {
                            if (!active() || initialCampaign!==campaign()) return;
                            if (doc.revision>=currentDocument.revision) currentDocument=doc;
                            if (command) rememberManagedCommand(command,c=>c.id===command.id);
                            else scheduleManagedCommandRefresh(root);
                        },
                        watch(refresh) {
                            root._npcReviewRefresh=refresh;
                            return () => {
                                if (root._npcReviewRefresh!==refresh) return;
                                delete root._npcReviewRefresh;
                                if (root._npcReviewChanged && active() && !hasManagedUnsavedChanges(root)) {
                                    delete root._npcReviewChanged;
                                    renderManagedActor(root,currentDocument,currentCanEdit,managedEditMode,currentCanManageActor);
                                }
                            };
                        }
                    };
                    await openNpcPanel({app:window.CriptaApp,anchor:button,actor:currentDocument,bridge});
                }
            } catch (error) {
                window.alert("Impossibile aprire le automazioni. " + error.message);
            } finally { button.disabled = false; }
        });
        root.querySelector("[data-khuzoe-rules]")?.addEventListener("click", event => openManagedAutomations(actor,event.currentTarget));
        root.querySelector("[data-managed-save]")?.addEventListener("click", () => saveManagedActorPage(root));
        root.querySelector("[data-managed-profile-lifecycle-action]")?.addEventListener("click", (event) => setManagedProfileLifecycle(root, event.currentTarget.dataset.managedProfileLifecycleAction));
        root.querySelectorAll("[data-managed-edit-toggle]").forEach((button) => button.addEventListener("click", () => toggleManagedEditMode(root, button.dataset.managedEditToggle === "edit")));
        root.querySelectorAll("[data-managed-item-save]").forEach((button) => button.addEventListener("click", () => enqueueManagedItemUpdate(button)));
        root.querySelectorAll("[data-managed-item-delete]").forEach((button) => button.addEventListener("click", () => enqueueManagedItemDelete(button)));
        root.querySelectorAll("[data-managed-item-create]").forEach((button) => button.addEventListener("click", () => enqueueManagedItemCreate(button)));
        root.querySelectorAll("[data-managed-catalog-add]").forEach((button) => button.addEventListener("click", () => enqueueManagedCatalogItem(button)));
        root.querySelectorAll("[data-managed-effect-save]").forEach((button) => button.addEventListener("click", () => enqueueManagedEffectUpdate(button)));
        root.querySelectorAll("[data-managed-effect-delete]").forEach((button) => button.addEventListener("click", () => enqueueManagedEffectDelete(button)));
        root.querySelector("[data-managed-effect-create]")?.addEventListener("click", (event) => enqueueManagedEffectCreate(event.currentTarget));
        root.querySelectorAll('[data-managed-item-type="richtext"]').forEach((editor) => editor.addEventListener("input", () => { editor.dataset.managedDescriptionDirty = "true"; }));
        setupManagedImagePreviews(root);
        setupManagedListAdjustPreviews(root);
        setupManagedFrameCircleEditor(root);
        applyManagedFrameCircleBindings(root, media);
        window.CriptaImageAdjust?.initFrameCircleImages?.(root);
        setupManagedMediaDropZones(root);
        setupManagedDamageMagicControls(root);
        setupManagedCollectionControls(root);
        setupManagedSectionNavigation(root);
        setupManagedStickyLayout(root);
        setupManagedGuidedMechanics(root);
        setupManagedImageLightbox(root);
        setupManagedAbilityGenerator(root);
        setupManagedAvatarFallback(root, actor.media);
        setupManagedProfileEditor(root, editMode);
        setupManagedActorLinkControls(root);
        setupManagedDraftTracking(root, editMode);
        if (!editMode && actor.actorType === "npc") setupManagedReadingView(root);
        if (editMode && actor.actorType === "npc" && currentCanManageActor) setupManagedCompleteEditor(root, actor);
        root._managedNpcUpdateDraft?.();
        scheduleManagedCommandRefresh(root);
        {
            window.CriptaManagedPlayerExtensions?.mount?.({
                companions: root.querySelector("[data-managed-player-companions]"),
                skillTrees: root.querySelector("[data-managed-player-skill-trees]")
            }, actor, { canEdit, editMode, canManageCompanions: Boolean(editMode && actor.permissions?.isEditor) })
                .catch((error) => {
                    console.warn("Alberi e companion non disponibili.", error);
                    const host = root.querySelector("[data-managed-player-skill-trees]");
                    if (host) host.textContent = "Impossibile caricare gli alberi. Ricarica la pagina per riprovare.";
                });
        }
    }

    async function loadCampaignItemCatalog(token = "") {
        try {
            const payload = await window.CriptaApp.api.get("api/data/items", { cache: false, ...(token ? { token } : {}) });
            const includeHidden = currentDocument?.permissions?.isEditor === true;
            campaignItemCatalog = (Array.isArray(payload?.data) ? payload.data : [])
                .filter((item) => item && typeof item === "object" && (item.id || item.name) && item.archived !== true && String(item.status || "").toLowerCase() !== "archived" && (includeHidden || item.hidden !== true))
                .sort((left, right) => String(left.name || "").localeCompare(String(right.name || ""), "it"));
        } catch (error) {
            campaignItemCatalog = [];
            console.warn("Catalogo oggetti di campagna non disponibile.", error);
        }
        return campaignItemCatalog;
    }
    async function loadNpcCategoryRegistry(token = "", force = false) {
        if (!window.CriptaNpcCategories?.load) return npcCategoryRegistry;
        try {
            npcCategoryRegistry = await window.CriptaNpcCategories.load({ token, force });
        } catch (error) {
            console.warn("Registro categorie NPC non disponibile.", error);
            npcCategoryRegistry = { revision: 0, categories: [] };
        }
        return npcCategoryRegistry;
    }

    async function loadManagedActorProfile(actor, token = "") {
        actor = formGroup?.owner || actor;
        managedProfileDirty = false;
        managedProfileFiles.clear();
        managedDecorationFiles.clear();
        clearManagedProfilePreviews();
        try {
            const payload = await window.CriptaApp.api.get(`api/managed-actors/${encodeURIComponent(actor.worldId)}/${encodeURIComponent(actor.actorId)}/profile`, {
                cache: false,
                ...(token ? { token } : {})
            });
            currentProfile = normalizeManagedProfile(payload.data, actor);
            currentProfileCategoryIcon = payload.data?.categoryIcon || "";
            currentProfilePermissions = payload.permissions || { canEdit: false, isEditor: false };
            if (currentProfilePermissions.isEditor === true) {
                try {
                    await loadNpcCategoryRegistry(token);
                } catch (categoryError) {
                    console.warn("Categorie NPC non disponibili; il dossier resta utilizzabile.", categoryError);
                    npcCategoryRegistry = { revision: 0, categories: [] };
                }
            }
            managedProfileSource = payload.source || "profile";
            return currentProfile;
        } catch (error) {
            console.warn("Dossier non accessibile per questa sessione.", error);
            currentProfile = null;
            currentProfileCategoryIcon = "";
            currentProfilePermissions = { canEdit: false, isEditor: false };
            managedProfileSource = "unavailable";
            return null;
        }
    }

    function normalizeManagedMerchantClient(value) {
        const merchant = value && typeof value === "object" ? value : null;
        if (!merchant?.enabled) return null;
        return {
            enabled: true,
            subtitle: String(merchant.subtitle || "").slice(0, 240),
            inventory: (Array.isArray(merchant.inventory) ? merchant.inventory : []).slice(0, 200).map((entry, index) => ({
                id: String(entry?.id || `item-${index + 1}`),
                campaignItemId: sanitizeId(entry?.campaignItemId || ""),
                name: String(entry?.name || "Oggetto"),
                type: String(entry?.type || "item"),
                description: normalizeManagedMerchantDescription(entry?.description),
                price: entry?.price && typeof entry.price === "object" ? entry.price : { value: 0, denomination: "gp" },
                cost: entry?.cost && typeof entry.cost === "object" ? entry.cost : null,
                stock: entry?.stock,
                definition: entry?.definition && typeof entry.definition === "object" ? entry.definition : {}
            }))
        };
    }

    function normalizeManagedProfile(value, actor = {}) {
        const input = value && typeof value === "object" ? value : {};
        const blocks = Array.isArray(input.blocks) ? input.blocks : [];
        const mediaInput = input.media && typeof input.media === "object" ? input.media : {};
        const actorMedia = actor?.media || {};
        const automaticKind = getManagedActorAutomaticKind(actor);
        const kindSource = String(input.kindSource || "automatic").toLowerCase() === "manual" ? "manual" : "automatic";
        const normalizeSlot = (slot) => {
            const source = typeof slot === "string" ? { path: slot } : (slot && typeof slot === "object" ? slot : null);
            return source?.path ? { path: String(source.path), ...(source.presentation ? { presentation: source.presentation } : {}) } : null;
        };
        return {
            schemaVersion: 1,
            id: String(input.id || `${actor.worldId || "world"}:${actor.actorId || "actor"}:profile`),
            campaignId: input.campaignId || window.CriptaApp?.campaigns?.currentId?.() || "cripta-di-sangue",
            worldId: input.worldId || actor.worldId || "",
            actorId: input.actorId || actor.actorId || "",
            legacyCharacterId: sanitizeId(input.legacyCharacterId || ""),
            categoryId: window.CriptaNpcCategories?.normalizeId?.(input.categoryId || input.category || "") || "",
            category: String(input.category || ""),
            name: String(input.name || actor.name || "NPC"),
            role: String(input.role || ""),
            quote: String(input.quote || ""),
            lifeState: normalizeManagedNpcLifeState(input.lifeState, input.status),
            status: String(input.status || ""),
            kind: kindSource === "manual" && String(input.kind || "").toLowerCase() === "creature" ? "creature" : (kindSource === "manual" ? "person" : automaticKind),
            kindSource,
            automaticKind,
            tags: Array.isArray(input.tags) ? Array.from(new Set(input.tags.map((tag) => sanitizeId(tag)).filter(Boolean))).slice(0, 24) : [],
            lifecycle: String(input.lifecycle?.state || "active").toLowerCase() === "archived"
                ? { state: "archived", archivedAt: input.lifecycle?.archivedAt || null, archivedBy: input.lifecycle?.archivedBy || "" }
                : { state: "active", archivedAt: null, archivedBy: "" },
            visibility: { state: normalizeManagedProfileVisibility(input.visibility?.state || input.visibility || "dm") },
            summary: {
                race: String(input.summary?.race || ""),
                birthYear: String(input.summary?.birthYear || input.summary?.birth_year || ""),
                age: String(input.summary?.age || ""),
                height: String(input.summary?.height || ""),
                weight: String(input.summary?.weight || "")
            },
            media: {
                avatar: normalizeSlot(mediaInput.avatar) || normalizeSlot(actorMedia.avatar),
                idle: normalizeSlot(mediaInput.idle) || normalizeSlot(actorMedia.idle),
                hover: normalizeSlot(mediaInput.hover) || normalizeSlot(actorMedia.hover)
            },
            ...(input.decoration && { decoration: input.decoration }),
            merchant: normalizeManagedMerchantClient(input.merchant),
            blocks: blocks.map((block, index) => normalizeManagedProfileBlockClient(block, index)),
            revision: Math.max(0, Number(input.revision || 0)),
            createdAt: input.createdAt || null,
            updatedAt: input.updatedAt || null,
            updatedBy: input.updatedBy || "site"
        };
    }

    function managedProfileFromLegacyClient(character, actor) {
        const legacyBlocks = Array.isArray(character.content_blocks) ? character.content_blocks : (Array.isArray(character.blocks) ? character.blocks : []);
        const images = character.images || {};
        return normalizeManagedProfile({
            legacyCharacterId: character.id || sanitizeId(character.name || ""),
            name: character.name || actor.name,
            role: character.role || character.subtitle || "",
            quote: character.quote || "",
            lifeState: normalizeManagedNpcLifeState(character.lifeState, character.status),
            status: character.status || "",
            category: character.category || character.group || character.faction || "",
            visibility: { state: character.hidden === true ? "dm" : "public" },
            summary: character.summary || {},
            media: { avatar: images.avatar || images.portrait || actor.media?.avatar, idle: images.idle || actor.media?.idle, hover: images.hover || actor.media?.hover },
            blocks: legacyBlocks,
            revision: 0,
            updatedAt: character.updatedAt || null,
            updatedBy: "legacy"
        }, actor);
    }

    function normalizeManagedBannerHeight(value) {
        if (!["number", "string"].includes(typeof value) || value === "") return null;
        const height = Number(value);
        return Number.isFinite(height) && height > 0 ? Math.min(600, Math.max(120, Math.round(height))) : null;
    }

    function normalizeManagedProfileBlockClient(value, index = 0) {
        const block = value && typeof value === "object" ? value : {};
        const allowedTypes = ["lore", "image_box", "banner_box", "custom_box", "secret_dossier"];
        const type = allowedTypes.includes(block.type) ? block.type : (block.image ? "image_box" : "lore");
        let text = String(block.markdownText ?? block.text ?? block.content ?? "");
        if (!text && block.markdownHtml) {
            const scratch = document.createElement("div");
            scratch.innerHTML = String(block.markdownHtml);
            text = scratch.innerText || "";
        }
        return {
            id: sanitizeId(block.id || block.title || `blocco-${index + 1}`) || `blocco-${index + 1}`,
            type,
            title: String(block.title || "Informazioni"),
            icon: String(block.icon || (type === "image_box" ? "fa-book-open" : "fa-scroll")),
            text,
            visibility: normalizeManagedProfileVisibility(block.hidden === true ? "dm" : (block.visibility?.state || block.visibility || "public")),
            image: String(block.image || ""),
            banner: String(block.banner || ""),
            bannerHeight: type === "banner_box" ? normalizeManagedBannerHeight(block.bannerHeight) : null,
            ...(block.chronicle ? { chronicle: block.chronicle } : {}),
            imageCaption: String(block.imageCaption || block.image_caption || ""),
            borderColor: String(block.borderColor || ""),
            tags: Array.isArray(block.tags) ? block.tags.slice() : []
        };
    }

    function normalizeManagedProfileVisibility(value) {
        return String(value || "dm").toLowerCase() === "dm" ? "dm" : "public";
    }

    function normalizeManagedNpcLifeState(value, fallback = "") {
        const state = String(value || fallback || "").trim().toLowerCase();
        if (["none", "nessuno", "nessuna"].includes(state)) return "none";
        if (["alive", "vivo", "viva"].includes(state) || state.includes("viv")) return "alive";
        if (["dead", "morto", "morta"].includes(state) || state.includes("mort")) return "dead";
        return "unknown";
    }

    function renderManagedAccessEditor(profile) {
        if (currentProfilePermissions.isEditor !== true) return "";
        const statsState = String(currentDocument?.visibility?.state || "dm");
        const canManageStats = currentDocument?.permissions?.canManageVisibility === true
            || (currentDocument?.permissions?.canManageVisibility === undefined && currentDocument?.permissions?.isEditor === true);
        return `<div class="managed-profile-access-editor">
            <label><span><i class="fas fa-book-open"></i><b>Informazioni</b><small>Dossier, ruolo, contenuti narrativi e negozio</small></span><select data-managed-profile-field="visibility" aria-label="Visibilita informazioni"><option value="public" ${profile.visibility?.state !== "dm" ? "selected" : ""}>Tutti, anche senza login</option><option value="dm" ${profile.visibility?.state === "dm" ? "selected" : ""}>Solo DM</option></select></label>
            ${canManageStats ? `<label><span><i class="fas fa-shield-halved"></i><b>Statistiche</b><small>Statblock, attacchi, incantesimi e inventario</small></span><select data-managed-visibility aria-label="Visibilita statistiche"><option value="dm" ${statsState === "dm" ? "selected" : ""}>Solo DM</option><option value="owners" ${statsState === "owners" ? "selected" : ""}>Proprietari</option><option value="players" ${statsState === "players" ? "selected" : ""}>Giocatori con login</option><option value="public" ${statsState === "public" ? "selected" : ""}>Tutti, anche senza login</option></select></label>` : ""}
        </div>`;
    }

    function renderManagedProfileOnly(root, profile, skillTreeActor = null) {
        root._managedNpcReaderCleanup?.();
        root._managedNpcReader = null;
        root._managedNpcReaderLoad = null;
        root._managedDossierCleanup?.();
        const media = viewedForm?.media || profile.media || {};
        const avatarPath = media.avatar?.path || media.idle?.path || media.token?.path || "";
        const hasPlayerSkillTrees = isPrimaryManagedPlayer(skillTreeActor);
        // The public breadcrumb identifies the roster even when a guest cannot
        // read the character's trees. Never use presentation context for access.
        const playerCover = hasPlayerSkillTrees || document.documentElement?.dataset?.campaignSection === "giocatori";
        root.classList.add("is-viewing", "is-profile-only", "is-npc");
        root.classList.toggle("is-npc-folio", !playerCover);
        root.classList.toggle("is-player-folio", playerCover);
        root.classList.remove("is-editing", "has-complete-editor", "has-npc-reader");
        root.classList.toggle("has-npc-art", Boolean(avatarPath));
        document.title = `${profile.name || "NPC"} - Cripta di Sangue`;
        root.innerHTML = `<nav class="managed-actor-breadcrumb" aria-label="Navigazione scheda"><a href="../${hasPlayerSkillTrees ? "giocatori" : "npcs"}.html"><i class="fas fa-arrow-left"></i> ${hasPlayerSkillTrees ? "Torna ai giocatori" : playerCover ? "Vai agli NPC" : "Torna agli NPC"}</a></nav>
            <section class="managed-actor-hero managed-actor-hero--profile-only"><div class="managed-actor-art"><div class="managed-actor-aura" aria-hidden="true"></div><div class="managed-actor-avatar">${renderManagedAvatarArtwork(media, avatarPath, profile.name)}</div></div><div class="managed-actor-title"><h1>${escapeHtml(profile.name)}</h1>${profile.role ? `<p class="managed-profile-role">${escapeHtml(profile.role)}</p>` : ""}${profile.quote ? `<blockquote class="managed-profile-quote">${escapeHtml(profile.quote)}</blockquote>` : ""}${renderManagedMedallion(media, profile.name)}</div></section>
            ${hasPlayerSkillTrees ? '<div class="managed-command-bar"><nav class="managed-section-nav" aria-label="Sezioni della scheda"><div><a href="#managed-npc-profile"><i class="fas fa-book-open" aria-hidden="true"></i><span>Dossier</span></a><a href="#managed-player-skill-trees"><i class="fas fa-diagram-project" aria-hidden="true"></i><span>Alberi</span></a></div></nav></div>' : ""}
            <div class="managed-actor-panels">${renderManagedProfileSection(profile, false, false)}${profile.merchant?.enabled ? renderManagedMerchantShop(profile.merchant) : ""}${hasPlayerSkillTrees ? '<div id="managed-player-skill-trees" class="managed-player-extensions managed-player-extensions--skill-trees" data-managed-player-skill-trees></div>' : ""}</div>${renderManagedImageLightbox()}`;
        root.classList.add("is-npc-dossier");
        const portrait = mountStandaloneManagedDossier(root);
        bindChronicleDossier(root, profile, skillTreeActor, false);
        if (viewedForm?.media?.token?.path && portrait) {
            portrait.querySelector(".managed-actor-art")?.insertAdjacentHTML("beforeend", renderManagedTokenArtwork(media.token.path, profile.name));
        }
        mountNpcForms(root, profile);
        setupManagedImageLightbox(root);
        setupManagedAvatarFallback(root, media);
        if (hasPlayerSkillTrees) {
            setupManagedSectionNavigation(root);
            setupManagedStickyLayout(root);
            const host = root.querySelector("[data-managed-player-skill-trees]");
            window.CriptaManagedPlayerExtensions?.mount?.({ skillTrees: host }, skillTreeActor)
                .catch((error) => {
                    console.warn("Alberi non disponibili.", error);
                    if (host?.isConnected) host.textContent = "Impossibile caricare gli alberi. Ricarica la pagina per riprovare.";
                });
        }
    }

    function bindChronicleDossier(root, profile, actor, editing) {
        if (!profile) return;
        const type = isPrimaryManagedPlayer(actor) ? "player" : "npc";
        const panel = root.querySelector(".managed-profile-panel");
        window.CriptaApp?.chronicle?.dossier(panel, type, { ...profile, ownerCharacterId: actor?.ownerCharacterId }, editing);
    }

    function renderManagedProfileSummaryInput(key, label, value) {
        return `<label><span>${escapeHtml(label)}</span><input type="text" data-managed-profile-summary="${escapeAttr(key)}" value="${escapeAttr(value || "")}"></label>`;
    }

    function renderManagedProfileViewBlock(block) {
        const type = block.type || "lore";
        const imagePath = type === "banner_box" ? (block.banner || block.image) : block.image;
        const image = imagePath ? `<button type="button" class="managed-profile-block-image" data-managed-image-open="${escapeAttr(resolveMedia(imagePath))}" data-managed-image-title="${escapeAttr(block.title)}"><img src="${escapeAttr(resolveMedia(imagePath))}" alt="${escapeAttr(block.title)}" loading="lazy" decoding="async"><span><i class="fas fa-expand"></i></span></button>` : "";
        const html = window.CriptaMarkdown?.render?.(block.text || "", { context: type, preserveLineBreaks: true, preserveBlankLines: true, showInlineSecrets: currentProfilePermissions.isEditor === true }) || `<p>${escapeHtml(block.text || "").replace(/\n/g, "<br>")}</p>`;
        const hiddenBadge = block.visibility === "dm" && currentProfilePermissions.isEditor ? `<span class="managed-profile-hidden"><i class="fas fa-eye-slash"></i> Solo DM</span>` : "";
        const bannerHeight = type === "banner_box" ? normalizeManagedBannerHeight(block.bannerHeight) : null;
        return `<article class="managed-profile-block managed-profile-block--${escapeAttr(type)}" data-kc-chapter="${escapeAttr(block.id)}"${block.visibility === "dm" ? " data-dossier-private" : ""}${bannerHeight ? ` style="--managed-banner-height:${bannerHeight}px"` : ""}>${type === "banner_box" ? image : ""}<div class="managed-profile-block-body">${hiddenBadge}<h3><i class="fas ${escapeAttr(block.icon || "fa-scroll")}"></i>${escapeHtml(block.title)}</h3>${type !== "banner_box" ? image : ""}<div class="managed-profile-markdown">${html}</div></div></article>`;
    }

    function renderManagedNpcCategoryField(profile) {
        const normalizeId = window.CriptaNpcCategories?.normalizeId || sanitizeId;
        const assignment = window.CriptaNpcCategories?.normalizeAssignment?.(npcCategoryRegistry, profile.categoryId, profile.category);
        const requestedId = assignment ? assignment.categoryId : normalizeId(profile.categoryId || profile.category || "");
        const resolved = requestedId ? window.CriptaNpcCategories?.resolve?.(npcCategoryRegistry, requestedId, assignment?.category ?? profile.category) : null;
        const selectedId = resolved?.id || requestedId;
        const allCategories = Array.isArray(npcCategoryRegistry?.categories) ? npcCategoryRegistry.categories : [];
        const categories = allCategories.filter((category) => !window.CriptaNpcCategories?.isUncategorized?.(category) && ((!category.archived && !category.mergedInto) || category.id === selectedId));
        const byId = new Map(allCategories.map((category) => [category.id, category]));
        const sortCategories = (items) => [...items].sort((left, right) => left.order - right.order || left.name.localeCompare(right.name, "it"));
        const roots = sortCategories(categories.filter((category) => !category.parentId || !byId.has(category.parentId)));
        const renderedIds = new Set();
        const option = (category, child = false) => {
            renderedIds.add(category.id);
            return `<option value="${escapeAttr(category.id)}" ${category.id === selectedId ? "selected" : ""}>${child ? "↳ " : ""}${escapeHtml(category.name)}${category.archived ? " (archiviata)" : ""}</option>`;
        };
        const treeOptions = roots.map((rootCategory) => {
            const children = sortCategories(categories.filter((category) => category.parentId === rootCategory.id));
            return `${option(rootCategory)}${children.length ? `<optgroup label="Sottocategorie di ${escapeAttr(rootCategory.name)}">${children.map((category) => option(category, true)).join("")}</optgroup>` : ""}`;
        }).join("");
        const orphanOptions = sortCategories(categories.filter((category) => !renderedIds.has(category.id))).map((category) => option(category, Boolean(category.parentId))).join("");
        const hasSelected = categories.some((category) => category.id === selectedId);
        const fallbackOption = selectedId && !hasSelected
            ? `<option value="${escapeAttr(selectedId)}" selected>${escapeHtml(profile.category || selectedId)}</option>`
            : "";
        return `<div class="managed-profile-category-picker">
            <label><span>Categoria / sottocategoria</span><select data-managed-profile-field="categoryId"><option value="">Senza categoria</option>${fallbackOption}${treeOptions}${orphanOptions}</select></label>
            <button type="button" data-managed-category-create><i class="fas fa-plus"></i><span>Nuova</span></button>
            <a href="../npcs.html?manageCategories=1"><i class="fas fa-folder-tree"></i><span>Gestisci</span></a>
        </div>`;
    }

    function renderManagedProfileSection(profile, editMode = false, canEdit = false) {
        if (!profile) return "";
        const blocks = Array.isArray(profile.blocks) ? profile.blocks : [];
        const canManageProfileLink = currentProfilePermissions.isEditor === true && !isPrimaryManagedPlayer(currentDocument);
        const summaryEntries = [["Razza", profile.summary?.race], ["Anno di nascita", profile.summary?.birthYear], ["Età", profile.summary?.age], ["Altezza", profile.summary?.height], ["Peso", profile.summary?.weight]].filter(([, value]) => String(value || "").trim());
        const legacyLink = !isPrimaryManagedPlayer(currentDocument) && profile.legacyCharacterId ? `./character.html?id=${encodeURIComponent(profile.legacyCharacterId)}&type=npc&legacy=1` : "";
        if (editMode && canEdit) {
            return `<section id="managed-profile" class="managed-panel managed-panel--wide managed-profile-panel is-editing-profile" data-managed-profile>
                <header class="managed-profile-header"><div><span class="managed-panel-kicker">Dossier narrativo</span><h2><i class="fas fa-book-open"></i> Storia e informazioni</h2></div>${legacyLink ? `<a class="managed-profile-legacy-link" href="${escapeAttr(legacyLink)}"><i class="fas fa-clock-rotate-left"></i> Versione precedente</a>` : ""}</header>
                ${renderManagedAccessEditor(profile)}
                ${managedDecorationFiles.size ? '<p class="managed-save-status">La decorazione del dossier è in bozza.</p>' : ''}
                <div class="managed-profile-meta-editor">
                    <label><span>Ruolo o soprannome</span><input type="text" data-managed-profile-field="role" value="${escapeAttr(profile.role)}" placeholder="Es. La Giullare"></label>
                    <label><span>Stato</span><select data-managed-profile-field="lifeState"><option value="none" ${profile.lifeState === "none" ? "selected" : ""}>Nessuno</option><option value="alive" ${profile.lifeState === "alive" ? "selected" : ""}>Vivo</option><option value="dead" ${profile.lifeState === "dead" ? "selected" : ""}>Morto</option><option value="unknown" ${profile.lifeState === "unknown" ? "selected" : ""}>Ignoto</option></select></label>
                    <label><span>Nota sullo stato</span><input type="text" data-managed-profile-field="status" value="${escapeAttr(profile.status)}" placeholder="Facoltativa, es. disperso"></label>
                    ${canManageProfileLink ? `<label><span>Classificazione nella lista</span><select data-managed-profile-field="kind"><option value="automatic" ${profile.kindSource !== "manual" ? "selected" : ""}>Automatica da Link Actor (${profile.automaticKind === "creature" ? "Bestiario" : "NPC"})</option><option value="person" ${profile.kindSource === "manual" && profile.kind !== "creature" ? "selected" : ""}>Forza nella sezione NPC</option><option value="creature" ${profile.kindSource === "manual" && profile.kind === "creature" ? "selected" : ""}>Forza nel Bestiario</option></select></label>` : ""}
                    ${canManageProfileLink ? `<label><span>Capacita e tag</span><input type="text" data-managed-profile-field="tags" value="${escapeAttr((profile.tags || []).join(", "))}" placeholder="mercante, boss, missioni"></label>` : ""}
                    ${canManageProfileLink ? renderManagedNpcCategoryField(profile) : ""}
                    ${canManageProfileLink ? '<label><span>ID wiki collegato</span><input type="text" data-managed-profile-field="legacyCharacterId" value="' + escapeAttr(profile.legacyCharacterId) + '" placeholder="zara"></label>' : ""}
                    <label class="managed-profile-field-wide managed-profile-quote-editor"><span>Citazione</span><div><i class="fas fa-quote-left" aria-hidden="true"></i><textarea rows="3" data-managed-profile-field="quote" placeholder="Una frase rappresentativa">${escapeHtml(profile.quote)}</textarea></div></label>
                </div>
                <div class="managed-profile-summary-editor">${renderManagedProfileSummaryInput("race", "Razza", profile.summary?.race)}${renderManagedProfileSummaryInput("birthYear", "Anno di nascita", profile.summary?.birthYear)}${renderManagedProfileSummaryInput("age", "Eta", profile.summary?.age)}${renderManagedProfileSummaryInput("height", "Altezza", profile.summary?.height)}${renderManagedProfileSummaryInput("weight", "Peso", profile.summary?.weight)}</div>
                ${profile.lifecycle?.state === "archived" ? `<div class="managed-profile-archive-notice"><i class="fas fa-eye-slash"></i><span><strong>Nascosto dal sito</strong><small>Questo NPC resta conservato e sincronizzato, ma compare soltanto nell\'Archivio del DM.</small></span></div>` : ""}
                <div class="managed-profile-block-editor" data-managed-profile-blocks>${blocks.length ? `${renderManagedProfileInsertRow(0)}${blocks.map((block, index) => `${renderManagedProfileEditorBlock(block, index)}${renderManagedProfileInsertRow(index + 1)}`).join("")}` : `<div class="managed-profile-empty"><i class="fas fa-feather-pointed"></i><strong>Nessun blocco</strong><span>Aggiungi il primo capitolo del dossier.</span></div>`}</div>
            </section>`;
        }
        const content = blocks.length ? `<div class="managed-profile-block-grid">${blocks.map(renderManagedProfileViewBlock).join("")}</div>` : `<div class="managed-profile-empty"><i class="fas fa-book"></i><strong>Dossier ancora vuoto</strong><span>Le informazioni narrative verranno aggiunte qui.</span></div>`;
        return `<section id="managed-profile" class="managed-panel managed-panel--wide managed-profile-panel" data-managed-profile>
            <header class="managed-profile-header"><div><span class="managed-panel-kicker">Dossier</span><h2><i class="fas fa-book-open"></i> Storia e informazioni</h2></div>${canEdit && legacyLink ? `<a class="managed-profile-legacy-link" href="${escapeAttr(legacyLink)}"><i class="fas fa-clock-rotate-left"></i> Versione precedente</a>` : ""}</header>
            ${summaryEntries.length ? `<dl class="managed-profile-summary">${summaryEntries.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("")}</dl>` : ""}${content}
        </section>`;
    }

    function renderManagedProfileEditorToolbar() {
        return `<div class="managed-profile-editor-toolbar managed-profile-editor-toolbar--persistent" data-managed-profile-toolbar><div><strong>Blocchi del dossier</strong><span>Aggiungi in fondo oppure usa i separatori per scegliere il punto esatto.</span></div><div>${renderManagedProfileAddButtons()}</div></div>`;
    }

    function getManagedProfileBlockTypeMeta(type) {
        return ({
            lore: { label: "Testo", icon: "fa-align-left", title: "Nuove informazioni", visibility: "public", blockIcon: "fa-scroll" },
            image_box: { label: "Immagine", icon: "fa-image", title: "Nuova immagine", visibility: "public", blockIcon: "fa-book-open" },
            custom_box: { label: "Riquadro", icon: "fa-message", title: "Nuovo riquadro", visibility: "public", blockIcon: "fa-message" },
            banner_box: { label: "Banner", icon: "fa-panorama", title: "Nuovo banner", visibility: "public", blockIcon: "fa-panorama" },
            secret_dossier: { label: "Segreto", icon: "fa-user-secret", title: "Dossier segreto", visibility: "dm", blockIcon: "fa-user-secret" }
        })[type] || { label: "Blocco", icon: "fa-scroll", title: "Nuove informazioni", visibility: "public", blockIcon: "fa-scroll" };
    }

    function renderManagedProfileAddButtons(index = null) {
        return ["lore", "image_box", "custom_box", "banner_box", "secret_dossier"].map((type) => {
            const meta = getManagedProfileBlockTypeMeta(type);
            const indexAttribute = Number.isInteger(index) ? ` data-managed-profile-add-index="${index}"` : "";
            return `<button type="button" data-managed-profile-add="${type}"${indexAttribute}><i class="fas ${meta.icon}"></i>${escapeHtml(meta.label)}</button>`;
        }).join("");
    }

    function renderManagedProfileInsertRow(index) {
        return `<div class="managed-profile-insert-row"><details><summary><i class="fas fa-plus"></i><span>Inserisci qui</span></summary><div>${renderManagedProfileAddButtons(index)}</div></details></div>`;
    }

    function getManagedProfileBlockExcerpt(block) {
        const text = String(block?.text || "")
            .replace(/%%|==|\*\*|__|[*_#>`~]/g, "")
            .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target, label) => label || target)
            .replace(/\s+/g, " ")
            .trim();
        if (!text) return "Blocco ancora vuoto";
        return text.length > 120 ? `${text.slice(0, 117).trim()}...` : text;
    }

    function renderManagedBannerEditor(block, preview) {
        if (block.type !== "banner_box") return "";
        const height = normalizeManagedBannerHeight(block.bannerHeight);
        return `<section class="managed-banner-editor" data-managed-banner-editor aria-label="Scorcio del banner">
            <div class="managed-banner-controls">
                <label><span>Altezza intestazione <output data-managed-banner-height-label>${height ? `${height} px` : "Auto"}</output></span><input type="range" min="120" max="600" step="1" value="${height || 240}" data-managed-banner-height aria-label="Altezza intestazione in pixel"></label>
                <button type="button" data-managed-banner-auto aria-pressed="${height === null}">Auto</button>
                <input type="hidden" data-managed-profile-block-field="bannerHeight" value="${height || ""}">
            </div>
            ${preview ? `<div class="managed-banner-frame" data-managed-banner-preview${height ? ` style="--managed-banner-height:${height}px"` : ""}><img src="${escapeAttr(preview)}" alt="Anteprima dello scorcio di ${escapeAttr(block.title)}"></div>` : ""}
        </section>`;
    }

    function setupManagedBannerEditors(section, markDirty) {
        section.querySelectorAll("[data-managed-banner-editor]").forEach((editor) => {
            const slider = editor.querySelector("[data-managed-banner-height]");
            const field = editor.querySelector('[data-managed-profile-block-field="bannerHeight"]');
            const label = editor.querySelector("[data-managed-banner-height-label]");
            const auto = editor.querySelector("[data-managed-banner-auto]");
            const preview = editor.querySelector("[data-managed-banner-preview]");
            const update = (height) => {
                field.value = height || "";
                label.textContent = height ? `${height} px` : "Auto";
                auto.setAttribute("aria-pressed", String(height === null));
                if (height) preview?.style.setProperty("--managed-banner-height", `${height}px`);
                else preview?.style.removeProperty("--managed-banner-height");
                markDirty();
            };
            slider.addEventListener("input", () => update(normalizeManagedBannerHeight(slider.value)));
            auto.addEventListener("click", () => { slider.value = "240"; update(null); });
        });
    }

    function renderManagedProfileEditorBlock(block, index) {
        const imageValue = block.type === "banner_box" ? (block.banner || block.image || "") : (block.image || "");
        const preview = getManagedProfilePreview(block) || (imageValue ? resolveMedia(imageValue) : "");
        const needsImage = Boolean(preview) || ["image_box", "banner_box", "secret_dossier"].includes(block.type);
        const illustrateButton = `<button type="button" class="managed-command-secondary" data-dossier-illustrate="${escapeAttr(block.id)}"><i class="fas fa-wand-magic-sparkles" aria-hidden="true"></i> Genera illustrazione con AI</button>`;
        const richTextHtml = window.CriptaRichTextEditor?.markdownToHtml?.(block.text || "", { context: block.type, preserveBlankLines: true, showInlineSecrets: true }) || window.CriptaMarkdown?.render?.(block.text || "", { context: block.type, preserveLineBreaks: true, preserveBlankLines: true, showInlineSecrets: true }) || `<p>${escapeHtml(block.text || "").replace(/\n/g, "<br>")}</p>`;
        const richTextToolbar = window.CriptaRichTextEditor?.toolbarHtml?.() || "";
        const expanded = managedProfileOpenBlockId === null ? index === 0 : managedProfileOpenBlockId === block.id;
        const typeMeta = getManagedProfileBlockTypeMeta(block.type);
        const visibilityLabel = block.visibility === "dm" ? "Solo DM" : "Tutti";
        if (String(currentDocument?.actorType || "").toLowerCase() === "npc") {
            return `<article class="managed-profile-edit-block managed-npc-edit-chapter ${expanded ? "is-expanded" : "is-collapsed"}" data-managed-profile-block data-managed-profile-block-id="${escapeAttr(block.id)}">
                <header class="managed-profile-edit-block-head">
                    <button type="button" class="managed-profile-drag" draggable="true" data-managed-profile-drag="${escapeAttr(block.id)}" aria-label="Trascina ${escapeAttr(block.title)}"><i class="fas fa-grip-vertical" aria-hidden="true"></i></button>
                    <span class="managed-edit-chapter-number" aria-hidden="true">${String(index + 1).padStart(2, "0")}</span>
                    <button type="button" class="managed-profile-block-toggle" data-managed-profile-toggle aria-expanded="${expanded}" aria-controls="managed-edit-chapter-${escapeAttr(block.id)}"><span><strong>${escapeHtml(block.title || `Capitolo ${index + 1}`)}</strong><small><b>${escapeHtml(typeMeta.label)}</b><b class="${block.visibility === "dm" ? "is-dm" : ""}">${visibilityLabel}</b><em>${escapeHtml(getManagedProfileBlockExcerpt(block))}</em></small></span><i class="fas fa-chevron-${expanded ? "up" : "down"}" aria-hidden="true"></i></button>
                    <details class="managed-edit-chapter-actions"><summary aria-label="Azioni per ${escapeAttr(block.title || `Capitolo ${index + 1}`)}"><i class="fas fa-ellipsis" aria-hidden="true"></i><span>Azioni</span></summary><div>
                        <button type="button" data-managed-profile-duplicate><i class="fas fa-copy" aria-hidden="true"></i>Duplica</button>
                        <button type="button" data-managed-profile-move="up" ${index === 0 ? "disabled" : ""}><i class="fas fa-arrow-up" aria-hidden="true"></i>Sposta su</button>
                        <button type="button" data-managed-profile-move="down"><i class="fas fa-arrow-down" aria-hidden="true"></i>Sposta giù</button>
                        <button type="button" class="is-danger" data-managed-profile-delete><i class="fas fa-trash" aria-hidden="true"></i>Elimina</button>
                    </div></details>
                </header>
                <div id="managed-edit-chapter-${escapeAttr(block.id)}" class="managed-profile-edit-block-content" ${expanded ? "" : "hidden"}>
                    <input type="hidden" data-managed-profile-block-field="id" value="${escapeAttr(block.id)}">
                    <div class="managed-profile-block-fields">
                        <label><span>Titolo del capitolo</span><input type="text" data-managed-profile-block-field="title" value="${escapeAttr(block.title)}" placeholder="Dai un titolo al capitolo"></label>
                        <label><span>Chi può leggerlo</span><select data-managed-profile-block-field="visibility" ${currentProfilePermissions.isEditor === true ? "" : "disabled"}><option value="public" ${block.visibility !== "dm" ? "selected" : ""}>Tutti</option><option value="dm" ${block.visibility === "dm" ? "selected" : ""}>Solo DM</option></select></label>
                    </div>
                    <div class="managed-edit-chapter-workspace ${preview ? "has-image" : ""}">
                        <div class="managed-profile-text-editor"><span>Testo</span><div class="managed-profile-rich-text" data-managed-profile-rich-text>${richTextToolbar}<textarea hidden data-rich-text-source data-managed-profile-block-field="text">${escapeHtml(block.text)}</textarea><div class="managed-profile-markdown managed-profile-rich-text-editor" contenteditable="true" role="textbox" aria-label="Testo di ${escapeAttr(block.title || `Capitolo ${index + 1}`)}" aria-multiline="true" spellcheck="true" data-rich-text-editor>${richTextHtml || "<p><br></p>"}</div></div></div>
                        <aside class="managed-edit-chapter-options" aria-label="Immagine e formato del capitolo">
                            <details class="managed-edit-chapter-image" ${preview ? "open" : ""}><summary><i class="fas fa-image" aria-hidden="true"></i>Immagine<i class="fas fa-chevron-down" aria-hidden="true"></i></summary><div class="managed-profile-image-editor">
                                <label class="managed-profile-image-drop" data-managed-profile-image-drop="${escapeAttr(block.id)}" for="managed-chapter-image-${escapeAttr(block.id)}">${preview ? `<img data-managed-profile-image-preview src="${escapeAttr(preview)}" alt="Immagine di ${escapeAttr(block.title)}">` : '<i class="fas fa-cloud-arrow-up" aria-hidden="true"></i><span>Trascina qui un’immagine</span>'}</label>
                                <div class="managed-edit-image-buttons"><label class="managed-profile-file-button"><span>${preview ? "Sostituisci" : "Scegli immagine"}</span><input id="managed-chapter-image-${escapeAttr(block.id)}" type="file" accept="image/*" data-managed-profile-image-file="${escapeAttr(block.id)}"></label>${preview ? '<button type="button" data-managed-profile-image-remove>Rimuovi</button>' : ""}</div>
                                ${illustrateButton}
                                <details class="managed-edit-image-url"><summary>Usa un indirizzo immagine</summary><label><span>URL o percorso</span><input type="text" data-managed-profile-block-field="image" value="${escapeAttr(imageValue)}" placeholder="https://…"></label></details>
                            </div></details>
                            <details class="managed-edit-chapter-format"><summary>Formato e icona<i class="fas fa-chevron-down" aria-hidden="true"></i></summary><div>
                                <label><span>Formato</span><select data-managed-profile-block-field="type">${["lore", "image_box", "custom_box", "banner_box", "secret_dossier"].map((type) => `<option value="${type}" ${block.type === type ? "selected" : ""}>${escapeHtml(getManagedProfileBlockTypeMeta(type).label)}</option>`).join("")}</select></label>
                                <label><span>Icona</span><input type="text" data-managed-profile-block-field="icon" value="${escapeAttr(block.icon)}" placeholder="fa-scroll"></label>
                            </div></details>
                        </aside>
                    </div>
                    ${renderManagedBannerEditor(block, preview)}
                </div>
            </article>`;
        }
        return `<article class="managed-profile-edit-block ${expanded ? "is-expanded" : "is-collapsed"}" data-managed-profile-block data-managed-profile-block-id="${escapeAttr(block.id)}">
            <div class="managed-profile-edit-block-head"><button type="button" class="managed-profile-drag" draggable="true" data-managed-profile-drag="${escapeAttr(block.id)}" aria-label="Trascina ${escapeAttr(block.title)}"><i class="fas fa-grip-vertical"></i></button><button type="button" class="managed-profile-block-toggle" data-managed-profile-toggle aria-expanded="${expanded ? "true" : "false"}"><span><strong>${escapeHtml(block.title || `Blocco ${index + 1}`)}</strong><small><b><i class="fas ${typeMeta.icon}"></i>${escapeHtml(typeMeta.label)}</b><b class="${block.visibility === "dm" ? "is-dm" : ""}"><i class="fas ${block.visibility === "dm" ? "fa-eye-slash" : "fa-eye"}"></i>${visibilityLabel}</b><em>${escapeHtml(getManagedProfileBlockExcerpt(block))}</em></small></span><i class="fas fa-chevron-${expanded ? "up" : "down"}" aria-hidden="true"></i></button><div><button type="button" data-managed-profile-duplicate aria-label="Duplica blocco"><i class="fas fa-copy"></i></button><button type="button" data-managed-profile-move="up" aria-label="Sposta su"><i class="fas fa-arrow-up"></i></button><button type="button" data-managed-profile-move="down" aria-label="Sposta giu"><i class="fas fa-arrow-down"></i></button><button type="button" class="is-danger" data-managed-profile-delete aria-label="Elimina blocco"><i class="fas fa-trash"></i></button></div></div>
            <div class="managed-profile-edit-block-content" ${expanded ? "" : "hidden"}>
            <input type="hidden" data-managed-profile-block-field="id" value="${escapeAttr(block.id)}">
            <div class="managed-profile-block-fields">
                <label><span>Tipo</span><select data-managed-profile-block-field="type"><option value="lore" ${block.type === "lore" ? "selected" : ""}>Testo</option><option value="image_box" ${block.type === "image_box" ? "selected" : ""}>Immagine e testo</option><option value="custom_box" ${block.type === "custom_box" ? "selected" : ""}>Riquadro</option><option value="banner_box" ${block.type === "banner_box" ? "selected" : ""}>Banner</option><option value="secret_dossier" ${block.type === "secret_dossier" ? "selected" : ""}>Dossier segreto</option></select></label>
                <label><span>Visibilita</span><select data-managed-profile-block-field="visibility" ${currentProfilePermissions.isEditor === true ? "" : "disabled"}><option value="public" ${block.visibility !== "dm" ? "selected" : ""}>Tutti</option><option value="dm" ${block.visibility === "dm" ? "selected" : ""}>Solo DM</option></select></label>
                <label class="managed-profile-field-grow"><span>Titolo</span><input type="text" data-managed-profile-block-field="title" value="${escapeAttr(block.title)}"></label>
                <label><span>Icona</span><input type="text" data-managed-profile-block-field="icon" value="${escapeAttr(block.icon)}" placeholder="fa-scroll"></label>
            </div>
            ${needsImage ? `<div class="managed-profile-image-editor"><div class="managed-profile-image-drop" data-managed-profile-image-drop="${escapeAttr(block.id)}">${preview ? `<img data-managed-profile-image-preview src="${escapeAttr(preview)}" alt="">` : `<i class="fas fa-image"></i><span>Trascina immagine</span>`}</div><div><label><span>Percorso immagine</span><input type="text" data-managed-profile-block-field="image" value="${escapeAttr(imageValue)}"></label><label class="managed-profile-file-button"><i class="fas fa-cloud-arrow-up"></i><span>Scegli immagine</span><input type="file" accept="image/*" data-managed-profile-image-file="${escapeAttr(block.id)}"></label></div></div>` : ""}
            ${illustrateButton}
            <div class="managed-profile-text-editor"><span>Testo del blocco</span><div class="managed-profile-rich-text" data-managed-profile-rich-text>${richTextToolbar}<textarea hidden data-rich-text-source data-managed-profile-block-field="text">${escapeHtml(block.text)}</textarea><div class="managed-profile-markdown managed-profile-rich-text-editor" contenteditable="true" role="textbox" aria-multiline="true" spellcheck="true" data-rich-text-editor>${richTextHtml || "<p><br></p>"}</div><div class="managed-rich-text-hint"><span><i class="fas fa-turn-down"></i> Invio crea un nuovo paragrafo; Maiusc + Invio va a capo.</span><span>Incolla testo senza trascinarti dietro stili estranei.</span></div></div></div>
            </div>
        </article>`;
    }

    function getManagedProfilePreview(block) {
        const file = managedProfileFiles.get(block.id);
        if (!file) return "";
        if (!managedProfilePreviewUrls.has(block.id)) managedProfilePreviewUrls.set(block.id, URL.createObjectURL(file));
        return managedProfilePreviewUrls.get(block.id);
    }

    function clearManagedProfilePreviews() {
        managedProfilePreviewUrls.forEach((url) => URL.revokeObjectURL(url));
        managedProfilePreviewUrls.clear();
    }

    async function createManagedNpcCategory(root, markDirty) {
        const name = String(window.prompt("Nome della nuova categoria NPC:", "") || "").trim();
        if (!name) return;
        const id = window.CriptaNpcCategories?.normalizeId?.(name) || sanitizeId(name);
        if (!id) return;
        let category = (npcCategoryRegistry.categories || []).find((entry) => entry.id === id);
        if (category?.archived) {
            window.alert("Questa categoria e archiviata. Riattivala dal gestore categorie.");
            return;
        }
        if (!category) {
            const maxOrder = Math.max(0, ...(npcCategoryRegistry.categories || []).map((entry) => Number(entry.order) || 0));
            const nextCategories = [...(npcCategoryRegistry.categories || []), { id, name, parentId: "", order: maxOrder + 10, color: "#b99a45", icon: "fa-folder-open", archived: false, mergedInto: "" }];
            try {
                npcCategoryRegistry = await window.CriptaNpcCategories.save(nextCategories, npcCategoryRegistry.revision, { token: getToken() });
                category = npcCategoryRegistry.categories.find((entry) => entry.id === id);
            } catch (error) {
                await loadNpcCategoryRegistry(getToken(), true);
                window.alert(error.message || "Creazione categoria fallita.");
                return;
            }
        }
        const select = root.querySelector('[data-managed-profile-field="categoryId"]');
        if (!select || !category) return;
        if (!Array.from(select.options).some((option) => option.value === category.id)) select.add(new Option(category.name, category.id));
        select.value = category.id;
        markDirty();
    }

    function setupManagedNpcProfileEditorLayout(root, section) {
        if (!root.classList.contains("is-npc") || section.querySelector(".managed-profile-edit-overview")) return;
        const meta = section.querySelector(".managed-profile-meta-editor");
        const summary = section.querySelector(".managed-profile-summary-editor");
        const blocks = section.querySelector("[data-managed-profile-blocks]");
        if (!meta || !blocks) return;
        const overview = document.createElement("div");
        overview.className = "managed-profile-edit-overview";
        const heading = section.querySelector(".managed-profile-header");
        if (heading) {
            heading.querySelector("h2").textContent = "Identità e dati";
            const jump = document.createElement("a");
            jump.href = "#managed-profile-chapters-editor";
            jump.className = "managed-edit-chapters-jump";
            jump.textContent = "Vai ai capitoli ↓";
            heading.append(jump);
            overview.append(heading);
        }
        const organization = document.createElement("details");
        organization.className = "managed-profile-edit-organization";
        organization.innerHTML = '<summary><span>Organizzazione e visibilità</span><i class="fas fa-chevron-down" aria-hidden="true"></i></summary><div class="managed-profile-organization-fields"></div>';
        const organizationFields = organization.lastElementChild;
        ["kind", "tags", "legacyCharacterId"].forEach((name) => {
            const field = meta.querySelector(`[data-managed-profile-field="${name}"]`)?.closest("label");
            if (field) organizationFields.append(field);
        });
        const category = meta.querySelector(".managed-profile-category-picker");
        if (category) organizationFields.prepend(category);
        const access = section.querySelector(".managed-profile-access-editor");
        if (access) organizationFields.append(access);
        overview.append(meta);
        if (summary) {
            const facts = document.createElement("fieldset");
            facts.className = "managed-profile-edit-facts";
            facts.innerHTML = "<legend>Dati del personaggio</legend>";
            facts.append(summary);
            overview.append(facts);
        }
        const chapters = document.createElement("section");
        chapters.className = "managed-profile-edit-chapters";
        chapters.id = "managed-profile-chapters-editor";
        chapters.setAttribute("aria-labelledby", "managed-profile-chapters-heading");
        let toolbar = root.querySelector("[data-managed-profile-toolbar]");
        if (!toolbar) {
            toolbar = document.createElement("div");
            toolbar.className = "managed-profile-editor-toolbar";
            toolbar.dataset.managedProfileToolbar = "";
        }
        toolbar.innerHTML = `<div><h2 id="managed-profile-chapters-heading">Capitoli</h2><span>Apri un capitolo per modificarlo.</span></div><details class="managed-profile-add-menu"><summary><i class="fas fa-plus" aria-hidden="true"></i>Aggiungi capitolo</summary><div>${renderManagedProfileAddButtons()}</div></details>`;
        chapters.append(toolbar, blocks);
        section.prepend(overview);
        if (organizationFields.children.length) section.append(organization);
        section.append(chapters);
    }

    function setupManagedProfileEditor(root, editMode) {
        const section = root.querySelector("[data-managed-profile]");
        if (!section || !editMode || !currentProfilePermissions.canEdit) return;
        setupManagedNpcProfileEditorLayout(root, section);
        bindChronicleDossier(root, currentProfile, currentDocument, true);
        const toolbar = root.querySelector('[data-managed-profile-toolbar]');
        if (toolbar && !toolbar.querySelector('[data-dossier-ai]')) {
            const button = document.createElement('button');
            button.type = 'button';
            button.dataset.dossierAi = '';
            button.className = 'managed-command-secondary';
            button.textContent = 'Da appunti a dossier';
            button.addEventListener('click', () => openManagedDossierAi(root).catch(error => window.alert(error.message)));
            toolbar.append(button);
        }
        section.querySelectorAll('[data-dossier-illustrate]').forEach(button => button.addEventListener('click', () =>
            openManagedDossierAi(root, button.dataset.dossierIllustrate).catch(error => window.alert(error.message))));
        const markDirty = () => { managedProfileDirty = true; root.dataset.managedDirty = "true"; };
        section.addEventListener("change", event => {
            if (event.target.matches("[data-kc-mode], [data-kc-approve]")) markDirty();
        });
        setupManagedBannerEditors(section, markDirty);
        const actorNameControl = root.querySelector('[data-managed-actor-path="name"]');
        if (actorNameControl && actorNameControl.dataset.managedProfileNameBound !== "true") {
            actorNameControl.dataset.managedProfileNameBound = "true";
            actorNameControl.addEventListener("input", markDirty);
        }
        section.querySelectorAll("input:not([data-managed-visibility]), textarea, select:not([data-managed-visibility])").forEach((control) => control.addEventListener("input", markDirty));
        section.querySelectorAll("select:not([data-managed-visibility])").forEach((control) => control.addEventListener("change", markDirty));
        section.querySelector("[data-managed-category-create]")?.addEventListener("click", () => {
            createManagedNpcCategory(root, markDirty);
        });
        section.querySelectorAll("[data-managed-profile-rich-text]").forEach((shell) => {
            window.CriptaRichTextEditor?.mount?.(shell, { onChange: markDirty });
        });
        section.querySelectorAll("[data-managed-profile-toggle]").forEach((button) => button.addEventListener("click", () => {
            const blockNode = button.closest("[data-managed-profile-block]");
            const id = blockNode?.dataset.managedProfileBlockId || "";
            if (!id) return;
            const viewportTop = blockNode.getBoundingClientRect().top;
            const shouldExpand = button.getAttribute("aria-expanded") !== "true";
            managedProfileOpenBlockId = shouldExpand ? id : "";
            const previousOverflowAnchor = section.style.overflowAnchor;
            const previousRootScrollBehavior = document.documentElement.style.scrollBehavior;
            const previousBodyScrollBehavior = document.body.style.scrollBehavior;
            section.style.overflowAnchor = "none";
            document.documentElement.style.scrollBehavior = "auto";
            document.body.style.scrollBehavior = "auto";
            section.querySelectorAll("[data-managed-profile-block]").forEach((candidate) => {
                const expanded = shouldExpand && candidate === blockNode;
                candidate.classList.toggle("is-expanded", expanded);
                candidate.classList.toggle("is-collapsed", !expanded);
                const candidateToggle = candidate.querySelector("[data-managed-profile-toggle]");
                candidateToggle?.setAttribute("aria-expanded", expanded ? "true" : "false");
                const chevron = candidateToggle?.querySelector(".fa-chevron-up, .fa-chevron-down");
                chevron?.classList.toggle("fa-chevron-up", expanded);
                chevron?.classList.toggle("fa-chevron-down", !expanded);
                const content = candidate.querySelector(".managed-profile-edit-block-content");
                if (content) content.hidden = !expanded;
            });
            const offset = blockNode.getBoundingClientRect().top - viewportTop;
            if (Math.abs(offset) > 0.5) window.scrollTo(window.scrollX, Math.max(0, window.scrollY + offset));
            window.requestAnimationFrame(() => {
                section.style.overflowAnchor = previousOverflowAnchor;
                document.documentElement.style.scrollBehavior = previousRootScrollBehavior;
                document.body.style.scrollBehavior = previousBodyScrollBehavior;
            });
        }));
        section.querySelectorAll('[data-managed-profile-block-field="type"]').forEach((select) => select.addEventListener("change", () => {
            currentProfile = collectManagedProfileFromRoot(root);
            rerenderManagedProfileSection(root);
        }));
        root.querySelectorAll("[data-managed-profile-add]").forEach((button) => {
            if (button.dataset.managedProfileAddBound === "true") return;
            button.dataset.managedProfileAddBound = "true";
            button.addEventListener("click", () => {
            currentProfile = collectManagedProfileFromRoot(root);
            const type = button.dataset.managedProfileAdd || "lore";
            const meta = getManagedProfileBlockTypeMeta(type);
            const id = uniqueManagedProfileBlockId(type === "image_box" ? "immagine" : type === "secret_dossier" ? "segreto" : "informazioni");
            const requestedIndex = Number(button.dataset.managedProfileAddIndex);
            const insertAt = button.dataset.managedProfileAddIndex !== undefined && Number.isInteger(requestedIndex)
                ? Math.max(0, Math.min(currentProfile.blocks.length, requestedIndex))
                : currentProfile.blocks.length;
            currentProfile.blocks.splice(insertAt, 0, normalizeManagedProfileBlockClient({ id, type, title: meta.title, icon: meta.blockIcon, visibility: meta.visibility, text: "" }, insertAt));
            managedProfileOpenBlockId = id;
            markDirty();
            rerenderManagedProfileSection(root);
            window.requestAnimationFrame(() => {
                const block = root.querySelector('[data-managed-profile-block-id=\"' + CSS.escape(id) + '\"]');
                block?.scrollIntoView({ behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ? "auto" : "smooth", block: "center" });
                block?.querySelector('[data-managed-profile-block-field=\"title\"]')?.focus({ preventScroll: true });
            });
            });
        });
        section.querySelectorAll("[data-managed-profile-duplicate]").forEach((button) => button.addEventListener("click", () => {
            const sourceId = button.closest("[data-managed-profile-block]")?.dataset.managedProfileBlockId || "";
            if (!sourceId) return;
            currentProfile = collectManagedProfileFromRoot(root);
            const sourceIndex = currentProfile.blocks.findIndex((block) => block.id === sourceId);
            if (sourceIndex < 0) return;
            const source = currentProfile.blocks[sourceIndex];
            const id = uniqueManagedProfileBlockId(`${source.id || "blocco"}-copia`);
            const duplicate = normalizeManagedProfileBlockClient({ ...structuredClone(source), id, title: `${source.title || "Informazioni"} (copia)` }, sourceIndex + 1);
            currentProfile.blocks.splice(sourceIndex + 1, 0, duplicate);
            const pendingFile = managedProfileFiles.get(sourceId);
            if (pendingFile) managedProfileFiles.set(id, pendingFile);
            managedProfileOpenBlockId = id;
            markDirty();
            rerenderManagedProfileSection(root);
            window.requestAnimationFrame(() => root.querySelector(`[data-managed-profile-block-id="${CSS.escape(id)}"]`)?.scrollIntoView({ behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ? "auto" : "smooth", block: "center" }));
        }));
        section.querySelectorAll("[data-managed-profile-delete]").forEach((button) => button.addEventListener("click", () => {
            if (!window.confirm("Eliminare questo blocco dal dossier?")) return;
            const id = button.closest("[data-managed-profile-block]")?.dataset.managedProfileBlockId;
            currentProfile = collectManagedProfileFromRoot(root);
            const deletedIndex = currentProfile.blocks.findIndex((block) => block.id === id);
            currentProfile.blocks = currentProfile.blocks.filter((block) => block.id !== id);
            if (managedProfileOpenBlockId === id) managedProfileOpenBlockId = currentProfile.blocks[Math.min(Math.max(0, deletedIndex), currentProfile.blocks.length - 1)]?.id || "";
            managedProfileFiles.delete(id);
            const previewUrl = managedProfilePreviewUrls.get(id);
            if (previewUrl) URL.revokeObjectURL(previewUrl);
            managedProfilePreviewUrls.delete(id);
            markDirty();
            rerenderManagedProfileSection(root);
        }));
        section.querySelectorAll("[data-managed-profile-move]").forEach((button) => button.addEventListener("click", () => {
            const id = button.closest("[data-managed-profile-block]")?.dataset.managedProfileBlockId;
            moveManagedProfileBlock(root, id, button.dataset.managedProfileMove === "up" ? -1 : 1);
        }));
        section.querySelectorAll("[data-managed-profile-image-file]").forEach((input) => input.addEventListener("change", () => {
            const file = input.files?.[0];
            if (file) assignManagedProfileFile(root, input.dataset.managedProfileImageFile, file);
        }));
        section.querySelectorAll("[data-managed-profile-image-remove]").forEach((button) => button.addEventListener("click", () => {
            const block = button.closest("[data-managed-profile-block]");
            const id = block.dataset.managedProfileBlockId;
            block.querySelector('[data-managed-profile-block-field="image"]').value = "";
            const savedBlock = currentProfile?.blocks.find((entry) => entry.id === id);
            if (savedBlock) { savedBlock.image = ""; savedBlock.banner = ""; }
            managedProfileFiles.delete(id);
            const previewUrl = managedProfilePreviewUrls.get(id);
            if (previewUrl) URL.revokeObjectURL(previewUrl);
            managedProfilePreviewUrls.delete(id);
            currentProfile = collectManagedProfileFromRoot(root);
            markDirty();
            rerenderManagedProfileSection(root);
        }));
        if (root.classList.contains("is-npc")) section.querySelectorAll('[data-managed-profile-block-field="image"]').forEach((input) => input.addEventListener("change", () => {
            const id = input.closest("[data-managed-profile-block]").dataset.managedProfileBlockId;
            managedProfileFiles.delete(id);
            const previewUrl = managedProfilePreviewUrls.get(id);
            if (previewUrl) URL.revokeObjectURL(previewUrl);
            managedProfilePreviewUrls.delete(id);
            currentProfile = collectManagedProfileFromRoot(root);
            rerenderManagedProfileSection(root);
        }));
        section.querySelectorAll("[data-managed-profile-image-drop]").forEach((drop) => {
            drop.addEventListener("dragover", (event) => { event.preventDefault(); drop.classList.add("is-dragover"); });
            drop.addEventListener("dragleave", () => drop.classList.remove("is-dragover"));
            drop.addEventListener("drop", (event) => {
                event.preventDefault();
                drop.classList.remove("is-dragover");
                const file = Array.from(event.dataTransfer?.files || []).find((entry) => entry.type.startsWith("image/"));
                if (file) assignManagedProfileFile(root, drop.dataset.managedProfileImageDrop, file);
            });
        });
        let draggedId = "";
        section.querySelectorAll("[data-managed-profile-drag]").forEach((handle) => handle.addEventListener("dragstart", (event) => {
            draggedId = handle.dataset.managedProfileDrag || "";
            event.dataTransfer.effectAllowed = "move";
        }));
        section.querySelectorAll("[data-managed-profile-block]").forEach((blockNode) => {
            blockNode.addEventListener("dragover", (event) => { if (draggedId) event.preventDefault(); });
            blockNode.addEventListener("drop", (event) => {
                event.preventDefault();
                const targetId = blockNode.dataset.managedProfileBlockId || "";
                if (!draggedId || !targetId || draggedId === targetId) return;
                currentProfile = collectManagedProfileFromRoot(root);
                const from = currentProfile.blocks.findIndex((block) => block.id === draggedId);
                const to = currentProfile.blocks.findIndex((block) => block.id === targetId);
                if (from < 0 || to < 0) return;
                const [moved] = currentProfile.blocks.splice(from, 1);
                currentProfile.blocks.splice(to, 0, moved);
                markDirty();
                rerenderManagedProfileSection(root);
            });
        });
    }

    function assignManagedProfileFile(root, id, file) {
        if (!id || !file) return;
        currentProfile = collectManagedProfileFromRoot(root);
        stageManagedProfileFile(id, file);
        managedProfileDirty = true;
        root.dataset.managedDirty = "true";
        rerenderManagedProfileSection(root);
    }

    function stageManagedProfileFile(id, file) {
        const previousUrl = managedProfilePreviewUrls.get(id);
        if (previousUrl) URL.revokeObjectURL(previousUrl);
        managedProfilePreviewUrls.delete(id);
        managedProfileFiles.set(id, file);
    }

    function moveManagedProfileBlock(root, id, direction) {
        currentProfile = collectManagedProfileFromRoot(root);
        const index = currentProfile.blocks.findIndex((block) => block.id === id);
        const target = index + direction;
        if (index < 0 || target < 0 || target >= currentProfile.blocks.length) return;
        [currentProfile.blocks[index], currentProfile.blocks[target]] = [currentProfile.blocks[target], currentProfile.blocks[index]];
        managedProfileDirty = true;
        root.dataset.managedDirty = "true";
        rerenderManagedProfileSection(root);
    }

    function uniqueManagedProfileBlockId(base, used = new Set((currentProfile?.blocks || []).map((block) => block.id))) {
        const root = sanitizeId(base || "blocco") || "blocco";
        let candidate = root;
        let suffix = 2;
        while (used.has(candidate)) candidate = `${root}-${suffix++}`;
        return candidate;
    }

    function getManagedDossierOwnerMedia(profile) {
        const ownerKey = `${profile.worldId}:${profile.actorId}`;
        if (!formGroup || viewedForm?.key === ownerKey) return currentDocument?.media;
        return formGroup.forms.find(form => form.key === ownerKey)?.media;
    }

    function collectManagedProfileFromRoot(root) {
        const section = root.querySelector("[data-managed-profile]");
        if (!section || !currentProfile) return structuredClone(currentProfile || {});
        const next = structuredClone(currentProfile);
        const field = (name, fallback = "") => section.querySelector(`[data-managed-profile-field="${CSS.escape(name)}"]`)?.value ?? fallback;
        next.role = field("role");
        next.lifeState = normalizeManagedNpcLifeState(field("lifeState", currentProfile.lifeState || "unknown"));
        const actorName = String(root.querySelector('[data-managed-actor-path="name"]')?.value || "").trim();
        if (actorName && (!formGroup || viewedForm.key === `${next.worldId}:${next.actorId}`)) next.name = actorName;
        next.status = field("status", currentProfile.status || "");
        const kindMode = field("kind", currentProfile.kindSource === "manual" ? currentProfile.kind : "automatic");
        next.kindSource = kindMode === "automatic" ? "automatic" : "manual";
        next.automaticKind = currentProfile.automaticKind || getManagedActorAutomaticKind(currentDocument);
        next.kind = next.kindSource === "automatic" ? next.automaticKind : (kindMode === "creature" ? "creature" : "person");
        next.tags = Array.from(new Set(field("tags", (currentProfile.tags || []).join(","))
            .split(",").map((tag) => sanitizeId(tag)).filter(Boolean))).slice(0, 24);
        next.lifecycle = { ...currentProfile.lifecycle, state: field("lifecycle", currentProfile.lifecycle?.state || "active") === "archived" ? "archived" : "active" };
        next.categoryId = window.CriptaNpcCategories?.normalizeId?.(field("categoryId", currentProfile.categoryId || "")) || "";
        const selectedCategory = window.CriptaNpcCategories?.resolve?.(npcCategoryRegistry, next.categoryId, currentProfile.category);
        next.category = next.categoryId ? String(selectedCategory?.name || currentProfile.category || "").trim() : "";
        next.quote = field("quote");
        next.legacyCharacterId = sanitizeId(field("legacyCharacterId", currentProfile.legacyCharacterId || ""));
        next.visibility = { state: normalizeManagedProfileVisibility(field("visibility", currentProfile.visibility?.state || "dm")) };
        next.summary = {};
        section.querySelectorAll("[data-managed-profile-summary]").forEach((input) => { next.summary[input.dataset.managedProfileSummary] = input.value; });
        const previousBlocks = new Map((currentProfile.blocks || []).map((block) => [block.id, block]));
        next.blocks = Array.from(section.querySelectorAll("[data-managed-profile-block]")).map((node, index) => {
            const value = (name) => node.querySelector(`[data-managed-profile-block-field="${CSS.escape(name)}"]`)?.value ?? "";
            const type = value("type") || "lore";
            const imageValue = value("image");
            const heightField = node.querySelector('[data-managed-profile-block-field="bannerHeight"]');
            const previous = { ...(previousBlocks.get(value("id")) || {}) };
            const mode = node.querySelector("[data-kc-mode]")?.value;
            if (mode) previous.chronicle = mode === "protected" ? undefined : {
                mode, approved: [...node.querySelectorAll("[data-kc-approve]:checked")].map(input => input.value)
            };
            return normalizeManagedProfileBlockClient({ ...previous, id: value("id") || `blocco-${index + 1}`, type, title: value("title") || "Informazioni", icon: value("icon") || "fa-scroll", visibility: value("visibility") || "public", text: value("text"), ...(type === "banner_box" ? { banner: imageValue, bannerHeight: heightField ? heightField.value : previous.bannerHeight } : { image: imageValue }) }, index);
        });
        const media = getManagedDossierOwnerMedia(next);
        if (media) next.media = {
            avatar: media.avatar || next.media?.avatar || null,
            idle: media.idle || next.media?.idle || null,
            hover: media.hover || next.media?.hover || null
        };
        return next;
    }

    function rerenderManagedProfileSection(root) {
        const previous = root.querySelector("[data-managed-profile]");
        if (!previous) return;
        const template = document.createElement("template");
        template.innerHTML = renderManagedProfileSection(currentProfile, managedEditMode, Boolean(currentCanEdit && currentProfilePermissions.canEdit)).trim();
        const replacement = template.content.firstElementChild;
        if (!replacement) return;
        // This control belongs to the actor draft, not to the narrative profile being rebuilt.
        const visibility = previous.querySelector("[data-managed-visibility]");
        if (visibility) replacement.querySelector("[data-managed-visibility]")?.replaceWith(visibility);
        const organizationOpen = previous.querySelector(".managed-profile-edit-organization")?.open;
        previous.replaceWith(replacement);
        setupManagedProfileEditor(root, managedEditMode);
        const organization = replacement.querySelector(".managed-profile-edit-organization");
        if (organization) organization.open = Boolean(organizationOpen);
        setupManagedImageLightbox(root);
        root._managedNpcUpdateDraft?.();
    }

    async function saveManagedActorPage(root) {
        const status = root.querySelector("[data-managed-status]");
        const button = root.querySelector("[data-managed-save]");
        const token = getToken();
        if (!token || managedSaveInProgress) return;
        managedSaveInProgress = true;
        button.disabled = true;
        let saved = 0;
        try {
            root._managedCompleteEditor?.validate();
            // Validate every existing editor before sending the first change.
            const actorHasChanges = collectManagedActorPatches(root).length > 0
                || (currentCanManageActor && hasManagedPresentationChanges(root, managedEditorSnapshot || currentDocument));
            const editors = [];
            for (const kind of ["item", "effect"]) {
                for (const form of root.querySelectorAll(`[data-managed-${kind}-form]`)) {
                    const entity = kind === "item" ? findCurrentManagedItem(form.dataset.managedTransferId, form.dataset.managedItemId)
                        : findCurrentManagedEffect(form.dataset.managedEffectId, form.dataset.managedEffectClientId);
                    const command = entity && (kind === "item" ? findManagedItemCommand(entity) : findManagedEffectCommand(entity));
                    if (collectManagedEntityPatches(form, kind, command).length || form.querySelector("[data-managed-item-icon]")?.files?.length) {
                        editors.push({ kind, form });
                    }
                }
            }
            root.inert = true;
            if (root._managedCompleteEditor?.dirty()) {
                status.textContent = "Invio modifiche alla scheda...";
                await root._managedCompleteEditor.save();
                saved += 1;
            }
            if (currentProfilePermissions.canEdit && (managedProfileDirty || managedProfileSource === "legacy")) {
                status.textContent = "Salvataggio dossier...";
                await saveManagedActorProfile(root, token);
                saved += 1;
            }
            if (actorHasChanges) {
                if (!await saveManagedActorPresentation(root)) return;
                saved += 1;
            }
            for (const { kind, form } of editors) {
                const send = kind === "item" ? enqueueManagedItemUpdate : enqueueManagedEffectUpdate;
                if (!await send(form.querySelector(`[data-managed-${kind}-save]`))) {
                    status.textContent = "Alcune modifiche non sono state inviate. La bozza è conservata: controlla l'elemento segnalato.";
                    return;
                }
                saved += 1;
            }
            const remaining = hasManagedUnsavedChanges(root);
            root.dataset.managedDirty = remaining ? "true" : "false";
            status.textContent = remaining ? "Modifiche salvate. Completa le nuove creazioni con il pulsante Crea."
                : saved ? "Modifiche salvate sul sito. Gli invii a Foundry sono indicati nella sincronizzazione."
                    : "Nessuna modifica da salvare.";
            refreshManagedCommandIndicators(root);
        } catch (error) {
            console.error("Salvataggio scheda non completato", error);
            status.textContent = `${error.message || "Salvataggio non completato"} La bozza è conservata.`;
        } finally {
            managedSaveInProgress = false;
            root.inert = false;
            button.disabled = false;
            root._managedNpcUpdateDraft?.();
            scheduleManagedCommandRefresh(root);
        }
    }

    async function saveManagedActorProfile(root, token) {
        const next = collectManagedProfileFromRoot(root);
        const nextRevision = Number(currentProfile?.revision || 0) + 1;
        for (const [slot, file] of managedDecorationFiles) {
            const blob = slot === "paper" ? await fileToWebp(file, 1800, true) : file;
            const folder = `managed-actors/${sanitizeId(next.worldId)}/${sanitizeId(next.actorId)}/lore/decoration`;
            const prefix = slot === "engraving" ? "engraving-alpha" : slot;
            const payload = await window.CriptaMedia.uploadBlob(blob, { folder, campaignId:next.campaignId,
                fileName:`${prefix}-${await dossierImageHash(blob)}.webp`, token });
            next.decoration = { ...next.decoration, [slot]:payload.path };
        }
        for (const block of next.blocks) {
            const file = managedProfileFiles.get(block.id);
            if (!file) continue;
            const path = await uploadManagedProfileImage(file, block.id, nextRevision, token);
            if (block.type === "banner_box") block.banner = path;
            else block.image = path;
        }
        const payload = await window.CriptaApp.api.post(`api/managed-actors/${encodeURIComponent(next.worldId)}/${encodeURIComponent(next.actorId)}/profile`, {
            expectedRevision: Number(currentProfile?.revision || 0),
            data: next
        }, { token });
        const savedProfile = normalizeManagedProfile(payload.data, formGroup?.owner || currentDocument || next);
        if ([...managedDecorationFiles.keys()].some(slot => savedProfile.decoration?.[slot] !== next.decoration[slot])) {
            currentProfile = { ...next, revision:savedProfile.revision };
            throw new Error("Il server non ha conservato la decorazione. L’immagine è ancora nella bozza.");
        }
        const savedBlocks = new Map(savedProfile.blocks.map(block => [block.id, block]));
        const lostBannerHeight = next.blocks.some(block => block.type === "banner_box"
            && normalizeManagedBannerHeight(block.bannerHeight) !== normalizeManagedBannerHeight(savedBlocks.get(block.id)?.bannerHeight));
        if (lostBannerHeight) {
            currentProfile = { ...next, revision: savedProfile.revision };
            throw new Error("Il server non ha conservato l'altezza del banner. Pubblica il Worker aggiornato e riprova: la scelta resta nella bozza.");
        }
        currentProfile = savedProfile;
        currentProfilePermissions = { ...currentProfilePermissions, canEdit: true };
        managedProfileSource = "profile";
        managedProfileDirty = false;
        const uploadedImages = managedProfileFiles.size > 0 || managedDecorationFiles.size > 0;
        managedProfileFiles.clear();
        managedDecorationFiles.clear();
        clearManagedProfilePreviews();
        if (uploadedImages) rerenderManagedProfileSection(root);
    }

    async function setManagedProfileLifecycle(root, state) {
        if (!currentProfile || currentProfilePermissions.isEditor !== true || isPrimaryManagedPlayer(currentDocument)) return;
        const nextState = state === "archived" ? "archived" : "active";
        if (managedProfileDirty || root.dataset.managedDirty === "true") {
            window.alert("Salva prima le modifiche aperte, poi nascondi o ripristina l\'NPC.");
            return;
        }
        if (nextState === "archived") {
            const actorName = currentProfile.name || currentDocument?.name || "questo NPC";
            const confirmed = window.confirm('Nascondere "' + actorName + '" dal sito?\n\nScomparir\u00e0 da lista, ricerca e pagine pubbliche. Statistiche, immagini, dati salvati e Actor Foundry rimarranno intatti e potrai ripristinarlo dall\'Archivio.');
            if (!confirmed) return;
        }
        const token = getToken();
        if (!token) { window.alert("Accedi come DM per modificare la visibilit\u00e0 dell\'NPC."); return; }
        const button = root.querySelector("[data-managed-profile-lifecycle-action]");
        if (button) {
            button.disabled = true;
            button.innerHTML = '<i class="fas fa-spinner fa-spin"></i><span>' + (nextState === "archived" ? "Nascondo..." : "Ripristino...") + "</span>";
        }
        try {
            const next = structuredClone(currentProfile);
            next.lifecycle = { ...(next.lifecycle || {}), state: nextState };
            const payload = await window.CriptaApp.api.post("api/managed-actors/" + encodeURIComponent(next.worldId) + "/" + encodeURIComponent(next.actorId) + "/profile", {
                expectedRevision: Number(currentProfile.revision || 0),
                data: next
            }, { token });
            currentProfile = normalizeManagedProfile(payload.data, formGroup?.owner || currentDocument || next);
            managedProfileSource = "profile";
            managedProfileDirty = false;
            root.dataset.managedDirty = "false";
            window.CriptaApp.api.clearCache?.();
            if (nextState === "archived") {
                window.location.assign(buildActorBackLink(currentDocument));
                return;
            }
            renderManagedActor(root, currentDocument, currentCanEdit, managedEditMode, currentCanManageActor);
            const status = root.querySelector("[data-managed-status]");
            if (status) status.textContent = "NPC nuovamente visibile sul sito.";
        } catch (error) {
            console.error("Aggiornamento archivio NPC fallito", error);
            window.alert(error.message || "Non \u00e8 stato possibile aggiornare la visibilit\u00e0 dell\'NPC.");
            if (button) button.disabled = false;
        }
    }

    async function dossierImageHash(blob) {
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
        return Array.from(digest.slice(0,12), byte => byte.toString(16).padStart(2,'0')).join('');
    }

    async function uploadManagedProfileImage(file, blockId, revision, token) {
        const blob = await fileToWebp(file, 1800);
        const folder = `managed-actors/${sanitizeId(currentProfile.worldId)}/${sanitizeId(currentProfile.actorId)}/lore`;
        // Two editors can upload different proposals before either profile revision is saved.
        const suffix = await dossierImageHash(blob);
        const filename = `${sanitizeId(blockId).slice(0,64)}-r${Math.max(1, Math.floor(Number(revision) || 1))}-${suffix}.webp`;
        const form = new FormData();
        form.set("campaignId", window.CriptaApp.campaigns.currentId());
        form.set("folder", folder);
        form.set("filename", filename);
        form.set("file", new File([blob], filename, { type: "image/webp" }));
        const url = new URL(window.CriptaApp.urls.api("media/upload"));
        url.searchParams.set("folder", folder);
        url.searchParams.set("campaign", window.CriptaApp.campaigns.currentId());
        const response = await fetch(url.toString(), { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form });
        const payload = await response.json().catch(() => null);
        if (!response.ok || payload?.ok === false) throw new Error(payload?.error || "Upload immagine dossier fallito");
        return payload.path || `media/${payload.key}`;
    }
    function renderManagedAvatarArtwork(media, avatarPath, actorName) {
        if (!avatarPath) return renderImage("", actorName);
        const url = resolveMedia(avatarPath);
        const cors = url.startsWith(window.CriptaApp?.config?.workerOrigin + "/media/") ? ' crossorigin="anonymous"' : "";
        return `
            <button type="button" class="managed-avatar-button" data-managed-image-open="${escapeAttr(url)}" data-managed-image-title="Avatar · ${escapeAttr(actorName)}" aria-label="Apri l'avatar di ${escapeAttr(actorName)} a schermo intero">
                <span class="managed-avatar-stack">
                    <img class="managed-actor-avatar-layer is-base" data-managed-avatar-layer${cors} src="${escapeAttr(url)}" alt="Avatar di ${escapeAttr(actorName)}" loading="eager" decoding="async" draggable="false">
                </span>
                <span class="managed-image-zoom-hint" aria-hidden="true"><i class="fas fa-expand"></i></span>
            </button>`;
    }

    function setupManagedAvatarFallback(root, media) {
        const image = root.querySelector(".managed-avatar-button [data-managed-avatar-layer]");
        const trigger = root.querySelector(".managed-avatar-button");
        if (!image || !trigger) return;
        if (root.classList.contains("is-viewing")) {
            const fit = () => window.CriptaRosterMedia?.fitAvatar?.(image);
            image.addEventListener("load", fit);
            if (image.complete && image.naturalWidth) fit();
        }
        const originalPath = String(media?.avatar?.path || "");
        const fallbackPaths = [media?.idle?.path, media?.hover?.path, media?.token?.path]
            .map((path) => String(path || "").trim())
            .filter((path, index, paths) => path && path !== originalPath && paths.indexOf(path) === index);
        if (!fallbackPaths.length) return;
        let cursor = 0;
        const useNextFallback = () => {
            const path = fallbackPaths[cursor++];
            if (!path) return;
            const url = resolveMedia(path);
            image.dataset.managedAvatarFallback = path;
            image.src = url;
            trigger.dataset.managedImageOpen = url;
            trigger.dataset.managedImageTitle = "Immagine alternativa";
        };
        image.addEventListener("error", useNextFallback);
        if (image.complete && image.naturalWidth === 0) queueMicrotask(useNextFallback);
    }

    function managedMedallionImage(media) {
        if (media?.idle?.path) return media.idle;
        if (!media?.hover?.path) return null;
        return media.token?.path ? media.token : media.hover;
    }

    function renderManagedMediaDock(media, actorName) {
        const portrait = renderManagedMedallion(media, actorName);
        return portrait ? `<div class="managed-actor-media-dock">${portrait}</div>` : "";
    }

    function renderManagedMedallion(media, actorName) {
        const descriptor = managedMedallionImage(media);
        if (!descriptor) return "";
        const src = escapeAttr(resolveMedia(descriptor.path));
        const name = escapeAttr(actorName);
        return `<figure class="managed-actor-site-animation">
            <button type="button" class="managed-site-animation-button" data-managed-image-open="${src}" data-managed-image-title="Medaglione · ${name}" aria-label="Apri il medaglione di ${name} a schermo intero">
                <span class="managed-site-animation-stack"><img class="managed-site-animation-layer is-rest" src="${src}" alt="" decoding="async" draggable="false" style="${renderManagedPresentationStyle(descriptor)}"></span>
                <span class="managed-image-zoom-hint" aria-hidden="true"><i class="fas fa-expand"></i></span>
            </button>
            <figcaption><i class="fas fa-circle-user" aria-hidden="true"></i> Medaglione</figcaption>
        </figure>`;
    }

    function renderManagedTokenArtwork(tokenPath, actorName) {
        if (!tokenPath) return "";
        const tokenUrl = resolveMedia(tokenPath);
        const video = window.CriptaRosterMedia?.videoMarkup?.(tokenUrl, actorName);
        return `<figure class="managed-actor-token"><button type="button" class="managed-token-button" data-managed-image-open="${escapeAttr(tokenUrl)}" data-managed-image-title="Token · ${escapeAttr(actorName)}" aria-label="Apri il token di ${escapeAttr(actorName)} a schermo intero">${video || `<img src="${escapeAttr(tokenUrl)}" alt="Token di ${escapeAttr(actorName)}" loading="eager" decoding="async" draggable="false">`}<span class="managed-image-zoom-hint" aria-hidden="true"><i class="fas fa-expand"></i></span></button><figcaption>Token mappa</figcaption></figure>`;
    }


    function normalizeManagedFrameCircle(descriptor) {
        return window.CriptaImageAdjust?.normalizeFrameCircle?.(descriptor?.presentation?.frameCircle) || null;
    }

    function applyManagedFrameCircleBindings(root, media) {
        const image = root.querySelector(".managed-site-animation-layer.is-rest");
        if (!image) return;
        const host = root.querySelector(".managed-site-animation-stack");
        if (host) host.dataset.frameCircleHost = "true";
        window.CriptaImageAdjust?.setFrameCircleDataset?.(image, normalizeManagedFrameCircle(managedMedallionImage(media)));
    }

    function renderManagedPresentationStyle(descriptor) {
        const presentation = descriptor?.presentation || {};
        const finiteOr = (value, fallback) => Number.isFinite(Number(value)) ? Number(value) : fallback;
        const x = Math.min(100, Math.max(0, finiteOr(presentation.x, 50)));
        const y = Math.min(100, Math.max(0, finiteOr(presentation.y, 50)));
        const scale = Math.min(3, Math.max(.5, finiteOr(presentation.scale, 1)));
        return `--managed-layer-x:${x}%;--managed-layer-y:${y}%;--managed-layer-scale:${scale};`;
    }

    function renderManagedImageLightbox() {
        return `<div class="managed-image-lightbox" data-managed-image-lightbox hidden role="dialog" aria-modal="true" aria-label="Anteprima immagine"><button type="button" class="managed-image-lightbox-backdrop" data-managed-image-close aria-label="Chiudi anteprima"></button><figure><button type="button" class="managed-image-lightbox-close" data-managed-image-close aria-label="Chiudi"><i class="fas fa-xmark"></i></button><span class="managed-image-lightbox-stage"><img class="managed-image-lightbox-layer is-rest" data-managed-image-lightbox-image src="" alt=""></span><figcaption data-managed-image-lightbox-title></figcaption></figure></div>`;
    }

    // Foundry references can be present even when the icon is absent from the wiki.
    function setupReadingEntryIcons(root) {
        root.querySelectorAll(".managed-entry-media > img, .managed-entry > img, .managed-npc-capability-heading > img").forEach((img) => {
            const showFallback = () => {
                const inventory = img.parentElement?.classList.contains("managed-entry-media");
                const placeholder = document.createElement("i");
                placeholder.className = `managed-entry-icon fas ${inventory ? "fa-box-open" : "fa-dice-d20"}`;
                placeholder.setAttribute("aria-hidden", "true");
                img.replaceWith(placeholder);
            };
            if (!img.complete) img.addEventListener("error", showFallback, { once: true });
            else if (!img.naturalWidth) showFallback();
        });
    }

    function setupManagedImageLightbox(root) {
        const lightbox = root.querySelector("[data-managed-image-lightbox]");
        const image = lightbox?.querySelector("[data-managed-image-lightbox-image]");
        const title = lightbox?.querySelector("[data-managed-image-lightbox-title]");
        if (!lightbox || !image || !title) return;
        document.body.append(lightbox);
        let previousFocus = null;
        const close = () => {
            if (lightbox.hidden) return;
            lightbox.classList.remove("is-visible");
            lightbox.hidden = true;
            document.body.classList.remove("managed-image-lightbox-open");
            image.parentElement?.querySelector("cripta-token-video")?.remove();
            image.hidden = false;
            image.removeAttribute("src");
            previousFocus?.focus?.();
        };
        const open = (trigger) => {
            const src = String(trigger.dataset.managedImageOpen || "").trim();
            if (!src) return;
            previousFocus = trigger;
            const label = String(trigger.dataset.managedImageTitle || "Immagine");
            const video = window.CriptaRosterMedia?.tokenVideo?.(src, label);
            image.hidden = Boolean(video);
            if (video) {
                image.after(video);
            } else {
                window.CriptaRosterMedia?.fitAvatar?.(image, trigger.querySelector("[data-managed-avatar-layer]"));
                image.src = src;
                image.alt = label;
            }
            title.textContent = label;
            lightbox.hidden = false;
            document.body.classList.add("managed-image-lightbox-open");
            requestAnimationFrame(() => lightbox.classList.add("is-visible"));
            lightbox.focus({ preventScroll: true });
        };
        const clickHandler = (event) => {
            const trigger = event.target.closest?.("[data-managed-image-open]");
            if (!trigger || !root.contains(trigger)) return;
            open(trigger);
        };
        if (root._managedImageLightboxClickHandler) root.removeEventListener("click", root._managedImageLightboxClickHandler);
        root._managedImageLightboxClickHandler = clickHandler;
        root.addEventListener("click", clickHandler);
        lightbox.querySelectorAll("[data-managed-image-close]").forEach((button) => button.addEventListener("click", close));
        lightbox.tabIndex = -1;
        lightbox.addEventListener("keydown", (event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            close();
        });
    }
    function clearManagedImagePreviews() {
        managedPreviewUrls.forEach((url) => URL.revokeObjectURL(url));
        managedPreviewUrls.clear();
    }

    function setupManagedImagePreviews(root) {
        root.querySelectorAll("[data-managed-item-icon]").forEach((input) => input.addEventListener("change", () => {
            const file = input.files?.[0];
            const form = input.closest("[data-managed-item-form]");
            const key = `item:${form?.dataset.managedTransferId || form?.dataset.managedItemId || "preview"}`;
            if (!file) return;
            const previousUrl = managedPreviewUrls.get(key);
            if (previousUrl) URL.revokeObjectURL(previousUrl);
            const previewUrl = URL.createObjectURL(file);
            managedPreviewUrls.set(key, previewUrl);
            const box = input.closest(".managed-item-icon-editor")?.querySelector(":scope > div");
            if (!box) return;
            let image = box.querySelector("img");
            if (!image) { image = document.createElement("img"); box.replaceChildren(image); }
            image.src = previewUrl;
            form?.classList.add("managed-media-pending");
        }));
        root.querySelectorAll("[data-managed-file]").forEach((input) => input.addEventListener("change", () => {
            const file = input.files?.[0];
            const slot = String(input.dataset.managedFile || "");
            if (!file || !slot) return;
            const previousUrl = managedPreviewUrls.get(slot);
            if (previousUrl) URL.revokeObjectURL(previousUrl);
            const previewUrl = URL.createObjectURL(file);
            managedPreviewUrls.set(slot, previewUrl);

            const card = input.closest("fieldset");
            card?.classList.add("managed-media-pending");
            const circleButton = card?.querySelector(`[data-managed-frame-circle-open="${slot}"]`);
            if (circleButton) circleButton.disabled = false;
            if (["avatar", "token"].includes(slot)) {
                const preview = card?.querySelector(".managed-base-media-preview");
                let image = preview?.querySelector("img");
                if (!image && preview) {
                    image = document.createElement("img");
                    image.alt = slot === "avatar" ? "Nuovo avatar" : "Nuovo token";
                    preview.querySelector(".managed-slot-placeholder")?.replaceWith(image);
                }
                if (image) image.src = previewUrl;
                const listPreview = root.querySelector(`[data-managed-list-adjust-image="${slot}"]`);
                if (listPreview) {
                    listPreview.src = previewUrl;
                    if (root.querySelector(`[data-managed-frame-circle-enabled="${slot}"]`)?.value !== "1") window.CriptaImageAdjust?.setFrameCircleDataset?.(listPreview, null);
                }
                const heroImages = root.querySelectorAll(slot === "avatar" ? "[data-managed-avatar-layer]" : ".managed-actor-token img");
                heroImages.forEach((heroImage) => { heroImage.src = previewUrl; });
                const heroTrigger = root.querySelector(slot === "avatar" ? ".managed-avatar-button" : ".managed-token-button");
                if (heroTrigger) heroTrigger.dataset.managedImageOpen = previewUrl;
                return;
            }

            if (["idle", "hover"].includes(slot)) {
                if (slot === "idle") {
                    const portrait = root.querySelector(".managed-site-animation-layer.is-rest");
                    const trigger = root.querySelector(".managed-site-animation-button");
                    if (portrait) portrait.src = previewUrl;
                    if (trigger) trigger.dataset.managedImageOpen = previewUrl;
                }
                const listPreview = root.querySelector(`[data-managed-list-adjust-image="${slot}"]`);
                if (listPreview) {
                    listPreview.src = previewUrl;
                    if (root.querySelector(`[data-managed-frame-circle-enabled="${slot}"]`)?.value !== "1") window.CriptaImageAdjust?.setFrameCircleDataset?.(listPreview, null);
                }
            }

            let image = card?.querySelector(":scope > img");
            if (!image && card) {
                image = document.createElement("img");
                image.alt = `Nuova immagine ${slot}`;
                card.querySelector(":scope > .managed-slot-placeholder")?.replaceWith(image);
            }
            if (image) image.src = previewUrl;
            card?.classList.add("has-image");
            const remove = card?.querySelector(`[data-managed-remove="${slot}"]`);
            if (remove) remove.checked = false;
        }));
    }
    function setupManagedMediaDropZones(root) {
        root.querySelectorAll("[data-managed-media-drop]").forEach((zone) => {
            const input = zone.querySelector("[data-managed-file]");
            if (!input) return;
            let dragDepth = 0;
            const reset = () => {
                dragDepth = 0;
                zone.classList.remove("managed-drop-active");
            };
            zone.addEventListener("dragenter", (event) => {
                if (!Array.from(event.dataTransfer?.types || []).includes("Files")) return;
                event.preventDefault();
                dragDepth += 1;
                zone.classList.add("managed-drop-active");
            });
            zone.addEventListener("dragover", (event) => {
                if (!Array.from(event.dataTransfer?.types || []).includes("Files")) return;
                event.preventDefault();
                if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
            });
            zone.addEventListener("dragleave", () => {
                dragDepth = Math.max(0, dragDepth - 1);
                if (!dragDepth) zone.classList.remove("managed-drop-active");
            });
            zone.addEventListener("drop", (event) => {
                event.preventDefault();
                reset();
                const file = Array.from(event.dataTransfer?.files || []).find((candidate) => String(candidate.type || "").startsWith("image/"));
                if (!file) {
                    zone.classList.add("managed-drop-invalid");
                    window.setTimeout(() => zone.classList.remove("managed-drop-invalid"), 900);
                    return;
                }
                const transfer = new DataTransfer();
                transfer.items.add(file);
                input.files = transfer.files;
                input.dispatchEvent(new Event("change", { bubbles: true }));
            });
        });
    }
    function setupManagedGuidedMechanics(root) {
        root.querySelectorAll("[data-managed-item-form]").forEach((form) => {
            form.addEventListener("input", (event) => {
                if (!event.target.matches('[data-managed-item-type="json"]')) return;
                if (event.target.dataset.managedItemPath === "flags.khuzoe-automations.midiRollConfig") {
                    try { syncManagedMidiRollControls(form, JSON.parse(event.target.value)); } catch (_) { /* Keep controls while JSON is incomplete. */ }
                }
                const entry = findCurrentManagedItem(form.dataset.managedTransferId, form.dataset.managedItemId);
                if (!entry) return;
                try {
                    const draft = structuredCloneManaged(entry);
                    for (const path of ["system.damage", "system.activities"]) {
                        const control = form.querySelector(`[data-managed-item-path="${path}"]`);
                        if (control) draft.definition[path.slice(7)] = JSON.parse(control.value);
                    }
                    form.querySelectorAll("[data-managed-activity-key]").forEach((card) => {
                        const activity = draft.definition.activities?.[card.dataset.managedActivityKey];
                        const preview = card.querySelector("[data-managed-draft-preview]");
                        if (activity && preview) preview.innerHTML = renderManagedActivityPreview(activity, draft);
                    });
                } catch (_) { /* Keep the previous preview while JSON is incomplete. */ }
            });
        });
        const bindControl = (control) => {
            const sync = () => syncManagedGuidedControl(control);
            control.addEventListener("input", sync);
            control.addEventListener("change", sync);
        };
        root.querySelectorAll("[data-managed-guided-object]").forEach(bindControl);
        root.querySelectorAll("[data-managed-override-group]").forEach((group) => {
            const toggle = group.querySelector('input[type="checkbox"]');
            const fields = group.querySelector("fieldset");
            const sync = () => { if (fields) fields.disabled = !toggle.checked; };
            toggle?.addEventListener("change", sync);
            if (toggle) sync();
        });
        root.querySelectorAll("[data-managed-guided-list]").forEach((group) => group.querySelectorAll('input[type="checkbox"]').forEach((input) => input.addEventListener("change", () => syncManagedGuidedList(group))));
        root.querySelectorAll("[data-managed-damage-parts]").forEach((list) => {
            list.querySelectorAll("[data-managed-damage-formula], [data-managed-damage-type]").forEach((control) => {
                control.addEventListener("input", () => syncManagedDamageRows(list));
                control.addEventListener("change", () => syncManagedDamageRows(list));
            });
            list.querySelectorAll("[data-managed-damage-remove]").forEach((button) => button.addEventListener("click", () => {
                button.closest("[data-managed-damage-row]")?.remove();
                syncManagedDamageRows(list);
            }));
        });
        root.querySelectorAll("[data-managed-damage-add]").forEach((button) => button.addEventListener("click", () => {
            const card = button.closest(".managed-damage-guide");
            const list = card?.querySelector("[data-managed-damage-parts]");
            if (!list) return;
            list.insertAdjacentHTML("beforeend", renderManagedDamagePartRow(list.querySelectorAll("[data-managed-damage-row]").length, ["", ""]));
            const row = list.querySelector("[data-managed-damage-row]:last-child");
            row?.querySelectorAll("[data-managed-damage-formula], [data-managed-damage-type]").forEach((control) => {
                control.addEventListener("input", () => syncManagedDamageRows(list));
                control.addEventListener("change", () => syncManagedDamageRows(list));
            });
            row?.querySelector("[data-managed-damage-remove]")?.addEventListener("click", (event) => {
                event.currentTarget.closest("[data-managed-damage-row]")?.remove();
                syncManagedDamageRows(list);
            });
            row?.querySelector("[data-managed-damage-formula]")?.focus();
        }));
    }

    function syncManagedGuidedControl(control) {
        const objectPath = String(control.dataset.managedGuidedObject || "");
        const key = String(control.dataset.managedGuidedKey || "");
        const textarea = findManagedAdvancedTextarea(control, objectPath);
        if (!textarea || !key) return;
        let objectValue;
        try { objectValue = JSON.parse(textarea.value || "{}"); } catch (_) { return; }
        const type = String(control.dataset.managedGuidedType || "text");
        let value = type === "boolean" ? control.checked : type === "number" ? (control.value === "" ? undefined : Number(control.value)) : type === "list" ? String(control.value || "").split(",").map((entry) => entry.trim()).filter(Boolean) : String(control.value || "").trim();
        if (value === "" || value === undefined || (typeof value === "number" && !Number.isFinite(value))) deleteManagedGuidedValue(objectValue, key);
        else setManagedGuidedValue(objectValue, key, value);
        const activationField = objectPath === "system.activities" && key.match(/^([^.]+)\.activation\.(type|value)$/);
        if (activationField) setManagedGuidedValue(objectValue, `${activationField[1]}.activation.override`, true);
        const saveFormula = objectPath === "system.activities" && key.match(/^([^.]+)\.save\.dc\.formula$/);
        if (saveFormula) {
            setManagedGuidedValue(objectValue, `${saveFormula[1]}.save.dc.calculation`, "");
            const calculation = control.closest("[data-managed-item-form]")?.querySelector(`[data-managed-guided-key="${CSS.escape(saveFormula[1])}.save.dc.calculation"]`);
            if (calculation) calculation.value = "";
        }
        textarea.value = JSON.stringify(objectValue, null, 2);
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
    }

    function syncManagedGuidedList(group) {
        const objectPath = String(group.dataset.managedGuidedList || "");
        const textarea = findManagedAdvancedTextarea(group, objectPath);
        if (!textarea) return;
        let current = [];
        try { current = JSON.parse(textarea.value || "[]"); } catch (_) { return; }
        const nestedKey = group.dataset.managedGuidedKey;
        const listValue = nestedKey ? nestedKey.split(".").reduce((value, key) => value?.[key], current) : current;
        const known = new Set(Array.from(group.querySelectorAll('input[type="checkbox"]')).map((input) => input.value));
        const preserved = Array.isArray(listValue) ? listValue.filter((value) => !known.has(String(value))) : [];
        const selected = Array.from(group.querySelectorAll('input[type="checkbox"]:checked')).map((input) => input.value);
        const next = Array.from(new Set([...preserved, ...selected]));
        if (nestedKey) setManagedGuidedValue(current, nestedKey, next);
        textarea.value = JSON.stringify(nestedKey ? current : next, null, 2);
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
    }

    function syncManagedDamageRows(list) {
        const textarea = findManagedAdvancedTextarea(list, "system.damage");
        if (!textarea) return;
        let damage = {};
        try { damage = JSON.parse(textarea.value || "{}"); } catch (_) { damage = {}; }
        damage.parts = Array.from(list.querySelectorAll("[data-managed-damage-row]")).map((row) => [
            String(row.querySelector("[data-managed-damage-formula]")?.value || "").trim(),
            String(row.querySelector("[data-managed-damage-type]")?.value || "").trim()
        ]).filter(([formula, type]) => formula || type);
        textarea.value = JSON.stringify(damage, null, 2);
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
    }

    function findManagedAdvancedTextarea(node, path) {
        const form = node.closest("[data-managed-item-form]");
        return form?.querySelector(`[data-managed-item-path="${CSS.escape(path)}"][data-managed-item-type="json"]`) || null;
    }

    function setManagedGuidedValue(target, path, value) {
        const keys = String(path || "").split(".").filter(Boolean);
        let cursor = target;
        while (keys.length > 1) {
            const key = keys.shift();
            const nextKey = keys[0];
            if (!cursor[key] || typeof cursor[key] !== "object") cursor[key] = /^\d+$/.test(nextKey) ? [] : {};
            cursor = cursor[key];
        }
        cursor[keys[0]] = value;
    }

    function deleteManagedGuidedValue(target, path) {
        const keys = String(path || "").split(".").filter(Boolean);
        let cursor = target;
        while (keys.length > 1) {
            const key = keys.shift();
            if (!cursor?.[key] || typeof cursor[key] !== "object") return;
            cursor = cursor[key];
        }
        if (cursor && keys[0]) delete cursor[keys[0]];
    }
    function renderManagedHeroVitals(attributes = {}, details = {}, runtime = {}, actorType = "", sharedRuntime = true, passivePerception) {
        const hp = sharedRuntime ? (runtime?.hp || attributes?.hp || {}) : (attributes?.hp || {});
        const ac = attributes?.ac && typeof attributes.ac === "object" ? (attributes.ac.value ?? attributes.ac.flat) : attributes?.ac;
        const movement = attributes?.movement?.walk;
        const isCharacter = ["character", "player"].includes(String(actorType || "").toLowerCase());
        const challenge = isCharacter ? details.level : details.cr;
        const challengeLabel = isCharacter ? "Livello" : "CR";
        const entries = [
            { icon: "fa-heart-pulse", label: "Punti ferita", value: `${hp.value ?? "—"} / ${hp.max ?? "—"}`, tone: "health" },
            { icon: "fa-shield-halved", label: "Classe armatura", value: ac ?? "—", tone: "armor" },
            { icon: isCharacter ? "fa-star" : "fa-skull", label: challengeLabel, value: challenge ?? "—", tone: "challenge" },
            { icon: "fa-person-running", label: "Velocità", value: movement !== undefined ? `${movement} ${attributes?.movement?.units || "ft"}` : "—", tone: "speed" }
        ];
        if (!sharedRuntime) {
            entries[0] = { icon: "fa-heart", label: "PF massimi", value: hp.max ?? "\u2014", tone: "health" };
        }
        if (actorType === "npc" && passivePerception != null && passivePerception !== "") {
            entries.push({ icon: "fa-eye", label: "Percezione passiva", value: passivePerception, tone: "perception" });
        }
        return `<div class="managed-hero-vitals">${entries.map((entry) => `<div class="managed-hero-vital is-${entry.tone}"><i class="fas ${entry.icon}"></i><span><small>${escapeHtml(entry.label)}</small><strong>${escapeHtml(entry.value)}</strong></span></div>`).join("")}</div>`;
    }
    function renderManagedCommandBar({ abilities, skills, traits, identityEntries, variants, effects, merchant, attackEntries, spellEntries, inventoryEntries, canEdit, editMode, actor, canManageActor }) {
        const primaryPlayer = getManagedActorRelationshipType(actor) === "player";
        const links = [
            ["managed-profile", "fa-book-open", "Dossier", Boolean(currentProfile?.blocks?.length || hasManagedProfileContent(currentProfile) || editMode)],
            ["managed-shop", "fa-store", "Negozio", Boolean(merchant?.enabled)],
            ["managed-appearance", "fa-images", "Media", editMode && canManageActor],
            ["managed-stats", "fa-gauge-high", "Panoramica", true],
            ["managed-abilities", "fa-dumbbell", "Caratteristiche", Object.keys(abilities || {}).length > 0],
            ["managed-companions", "fa-paw", "Companion", primaryPlayer],
            ["managed-player-skill-trees", "fa-diagram-project", "Alberi", true],
            ["managed-skills", "fa-list-check", "Abilita", Object.keys(skills || {}).length > 0],
            ["managed-traits", "fa-fingerprint", "Tratti", Object.keys(traits || {}).length > 0 || identityEntries.length > 0],
            ["managed-capabilities", "fa-burst", "Combattimento", attackEntries.length > 0 || editMode],
            ["managed-spells", "fa-wand-sparkles", "Incantesimi", spellEntries.length > 0 || editMode],
            ["managed-inventory", "fa-briefcase", "Inventario", inventoryEntries.length > 0 || editMode || canGenerateManagedDrops(actor)],
            ["managed-variants", "fa-layer-group", "Varianti", variants.length > 0 || (editMode && canManageActor)],
            ["managed-effects", "fa-wand-magic-sparkles", "Effetti", effects.length > 0 || editMode]
        ].filter(([, , , visible]) => visible);
        const syncIndicator = renderManagedSyncIndicator(actor);
        const canManageProfileLifecycle = currentProfilePermissions.isEditor === true && !primaryPlayer && Boolean(currentProfile);
        const profileArchived = currentProfile?.lifecycle?.state === "archived";
        const lifecycleAction = canManageProfileLifecycle && (editMode || profileArchived)
            ? '<button type="button" class="' + (profileArchived ? "managed-command-restore" : "managed-command-danger") + '" data-managed-profile-lifecycle-action="' + (profileArchived ? "active" : "archived") + '"><i class="fas ' + (profileArchived ? "fa-rotate-left" : "fa-eye-slash") + '"></i><span>' + (profileArchived ? "Ripristina sul sito" : "Nascondi dal sito") + "</span></button>"
            : "";
        const automationAction = actor.definition?.editor?.automation?.composition === 1
            ? '<button type="button" class="managed-command-secondary" data-khuzoe-rules aria-haspopup="dialog"><i class="fas fa-bolt" aria-hidden="true"></i><span>Automazioni</span></button>' : "";
        const editActions = editMode
            ? '<span class="managed-save-status" data-managed-status></span>'+automationAction+'<button type="button" class="managed-command-secondary" data-managed-edit-toggle="view"><i class="fas fa-xmark"></i><span>Chiudi</span></button><button type="button" class="managed-command-primary" data-managed-save><i class="fas fa-cloud-arrow-up"></i><span>Salva scheda</span></button>'
            : '<button type="button" class="managed-command-primary" data-managed-edit-toggle="edit"><i class="fas fa-pen-to-square"></i><span>Modifica</span></button>';
        const aiToolsAction = window.CriptaNpcAiTools?.toolsFor(actor, {canWriteDossier:currentProfilePermissions.canEdit}).length ? '<button type="button" class="managed-command-secondary" data-managed-ai-tools aria-label="Strumenti AI" aria-haspopup="dialog"><i class="fas fa-wand-magic-sparkles" aria-hidden="true"></i><span>Strumenti AI</span></button>' : '';
        const cardAction = actor.media?.card?.path ? `<button type="button" class="managed-command-secondary" data-managed-image-open="${escapeAttr(resolveMedia(actor.media.card.path))}" data-managed-image-title="Card di ${escapeAttr(actor.name)}"><i class="fas fa-id-card" aria-hidden="true"></i><span>Apri card</span></button>` : "";
        let npcAction = "";
        if (!editMode && canEdit && actor.actorType === "npc" && actor.permissions?.isEditor === true) {
            const reason = escapeAttr(npcAutomationPause);
            const state = reason ? `disabled aria-description="${reason}" title="${reason}"` : 'aria-haspopup="dialog" title="Automatizza NPC con Astra"';
            npcAction = `<button type="button" class="managed-command-secondary" data-npc-automations ${state}><i class="fas fa-wand-sparkles" aria-hidden="true"></i><span>Automatizza NPC con Astra</span></button>`;
            if (reason) npcAction = `<span class="managed-paused-action" title="${reason}">${npcAction}</span>`;
        }
        const actions = cardAction + (canEdit ? npcAction + aiToolsAction + lifecycleAction + editActions : "");
        return `<div class="managed-command-bar"><nav class="managed-section-nav" aria-label="Sezioni della scheda"><div>${links.map(([id, icon, label]) => `<a href="#${id}"><i class="fas ${icon}" aria-hidden="true"></i><span>${escapeHtml(label)}</span></a>`).join("")}</div></nav><div class="managed-command-actions">${syncIndicator}${actions}</div></div>`;
    }
    function setupManagedStickyLayout(root) {
        root._managedStickyResizeObserver?.disconnect?.();
        const commandBar = root.querySelector(".managed-command-bar");
        if (!commandBar) return;
        const update = () => root.style.setProperty("--managed-command-bar-height", Math.ceil(commandBar.getBoundingClientRect().height) + "px");
        update();
        if (typeof ResizeObserver === "function") {
            root._managedStickyResizeObserver = new ResizeObserver(update);
            root._managedStickyResizeObserver.observe(commandBar);
        }
    }

    function renderManagedSyncIndicator(actor) {
        const commands = Array.isArray(actor?.sync?.commands) ? actor.sync.commands : [];
        const conflicts = commands.filter((command) => command.status === "conflict" || command.status === "failed").length;
        const pending = commands.filter((command) => command.status === "pending").length;
        const reviews = commands.filter((command) => command.status === "review").length;
        const syncState = conflicts ? { icon: "fa-triangle-exclamation", title: `${conflicts} ${conflicts === 1 ? "problema" : "problemi"}`, detail: "Apri per vedere quali", className: "is-conflict" }
            : reviews ? { icon: "fa-list-check", title: `${reviews} scelta richiesta`, detail: "Seleziona lo stato corrente", className: "is-pending" }
                : pending ? { icon: "fa-cloud-arrow-up", title: `${pending} in attesa`, detail: "Apri per vedere quali", className: "is-pending" }
                    : { icon: "fa-circle-check", title: "Nessuna modifica in coda", detail: `Ultima lettura · revisione ${Number(actor?.revision || 0)}`, className: "is-synced" };
        const commandLabel = (command) => ({ "actor.update": "Statistiche e identita", "item.update": "Modifica oggetto", "item.create": "Nuovo oggetto", "item.delete": "Rimozione oggetto", "effect.update": "Modifica effetto", "effect.create": "Nuovo effetto", "effect.delete": "Rimozione effetto", "actor-link.inspect": "Controllo Link Actor Data", "actor-link.apply": "Conversione Link Actor Data", "actor-link.rollback": "Ripristino Link Actor Data" }[command.kind] || command.kind || "Modifica");
        return commands.length
            ? `<details class="managed-sync-indicator managed-sync-details ${syncState.className}"><summary><i class="fas ${syncState.icon}"></i><span><strong>${escapeHtml(syncState.title)}</strong><small>${escapeHtml(syncState.detail)}</small></span><i class="fas fa-chevron-down"></i></summary><div>${commands.map((command) => `<article class="is-${escapeAttr(command.status || "pending")}"><i class="fas ${command.status === "review" ? "fa-list-check" : command.status === "pending" ? "fa-clock" : "fa-triangle-exclamation"}"></i><span><strong>${escapeHtml(commandLabel(command))}</strong><small>${escapeHtml(command.error || (command.status === "review" ? "Scegli lo stato corrente nella sezione Link Actor Data" : command.status === "pending" ? "In attesa del client Foundry" : "Richiede una nuova conferma"))}</small></span>${actor.permissions?.isEditor && ["failed","conflict"].includes(command.status) ? `<button type="button" data-managed-command-discard="${escapeAttr(command.id)}">Scarta richiesta</button>` : ""}</article>`).join("")}</div></details>`
            : `<div class="managed-sync-indicator ${syncState.className}"><i class="fas ${syncState.icon}"></i><span><strong>${escapeHtml(syncState.title)}</strong><small>${escapeHtml(syncState.detail)}</small></span></div>`;
    }
    async function toggleManagedEditMode(root, shouldEdit) {
        if (!currentCanEdit || managedEditMode === shouldEdit) return;
        if (!shouldEdit && hasManagedUnsavedChanges(root) && !window.confirm("Uscire dalla modalità modifica? Le modifiche non ancora inviate andranno perse.")) return;
        if (!shouldEdit && managedProfileDirty) {
            await loadManagedActorProfile(currentDocument, getToken());
            managedProfileDirty = false;
        }
        const previousScroll = window.scrollY;
        managedEditMode = shouldEdit;
        renderManagedActor(root, currentDocument, currentCanEdit, managedEditMode, currentCanManageActor);
        window.requestAnimationFrame(() => window.scrollTo({ top: Math.min(previousScroll, Math.max(0, document.documentElement.scrollHeight - window.innerHeight)), behavior: "instant" }));
    }
    function formatManagedMovementSummary(movement = {}) {
        return getManagedMovementFacts(movement).map((fact) => fact.text).join(" · ");
    }

    function getManagedMovementFacts(movement = {}) {
        if (!movement || typeof movement !== "object") return [];
        const definitions = [
            { key: "walk", label: "Terra", icon: "fa-person-walking" },
            { key: "fly", label: "Volo", icon: "fa-feather-pointed" },
            { key: "swim", label: "Nuoto", icon: "fa-person-swimming" },
            { key: "climb", label: "Scalata", icon: "fa-mountain" },
            { key: "burrow", label: "Scavo", icon: "fa-arrow-down" }
        ];
        const units = String(movement.units || "ft").trim();
        return definitions.flatMap(({ key, label, icon }) => {
            const value = Number(movement[key]);
            if (!Number.isFinite(value) || value <= 0) return [];
            const hover = key === "fly" && movement.hover === true ? " (fluttua)" : "";
            const detail = `${value}${units ? ` ${units}` : ""}${hover}`;
            return [{ key, label, icon, detail, text: `${label} ${detail}` }];
        });
    }

    function formatManagedSensesSummary(senses = {}) {
        return getManagedSenseFacts(senses).map((fact) => fact.text).join(" · ");
    }

    function getManagedSenseFacts(senses = {}) {
        if (!senses || typeof senses !== "object") return [];
        const definitions = [
            { key: "darkvision", label: "Scurovisione", icon: "fa-moon" },
            { key: "blindsight", label: "Vista cieca", icon: "fa-eye-low-vision" },
            { key: "tremorsense", label: "Percezione tellurica", icon: "fa-wave-square" },
            { key: "truesight", label: "Vista pura", icon: "fa-eye" }
        ];
        const units = String(senses.units || "ft").trim();
        return definitions.flatMap(({ key, label, icon }) => {
            const value = Number(senses[key]);
            if (!Number.isFinite(value) || value <= 0) return [];
            const detail = `${value}${units ? ` ${units}` : ""}`;
            return [{ key, label, icon, detail, text: `${label} ${detail}` }];
        });
    }

    function renderManagedStatFacts(facts = []) {
        if (!Array.isArray(facts) || !facts.length) return "";
        return `<strong class="managed-stat-facts">${facts.map((fact) => `<span class="managed-stat-fact managed-stat-fact--${escapeAttr(fact.key || "item")}"><i class="fas ${escapeAttr(fact.icon || "fa-circle")}" aria-hidden="true"></i>${escapeHtml(fact.text || "")}</span>`).join("")}</strong>`;
    }

    function renderCoreStats(attributes, details, runtime, actorType, traits, spellSlotDefinitions = {}, resourceDefinitions = {}, canEdit = false, sharedRuntime = true) {
        const hp = attributes.hp || {};
        const runtimeHp = runtime?.hp || {};
        const acData = attributes.ac && typeof attributes.ac === "object" ? attributes.ac : {};
        const ac = readNumber(acData.value ?? acData.flat ?? attributes.ac);
        const movement = attributes.movement && typeof attributes.movement === "object" ? attributes.movement : {};
        const movementSummary = formatManagedMovementSummary(movement);
        const movementFacts = getManagedMovementFacts(movement);
        const senses = attributes.senses && typeof attributes.senses === "object" ? attributes.senses : {};
        const sensesSummary = formatManagedSensesSummary(senses);
        const senseFacts = getManagedSenseFacts(senses);
        const initiative = attributes.init && typeof attributes.init === "object" ? attributes.init : {};
        const isCharacter = ["character", "player"].includes(String(actorType || "").toLowerCase());
        const rawXp = runtime?.xp?.value ?? (details?.xp && typeof details.xp === "object" ? details.xp.value : details?.xp);
        const xp = Number(rawXp);
        const stats = [
            ...(sharedRuntime ? [
                { label: "PF attuali", path: "system.attributes.hp.value", value: runtimeHp.value ?? hp.value ?? 0, icon: "fa-heart-pulse", type: "number", min: 0, max: 999999, step: 1, className: "managed-stat--health" }
            ] : []),
            { label: "PF massimi", path: "system.attributes.hp.max", value: hp.max ?? runtimeHp.max, icon: "fa-heart", type: "number", min: 0, max: 999999, step: 1, note: String(hp.formula || "").trim() ? `Formula ${String(hp.formula).trim()}` : "", className: "managed-stat--health" },
            ...(sharedRuntime ? [
                { label: "PF temporanei", path: "system.attributes.hp.temp", value: runtimeHp.temp ?? hp.temp ?? 0, icon: "fa-shield-heart", type: "number", min: 0, max: 999999, step: 1, className: "managed-stat--health" }
            ] : []),
            { label: "Classe Armatura", path: "system.attributes.ac.flat", value: acData.flat ?? ac, icon: "fa-shield-halved", type: "number", min: 0, max: 99, step: 1, className: "managed-stat--armor" },
            ...(canEdit && currentDocument?.permissions?.canConfigureMidiRolls === true ? Object.entries(incomingRollLabels).map(([path, label]) => ({
                path, label, value: readManagedActorBaseValue(path, currentDocument) ?? null,
                icon: "fa-dice-d20", type: "number", min: 0, max: 100, step: "any", placeholder: "Probabilità normale"
            })) : []),
            { label: "Competenza", value: attributes.prof, icon: "fa-dice-d20", editable: false },
            { label: "Bonus iniziativa", path: "system.attributes.init.bonus", value: canEdit ? (initiative.bonus ?? 0) : formatSigned(initiative.total ?? initiative.mod ?? initiative.bonus ?? initiative.value ?? 0), icon: "fa-bolt", type: "number", min: -99, max: 99, step: 1 },
            canEdit
                ? { label: "Velocità", path: "system.attributes.movement.walk", value: movement.walk, icon: "fa-person-running", type: "number", min: 0, max: 9999, step: 1 }
                : { label: "Movimento", value: movementSummary, facts: movementFacts, icon: "fa-route", editable: false, layout: "context", className: "managed-stat--wide managed-stat--compact managed-stat--movement" },
            ...(sensesSummary ? [{ label: "Sensi", value: sensesSummary, facts: senseFacts, icon: "fa-eye", editable: false, layout: "context", className: "managed-stat--wide managed-stat--compact managed-stat--senses" }] : []),
            { label: "Taglia", path: "system.traits.size", value: traits?.size || "med", icon: "fa-ruler-combined", type: "select", className: "managed-stat--number managed-stat--size", options: [["tiny", "Minuscola"], ["sm", "Piccola"], ["med", "Media"], ["lg", "Grande"], ["huge", "Enorme"], ["grg", "Mastodontica"]] },
            isCharacter
                ? { label: "Livello", value: details.level ?? 1, icon: "fa-star", editable: false }
                : { label: "CR", path: "system.details.cr", value: details.cr, icon: "fa-skull", type: "text" },
            ...(!isCharacter && Number.isFinite(xp) && xp > 0 ? [{ label: "PE", value: new Intl.NumberFormat("it-IT").format(xp), icon: "fa-gem", editable: false, layout: "context", className: "managed-stat--number managed-stat--economy" }] : []),
            ...getManagedLegendaryResourceStats(resourceDefinitions, runtime?.resources || {}, actorType, sharedRuntime)
                .map((entry) => ({ ...entry, layout: "context", className: "managed-stat--legendary" }))
        ].filter((entry) => canEdit || (entry.value !== undefined && entry.value !== null && entry.value !== ""));
        if (!stats.length) return "";
        const renderStatValue = (entry) => entry.facts?.length
            ? renderManagedStatFacts(entry.facts)
            : `<strong>${escapeHtml(formatManagedStatValue(entry))}</strong>`;
        const renderStatCard = (entry) => canEdit && entry.editable !== false
            ? `<label class="managed-stat managed-stat--editable ${escapeAttr(entry.className || "")}"><i class="fas ${entry.icon}"></i><div><span>${escapeHtml(entry.label)}</span>${renderManagedActorControl(entry.path, entry.type, entry.value, entry)}</div></label>`
            : `<div class="managed-stat ${entry.editable === false ? "managed-stat--derived" : ""} ${escapeAttr(entry.className || "")}"><i class="fas ${entry.icon}"></i><div><span>${escapeHtml(entry.label)}</span>${renderStatValue(entry)}${entry.note ? `<small>${escapeHtml(entry.note)}</small>` : ""}</div></div>`;
        const primaryCards = stats.filter((entry) => entry.layout !== "context").map(renderStatCard).join("");
        const contextCards = stats.filter((entry) => entry.layout === "context").map(renderStatCard).join("");
        const statLayout = `<div class="managed-stat-layout"><div class="managed-stat-grid managed-stat-grid--primary">${primaryCards}</div>${contextCards ? `<div class="managed-stat-grid managed-stat-grid--context" aria-label="Informazioni tattiche">${contextCards}</div>` : ""}</div>`;
        const movementEditor = canEdit ? `<div class="managed-rule-editor"><div class="managed-rule-editor-heading"><i class="fas fa-route"></i><div><strong>Movimento e calcolo</strong><span>Modifica ogni modalità senza perdere quelle non usate.</span></div></div><div class="managed-rule-grid">${[
            ["Volo", "fly"], ["Nuoto", "swim"], ["Scalata", "climb"], ["Scavo", "burrow"]
        ].map(([label, key]) => `<label><span>${label}</span>${renderManagedActorControl(`system.attributes.movement.${key}`, "number", movement[key] ?? 0, { min: 0, max: 9999, step: 1 })}</label>`).join("")}
            <label><span>Unità</span>${renderManagedActorControl("system.attributes.movement.units", "select", movement.units || "ft", { options: [["ft", "Piedi"], ["m", "Metri"], ["mi", "Miglia"], ["km", "Chilometri"]] })}</label>
            <label><span>Metodo CA</span>${renderManagedActorControl("system.attributes.ac.calc", "select", acData.calc || "flat", { options: [["default", "Equipaggiamento"], ["natural", "Armatura naturale"], ["flat", "Valore fisso"], ["formula", "Formula"], ["custom", "Personalizzato"]] })}</label>
            <label class="managed-rule-check">${renderManagedActorControl("system.attributes.movement.hover", "boolean", Boolean(movement.hover))}<span>Può fluttuare</span></label>
        </div></div>` : "";
        const spellSlotsEditor = renderManagedSpellSlots(spellSlotDefinitions, runtime?.spellSlots || {}, canEdit, sharedRuntime);
        return `<section id="managed-stats" class="managed-panel managed-panel--wide managed-panel--stats"><header class="managed-panel-heading"><div><span class="managed-panel-eyebrow">Profilo di gioco</span><h2><i class="fas fa-chart-simple"></i> Statistiche</h2></div>${renderManagedActorCommandStatus()}</header>${statLayout}${movementEditor}${spellSlotsEditor}</section>`;
    }

    function getManagedLegendaryResourceStats(definitions = {}, runtime = {}, actorType = "", sharedRuntime = true) {
        if (String(actorType || "").toLowerCase() !== "npc") return [];
        return [
            { key: "legact", label: "Azioni leggendarie", icon: "fa-crown" },
            { key: "legres", label: "Resistenze leggendarie", icon: "fa-shield-halved" }
        ].map((entry) => {
            const definition = definitions?.[entry.key] || {};
            const state = runtime?.[entry.key] || {};
            const rawMaximum = Number(state.max ?? definition.max);
            const rawRemaining = state.value === null || state.value === undefined || state.value === "" ? Number.NaN : Number(state.value);
            const hasMaximum = Number.isFinite(rawMaximum) && rawMaximum > 0;
            const hasRemaining = Number.isFinite(rawRemaining) && rawRemaining >= 0;
            if (!hasMaximum && !(hasRemaining && rawRemaining > 0)) return null;
            const maximum = hasMaximum ? rawMaximum : rawRemaining;
            if (!sharedRuntime) return { ...entry, value: maximum, editable: false, note: "massime" };
            const remaining = hasRemaining ? Math.max(0, Math.min(maximum, rawRemaining)) : maximum;
            return { ...entry, value: `${remaining}/${maximum}`, editable: false, note: "rimanenti" };
        }).filter(Boolean);
    }

    function renderManagedSpellSlots(definitions = {}, runtime = {}, canEdit = false, sharedRuntime = true) {
        const keys = [...Array.from({ length: 9 }, (_, index) => `spell${index + 1}`), "pact"];
        const slots = keys.map((key) => {
            const definition = definitions?.[key] || {};
            const state = runtime?.[key] || {};
            const maximum = Number(state.max ?? definition.max ?? definition.override ?? 0) || 0;
            if (!maximum) return null;
            const usesSpent = state.spent !== undefined && state.spent !== null;
            const path = `system.spells.${key}.${usesSpent ? "spent" : "value"}`;
            const rawValue = Number(usesSpent ? state.spent : (state.value ?? maximum)) || 0;
            const remaining = usesSpent
                ? Math.max(0, maximum - rawValue)
                : Math.max(0, Math.min(maximum, rawValue));
            const label = key === "pact" ? "Patto" : `Livello ${key.replace("spell", "")}`;
            if (!sharedRuntime) {
                const maximumPath = `system.spells.${key}.override`;
                if (!canEdit) return `<div class="managed-spell-slot"><span>${label}</span><strong>${maximum}</strong><small>massimi</small></div>`;
                return `<label class="managed-spell-slot managed-spell-slot--editable"><span>${label}</span>${renderManagedActorControl(maximumPath, "number", maximum, { min: 0, max: 999, step: 1 })}<small>slot massimi</small></label>`;
            }
            if (!canEdit) return `<div class="managed-spell-slot"><span>${label}</span><strong>${remaining}/${maximum}</strong><small>rimanenti</small></div>`;
            const desiredRaw = getManagedActorDesiredValue(path, rawValue);
            const desiredRemaining = usesSpent
                ? Math.max(0, maximum - Number(desiredRaw || 0))
                : Math.max(0, Math.min(maximum, Number(desiredRaw ?? maximum)));
            const original = escapeAttr(JSON.stringify(desiredRaw));
            return `<label class="managed-spell-slot managed-spell-slot--editable"><span>${label}</span><input type="number" min="0" max="${maximum}" step="1" value="${desiredRemaining}" data-managed-actor-path="${path}" data-managed-actor-type="spell-remaining" data-managed-spell-max="${maximum}" data-managed-spell-mode="${usesSpent ? "spent" : "remaining"}" data-managed-actor-original="${original}"><small>rimanenti su ${maximum}</small></label>`;
        }).filter(Boolean);
        if (!slots.length) return "";
        return `<div class="managed-spell-editor"><div class="managed-rule-editor-heading"><i class="fas fa-wand-sparkles"></i><div><strong>Slot incantesimo</strong></div></div><div class="managed-spell-slot-grid">${slots.join("")}</div></div>`;
    }

    function renderManagedCurrency(wallet = {}, canEdit = false) {
        const fallback = [
            { id: "pp", name: "Platino", symbol: "MP", precision: 0, color: "#d9dbe5", active: true, storage: { path: "system.currency.pp" } },
            { id: "gp", name: "Oro", symbol: "MO", precision: 0, color: "#d8a94d", active: true, storage: { path: "system.currency.gp" } },
            { id: "ep", name: "Electrum", symbol: "ME", precision: 0, color: "#8fc4bd", active: true, storage: { path: "system.currency.ep" } },
            { id: "sp", name: "Argento", symbol: "MA", precision: 0, color: "#aeb7c4", active: true, storage: { path: "system.currency.sp" } },
            { id: "cp", name: "Rame", symbol: "MR", precision: 0, color: "#b87345", active: true, storage: { path: "system.currency.cp" } }
        ];
        const configured = window.CriptaEconomyService && managedEconomyRegistry
            ? window.CriptaEconomyService.currencies(managedEconomyRegistry, true)
            : fallback;
        const currencies = configured.filter((entry) => entry.active !== false || Number(wallet[entry.id] || 0) > 0);
        const visible = canEdit ? currencies.filter((entry) => entry.active !== false) : currencies.filter((entry) => Number(wallet[entry.id] || 0) > 0);
        const rows = visible.map((entry) => {
            const amount = Math.max(0, Number(wallet[entry.id] || 0));
            const precision = Math.max(0, Math.min(4, Number(entry.precision || 0)));
            const step = precision ? 1 / (10 ** precision) : 1;
            const path = entry.storage?.path || `flags.khuzoe-merchant.wallet.${entry.id}`;
            const color = /^#[0-9a-f]{6}$/i.test(String(entry.color || "")) ? entry.color : "#d8a94d";
            return `<label class="managed-wallet-currency" style="--managed-currency:${escapeAttr(color)}">
                <span class="managed-wallet-currency__coin"><i class="fas fa-coins"></i></span>
                <span><strong>${escapeHtml(entry.name || entry.id)}</strong><small>${escapeHtml(entry.symbol || entry.id)}</small></span>
                ${canEdit ? renderManagedActorControl(path, "number", amount, { min: 0, max: 999999999, step }) : `<b>${escapeHtml(new Intl.NumberFormat("it-IT", { maximumFractionDigits: precision }).format(amount))}</b>`}
            </label>`;
        }).join("");
        if (!rows && !canEdit) return "";
        return `<section id="managed-wallet" class="managed-panel managed-panel--wide managed-panel--wallet">
            <header class="managed-panel-heading"><div><span class="managed-panel-eyebrow">Economia del personaggio</span><h2><i class="fas fa-wallet"></i> Portamonete</h2></div></header>
            <div class="managed-wallet-grid">${rows || '<p class="managed-empty-copy">Nessuna valuta attiva.</p>'}</div>
        </section>`;
    }
    function renderAbilities(abilities, canEdit = false) {
        const entries = Object.entries(abilities).filter(([, value]) => value && typeof value === "object");
        if (!entries.length) return "";
        const labels = { str: "Forza", dex: "Destrezza", con: "Costituzione", int: "Intelligenza", wis: "Saggezza", cha: "Carisma" };
        return `<section id="managed-abilities" class="managed-panel managed-panel--wide managed-panel--abilities"><header class="managed-panel-heading"><div><span class="managed-panel-eyebrow">Valori e tiri salvezza</span><h2><i class="fas fa-dumbbell"></i> Caratteristiche</h2></div></header><div class="managed-ability-grid">${entries.map(([key, value]) => `<div class="managed-ability"><span>${escapeHtml(labels[key] || key)}</span>${canEdit ? renderManagedActorControl(`system.abilities.${key}.value`, "number", value.value ?? 10, { min: 0, max: 99, step: 1, className: "managed-ability-score" }) : `<strong>${escapeHtml(String(value.value ?? "—"))}</strong>`}<b>${formatSigned(value.mod)}</b>${canEdit ? `<label class="managed-ability-save"><span>TS</span>${renderManagedProficiencyControl(`system.abilities.${key}.proficient`, value.proficient ?? 0)}</label>` : `<small>TS ${formatSigned(getManagedAbilitySave(value))}</small>`}</div>`).join("")}</div></section>`;
    }

    function renderSkills(skills, canEdit = false) {
        const entries = Object.entries(skills).filter(([, value]) => value && typeof value === "object");
        if (!entries.length) return "";
        const labels = { acr: "Acrobazia", ani: "Addestrare Animali", arc: "Arcano", ath: "Atletica", dec: "Inganno", his: "Storia", ins: "Intuizione", itm: "Intimidire", inv: "Investigare", med: "Medicina", nat: "Natura", prc: "Percezione", prf: "Intrattenere", per: "Persuasione", rel: "Religione", slt: "Rapidità di Mano", ste: "Furtività", sur: "Sopravvivenza" };
        const abilityLabels = { str: "FOR", dex: "DES", con: "COS", int: "INT", wis: "SAG", cha: "CAR" };
        return `<section id="managed-skills" class="managed-panel managed-panel--wide managed-panel--skills"><header class="managed-panel-heading"><div><span class="managed-panel-eyebrow">Addestramento e padronanza</span><h2><i class="fas fa-list-check"></i> Abilità</h2></div><span class="managed-count-badge">${entries.length}</span></header><div class="managed-skill-grid">${entries.map(([key, value]) => `<label class="managed-skill"><span class="managed-skill-name">${escapeHtml(labels[key] || key)}<small>${escapeHtml(abilityLabels[value.ability] || String(value.ability || "").toUpperCase())}</small></span>${canEdit ? renderManagedProficiencyControl(`system.skills.${key}.value`, value.value ?? value.proficient ?? 0) : `<strong>${formatSigned(value.total ?? value.mod ?? 0)}</strong>`}</label>`).join("")}</div></section>`;
    }

    function renderTraits(traits, canEdit = false, identityEntries = []) {
        const rows = [
            ["Resistenze", "dr", formatTrait(traits.dr)],
            ["Immunità", "di", formatTrait(traits.di)],
            ["Vulnerabilità", "dv", formatTrait(traits.dv)],
            ["Immunità condizioni", "ci", formatTrait(traits.ci)],
            ["Linguaggi", "languages", formatTrait(traits.languages)]
        ];
        const visibleRows = canEdit ? rows : rows.filter(([, , value]) => value);
        const identityCards = identityEntries.map((entry) => renderManagedIdentityTraitItem(entry, canEdit)).join("");
        if (!visibleRows.length && !identityCards && !canEdit) return "";
        const identitySection = identityCards ? `<div class="managed-identity-traits">${identityCards}</div>` : "";
        if (canEdit) {
            const editors = `${renderManagedDamageTraitsEditor(traits)}${renderManagedTraitEditor("Immunità condizioni", "ci", traits.ci)}${renderManagedTraitEditor("Linguaggi", "languages", traits.languages)}`;
            return `<section id="managed-traits" class="managed-panel managed-panel--wide managed-panel--traits"><header class="managed-panel-heading"><div><span class="managed-panel-eyebrow">Difese e identità</span><h2><i class="fas fa-fingerprint"></i> Tratti</h2></div></header>${identitySection}<div class="managed-trait-editor-grid">${editors}</div></section>`;
        }
        const readonlyRows = visibleRows.map(([label, , value]) => [label, value]);
        const traitsList = readonlyRows.length ? `<div class="managed-trait-list">${readonlyRows.map(([label, value]) => `<div class="managed-trait"><strong>${escapeHtml(label)}</strong><span>${escapeHtml(value)}</span></div>`).join("")}</div>` : "";
        return `<section id="managed-traits" class="managed-panel managed-panel--wide managed-panel--traits"><header class="managed-panel-heading"><div><span class="managed-panel-eyebrow">Difese e identità</span><h2><i class="fas fa-fingerprint"></i> Tratti</h2></div></header>${identitySection}${traitsList}</section>`;
    }

    function renderManagedIdentityTraitItem(entry = {}, canEdit = false) {
        const icon = String(entry?.media?.icon?.path || entry?.definition?.img || "").trim();
        const imageUrl = icon ? resolveMedia(icon) : "";
        const description = stripManagedDuplicateHeading(htmlToText(entry?.definition?.description || "", entry), entry?.name);
        const command = findManagedItemCommand(entry);
        const status = command ? renderManagedItemSyncStatus(command) : "";
        const editor = canEdit ? renderManagedItemEditor(entry, command) : "";
        const media = imageUrl
            ? `<button type="button" class="managed-identity-trait-media" data-managed-image-open="${escapeAttr(imageUrl)}" data-managed-image-title="${escapeAttr(entry?.name || "Razza")}" aria-label="Ingrandisci ${escapeAttr(entry?.name || "razza")}"><img src="${escapeAttr(imageUrl)}" alt="${escapeAttr(entry?.name || "Razza")}" loading="lazy" decoding="async"><span aria-hidden="true"><i class="fas fa-expand"></i></span></button>`
            : `<div class="managed-identity-trait-media managed-identity-trait-media--fallback" aria-hidden="true"><i class="fas fa-dna"></i></div>`;
        const disclosure = description ? `<details class="managed-identity-trait-details"><summary><span><i class="fas fa-book-open"></i> Tratti razziali</span><i class="fas fa-chevron-down"></i></summary><div>${formatManagedPreview(description)}</div></details>` : "";
        return `<article class="managed-identity-trait" data-managed-item-card="${escapeAttr(entry?.transferId || entry?.itemId || "")}">${media}<div class="managed-identity-trait-copy"><span class="managed-identity-trait-kind"><i class="fas fa-dna"></i> Razza</span><h3>${escapeHtml(entry?.name || "Razza")}</h3>${status}${disclosure}${editor}</div></article>`;
    }
    function renderManagedDamageTraitsEditor(traits) {
        const options = [
            ["acid", "Acido"], ["bludgeoning", "Contundente"], ["cold", "Freddo"], ["fire", "Fuoco"],
            ["force", "Forza"], ["lightning", "Fulmine"], ["necrotic", "Necrotico"], ["piercing", "Perforante"],
            ["poison", "Veleno"], ["psychic", "Psichico"], ["radiant", "Radioso"], ["slashing", "Tagliente"], ["thunder", "Tuono"]
        ];
        const physicalTypes = new Set(["bludgeoning", "piercing", "slashing"]);
        const columns = [
            ["dr", "Resistenza"],
            ["dv", "Vulnerabilità"],
            ["di", "Immunità"]
        ].map(([key, label]) => {
            const path = `system.traits.${key}.value`;
            const bypassPath = `system.traits.${key}.bypasses`;
            const desired = normalizeManagedTraitValues(getManagedActorDesiredValue(path, traits?.[key]?.value ?? traits?.[key]));
            const bypasses = normalizeManagedTraitValues(getManagedActorDesiredValue(bypassPath, traits?.[key]?.bypasses ?? []));
            const known = new Set(options.map(([value]) => value));
            return { key, label, path, bypassPath, desired, bypasses, other: desired.filter((value) => !known.has(value)) };
        });
        const valueTrackers = columns.map((column) => `<div class="managed-matrix-tracker" data-managed-actor-path="${escapeAttr(column.path)}" data-managed-actor-type="damage-matrix" data-managed-actor-original="${escapeAttr(JSON.stringify(column.desired))}" data-managed-matrix-key="${column.key}"></div>`).join("");
        const bypassTrackers = columns.map((column) => `<div class="managed-matrix-tracker" data-managed-actor-path="${escapeAttr(column.bypassPath)}" data-managed-actor-type="bypass-magic" data-managed-actor-original="${escapeAttr(JSON.stringify(column.bypasses))}" data-managed-matrix-key="${column.key}" data-managed-includes-magical="${column.bypasses.includes("mgc") ? "false" : "true"}"></div>`).join("");
        const rows = options.map(([value, label]) => {
            const selectedColumn = columns.find((column) => column.desired.includes(value));
            const selected = selectedColumn?.key || "";
            const physical = physicalTypes.has(value);
            const includesMagical = Boolean(selectedColumn && !selectedColumn.bypasses.includes("mgc"));
            return `<div class="managed-damage-row" data-managed-damage-row><strong>${escapeHtml(label)}</strong><select data-managed-damage-select data-managed-damage-type="${escapeAttr(value)}" aria-label="Effetto per ${escapeAttr(label)}"><option value="" ${!selected ? "selected" : ""}>Nessuna</option><option value="dr" ${selected === "dr" ? "selected" : ""}>Resistenza</option><option value="dv" ${selected === "dv" ? "selected" : ""}>Vulnerabilità</option><option value="di" ${selected === "di" ? "selected" : ""}>Immunità</option></select>${physical ? `<label class="managed-damage-magic" title="L'effetto si applica anche ai danni magici"><input type="checkbox" data-managed-damage-magic ${includesMagical ? "checked" : ""} ${selected ? "" : "disabled"}><span>Magici</span></label>` : '<span class="managed-damage-magic-placeholder" aria-hidden="true"></span>'}</div>`;
        }).join("");
        const custom = columns.map((column) => {
            const customValue = traits?.[column.key] && typeof traits[column.key] === "object" ? String(traits[column.key].custom || "") : "";
            return `<div class="managed-damage-extra"><strong>${escapeHtml(column.label)}</strong><label><span>Altri tipi</span><input type="text" value="${escapeAttr(column.other.join(", "))}" placeholder="Separati da virgola" data-managed-matrix-other="${column.key}"></label><label><span>Nota personalizzata</span>${renderManagedActorControl(`system.traits.${column.key}.custom`, "text", customValue, { placeholder: "Eccezioni o dettagli" })}</label></div>`;
        }).join("");
        return `<div class="managed-trait-editor managed-trait-editor--damage"><span><i class="fas fa-shield-halved"></i> Difese dai danni</span><div class="managed-damage-matrix"><div class="managed-damage-list">${rows}</div><div class="managed-damage-extras">${custom}</div>${valueTrackers}${bypassTrackers}</div></div>`;
    }

    function setupManagedDamageMagicControls(root) {
        const matrix = root.querySelector(".managed-damage-matrix");
        if (!matrix) return;
        const trackerFor = (key) => matrix.querySelector(`[data-managed-actor-type="bypass-magic"][data-managed-matrix-key="${CSS.escape(key)}"]`);
        const syncRow = (row) => {
            const select = row.querySelector("[data-managed-damage-select]");
            const checkbox = row.querySelector("[data-managed-damage-magic]");
            if (!select || !checkbox) return;
            const key = String(select.value || "");
            checkbox.disabled = !key;
            checkbox.checked = key ? trackerFor(key)?.dataset.managedIncludesMagical === "true" : false;
        };
        matrix.querySelectorAll("[data-managed-damage-select]").forEach((select) => select.addEventListener("change", () => syncRow(select.closest("[data-managed-damage-row]"))));
        matrix.querySelectorAll("[data-managed-damage-magic]").forEach((checkbox) => checkbox.addEventListener("change", () => {
            const key = String(checkbox.closest("[data-managed-damage-row]")?.querySelector("[data-managed-damage-select]")?.value || "");
            const tracker = trackerFor(key);
            if (!key || !tracker) return;
            tracker.dataset.managedIncludesMagical = checkbox.checked ? "true" : "false";
            matrix.querySelectorAll("[data-managed-damage-row]").forEach((row) => {
                if (String(row.querySelector("[data-managed-damage-select]")?.value || "") === key) syncRow(row);
            });
        }));
        matrix.querySelectorAll("[data-managed-damage-row]").forEach(syncRow);
    }
    function renderManagedTraitEditor(label, key, trait) {
        const values = normalizeManagedTraitValues(trait?.value ?? trait);
        const custom = trait && typeof trait === "object" && !Array.isArray(trait) ? String(trait.custom || "") : "";

        const conditionOptions = [
            ["blinded", "Accecato"], ["charmed", "Affascinato"], ["deafened", "Assordato"], ["exhaustion", "Indebolimento"],
            ["frightened", "Spaventato"], ["grappled", "Afferrato"], ["incapacitated", "Incapacitato"], ["invisible", "Invisibile"],
            ["paralyzed", "Paralizzato"], ["petrified", "Pietrificato"], ["poisoned", "Avvelenato"], ["prone", "Prono"],
            ["restrained", "Trattenuto"], ["stunned", "Stordito"], ["unconscious", "Privo di sensi"]
        ];
        const choiceOptions = key === "ci" ? conditionOptions : null;
        const valuesControl = choiceOptions
            ? renderManagedActorControl(`system.traits.${key}.value`, "chip-list", values, { options: choiceOptions })
            : renderManagedActorControl(`system.traits.${key}.value`, "list", values, { placeholder: "Separa le voci con una virgola" });
        return `<div class="managed-trait-editor ${choiceOptions ? "managed-trait-editor--choices" : ""}"><span><i class="fas fa-shield-heart"></i> ${escapeHtml(label)}</span><div class="managed-trait-values"><small>${choiceOptions ? "Seleziona una o più opzioni" : "Valori"}</small>${valuesControl}</div><label><small>Personalizzato</small>${renderManagedActorControl(`system.traits.${key}.custom`, "text", custom, { placeholder: "Nota o resistenza speciale" })}</label></div>`;
    }

    function normalizeManagedTraitValues(value) {
        if (Array.isArray(value)) return value.map((entry) => String(entry || "").trim()).filter(Boolean);
        if (value && typeof value === "object") return Object.keys(value).filter((key) => value[key]);
        return String(value || "").split(",").map((entry) => entry.trim()).filter(Boolean);
    }

    function renderManagedProficiencyControl(path, value) {
        const options = path.endsWith(".proficient") ? [[0, "Nessuna"], [1, "Competente"]]
            : [[0, "Nessuna"], [.5, "Mezza"], [1, "Competente"], [2, "Maestria"]];
        return renderManagedActorControl(path, "select-number", Number(value || 0), { options });
    }

    function renderManagedActorControl(path, type, fallbackValue, options = {}) {
        const metadata = currentDocument?.definition?.editor?.fields?.[path];
        if (metadata?.editable === false) {
            return `<span class="managed-controlled-stat"><input disabled value="${escapeAttr(metadata.effective ?? fallbackValue)}" aria-label="Valore effettivo in Foundry"><small>Base ${escapeHtml(String(metadata.base))} · Effettivo ${escapeHtml(String(metadata.effective))}<br>${escapeHtml(metadata.reason || "Controllato da un effetto attivo")}</small></span>`;
        }
        const desired = getManagedActorDesiredValue(path, fallbackValue);
        const serialized = escapeAttr(JSON.stringify(desired ?? null));
        const common = `data-managed-actor-path="${escapeAttr(path)}" data-managed-actor-type="${escapeAttr(type)}" data-managed-actor-original="${serialized}"`;
        const className = options.className ? ` class="${escapeAttr(options.className)}"` : "";
        if (type === "chip-list") {
            const selected = normalizeManagedTraitValues(desired);
            const values = Array.isArray(options.options) ? options.options : [];
            const known = new Set(values.map(([value]) => String(value)));
            const other = selected.filter((value) => !known.has(String(value)));
            return `<div class="managed-choice-control" ${common}>${values.map(([value, label]) => `<label class="managed-choice"><input type="checkbox" value="${escapeAttr(value)}" ${selected.includes(String(value)) ? "checked" : ""}><span>${escapeHtml(label)}</span></label>`).join("")}<label class="managed-choice-other"><span>Altro</span><input type="text" value="${escapeAttr(other.join(", "))}" placeholder="Tipi aggiuntivi, separati da virgola" data-managed-choice-other></label></div>`;
        }
        if (type === "boolean") return `<input type="checkbox" ${desired ? "checked" : ""} ${common}${className}>`;
        if (type === "select" || type === "select-number") {
            const values = Array.isArray(options.options) ? [...options.options] : [];
            if (!values.some(([value]) => String(value) === String(desired))) values.unshift([desired, String(desired || "Altro")]);
            return `<select ${common}${className}>${values.map(([value, label]) => `<option value="${escapeAttr(value)}" ${String(value) === String(desired) ? "selected" : ""}>${escapeHtml(label)}</option>`).join("")}</select>`;
        }
        const inputType = type === "number" ? "number" : "text";
        const value = type === "list" ? normalizeManagedTraitValues(desired).join(", ") : String(desired ?? "");
        const bounds = type === "number" ? `${options.min !== undefined ? ` min="${Number(options.min)}"` : ""}${options.max !== undefined ? ` max="${Number(options.max)}"` : ""}${options.step !== undefined ? ` step="${options.step === "any" ? "any" : Number(options.step)}"` : ""}` : "";
        return `<input type="${inputType}" value="${escapeAttr(value)}"${bounds}${options.placeholder ? ` placeholder="${escapeAttr(options.placeholder)}"` : ""} ${common}${className}>`;
    }

    function findManagedActorUpdateCommand() {
        const commands = Array.isArray(currentDocument?.sync?.commands) ? currentDocument.sync.commands : [];
        return commands.find((command) => command.kind === "actor.update") || null;
    }

    function getManagedActorDesiredValue(path, fallbackValue) {
        const command = findManagedActorUpdateCommand();
        const patch = (Array.isArray(command?.patches) ? command.patches : []).find((entry) => entry.path === path);
        return patch ? patch.value : fallbackValue;
    }

    function renderManagedActorCommandStatus() {
        const command = findManagedActorUpdateCommand();
        if (!command) return "";
        const label = command.status === "pending" ? formatManagedPendingFields(command.patches || []) : command.status === "conflict" ? formatManagedActorConflict(command) : `Invio non applicato: ${command.error || "Foundry non ha accettato i valori"}. Controlla i campi e salva per riprovare.`;
        return `<span class="managed-actor-sync managed-actor-sync--${escapeAttr(command.status || "pending")}"><i class="fas ${command.status === "pending" ? "fa-clock" : "fa-triangle-exclamation"}"></i> ${escapeHtml(label)}</span>`;
    }
    function formatManagedActorConflict(command) {
        const patches = Array.isArray(command?.patches) ? command.patches : [];
        const current = command?.current && typeof command.current === "object" ? command.current : {};
        const alreadySatisfied = patches.length > 0 && patches.every((patch) => Object.prototype.hasOwnProperty.call(current, patch.path)
            && sameManagedFormValue(current[patch.path], patch.value, patch.path));
        if (alreadySatisfied) return "Valore gi\u00e0 presente in Foundry. Salva per chiudere l'avviso";
        const conflict = patches.find((patch) => Object.prototype.hasOwnProperty.call(current, patch.path)
            && !sameManagedFormValue(current[patch.path], patch.value, patch.path)
            && !sameManagedFormValue(current[patch.path], patch.baseValue, patch.path));
        if (!conflict) return command?.error ? `Conflitto: ${command.error}. Salva per confermare` : "Conflitto: salva per confermare";
        return `Conflitto — ${managedActorFieldLabel(conflict.path)}: richiesto ${formatManagedConflictValue(conflict.value)}, Foundry ${formatManagedConflictValue(current[conflict.path])}. Salva per confermare`;
    }

    function formatManagedConflictValue(value) {
        if (value === null || value === undefined || value === "") return "vuoto";
        if (Array.isArray(value)) return value.length ? value.join(", ") : "nessuno";
        if (typeof value === "boolean") return value ? "sì" : "no";
        return String(value);
    }
    function renderManagedEffects(effects, canEdit = false) {
        const cards = effects.map((effect) => {
            const command = findManagedEffectCommand(effect);
            const status = command ? renderManagedEntitySyncStatus(command) : "";
            const desiredName = getManagedEffectDesiredValue(effect, command, "name", String(effect.name ?? "Effetto"));
            const desiredDisabled = getManagedEffectDesiredValue(effect, command, "disabled", effect.disabled === true) === true;
            const desiredStatuses = getManagedEffectDesiredValue(effect, command, "statuses", Array.isArray(effect.statuses) ? effect.statuses : []);
            const desiredDuration = getManagedEffectDesiredValue(effect, command, "duration", effect.duration ?? {});
            const desiredChanges = getManagedEffectDesiredValue(effect, command, "changes", effect.changes ?? []);
            if (!canEdit) return `<article class="managed-effect-card${desiredDisabled ? " is-inactive" : ""}"><div class="managed-effect-title"><i class="fas fa-wand-magic-sparkles" aria-hidden="true"></i><div><h3>${escapeHtml(desiredName)}</h3><span>${desiredDisabled ? "Disattivato" : "Attivo"}</span></div></div>${desiredStatuses.length ? `<p>${escapeHtml(desiredStatuses.join(", "))}</p>` : ""}</article>`;
            return `<article class="managed-effect-card" data-managed-effect-form="${escapeAttr(effect.id || effect.clientId || "")}" data-managed-effect-id="${escapeAttr(effect.id || "")}" data-managed-effect-client-id="${escapeAttr(effect.clientId || "")}">${status}<div class="managed-effect-title"><i class="fas fa-wand-magic-sparkles"></i><label><span>Nome</span><input type="text" value="${escapeAttr(desiredName)}" data-managed-effect-path="name" data-managed-effect-type="text" data-managed-effect-original="${escapeAttr(JSON.stringify(effect.name || "Effetto"))}"></label><label class="managed-item-check"><input type="checkbox" ${desiredDisabled ? "checked" : ""} data-managed-effect-path="disabled" data-managed-effect-type="boolean" data-managed-effect-original="${effect.disabled ? "true" : "false"}"><span>Disattivato</span></label></div><label><span>Stati</span><input type="text" value="${escapeAttr(desiredStatuses.join(", "))}" data-managed-effect-path="statuses" data-managed-effect-type="list" data-managed-effect-original="${escapeAttr(JSON.stringify(effect.statuses || []))}"></label><div class="managed-effect-json-grid"><label><span>Durata</span><textarea rows="5" data-managed-effect-path="duration" data-managed-effect-type="json" data-managed-effect-original="${escapeAttr(JSON.stringify(desiredDuration))}">${escapeHtml(JSON.stringify(desiredDuration, null, 2))}</textarea></label><label><span>Modifiche</span><textarea rows="5" data-managed-effect-path="changes" data-managed-effect-type="json" data-managed-effect-original="${escapeAttr(JSON.stringify(desiredChanges))}">${escapeHtml(JSON.stringify(desiredChanges, null, 2))}</textarea></label></div><div class="managed-item-actions"><span data-managed-effect-result></span><button type="button" class="button-gold-outline managed-danger-action" data-managed-effect-delete><i class="fas fa-trash"></i> Elimina</button><button type="button" class="button-gold-outline managed-primary-action" data-managed-effect-save><i class="fas fa-cloud-arrow-up"></i> Invia a Foundry</button></div></article>`;
        }).join("");
        const creator = canEdit ? `<details class="managed-create-editor managed-effect-create"><summary><span><i class="fas fa-plus"></i> Nuovo effetto</span><i class="fas fa-chevron-down"></i></summary><div class="managed-create-form" data-managed-effect-create-form><div class="managed-item-fields"><label><span>Nome</span><input type="text" value="Nuovo effetto" data-managed-effect-create-field="name"></label><label><span>Stati</span><input type="text" placeholder="prone, poisoned" data-managed-effect-create-field="statuses"></label><label class="managed-item-check"><input type="checkbox" data-managed-effect-create-field="disabled"><span>Crea disattivato</span></label></div><div class="managed-effect-json-grid"><label><span>Durata</span><textarea rows="4" data-managed-effect-create-field="duration">{}</textarea></label><label><span>Modifiche</span><textarea rows="4" data-managed-effect-create-field="changes">[]</textarea></label></div><div class="managed-item-actions"><span data-managed-effect-create-result></span><button type="button" class="button-gold-outline managed-primary-action" data-managed-effect-create><i class="fas fa-plus"></i> Crea in Foundry</button></div></div></details>` : "";
        return `<section id="managed-effects" class="managed-panel managed-panel--wide managed-panel--effects"><header class="managed-panel-heading"><div><span class="managed-panel-eyebrow">Condizioni e automazioni</span><h2><i class="fas fa-wand-magic-sparkles"></i> ${canEdit ? "Effetti attivi" : "Effetti"}</h2></div><span class="managed-count-badge">${effects.length}</span></header><div class="managed-effects-grid">${cards || `<div class="managed-empty-state"><i class="fas fa-wand-magic-sparkles"></i><strong>Nessun effetto</strong></div>`}</div>${creator}</section>`;
    }

    function findManagedEffectCommand(effect) {
        const commands = Array.isArray(currentDocument?.sync?.commands) ? currentDocument.sync.commands : [];
        return commands.find((command) => String(command.kind || "").startsWith("effect.") && ((effect.id && command.target?.effectId === effect.id) || (effect.clientId && command.target?.clientId === effect.clientId))) || null;
    }

    function getManagedEffectBaseValue(effect, path) {
        if (path === "name") return String(effect?.name ?? "Effetto");
        if (path === "disabled") return effect?.disabled === true;
        if (path === "statuses") return Array.isArray(effect?.statuses) ? effect.statuses : [];
        if (path === "duration") return effect?.duration ?? {};
        if (path === "changes") return effect?.changes ?? [];
        if (path === "img") return String(effect?.img || "");
        return undefined;
    }

    function getManagedEffectDesiredValue(effect, command, path, fallbackValue = undefined) {
        const patch = (Array.isArray(command?.patches) ? command.patches : []).find((entry) => entry.path === path);
        return patch ? patch.value : (fallbackValue !== undefined ? fallbackValue : getManagedEffectBaseValue(effect, path));
    }

    function findCurrentManagedEffect(effectId, clientId) {
        return (Array.isArray(currentDocument?.definition?.effects) ? currentDocument.definition.effects : []).find((effect) => (effectId && effect.id === effectId) || (!effectId && clientId && effect.clientId === clientId));
    }
    function renderManagedEntitySyncStatus(command) {
        const action = String(command.kind || "").endsWith(".delete") ? "Eliminazione" : String(command.kind || "").endsWith(".create") ? "Creazione" : "Modifica";
        const label = command.status === "pending" ? `${action} in attesa di Foundry` : command.status === "conflict" ? `Conflitto: ${command.error || action}` : `${action} fallita: ${command.error || "riprova"}`;
        return `<div class="managed-item-sync managed-item-sync--${escapeAttr(command.status || "pending")}"><i class="fas ${command.status === "pending" ? "fa-clock" : "fa-triangle-exclamation"}"></i> ${escapeHtml(label)}</div>`;
    }
    function renderManagedVariantsEditor(variants, canEdit) {
        const cards = variants.map((variant) => `<article class="managed-variant" data-managed-variant="${escapeAttr(variant.id)}">
            <div class="managed-variant-preview">
                ${window.CriptaRosterMedia?.videoMarkup?.(resolveMedia(variant.path), variant.name) || renderImage(variant.path, variant.name || "Variante")}
                <span>${/-webm-foundry-r\d+\.webp(?:[?#]|$)/i.test(variant.path) ? "WebM · " : ""}r${Number(variant.revision || 1)}</span>
            </div>
            <div class="managed-variant-body">
                ${canEdit ? `
                    <label><span>Nome variante</span><input type="text" value="${escapeAttr(variant.name || "Variante")}" data-managed-variant-name="${escapeAttr(variant.id)}"></label>
                    <div class="managed-variant-row">
                        <label><span>Dimensione</span><input type="number" min="0.5" max="12" step="0.25" value="${Number(variant.width || 1)}" data-managed-variant-size="${escapeAttr(variant.id)}"></label>
                        <span class="managed-source-badge"><i class="fas fa-arrows-rotate"></i> ${variant.source === "site" ? "Sito" : "Foundry"}</span>
                    </div>
                    <label class="managed-file-field"><span>Sostituisci immagine</span><input type="file" accept="image/*" data-managed-variant-file="${escapeAttr(variant.id)}"></label>
                    <label class="managed-remove-field"><input type="checkbox" data-managed-variant-remove="${escapeAttr(variant.id)}"><span>Rimuovi questa variante</span></label>
                ` : `<h3>${escapeHtml(formatManagedVariantName(variant.name || "Variante"))}</h3><p>${escapeHtml(`${variant.width || 1} × ${variant.height || variant.width || 1}`)}</p>`}
            </div>
        </article>`).join("");
        const empty = !variants.length ? `<div class="managed-empty-state"><i class="fas fa-layer-group"></i><strong>Nessuna variante</strong><span>Il token base continuerà a essere usato normalmente.</span></div>` : "";
        const add = canEdit ? `<fieldset class="managed-variant-add"><legend><i class="fas fa-plus"></i> Nuova variante</legend><p>Carica un WebP o un'altra immagine: verrà convertita e collegata automaticamente anche a Foundry.</p><div><label><span>Nome</span><input type="text" value="Nuova variante" data-managed-variant-add-name></label><label><span>Dimensione token</span><input type="number" min="0.5" max="12" step="0.25" value="1" data-managed-variant-add-size></label><label class="managed-file-field"><span>Immagine</span><input type="file" accept="image/*" data-managed-variant-add-file></label></div></fieldset>` : "";
        return `<section id="managed-variants" class="managed-panel managed-panel--wide managed-panel--variants"><header class="managed-panel-heading"><div><span class="managed-panel-eyebrow">Raccolta condivisa</span><h2><i class="fas fa-layer-group"></i> Varianti token</h2></div><span class="managed-count-badge">${variants.length}</span></header><div class="managed-variants">${cards}${empty}</div>${add}</section>`;
    }
    function renderManagedMerchantShop(merchant = {}) {
        const inventory = Array.isArray(merchant.inventory) ? merchant.inventory : [];
        const subtitle = String(merchant.subtitle || "").trim();
        const cards = inventory.map((entry, index) => renderManagedMerchantCard(entry, index)).join("");
        const empty = `<div class="managed-empty-state managed-merchant-empty"><i class="fas fa-shop-lock"></i><strong>Banco vuoto</strong><span>Il mercante non ha articoli disponibili.</span></div>`;
        return `<section id="managed-shop" class="managed-panel managed-panel--wide managed-panel--merchant">
            <header class="managed-panel-heading managed-merchant-heading">
                <div><span class="managed-panel-eyebrow">Emporio</span><h2><i class="fas fa-store"></i> Negozio</h2>${subtitle ? `<p>${escapeHtml(subtitle)}</p>` : ""}</div>
                <span class="managed-count-badge">${inventory.length}</span>
            </header>
            <div class="managed-merchant-grid">${cards || empty}</div>
        </section>`;
    }

    function renderManagedMerchantCard(entry = {}, index = 0) {
        const presentation = getManagedMerchantCatalogPresentation(entry);
        const displayEntry = presentation.entry;
        const description = presentation.description;
        const preview = truncatePreview(description, 360);
        const meta = formatEntryMeta(displayEntry);
        const stock = formatManagedMerchantStock(entry.stock);
        const campaignItemId = sanitizeId(entry.campaignItemId || "");
        const catalogLink = campaignItemId ? `<a class="managed-merchant-catalog-link" href="${escapeAttr(buildManagedMerchantCatalogLink(campaignItemId))}"><i class="fas fa-book-open"></i> Scheda oggetto</a>` : "";
        const imagePath = String(presentation.image || "").trim();
        const imageUrl = imagePath ? resolveMedia(imagePath) : "";
        const image = imageUrl ? `<button type="button" class="managed-merchant-item-media" data-managed-image-open="${escapeAttr(imageUrl)}" data-managed-image-title="${escapeAttr(displayEntry.name || "Oggetto")}" aria-label="Ingrandisci immagine di ${escapeAttr(displayEntry.name || "Oggetto")}"><img src="${escapeAttr(imageUrl)}" alt="${escapeAttr(displayEntry.name || "Oggetto")}" loading="lazy" decoding="async"><span aria-hidden="true"><i class="fas fa-expand"></i></span></button>` : "";
        const facts = getManagedMerchantFacts(displayEntry);
        const normalizedDescription = String(description || "").replace(/s+/g, " ").trim().toLocaleLowerCase("it");
        const descriptionRepeatedByProperty = normalizedDescription && presentation.properties.some((property) =>
            String(property.description || "").replace(/s+/g, " ").trim().toLocaleLowerCase("it") === normalizedDescription
        );
        const properties = renderManagedMerchantCatalogProperties(presentation.properties);
        const notes = presentation.notes ? `<aside class="managed-merchant-catalog-notes"><i class="fas fa-note-sticky"></i><span>${formatManagedPreview(presentation.notes)}</span></aside>` : "";
        const detailBody = [
            description && !descriptionRepeatedByProperty ? `<p>${formatManagedPreview(description)}</p>` : "",
            properties,
            facts.length ? `<dl>${facts.map((fact) => `<div><dt>${escapeHtml(fact.label)}</dt><dd>${escapeHtml(fact.value)}</dd></div>`).join("")}</dl>` : "",
            notes
        ].filter(Boolean).join("");
        const details = detailBody ? `<details class="managed-merchant-details"><summary><span><i class="fas fa-scroll"></i> Scheda articolo</span><i class="fas fa-chevron-down"></i></summary><div>${detailBody}</div></details>` : "";
        const order = String(index + 1).padStart(2, "0");
        return `<article class="managed-merchant-item ${stock.className} ${presentation.catalog ? "is-catalog-linked" : ""} ${image ? "has-catalog-image" : ""}">
            ${image}
            <div class="managed-merchant-item-copy">
                <header><div class="managed-merchant-title"><span class="managed-merchant-order">${order}</span><div><h3>${escapeHtml(displayEntry.name || "Oggetto")}</h3>${meta ? `<span>${escapeHtml(meta)}</span>` : ""}</div></div><strong class="managed-merchant-price" aria-label="${escapeAttr(formatManagedMerchantPrice(entry))}">${renderManagedMerchantPrice(entry)}</strong></header>
                <div class="managed-merchant-item-bar"><span class="managed-merchant-stock"><i class="fas ${stock.icon}"></i> ${escapeHtml(stock.label)}</span>${catalogLink}</div>
                ${preview ? `<p class="managed-merchant-preview">${formatManagedPreview(preview)}</p>` : ""}
                ${details}
            </div>
        </article>`;
    }

    function getManagedMerchantCatalogPresentation(entry = {}) {
        const campaignItemId = sanitizeId(entry.campaignItemId || "");
        const catalog = campaignItemId
            ? campaignItemCatalog.find((item) => sanitizeId(item?.id || item?.name) === campaignItemId) || null
            : null;
        if (!catalog) {
            const description = stripManagedDuplicateHeading(htmlToText(normalizeManagedMerchantDescription(entry.description)), entry.name);
            return { catalog: null, entry, description, properties: [], notes: "", image: "" };
        }

        const canonicalDocument = catalog?.foundry?.document && typeof catalog.foundry.document === "object"
            ? catalog.foundry.document
            : {};
        const canonicalSystem = canonicalDocument.system && typeof canonicalDocument.system === "object"
            ? canonicalDocument.system
            : {};
        const rarityKey = normalizeManagedCatalogRarity(catalog.rarity);
        const definition = {
            ...(entry.definition || {}),
            ...canonicalSystem,
            ...(canonicalSystem.rarity || !rarityKey ? {} : { rarity: rarityKey })
        };
        const displayEntry = {
            ...entry,
            name: String(catalog.name || entry.name || "Oggetto"),
            type: String(canonicalDocument.type || entry.type || "item"),
            definition
        };
        const properties = (Array.isArray(catalog.properties) ? catalog.properties : [])
            .filter((property) => property && property.hidden !== true)
            .map((property) => ({
                name: String(property.name || "").trim(),
                charges: String(property.charges || "").trim(),
                description: String(property.description || "").trim(),
                genial: property.genial === true && property.negative !== true,
                negative: property.negative === true
            }))
            .filter((property) => property.name || property.description);
        const fallbackDescription = stripManagedDuplicateHeading(htmlToText(normalizeManagedMerchantDescription(entry.description)), entry.name);
        const summary = String(catalog.summary || "").trim();
        const description = summary || properties.find((property) => property.description)?.description || fallbackDescription;
        return {
            catalog,
            entry: displayEntry,
            description,
            properties,
            notes: String(catalog.notes || "").trim(),
            image: getManagedMerchantCatalogImage(catalog, canonicalDocument)
        };
    }

    function getManagedMerchantCatalogImage(catalog = {}, canonicalDocument = {}) {
        const catalogImage = String(catalog.image || "").trim();
        if (catalogImage) return catalogImage;
        const foundryImage = String(canonicalDocument.img || "").trim();
        return /^(?:https?:|data:image\/|blob:|\/?media\/|assets\/)/i.test(foundryImage) ? foundryImage : "";
    }

    function normalizeManagedCatalogRarity(value) {
        const key = String(value || "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, "");
        return ({ comune: "common", noncomune: "uncommon", raro: "rare", epico: "veryRare", moltoraro: "veryRare", leggendario: "legendary", artefatto: "artifact" })[key] || "";
    }

    function renderManagedMerchantCatalogProperties(properties = []) {
        if (!properties.length) return "";
        return `<div class="managed-merchant-catalog-properties">${properties.map((property) => `
            <section class="${property.negative ? "is-negative" : property.genial ? "is-genial" : ""}">
                ${property.name ? `<h4>${escapeHtml(property.name)}${property.charges ? `<small>${escapeHtml(property.charges)}</small>` : ""}</h4>` : ""}
                ${property.description ? `<p>${formatManagedPreview(property.description)}</p>` : ""}
            </section>`).join("")}</div>`;
    }
    function buildManagedMerchantCatalogLink(campaignItemId) {
        const target = new URL("../oggetti.html", window.location.href);
        const campaignId = window.CriptaApp?.campaigns?.currentId?.() || "";
        if (campaignId && campaignId !== "cripta-di-sangue") target.searchParams.set("campaign", campaignId);
        target.hash = campaignItemId;
        return `${target.pathname}${target.search}${target.hash}`;
    }

    function formatManagedMerchantPrice(entry = {}) {
        if (window.CriptaEconomyService && managedEconomyRegistry) {
            return window.CriptaEconomyService.formatCost(entry, managedEconomyRegistry);
        }
        const price = entry?.price || {};
        const value = Math.max(0, Number(price.value ?? 0) || 0);
        const labels = { cp: "mr", sp: "ma", ep: "me", gp: "mo", pp: "mp" };
        const amount = new Intl.NumberFormat("it-IT", { maximumFractionDigits: 2 }).format(value);
        return `${amount} ${labels[String(price.denomination || "gp").toLowerCase()] || String(price.denomination || "mo")}`;
    }

    function renderManagedMerchantPrice(entry = {}) {
        const components = window.CriptaEconomyService?.costComponents?.(entry, managedEconomyRegistry) || [];
        if (!components.length) return `<span class="managed-merchant-price-component"><span class="managed-merchant-price-amount">${escapeHtml(formatManagedMerchantPrice(entry))}</span></span>`;
        return components.map((component) => {
            const icon = component.icon
                ? `<img class="managed-merchant-currency-icon" src="${escapeAttr(resolveMedia(component.icon))}" alt="" aria-hidden="true" loading="eager" decoding="async">`
                : `<span class="managed-merchant-currency-label">${escapeHtml(component.label)}</span>`;
            return `<span class="managed-merchant-price-component" title="${escapeAttr(component.currency?.name || component.label || component.currencyId)}"><span class="managed-merchant-price-amount">${escapeHtml(component.formattedAmount)}</span>${icon}</span>`;
        }).join('<span class="managed-merchant-price-plus" aria-hidden="true">+</span>');
    }

    function formatManagedMerchantStock(value) {
        if (value === null || value === undefined || value === "") return { label: "Disponibilit\u00e0 illimitata", icon: "fa-infinity", className: "has-stock" };
        const stock = Math.max(0, Math.floor(Number(value) || 0));
        if (!stock) return { label: "Esaurito", icon: "fa-ban", className: "is-sold-out" };
        return { label: stock === 1 ? "Ultimo disponibile" : `${stock} disponibili`, icon: "fa-box-open", className: "has-stock" };
    }

    function getManagedMerchantFacts(entry = {}) {
        const definition = entry.definition || {};
        const rarityLabels = { common: "Comune", uncommon: "Non comune", rare: "Raro", veryRare: "Molto raro", legendary: "Leggendario", artifact: "Artefatto" };
        const facts = [];
        const add = (label, value) => {
            if (value === undefined || value === null || value === "" || value === false) return;
            facts.push({ label, value: String(value) });
        };
        add("Rarit\u00e0", rarityLabels[String(definition.rarity || "")] || definition.rarity);
        const weight = definition.weight && typeof definition.weight === "object" ? definition.weight.value : definition.weight;
        const weightUnits = definition.weight && typeof definition.weight === "object" ? definition.weight.units : "";
        add("Peso", weight !== undefined && weight !== null && weight !== "" ? `${weight}${weightUnits ? ` ${weightUnits}` : ""}` : "");
        add("Sintonia", definition.attunement || definition.attuned ? "Richiesta" : "");
        add("Livello", definition.level);
        const activation = definition.activation || {};
        add("Attivazione", activation.type ? [activation.cost, activation.type].filter((value) => value !== undefined && value !== "").join(" ") : "");
        const range = definition.range || {};
        add("Gittata", range.value !== undefined && range.value !== null && range.value !== "" ? `${range.value}${range.units ? ` ${range.units}` : ""}` : "");
        add("Requisiti", definition.requirements);
        const uses = definition.uses || {};
        add("Utilizzi", uses.max ? `${uses.max}${uses.per ? ` / ${uses.per}` : ""}` : "");
        return facts;
    }

    function renderEntries(title, entries, canEdit = false, sectionId = "") {
        const generateDrops = sectionId === "managed-inventory" && canGenerateManagedDrops(currentDocument);
        if (!entries.length && !canEdit && !generateDrops) return "";
        const panelIcon = title === "Incantesimi" ? "fa-wand-sparkles" : title === "Inventario" ? "fa-boxes-stacked" : "fa-burst";
        const collectionKind = title === "Incantesimi" ? "spells" : title === "Inventario" ? "inventory" : "capabilities";
        const preparedEntries = entries.map((entry) => ({ entry, group: getManagedEntryGroup(entry, collectionKind) }));
        const groups = Array.from(new Set(preparedEntries.map(({ group }) => group.key))).map((key) => ({
            ...preparedEntries.find(({ group }) => group.key === key).group,
            entries: preparedEntries.filter(({ group }) => group.key === key).map(({ entry }) => entry)
        })).sort((left, right) => left.order - right.order);
        if (collectionKind === "inventory") groups.forEach((group) => group.entries.sort(compareManagedInventoryEntries));
        const cardsFor = (groupEntries, groupKey) => groupEntries.map((entry) => renderManagedEntryCard(entry, canEdit, groupKey, collectionKind, entries)).join("");
        const groupedContent = groups.length ? groups.map((group) => `<section class="managed-entry-group managed-entry-group--${escapeAttr(group.key)}" data-managed-entry-group="${escapeAttr(group.key)}"><header>${group.icon ? `<i class="fas ${escapeAttr(group.icon)}" aria-hidden="true"></i>` : ""}<span>${escapeHtml(group.label)}</span>${group.description ? `<small>${escapeHtml(group.description)}</small>` : ""}<b>${group.entries.length}</b></header><div class="managed-entry-grid">${cardsFor(group.entries, group.key)}</div></section>`).join("") : "";
        const empty = !entries.length ? `<div class="managed-empty-state"><i class="fas ${panelIcon}"></i><strong>Nessun elemento</strong><span>Puoi aggiungerne uno entrando in modifica.</span></div>` : "";
        const hasUnprepared = collectionKind === "spells" && entries.some((entry) => getManagedSpellPreparation(entry, findManagedItemCommand(entry))?.key === "unprepared");
        const filterGroups = [...groups];
        if (entries.some(entry => getManagedAlternateLegendaryCost(entry)) && !groups.some(group => group.key === "legendary")) {
            filterGroups.push({key:"legendary", label:"Leggendarie"});
        }
        const groupFilterButtons = filterGroups.length > 1 ? `<span class="managed-filter-label">Tipo</span><button type="button" class="is-active" data-managed-entry-filter="all" aria-pressed="true">Tutti</button>${filterGroups.map((group) => `<button type="button" data-managed-entry-filter="${escapeAttr(group.key)}" aria-pressed="false">${escapeHtml(group.shortLabel || group.label)}</button>`).join("")}` : "";
        const preparationFilterButton = hasUnprepared ? `<button type="button" data-managed-prepared-only aria-pressed="false"><i class="fas fa-circle-check"></i> Solo preparati</button>` : "";
        const inventoryFilterButtons = collectionKind === "inventory" && entries.length ? renderManagedInventoryFilterButtons(entries) : "";
        const filterButtons = groupFilterButtons || preparationFilterButton || inventoryFilterButtons ? `<div class="managed-filter-chips${collectionKind === "inventory" ? " managed-filter-chips--inventory" : ""}" role="group" aria-label="Filtra ${escapeAttr(title)}">${groupFilterButtons}${inventoryFilterButtons}${preparationFilterButton}</div>` : "";
        const tools = entries.length > 5 ? `<div class="managed-collection-tools"><label class="managed-collection-search"><i class="fas fa-magnifying-glass"></i><input type="search" placeholder="Cerca ${escapeAttr(title.toLowerCase())}" aria-label="Cerca ${escapeAttr(title.toLowerCase())}" data-managed-entry-search></label>${filterButtons}<span class="managed-collection-result"><b data-managed-visible-count>${entries.length}</b> risultati</span></div>` : filterButtons ? `<div class="managed-collection-tools">${filterButtons}<span class="managed-collection-result"><b data-managed-visible-count>${entries.length}</b> risultati</span></div>` : "";
        const overview = collectionKind === "inventory" && entries.length ? renderManagedInventoryOverview(entries) : "";
        const legendarySummary = collectionKind === "capabilities" ? renderManagedLegendaryCapabilitySummary() : "";
        return `<details${sectionId ? ` id="${escapeAttr(sectionId)}"` : ""} class="managed-panel managed-panel--wide managed-panel--entries managed-collection managed-collection--${collectionKind}" data-managed-collection="${collectionKind}"><summary class="managed-panel-heading managed-collection-summary"><div><h2><i class="fas ${panelIcon}"></i> ${escapeHtml(title)}</h2></div><span class="managed-collection-summary-meta"><span class="managed-count-badge">${entries.length}</span><i class="fas fa-chevron-down" aria-hidden="true"></i></span></summary><div class="managed-collection-body">${entries.length ? `${overview}${legendarySummary}${tools}<div class="managed-entry-groups">${groupedContent}</div>` : empty}${canEdit ? renderManagedItemCreator(title) : ""}</div></details>`;
    }

    function renderManagedLegendaryCapabilitySummary() {
        if (String(currentDocument?.actorType || "").toLowerCase() !== "npc") return "";
        const stats = getManagedLegendaryResourceStats(
            currentDocument?.definition?.resources || {},
            currentDocument?.runtime?.resources || {},
            currentDocument.actorType,
            managedActorHasSharedRuntime(currentDocument)
        );
        if (!stats.length) return "";
        return `<aside class="managed-legendary-summary" aria-label="Risorse leggendarie"><div><i class="fas fa-crown" aria-hidden="true"></i><span><strong>Risorse leggendarie</strong></span></div><dl>${stats.map((entry) => `<div class="managed-legendary-resource managed-legendary-resource--${entry.key}"><dt><i class="fas ${escapeAttr(entry.icon)}" aria-hidden="true"></i>${escapeHtml(entry.label)}</dt><dd><strong>${escapeHtml(formatManagedStatValue(entry))}</strong><small>${escapeHtml(entry.note || "")}</small></dd></div>`).join("")}</dl></aside>`;
    }

    function managedRawCollectionValues(value) {
        if (value === undefined || value === null || value === "") return [];
        if (Array.isArray(value)) return value;
        if (value instanceof Set || value instanceof Map) return Array.from(value.values());
        if (typeof value === "object") return Object.values(value);
        return [value];
    }

    function managedSaveAbilityValues(value) {
        return managedRawCollectionValues(value)
            .map((entry) => String(entry || "").trim())
            .filter((entry) => entry && !/^\[object\s+(?:set|map|object)\]$/i.test(entry));
    }

    function getManagedRawActivity(entry, activityId) {
        const source = entry?.definition?.activities;
        if (!source || typeof source !== "object") return null;
        const entries = Array.isArray(source)
            ? source.map((activity, index) => [activity?._id || activity?.id || index, activity])
            : Object.entries(source);
        return entries.find(([id, activity]) => [id, activity?._id, activity?.id].some((candidate) => String(candidate || "") === String(activityId || "")))?.[1] || null;
    }

    function resolveManagedRawFormula(value, entry, activity = {}) {
        const definition = entry?.definition || {};
        const ability = String(activity?.attack?.ability || definition?.attack?.ability || definition?.ability || "").toLowerCase();
        const abilityMod = Number(currentDocument?.definition?.abilities?.[ability]?.mod || 0);
        const proficiency = Number(currentDocument?.definition?.attributes?.prof || 0);
        return String(value || "")
            .replace(/@mod\b/g, String(abilityMod))
            .replace(/@prof\b/g, String(proficiency))
            .replace(/@abilities\.([a-z]{3})\.mod\b/gi, (_, key) => String(Number(currentDocument?.definition?.abilities?.[String(key).toLowerCase()]?.mod || 0)))
            .replace(/\s+/g, " ")
            .trim();
    }

    function managedRawDamageSourceFormula(part) {
        if (Array.isArray(part)) return String(part[0] || "").trim();
        if (!part || typeof part !== "object") return "";
        const customFormula = part.custom?.enabled ? part.custom?.formula : "";
        let formula = String(customFormula || part.formula || "").trim();
        if (formula) return formula;
        const number = part.number ?? part.dice?.number;
        const denomination = part.denomination ?? part.dice?.denomination;
        const bonus = String(part.bonus ?? "").trim();
        const dice = number && denomination ? `${number}d${denomination}` : "";
        return dice && bonus ? `${dice}${bonus.startsWith("-") ? " " : " + "}${bonus}` : (dice || bonus);
    }

    function getManagedDamageAbilityKey(entry, activity = {}) {
        let ability = String(activity?.attack?.ability || entry?.definition?.attack?.ability || entry?.definition?.ability || "").trim().toLowerCase();
        if (ability === "spellcasting") ability = String(currentDocument?.definition?.attributes?.spellcasting || "").trim().toLowerCase();
        return ["str", "dex", "con", "int", "wis", "cha"].includes(ability) ? ability : "";
    }

    function getManagedDamageActionType(entry, activity = {}) {
        const explicit = String(activity?.actionType || activity?.attack?.actionType || entry?.definition?.actionType || "").trim().toLowerCase();
        if (/^[mr][ws]ak$/.test(explicit)) return explicit;
        const attackType = String(activity?.attack?.type?.value || activity?.attack?.type || "").trim().toLowerCase();
        if (!['melee', 'ranged'].includes(attackType)) return "";
        const classification = String(activity?.attack?.type?.classification || "").trim().toLowerCase();
        const spellAttack = classification === "spell" || String(entry?.type || "").toLowerCase() === "spell";
        return `${attackType === "ranged" ? "r" : "m"}${spellAttack ? "s" : "w"}ak`;
    }

    function managedAppendDamageFormula(formula, additions = []) {
        let result = String(formula || "").trim();
        additions.map((value) => String(value || "").trim()).filter(Boolean).forEach((value) => {
            if (/^[+]?0(?:\.0+)?$/.test(value)) return;
            if (value.startsWith("-")) result = `${result} - ${value.slice(1).trim()}`;
            else result = `${result} + ${value.replace(/^\+\s*/, "")}`;
        });
        return result.replace(/\s+/g, " ").trim();
    }

    function getManagedFallbackDamageAdditions(part, entry, activity, role, sourceFormula) {
        if (role !== "primary") return [];
        const additions = [];
        const modernPart = part && typeof part === "object" && !Array.isArray(part);
        const itemType = String(entry?.type || "").trim().toLowerCase();
        const activityType = String(activity?.type || "").trim().toLowerCase();
        const actionType = getManagedDamageActionType(entry, activity);
        const ability = getManagedDamageAbilityKey(entry, activity);
        const abilityMod = Number(currentDocument?.definition?.abilities?.[ability]?.mod);
        const attackMode = String(activity?.attackMode || activity?.attack?.mode || "").trim().toLowerCase();
        const attackClassification = String(activity?.attack?.type?.classification || "").trim().toLowerCase();
        const weaponType = String(entry?.definition?.type?.value || entry?.definition?.type || "").trim().toLowerCase();
        const naturalSpellAttack = attackClassification === "spell" && weaponType === "natural";
        const deterministic = !/(?:\d+)?d\d+/i.test(String(sourceFormula || ""));
        const alreadyHasMod = /@mod\b/i.test(String(sourceFormula || ""));
        const offhand = attackMode.endsWith("offhand");
        if (modernPart && itemType === "weapon" && activityType === "attack" && ability && Number.isFinite(abilityMod)
            && !deterministic && !alreadyHasMod && (!offhand || abilityMod < 0) && !naturalSpellAttack) {
            additions.push(String(abilityMod));
        }

        const actorBonus = actionType ? currentDocument?.definition?.bonuses?.[actionType]?.damage : "";
        const itemBonus = entry?.definition?.damageBonus;
        const magicalBonus = itemType === "weapon" && entry?.definition?.magicAvailable === true
            ? entry?.definition?.magicalBonus
            : "";
        [actorBonus, itemBonus, magicalBonus].forEach((value) => {
            const resolved = resolveManagedRawFormula(value, entry, activity);
            if (resolved) additions.push(resolved);
        });
        return additions;
    }

    function summarizeManagedRawDamage(part, entry, activity, role) {
        if (!part || (typeof part !== "object" && !Array.isArray(part))) return null;
        const sourceFormula = managedRawDamageSourceFormula(part);
        let formula = resolveManagedRawFormula(sourceFormula, entry, activity);
        if (formula) formula = managedAppendDamageFormula(formula, getManagedFallbackDamageAdditions(part, entry, activity, role, sourceFormula));
        const rawTypes = Array.isArray(part) ? part[1] : (part.types ?? part.type);
        const types = managedRawCollectionValues(rawTypes).map(String).filter(Boolean);
        return formula ? { formula, types, role } : null;
    }

    function buildManagedEffectiveRollFallback(entry) {
        const definition = entry?.definition || {};
        const source = definition.activities && typeof definition.activities === "object" ? definition.activities : {};
        const activityEntries = Array.isArray(source)
            ? source.map((activity, index) => [activity?._id || activity?.id || index, activity])
            : Object.entries(source);
        const summaries = activityEntries.map(([id, activity = {}]) => {
            const damage = [];
            if (activity.damage?.includeBase !== false && definition.damage?.base) {
                const base = summarizeManagedRawDamage(definition.damage.base, entry, activity, "primary");
                if (base) damage.push(base);
            }
            managedRawCollectionValues(activity.damage?.parts).forEach((part, index) => {
                const summary = summarizeManagedRawDamage(part, entry, activity, damage.length || index > 0 ? "secondary" : "primary");
                if (summary) damage.push(summary);
            });
            const rawDc = activity.save?.dc?.formula ?? activity.save?.dc?.value ?? activity.save?.dc;
            const dc = Number(rawDc);
            const abilities = managedSaveAbilityValues(activity.save?.ability ?? activity.save?.abilities);
            return {
                id: String(activity?._id || activity?.id || id || ""),
                name: String(activity.name || entry?.name || "Attività"),
                damage,
                save: Number.isFinite(dc) && dc > 0 ? { dc, abilities } : null
            };
        }).filter((activity) => activity.damage.length || activity.save);
        if (summaries.length) return summaries;

        const fallbackDamage = [];
        managedRawCollectionValues(definition.damage?.parts).forEach((part, index) => {
            const summary = summarizeManagedRawDamage(part, entry, {}, index > 0 ? "secondary" : "primary");
            if (summary) fallbackDamage.push(summary);
        });
        if (!fallbackDamage.length && definition.damage?.base) {
            const base = summarizeManagedRawDamage(definition.damage.base, entry, {}, "primary");
            if (base) fallbackDamage.push(base);
        }
        return fallbackDamage.length ? [{ id: "base", name: String(entry?.name || "Attività"), damage: fallbackDamage, save: null }] : [];
    }

    function getManagedEffectiveRollActivities(entry) {
        const effectiveRolls = entry?.definition?.effectiveRolls && typeof entry.definition.effectiveRolls === "object"
            ? entry.definition.effectiveRolls
            : {};
        const exported = Array.isArray(effectiveRolls.activities) ? effectiveRolls.activities : [];
        const fallback = buildManagedEffectiveRollFallback(entry);
        if (!exported.length) return fallback;
        if (Number(effectiveRolls.formulaVersion || 0) >= 2) return exported;
        const fallbackById = new Map(fallback.map((activity) => [String(activity?.id || ""), activity]));
        return exported.map((activity, index) => {
            const replacement = fallbackById.get(String(activity?.id || "")) || fallback[index] || null;
            if (!replacement) return activity;
            return {
                ...activity,
                damage: Array.isArray(replacement.damage) && replacement.damage.length ? replacement.damage : activity.damage,
                save: activity.save || replacement.save || null
            };
        });
    }

    function calculateManagedDamageAverage(formula) {
        const raw = String(formula ?? "").trim();
        if (!raw || !/(?:\d+)?d\d+/i.test(raw)) return null;
        let invalidDice = false;
        const expression = raw.replace(/[−–—]/g, "-").replace(/(\d*)d(\d+)/gi, (_, countValue, facesValue) => {
            const count = Number(countValue || 1);
            const faces = Number(facesValue);
            if (!Number.isInteger(count) || count <= 0 || !Number.isInteger(faces) || faces <= 0) {
                invalidDice = true;
                return "";
            }
            return String(count * ((faces + 1) / 2));
        });
        if (invalidDice || !/^[\d+\-*/().\s]+$/.test(expression)) return null;
        const compact = expression.replace(/\s+/g, "");
        const tokens = compact.match(/\d+(?:\.\d+)?|[()+\-*/]/g);
        if (!tokens || tokens.join("") !== compact) return null;
        let index = 0;
        const parsePrimary = () => {
            const token = tokens[index];
            if (token === "+" || token === "-") {
                index += 1;
                const value = parsePrimary();
                return value === null ? null : (token === "-" ? -value : value);
            }
            if (token === "(") {
                index += 1;
                const value = parseExpression();
                if (value === null || tokens[index] !== ")") return null;
                index += 1;
                return value;
            }
            if (!/^\d+(?:\.\d+)?$/.test(token || "")) return null;
            index += 1;
            return Number(token);
        };
        const parseProduct = () => {
            let value = parsePrimary();
            if (value === null) return null;
            while (tokens[index] === "*" || tokens[index] === "/") {
                const operator = tokens[index++];
                const next = parsePrimary();
                if (next === null || (operator === "/" && next === 0)) return null;
                value = operator === "*" ? value * next : value / next;
            }
            return value;
        };
        const parseExpression = () => {
            let value = parseProduct();
            if (value === null) return null;
            while (tokens[index] === "+" || tokens[index] === "-") {
                const operator = tokens[index++];
                const next = parseProduct();
                if (next === null) return null;
                value = operator === "+" ? value + next : value - next;
            }
            return value;
        };
        const average = parseExpression();
        if (average === null || index !== tokens.length || !Number.isFinite(average)) return null;
        return Math.floor(average + Number.EPSILON);
    }

    function managedDamageIdentity(part) {
        const formula = String(part?.formula || "").replace(/[−–—]/g, "-").replace(/\s+/g, "").toLowerCase();
        if (!formula) return "";
        const types = managedRawCollectionValues(part?.types)
            .map((type) => String(type || "").trim().toLowerCase())
            .filter(Boolean)
            .sort()
            .join("|");
        return `${formula}::${types}`;
    }

    function deduplicateManagedDamageParts(parts, duplicatedBasePart) {
        const values = Array.isArray(parts) ? parts : [];
        const duplicateKey = managedDamageIdentity(duplicatedBasePart);
        if (!duplicateKey) return values;
        let found = false;
        return values.filter((part) => {
            if (managedDamageIdentity(part) !== duplicateKey) return true;
            if (found) return false;
            found = true;
            return true;
        });
    }

    function getManagedActivityAttackFact(entry, activity = {}) {
        const attack = activity?.attack && typeof activity.attack === "object" ? activity.attack : {};
        const attackType = String(attack?.type?.value || attack?.type || "").trim().toLowerCase();
        if (String(activity?.type || "").toLowerCase() !== "attack" && !attackType) return null;
        const ability = String(attack.ability || entry?.definition?.attack?.ability || entry?.definition?.ability || "").trim().toLowerCase();
        if (!ability) return null;
        const actorAbility = currentDocument?.definition?.abilities?.[ability] || {};
        const rawExtra = String(attack.bonus ?? "").trim();
        const resolvedExtra = rawExtra ? Number(resolveManagedRawFormula(rawExtra, entry, activity)) : 0;
        if (attack.flat === true) {
            if (!rawExtra || !Number.isFinite(resolvedExtra)) return null;
            return { icon: "fa-crosshairs", label: `${formatSigned(resolvedExtra)} a colpire`, className: "is-attack" };
        }
        const explicitAttack = Number(actorAbility.attack);
        const modifier = Number(actorAbility.mod);
        const proficiency = Number(currentDocument?.definition?.attributes?.prof);
        const base = Number.isFinite(explicitAttack)
            ? explicitAttack
            : Number.isFinite(modifier) && Number.isFinite(proficiency)
                ? modifier + proficiency
                : Number.NaN;
        if (!Number.isFinite(base) || (rawExtra && !Number.isFinite(resolvedExtra))) return null;
        return { icon: "fa-crosshairs", label: `${formatSigned(base + resolvedExtra)} a colpire`, className: "is-attack" };
    }

    function getManagedActivityRangeFact(entry, activity = {}) {
        const itemRange = entry?.definition?.range && typeof entry.definition.range === "object" ? entry.definition.range : {};
        const activityRange = activity?.range && typeof activity.range === "object" ? activity.range : {};
        const hasDistance = (range) => [range?.value, range?.reach].some((value) => value !== null && value !== undefined && value !== "");
        const source = activityRange.override === true || !hasDistance(itemRange) ? activityRange : itemRange;
        const value = source.value ?? source.reach;
        const units = String(source.units || itemRange.units || activityRange.units || "").trim().toLowerCase();
        const unitLabels = { ft: "ft", m: "m", km: "km", mi: "mi" };
        const numeric = value !== null && value !== undefined && value !== "" ? String(value).trim() : "";
        if (!numeric) {
            if (units === "touch") return { icon: "fa-hand", label: "Tocco", className: "is-range" };
            if (["spec", "special"].includes(units)) return { icon: "fa-location-crosshairs", label: "Gittata speciale", className: "is-range" };
            if (units === "any") return { icon: "fa-location-crosshairs", label: "Qualsiasi distanza", className: "is-range" };
            return null;
        }
        const attackType = String(activity?.attack?.type?.value || activity?.attack?.type || "").trim().toLowerCase();
        const prefix = attackType === "melee" ? "Portata" : "Gittata";
        return { icon: attackType === "melee" ? "fa-arrows-left-right" : "fa-location-crosshairs", label: `${prefix} ${numeric}${unitLabels[units] ? ` ${unitLabels[units]}` : ""}`, className: "is-range" };
    }

    function getManagedActivityAreaFact(activity = {}) {
        const template = activity?.target?.template && typeof activity.target.template === "object" ? activity.target.template : {};
        const type = String(template.type || "").trim().toLowerCase();
        const variants = {
            cone: { label: "Cono", icon: "fa-triangle", family: "cone" },
            circle: { label: "Cerchio", icon: "fa-circle", family: "circle" },
            radius: { label: "Raggio", icon: "fa-circle", family: "circle" },
            sphere: { label: "Sfera", icon: "fa-circle", family: "circle" },
            cylinder: { label: "Cilindro", icon: "fa-circle", family: "circle" },
            cube: { label: "Cubo", icon: "fa-square", family: "square" },
            square: { label: "Quadrato", icon: "fa-square", family: "square" },
            rect: { label: "Rettangolo", icon: "fa-square", family: "square" },
            line: { label: "Linea", icon: "fa-minus", family: "line" },
            wall: { label: "Muro", icon: "fa-grip-lines-vertical", family: "line" }
        };
        const variant = variants[type];
        if (!variant) return null;
        const size = template.size !== null && template.size !== undefined && template.size !== "" ? String(template.size).trim() : "";
        const width = template.width !== null && template.width !== undefined && template.width !== "" ? String(template.width).trim() : "";
        const units = String(template.units || "").trim();
        const dimensions = size ? `${size}${type === "line" && width ? ` × ${width}` : ""}${units ? ` ${units}` : ""}` : "";
        return { icon: variant.icon, label: `${variant.label}${dimensions ? ` ${dimensions}` : ""}`, className: `is-area is-${variant.family}` };
    }

    function getManagedActivityTargetFact(activity = {}) {
        const affects = activity?.target?.affects && typeof activity.target.affects === "object" ? activity.target.affects : {};
        const type = String(affects.type || "").trim().toLowerCase();
        const count = affects.count !== null && affects.count !== undefined && affects.count !== "" ? String(affects.count).trim() : "";
        const labels = {
            creature: ["creatura", "creature"], ally: ["alleato", "alleati"], enemy: ["nemico", "nemici"],
            object: ["oggetto", "oggetti"], space: ["spazio", "spazi"], self: ["sé stesso", "sé stessi"], any: ["bersaglio", "bersagli"]
        };
        if (!type || !labels[type]) return null;
        const noun = Number(count) === 1 ? labels[type][0] : labels[type][1];
        return { icon: "fa-bullseye", label: `${count ? `${count} ` : ""}${noun}`, className: "is-target" };
    }

    function getManagedActivityDurationFact(activity = {}) {
        const duration = activity?.duration && typeof activity.duration === "object" ? activity.duration : {};
        const units = String(duration.units || "").trim().toLowerCase();
        const value = duration.value !== null && duration.value !== undefined && duration.value !== "" ? Number(duration.value) : Number.NaN;
        const unitLabels = {
            turn: ["turno", "turni"], round: ["round", "round"], minute: ["minuto", "minuti"], hour: ["ora", "ore"],
            day: ["giorno", "giorni"], month: ["mese", "mesi"], year: ["anno", "anni"]
        };
        let label = "";
        if (Number.isFinite(value) && unitLabels[units]) label = `${value} ${value === 1 ? unitLabels[units][0] : unitLabels[units][1]}`;
        else if (units === "perm") label = "Permanente";
        else if (["spec", "special"].includes(units)) label = "Durata speciale";
        if (!label && duration.concentration !== true) return null;
        return { icon: "fa-hourglass-half", label: `${label || "Durata"}${duration.concentration === true ? " · concentrazione" : ""}`, className: "is-duration" };
    }

    function getManagedSaveOutcomeFact(activity = {}, effectiveActivity = {}) {
        const outcome = String(activity?.damage?.onSave || "").trim().toLowerCase();
        const hasDamage = (Array.isArray(effectiveActivity?.damage) && effectiveActivity.damage.some((part) => String(part?.formula || "").trim()))
            || managedRawCollectionValues(activity?.damage?.parts).length > 0;
        if (!hasDamage || !["half", "none", "full"].includes(outcome)) return null;
        const labels = { half: "Metà con TS riuscito", none: "Nessun danno con TS riuscito", full: "Danno completo con TS riuscito" };
        return { icon: "fa-shield", label: labels[outcome], className: "is-save-outcome" };
    }

    function getManagedActivityTacticalFacts(entry, effectiveActivity = {}, rawActivity = null) {
        if (!rawActivity) return [];
        return [
            getManagedActivityAttackFact(entry, rawActivity),
            getManagedActivityRangeFact(entry, rawActivity),
            getManagedActivityAreaFact(rawActivity),
            getManagedActivityTargetFact(rawActivity),
            getManagedActivityDurationFact(rawActivity),
            getManagedSaveOutcomeFact(rawActivity, effectiveActivity)
        ].filter(Boolean);
    }

    function renderManagedActivityTacticalFacts(facts = []) {
        return facts.map((fact) => `<span class="managed-effective-fact ${escapeAttr(fact.className || "")}"><i class="fas ${escapeAttr(fact.icon || "fa-circle-info")}" aria-hidden="true"></i><strong>${escapeHtml(fact.label || "")}</strong></span>`).join("");
    }

    function renderManagedEffectiveRolls(entry) {
        const activities = getManagedEffectiveRollActivities(entry);
        const useful = activities.filter((activity) => (Array.isArray(activity?.damage) && activity.damage.length) || Number(activity?.save?.dc) > 0);
        if (!useful.length) return "";
        const showNames = useful.length > 1;
        const rows = useful.map((activity) => {
            const rawActivity = getManagedRawActivity(entry, activity?.id);
            const includedBase = rawActivity?.damage?.includeBase !== false
                ? summarizeManagedRawDamage(entry?.definition?.damage?.base, entry, rawActivity || {}, "primary")
                : null;
            const baseKey = managedDamageIdentity(includedBase);
            const additionalKeys = new Set(managedRawCollectionValues(rawActivity?.damage?.parts)
                .map((part, index) => summarizeManagedRawDamage(part, entry, rawActivity || {}, index > 0 ? "secondary" : "primary"))
                .map(managedDamageIdentity)
                .filter(Boolean));
            const duplicatedBase = baseKey && !additionalKeys.has(baseKey) ? includedBase : null;
            const damageParts = deduplicateManagedDamageParts(activity.damage, duplicatedBase);
            const damage = damageParts.map((part, index) => {
                const formula = String(part?.formula || "").trim();
                const average = calculateManagedDamageAverage(formula);
                const averageMarkup = Number.isFinite(average) ? `<span class="managed-effective-damage-average" title="Danno medio">(${escapeHtml(average)})</span>` : "";
                const types = (Array.isArray(part?.types) ? part.types : []).map(formatManagedTraitValue).filter(Boolean).join("/");
                const role = String(part?.role || "").toLowerCase() === "secondary" || (!part?.role && index > 0)
                    ? "secondary"
                    : "primary";
                const roleLabel = role === "secondary" ? "Aggiuntivo" : "Principale";
                return formula ? `<span class="managed-effective-damage is-${role}"><i class="fas fa-burst"></i><span class="managed-effective-damage-kind">${roleLabel}</span><strong>${escapeHtml(formula)}${averageMarkup}</strong>${types ? `<small>${escapeHtml(types)}</small>` : ""}</span>` : "";
            }).filter(Boolean).join("");
            const dc = Number(activity?.save?.dc || 0);
            const exportedAbilities = managedSaveAbilityValues(activity?.save?.abilities);
            const rawSaveActivity = exportedAbilities.length ? null : rawActivity;
            const abilities = (exportedAbilities.length
                ? exportedAbilities
                : managedSaveAbilityValues(rawSaveActivity?.save?.ability ?? rawSaveActivity?.save?.abilities))
                .map((ability) => ability.toUpperCase()).join("/");
            const save = dc > 0 ? `<span class="managed-effective-save"><i class="fas fa-shield-halved"></i><strong>CD ${dc}</strong>${abilities ? `<small>${escapeHtml(abilities)}</small>` : ""}</span>` : "";
            const tactical = renderManagedActivityTacticalFacts(getManagedActivityTacticalFacts(entry, activity, rawActivity));
            const npcActivityTypes = { attack: "Attacco", save: "Tiro salvezza", damage: "Danno", heal: "Cura", utility: "Utilità", check: "Prova" };
            const activityTitle = String(currentDocument?.actorType || "").toLowerCase() === "npc" && activity?.name === entry.name
                ? npcActivityTypes[rawActivity?.type] || activity?.name
                : activity?.name;
            return `<div class="managed-effective-roll-row">${showNames ? `<b>${escapeHtml(activityTitle || "Attività")}</b>` : ""}<div>${damage}${save}${tactical}</div></div>`;
        }).join("");
        return `<div class="managed-effective-rolls" aria-label="Danni e tiri">${rows}</div>`;
    }
    function renderActivityAnimations(entry) {
        return Object.entries(entry.definition?.activities || {}).map(([key, activity]) => {
            const config = activity?.flags?.autoanimations;
            const clip = entry.media?.animations?.[activity?._id || activity?.id || key];
            const custom = config?.primary?.video;
            const onlySound = config?.soundOnly?.sound?.enable === true && Boolean(config.soundOnly.sound.file);
            if (!onlySound && !(custom?.enableCustom && /\.webm$/i.test(custom.customPath))) return "";
            const label = activity.name || entry.name || "Attività";
            const options = config.primary?.options || {};
            const speed = Number(options.playbackRate) || 1;
            const loop = config.menu === "aura" || (["templatefx","ontoken"].includes(config.menu) && options.persistent === true);
            const count = Number(options.repeat) || 1;
            const sound = onlySound ? config.soundOnly.sound : config.primary?.sound;
            const playback = loop ? "Loop persistente" : count > 1 ? `${count} riproduzioni · intervallo ${Number(options.repeatDelay ?? 1)} ms` : "Una riproduzione";
            const videoSound = custom?.enableCustom && sound?.file === custom.customPath && !onlySound;
            const audio = videoSound ? (sound.enable ? "Audio del WebM attivo" : "Audio del WebM disattivato")
                : sound?.enable ? (sound.file ? "Suono attivo" : "Suono attivo · file audio da impostare") : "Suono disattivato";
            const player = !onlySound && clip?.path && clip.source === custom?.customPath
                ? `<video class="npc-activity-video" controls playsinline preload="none"${custom.wikiSyncAudio && !(videoSound && sound.enable) ? " muted" : ""}${loop ? " loop" : ""} data-activity-playback-rate="${speed}" src="${escapeAttr(resolveMedia(clip.path))}" aria-label="Animazione di ${escapeAttr(label)}"></video>` : "";
            return `<details class="managed-entry-disclosure"><summary>Animazione · ${escapeHtml(label)}${config.isEnabled === false ? " (disattivata)" : ""}</summary><p>${onlySound ? "Solo suono" : escapeHtml(playback) + " · " + audio}</p>${player}</details>`;
        }).join("");
    }

    function renderManagedEntryCard(entry, canEdit, groupKey, collectionKind = "capabilities", collectionEntries = []) {
        if (collectionKind === "inventory") return renderManagedInventoryEntryCard(entry, canEdit, groupKey, collectionEntries);
        const npcLayout = String(currentDocument?.actorType || "").toLowerCase() === "npc";
        const icon = entry.media?.icon?.path;
        const description = stripManagedDuplicateHeading(htmlToText(entry.definition?.description || "", entry), entry.name);
        const searchDescription = truncatePreview(description, 900);
        const meta = formatEntryMeta(entry);
        const command = findManagedItemCommand(entry);
        const preparation = getManagedSpellPreparation(entry, command);
        const editor = canEdit ? renderManagedItemEditor(entry, command) : "";
        const status = command ? renderManagedItemSyncStatus(command) : "";
        const recharge = collectionKind === "capabilities" ? getManagedEntryRecharge(entry, managedActorHasSharedRuntime(currentDocument)) : null;
        const searchText = normalizeManagedSearch([entry.name, meta, preparation?.label, recharge?.label, recharge?.stateLabel, searchDescription].filter(Boolean).join(" "));
        const level = Number(entry.definition?.level ?? 0) || 0;
        const effectiveRolls = ["capabilities", "spells"].includes(collectionKind) ? renderManagedEffectiveRolls(entry) : "";
        const disclosure = npcLayout
            ? ""
            : `${renderManagedAbilityRules(entry)}${description ? `<details class="managed-entry-disclosure"><summary><span><i class="fas fa-book-open"></i> Descrizione e regole speciali</span><i class="fas fa-chevron-down"></i></summary><div>${formatManagedPreview(description)}</div></details>` : ""}`;
        const preparationAttribute = preparation ? ` data-managed-spell-preparation="${escapeAttr(preparation.key)}"` : "";
        const preparationBadge = preparation ? `<span class="managed-spell-preparation is-${escapeAttr(preparation.key)}"><i class="fas ${escapeAttr(preparation.icon)}"></i>${escapeHtml(preparation.label)}</span>` : "";
        const legendaryBadge = renderManagedAlternateLegendaryBadge(entry)
            || (collectionKind === "capabilities" && groupKey === "legendary" ? renderManagedLegendaryActionBadge(entry) : "");
        const rechargeBadge = recharge ? renderManagedRechargeBadge(recharge) : "";
        const specialBadges = legendaryBadge || rechargeBadge ? `<div class="managed-capability-badges">${legendaryBadge}${rechargeBadge}</div>` : "";
        if (npcLayout) {
            if (!canEdit) {
                const rules = renderManagedAbilityRules(entry, true, true);
                const inlineUsage = rules.startsWith('<dl class="npc-reader-use"') ? rules : "";
                return `<article class="managed-entry managed-npc-capability npc-reader-card" data-managed-item-card="${escapeAttr(entry.transferId || entry.itemId || "")}" data-managed-read-key="${escapeAttr(entry.itemId || entry.transferId || "")}" data-managed-entry-search-value="${escapeAttr(searchText)}" data-managed-entry-level="${level}" data-managed-entry-group-key="${escapeAttr(groupKey)}"${preparationAttribute}>
                    <header class="managed-npc-capability-heading">
                        ${icon ? `<img src="${escapeAttr(resolveMedia(icon))}" alt="" loading="lazy" decoding="async">` : `<div class="managed-entry-icon" aria-hidden="true"><i class="fas ${groupKey === "legendary" ? "fa-crown" : "fa-dice-d20"}"></i></div>`}
                        <div class="managed-entry-title"><h3>${escapeHtml(entry.name || "Capacità")}</h3>${meta ? `<span>${escapeHtml(meta)}</span>` : ""}</div>
                        ${currentDocument?.permissions?.isEditor?`<button type="button" class="npc-reader-ai-action managed-avatar-generate-btn" data-managed-ai-edit="${escapeAttr(entry.itemId)}"${command?.status==="pending"?' disabled title="Modifiche in attesa di Foundry"':""}><i class="fas fa-wand-magic-sparkles" aria-hidden="true"></i> Modifica con AI</button>`:""}
                    </header>
                    ${specialBadges || preparationBadge || inlineUsage ? `<div class="npc-reader-badges">${inlineUsage}${specialBadges}${preparationBadge}</div>` : ""}
                    ${status}
                    ${effectiveRolls ? `<section class="npc-reader-rolls"><h4>Danni e tiri</h4>${effectiveRolls}</section>` : ""}
                    ${description ? `<section class="npc-reader-story"><h4>Descrizione</h4>${renderManagedNpcAbilityDescription(description, true)}</section>` : ""}
                    ${inlineUsage ? "" : rules}
                    ${renderActivityAnimations(entry)}
                    ${!description && !rules && !effectiveRolls ? '<p class="npc-reader-note">Non sono presenti altri dettagli per questa capacità.</p>' : ""}
                </article>`;
            }
            const rules = renderManagedAbilityRules(entry, true);
            const compactUsage = rules.startsWith('<dl class="managed-npc-ability-usage">') ? rules : "";
            const mechanics = `${effectiveRolls}${compactUsage ? "" : rules}`;
            return `<article class="managed-entry managed-npc-capability ${groupKey === "legendary" ? "managed-entry--legendary" : ""} ${recharge ? `managed-entry--recharge ${recharge.charged === false ? "is-recharge-spent" : "is-recharge-ready"}` : ""} ${preparation ? `managed-entry--spell-${escapeAttr(preparation.key)}` : ""}" data-managed-item-card="${escapeAttr(entry.transferId || entry.itemId || "")}" data-managed-entry-search-value="${escapeAttr(searchText)}" data-managed-entry-level="${level}" data-managed-entry-group-key="${escapeAttr(groupKey)}"${preparationAttribute}>
                <header class="managed-npc-capability-heading">
                    ${icon ? `<img src="${escapeAttr(resolveMedia(icon))}" alt="" loading="lazy">` : `<div class="managed-entry-icon"><i class="fas ${groupKey === "legendary" ? "fa-crown" : recharge ? "fa-arrows-rotate" : "fa-dice-d20"}" aria-hidden="true"></i></div>`}
                    <div class="managed-entry-title"><h3>${escapeHtml(entry.name || "Elemento")}</h3>${meta ? `<span>${escapeHtml(meta)}</span>` : ""}</div>
                    <div class="managed-npc-capability-badges">${compactUsage}${specialBadges}${preparationBadge}</div>
                </header>
                ${status}
                <div class="managed-npc-capability-body ${mechanics ? "has-mechanics" : ""} ${description ? "has-description" : ""}">
                    ${description ? `<div class="managed-npc-capability-prose">${renderManagedNpcAbilityDescription(description)}</div>` : ""}
                    ${mechanics ? `<aside class="managed-npc-capability-mechanics" aria-label="Valori di gioco di ${escapeAttr(entry.name || "questa capacità")}">${mechanics}</aside>` : ""}
                </div>
                ${editor}
            </article>`;
        }
        return `<article class="managed-entry ${groupKey === "legendary" ? "managed-entry--legendary" : ""} ${recharge ? `managed-entry--recharge ${recharge.charged === false ? "is-recharge-spent" : "is-recharge-ready"}` : ""} ${preparation ? `managed-entry--spell-${escapeAttr(preparation.key)}` : ""}" data-managed-item-card="${escapeAttr(entry.transferId || entry.itemId || "")}" data-managed-entry-search-value="${escapeAttr(searchText)}" data-managed-entry-level="${level}" data-managed-entry-group-key="${escapeAttr(groupKey)}"${preparationAttribute}>${icon ? `<img src="${escapeAttr(resolveMedia(icon))}" alt="">` : `<div class="managed-entry-icon"><i class="fas ${groupKey === "legendary" ? "fa-crown" : recharge ? "fa-arrows-rotate" : "fa-dice-d20"}"></i></div>`}<div class="managed-entry-copy"><div class="managed-entry-title"><h3>${escapeHtml(entry.name || "Elemento")}</h3>${meta ? `<span>${escapeHtml(meta)}</span>` : ""}</div>${specialBadges}${preparationBadge}${status}${effectiveRolls}${disclosure}${editor}</div></article>`;
    }

    function managedConsumptionLabel(target = {}) {
        if (target.type === "itemUses") return "utilizzi dell'elemento";
        if (target.type === "activityUses") return "utilizzi dell'attività";
        if (target.type === "spellSlots") return "slot incantesimo";
        const attributes = { "resources.legact.value": "azioni leggendarie", "resources.legact.spent": "azioni leggendarie consumate", "resources.legres.value": "resistenze leggendarie", "attributes.hp.value": "PF attuali" };
        return attributes[target.target] || (target.type === "attribute" ? managedActorFieldLabel(`system.${target.target}`) : target.target || target.type || "risorsa");
    }

    function renderManagedNpcAbilityDescription(description, expanded = false) {
        if (!description) return "";
        if (expanded || description.length <= 420) return `<div class="managed-npc-ability-description">${formatManagedPreview(description)}</div>`;
        return `<details class="managed-npc-ability-story"><summary><span class="managed-npc-story-preview">${formatManagedPreview(truncatePreview(description, 340))}</span><span class="managed-npc-story-toggle"><span class="when-closed">Leggi tutto</span><span class="when-open">Riduci testo</span><i class="fas fa-chevron-down" aria-hidden="true"></i></span></summary><div class="managed-npc-ability-description">${formatManagedPreview(description)}</div></details>`;
    }

    function renderManagedAbilityRules(entry, npcLayout = false, reading = false) {
        const activities = Object.entries(entry.definition?.activities || {});
        if (!activities.length) return "";
        const activationLabels = { action: "Azione", bonus: "Azione bonus", reaction: "Reazione", legendary: "Azione leggendaria", lair: "Azione di tana", special: "Speciale", none: "Nessuna azione" };
        const types = { attack: "Attacco", save: "Tiro salvezza", damage: "Danno", heal: "Cura", utility: "Utilità", check: "Prova", summon: "Evocazione", enchant: "Incantamento" };
        let compactUsage = false;
        const cards = activities.map(([id, activity]) => {
            const activation = activity.activation?.override === false && entry.definition?.activation?.type ? entry.definition.activation : activity.activation || {};
            const targets = managedRawCollectionValues(activity.consumption?.targets);
            const rows = [];
            const add = (label, value) => { if (value) rows.push(`<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`); };
            const timeUnits = {minute:["minuto","minuti"],hour:["ora","ore"],day:["giorno","giorni"]};
            const alternate = entry.definition?.legendaryUse;
            if (alternate?.activityId === (activity._id || id) && Number.isSafeInteger(alternate.cost) && alternate.cost > 0) {
                add("Uso leggendario", alternate.cost === 1 ? "1 azione leggendaria" : `${alternate.cost} azioni leggendarie`);
            }
            const timing = reading && timeUnits[activation.type];
            add("Attivazione", timing
                ? `${activation.value || 1} ${timing[Number(activation.value || 1) === 1 ? 0 : 1]}`
                : npcLayout && !activation.type ? "" : `${activationLabels[activation.type] || activation.type || "Non specificata"}${activation.value && (!npcLayout || Number(activation.value) !== 1 || activation.type === "legendary") ? ` · costo ${activation.value}` : ""}`);
            add("Consumo", targets.map((target) => `${target.value ?? "?"} ${managedConsumptionLabel(target)}`).join("; ") || (npcLayout ? "" : "Nessuna risorsa indicata"));
            const healing = activity.type === "heal" ? summarizeManagedRawDamage(activity.healing, entry, activity, "primary") : null;
            if (healing) add("Cura", healing.formula);
            const ruleset = entry.definition?.flags?.["khuzoe-automations"]?.npcRules;
            const preset = reading && ruleset?.version === 1 ? ruleset.activities?.[activity._id || id] : null;
            const conditionIds = managedRawCollectionValues(preset?.conditions).filter(Boolean);
            const healingFilter=preset?.healingTypes?.length?` di tipo ${preset.healingTypes.map(formatManagedTraitValue).join(", ")}`:"";
            if (Number(preset?.healing) === 0.5) add("Cura dai danni", `Chi usa la capacità recupera PF pari alla metà dei danni effettivamente inflitti${healingFilter}, arrotondata per difetto.`);
            if (Number(preset?.healing) === 1) add("Cura dai danni", `Chi usa la capacità recupera PF pari a tutti i danni effettivamente inflitti${healingFilter}.`);
            if (conditionIds.length) {
                const when = activity.type === "save" ? "Con TS fallito" : activity.type === "attack" ? "Se l’attacco colpisce" : "Sul bersaglio";
                add(when, conditionIds.map(formatManagedTraitValue).join(", "));
                const rounds = Number(preset.rounds ?? 1);
                add("Durata condizioni", rounds === 0 ? "Finché rimosse" : `${rounds} ${rounds === 1 ? "round" : "round"} · ${preset.expiry === "turnStart" ? "inizio" : "fine"} del turno`);
            }
            const trigger = activity.midiProperties?.triggeredActivityId;
            if (trigger && trigger !== "none") add("Attività successiva", entry.definition.activities[trigger]?.name || entry.definition.activities[trigger]?.type || "Collegamento a un'attività non presente nei dati");
            if (activity.isOverTimeFlag === true) add("Periodicità", "Attività periodica");
            if (activity.regionBehavior?.enabled === true) add("Area persistente", "Configurata");
            if (!reading && activity.macroData?.name) add("Macro associata", activity.macroData.name);
            const effects = managedRawCollectionValues(activity.effects).map((reference) => {
                const effect = managedRawCollectionValues(entry.definition?.effects).find((candidate) => (candidate._id || candidate.id) === reference._id);
                if (reading && conditionIds.length && effect?.disabled !== true && effect?.flags?.["khuzoe-automations"]?.npcRule && managedRawCollectionValues(effect.statuses).length && managedRawCollectionValues(effect.statuses).every(status => conditionIds.includes(status))) return "";
                const when = activity.type === "save" ? (reference.onSave === true ? "Anche con TS riuscito" : "Con TS fallito") : activity.type === "attack" ? "Se l’attacco colpisce" : "All’uso della capacità";
                return `<li${reading && effect?.disabled ? ' class="is-disabled"' : ""}><strong>${escapeHtml(effect?.name || "Effetto collegato")}</strong><span>${reading && effect?.disabled ? "Disattivato · " : ""}${escapeHtml(when)}</span>${effect ? `<small>${escapeHtml(managedRawCollectionValues(effect.statuses).map(formatManagedTraitValue).join(", "))}</small>` : '<small class="managed-rule-warning">Dettagli non disponibili.</small>'}</li>`;
            }).join("");
            const legendaryMismatch = activation.type === "legendary" && targets.length && !targets.some((target) => target.type === "attribute" && target.target === "resources.legact.value" && Number(target.value) === Number(activation.value));
            if (npcLayout && !rows.length && !effects && !legendaryMismatch) return "";
            if (reading && activities.length === 1 && rows.length === 1 && rows[0].includes('<dt>Attivazione</dt>') && !effects && !legendaryMismatch) return `<dl class="npc-reader-use">${rows[0]}</dl>`;
            if (reading) return `<section class="npc-reader-rule-activity"><h5>${escapeHtml(activities.length > 1 ? activity.name || types[activity.type] || "Attività" : "Come si usa")}</h5>${rows.length ? `<dl>${rows.join("")}</dl>` : ""}${effects ? `<h6>Effetti sul bersaglio</h6><ul class="managed-linked-effects">${effects}</ul>` : ""}</section>`;
            if (npcLayout && activities.length === 1 && rows.length === 1 && !effects && !legendaryMismatch) {
                compactUsage = true;
                return `<dl class="managed-npc-ability-usage">${rows.join("")}</dl>`;
            }
            return `<section class="managed-rule-readout">${!npcLayout || activities.length > 1 ? `<h4>${escapeHtml(activity.name || types[activity.type] || "Attività")}</h4>` : ""}${rows.length ? `<dl>${rows.join("")}</dl>` : ""}${effects ? `${npcLayout ? '<h5 class="managed-npc-effects-heading">Effetti collegati</h5>' : ""}<ul class="managed-linked-effects">${effects}</ul>` : ""}${legendaryMismatch ? '<p class="managed-rule-warning">Il consumo configurato non corrisponde al costo in azioni leggendarie. Controlla la risorsa prima di usare l’abilità.</p>' : ""}</section>`;
        }).join("");
        if (reading) return cards.startsWith('<dl class="npc-reader-use"') ? cards : cards ? `<div class="npc-reader-rules">${cards}</div>` : "";
        if (npcLayout) return compactUsage ? cards : cards ? `<details class="managed-npc-ability-details"><summary><span>Dettagli di gioco</span><i class="fas fa-chevron-down" aria-hidden="true"></i></summary><div class="managed-npc-ability-detail-body">${cards}</div></details>` : "";
        return `<details class="managed-ability-rules"><summary><span><i class="fas fa-list-check"></i> Regole ed effetti</span><span>${activities.length}</span></summary>${cards}</details>`;
    }

    function getManagedEntryRecharge(entry, sharedRuntime = true) {
        const recharge = entry?.definition?.recharge;
        const directRecharge = recharge && typeof recharge === "object" ? recharge : {};
        const uses = entry?.definition?.uses && typeof entry.definition.uses === "object" ? entry.definition.uses : {};
        const recoverySource = uses.recovery;
        const recoveries = recoverySource instanceof Map
            ? Array.from(recoverySource.values())
            : Array.isArray(recoverySource)
                ? recoverySource
                : recoverySource && typeof recoverySource === "object"
                    ? Object.values(recoverySource)
                    : [];
        const rechargeRecovery = recoveries.find((recovery) => String(recovery?.period || "").trim().toLowerCase() === "recharge");
        const directThreshold = Number(directRecharge.value ?? directRecharge.threshold);
        const recoveryFormula = String(rechargeRecovery?.formula ?? "").trim();
        const recoveryThresholdMatch = recoveryFormula.match(/^([1-6])(?:\s*[-–]\s*6)?$/);
        const threshold = Number.isFinite(directThreshold) && directThreshold >= 1 && directThreshold <= 6
            ? directThreshold
            : Number(recoveryThresholdMatch?.[1]);
        let charged = null;
        if (sharedRuntime) {
            if (directRecharge.charged === true || directRecharge.charged === false) {
                charged = directRecharge.charged;
            } else if (rechargeRecovery) {
                const stateUses = entry?.state?.uses && typeof entry.state.uses === "object" ? entry.state.uses : {};
                const numberOrNaN = (value) => value === null || value === undefined || value === "" ? Number.NaN : Number(value);
                const maximum = numberOrNaN(stateUses.max ?? uses.max);
                const spent = numberOrNaN(stateUses.spent);
                const remaining = numberOrNaN(stateUses.value);
                if (Number.isFinite(maximum) && maximum > 0 && Number.isFinite(spent)) charged = spent < maximum;
                else if (Number.isFinite(remaining)) charged = remaining > 0;
            }
        }
        if (!Number.isFinite(threshold) || threshold < 1 || threshold > 6) return null;
        const normalizedThreshold = Math.max(1, Math.min(6, Math.floor(threshold)));
        const roll = normalizedThreshold >= 6 ? "6" : `${normalizedThreshold}–6`;
        return {
            threshold: normalizedThreshold,
            charged,
            label: `Ricarica ${roll}`,
            stateLabel: charged === true ? "Pronta" : charged === false ? "Da ricaricare" : ""
        };
    }

    function renderManagedRechargeBadge(recharge) {
        const state = recharge.stateLabel ? `<small class="${recharge.charged ? "is-ready" : "is-spent"}"><i class="fas ${recharge.charged ? "fa-circle-check" : "fa-hourglass-half"}" aria-hidden="true"></i>${escapeHtml(recharge.stateLabel)}</small>` : "";
        return `<span class="managed-recharge-badge"><i class="fas fa-arrows-rotate" aria-hidden="true"></i><strong>${escapeHtml(recharge.label)}</strong>${state}</span>`;
    }

    function getManagedEntryActivities(entry) {
        const source = entry?.definition?.activities;
        if (!source || typeof source !== "object") return [];
        if (source instanceof Map) return Array.from(source.values());
        return Array.isArray(source) ? source : Object.values(source);
    }

    function getManagedEntryActivationTypes(entry) {
        return Array.from(new Set([
            entry?.definition?.activation?.type,
            ...getManagedEntryActivities(entry).map((activity) => activity?.activation?.type)
        ].map((value) => String(value || "").trim().toLowerCase()).filter(Boolean)));
    }

    function getManagedAlternateLegendaryCost(entry) {
        const use = entry.definition?.legendaryUse;
        if (!use?.activityId || !Number.isSafeInteger(use.cost) || use.cost < 1) return 0;
        return Object.entries(entry.definition.activities || {}).some(([id, a]) => (a._id || id) === use.activityId) ? use.cost : 0;
    }

    function renderManagedAlternateLegendaryBadge(entry) {
        const cost = getManagedAlternateLegendaryCost(entry);
        return cost ? `<span class="managed-legendary-action-badge" data-managed-legendary-use><i class="fas fa-crown" aria-hidden="true"></i>Uso leggendario · ${cost} LA</span>` : "";
    }

    function renderManagedLegendaryActionBadge(entry) {
        const costs = getManagedEntryActivities(entry)
            .filter((activity) => String(activity?.activation?.type || "").toLowerCase() === "legendary")
            .map((activity) => Number(activity?.activation?.value))
            .filter((value) => Number.isFinite(value) && value > 0);
        const directCost = Number(entry?.definition?.activation?.value);
        if (!costs.length && Number.isFinite(directCost) && directCost > 0) costs.push(directCost);
        const cost = costs.length ? Math.min(...costs) : 1;
        return `<span class="managed-legendary-action-badge"><i class="fas fa-crown" aria-hidden="true"></i>${cost} ${cost === 1 ? "azione leggendaria" : "azioni leggendarie"}</span>`;
    }
    function renderManagedInventoryEntryCard(entry, canEdit, groupKey, collectionEntries = []) {
        const icon = String(entry?.media?.icon?.path || entry?.definition?.img || "").trim();
        const state = getManagedInventoryState(entry);
        const typeMeta = getManagedInventoryTypeMeta(entry);
        const catalogItem = getManagedInventoryCatalogItem(entry);
        const catalogProperties = (Array.isArray(catalogItem?.properties) ? catalogItem.properties : [])
            .filter((property) => property && property.hidden !== true)
            .map((property) => ({
                name: String(property.name || "").trim(),
                charges: String(property.charges || "").trim(),
                description: String(property.description || "").trim(),
                negative: property.negative === true,
                genial: property.genial === true && property.negative !== true
            }))
            .filter((property) => property.name || property.description);
        const description = getManagedInventoryDescription(entry, catalogItem, catalogProperties);
        const hasNegative = catalogProperties.some((property) => property.negative)
            || /cripta-catalog-property--negative/i.test(String(entry?.definition?.description || ""));
        const hasGenial = catalogProperties.some((property) => property.genial)
            || /cripta-catalog-property--genial/i.test(String(entry?.definition?.description || ""));
        const parent = findManagedInventoryContainer(entry, collectionEntries);
        const children = getManagedInventoryChildren(entry, collectionEntries);
        const command = findManagedItemCommand(entry);
        const editor = canEdit && !entry.pendingDrop ? renderManagedItemEditor(entry, command) : "";
        const status = command ? renderManagedItemSyncStatus(command) : "";
        const badges = renderManagedInventoryBadges(entry, state, typeMeta, catalogItem, { hasNegative, hasGenial });
        const facts = renderManagedInventoryFacts(state, parent, catalogItem);
        const details = renderManagedInventoryDetails(entry, description, catalogProperties, catalogItem);
        const contents = renderManagedInventoryContents(children);
        const searchText = normalizeManagedSearch([
            entry?.name,
            typeMeta.label,
            typeMeta.groupLabel,
            formatManagedInventoryRarity(entry?.definition?.rarity),
            description,
            ...catalogProperties.flatMap((property) => [property.name, property.description]),
            parent?.name,
            state.attuned ? "in sintonia" : "",
            state.attunementRequired && !state.attuned ? "richiede sintonia" : "",
            catalogItem ? "catalogo" : ""
        ].filter(Boolean).join(" "));
        const imageUrl = icon ? resolveMedia(icon) : "";
        const media = imageUrl
            ? `<button type="button" class="managed-entry-media" data-managed-image-open="${escapeAttr(imageUrl)}" data-managed-image-title="${escapeAttr(entry?.name || "Oggetto")}" aria-label="Ingrandisci ${escapeAttr(entry?.name || "oggetto")}"><img src="${escapeAttr(imageUrl)}" alt="${escapeAttr(entry?.name || "Oggetto")}" loading="lazy" decoding="async"><span aria-hidden="true"><i class="fas fa-expand"></i></span></button>`
            : `<div class="managed-entry-media managed-entry-media--fallback" aria-hidden="true"><i class="fas ${escapeAttr(typeMeta.icon)}"></i></div>`;
        const classes = [
            "managed-entry",
            "managed-entry--inventory",
            state.equipped ? "is-equipped" : "",
            state.attuned ? "is-attuned" : "",
            state.attunementRequired && !state.attuned ? "needs-attunement" : "",
            hasNegative ? "has-negative-property" : "",
            hasGenial ? "has-genial-property" : "",
            children.length ? "is-container" : ""
        ].filter(Boolean).join(" ");
        return `<article class="${classes}" data-managed-item-card="${escapeAttr(entry?.transferId || entry?.itemId || "")}" data-managed-entry-search-value="${escapeAttr(searchText)}" data-managed-entry-group-key="${escapeAttr(groupKey)}" data-managed-inventory-equipped="${state.equipped}" data-managed-inventory-attuned="${state.attuned}" data-managed-inventory-requires-attunement="${state.attunementRequired && !state.attuned}" data-managed-inventory-catalog="${Boolean(catalogItem)}">
            ${media}
            <div class="managed-entry-copy">
                <div class="managed-entry-title"><h3>${escapeHtml(entry?.name || "Oggetto")}</h3>${badges}</div>
                ${facts}${status}${contents}${details}${currentDocument?.actorType === 'npc' ? renderActivityAnimations(entry) : ''}${editor}
            </div>
        </article>`;
    }

    function managedInventoryBoolean(value) {
        return value === true || value === 1 || String(value || "").trim().toLowerCase() === "true";
    }

    function getManagedInventoryState(entry = {}) {
        const definition = entry?.definition && typeof entry.definition === "object" ? entry.definition : {};
        const runtime = entry?.state && typeof entry.state === "object" ? entry.state : {};
        const quantity = Math.max(0, Number(runtime.quantity ?? definition.quantity ?? 1) || 0);
        const equipped = managedInventoryBoolean(runtime.equipped ?? definition.equipped);
        const attuned = managedInventoryBoolean(runtime.attuned ?? definition.attuned);
        const attunementValue = String(definition.attunement ?? "").trim().toLowerCase();
        const attunementRequired = attuned || managedInventoryBoolean(definition.attunementRequired)
            || Boolean(attunementValue && !["0", "false", "none", "optional"].includes(attunementValue));
        const uses = runtime.uses && typeof runtime.uses === "object" ? runtime.uses : (definition.uses && typeof definition.uses === "object" ? definition.uses : {});
        const usesMax = Number(uses.max);
        const usesSpent = Number(uses.spent);
        const usesValue = Number(uses.value);
        const usesRemaining = Number.isFinite(usesSpent) && Number.isFinite(usesMax)
            ? Math.max(0, usesMax - usesSpent)
            : (Number.isFinite(usesValue) ? Math.max(0, usesValue) : null);
        const weightSource = definition.weight && typeof definition.weight === "object" ? definition.weight : { value: definition.weight };
        const weight = Number(weightSource.value);
        return {
            quantity,
            equipped,
            attuned,
            attunementRequired,
            identified: definition.identified !== false,
            usesMax: Number.isFinite(usesMax) && usesMax > 0 ? usesMax : null,
            usesRemaining,
            usesPer: String(uses.per || "").trim(),
            weight: Number.isFinite(weight) && weight > 0 ? weight : null,
            weightUnits: String(weightSource.units || "lb").trim() || "lb"
        };
    }

    function getManagedInventoryTypeMeta(entry = {}) {
        const type = String(entry?.type || "loot").trim().toLowerCase();
        const definition = entry?.definition && typeof entry.definition === "object" ? entry.definition : {};
        const rawSubtype = typeof definition.type === "object" ? definition.type?.value : definition.type;
        const subtype = String(rawSubtype || definition.weaponType || definition.armorType || "").trim().toLowerCase();
        const subtypeLabels = {
            simplem: "Arma semplice da mischia", simpler: "Arma semplice a distanza",
            martialm: "Arma marziale da mischia", martialr: "Arma marziale a distanza",
            natural: "Arma naturale", improvised: "Arma improvvisata",
            light: "Armatura leggera", medium: "Armatura media", heavy: "Armatura pesante", shield: "Scudo",
            clothing: "Vestiario", trinket: "Monile", wondrous: "Oggetto meraviglioso"
        };
        if (type === "weapon") return { label: subtypeLabels[subtype] || "Arma", icon: "fa-khanda", groupKey: "weapons", groupLabel: "Armi", order: 1 };
        if (type === "equipment" && ["light", "medium", "heavy", "natural", "shield"].includes(subtype)) return { label: subtypeLabels[subtype] || "Armatura", icon: subtype === "shield" ? "fa-shield" : "fa-vest", groupKey: "armor", groupLabel: "Armature e scudi", order: 2 };
        if (type === "consumable") return { label: subtypeLabels[subtype] || "Consumabile", icon: "fa-flask", groupKey: "consumables", groupLabel: "Consumabili", order: 4 };
        if (type === "container" || definition.capacity) return { label: "Contenitore", icon: "fa-box-open", groupKey: "containers", groupLabel: "Contenitori", order: 5 };
        if (type === "tool") return { label: subtypeLabels[subtype] || "Strumento", icon: "fa-screwdriver-wrench", groupKey: "tools", groupLabel: "Strumenti", order: 6 };
        if (["loot", "resource", "currency"].includes(type)) return { label: type === "resource" ? "Risorsa" : "Bene", icon: "fa-gem", groupKey: "loot", groupLabel: "Beni e risorse", order: 7 };
        if (type === "equipment") return { label: subtypeLabels[subtype] || "Equipaggiamento", icon: "fa-briefcase", groupKey: "equipment", groupLabel: "Equipaggiamento", order: 3 };
        return { label: subtypeLabels[subtype] || type.replace(/[_-]+/g, " ") || "Oggetto", icon: "fa-box", groupKey: "other", groupLabel: "Altro", order: 8 };
    }

    function compareManagedInventoryEntries(left, right) {
        const leftState = getManagedInventoryState(left);
        const rightState = getManagedInventoryState(right);
        if (leftState.attuned !== rightState.attuned) return leftState.attuned ? -1 : 1;
        if (leftState.equipped !== rightState.equipped) return leftState.equipped ? -1 : 1;
        return String(left?.name || "").localeCompare(String(right?.name || ""), "it", { sensitivity: "base" });
    }
    function getManagedInventoryCatalogItem(entry = {}) {
        const campaignItemId = sanitizeId(entry?.campaignItemId || entry?.definition?.campaignItemId || "");
        if (!campaignItemId) return null;
        return campaignItemCatalog.find((item) => sanitizeId(item?.id || item?.name) === campaignItemId) || null;
    }

    function getManagedInventoryDescription(entry = {}, catalogItem = null, catalogProperties = []) {
        const raw = normalizeManagedMerchantDescription(entry?.definition?.description ?? entry?.description);
        const fallback = stripManagedDuplicateHeading(htmlToText(raw, entry), entry?.name);
        if (!catalogItem) return fallback;
        if (!catalogProperties.length) return String(catalogItem.summary || "").trim() || fallback;
        const normalize = (value) => normalizeManagedSearch(value).replace(/\s+/g, " ").trim();
        const duplicatesProperty = (value) => {
            const normalizedValue = normalize(value);
            if (!normalizedValue) return false;
            return catalogProperties.some((property) => {
                const propertyDescription = normalize(property.description);
                return propertyDescription.length >= 20 && (normalizedValue.includes(propertyDescription) || propertyDescription.includes(normalizedValue));
            });
        };
        const summary = String(catalogItem.summary || "").trim();
        if (summary && !duplicatesProperty(summary)) return summary;
        return fallback && !duplicatesProperty(fallback) ? fallback : "";
    }

    function renderManagedInventoryBadges(entry, state, typeMeta, catalogItem, flags = {}) {
        const badges = [{ className: "is-type", icon: typeMeta.icon, label: typeMeta.label }];
        const rarity = formatManagedInventoryRarity(entry?.definition?.rarity || catalogItem?.rarity);
        if (rarity) badges.push({ className: "is-rarity", icon: "fa-sparkles", label: rarity });
        if (state.equipped) badges.push({ className: "is-equipped", icon: "fa-shield-halved", label: "Equipaggiato" });
        if (state.attuned) badges.push({ className: "is-attuned", icon: "fa-link", label: "In sintonia" });
        else if (state.attunementRequired) badges.push({ className: "needs-attunement", icon: "fa-link-slash", label: "Richiede sintonia" });
        if (!state.identified) badges.push({ className: "is-unidentified", icon: "fa-question", label: "Non identificato" });
        if (flags.hasGenial) badges.push({ className: "is-genial", icon: "fa-wand-magic-sparkles", label: "Proprietà geniale" });
        if (flags.hasNegative) badges.push({ className: "is-negative", icon: "fa-triangle-exclamation", label: "Effetto negativo" });
        if (catalogItem) badges.push({ className: "is-catalog", icon: "fa-book-bookmark", label: "Catalogo" });
        return `<div class="managed-inventory-badges">${badges.map((badge) => `<span class="managed-inventory-badge ${badge.className}"><i class="fas ${escapeAttr(badge.icon)}"></i>${escapeHtml(badge.label)}</span>`).join("")}${renderManagedAlternateLegendaryBadge(entry)}</div>`;
    }

    function renderManagedInventoryFacts(state, parent, catalogItem) {
        const facts = [];
        if (state.quantity !== 1) facts.push({ icon: "fa-layer-group", label: "Quantità", value: formatManagedInventoryNumber(state.quantity) });
        if (state.usesMax !== null) {
            const available = state.usesRemaining === null ? state.usesMax : state.usesRemaining;
            const resetLabels = { day: "giorno", sr: "riposo breve", lr: "riposo lungo", charges: "cariche" };
            facts.push({ icon: "fa-battery-three-quarters", label: "Cariche", value: `${formatManagedInventoryNumber(available)} / ${formatManagedInventoryNumber(state.usesMax)}${state.usesPer ? ` · ${resetLabels[state.usesPer] || state.usesPer}` : ""}` });
        }
        if (state.weight !== null) {
            const totalWeight = state.weight * Math.max(1, state.quantity);
            const value = state.quantity > 1
                ? `${formatManagedInventoryWeight(totalWeight, state.weightUnits)} totali`
                : formatManagedInventoryWeight(state.weight, state.weightUnits);
            facts.push({ icon: "fa-weight-hanging", label: "Peso", value });
        }
        if (parent) facts.push({ icon: "fa-box-open", label: "Dentro", value: String(parent.name || "Contenitore") });
        const campaignItemId = sanitizeId(catalogItem?.id || "");
        if (campaignItemId) facts.push({ icon: "fa-book-open", label: "Catalogo", value: String(catalogItem?.name || "Scheda oggetto"), href: buildManagedMerchantCatalogLink(campaignItemId) });
        if (!facts.length) return "";
        return `<dl class="managed-inventory-facts">${facts.map((fact) => `<div><dt><i class="fas ${escapeAttr(fact.icon)}"></i>${escapeHtml(fact.label)}</dt><dd>${fact.href ? `<a href="${escapeAttr(fact.href)}">${escapeHtml(fact.value)}<i class="fas fa-arrow-up-right-from-square" aria-hidden="true"></i></a>` : escapeHtml(fact.value)}</dd></div>`).join("")}</dl>`;
    }

    function renderManagedInventoryDetails(entry, description, catalogProperties, catalogItem) {
        const sections = [];
        if (description) sections.push(`<div class="managed-inventory-description">${formatManagedPreview(description)}</div>`);
        if (catalogProperties.length) {
            sections.push(`<div class="managed-inventory-properties">${catalogProperties.map((property) => `<section class="${property.negative ? "is-negative" : property.genial ? "is-genial" : ""}">${property.name ? `<h4>${escapeHtml(property.name)}${property.charges ? `<small>${escapeHtml(property.charges)}</small>` : ""}</h4>` : ""}${property.description ? `<p>${formatManagedPreview(property.description)}</p>` : ""}</section>`).join("")}</div>`);
        }
        const notes = String(catalogItem?.notes || "").trim();
        if (notes) sections.push(`<aside class="managed-inventory-notes"><i class="fas fa-note-sticky"></i><span>${formatManagedPreview(notes)}</span></aside>`);
        if (!sections.length) return "";
        return `<details class="managed-entry-disclosure managed-entry-disclosure--inventory"><summary><span><i class="fas fa-scroll"></i> Scheda oggetto</span><i class="fas fa-chevron-down"></i></summary><div>${sections.join("")}</div></details>`;
    }

    function getManagedInventoryParentId(entry = {}) {
        const definition = entry?.definition && typeof entry.definition === "object" ? entry.definition : {};
        const container = definition.container && typeof definition.container === "object" ? definition.container : {};
        const candidates = [
            entry.containerId, entry.parentItemId, entry.parentId,
            definition.containerId, definition.parentItemId, definition.parentId,
            container.id, container.itemId, container.uuid,
            entry?.state?.containerId, entry?.state?.parentItemId
        ];
        return String(candidates.find((value) => value !== undefined && value !== null && String(value).trim()) || "").trim().split(".").pop();
    }

    function getManagedInventoryIdentity(entry = {}) {
        return [entry.itemId, entry.transferId, entry.id, entry?._id, entry?.definition?._id]
            .map((value) => String(value || "").trim())
            .filter(Boolean);
    }

    function findManagedInventoryContainer(entry, collectionEntries = []) {
        const parentId = getManagedInventoryParentId(entry);
        if (!parentId) return null;
        return collectionEntries.find((candidate) => getManagedInventoryIdentity(candidate).includes(parentId)) || null;
    }

    function getManagedInventoryChildren(entry, collectionEntries = []) {
        const identities = new Set(getManagedInventoryIdentity(entry));
        if (!identities.size) return [];
        return collectionEntries.filter((candidate) => {
            const parentId = getManagedInventoryParentId(candidate);
            return parentId && identities.has(parentId);
        }).sort(compareManagedInventoryEntries);
    }

    function renderManagedInventoryContents(children = []) {
        if (!children.length) return "";
        return `<details class="managed-inventory-container"><summary><span><i class="fas fa-box-open"></i> Contenuto</span><b>${children.length}</b><i class="fas fa-chevron-down"></i></summary><ul>${children.map((child) => { const state = getManagedInventoryState(child); return `<li><span>${escapeHtml(child?.name || "Oggetto")}</span>${state.quantity !== 1 ? `<b>×${escapeHtml(formatManagedInventoryNumber(state.quantity))}</b>` : ""}</li>`; }).join("")}</ul></details>`;
    }
    function renderManagedInventoryOverview(entries = []) {
        const states = entries.map(getManagedInventoryState);
        const totalUnits = states.reduce((sum, state) => sum + state.quantity, 0);
        const equipped = states.filter((state) => state.equipped).length;
        const attuned = states.filter((state) => state.attuned).length;
        const needsAttunement = states.filter((state) => state.attunementRequired && !state.attuned).length;
        const catalogLinked = entries.filter((entry) => getManagedInventoryCatalogItem(entry)).length;
        const stats = [
            { icon: "fa-boxes-stacked", value: entries.length, label: entries.length === 1 ? "scheda" : "schede" },
            ...(totalUnits !== entries.length ? [{ icon: "fa-layer-group", value: formatManagedInventoryNumber(totalUnits), label: "unità" }] : []),
            { icon: "fa-shield-halved", value: equipped, label: "equipaggiati" },
            { icon: "fa-link", value: attuned, label: "in sintonia", className: attuned ? "is-attuned" : "" },
            ...(needsAttunement ? [{ icon: "fa-link-slash", value: needsAttunement, label: "da sintonizzare", className: "needs-attunement" }] : []),
            ...(catalogLinked ? [{ icon: "fa-book-bookmark", value: catalogLinked, label: "nel catalogo", className: "is-catalog" }] : [])
        ];
        const weight = currentDocument?.runtime?.weight && typeof currentDocument.runtime.weight === "object"
            ? currentDocument.runtime.weight
            : (currentDocument?.runtime?.attributes?.encumbrance || null);
        const value = Number(weight?.value);
        const max = Number(weight?.max);
        const rawPct = Number(weight?.pct);
        const percentage = Number.isFinite(rawPct) ? Math.max(0, rawPct) : (Number.isFinite(value) && Number.isFinite(max) && max > 0 ? (value / max) * 100 : null);
        const weightMarkup = Number.isFinite(value) && Number.isFinite(max) && max > 0
            ? `<div class="managed-inventory-weight${weight?.encumbered ? " is-encumbered" : ""}"><div><span><i class="fas fa-weight-hanging"></i> Ingombro</span><strong>${escapeHtml(formatManagedInventoryNumber(value))} / ${escapeHtml(formatManagedInventoryNumber(max))}</strong></div><span class="managed-inventory-weight-track" role="progressbar" aria-label="Ingombro" aria-valuemin="0" aria-valuemax="${escapeAttr(max)}" aria-valuenow="${escapeAttr(value)}"><i style="--managed-inventory-weight:${Math.min(100, Math.max(0, percentage || 0))}%"></i></span></div>`
            : "";
        return `<section class="managed-inventory-overview" aria-label="Riepilogo inventario"><div class="managed-inventory-overview-stats">${stats.map((stat) => `<div class="${stat.className || ""}"><i class="fas ${escapeAttr(stat.icon)}"></i><span><strong>${escapeHtml(stat.value)}</strong>${escapeHtml(stat.label)}</span></div>`).join("")}</div>${weightMarkup}</section>`;
    }

    function renderManagedInventoryFilterButtons(entries = []) {
        const states = entries.map(getManagedInventoryState);
        const filters = [
            { key: "all", label: "Tutti", icon: "fa-grid-2", count: entries.length },
            { key: "equipped", label: "Equipaggiati", icon: "fa-shield-halved", count: states.filter((state) => state.equipped).length },
            { key: "attuned", label: "In sintonia", icon: "fa-link", count: states.filter((state) => state.attuned).length },
            { key: "requires-attunement", label: "Da sintonizzare", icon: "fa-link-slash", count: states.filter((state) => state.attunementRequired && !state.attuned).length },
            { key: "catalog", label: "Catalogo", icon: "fa-book-bookmark", count: entries.filter((entry) => getManagedInventoryCatalogItem(entry)).length }
        ].filter((filter) => filter.key === "all" || filter.count > 0);
        if (filters.length <= 1) return "";
        return `<span class="managed-filter-label">Stato</span>${filters.map((filter, index) => `<button type="button" class="${index === 0 ? "is-active" : ""}" data-managed-inventory-filter="${escapeAttr(filter.key)}" aria-pressed="${index === 0}"><i class="fas ${escapeAttr(filter.icon)}"></i>${escapeHtml(filter.label)}<b>${filter.count}</b></button>`).join("")}`;
    }

    function formatManagedInventoryRarity(value) {
        const raw = String(value || "").trim();
        if (!raw) return "";
        const key = raw.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[\s_-]+/g, "");
        const labels = {
            common: "Comune", comune: "Comune",
            uncommon: "Non comune", noncomune: "Non comune",
            rare: "Raro", raro: "Raro",
            veryrare: "Molto raro", epico: "Molto raro", moltoraro: "Molto raro",
            legendary: "Leggendario", leggendario: "Leggendario",
            artifact: "Artefatto", artefatto: "Artefatto"
        };
        return labels[key] || raw.replace(/[_-]+/g, " ");
    }

    function formatManagedInventoryNumber(value) {
        const number = Number(value);
        if (!Number.isFinite(number)) return String(value ?? "");
        return new Intl.NumberFormat("it-IT", { maximumFractionDigits: 2 }).format(number);
    }

    function formatManagedInventoryWeight(value, units = "lb") {
        const label = ({ lb: "lb", lbs: "lb", kg: "kg", g: "g" })[String(units || "lb").toLowerCase()] || String(units || "lb");
        return `${formatManagedInventoryNumber(value)} ${label}`;
    }
    function getManagedSpellPreparation(entry, command) {
        if (entry?.type !== "spell") return null;
        const mode = String(getManagedItemDesiredValue(entry, command, "system.preparation.mode") || "").trim().toLowerCase();
        const rawPrepared = getManagedItemDesiredValue(entry, command, "system.preparation.prepared");
        const prepared = rawPrepared === true || rawPrepared === 1 || String(rawPrepared).toLowerCase() === "true";
        const fixedModes = {
            always: { key: "always", label: "Sempre preparato", icon: "fa-star" },
            atwill: { key: "atwill", label: "A volontà", icon: "fa-infinity" },
            innate: { key: "innate", label: "Innato", icon: "fa-sparkles" },
            pact: { key: "pact", label: "Magia del patto", icon: "fa-moon" },
            ritual: { key: "ritual", label: "Rituale", icon: "fa-book-open" },
        };
        if (fixedModes[mode]) return fixedModes[mode];
        if (mode === "prepared" || rawPrepared !== undefined) {
            return prepared
                ? { key: "prepared", label: "Preparato", icon: "fa-circle-check" }
                : { key: "unprepared", label: "Non preparato", icon: "fa-circle" };
        }
        return null;
    }
    function getManagedEntryGroup(entry, kind) {
        if (kind === "spells") {
            const level = Math.max(0, Math.min(9, Number(entry.definition?.level ?? 0) || 0));
            return { key: `level-${level}`, label: level ? `Livello ${level}` : "Trucchetti", shortLabel: level ? String(level) : "0", order: level };
        }
        if (kind === "capabilities") {
            const activationTypes = getManagedEntryActivationTypes(entry);
            const activation = ["legendary", "lair", "reaction", "bonus", "bonusaction", "action", "attack"]
                .find((type) => activationTypes.includes(type)) || activationTypes[0] || "";
            if (["action", "attack"].includes(activation)) return { key: "action", label: "Azioni", shortLabel: "Azioni", order: 1 };
            if (["bonus", "bonusaction"].includes(activation)) return { key: "bonus", label: "Azioni bonus", shortLabel: "Bonus", order: 2 };
            if (activation === "reaction") return { key: "reaction", label: "Reazioni", shortLabel: "Reazioni", order: 3 };
            if (["legendary", "lair"].includes(activation)) return activation === "legendary"
                ? { key: "legendary", label: "Azioni leggendarie", shortLabel: "Leggendarie", icon: "fa-crown", description: "Utilizzabili fuori dal proprio turno", order: 4 }
                : { key: "lair", label: "Azioni di tana", shortLabel: "Tana", icon: "fa-dungeon", order: 4 };
            return { key: "passive", label: "Tratti e capacità passive", shortLabel: "Passive", order: 5 };
        }
        if (kind === "inventory") {
            const meta = getManagedInventoryTypeMeta(entry);
            return { key: meta.groupKey, label: meta.groupLabel, shortLabel: meta.groupLabel, order: meta.order };
        }
        return { key: "other", label: "Elementi", shortLabel: "Elementi", order: 99 };
    }

    function normalizeManagedSearch(value) {
        return String(value || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    }

    function setupManagedCollectionControls(root) {
        root.querySelectorAll("[data-managed-collection]").forEach((collection) => {
            if (collection.dataset.managedReadHandled === "true") return;
            const search = collection.querySelector("[data-managed-entry-search]");
            const buttons = Array.from(collection.querySelectorAll("[data-managed-entry-filter]"));
            const inventoryButtons = Array.from(collection.querySelectorAll("[data-managed-inventory-filter]"));
            const preparedOnlyButton = collection.querySelector("[data-managed-prepared-only]");
            const cards = Array.from(collection.querySelectorAll("[data-managed-entry-search-value]"));
            const groups = Array.from(collection.querySelectorAll("[data-managed-entry-group]"));
            const counter = collection.querySelector("[data-managed-visible-count]");
            let activeFilter = "all";
            let activeInventoryFilter = "all";
            let preparedOnly = false;
            const apply = () => {
                const query = normalizeManagedSearch(search?.value || "").trim();
                let visible = 0;
                cards.forEach((card) => {
                    const matchesText = !query || String(card.dataset.managedEntrySearchValue || "").includes(query);
                    const matchesFilter = activeFilter === "all" || card.dataset.managedEntryGroupKey === activeFilter
                        || activeFilter === "legendary" && card.querySelector("[data-managed-legendary-use]");
                    const preparation = String(card.dataset.managedSpellPreparation || "");
                    const matchesPreparation = !preparedOnly || Boolean(preparation && preparation !== "unprepared");
                    const matchesInventory = activeInventoryFilter === "all"
                        || (activeInventoryFilter === "equipped" && card.dataset.managedInventoryEquipped === "true")
                        || (activeInventoryFilter === "attuned" && card.dataset.managedInventoryAttuned === "true")
                        || (activeInventoryFilter === "requires-attunement" && card.dataset.managedInventoryRequiresAttunement === "true")
                        || (activeInventoryFilter === "catalog" && card.dataset.managedInventoryCatalog === "true");
                    card.hidden = !(matchesText && matchesFilter && matchesPreparation && matchesInventory);
                    if (!card.hidden) visible += 1;
                });
                groups.forEach((group) => { group.hidden = !Array.from(group.querySelectorAll("[data-managed-entry-search-value]")).some((card) => !card.hidden); });
                if (counter) counter.textContent = String(visible);
                collection.classList.toggle("has-no-results", visible === 0);
            };
            search?.addEventListener("input", apply);
            buttons.forEach((button) => button.addEventListener("click", () => {
                activeFilter = String(button.dataset.managedEntryFilter || "all");
                buttons.forEach((candidate) => {
                    const active = candidate === button;
                    candidate.classList.toggle("is-active", active);
                    candidate.setAttribute("aria-pressed", String(active));
                });
                apply();
            }));
            inventoryButtons.forEach((button) => button.addEventListener("click", () => {
                activeInventoryFilter = String(button.dataset.managedInventoryFilter || "all");
                inventoryButtons.forEach((candidate) => {
                    const active = candidate === button;
                    candidate.classList.toggle("is-active", active);
                    candidate.setAttribute("aria-pressed", String(active));
                });
                apply();
            }));
            preparedOnlyButton?.addEventListener("click", () => {
                preparedOnly = !preparedOnly;
                preparedOnlyButton.classList.toggle("is-active", preparedOnly);
                preparedOnlyButton.setAttribute("aria-pressed", String(preparedOnly));
                collection.classList.toggle("is-prepared-only", preparedOnly);
                apply();
            });
        });
    }
    // Tabs keep every editor mounted: switching sections never replaces a draft.
    function setupManagedTabGroup(nav, panes, initialId, onChange = () => {}) {
        nav.setAttribute("role", "tablist");
        nav.innerHTML = panes.map(({ id, label, count }) => `<button type="button" role="tab" id="${id}-tab" aria-controls="${id}" data-managed-tab="${id}"><span>${escapeHtml(label)}</span>${count !== undefined ? `<small>${Number(count)}</small>` : ""}</button>`).join("");
        const buttons = Array.from(nav.querySelectorAll("[data-managed-tab]"));
        const activate = (id, interact = false) => {
            const chosen = panes.find((pane) => pane.id === id) || panes[0];
            if (!chosen) return;
            panes.forEach((pane, index) => {
                const selected = pane === chosen;
                pane.node.hidden = !selected;
                pane.node.setAttribute("role", "tabpanel");
                pane.node.setAttribute("aria-labelledby", `${pane.id}-tab`);
                buttons[index].setAttribute("aria-selected", String(selected));
                buttons[index].tabIndex = selected ? 0 : -1;
            });
            onChange(chosen, interact);
        };
        buttons.forEach((button, index) => {
            button.addEventListener("click", () => activate(button.dataset.managedTab, true));
            button.addEventListener("keydown", (event) => {
                const vertical = nav.getAttribute("aria-orientation") === "vertical";
                const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
                    : event.key === (vertical ? "ArrowDown" : "ArrowRight") ? (index + 1) % buttons.length
                        : event.key === (vertical ? "ArrowUp" : "ArrowLeft") ? (index - 1 + buttons.length) % buttons.length : -1;
                if (next < 0) return;
                event.preventDefault();
                activate(buttons[next].dataset.managedTab, true);
                buttons[next].focus();
            });
        });
        activate(initialId);
        return activate;
    }

    function managedDossierAsideWidth(available, gap = available >= 500 ? 28 : 16) {
        const textWidth = available >= 700 ? 360 : available >= 500 ? 240 : 180;
        const room = available - textWidth - gap;
        return Math.round(Math.min(340, Math.max(64, room), Math.max(0, available)));
    }

    function pairManagedDossierPortraits(first, second) {
        const spread = document.createElement("div");
        spread.className = "managed-dossier-portrait-pair";
        const stories = document.createElement("div");
        const gallery = document.createElement("div");
        gallery.className = "managed-dossier-portraits";
        gallery.setAttribute("role", "group");
        gallery.setAttribute("aria-labelledby", [first, second].map(block => block.getAttribute("aria-labelledby")).join(" "));
        const portraits = [first, second].map(block => {
            const button = block.querySelector(".managed-profile-block-image");
            const image = button.querySelector("img");
            const place = document.createComment("Ritratto del capitolo");
            button.replaceWith(place);
            const figure = document.createElement("figure");
            figure.style.setProperty("--portrait-ratio", image.naturalWidth / image.naturalHeight);
            const caption = document.createElement("figcaption");
            caption.append(block.querySelector(".managed-dossier-chapter-number").cloneNode(true), button.dataset.managedImageTitle);
            figure.append(button, caption);
            gallery.append(figure);
            return {button, place};
        });
        first.before(spread);
        stories.append(first, second);
        spread.append(stories, gallery);
        return () => {
            for (const {button, place} of portraits) place.replaceWith(button);
            spread.replaceWith(first, second);
        };
    }

    function mountStandaloneManagedDossier(root) {
        const panel = root.querySelector(".managed-profile-panel");
        const hero = root.querySelector(".managed-actor-hero");
        const dossier = document.createElement("div");
        dossier.className = "managed-npc-pane managed-npc-pane--profile";
        dossier.id = "managed-npc-profile";
        panel.before(dossier);
        dossier.append(panel);
        if (!root.classList.contains("is-npc")) {
            // Scope the shared reading styles to the dossier on continuous character sheets.
            const wrapper = document.createElement("div");
            wrapper.className = "managed-character-dossier managed-panel--wide is-npc is-viewing is-reading-dossier";
            dossier.before(wrapper);
            wrapper.append(dossier);
        }
        let portrait;
        if (root.classList.contains("has-npc-art")) {
            portrait = document.createElement("aside");
            portrait.className = "managed-npc-portrait";
            portrait.setAttribute("aria-label", "Ritratto del personaggio");
            portrait.append(hero.querySelector(".managed-actor-art"));
            dossier.prepend(portrait);
            dossier.classList.add("has-portrait");
        }
        setupManagedNpcDossierLayout(root, dossier, portrait, false);
        hero.remove();
        return portrait;
    }

    function getManagedDossierExcerpt(blocks) {
        for (const block of blocks) {
            if (block.matches("[data-dossier-private], .managed-profile-block--secret_dossier")) continue;
            for (const paragraph of block.querySelectorAll(".managed-profile-markdown p")) {
                if (paragraph.querySelector(".inline-secret") || /%%|segreto\s+DM\s*:/i.test(paragraph.textContent)) continue;
                const quote = paragraph.textContent.match(/«[^«»\n]{3,110}»/u);
                if (quote) return quote[0];
            }
        }
        return "";
    }

    // The full sheet and the public dossier share the same cover. Category
    // decoration is optional and must never delay the profile or its artwork.
    function decorateDossierCover(title, profile, player) {
        if (!title || title.querySelector(".managed-folio-family")) return;
        const family = document.createElement("div");
        family.className = "managed-folio-family";
        const symbol = document.createElement("i");
        symbol.setAttribute("aria-hidden", "true");
        const name = document.createElement("span");
        family.append(symbol, name);
        title.prepend(family);
        if (player) {
            symbol.className = "fas fa-dice-d20";
            name.textContent = "La compagnia";
            return;
        }
        // The profile response already includes the public icon. Keep this
        // presentation metadata out of the editable profile and save payload.
        const category = window.CriptaNpcCategories?.resolve?.(npcCategoryRegistry, profile?.categoryId, profile?.category);
        const icon = category?.icon || currentProfileCategoryIcon;
        name.textContent = category?.name || profile?.category?.trim() || "Atlante degli NPC";
        symbol.className = "fas " + (/^fa-[a-z0-9-]+$/i.test(icon) ? icon : "fa-book-open");
    }

    function dossierChapterNumber(index, roman) {
        if (!roman) return String(index + 1).padStart(2, "0");
        let value = index + 1;
        let result = "";
        for (const [step, glyph] of [[1000,"M"],[900,"CM"],[500,"D"],[400,"CD"],[100,"C"],[90,"XC"],[50,"L"],[40,"XL"],[10,"X"],[9,"IX"],[5,"V"],[4,"IV"],[1,"I"]]) {
            result += glyph.repeat(Math.floor(value / step));
            value %= step;
        }
        return result;
    }

    function setupManagedNpcDossierLayout(root, dossier, portrait, editing) {
        root._managedDossierCleanup?.();
        dossier.classList.add("is-adaptive-dossier");
        dossier.classList.toggle("is-dossier-editing", editing);
        const avatar = root.querySelector(".managed-avatar-button [data-managed-avatar-layer]");
        const blocks = Array.from(dossier.querySelectorAll(".managed-profile-block"));
        const chapters = dossier.querySelector(".managed-profile-block-grid");
        const illustrations = blocks.map((block) => ({ block, image: block.querySelector(".managed-profile-block-image img"), textLength: (block.querySelector(".managed-profile-markdown")?.textContent || "").trim().length })).filter(({ image }) => image);
        let identitySlot, contents;
        if (!editing) {
            dossier.classList.add("is-dossier-reader");
            const decoration = blocks.length && currentProfile?.decoration;
            const page = root.closest("main.main-content");
            if (decoration?.paper && page) {
                page.style.setProperty("--dossier-paper", `url("${resolveMedia(decoration.paper)}")`);
                root.classList.add("has-dossier-paper");
            }
            const panel = dossier.querySelector(".managed-profile-panel");
            const summary = dossier.querySelector(".managed-profile-summary");
            const opening = document.createElement("div");
            opening.className = "managed-dossier-opening";
            if (decoration?.engraving) {
                opening.classList.add("has-dossier-engraving");
                opening.classList.toggle("is-transparent-engraving", /\/engraving-alpha-[a-f0-9]{24}\.webp$/.test(decoration.engraving));
                opening.style.setProperty("--dossier-engraving", `url("${resolveMedia(decoration.engraving)}")`);
            }
            identitySlot = document.createElement("div");
            identitySlot.className = "managed-dossier-identity";
            const title = root.querySelector(".managed-actor-title");
            const player = root.classList.contains("is-player-folio");
            const folio = player || root.classList.contains("is-npc-folio");
            if (folio) decorateDossierCover(title, currentProfile, player);
            if (title) identitySlot.append(title);
            if (title && !title.querySelector(".managed-profile-quote")) {
                const excerpt = getManagedDossierExcerpt(blocks);
                if (excerpt) {
                    const quote = document.createElement("blockquote");
                    quote.className = "managed-profile-quote managed-dossier-excerpt";
                    quote.textContent = excerpt;
                    title.append(quote);
                }
            }
            const banner = dossier.querySelector(".managed-profile-block--banner_box:not([data-dossier-private]) .managed-profile-block-image img");
            if (banner && !decoration?.engraving) {
                const cover = banner.cloneNode(false);
                cover.className = "managed-dossier-cover";
                cover.alt = "";
                opening.append(cover);
            }
            const animation = title?.querySelector(".managed-actor-media-dock, .managed-actor-site-animation");
            if (animation) identitySlot.append(animation);
            if (portrait) opening.append(portrait);
            const details = document.createElement("div");
            details.className = "managed-dossier-details";
            details.append(identitySlot);
            if (summary) details.append(summary);
            opening.append(details);
            blocks.forEach((block, index) => {
                const oldHeading = block.querySelector("h3");
                const heading = document.createElement("h2");
                heading.className = "managed-dossier-chapter-title";
                if (oldHeading) {
                    heading.append(...oldHeading.childNodes);
                    oldHeading.replaceWith(heading);
                }
                block.id = `managed-dossier-chapter-${index + 1}`;
                block.tabIndex = -1;
                block.setAttribute("aria-labelledby", `${block.id}-title`);
                if (heading) heading.id = `${block.id}-title`;
                const label = document.createElement("span");
                label.className = "managed-dossier-chapter-number";
                label.setAttribute("aria-hidden", "true");
                label.textContent = dossierChapterNumber(index, folio);
                if (heading) heading.prepend(label);
                const illustration = illustrations.find(entry=>entry.block === block);
                if (illustration?.textLength > 0 && illustration.textLength < 400 && !block.classList.contains("managed-profile-block--banner_box")) {
                    const body = block.querySelector(".managed-profile-block-body");
                    const image = body?.querySelector(".managed-profile-block-image");
                    if (body && image) {
                        const copy = document.createElement("div");copy.className = "managed-dossier-brief-copy";
                        for (const node of Array.from(body.childNodes)) if (node !== image) copy.append(node);
                        body.prepend(copy);block.classList.add("is-brief-illustrated");
                    }
                }
            });
            if (panel) panel.prepend(opening);
            else dossier.prepend(opening);
            const legacyLink = panel?.querySelector(".managed-profile-legacy-link");
            if (legacyLink) panel.append(legacyLink);
            if (chapters && !chapters.children.length) chapters.remove();
            if (blocks.length) {
                contents = document.createElement("details");
                contents.className = "managed-dossier-contents";
                contents.innerHTML = '<summary><span>In questo dossier</span><small></small><i class="fas fa-chevron-down" aria-hidden="true"></i></summary><nav aria-label="Capitoli del dossier"></nav>';
                contents.querySelector("small").textContent = blocks.length === 1 ? "1 capitolo" : `${blocks.length} capitoli`;
                const nav = contents.querySelector("nav");
                blocks.forEach((block, index) => {
                    const link = document.createElement("a");
                    link.href = `#${block.id}`;
                    const number = document.createElement("span");
                    number.textContent = dossierChapterNumber(index, folio);
                    number.setAttribute("aria-hidden", "true");
                    const text = document.createElement("span");
                    // Read only the rendered title: never infer headings from hidden profile data.
                    text.textContent = Array.from(block.querySelector(".managed-dossier-chapter-title")?.childNodes || []).filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent).join("").trim() || `Capitolo ${index + 1}`;
                    link.append(number, text);
                    link.addEventListener("click", (event) => {
                        if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
                        event.preventDefault();
                        if (dossier.classList.contains("is-compact-dossier")) contents.open = false;
                        window.history.replaceState(null, "", link.hash);
                        block.focus({ preventScroll: true });
                        block.scrollIntoView({ block: "start", behavior: "instant" });
                    });
                    nav.append(link);
                });
                details.append(contents);
            }
            const vitals = title?.querySelector(".managed-hero-vitals");
            if (vitals) {
                const game = document.createElement("details");
                game.className = "managed-dossier-game";
                game.innerHTML = '<summary>Dati di gioco <i class="fas fa-chevron-down" aria-hidden="true"></i></summary>';
                game.append(vitals);
                if (!root.classList.contains("is-npc")) game.append(title.querySelector(".managed-actor-chips"));
                details.append(game);
            }
            const empty = panel?.querySelector(".managed-profile-empty");
            if (folio && empty) details.append(empty);
        }
        let frame = 0;
        let chapterFrame = 0;
        const updateCurrentChapter = () => {
            chapterFrame = 0;
            if (!contents || !dossier.clientWidth) return;
            const anchorOffset = (parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0)
                + (parseFloat(getComputedStyle(blocks[0]).scrollMarginTop) || 0);
            const offset = Math.max((root.querySelector(".managed-command-bar")?.getBoundingClientRect().bottom || 0) + 40, anchorOffset + 8);
            let active = blocks[0];
            for (const block of blocks) if (block.getBoundingClientRect().top <= offset) active = block;
            contents.querySelectorAll("nav a").forEach((link,index) => {
                if (blocks[index] === active) link.setAttribute("aria-current","location");
                else link.removeAttribute("aria-current");
            });
        };
        const scheduleCurrentChapter = () => { if (!chapterFrame) chapterFrame = window.requestAnimationFrame(updateCurrentChapter); };
        if (contents) window.addEventListener("scroll",scheduleCurrentChapter,{passive:true});
        let compact;
        let initialChapter = editing ? null : blocks.find((block) => `#${block.id}` === window.location.hash);
        const cancelInitialAnchor = () => {
            initialChapter = null;
            ["wheel", "pointerdown", "keydown", "touchstart"].forEach((event) => window.removeEventListener(event, cancelInitialAnchor));
        };
        if (initialChapter) ["wheel", "pointerdown", "keydown", "touchstart"].forEach((event) => window.addEventListener(event, cancelInitialAnchor, { passive: true }));
        const portraitPairs = new Map();
        function updatePortraitPairs(eligible) {
            const next = new Map();
            for (let i = 0; i < blocks.length - 1; i++) {
                const first = blocks[i], second = blocks[i + 1];
                if (eligible.has(first) && eligible.has(second)
                    && first.hasAttribute("data-dossier-private") === second.hasAttribute("data-dossier-private")) {
                    next.set(first, second);
                    i++;
                }
            }
            const focused = document.activeElement;
            for (const [first, restore] of portraitPairs) {
                if (next.has(first)) continue;
                restore();
                portraitPairs.delete(first);
            }
            for (const [first, second] of next) {
                if (!portraitPairs.has(first)) portraitPairs.set(first, pairManagedDossierPortraits(first, second));
            }
            if (focused && focused !== document.activeElement && dossier.contains(focused)) focused.focus({preventScroll:true});
        }
        const setStyle = (node, key, value) => { if (node.style.getPropertyValue(key) !== value) node.style.setProperty(key, value); };
        const update = () => {
            frame = 0;
            if (!root.isConnected || !dossier.clientWidth) return;
            const width = dossier.clientWidth;
            const ratio = (avatar?.classList.contains("has-portrait-inset") && Number(avatar.style.getPropertyValue("--portrait-ratio")))
                || (avatar?.naturalWidth && avatar?.naturalHeight ? avatar.naturalWidth / avatar.naturalHeight : .7);
            dossier.dataset.avatarFormat = !portrait ? "none" : ratio > 1.2 ? "landscape" : ratio < .88 ? "portrait" : "square";
            dossier.classList.toggle("is-compact-dossier", width < 700);
            if (compact !== (width < 700)) {
                compact = width < 700;
                if (contents) contents.open = !compact;
            }
            const portraitChapters = new Set();
            const roomForPortraits = !editing && chapters?.clientWidth >= 960;
            for (const { block, image, textLength } of illustrations) {
                const blockWidth = block.clientWidth;
                if (!blockWidth) continue;
                block.classList.add("has-adaptive-image");
                block.classList.toggle("is-image-only", !textLength);
                const landscape = image.naturalHeight > 0 && image.naturalWidth > image.naturalHeight
                    && !block.classList.contains("managed-profile-block--banner_box");
                block.classList.toggle("has-landscape-image", landscape);
                if (roomForPortraits && image.naturalWidth > 0 && image.naturalHeight > image.naturalWidth
                    && block.matches(".managed-profile-block--lore, .managed-profile-block--image_box")) portraitChapters.add(block);
                const gap = compact ? 16 : 28;
                setStyle(block, "--dossier-aside-width", `${managedDossierAsideWidth(blockWidth, gap)}px`);
            }
            if (portraitChapters.size > 1 || portraitPairs.size) updatePortraitPairs(portraitChapters);
            // Keep a direct chapter link aligned while preceding images load; user input ends it.
            initialChapter?.scrollIntoView({ block: "start", behavior: "instant" });
            updateCurrentChapter();
        };
        const schedule = () => { if (!frame) frame = window.requestAnimationFrame(update); };
        const images = [avatar, ...illustrations.map(({ image }) => image)].filter(Boolean);
        images.forEach((image) => image.addEventListener("load", schedule));
        const observer = new ResizeObserver(schedule);
        observer.observe(dossier);
        blocks.forEach((block) => observer.observe(block));
        schedule();
        root._managedDossierCleanup = () => {
            if (root.classList.contains("has-dossier-paper")) {
                root.classList.remove("has-dossier-paper");
                root.closest("main.main-content")?.style.removeProperty("--dossier-paper");
            }
            cancelInitialAnchor();
            observer.disconnect();
            if (frame) window.cancelAnimationFrame(frame);
            if (chapterFrame) window.cancelAnimationFrame(chapterFrame);
            window.removeEventListener("scroll",scheduleCurrentChapter);
            images.forEach((image) => image.removeEventListener("load", schedule));
            for (const restore of portraitPairs.values()) restore();
            portraitPairs.clear();
            root._managedDossierCleanup = null;
        };
        return identitySlot;
    }

    function hasManagedProfileContent(profile) {
        const hasValue = (value) => String(value ?? "").trim().length > 0;
        return Boolean(profile && (
            hasValue(profile.role) || hasValue(profile.quote)
            || Object.values(profile.summary || {}).some(hasValue)
            || (profile.blocks || []).some((block) => hasValue(block.text) || hasValue(block.image) || hasValue(block.banner))
        ));
    }

    async function setupManagedReadingView(root) {
        const marker = {};
        root._managedNpcReaderLoad = marker;
        try {
            const {mountNpcReadingView} = await import("../shared/npc-reading-view.mjs?v=20261205-legendary");
            if (!root.isConnected || root._managedNpcReaderLoad !== marker || !root.classList.contains("is-viewing")) return;
            const reader = mountNpcReadingView(root);
            root._managedNpcReader = reader;
            root._managedNpcReaderCleanup = reader ? () => { reader.destroy();root._managedNpcReaderCleanup=null; } : null;
            root._managedNpcOpenHash?.();
        } catch(error) { console.warn("Vista di lettura delle capacità non disponibile",error); }
    }

    async function setupManagedCompleteEditor(root, actor) {
        const marker = {};
        const hiddenPanels = [];
        root._managedCompleteLoad = marker;
        const endpoint = `api/managed-actors/${encodeURIComponent(actor.worldId)}/${encodeURIComponent(actor.actorId)}/editor`;
        try {
            const [module, result] = await Promise.all([
                import("../shared/npc-sheet-editor.mjs?v=20261205-legendary"),
                window.CriptaApp.api.get(endpoint, { token: getToken(), cache: false })
            ]);
            if (root._managedCompleteLoad !== marker || !managedEditMode || !root.isConnected) return;
            // Do not replace controls underneath someone who started typing while
            // the full source was loading. The next entry into edit mode retries.
            if (hasManagedUnsavedChanges(root)) return;
            const panes = [
                { id: "stats", categories: ["stats"], label: "Statistiche" },
                { id: "actions", categories: ["abilities", "spells"], label: "Capacità e incantesimi" },
                { id: "inventory", categories: ["inventory"], label: "Inventario" },
                { id: "effects", categories: ["effects"], label: "Effetti" }
            ].map(pane => ({ ...pane, node: root.querySelector(`#managed-npc-${pane.id}`) })).filter(pane => pane.node);
            const legacy = new Map();
            for (const pane of panes) {
                const original = Array.from(pane.node.children);
                const tools = document.createElement("details");
                tools.className = "npc-sheet-tools";
                tools.innerHTML = '<summary>Crea elementi e altri strumenti</summary><div></div>';
                const dock = tools.lastElementChild;
                for (const child of original) {
                    if (child.id === "managed-shop") continue;
                    child.querySelectorAll(".managed-ability-ai, [data-managed-item-create-form], .managed-catalog-picker, .managed-effect-create").forEach(node => dock.append(node));
                    child.hidden = true;
                    hiddenPanels.push(child);
                    legacy.set(child.id,child);
                }
                if (dock.children.length) pane.node.append(tools);
            }
            const findForm = entity => entity.type === "Item"
                ? Array.from(root.querySelectorAll("[data-managed-item-form]")).find(form => form.dataset.managedItemId === entity.target.id)
                : Array.from(root.querySelectorAll("[data-managed-effect-form]")).find(form => form.dataset.managedEffectId === entity.target.id);
            root._managedCompleteEditor = module.mountNpcSheetEditor({
                root, source: result.data, panes,
                animationContext: {
                    campaign: window.CriptaApp.campaigns.currentId(), world: actor.worldId, actor: actor.actorId, resolve: resolveMedia,
                    upload: async file => {
                        const url = new URL(window.CriptaApp.urls.api(`api/managed-actors/${actor.worldId}/${actor.actorId}/activity-animations`));
                        url.searchParams.set("campaign", window.CriptaApp.campaigns.currentId());
                        const response = await fetch(url,{method:"POST",headers:{Authorization:`Bearer ${getToken()}`,"Content-Type":"video/webm"},body:file});
                        const payload = await response.json();
                        if (!response.ok || !payload.localPath) throw new Error(payload.error || "Caricamento del video fallito.");
                        return payload;
                    }
                },
                onDirty: dirty => { root.dataset.managedDirty = dirty ? "true" : "false"; root._managedNpcUpdateDraft?.(); },
                onCommands: commands => { for (const command of commands) rememberManagedCommand(command, old => old.id === command.id); },
                post: payload => window.CriptaApp.api.post(endpoint,payload,{token:getToken()}),
                getSource: () => window.CriptaApp.api.get(endpoint,{token:getToken(),cache:false}),
                savePage: () => saveManagedActorPage(root),
                descriptionHtml: buildManagedDescriptionEditorHtml,
                descriptionValue: serializeManagedDescriptionEditor,
                resolveMedia,
                deleteEntity: async entity => {
                    if (hasManagedUnsavedChanges(root)) { window.alert("Salva o annulla le modifiche prima di eliminare un elemento."); return; }
                    const form = findForm(entity), button = form?.querySelector(entity.type === "Item" ? "[data-managed-item-delete]" : "[data-managed-effect-delete]");
                    if (button) button.click();
                    else if (window.confirm(`Eliminare “${entity.name}” da Foundry?`)) {
                        try {
                            const response = await postManagedActorCommand({kind:entity.type === "Item" ? "item.delete" : "effect.delete",target:entity.type === "Item" ? {itemId:entity.target.id} : {effectId:entity.target.id}},getToken());
                            rememberManagedCommand(response.command,old=>old.id===response.command.id);
                            window.alert("Eliminazione inviata. Aggiorna la scheda dopo la sincronizzazione con Foundry.");
                        } catch(error) { window.alert(error.message || "Eliminazione non inviata."); }
                    }
                },
                onEditWithAi: currentDocument?.permissions?.isEditor ? entity => openManagedAbilityAiEdit(root,{id:entity.target.id,name:entity.name}) : undefined,
                iconEditor: entity => {
                    if (hasManagedUnsavedChanges(root)) { window.alert("Salva o annulla le modifiche prima di cambiare icona."); return; }
                    const form = findForm(entity), input = form?.querySelector("[data-managed-item-icon]");
                    if (!input) { window.alert("L’icona di questa copia va aggiornata da Foundry."); return; }
                    input.addEventListener("change", () => { if(input.files?.length) enqueueManagedItemUpdate(form.querySelector("[data-managed-item-save]")); }, {once:true});
                    input.click();
                }
            });
            const actionsPane=root.querySelector("#managed-npc-actions"),aiTools=actionsPane?.querySelector(".npc-sheet-tools .managed-ability-ai"),editorHeading=actionsPane?.querySelector(".npc-sheet-heading");
            if(aiTools&&editorHeading){const tools=document.createElement("div");tools.className="npc-sheet-primary-tools";tools.append(aiTools);editorHeading.after(tools);}
            root.classList.add("has-complete-editor");
            const navigation = root.querySelector(".managed-npc-tabs");
            const refreshPane = () => root._managedCompleteEditor?.show(navigation.querySelector('[aria-selected="true"]')?.dataset.managedTab);
            navigation?.addEventListener("click", refreshPane);
            navigation?.addEventListener("keydown", refreshPane);
            for (const pane of panes) {
                const count = root.querySelector(`#managed-npc-${pane.id}-tab small`);
                if (count) count.textContent = String(result.data.entities.filter(entity=>pane.categories.includes(entity.category)).length);
            }
            const name = root.querySelector('.managed-actor-hero [data-managed-actor-path="name"]');
            if (name) name.disabled = true;
            root._managedNpcUpdateDraft?.();
        } catch (error) {
            for (const panel of hiddenPanels) panel.hidden = false;
            root.querySelectorAll(".npc-sheet-editor").forEach(node=>node.remove());
            // The existing editor remains available for campaigns without the
            // pilot, NPCs awaiting their source and temporarily offline APIs.
            if (![403,404].includes(error.status) && !["NPC_EDITOR_DISABLED","NPC_SNAPSHOT_PENDING"].includes(error.code)) console.warn("Editor completo NPC non disponibile", error);
        }
    }

    function setupManagedNpcWorkspace(root, actor, editing) {
        for (const video of root.querySelectorAll("video[data-activity-playback-rate]")) {
            const speed = Number(video.dataset.activityPlaybackRate);
            if (speed >= 0.25 && speed <= 4) video.defaultPlaybackRate = video.playbackRate = speed;
        }
        root._managedNpcReveal = null;
        root._managedNpcOpenHash = null;
        root._managedNpcUpdateDraft = null;
        if (!root.classList.contains("is-npc")) {
            if (!editing && hasManagedProfileContent(currentProfile)) mountStandaloneManagedDossier(root);
            return;
        }
        const container = root.querySelector(".managed-actor-panels");
        const nav = root.querySelector(".managed-section-nav");
        if (!container || !nav) return;
        const identity = `${actor.worldId}/${actor.actorId}`;
        if (root.dataset.npcIdentity !== identity) delete root.dataset.npcPane;
        root.dataset.npcIdentity = identity;
        const initialPane = root.dataset.npcPane;
        nav.className = "managed-npc-tabs";
        nav.setAttribute("aria-label", "Sezioni NPC");
        const entries = getManagedVisibleEntries(actor);
        const groups = [
            { key: "stats", label: "Statistiche", selectors: ["#managed-stats", "#managed-abilities", "#managed-traits", "#managed-skills"] },
            { key: "actions", label: "Capacità", count: entries.filter((item) => ["weapon", "feat", "spell"].includes(item.type)).length, selectors: ["#managed-capabilities", "#managed-spells"] },
            { key: "inventory", label: "Inventario", selectors: ["#managed-wallet", "#managed-inventory", "#managed-shop"] },
            { key: "companions", label: "Companion", selectors: ["[data-managed-player-companions]"] },
            { key: "trees", label: "Alberi", selectors: ["[data-managed-player-skill-trees]"] },
            { key: "effects", label: "Effetti", count: actor.definition?.effects?.length || 0, selectors: ["#managed-effects"] },
            { key: "profile", label: "Dossier", selectors: ["#managed-profile", "#managed-appearance", "#managed-variants", "#managed-actor-link"] }
        ];
        const panes = groups.flatMap((group) => {
            const nodes = group.selectors.map((selector) => container.querySelector(selector)).filter(Boolean);
            if (!nodes.length) return [];
            const node = document.createElement("div");
            node.id = `managed-npc-${group.key}`;
            node.className = `managed-npc-pane managed-npc-pane--${group.key}`;
            node.dataset.managedNpcPane = group.key;
            nodes.forEach((section) => {
                if (section.matches("details.managed-collection")) section.open = true;
                node.append(section);
            });
            container.append(node);
            return [{ ...group, id: node.id, node }];
        });
        const dossier = panes.find((pane) => pane.key === "profile")?.node;
        const hero = root.querySelector(".managed-actor-hero");
        const artwork = hero?.querySelector(".managed-actor-art");
        const heroTitle = hero?.querySelector(".managed-actor-title");
        const heroMediaDock = heroTitle?.querySelector(".managed-actor-media-dock");
        const heroVitals = heroTitle?.querySelector(".managed-hero-vitals");
        let portrait;
        if (dossier && artwork && root.classList.contains("has-npc-art")) {
            portrait = document.createElement("aside");
            portrait.className = "managed-npc-portrait";
            portrait.setAttribute("aria-label", "Ritratto del personaggio");
            dossier.classList.add("has-portrait");
            dossier.prepend(portrait);
            if (editing) {
                const tools = document.createElement("div");
                tools.className = "managed-edit-portrait-tools";
                tools.innerHTML = '<span>Ritratto attuale</span>';
                if (root.querySelector("#managed-appearance")) {
                    const button = document.createElement("button");
                    button.type = "button";
                    button.textContent = "Modifica immagini";
                    button.addEventListener("click", () => {
                        const appearance = root.querySelector("#managed-appearance");
                        root._managedNpcReveal?.(appearance);
                        appearance?.scrollIntoView({ block: "start", behavior: "instant" });
                        appearance?.querySelector("button, input")?.focus({ preventScroll: true });
                    });
                    tools.append(button);
                }
                portrait.append(tools);
            }
        }
        const toolbar = root.querySelector("[data-managed-profile-toolbar]");
        const dossierIdentity = dossier && setupManagedNpcDossierLayout(root, dossier, portrait, editing);
        const dossierGame = dossier?.querySelector(".managed-dossier-game");
        if (toolbar && dossier) dossier.prepend(toolbar);
        if (dossier) {
            const settings = document.createElement("details");
            settings.className = "managed-npc-settings";
            settings.innerHTML = '<summary>Immagini e impostazioni <i class="fas fa-chevron-down" aria-hidden="true"></i></summary>';
            ["#managed-appearance", "#managed-variants", "#managed-actor-link", "[data-managed-profile-lifecycle-action]"].forEach((selector) => {
                const node = root.querySelector(selector);
                if (node) settings.append(node);
            });
            if (settings.children.length > 1) dossier.append(settings);
            if (getManagedActorLinkCommands(actor).length) settings.open = true;
        }
        const defaultPane = hasManagedProfileContent(currentProfile) ? "managed-npc-profile" : "managed-npc-stats";
        const preferredPane = panes.some((pane) => pane.id === initialPane) ? initialPane : defaultPane;
        const activate = setupManagedTabGroup(nav, panes, preferredPane, (pane, interact) => {
            root.dataset.npcPane = pane.id;
            const showsPortrait = pane.key === "profile" && Boolean(portrait);
            root.classList.toggle("is-npc-dossier", pane.key === "profile");
            root.classList.toggle("is-reading-dossier", pane.key === "profile" && !editing);
            // Move the existing artwork so lightbox/fallback handlers and animation stay intact.
            if (artwork && portrait) (showsPortrait ? portrait : hero).prepend(artwork);
            if (heroTitle && dossierIdentity) (pane.key === "profile" ? dossierIdentity : hero).append(heroTitle);
            if (heroMediaDock && dossierIdentity) (pane.key === "profile" ? dossierIdentity : heroTitle).append(heroMediaDock);
            if (heroVitals && dossierGame) {
                if (pane.key === "profile") dossierGame.append(heroVitals);
                else heroTitle.insertBefore(heroVitals, heroTitle.querySelector(".managed-actor-chips"));
            }
            if (interact) {
                window.history.replaceState(null, "", `#${pane.id}`);
                const bar = root.querySelector(".managed-command-bar");
                const alignStart = ["companions", "trees"].includes(pane.key);
                if (root.classList.contains("is-npc-folio")) {
                    // Measure after the portrait moves and the tabs wrap. Account
                    // for the mobile header above the sticky command bar.
                    window.requestAnimationFrame(() => {
                        if (!pane.node.isConnected || pane.node.hidden) return;
                        const top = parseFloat(getComputedStyle(bar).top) || 0;
                        const offset = pane.node.getBoundingClientRect().top - top - bar.offsetHeight - 12;
                        if (alignStart || offset < 0) window.scrollTo({ top: Math.max(0, window.scrollY + offset), behavior: "instant" });
                    });
                } else if (alignStart || container.getBoundingClientRect().top < bar.getBoundingClientRect().bottom) {
                    window.scrollTo({ top: Math.max(0, container.getBoundingClientRect().top + window.scrollY - bar.offsetHeight - 24), behavior: "instant" });
                }
            }
        });
        root._managedNpcReveal = (control) => {
            root._managedNpcReader?.reveal(control);
            const pane = control?.closest?.("[data-managed-npc-pane]");
            if (pane) activate(pane.id);
            const form = control?.closest?.("[data-managed-item-form]");
            const editorPane = control?.closest?.("[data-managed-editor-pane]");
            if (form && editorPane) form._managedActivatePane?.(editorPane.id);
            const activityPane = control?.closest?.("[data-managed-activity-key]");
            if (form && activityPane) form._managedActivateActivity?.(activityPane.id);
            for (let parent = control?.parentElement; parent && parent !== root; parent = parent.parentElement) {
                if (parent.matches("details")) parent.open = true;
            }
        };
        root._managedNpcOpenHash = () => {
            let id;
            try { id = decodeURIComponent(window.location.hash.slice(1)); } catch (_) { return; }
            if (id) root._managedNpcReveal?.(root.querySelector(`#${CSS.escape(id)}`));
        };
        if (!initialPane || !panes.some((pane) => pane.id === initialPane)) root._managedNpcOpenHash();
        if (!root._managedNpcHashListener) {
            root._managedNpcHashListener = () => { if (root.isConnected) root._managedNpcOpenHash?.(); };
            window.addEventListener("hashchange", root._managedNpcHashListener);
            root.addEventListener("invalid", (event) => root._managedNpcReveal?.(event.target), true);
        }
        root.querySelectorAll("input[data-managed-actor-path], select[data-managed-actor-path]").forEach((control) => {
            control.setAttribute("aria-label", managedActorFieldLabel(control.dataset.managedActorPath));
        });
        const help = root.querySelector(".managed-editor-help");
        if (help) {
            const strip = document.createElement("div");
            strip.className = "managed-npc-edit-status";
            strip.innerHTML = '<span data-managed-npc-draft role="status"></span>';
            const saveStatus = root.querySelector("[data-managed-status]");
            if (saveStatus) { saveStatus.setAttribute("role", "status"); strip.append(saveStatus); }
            help.replaceWith(strip);
        }
        root._managedNpcUpdateDraft = () => {
            const label = root.querySelector("[data-managed-npc-draft]");
            if (!label) return;
            const dirty = hasManagedUnsavedChanges(root);
            const message = dirty ? "Modifiche da salvare" : "Nessuna modifica da salvare";
            if (label.textContent !== message) label.textContent = message;
            label.classList.toggle("is-dirty", dirty);
        };
        if (editing) setupManagedNpcItemEditors(root);
        root.querySelector(".managed-actor-breadcrumb > span")?.remove();
        root.querySelector(".managed-sync-indicator.is-synced small")?.remove();
    }

    function setupManagedNpcItemEditors(root) {
        root.querySelectorAll("[data-managed-item-form]").forEach((form, index) => {
            const editor = form.closest(".managed-item-editor");
            if (!editor) return;
            const label = editor.querySelector("summary > span");
            if (label) label.textContent = "Modifica capacità";
            const collection = form.closest("[data-managed-collection]")?.dataset.managedCollection;
            if (label && collection === "inventory") label.textContent = "Modifica oggetto";
            if (label && collection === "spells") label.textContent = "Modifica incantesimo";
            const actions = form.querySelector(".managed-item-actions");
            const basics = form.querySelector(":scope > .managed-item-fields");
            const nameField = basics?.querySelector('[data-managed-item-path="name"]')?.closest("label");
            if (nameField) {
                nameField.classList.add("managed-npc-item-name");
                form.prepend(nameField);
            }
            basics?.classList.add("managed-npc-item-basics");
            const activities = form.querySelector(".managed-activities-guide");
            // Move existing controls: every activity keeps its draft and original data binding.
            if (activities) form.insertBefore(activities, actions);
            if (basics && !basics.children.length) basics.remove();
            const guided = form.querySelector(".managed-guided-mechanics");
            if (guided && !guided.querySelector(".managed-guided-grid")?.children.length) guided.remove();
            const advanced = form.querySelector(".managed-mechanics-advanced");
            if (advanced && !advanced.querySelector(".managed-mechanics-grid")?.children.length) advanced.remove();
            const specs = [
                { key: "activities", label: "Attività", selectors: [".managed-activities-guide"] },
                { key: "mechanics", label: "Impostazioni", selectors: [".managed-npc-item-basics", ".managed-guided-mechanics"] },
                { key: "description", label: "Descrizione", selectors: [".managed-item-icon-editor", ".managed-item-description"] },
                { key: "advanced", label: "Avanzato", selectors: [".managed-mechanics-advanced"] }
            ];
            const panes = specs.flatMap((spec) => {
                const nodes = spec.selectors.map((selector) => form.querySelector(`:scope > ${selector}`)).filter(Boolean);
                if (!nodes.length) return [];
                const node = document.createElement("div");
                node.id = `managed-npc-item-${index}-${spec.key}`;
                node.dataset.managedEditorPane = spec.key;
                node.className = "managed-npc-editor-pane";
                nodes.forEach((child) => { if (child.matches("details")) child.open = true; node.append(child); });
                form.insertBefore(node, actions);
                return [{ ...spec, id: node.id, node }];
            });
            const nav = document.createElement("div");
            nav.className = "managed-npc-editor-tabs";
            nav.setAttribute("aria-label", "Sezioni modifica elemento");
            if (nameField) nameField.after(nav);
            else form.prepend(nav);
            form._managedActivatePane = setupManagedTabGroup(nav, panes, panes[0]?.id);
            const workspace = document.createElement("div");
            workspace.className = "managed-npc-editor-workspace";
            nav.before(workspace);
            workspace.append(nav);
            const content = document.createElement("div");
            content.className = "managed-npc-editor-content";
            panes.forEach((pane) => content.append(pane.node));
            workspace.append(content);
            // Read the current layout on focus, avoiding per-item global resize listeners.
            const updateOrientation = () => nav.setAttribute("aria-orientation", window.matchMedia("(max-width: 760px)").matches ? "horizontal" : "vertical");
            nav.addEventListener("focusin", updateOrientation);
            nav.addEventListener("keydown", updateOrientation, true);
            updateOrientation();
            setupManagedNpcActivityTabs(form, index);
            const intro = document.createElement("p");
            intro.className = "managed-npc-editor-intro";
            intro.textContent = activities ? "Scegli un’attività e modifica i suoi valori. L’anteprima segue le tue modifiche." : "Modifica le impostazioni e la descrizione di questa capacità.";
            if (nameField) nameField.after(intro);
            const result = form.querySelector("[data-managed-item-result]");
            result?.setAttribute("role", "status");
            const collapse = (node, title) => {
                if (!node) return;
                const details = document.createElement("details");
                details.className = "managed-npc-extra-fields";
                const summary = document.createElement("summary");
                summary.textContent = title;
                details.append(summary);
                node.replaceWith(details);
                details.append(node);
            };
            form.querySelectorAll(".managed-activity-geometry").forEach((node) => collapse(node, "Portata, bersagli e durata"));
            form.querySelectorAll("[data-managed-guided-list]").forEach((node) => {
                if (node.dataset.managedGuidedList === "system.properties") collapse(node, "Proprietà dell'elemento");
            });
            form.querySelectorAll('input[data-managed-guided-key$=".custom.enabled"]').forEach((toggle) => {
                const field = form.querySelector(`[data-managed-guided-key="${CSS.escape(toggle.dataset.managedGuidedKey.replace(/enabled$/, "formula"))}"]`);
                const label = field?.closest("label");
                const update = () => { if (label) label.hidden = !toggle.checked; };
                toggle.addEventListener("change", update);
                update();
            });
            const closedLabel = label?.textContent;
            editor.addEventListener("toggle", () => {
                form.closest("[data-managed-item-card]")?.classList.toggle("is-editor-open", editor.open);
                if (label) label.textContent = editor.open ? "Chiudi modifica" : closedLabel;
            });
        });
    }

    function syncManagedMidiRollControls(form, config) {
        form.querySelectorAll('[data-managed-guided-object="flags.khuzoe-automations.midiRollConfig"]').forEach(control => {
            const value = control.dataset.managedGuidedKey.split(".").reduce((entry, key) => entry?.[key], config);
            if (control.dataset.managedGuidedType === "boolean") control.checked = value === true;
            else control.value = value ?? "";
        });
    }

    function setupManagedNpcActivityTabs(form, itemIndex) {
        const group = form.querySelector(".managed-activities-guide");
        const cards = Array.from(group?.querySelectorAll("[data-managed-activity-key]") || []);
        if (!cards.length) return;
        group.classList.add("has-activity-navigation");
        const nav = document.createElement("div");
        nav.className = "managed-npc-activity-tabs";
        nav.setAttribute("aria-label", "Attività della capacità");
        const panes = cards.map((node, index) => {
            node.id = "managed-npc-activity-" + itemIndex + "-" + index;
            const label = node.querySelector("header strong")?.textContent || "Attività " + (index + 1);
            return { id: node.id, node, label };
        });
        group.querySelector("summary").after(nav);
        form._managedActivateActivity = setupManagedTabGroup(nav, panes, panes[0].id);
        // Keep navigation labels in sync without rebuilding controls or losing focus.
        cards.forEach((card) => {
            const input = Array.from(card.querySelectorAll("[data-managed-guided-key]")).find((field) => field.dataset.managedGuidedKey === card.dataset.managedActivityKey + ".name");
            input?.addEventListener("input", () => {
                const pane = panes.find((candidate) => candidate.node === card);
                const text = input.value.trim() || pane.label;
                nav.querySelector('[aria-controls="' + card.id + '"] span').textContent = text;
                card.querySelector("header strong").textContent = text;
            });
        });
    }

    function setupManagedSectionNavigation(root) {
        root._managedSectionObserver?.disconnect();
        const links = Array.from(root.querySelectorAll('.managed-section-nav a[href^="#"]'));
        if (!links.length) return;
        const sections = links.map((link) => ({ link, id: String(link.getAttribute("href") || "").slice(1) }))
            .map((entry) => ({ ...entry, target: root.querySelector(`#${CSS.escape(entry.id)}`) }))
            .filter((entry) => entry.target);
        const activate = (id) => links.forEach((link) => {
            const active = link.getAttribute("href") === `#${id}`;
            link.classList.toggle("is-active", active);
            if (active) {
                link.setAttribute("aria-current", "location");
                const track = link.parentElement;
                if (track) {
                    const centeredLeft = link.offsetLeft - ((track.clientWidth - link.offsetWidth) / 2);
                    track.scrollTo({ left: Math.max(0, centeredLeft), behavior: "smooth" });
                }
            } else link.removeAttribute("aria-current");
        });
        const openSection = (id, scroll = false) => {
            const cleanId = String(id || "").replace(/^#/, "");
            const entry = sections.find((candidate) => candidate.id === cleanId);
            if (!entry) return null;
            if (entry.target instanceof HTMLDetailsElement) entry.target.open = true;
            activate(cleanId);
            if (scroll) requestAnimationFrame(() => {
                const commandBar = root.querySelector(".managed-command-bar");
                const offset = Number(commandBar?.getBoundingClientRect().height || 0) + 24;
                const top = entry.target.getBoundingClientRect().top + window.scrollY - offset;
                window.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
            });
            return entry.target;
        };
        links.forEach((link) => link.addEventListener("click", (event) => {
            event.preventDefault();
            const hash = String(link.getAttribute("href") || "");
            const target = openSection(hash, true);
            if (target && window.location.hash !== hash) window.history.replaceState(null, "", hash);
        }));
        if ("IntersectionObserver" in window && sections.length) {
            const visible = new Map();
            const observer = new IntersectionObserver((entries) => {
                entries.forEach((entry) => visible.set(entry.target.id, entry.intersectionRatio));
                const best = [...visible.entries()].sort((left, right) => right[1] - left[1]).find(([, ratio]) => ratio > 0);
                if (best) activate(best[0]);
            }, { rootMargin: "-18% 0px -66% 0px", threshold: [0, .05, .2, .5] });
            sections.forEach((entry) => observer.observe(entry.target));
            root._managedSectionObserver = observer;
        }
        if (window.location.hash) {
            try { openSection(decodeURIComponent(window.location.hash), true); }
            catch (_) { openSection(window.location.hash, true); }
        } else if (sections[0]) activate(sections[0].id);
    }
    function findManagedItemCommand(entry) {
        const commands = Array.isArray(currentDocument?.sync?.commands) ? currentDocument.sync.commands : [];
        return commands.find((command) => String(command.kind || "").startsWith("item.")
            && ((command.nativeEditorVersion && command.target?.type==="Item" && command.target.id===entry.itemId) || (entry.transferId && command.target?.transferId === entry.transferId) || (!entry.transferId && entry.itemId && command.target?.itemId === entry.itemId))) || null;
    }

    function renderManagedItemSyncStatus(command) {
        return renderManagedEntitySyncStatus(command).replace('<div class="managed-item-sync', '<div data-managed-item-sync class="managed-item-sync');
    }

    function renderManagedItemEditor(entry, command) {
        const key = entry.transferId || entry.itemId || "";
        const usesPath = getManagedItemBaseValue(entry, "system.uses.spent") !== undefined
            ? "system.uses.spent"
            : (getManagedItemBaseValue(entry, "system.uses.value") !== undefined ? "system.uses.value" : "");
        const fields = [
            renderManagedItemControl(entry, command, "name", "Nome", "text"),
            renderManagedItemControl(entry, command, "system.quantity", "Quantità", "number"),
            renderManagedItemControl(entry, command, "system.level", "Livello", "number"),
            renderManagedItemControl(entry, command, "system.school", "Scuola", "text"),
            renderManagedItemControl(entry, command, "system.preparation.mode", "Preparazione", "text"),
            renderManagedItemControl(entry, command, "system.uses.max", "Utilizzi massimi o formula", "text"),
            renderManagedItemControl(entry, command, "system.equipped", "Equipaggiato", "boolean"),
            renderManagedItemControl(entry, command, "system.attuned", "In sintonia", "boolean"),
            renderManagedItemControl(entry, command, "system.preparation.prepared", "Preparato", "boolean"),
            usesPath ? renderManagedItemControl(entry, command, usesPath, usesPath.endsWith("spent") ? "Utilizzi consumati" : "Utilizzi disponibili", "number") : ""
        ].filter(Boolean).join("");
        const description = getManagedItemDesiredValue(entry, command, "system.description.value");
        const mechanicalFields = [
            ["system.activation", "Attivazione"], ["system.range", "Gittata"], ["system.target", "Bersagli"],
            ["system.duration", "Durata"], ["system.attack", "Tiro per colpire"], ["system.damage", "Danni"],
            ["system.save", "Tiro salvezza e CD"], ["system.properties", "Proprietà e componenti"],
            ["system.materials", "Materiali"], ["system.recharge", "Ricarica"], ["system.activities", "Attività D&D5e"],
            ["system.uses.recovery", "Recupero utilizzi"], ["effects", "Effetti collegati all'elemento"],
            ["flags.midi-qol", "Impostazioni Midi-QOL"], ["flags.dae", "Impostazioni DAE"],
            ["flags.khuzoe-automations.npcRules", "Preset Khuzoe per le attività"],
            ...(currentDocument?.permissions?.canConfigureMidiRolls === true
                ? [["flags.khuzoe-automations.midiRollConfig", "Probabilità dei tiri · JSON admin"]] : [])
        ].map(([path, label]) => renderManagedItemJsonControl(entry, command, path, label)).filter(Boolean).join("");
        const guidedMechanics = renderManagedHumanMechanicsEditor(entry, command);
        return `<details class="managed-item-editor"><summary><span><i class="fas fa-pen"></i> Modifica elemento</span><i class="fas fa-chevron-down managed-editor-chevron" aria-hidden="true"></i></summary><div class="managed-item-form" data-managed-item-form="${escapeAttr(key)}" data-managed-item-id="${escapeAttr(entry.itemId || "")}" data-managed-transfer-id="${escapeAttr(entry.transferId || "")}"><div class="managed-item-fields">${fields}</div><div class="managed-item-icon-editor" ${currentCanManageActor ? "" : "hidden"}><div>${entry.media?.icon?.path ? `<img src="${escapeAttr(resolveMedia(entry.media.icon.path))}" alt="">` : `<i class="fas fa-image"></i>`}</div><label class="managed-file-field"><span>Icona elemento</span><input type="file" accept="image/*" data-managed-item-icon></label></div><label class="managed-item-description"><span>Descrizione</span><div class="managed-richtext-editor" contenteditable="true" spellcheck="true" data-managed-item-path="system.description.value" data-managed-item-type="richtext" data-managed-description-dirty="false">${buildManagedDescriptionEditorHtml(description ?? "")}</div></label>${guidedMechanics}<details class="managed-mechanics-editor managed-mechanics-advanced"><summary><span><i class="fas fa-code"></i> Avanzato e automazioni</span><i class="fas fa-chevron-down"></i></summary><p>Attività, effetti collegati e impostazioni Midi/DAE. Usali per campi non presenti nell’editor guidato. I preset gestiscono i propri effetti: per rimuoverli, disattiva la relativa condizione.</p><div class="managed-mechanics-grid">${mechanicalFields}</div></details><div class="managed-item-actions"><span data-managed-item-result></span><button type="button" class="button-gold-outline managed-danger-action" data-managed-item-delete><i class="fas fa-trash"></i> Elimina</button><button type="button" class="button-gold-outline managed-primary-action" data-managed-item-save><i class="fas fa-cloud-arrow-up"></i> Invia a Foundry</button></div></div></details>`;
    }

    function renderManagedHumanMechanicsEditor(entry, command) {
        const object = (path, fallback = {}) => {
            const value = getManagedItemDesiredValue(entry, command, path);
            return value && typeof value === "object" ? value : fallback;
        };
        const activation = object("system.activation");
        const range = object("system.range");
        const target = object("system.target");
        const duration = object("system.duration");
        const attack = object("system.attack");
        const save = object("system.save");
        const damage = object("system.damage");
        const properties = object("system.properties", []);
        const materials = object("system.materials");
        const recharge = object("system.recharge");
        const activities = object("system.activities");
        const cards = [];
        const recoveries = object("system.uses.recovery", []);
        managedRawCollectionValues(recoveries).forEach((recovery, index) => {
            if (recovery.period === "recharge") cards.push(renderManagedGuideCard("fa-arrows-rotate", "Ricarica degli utilizzi", "Soglia sul d6 necessaria per recuperare l'abilità.", [
                renderManagedGuidedInput("system.uses.recovery", `${index}.formula`, "Si ricarica con", recovery.formula ?? "", "number", { min: 1, max: 6, step: 1 })
            ]));
        });
        if (getManagedItemBaseValue(entry, "system.activation") !== undefined) cards.push(renderManagedGuideCard("fa-bolt", "Attivazione", "Quando e quanto costa usare l’elemento.", [
            renderManagedGuidedSelect("system.activation", "type", "Tipo", activation.type || "action", [["action", "Azione"], ["bonus", "Azione bonus"], ["reaction", "Reazione"], ["minute", "Minuti"], ["hour", "Ore"], ["special", "Speciale"], ["none", "Nessuna"]]),
            renderManagedGuidedInput("system.activation", "value", "Costo", activation.value ?? 1, "number", { min: 0, step: 1 })
        ]));
        if (getManagedItemBaseValue(entry, "system.range") !== undefined) cards.push(renderManagedGuideCard("fa-location-crosshairs", "Gittata", "Distanza normale, portata e unità.", [
            renderManagedGuidedInput("system.range", "value", "Distanza", range.value ?? "", "number", { min: 0, step: 1 }),
            renderManagedGuidedInput("system.range", "reach", "Portata", range.reach ?? "", "number", { min: 0, step: 1 }),
            renderManagedGuidedSelect("system.range", "units", "Unità", range.units || "ft", [["self", "Personale"], ["touch", "Tocco"], ["ft", "Piedi"], ["mi", "Miglia"], ["m", "Metri"], ["km", "Chilometri"], ["spec", "Speciale"], ["any", "Qualsiasi"]])
        ]));
        if (getManagedItemBaseValue(entry, "system.target") !== undefined) cards.push(renderManagedGuideCard("fa-crosshairs", "Bersaglio", "Creatura, oggetto oppure area d’effetto.", [
            renderManagedGuidedInput("system.target", "value", "Numero", target.value ?? target.affects?.count ?? "", "number", { min: 0, step: 1 }),
            renderManagedGuidedSelect("system.target", "type", "Tipo", target.type || "creature", [["creature", "Creatura"], ["ally", "Alleato"], ["enemy", "Nemico"], ["object", "Oggetto"], ["space", "Spazio"], ["self", "Sé stesso"], ["any", "Qualsiasi"]]),
            renderManagedGuidedSelect("system.target", "template.type", "Forma area", target.template?.type || "", [["", "Nessuna area"], ["sphere", "Sfera"], ["cone", "Cono"], ["cube", "Cubo"], ["cylinder", "Cilindro"], ["line", "Linea"], ["radius", "Raggio"], ["wall", "Muro"]]),
            renderManagedGuidedInput("system.target", "template.size", "Dimensione area", target.template?.size ?? "", "number", { min: 0, step: 1 }),
            renderManagedGuidedSelect("system.target", "template.units", "Unità area", target.template?.units || target.units || "ft", [["ft", "Piedi"], ["m", "Metri"], ["mi", "Miglia"], ["km", "Chilometri"]])
        ]));
        if (getManagedItemBaseValue(entry, "system.duration") !== undefined) cards.push(renderManagedGuideCard("fa-hourglass-half", "Durata", "Durata dell’effetto e concentrazione.", [
            renderManagedGuidedInput("system.duration", "value", "Valore", duration.value ?? "", "number", { min: 0, step: 1 }),
            renderManagedGuidedSelect("system.duration", "units", "Unità", duration.units || "inst", [["inst", "Istantanea"], ["turn", "Turni"], ["round", "Round"], ["minute", "Minuti"], ["hour", "Ore"], ["day", "Giorni"], ["month", "Mesi"], ["year", "Anni"], ["perm", "Permanente"], ["spec", "Speciale"]]),
            renderManagedGuidedToggle("system.duration", "concentration", "Richiede concentrazione", duration.concentration === true)
        ]));
        if (getManagedItemBaseValue(entry, "system.attack") !== undefined || getManagedItemBaseValue(entry, "system.save") !== undefined) cards.push(renderManagedGuideCard("fa-dice-d20", "Tiri e CD", "Caratteristica del tiro, bonus e tiro salvezza.", [
            renderManagedGuidedSelect("system.attack", "ability", "Caratteristica attacco", attack.ability || "", managedAbilityOptions("Automatica")),
            renderManagedGuidedInput("system.attack", "bonus", "Bonus attacco", attack.bonus ?? "", "text", { placeholder: "+2 oppure 1d4" }),
            renderManagedGuidedToggle("system.attack", "flat", "Bonus fisso", attack.flat === true),
            renderManagedGuidedSelect("system.save", "ability", "Tiro salvezza", save.ability || "", managedAbilityOptions("Nessuno")),
            renderManagedGuidedInput("system.save", "dc", "CD", save.dc ?? "", "number", { min: 0, step: 1 }),
            renderManagedGuidedSelect("system.save", "scaling", "Calcolo CD", save.scaling || "", [["", "Valore manuale"], ["spellcasting", "Caratteristica magica"], ["flat", "Fissa"], ["str", "Forza"], ["dex", "Destrezza"], ["con", "Costituzione"], ["int", "Intelligenza"], ["wis", "Saggezza"], ["cha", "Carisma"]])
        ]));
        const hasMeaningfulItemDamage = managedRawCollectionValues(damage.parts).some((part) => Boolean(summarizeManagedRawDamage(part, entry, {}, "primary")))
            || Boolean(summarizeManagedRawDamage(damage.base, entry, {}, "primary"));
        const damageEditor = getManagedItemBaseValue(entry, "system.damage") !== undefined && hasMeaningfulItemDamage ? renderManagedDamageGuide(damage) : "";
        const propertyEditor = getManagedItemBaseValue(entry, "system.properties") !== undefined ? renderManagedPropertyGuide(properties, entry.type) : "";
        const materialEditor = getManagedItemBaseValue(entry, "system.materials") !== undefined ? renderManagedGuideCard("fa-gem", "Materiali", "Componenti materiali, costo e consumo.", [
            renderManagedGuidedInput("system.materials", "value", "Descrizione materiale", materials.value ?? "", "text", { wide: true }),
            renderManagedGuidedInput("system.materials", "cost", "Costo", materials.cost ?? "", "number", { min: 0, step: 1 }),
            renderManagedGuidedToggle("system.materials", "consumed", "Materiale consumato", materials.consumed === true)
        ]) : "";
        const rechargeEditor = getManagedItemBaseValue(entry, "system.recharge") !== undefined ? renderManagedGuideCard("fa-arrows-rotate", "Ricarica", "Soglia del dado e stato della ricarica.", [
            renderManagedGuidedInput("system.recharge", "value", "Si ricarica con", recharge.value ?? "", "number", { min: 1, max: 6, step: 1 }),
            renderManagedGuidedToggle("system.recharge", "charged", "Attualmente carico", recharge.charged !== false)
        ]) : "";
        const activitiesEditor = Object.keys(activities).length ? renderManagedActivitiesGuide(activities, entry, command) : "";
        return `<section class="managed-guided-mechanics"><header><div><span class="managed-panel-eyebrow">Editor guidato</span><h4><i class="fas fa-sliders"></i> Meccaniche</h4></div><p>Modifica i valori principali senza toccare il JSON. Le automazioni avanzate restano conservate.</p></header><div class="managed-guided-grid">${cards.join("")}${damageEditor}${propertyEditor}${materialEditor}${rechargeEditor}</div>${activitiesEditor}</section>`;
    }

    function renderManagedGuideCard(icon, title, help, controls) {
        const content = controls.filter(Boolean).join("");
        if (!content) return "";
        return `<section class="managed-guide-card"><header><i class="fas ${icon}"></i><span><strong>${escapeHtml(title)}</strong><small>${escapeHtml(help)}</small></span></header><div class="managed-guide-fields">${content}</div></section>`;
    }

    function renderManagedGuidedInput(objectPath, key, label, value, type = "text", options = {}) {
        const attributes = type === "number" ? `${options.min !== undefined ? ` min="${options.min}"` : ""}${options.max !== undefined ? ` max="${options.max}"` : ""}${options.step !== undefined ? ` step="${options.step}"` : ""}` : "";
        const inputType = type === "list" ? "text" : type;
        return `<label class="managed-guide-field ${options.wide ? "is-wide" : ""}"><span>${escapeHtml(label)}</span><input type="${escapeAttr(inputType)}" value="${escapeAttr(value ?? "")}"${attributes}${options.placeholder ? ` placeholder="${escapeAttr(options.placeholder)}"` : ""} data-managed-guided-object="${escapeAttr(objectPath)}" data-managed-guided-key="${escapeAttr(key)}" data-managed-guided-type="${escapeAttr(type)}"></label>`;
    }

    function renderManagedGuidedSelect(objectPath, key, label, value, options, type = "text") {
        const normalized = String(Array.isArray(value) ? (value[0] ?? "") : (value ?? ""));
        const values = Array.isArray(options) ? [...options] : [];
        if (normalized && !values.some(([candidate]) => String(candidate) === normalized)) values.unshift([normalized, formatManagedTraitValue(normalized)]);
        return `<label class="managed-guide-field"><span>${escapeHtml(label)}</span><select data-managed-guided-object="${escapeAttr(objectPath)}" data-managed-guided-key="${escapeAttr(key)}" data-managed-guided-type="${escapeAttr(type)}">${values.map(([candidate, text]) => `<option value="${escapeAttr(candidate)}" ${String(candidate) === normalized ? "selected" : ""}>${escapeHtml(text)}</option>`).join("")}</select></label>`;
    }

    function renderManagedGuidedToggle(objectPath, key, label, checked) {
        return `<label class="managed-guide-toggle"><input type="checkbox" ${checked ? "checked" : ""} data-managed-guided-object="${escapeAttr(objectPath)}" data-managed-guided-key="${escapeAttr(key)}" data-managed-guided-type="boolean"><span>${escapeHtml(label)}</span></label>`;
    }

    function managedAbilityOptions(emptyLabel) {
        return [["", emptyLabel], ["str", "Forza"], ["dex", "Destrezza"], ["con", "Costituzione"], ["int", "Intelligenza"], ["wis", "Saggezza"], ["cha", "Carisma"]];
    }

    function renderManagedDamageGuide(damage) {
        if (Array.isArray(damage.parts)) {
            const rows = damage.parts.map((part, index) => renderManagedDamagePartRow(index, part)).join("");
            return `<section class="managed-guide-card managed-guide-card--wide managed-damage-guide"><header><i class="fas fa-burst"></i><span><strong>Danni</strong><small>Formula e tipo di ogni componente del danno.</small></span></header><div class="managed-damage-parts" data-managed-damage-parts>${rows}</div><button type="button" class="managed-guide-add" data-managed-damage-add><i class="fas fa-plus"></i> Aggiungi danno</button></section>`;
        }
        const base = damage.base && typeof damage.base === "object" ? damage.base : {};
        return renderManagedGuideCard("fa-burst", "Danni", "Dadi base dell’arma o dell’attacco.", [
            renderManagedGuidedInput("system.damage", "base.number", "Numero dadi", base.number ?? "", "number", { min: 0, step: 1 }),
            renderManagedGuidedInput("system.damage", "base.denomination", "Dado", base.denomination ?? "", "number", { min: 2, step: 2 }),
            renderManagedGuidedInput("system.damage", "base.bonus", "Bonus", base.bonus ?? "", "text", { placeholder: "+4" }),
            renderManagedGuidedInput("system.damage", "base.types", "Tipi di danno", Array.isArray(base.types) ? base.types.join(", ") : "", "list", { placeholder: "necrotic, fire", wide: true })
        ]);
    }

    function renderManagedDamagePartRow(index, part = ["", ""]) {
        return `<div class="managed-damage-part" data-managed-damage-row><label><span>Formula</span><input type="text" value="${escapeAttr(part?.[0] || "")}" placeholder="8d6 + 4" data-managed-damage-formula></label><label><span>Tipo</span><select data-managed-damage-type>${managedDamageTypeOptions(part?.[1] || "")}</select></label><button type="button" title="Rimuovi questo danno" data-managed-damage-remove><i class="fas fa-xmark"></i></button></div>`;
    }

    function managedDamageTypeOptions(selected) {
        const options = [["", "Non specificato"], ["acid", "Acido"], ["bludgeoning", "Contundente"], ["cold", "Freddo"], ["fire", "Fuoco"], ["force", "Forza"], ["lightning", "Fulmine"], ["necrotic", "Necrotico"], ["piercing", "Perforante"], ["poison", "Veleno"], ["psychic", "Psichico"], ["radiant", "Radioso"], ["slashing", "Tagliente"], ["thunder", "Tuono"], ["healing", "Cura"]];
        if (selected && !options.some(([value]) => value === selected)) options.unshift([selected, formatManagedTraitValue(selected)]);
        return options.map(([value, label]) => `<option value="${escapeAttr(value)}" ${value === selected ? "selected" : ""}>${escapeHtml(label)}</option>`).join("");
    }

    function renderManagedPropertyGuide(properties, itemType) {
        const selected = new Set(Array.isArray(properties) ? properties.map(String) : []);
        const common = itemType === "spell"
            ? [["vocal", "Verbale"], ["somatic", "Somatica"], ["material", "Materiale"], ["ritual", "Rituale"], ["mgc", "Magico"]]
            : [["mgc", "Magico"], ["fin", "Accurata"], ["hvy", "Pesante"], ["lgt", "Leggera"], ["rch", "Portata"], ["thr", "Lancio"], ["two", "Due mani"], ["ver", "Versatile"], ["amm", "Munizioni"], ["lod", "Caricamento"], ["spc", "Speciale"]];
        const unknown = Array.from(selected).filter((value) => !common.some(([candidate]) => candidate === value));
        return `<section class="managed-guide-card managed-guide-card--wide"><header><i class="fas fa-tags"></i><span><strong>${itemType === "spell" ? "Componenti e proprietà" : "Proprietà"}</strong><small>Seleziona tutte le caratteristiche applicabili.</small></span></header><div class="managed-property-chips" data-managed-guided-list="system.properties">${common.map(([value, label]) => `<label><input type="checkbox" value="${escapeAttr(value)}" ${selected.has(value) ? "checked" : ""}><span>${escapeHtml(label)}</span></label>`).join("")}</div>${unknown.length ? `<p class="managed-guide-note">Conservate anche: ${escapeHtml(unknown.join(", "))}</p>` : ""}</section>`;
    }

    function managedActivityDamageSummaries(activity, entry) {
        const summaries = [];
        if (activity?.damage?.includeBase !== false && entry?.definition?.damage?.base) {
            const base = summarizeManagedRawDamage(entry.definition.damage.base, entry, activity, "primary");
            if (base) summaries.push(base);
        }
        managedRawCollectionValues(activity?.damage?.parts).forEach((part, index) => {
            const summary = summarizeManagedRawDamage(part, entry, activity, summaries.length || index > 0 ? "secondary" : "primary");
            if (summary) summaries.push(summary);
        });
        return summaries;
    }

    function renderManagedActivityPreview(activity, entry) {
        const healing = activity.type === "heal" ? summarizeManagedRawDamage(activity.healing, entry, activity, "primary") : null;
        const chips = (healing ? [healing] : managedActivityDamageSummaries(activity, entry)).map((part) => {
            const types = managedRawCollectionValues(part.types).map(formatManagedTraitValue).filter(Boolean).join("/");
            return `<span class="managed-activity-preview-chip is-damage"><i class="fas ${healing ? "fa-heart" : "fa-burst"}"></i><b>${escapeHtml(part.formula)}</b>${types ? `<small>${escapeHtml(types)}</small>` : ""}</span>`;
        });
        const saveAbilities = managedSaveAbilityValues(activity?.save?.ability ?? activity?.save?.abilities).map((ability) => ability.toUpperCase()).join("/");
        const saveDc = String(activity?.save?.dc?.formula ?? activity?.save?.dc?.value ?? activity?.save?.dc ?? "").trim();
        if (saveDc) chips.push(`<span class="managed-activity-preview-chip is-save"><i class="fas fa-shield-halved"></i><b>CD ${escapeHtml(saveDc)}</b>${saveAbilities ? `<small>${escapeHtml(saveAbilities)}</small>` : ""}</span>`);
        return chips.length ? `<div class="managed-activity-preview">${chips.join("")}</div>` : "";
    }

    function renderManagedActivityDamagePart(activityKey, part, index, hasBase, entry, activity, healing = false) {
        const prefix = healing ? `${activityKey}.healing` : `${activityKey}.damage.parts.${index}`;
        const role = healing ? "Cura" : hasBase || index > 0 ? "Aggiuntivo" : "Principale";
        if (Array.isArray(part)) {
            return `<section class="managed-activity-damage-part"><header><strong>${role}</strong></header><div class="managed-guide-fields">${renderManagedGuidedInput("system.activities", `${prefix}.0`, "Formula", part[0] || "", "text", { placeholder: "2d8 + @mod", wide: true })}${renderManagedGuidedInput("system.activities", `${prefix}.1`, "Tipi di danno", managedRawCollectionValues(part[1]).join(", "), "list", { placeholder: "piercing, fire", wide: true })}</div></section>`;
        }
        const value = part && typeof part === "object" ? part : {};
        return `<section class="managed-activity-damage-part"><header><strong>${role}</strong></header><div class="managed-guide-fields">${renderManagedGuidedInput("system.activities", `${prefix}.number`, "Numero dadi", value.number ?? "", "number", { min: 0, step: 1 })}${renderManagedGuidedInput("system.activities", `${prefix}.denomination`, "Dado", value.denomination ?? "", "number", { min: 2, step: 2 })}${renderManagedGuidedInput("system.activities", `${prefix}.bonus`, "Bonus o formula", value.bonus ?? "", "text", { placeholder: "@mod oppure +4" })}${renderManagedGuidedInput("system.activities", `${prefix}.types`, "Tipi di danno", managedRawCollectionValues(value.types).join(", "), "list", { placeholder: "bludgeoning, force", wide: true })}${renderManagedGuidedToggle("system.activities", `${prefix}.custom.enabled`, "Formula personalizzata", value.custom?.enabled === true)}${renderManagedGuidedInput("system.activities", `${prefix}.custom.formula`, "Formula personalizzata", value.custom?.formula ?? "", "text", { placeholder: "4d10 + 7", wide: true })}</div></section>`;
    }

    function renderManagedActivityGeometryEditor(key, activity) {
        const input = (branch, field, label, type = "text", options = {}) => renderManagedGuidedInput("system.activities", `${key}.${branch}.${field}`, label, field.split(".").reduce((value, part) => value?.[part], activity[branch]) ?? "", type, options);
        const select = (branch, field, label, values) => renderManagedGuidedSelect("system.activities", `${key}.${branch}.${field}`, label, field.split(".").reduce((value, part) => value?.[part], activity[branch]) ?? "", values);
        const group = (branch, label, fields) => `<section class="managed-activity-section" data-managed-override-group><h5>${label}</h5>${renderManagedGuidedToggle("system.activities", `${key}.${branch}.override`, "Usa valori propri per questa attività", activity[branch]?.override === true)}<p class="managed-guide-note">Se disattivato, usa i valori dell'elemento.</p><fieldset class="managed-guide-fields" aria-label="${label}">${fields}</fieldset></section>`;
        return `<div class="managed-activity-geometry">${group("range", "Portata", input("range", "value", "Distanza") + select("range", "units", "Unità", [["ft", "Piedi"], ["m", "Metri"], ["self", "Sé stesso"], ["touch", "Contatto"], ["any", "Qualsiasi"]]))}${group("target", "Bersagli e area", input("target", "affects.count", "Numero bersagli") + select("target", "affects.type", "Bersaglio", [["", "Non specificato"], ["creature", "Creatura"], ["ally", "Alleato"], ["enemy", "Nemico"], ["object", "Oggetto"], ["self", "Sé stesso"]]) + select("target", "template.type", "Forma", [["", "Nessuna"], ["cone", "Cono"], ["radius", "Raggio"], ["sphere", "Sfera"], ["line", "Linea"], ["cube", "Cubo"], ["cylinder", "Cilindro"]]) + input("target", "template.size", "Dimensione") + input("target", "template.width", "Larghezza") + select("target", "template.units", "Unità area", [["ft", "Piedi"], ["m", "Metri"]]))}${group("duration", "Durata", input("duration", "value", "Durata") + select("duration", "units", "Unità", [["inst", "Istantanea"], ["turn", "Turni"], ["round", "Round"], ["minute", "Minuti"], ["hour", "Ore"], ["day", "Giorni"], ["perm", "Permanente"], ["spec", "Speciale"]]))}</div>`;
    }

    function renderManagedActivityConsumptionEditor(key, activity) {
        const targets = managedRawCollectionValues(activity.consumption?.targets);
        if (!targets.length) return "";
        const fields = targets.map((target, index) => `<div class="managed-guide-fields">${target.type === "attribute" ? renderManagedGuidedSelect("system.activities", `${key}.consumption.targets.${index}.target`, "Risorsa consumata", target.target, [["resources.legact.value", "Azioni leggendarie"], ["resources.legres.value", "Resistenze leggendarie"], ["attributes.hp.value", "Punti ferita"]]) : `<p>${escapeHtml(managedConsumptionLabel(target))}</p>`}${renderManagedGuidedInput("system.activities", `${key}.consumption.targets.${index}.value`, "Quantità o formula", target.value ?? "", "text")}</div>`).join("");
        return `<section class="managed-activity-section"><h5>Consumo delle risorse</h5>${fields}</section>`;
    }

    function renderManagedNpcRule(key, activity, entry, command) {
        if (currentDocument?.definition?.editor?.npcRules !== 1) return `<p class="managed-rule-note">Per i preset di condizioni e cura dai danni, aggiorna Khuzoe Automations e sincronizza questa scheda da Foundry.</p>`;
        if (!["attack", "save", "damage", "utility"].includes(activity.type)) return "";
        const path = "flags.khuzoe-automations.npcRules";
        const rules = getManagedItemDesiredValue(entry, command, path) || {version: 1, activities: {}};
        const rule = rules.activities?.[key] || {};
        const prefix = `activities.${key}`;
        const conditions = [["blinded", "Accecato"], ["charmed", "Affascinato"], ["deafened", "Assordato"], ["frightened", "Spaventato"], ["grappled", "Afferrato"], ["incapacitated", "Incapacitato"], ["invisible", "Invisibile"], ["paralyzed", "Paralizzato"], ["petrified", "Pietrificato"], ["poisoned", "Avvelenato"], ["prone", "Prono"], ["restrained", "Trattenuto"], ["stunned", "Stordito"], ["unconscious", "Privo di sensi"]];
        const trigger = activity.type === "save" ? "Ai bersagli che falliscono il tiro salvezza." : activity.type === "attack" ? "Ai bersagli colpiti dall'attacco." : "Ai bersagli dell'attività.";
        return `<section class="managed-activity-section managed-npc-rules"><h5><i class="fas fa-wand-magic-sparkles"></i> Effetti rapidi</h5><p class="managed-rule-note">${trigger} Foundry usa le normali impostazioni di applicazione effetti di Midi.</p><div class="managed-guide-fields">${activity.type !== "utility" ? renderManagedGuidedSelect(path, `${prefix}.healing`, "Cura chi usa l'abilità", rule.healing ?? 0, [[0, "Nessuna cura"], [0.5, "Metà dei danni inflitti"], [1, "Tutti i danni inflitti"]], "number") : ""}${renderManagedGuidedInput(path, `${prefix}.rounds`, "Durata condizioni in round (0 = finché rimosse)", rule.rounds ?? 1, "number", {min: 0, max: 100, step: 1})}${renderManagedGuidedSelect(path, `${prefix}.expiry`, "Scadenza delle condizioni", rule.expiry ?? "turnEnd", [["turnEnd", "Fine del turno"], ["turnStart", "Inizio del turno"]])}</div><div class="managed-condition-choices" data-managed-guided-list="${path}" data-managed-guided-key="${prefix}.conditions">${conditions.map(([id, name]) => `<label><input type="checkbox" value="${id}" ${(rule.conditions ?? []).includes(id) ? "checked" : ""}><span>${name}</span></label>`).join("")}</div><p class="managed-rule-note">La cura somma i danni dopo resistenze, immunità e riduzioni, poi arrotonda per difetto. Richiede l'applicazione automatica dei danni in Midi. Le condizioni rapide non includono prove ripetute o rimozioni speciali, come la fuga da una presa.</p></section>`;
    }

    function renderManagedActivitiesGuide(activities, entry, command = null) {
        const labels = { attack: "Tiro per colpire", save: "Tiro salvezza", damage: "Danno", heal: "Cura", utility: "Utilita", check: "Prova", summon: "Evocazione", enchant: "Incantamento" };
        const cards = Object.entries(activities).map(([key, activity], index) => {
            const value = activity && typeof activity === "object" ? activity : {};
            const title = value.name || labels[value.type] || `Attività ${index + 1}`;
            const hasAttack = value.type === "attack" || (value.attack && typeof value.attack === "object");
            const hasSave = value.type === "save" || (value.save && typeof value.save === "object");
            const damageParts = managedRawCollectionValues(value.damage?.parts);
            const hasBase = value.damage?.includeBase !== false && Boolean(summarizeManagedRawDamage(entry?.definition?.damage?.base, entry, value, "primary"));
            const commonFields = [
                renderManagedGuidedInput("system.activities", `${key}.name`, "Nome attività", value.name || "", "text", { placeholder: labels[value.type] || "Attività" }),
                renderManagedGuidedSelect("system.activities", `${key}.activation.type`, "Attivazione", value.activation?.type || "action", [["action", "Azione"], ["bonus", "Azione bonus"], ["reaction", "Reazione"], ["legendary", "Azione leggendaria"], ["lair", "Azione di tana"], ["special", "Speciale"], ["none", "Nessuna"]]),
                renderManagedGuidedInput("system.activities", `${key}.activation.value`, "Costo", value.activation?.value ?? 1, "number", { min: 0, step: 1 })
            ].join("");
            const attackFields = hasAttack ? `<section class="managed-activity-section"><h5><i class="fas fa-crosshairs"></i> Tiro per colpire</h5><div class="managed-guide-fields">${renderManagedGuidedSelect("system.activities", `${key}.attack.type.value`, "Tipo attacco", value.attack?.type?.value || "melee", [["melee", "Mischia"], ["ranged", "Distanza"]])}${renderManagedGuidedSelect("system.activities", `${key}.attack.ability`, "Caratteristica", value.attack?.ability || "", managedAbilityOptions("Automatica"))}${renderManagedGuidedInput("system.activities", `${key}.attack.bonus`, "Bonus aggiuntivo", value.attack?.bonus ?? "", "text", { placeholder: "+2 oppure 1d4" })}${renderManagedGuidedToggle("system.activities", `${key}.attack.flat`, "Bonus fisso", value.attack?.flat === true)}</div></section>` : "";
            const saveFields = hasSave ? `<section class="managed-activity-section"><h5><i class="fas fa-shield-halved"></i> Tiro salvezza</h5><div class="managed-guide-fields">${renderManagedGuidedSelect("system.activities", `${key}.save.ability`, "Caratteristica TS", value.save?.ability || value.save?.abilities || [], managedAbilityOptions("Nessuna"), "list")}${renderManagedGuidedInput("system.activities", `${key}.save.dc.formula`, "CD o formula", value.save?.dc?.formula ?? value.save?.dc?.value ?? "", "text", { placeholder: "16 oppure 8 + @prof + @mod" })}${renderManagedGuidedSelect("system.activities", `${key}.damage.onSave`, "Con TS riuscito", value.damage?.onSave || "none", [["none", "Nessun danno"], ["half", "Meta danno"], ["full", "Danno completo"]])}</div></section>` : "";
            const damageFields = damageParts.length || hasBase ? `<section class="managed-activity-section managed-activity-damage"><h5><i class="fas fa-burst"></i> Danni configurati</h5>${hasBase ? `<div class="managed-activity-base-damage">${renderManagedGuidedToggle("system.activities", `${key}.damage.includeBase`, "Includi il danno base dell'elemento", value.damage?.includeBase !== false)}</div>` : ""}<div class="managed-activity-damage-grid">${damageParts.map((part, partIndex) => renderManagedActivityDamagePart(key, part, partIndex, hasBase, entry, value)).join("")}</div></section>` : "";
            const healingFields = value.type === "heal" ? `<section class="managed-activity-section"><h5>Cura</h5>${renderManagedActivityDamagePart(key, value.healing || {}, 0, false, entry, value, true).replace("Tipi di danno", "Tipo di cura").replace("bludgeoning, force", "healing, temphp")}</section>` : "";
            const dcCalculation = hasSave ? `<div class="managed-guide-fields">${renderManagedGuidedSelect("system.activities", `${key}.save.dc.calculation`, "Calcolo della CD", value.save?.dc?.calculation || "", [["", "Formula fissa"], ["initial", "Automatico"], ["spellcasting", "Caratteristica magica"], ...managedAbilityOptions().filter(([ability]) => ability)])}</div>` : "";
            return `<section class="managed-activity-guide" data-managed-activity-key="${escapeAttr(key)}"><header><span><b>${index + 1}</b><strong>${escapeHtml(title)}</strong></span><small>${escapeHtml(labels[value.type] || value.type)}</small></header><div data-managed-draft-preview>${renderManagedActivityPreview(value, entry)}</div><div class="managed-guide-fields managed-activity-common">${commonFields}</div>${attackFields}${saveFields}${dcCalculation}${damageFields}${healingFields}${renderManagedNpcRule(key, value, entry, command)}${renderManagedActivityGeometryEditor(key, value)}${renderManagedActivityConsumptionEditor(key, value)}</section>`;
        }).join("");
        return `<details class="managed-activities-guide" open><summary><span><i class="fas fa-diagram-project"></i> Attività</span><b>${Object.keys(activities).length}</b><i class="fas fa-chevron-down"></i></summary><div>${cards}</div></details>`;
    }
    function renderManagedItemControl(entry, command, path, label, type) {
        const baseValue = getManagedItemBaseValue(entry, path);
        if (baseValue === undefined || baseValue === null) return "";
        const value = getManagedItemDesiredValue(entry, command, path);
        if (type === "boolean") return `<label class="managed-item-check"><input type="checkbox" data-managed-item-path="${escapeAttr(path)}" data-managed-item-type="boolean" ${value === true ? "checked" : ""}><span>${escapeHtml(label)}</span></label>`;
        return `<label><span>${escapeHtml(label)}</span><input type="${type}" ${type === "number" ? 'min="0" step="1"' : ""} value="${escapeAttr(value ?? "")}" data-managed-item-path="${escapeAttr(path)}" data-managed-item-type="${escapeAttr(type)}"></label>`;
    }

    function renderManagedItemJsonControl(entry, command, path, label) {
        if (path === "flags.khuzoe-automations.midiRollConfig" && currentDocument?.permissions?.canConfigureMidiRolls !== true) return "";
        const baseValue = getManagedItemBaseValue(entry, path);
        if (baseValue === undefined || baseValue === null) return "";
        const value = getManagedItemDesiredValue(entry, command, path);
        const guide = path === "flags.khuzoe-automations.midiRollConfig" ? renderManagedMidiRollConfig(entry, command) : "";
        return `${guide}<label class="managed-json-field"><span>${escapeHtml(label)}</span><textarea rows="7" spellcheck="false" data-managed-item-path="${escapeAttr(path)}" data-managed-item-type="json">${escapeHtml(JSON.stringify(value, null, 2))}</textarea></label>`;
    }

    function renderManagedMidiRollConfig(entry, command) {
        if (currentDocument?.permissions?.canConfigureMidiRolls !== true) return "";
        const path = "flags.khuzoe-automations.midiRollConfig";
        const rules = getManagedItemDesiredValue(entry, command, path) || {version: 1, activities: {}};
        const activities = getManagedItemDesiredValue(entry, command, "system.activities") || {};
        const cards = Object.entries(activities).filter(([, activity]) => ["attack", "save", "damage"].includes(activity.type)).map(([id, activity]) => {
            const rule = rules.activities?.[id] || {};
            const prefix = `activities.${id}`;
            return `<section class="managed-midi-roll-rule"><h5>${escapeHtml(activity.name || "Attività")}</h5>${renderManagedGuidedToggle(path, `${prefix}.enabled`, "Personalizza le probabilità", rule.enabled === true)}<div class="managed-guide-fields">${activity.type === "attack" ? renderManagedGuidedInput(path, `${prefix}.attackMaxChance`, "Forza un 20 naturale (%)", rule.attackMaxChance ?? "", "number", {min: 0, max: 100, step: .1, placeholder: "Normale"}) : ""}${renderManagedGuidedInput(path, `${prefix}.damageMaxChance`, "Forza il massimo sui dadi di danno (%)", rule.damageMaxChance ?? "", "number", {min: 0, max: 100, step: .1, placeholder: "Normale"})}</div></section>`;
        }).join("");
        return cards ? `<section class="managed-midi-roll-config"><header><strong>Probabilità dei tiri</strong><span>Solo admin</span></header><p>Ogni dado, compresi quelli del critico, ha la percentuale indicata di ricevere il risultato scelto. Per la quota restante può uscire qualsiasi faccia. Vuoto o 0% disattiva la regola. Il 20 naturale può causare un critico.</p>${cards}</section>` : "";
    }

    function renderManagedItemCreator(title) {
        const options = title === "Incantesimi"
            ? [["spell", "Incantesimo"]]
            : title === "Inventario"
                ? [["equipment", "Equipaggiamento"], ["weapon", "Arma"], ["consumable", "Consumabile"], ["tool", "Strumento"], ["loot", "Bottino"], ["container", "Contenitore"]]
                : [["feat", "Capacità"], ["weapon", "Attacco/arma"]];
        const linkedIds = new Set((Array.isArray(currentDocument?.definition?.items) ? currentDocument.definition.items : []).map((entry) => String(entry.campaignItemId || "")).filter(Boolean));
        const catalogPicker = title === "Inventario" && campaignItemCatalog.length ? `
            <section class="managed-catalog-picker">
                <div class="managed-catalog-picker-heading">
                    <span class="managed-catalog-picker-icon"><i class="fas fa-vault"></i></span>
                    <div><strong>Aggiungi dal catalogo della campagna</strong><small>La copia resterà collegata all'oggetto canonico, mantenendo quantità e utilizzi propri.</small></div>
                </div>
                <div class="managed-catalog-picker-controls">
                    <label><span>Oggetto</span><select data-managed-catalog-select><option value="">Scegli un oggetto...</option>${campaignItemCatalog.map((item) => { const id = String(item.id || ""); const owned = linkedIds.has(id); const meta = [item.type, item.rarity].filter(Boolean).join(" · "); return `<option value="${escapeAttr(id)}" ${owned ? "disabled" : ""}>${escapeHtml(item.name || id)}${meta ? ` — ${escapeHtml(meta)}` : ""}${owned ? " (già presente)" : ""}</option>`; }).join("")}</select></label>
                    <button type="button" class="button-gold-outline managed-primary-action" data-managed-catalog-add><i class="fas fa-plus"></i> Aggiungi</button>
                </div>
                <span class="managed-catalog-picker-result" data-managed-catalog-result></span>
            </section>` : "";
        const customCreator = `<details class="managed-create-editor" data-managed-item-create-form><summary><span><i class="fas fa-plus"></i> Crea elemento personalizzato</span><i class="fas fa-chevron-down"></i></summary><div class="managed-create-form"><div class="managed-item-fields"><label><span>Nome</span><input type="text" value="Nuovo elemento" data-managed-item-create-field="name"></label><label><span>Tipo</span><select data-managed-item-create-field="type">${options.map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}</select></label><label><span>Livello</span><input type="number" min="0" max="20" step="1" value="0" data-managed-item-create-field="level"></label><label class="managed-file-field" ${currentCanManageActor ? "" : "hidden"}><span>Icona</span><input type="file" accept="image/*" data-managed-item-create-field="icon"></label></div><label class="managed-item-description"><span>Descrizione</span><textarea rows="4" data-managed-item-create-field="description"></textarea></label><label class="managed-json-field"><span>Dati system iniziali</span><textarea rows="5" spellcheck="false" data-managed-item-create-field="system">{}</textarea></label><div class="managed-item-actions"><span data-managed-item-create-result></span><button type="button" class="button-gold-outline managed-primary-action" data-managed-item-create><i class="fas fa-plus"></i> Crea in Foundry</button></div></div></details>`;
        const canGenerate = currentDocument?.actorType === "npc" && currentDocument?.permissions?.isEditor === true && title !== "Inventario" && title !== "Incantesimi";
        const generatedPending = canGenerate ? (currentDocument.sync?.commands || []).filter(command => command.kind === "item.create" && command.document?.transferId?.startsWith("ai-ability-") && command.status !== "applied").map(command => `<div class="managed-ability-ai-pending" data-managed-ai-command="${escapeAttr(command.id)}"><strong>${escapeHtml(command.document.name)}</strong> · <span>${command.status === "pending" ? "In attesa di Foundry" : escapeHtml(command.error || "Sincronizzazione da verificare")}</span></div>`).join("") : "";
        return `${generatedPending}${catalogPicker}${customCreator}`;
    }

    function getManagedItemDesiredValue(entry, command, path) {
        const patch = Array.isArray(command?.patches) ? command.patches.find((candidate) => candidate.path === path) : null;
        return patch ? patch.value : getManagedItemBaseValue(entry, path);
    }

    function getManagedItemBaseValue(entry, path) {
        const definition = entry.definition || {};
        const state = entry.state || {};
        if (path === "flags.khuzoe-automations.midiRollConfig") return definition.flags?.["khuzoe-automations"]?.midiRollConfig ?? {version: 1, activities: {}};
        if (path === "name") return entry.name || "";
        if (path === "img") return definition.img || "";
        if (path === "system.description.value") return definition.description || "";
        if (path === "system.quantity") return state.quantity ?? definition.quantity;
        if (path === "system.equipped") return state.equipped ?? definition.equipped;
        if (path === "system.attuned") return state.attuned ?? definition.attuned;
        if (path === "system.preparation.prepared") return state.prepared ?? definition.preparation?.prepared;
        if (path === "system.uses.value") return state.uses?.value;
        if (path === "system.uses.spent") return state.uses?.spent;
        if (path === "system.uses.max") return state.uses?.max ?? definition.uses?.max;
        const keys = String(path || "").replace(/^system\./, "").split(".").filter(Boolean);
        return keys.reduce((value, key) => value?.[key], definition);
    }
    function renderAdmin(actor) {
        return `<section id="managed-appearance" class="managed-panel managed-panel--admin" data-managed-admin>
            <header class="managed-panel-heading"><div><span class="managed-panel-eyebrow">Sito e Foundry</span><h2><i class="fas fa-sliders"></i> Aspetto condiviso</h2></div>
              ${actor.actorType === "npc" && actor.permissions?.isEditor ? '<button type="button" class="managed-command-secondary" data-managed-poses><i class="fas fa-wand-magic-sparkles" aria-hidden="true"></i> Genera pose idle e hover</button>' : ""}</header>
            <div class="managed-media-strip" aria-label="Immagini del personaggio">
                ${renderBaseMediaCircleEditor("avatar", actor.media?.avatar)}
                ${renderBaseMediaCircleEditor("token", actor.media?.token)}
                ${renderSiteCircleEditor("idle", actor.media?.idle, actor.media?.token || actor.media?.avatar)}
                ${renderSiteCircleEditor("hover", actor.media?.hover, actor.media?.idle || actor.media?.token || actor.media?.avatar)}
                <fieldset class="managed-slot-editor managed-card-slot" data-managed-media-drop="card">
                    <legend><i class="fas fa-id-card" aria-hidden="true"></i> Card Foundry</legend>
                    ${actor.media?.card?.path ? renderImage(actor.media.card.path, `Card di ${actor.name}`) : '<div class="managed-slot-placeholder"><span>Nessuna card</span></div>'}
                    <label class="managed-file-field"><span>Trascina qui o scegli la card</span><input type="file" accept="image/*" data-managed-file="card"></label>
                    ${actor.media?.card?.path ? '<label class="managed-remove-field"><input type="checkbox" data-managed-remove="card"><span>Rimuovi card</span></label>' : ""}
                </fieldset>
            </div>
        </section>`;
    }

    function renderManagedFrameCircleImageAttributes(descriptor, target = "") {
        const circle = normalizeManagedFrameCircle(descriptor);
        if (!circle) return "";
        return ` data-frame-circle="1" data-frame-circle-x="${circle.x}" data-frame-circle-y="${circle.y}" data-frame-circle-radius="${circle.radius}"${target ? ` data-frame-circle-target="${escapeAttr(target)}"` : ""}`;
    }

    function renderManagedFrameCircleControls(slot, descriptor) {
        const presentation = descriptor?.presentation || {};
        const circle = normalizeManagedFrameCircle(descriptor);
        const enabled = circle ? "1" : "0";
        return `
            <input type="hidden" value="${Number(presentation.x ?? 50)}" data-managed-adjust="${slot}:x">
            <input type="hidden" value="${Number(presentation.y ?? 50)}" data-managed-adjust="${slot}:y">
            <input type="hidden" value="${Number(presentation.scale ?? 1)}" data-managed-adjust="${slot}:scale">
            <input type="hidden" value="${enabled}" data-managed-frame-circle-enabled="${slot}">
            <input type="hidden" value="${circle?.x ?? .5}" data-managed-frame-circle="${slot}:x">
            <input type="hidden" value="${circle?.y ?? .5}" data-managed-frame-circle="${slot}:y">
            <input type="hidden" value="${circle?.radius ?? .42}" data-managed-frame-circle="${slot}:radius">
            <div class="managed-frame-circle-action">
                <button type="button" data-managed-frame-circle-open="${slot}" ${descriptor?.path ? "" : "disabled"}><i class="fas fa-circle-dot"></i><span>${circle ? "Modifica cerchio" : "Imposta cerchio"}</span></button>
                <small data-managed-frame-circle-state="${slot}" class="${circle ? "is-ready" : ""}">${circle ? "Condiviso" : "Non impostato"}</small>
            </div>`;
    }

    function renderBaseMediaCircleEditor(slot, descriptor) {
        const avatar = slot === "avatar";
        const label = avatar ? "Avatar" : "Token base";
        if (avatar) {
            return renderBaseMediaEditor(slot, descriptor);
        }
        const presentation = descriptor?.presentation || {};
        const path = descriptor?.path || "";
        return `<fieldset class="managed-base-media managed-base-media--${slot}" data-managed-media-drop="${slot}"><legend><i class="fas fa-chess-pawn"></i> ${label}</legend><div class="managed-slot-list-preview ${path ? "has-preview" : "is-empty"}"><div class="managed-slot-list-preview-frame is-idle" data-frame-circle-host><img ${path ? `src="${escapeAttr(resolveMedia(path))}"` : ""} alt="Anteprima ${label}" data-managed-list-adjust-image="${slot}"${renderManagedFrameCircleImageAttributes(descriptor)} style="${renderManagedListAdjustStyle(presentation)}"></div><span>Anteprima</span></div><label class="managed-file-field"><span>Trascina qui o scegli</span><input type="file" accept="image/*" data-managed-file="${slot}"></label>${renderManagedFrameCircleControls(slot, descriptor)}</fieldset>`;
    }

    function renderSiteCircleEditor(slot, descriptor, fallbackDescriptor = null) {
        const presentation = descriptor?.presentation || {};
        const label = slot === "idle" ? "Idle" : "Hover";
        const previewDescriptor = descriptor?.path ? descriptor : fallbackDescriptor;
        const previewPresentation = previewDescriptor?.presentation || presentation;
        const previewPath = previewDescriptor?.path || "";
        const previewClass = slot === "idle" ? "is-idle" : "is-hover";
        return `<fieldset class="managed-slot-editor ${descriptor ? "has-image" : ""}" data-managed-slot="${slot}" data-managed-media-drop="${slot}"><legend><i class="fas ${slot === "idle" ? "fa-person" : "fa-hand-pointer"}"></i> ${label}</legend><div class="managed-slot-list-preview ${previewPath ? "has-preview" : "is-empty"}"><div class="managed-slot-list-preview-frame ${previewClass}" data-frame-circle-host><img ${previewPath ? `src="${escapeAttr(resolveMedia(previewPath))}"` : ""} alt="Anteprima ${label}" data-managed-list-adjust-image="${slot}"${renderManagedFrameCircleImageAttributes(previewDescriptor)} style="${renderManagedListAdjustStyle(previewPresentation)}"></div><span>Anteprima</span></div><label class="managed-file-field"><span>Trascina qui o scegli</span><input type="file" accept="image/*" data-managed-file="${slot}"></label>${renderManagedFrameCircleControls(slot, descriptor)}${descriptor ? `<label class="managed-remove-field"><input type="checkbox" data-managed-remove="${slot}"><span>Rimuovi ${label}</span></label>` : ""}</fieldset>`;
    }
    function renderBaseMediaEditor(slot, descriptor) {
        const avatar = slot === "avatar";
        const label = avatar ? "Avatar" : "Token base";
        const help = avatar ? "Immagine grande del personaggio" : "Immagine usata sulla mappa";
        if (!avatar) {
            const presentation = descriptor?.presentation || {};
            const path = descriptor?.path || "";
            return `<fieldset class="managed-base-media managed-base-media--${slot}" data-managed-media-drop="${slot}"><legend><i class="fas fa-chess-pawn"></i> ${label}</legend><div class="managed-slot-list-preview ${path ? "has-preview" : "is-empty"}"><div class="managed-slot-list-preview-frame is-idle"><img ${path ? `src="${escapeAttr(resolveMedia(path))}"` : ""} alt="Anteprima lista ${label}" data-managed-list-adjust-image="${slot}" style="${renderManagedListAdjustStyle(presentation)}"></div><span>Lista NPC</span></div><label class="managed-file-field"><span>Trascina qui o scegli</span><input type="file" accept="image/*" data-managed-file="${slot}"></label><div class="managed-adjust-heading"><i class="fas fa-sliders"></i> Regola nella lista</div><div class="managed-adjust-grid"><label><span>X</span><input type="number" min="0" max="100" step="1" value="${Number(presentation.x ?? 50)}" data-managed-adjust="${slot}:x"></label><label><span>Y</span><input type="number" min="0" max="100" step="1" value="${Number(presentation.y ?? 50)}" data-managed-adjust="${slot}:y"></label><label><span>Scala</span><input type="number" min="0.5" max="3" step="0.05" value="${Number(presentation.scale ?? 1)}" data-managed-adjust="${slot}:scale"></label></div></fieldset>`;
        }
        return `<fieldset class="managed-base-media managed-base-media--${slot}" data-managed-media-drop="${slot}"><legend><i class="fas ${avatar ? "fa-image-portrait" : "fa-chess-pawn"}"></i> ${label}</legend><div class="managed-base-media-preview">${descriptor?.path ? renderImage(descriptor.path, label) : `<div class="managed-slot-placeholder"><i class="fas fa-image"></i><span>Nessuna immagine</span></div>`}<span>${escapeHtml(help)}</span></div><label class="managed-file-field"><span>Trascina qui o scegli</span><input type="file" accept="image/*" data-managed-file="${slot}"></label></fieldset>`;
    }

    async function openManagedAbilityAiEdit(root,item) {
        if (managedSaveInProgress || hasManagedUnsavedChanges(root)) { window.alert("Salva o annulla prima le modifiche alla scheda, poi descrivi la modifica all’AI."); return; }
        if(!window.CriptaAbilityGenerator){window.alert("Ricarica la pagina per aprire la modifica con AI.");return;}
        try{await window.CriptaAbilityGenerator.open({actor:currentDocument,token:getToken(),targetItem:item,
            editorAdapters:{descriptionHtml:buildManagedDescriptionEditorHtml,descriptionValue:serializeManagedDescriptionEditor,resolveMedia},
            onQueued:command=>{rememberManagedCommand(command,old=>old.id===command.id);renderManagedActor(root,currentDocument,currentCanEdit,managedEditMode,currentCanManageActor);}});
        }catch(error){window.alert(error.message||"Impossibile aprire la modifica con AI.");}
    }
    function setupManagedAbilityGenerator(root) {
        if (!root._managedDiscardBound) {
            root._managedDiscardBound = true;
            root.addEventListener('click', async event => {
                const button = event.target.closest('[data-managed-command-discard]');
                if (!button || button.disabled) return;
                const id = button.dataset.managedCommandDiscard;
                button.disabled = true;
                try {
                    await postManagedActorCommand({kind:'command.discard',commandId:id},getToken());
                    window.CriptaApp.api.clearCache?.();
                    currentDocument.sync = {...currentDocument.sync,commands:(currentDocument.sync?.commands || []).filter(command=>command.id!==id)};
                    refreshManagedCommandIndicators(root);
                    await root._managedCompleteEditor?.refresh?.();
                } catch (error) { window.alert(error.message || 'Impossibile scartare la richiesta.'); }
                finally { button.disabled = false; }
            });
        }
        root.querySelectorAll('[data-managed-ai-tools]').forEach(button => button.addEventListener('click', () => openManagedAiTools(root)));
        root.querySelector('[data-managed-poses]')?.addEventListener('click', () => runManagedAiTool(root, 'poses').catch(error => window.alert(error.message)));
        const pendingSheet = currentDocument.sync?.commands?.some(command => command.nativeSheetVersion && command.status === 'pending');
        root.querySelectorAll('[data-managed-ai-edit]').forEach(button => {
            if (pendingSheet) { button.disabled = true; button.title = 'Attendi il completamento della modifica completa in Foundry.'; }
            button.addEventListener('click', () => {
                const item = currentDocument.definition?.items?.find(item => item.itemId === button.dataset.managedAiEdit);
                if (item) openManagedAbilityAiEdit(root, { id: item.itemId, name: item.name });
            });
        });
    }

    async function openManagedDossierAi(root, illustrateId) {
        if (!currentCanEdit || !currentProfilePermissions.canEdit || !currentProfile || managedSaveInProgress) throw new Error('Il dossier non è disponibile per la modifica.');
        const actor = currentDocument;
        const {openDossierWriter} = await import('../shared/dossier-writer.mjs?v=20261221-long-notes');
        if (currentDocument !== actor || !root.isConnected) throw new Error('La scheda è cambiata.');
        if (!managedEditMode) await toggleManagedEditMode(root,true);
        const profile = collectManagedProfileFromRoot(root);
        const files = new Map(managedProfileFiles);
        const owner = formGroup?.owner || actor;
        function draftForApply() {
            if (!root.isConnected || currentDocument !== actor || !managedEditMode || !currentProfilePermissions.canEdit || managedSaveInProgress) throw new Error('Riapri la proposta dal dossier da modificare.');
            const latest = collectManagedProfileFromRoot(root);
            if (latest.worldId !== profile.worldId || latest.actorId !== profile.actorId || latest.revision !== profile.revision) throw new Error('Il dossier è cambiato. Riapri la proposta.');
            return latest;
        }
        function verifyChapter(latest, id, withImage) {
            const original = profile.blocks.find(block => block.id === id);
            const current = latest.blocks.find(block => block.id === id);
            if (!current || JSON.stringify(current) !== JSON.stringify(original) || (withImage && files.get(id) !== managedProfileFiles.get(id))) {
                throw new Error('Il capitolo è cambiato. Riapri la proposta prima di applicarla.');
            }
        }
        function showDraft(first) {
            if (first) managedProfileOpenBlockId = first;
            managedProfileDirty = true;
            root.dataset.managedDirty = 'true';
            rerenderManagedProfileSection(root);
            if (first) root.querySelector('[data-managed-profile-block-id="' + CSS.escape(first) + '"]')?.scrollIntoView({block:'center'});
        }
        openDossierWriter({profile, pendingImages:files, pendingDecoration:managedDecorationFiles, illustrateId,
            hasAvatar:Boolean(getManagedDossierOwnerMedia(profile)?.avatar?.path), avatarName:owner.name, isEditor:currentProfilePermissions.isEditor,
            campaign:window.CriptaApp.campaigns.currentId(), token:getToken(), renderChapter:renderManagedProfileViewBlock,
            applyDecoration(slot, file) {
                currentProfile = draftForApply();
                managedDecorationFiles.set(slot, file);
                showDraft();
            },
            applyImage(id, file) {
                const latest = draftForApply();
                verifyChapter(latest, id, true);
                currentProfile = latest;
                stageManagedProfileFile(id, file);
                showDraft(id);
            },
            applyDossier(blocks) {
                const latest = draftForApply();
                if (JSON.stringify(latest.blocks) !== JSON.stringify(profile.blocks) ||
                    latest.blocks.some(block => files.get(block.id) !== managedProfileFiles.get(block.id))) {
                    throw new Error('I capitoli sono cambiati. Prepara una nuova proposta dal dossier aggiornato.');
                }
                const used = new Set(latest.blocks.map(block => block.id));
                const next = blocks.map(block => {
                    if (block.id) return block;
                    const id = uniqueManagedProfileBlockId('capitolo', used);
                    used.add(id);
                    return normalizeManagedProfileBlockClient({...block, id, icon:getManagedProfileBlockTypeMeta(block.type).blockIcon});
                });
                currentProfile = {...latest, blocks:next};
                showDraft(next[0].id);
            },
            apply(rows) {
                const latest = draftForApply();
                if (latest.blocks.length + rows.filter(row => !row.id).length > 64) throw new Error('Il dossier può contenere al massimo 64 capitoli.');
                for (const row of rows.filter(row => row.id)) verifyChapter(latest, row.id, Boolean(row.image));
                currentProfile = latest;
                let first;
                for (const row of rows) {
                    let block = currentProfile.blocks.find(entry => entry.id === row.id);
                    if (!block) {
                        const type = row.audience === 'dm' ? 'secret_dossier' : row.image ? 'image_box' : 'lore';
                        block = normalizeManagedProfileBlockClient({id:uniqueManagedProfileBlockId('capitolo'),type,visibility:row.audience});
                        currentProfile.blocks.push(block);
                    }
                    block.title = row.title;
                    block.text = row.text;
                    if (row.image) {
                        if (block.type === 'lore') block.type = 'image_box';
                        stageManagedProfileFile(block.id, row.image);
                    }
                    first ||= block.id;
                }
                showDraft(first);
            }
        });
    }

    function openManagedAiTools(root) {
        if (!window.CriptaNpcAiTools) { window.alert('Ricarica la pagina per aprire gli strumenti AI.'); return; }
        const actor = currentDocument;
        window.CriptaNpcAiTools.open({ actor,
            canWriteDossier: Boolean(currentProfile && currentProfilePermissions.canEdit),
            unsaved: hasManagedUnsavedChanges(root), saving: managedSaveInProgress,
            blockedItemIds: (actor.definition?.items || []).filter(item => findManagedItemCommand(item)?.status === 'pending').map(item => item.itemId),
            onAction: (action, item) => {
                if (!root.isConnected || currentDocument?.actorId !== actor.actorId || currentDocument?.worldId !== actor.worldId) throw new Error('La scheda è cambiata. Riapri gli strumenti AI.');
                return runManagedAiTool(root, action, item);
            }
        });
    }

    async function runManagedAiTool(root, action, item) {
        const actor = currentDocument;
        if (action === 'dossier') return openManagedDossierAi(root);
        if (!window.CriptaNpcAiTools?.toolsFor(actor).some(group => group.tools.some(tool => tool.id === action))) throw new Error('Questo strumento AI è riservato ai gestori della campagna o al proprietario del personaggio.');
        if (managedSaveInProgress || hasManagedUnsavedChanges(root)) throw new Error('Salva o annulla prima le modifiche alla scheda.');
        if (!['avatar', 'token', 'card', 'poses', 'drop'].includes(action) && actor.sync?.commands?.some(command => command.nativeSheetVersion && command.status === 'pending')) throw new Error('Attendi il completamento della modifica completa in Foundry.');
        const adapters = { descriptionHtml: buildManagedDescriptionEditorHtml, descriptionValue: serializeManagedDescriptionEditor, resolveMedia };
        const onQueued = command => {
            rememberManagedCommand(command, old => old.id === command.id);
            renderManagedActor(root, currentDocument, currentCanEdit, managedEditMode, currentCanManageActor);
        };
        if (action === 'edit-ability') {
            const target = actor.definition?.items?.find(entry => entry.itemId === item?.id);
            if (!target) throw new Error('Capacità non più disponibile. Riapri la scheda.');
            if (findManagedItemCommand(target)?.status === 'pending') throw new Error('Questa capacità ha modifiche in attesa di Foundry.');
            return openManagedAbilityAiEdit(root, { id: target.itemId, name: target.name });
        }
        if (action === 'sheet') {
            if (!window.CriptaNpcSheetAi) throw new Error('Ricarica la pagina per aprire la modifica della scheda.');
            return window.CriptaNpcSheetAi.open({ actor, token: getToken(), editorAdapters: adapters, onQueued });
        }
        if (action === 'create-ability' || action === 'suggestions') {
            if (!window.CriptaAbilityGenerator) throw new Error('Ricarica la pagina per aprire il generatore.');
            const openGenerator = initialDetails => window.CriptaAbilityGenerator.open({ actor, token: getToken(), initialDetails, editorAdapters: adapters, onQueued });
            if (action === 'create-ability') return openGenerator('');
            if (!window.CriptaNpcSuggestions) throw new Error('Ricarica la pagina per aprire i suggerimenti.');
            return window.CriptaNpcSuggestions.open({ actor, token: getToken(), referenceUrl: actor.media?.avatar?.path ? resolveMedia(actor.media.avatar.path) : '', onDevelop: openGenerator });
        }
        if (action === 'icons' || action === 'translate-abilities') {
            const tool = action === 'icons' ? window.CriptaAbilityIcons : window.CriptaAbilityTranslations;
            if (!tool) throw new Error('Ricarica la pagina per aprire questo strumento.');
            return tool.open({ actor, token: getToken(), onQueued: command => {
                if (command) rememberManagedCommand(command, old => old.id === command.id);
                refreshManagedCommandIndicators(root);
                managedCommandPollAttempts = 0; scheduleManagedCommandRefresh(root);
            } });
        }
        if (action === 'drop') {
            if (!window.CriptaDropGenerator) throw new Error('Ricarica la pagina per aprire il generatore di bottino.');
            return window.CriptaDropGenerator.open({ actor, token: getToken(), onQueued: commands => {
                if (!root.isConnected || currentDocument?.actorId !== actor.actorId || currentDocument.worldId !== actor.worldId) return;
                for (const command of commands) rememberManagedCommand(command, old => old.id === command.id || (old.kind === command.kind && old.target?.transferId === command.target?.transferId));
                if (hasManagedUnsavedChanges(root)) return;
                renderManagedActor(root, currentDocument, currentCanEdit, managedEditMode, currentCanManageActor);
                const inventory = root.querySelector('#managed-inventory');
                if (inventory) inventory.open = true;
            } });
        }
        if (action === 'card') {
            return window.CriptaActorCard.open({actor, token:getToken(), resolveMedia, onApplied: () => {
                window.CriptaApp.api.clearCache?.();
                if (root.isConnected && currentDocument?.actorId === actor.actorId && currentDocument.worldId === actor.worldId) window.location.reload();
            }});
        }
        if (action === 'poses') {
            return window.CriptaNpcPoses.open({actor, token:getToken(), resolveMedia, onApplied: () => {
                window.CriptaApp.api.clearCache?.();
                if (root.isConnected && currentDocument?.actorId === actor.actorId && currentDocument.worldId === actor.worldId) window.location.reload();
            }});
        }
        if (action === 'avatar' || action === 'token') {
            if (!actor.media?.avatar?.path) throw new Error('Carica e salva prima un avatar da usare come riferimento.');
            const generator = action === 'token' ? window.CriptaTokenGenerator : window.CriptaAvatarGenerator;
            if (!generator) throw new Error(`Ricarica la pagina per aprire il generatore ${action}.`);
            return generator.open({ actor, token: getToken(), referenceUrl: resolveMedia(actor.media.avatar.path),
                onApplied: async payload => {
                    const descriptor = payload[action], historyKey = `${action}History`, previous = currentDocument.media?.[action];
                    const history = Array.isArray(currentDocument.site?.[historyKey]) ? [...currentDocument.site[historyKey]] : [];
                    if (previous?.path && !history.some(entry => entry.path === previous.path)) history.push(previous);
                    currentDocument = { ...currentDocument, revision: payload.revision, media: { ...currentDocument.media, [action]: descriptor }, site: { ...currentDocument.site, [historyKey]: history } };
                    if (currentProfile && action === 'avatar' && (!formGroup || currentProfile.actorId === currentDocument.actorId && currentProfile.worldId === currentDocument.worldId)) currentProfile.media = { ...currentProfile.media, avatar: descriptor };
                    window.CriptaApp.api.clearCache?.();
                    renderManagedActor(root, currentDocument, currentCanEdit, managedEditMode, currentCanManageActor);
                }
            });
        }
        throw new Error('Strumento AI non disponibile.');
    }

    function canGenerateManagedDrops(actor) {
        return actor?.actorType === 'npc' && actor.permissions?.isEditor === true;
    }

    function renderSiteSlotEditor(slot, descriptor, fallbackDescriptor = null) {
        const presentation = descriptor?.presentation || {};
        const label = slot === "idle" ? "Idle" : "Hover";
        const previewDescriptor = descriptor?.path ? descriptor : fallbackDescriptor;
        const previewPath = previewDescriptor?.path || "";
        const previewClass = slot === "idle" ? "is-idle" : "is-hover";
        return `<fieldset class="managed-slot-editor ${descriptor ? "has-image" : ""}" data-managed-slot="${slot}" data-managed-media-drop="${slot}"><legend><i class="fas ${slot === "idle" ? "fa-person" : "fa-hand-pointer"}"></i> ${label}</legend><div class="managed-slot-list-preview ${previewPath ? "has-preview" : "is-empty"}"><div class="managed-slot-list-preview-frame ${previewClass}"><img ${previewPath ? `src="${escapeAttr(resolveMedia(previewPath))}"` : ""} alt="Anteprima lista ${label}" data-managed-list-adjust-image="${slot}" style="${renderManagedListAdjustStyle(presentation)}"></div><span>Lista NPC</span></div><label class="managed-file-field"><span>Trascina qui o scegli</span><input type="file" accept="image/*" data-managed-file="${slot}"></label><div class="managed-adjust-heading"><i class="fas fa-sliders"></i> Regola nella lista</div><div class="managed-adjust-grid"><label><span>X</span><input type="number" min="0" max="100" step="1" value="${Number(presentation.x ?? 50)}" data-managed-adjust="${slot}:x"></label><label><span>Y</span><input type="number" min="0" max="100" step="1" value="${Number(presentation.y ?? 50)}" data-managed-adjust="${slot}:y"></label><label><span>Scala</span><input type="number" min="0.5" max="3" step="0.05" value="${Number(presentation.scale ?? 1)}" data-managed-adjust="${slot}:scale"></label></div>${descriptor ? `<label class="managed-remove-field"><input type="checkbox" data-managed-remove="${slot}"><span>Rimuovi ${label}</span></label>` : ""}</fieldset>`;
    }

    function renderManagedListAdjustStyle(presentation = {}) {
        const finiteOr = (value, fallback) => Number.isFinite(Number(value)) ? Number(value) : fallback;
        const x = Math.min(100, Math.max(0, finiteOr(presentation.x, 50)));
        const y = Math.min(100, Math.max(0, finiteOr(presentation.y, 50)));
        const scale = Math.min(3, Math.max(.5, finiteOr(presentation.scale, 1)));
        return `--managed-list-x:${Math.round((x - 50) * 2)}px;--managed-list-y:${Math.round((y - 50) * 2)}px;--managed-list-scale:${scale};`;
    }

    function setupManagedListAdjustPreviews(root) {
        root.querySelectorAll("[data-managed-adjust]").forEach((control) => {
            const parts = String(control.dataset.managedAdjust || "").split(":");
            const slot = parts[0];
            if (!["token", "idle", "hover"].includes(slot)) return;
            const sync = () => {
                const image = root.querySelector(`[data-managed-list-adjust-image="${slot}"]`);
                if (!image) return;
                image.setAttribute("style", renderManagedListAdjustStyle({
                    x: readAdjust(root, slot, "x", 50),
                    y: readAdjust(root, slot, "y", 50),
                    scale: readAdjust(root, slot, "scale", 1)
                }));
            };
            control.addEventListener("input", sync);
            control.addEventListener("change", sync);
            sync();
        });
    }

    function renderManagedFrameCircleDialog() {
        return `<div class="managed-frame-circle-dialog" data-managed-frame-circle-dialog hidden role="dialog" aria-modal="true" aria-labelledby="managed-frame-circle-title">
            <button type="button" class="managed-frame-circle-backdrop" data-managed-frame-circle-close aria-label="Chiudi"></button>
            <section class="managed-frame-circle-shell">
                <header><span><small>Inquadratura condivisa</small><strong id="managed-frame-circle-title" data-managed-frame-circle-title>Regola cerchio</strong></span><button type="button" data-managed-frame-circle-close aria-label="Chiudi"><i class="fas fa-xmark"></i></button></header>
                <div class="managed-frame-circle-body">
                    <div class="managed-frame-circle-stage" data-managed-frame-circle-stage>
                        <img data-managed-frame-circle-source src="" alt="">
                        <span class="managed-frame-circle-overlay" data-managed-frame-circle-overlay tabindex="0" role="application" aria-label="Trascina il cerchio; usa il bordo per cambiarne il raggio"><i></i></span>
                    </div>
                    <aside>
                        <div class="managed-frame-circle-preview" data-frame-circle-host><img data-managed-frame-circle-preview src="" alt="Anteprima"></div>
                        <output data-managed-frame-circle-output>Centro 50% - Raggio 42%</output>
                        <label><span>Raggio</span><input type="range" min="0.03" max="0.5" step="0.005" value="0.42" data-managed-frame-circle-radius></label>
                        <div class="managed-frame-circle-tools">
                            <button type="button" data-managed-frame-circle-smaller aria-label="Riduci cerchio"><i class="fas fa-minus"></i></button>
                            <button type="button" data-managed-frame-circle-reset>Centra</button>
                            <button type="button" data-managed-frame-circle-larger aria-label="Ingrandisci cerchio"><i class="fas fa-plus"></i></button>
                        </div>
                    </aside>
                </div>
                <footer><span>Trascina il cerchio. Afferra il punto sul bordo per ridimensionarlo.</span><div><button type="button" data-managed-frame-circle-close>Annulla</button><button type="button" class="managed-frame-circle-apply" data-managed-frame-circle-apply><i class="fas fa-check"></i> Applica</button></div></footer>
            </section>
        </div>`;
    }

    function readManagedFrameCircle(root, slot) {
        if (root.querySelector(`[data-managed-frame-circle-enabled="${slot}"]`)?.value !== "1") return null;
        return window.CriptaImageAdjust?.normalizeFrameCircle?.({
            x: root.querySelector(`[data-managed-frame-circle="${slot}:x"]`)?.value,
            y: root.querySelector(`[data-managed-frame-circle="${slot}:y"]`)?.value,
            radius: root.querySelector(`[data-managed-frame-circle="${slot}:radius"]`)?.value
        }) || null;
    }

    function managedFrameCirclesEqual(left, right) {
        const a = window.CriptaImageAdjust?.normalizeFrameCircle?.(left);
        const b = window.CriptaImageAdjust?.normalizeFrameCircle?.(right);
        if (!a || !b) return a === b;
        return ["x", "y", "radius"].every((key) => Math.abs(a[key] - b[key]) < .000001);
    }

    function setupManagedFrameCircleEditor(root) {
        const dialog = root.querySelector("[data-managed-frame-circle-dialog]");
        if (!dialog) return;
        document.body.appendChild(dialog);
        const stage = dialog.querySelector("[data-managed-frame-circle-stage]");
        const source = dialog.querySelector("[data-managed-frame-circle-source]");
        const overlay = dialog.querySelector("[data-managed-frame-circle-overlay]");
        const preview = dialog.querySelector("[data-managed-frame-circle-preview]");
        const radius = dialog.querySelector("[data-managed-frame-circle-radius]");
        const output = dialog.querySelector("[data-managed-frame-circle-output]");
        const title = dialog.querySelector("[data-managed-frame-circle-title]");
        let state = null;
        let pointer = null;
        let previousFocus = null;

        const constrain = (circle) => {
            if (!source.naturalWidth || !source.naturalHeight) return circle;
            const minDimension = Math.min(source.naturalWidth, source.naturalHeight);
            let next = window.CriptaImageAdjust.normalizeFrameCircle(circle) || { x: .5, y: .5, radius: .42 };
            const horizontal = next.radius * minDimension / source.naturalWidth;
            const vertical = next.radius * minDimension / source.naturalHeight;
            next.x = Math.max(horizontal, Math.min(1 - horizontal, next.x));
            next.y = Math.max(vertical, Math.min(1 - vertical, next.y));
            return next;
        };

        const constrainRadius = (circle) => {
            if (!source.naturalWidth || !source.naturalHeight) return circle;
            const minDimension = Math.min(source.naturalWidth, source.naturalHeight);
            let next = window.CriptaImageAdjust.normalizeFrameCircle(circle) || { x: .5, y: .5, radius: .42 };
            const maxRadius = Math.min(
                next.x * source.naturalWidth,
                (1 - next.x) * source.naturalWidth,
                next.y * source.naturalHeight,
                (1 - next.y) * source.naturalHeight
            ) / minDimension;
            next.radius = Math.max(.03, Math.min(next.radius, maxRadius, .5));
            return next;
        };

        const imageRect = () => {
            const stageRect = stage.getBoundingClientRect();
            const sourceRect = source.getBoundingClientRect();
            if (!sourceRect.width || !sourceRect.height || !source.naturalWidth || !source.naturalHeight) return null;
            const stageStyle = getComputedStyle(stage);
            const originLeft = stageRect.left + (parseFloat(stageStyle.borderLeftWidth) || 0);
            const originTop = stageRect.top + (parseFloat(stageStyle.borderTopWidth) || 0);
            const scale = Math.min(sourceRect.width / source.naturalWidth, sourceRect.height / source.naturalHeight);
            const width = source.naturalWidth * scale;
            const height = source.naturalHeight * scale;
            return { left: sourceRect.left - originLeft + (sourceRect.width - width) / 2, top: sourceRect.top - originTop + (sourceRect.height - height) / 2, width, height, scale };
        };

        const paint = () => {
            if (!state) return;
            state.circle = constrain(state.circle);
            const rect = imageRect();
            if (!rect) return;
            const naturalMin = Math.min(source.naturalWidth, source.naturalHeight);
            const radiusPixels = state.circle.radius * naturalMin * rect.scale;
            const centerX = rect.left + state.circle.x * rect.width;
            const centerY = rect.top + state.circle.y * rect.height;
            overlay.style.width = `${radiusPixels * 2}px`;
            overlay.style.height = `${radiusPixels * 2}px`;
            overlay.style.left = `${centerX - radiusPixels}px`;
            overlay.style.top = `${centerY - radiusPixels}px`;
            radius.value = String(state.circle.radius);
            output.textContent = `Centro ${Math.round(state.circle.x * 100)}%, ${Math.round(state.circle.y * 100)}% - Raggio ${Math.round(state.circle.radius * 100)}%`;
            preview.src = source.src;
            window.CriptaImageAdjust.setFrameCircleDataset(preview, state.circle);
            requestAnimationFrame(() => window.CriptaImageAdjust.applyFrameCircleLayout(preview));
        };

        const pointToCircle = (event) => {
            const stageRect = stage.getBoundingClientRect();
            const stageStyle = getComputedStyle(stage);
            const originLeft = stageRect.left + (parseFloat(stageStyle.borderLeftWidth) || 0);
            const originTop = stageRect.top + (parseFloat(stageStyle.borderTopWidth) || 0);
            const rect = imageRect();
            if (!rect) return null;
            return {
                x: (event.clientX - originLeft - rect.left) / rect.width,
                y: (event.clientY - originTop - rect.top) / rect.height,
                rect,
                originLeft,
                originTop
            };
        };

        const beginPointer = (event, mode) => {
            if (!state || event.button > 0) return;
            event.preventDefault();
            event.stopPropagation();
            pointer = { id: event.pointerId, mode };
            stage.setPointerCapture?.(event.pointerId);
            if (mode === "drag") {
                const point = pointToCircle(event);
                if (point) state.circle = constrain({ ...state.circle, x: point.x, y: point.y });
                paint();
            }
        };

        overlay.addEventListener("pointerdown", (event) => beginPointer(event, event.target.closest("i") ? "resize" : "drag"));
        stage.addEventListener("pointerdown", (event) => {
            if (event.target.closest("[data-managed-frame-circle-overlay]")) return;
            beginPointer(event, "drag");
        });
        stage.addEventListener("pointermove", (event) => {
            if (!pointer || pointer.id !== event.pointerId || !state) return;
            event.preventDefault();
            const point = pointToCircle(event);
            if (!point) return;
            if (pointer.mode === "drag") {
                state.circle = constrain({ ...state.circle, x: point.x, y: point.y });
            } else {
                const centerX = point.rect.left + state.circle.x * point.rect.width;
                const centerY = point.rect.top + state.circle.y * point.rect.height;
                const localX = event.clientX - point.originLeft;
                const localY = event.clientY - point.originTop;
                const naturalMin = Math.min(source.naturalWidth, source.naturalHeight);
                state.circle = constrainRadius({ ...state.circle, radius: Math.hypot(localX - centerX, localY - centerY) / (naturalMin * point.rect.scale) });
            }
            paint();
        });
        const endPointer = (event) => {
            if (!pointer || pointer.id !== event.pointerId) return;
            stage.releasePointerCapture?.(event.pointerId);
            pointer = null;
        };
        stage.addEventListener("pointerup", endPointer);
        stage.addEventListener("pointercancel", endPointer);

        radius.addEventListener("input", (event) => {
            event.stopPropagation();
            if (!state) return;
            state.circle = constrainRadius({ ...state.circle, radius: Number(radius.value) });
            paint();
        });
        overlay.addEventListener("keydown", (event) => {
            if (!state) return;
            const rect = imageRect();
            if (!rect) return;
            const pixels = event.shiftKey ? 10 : 1;
            const stepX = pixels / rect.width;
            const stepY = pixels / rect.height;
            const movement = { ArrowLeft: [-stepX, 0], ArrowRight: [stepX, 0], ArrowUp: [0, -stepY], ArrowDown: [0, stepY] }[event.key];
            if (!movement) return;
            event.preventDefault();
            state.circle = constrain({ ...state.circle, x: state.circle.x + movement[0], y: state.circle.y + movement[1] });
            paint();
        });
        dialog.querySelector("[data-managed-frame-circle-smaller]")?.addEventListener("click", () => {
            if (!state) return;
            state.circle = constrainRadius({ ...state.circle, radius: state.circle.radius - .025 });
            paint();
        });
        dialog.querySelector("[data-managed-frame-circle-larger]")?.addEventListener("click", () => {
            if (!state) return;
            state.circle = constrainRadius({ ...state.circle, radius: state.circle.radius + .025 });
            paint();
        });
        dialog.querySelector("[data-managed-frame-circle-reset]")?.addEventListener("click", () => {
            if (!state) return;
            state.circle = constrain({ x: .5, y: .5, radius: .42 });
            paint();
        });

        const close = () => {
            dialog.hidden = true;
            document.body.classList.remove("managed-frame-circle-open");
            state = null;
            pointer = null;
            previousFocus?.focus?.();
        };
        dialog.querySelectorAll("[data-managed-frame-circle-close]").forEach((button) => button.addEventListener("click", close));
        dialog.addEventListener("keydown", (event) => {
            if (event.key === "Escape") {
                event.preventDefault();
                close();
            }
        });
        dialog.querySelector("[data-managed-frame-circle-apply]")?.addEventListener("click", () => {
            if (!state) return;
            const circle = constrain(state.circle);
            root.querySelector(`[data-managed-frame-circle-enabled="${state.slot}"]`).value = "1";
            ["x", "y", "radius"].forEach((key) => {
                root.querySelector(`[data-managed-frame-circle="${state.slot}:${key}"]`).value = String(circle[key]);
            });
            const image = root.querySelector(`[data-managed-list-adjust-image="${state.slot}"]`);
            if (image) {
                window.CriptaImageAdjust.setFrameCircleDataset(image, circle);
                window.CriptaImageAdjust.applyFrameCircleLayout(image);
            }
            const button = root.querySelector(`[data-managed-frame-circle-open="${state.slot}"]`);
            if (button) {
                button.classList.add("is-ready");
                button.querySelector("span").textContent = "Modifica cerchio";
            }
            const status = root.querySelector(`[data-managed-frame-circle-state="${state.slot}"]`);
            if (status) {
                status.classList.add("is-ready");
                status.textContent = "Condiviso";
            }
            root.dataset.managedDirty = "true";
            close();
        });

        root.querySelectorAll("[data-managed-frame-circle-open]").forEach((button) => button.addEventListener("click", async () => {
            const slot = String(button.dataset.managedFrameCircleOpen || "");
            const image = root.querySelector(`[data-managed-list-adjust-image="${slot}"]`);
            const src = String(image?.currentSrc || image?.src || "").trim();
            if (!slot || !src) return;
            previousFocus = button;
            source.src = src;
            preview.src = src;
            try { await source.decode(); } catch (_) { /* load event below handles cached failures */ }
            if (!source.naturalWidth) return;
            state = { slot, circle: readManagedFrameCircle(root, slot) || { x: .5, y: .5, radius: .42 } };
            title.textContent = `Regola ${slot === "token" ? "Token" : slot === "idle" ? "Idle" : "Hover"}`;
            dialog.hidden = false;
            document.body.classList.add("managed-frame-circle-open");
            requestAnimationFrame(() => {
                paint();
                overlay.focus({ preventScroll: true });
            });
        }));
        dialog._managedFrameCircleResizeHandler = () => {
            if (!dialog.hidden && state) paint();
        };
        window.addEventListener("resize", dialog._managedFrameCircleResizeHandler);
        if (typeof ResizeObserver === "function") {
            dialog._managedFrameCircleResizeObserver = new ResizeObserver(() => {
                if (!dialog.hidden && state) paint();
            });
            dialog._managedFrameCircleResizeObserver.observe(stage);
        }
    }
    async function openManagedAutomations(actor, button) {
        const status = button.closest("[data-managed-actor-root]")?.querySelector("[data-managed-status]");
        button.disabled = true;
        try {
            const {openEditor,attackOptions} = await import("../shared/khuzoe-editor.mjs?v=20261214-rules4");
            const path = "flags.khuzoe-automations.composition";
            const types = {spell:"Incantesimo", feat:"Capacità", weapon:"Arma", equipment:"Equipaggiamento", consumable:"Consumabile", tool:"Strumento"};
            const items = getManagedVisibleEntries(actor).filter(entry => Object.hasOwn(types,entry.type) && (entry.transferId || entry.itemId)).map(entry => {
                const command = findManagedItemCommand(entry);
                const base = entry.definition?.flags?.["khuzoe-automations"]?.composition ?? {version:1,rules:[]};
                const plan = command?.status === "pending" ? command.patches?.find(p => p.path === path)?.value ?? base : base;
                const activities = Object.fromEntries(Object.entries(entry.definition?.activities ?? {}).map(([id,a]) => [id, a.name || a.type || id]));
                return {name:types[entry.type]+" · "+entry.name+(plan.rules?.length?" ("+plan.rules.length+")":""),
                    entry, base, plan, activities, activityTypes:Object.fromEntries(Object.entries(entry.definition?.activities ?? {}).map(([id,a])=>[id,a.type])), attacks:()=>attackOptions(actor.definition.items,entry.itemId)};
            }).sort((a,b) => a.name.localeCompare(b.name,"it"));
            openEditor({name:actor.name, items, catalog:[2,3,4].includes(actor.definition.editor.automation.catalog)?actor.definition.editor.automation.catalog:1, submit:"Invia a Foundry", success:"In coda. La scheda si aggiornerà alla conferma di Foundry.",
                save:async (plan,index) => {
                    const {entry,base}=items[index];
                    const {transferId="",itemId=""}=entry;
                    const token=getToken();
                    if(!token || !button.isConnected || currentDocument?.definition?.editor?.automation?.composition!==1)
                        throw new Error("Scheda aggiornata. Riapri le automazioni.");
                    const response=await postManagedActorCommand({kind:"item.update",target:{transferId,itemId},
                        patches:[{path,value:plan,baseValue:base}]},token);
                    rememberManagedCommand(response.command,c=>c.kind==="item.update"&&managedCommandTargetsItem(c,transferId,itemId));
                }});
        } catch(error) {
            if(status) status.textContent=error.message;
            else console.error("Automazioni Khuzoe",error);
        } finally {button.disabled=false;}
    }

    async function enqueueManagedItemUpdate(button) {
        const form = button.closest("[data-managed-item-form]");
        if (!form || !currentDocument) return;
        const transferId = String(form.dataset.managedTransferId || "");
        const itemId = String(form.dataset.managedItemId || "");
        const entry = findCurrentManagedItem(transferId, itemId);
        const existingCommand = entry ? findManagedItemCommand(entry) : null;
        if (!entry) return;
        const result = form.querySelector("[data-managed-item-result]");
        const token = getToken();
        if (!token) return;
        button.disabled = true;
        result.textContent = "Preparazione...";
        try {
            const patches = collectManagedEntityPatches(form, "item", existingCommand);
            form.inert = true;
            const iconFile = form.querySelector("[data-managed-item-icon]")?.files?.[0];
            if (iconFile) {
                const revision = Number(entry.media?.icon?.revision || 0) + 1;
                const iconPath = await uploadManagedItemIcon(iconFile, transferId || itemId, revision, token);
                patches.push({ path: "img", value: iconPath, baseValue: getManagedItemBaseValue(entry, "img") || null });
            }
            if (!patches.length) {
                result.textContent = "Nessuna modifica da inviare.";
                return true;
            }
            if (patches.some((patch) => patch.path === "name" && !String(patch.value || "").trim())) throw new Error("Il nome non può essere vuoto.");
            const response = await postManagedActorCommand({ kind: "item.update", target: { transferId, itemId }, patches }, token);
            rememberManagedCommand(response.command, (command) => String(command.kind || "").startsWith("item.") && managedCommandTargetsItem(command, transferId, itemId));
            acceptManagedFieldPatches(form, "item", patches);
            if (iconFile) form.querySelector("[data-managed-item-icon]").value = "";
            result.textContent = "Modifica in attesa di Foundry.";
            updateManagedCardStatus(form.closest("[data-managed-item-card]"), response.command);
            managedCommandPollAttempts = 0;
            scheduleManagedCommandRefresh(button.closest("[data-managed-actor-root]"));
            return true;
        } catch (error) {
            console.error("Accodamento modifica elemento fallito", error);
            result.textContent = error.message || "Modifica non accodata.";
            return false;
        } finally {
            form.inert = false;
            button.disabled = false;
            form.closest?.("[data-managed-actor-root]")?._managedNpcUpdateDraft?.();
        }
    }

    async function enqueueManagedItemDelete(button) {
        const form = button.closest("[data-managed-item-form]");
        const transferId = String(form?.dataset.managedTransferId || "");
        const itemId = String(form?.dataset.managedItemId || "");
        const entry = findCurrentManagedItem(transferId, itemId);
        if (!form || !entry || !window.confirm(`Eliminare ${entry.name || "questo elemento"} anche da Foundry?`)) return;
        const result = form.querySelector("[data-managed-item-result]");
        const token = getToken();
        if (!token) return;
        button.disabled = true;
        try {
            const response = await postManagedActorCommand({ kind: "item.delete", target: { transferId, itemId } }, token);
            rememberManagedCommand(response.command, (command) => String(command.kind || "").startsWith("item.") && managedCommandTargetsItem(command, transferId, itemId));
            result.textContent = "Eliminazione in attesa di Foundry.";
            updateManagedCardStatus(form.closest("[data-managed-item-card]"), response.command);
            managedCommandPollAttempts = 0;
            scheduleManagedCommandRefresh(button.closest("[data-managed-actor-root]"));
        } catch (error) {
            result.textContent = error.message || "Eliminazione non accodata.";
        } finally {
            button.disabled = false;
        }
    }

    async function enqueueManagedCatalogItem(button) {
        const picker = button.closest(".managed-catalog-picker");
        const select = picker?.querySelector("[data-managed-catalog-select]");
        const result = picker?.querySelector("[data-managed-catalog-result]");
        const campaignItemId = String(select?.value || "");
        const catalogItem = campaignItemCatalog.find((item) => String(item.id || "") === campaignItemId);
        const token = getToken();
        if (!picker || !select || !result || !token || !catalogItem) {
            if (result) result.textContent = "Scegli un oggetto dal catalogo.";
            return;
        }
        button.disabled = true;
        try {
            const canonical = catalogItem.foundry?.document && typeof catalogItem.foundry.document === "object"
                ? structuredCloneManaged(catalogItem.foundry.document)
                : buildManagedCatalogFallback(catalogItem);
            const transferId = `item-${crypto.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`}`;
            const response = await postManagedActorCommand({
                kind: "item.create",
                target: { transferId },
                document: {
                    campaignItemId,
                    name: canonical.name || catalogItem.name || "Oggetto di campagna",
                    type: canonical.type || "equipment",
                    img: canonical.img || catalogItem.image || "",
                    system: canonical.system || {},
                    effects: Array.isArray(canonical.effects) ? canonical.effects : [],
                    transferId
                }
            }, token);
            rememberManagedCommand(response.command, () => false);
            select.disabled = true;
            result.textContent = `${catalogItem.name || "Oggetto"} sarà aggiunto da Foundry.`;
        } catch (error) {
            console.error("Aggiunta oggetto dal catalogo fallita", error);
            result.textContent = error.message || "Aggiunta non accodata.";
        } finally {
            button.disabled = false;
        }
    }

    function buildManagedCatalogFallback(item) {
        const type = String(item?.foundryType || "equipment");
        const description = [item?.summary ? `<p>${escapeHtml(item.summary)}</p>` : "", ...(Array.isArray(item?.properties) ? item.properties : []).map((property) => `${property?.name ? `<h3>${escapeHtml(property.name)}</h3>` : ""}${property?.description ? `<p>${escapeHtml(property.description)}</p>` : ""}`)].join("");
        return {
            name: String(item?.name || "Oggetto di campagna"),
            type,
            img: String(item?.image || ""),
            system: {
                description: { value: description, unidentified: String(item?.unidentifiedDescription || ""), chat: "" },
                quantity: 1,
                rarity: String(item?.rarity || ""),
                identified: item?.unidentified !== true,
                attunement: item?.attunement === true ? "required" : "",
                attuned: false
            },
            effects: []
        };
    }

    function structuredCloneManaged(value) {
        if (typeof structuredClone === "function") return structuredClone(value);
        return JSON.parse(JSON.stringify(value));
    }

    function readManagedEditorField(control, kind) {
        const type = control.dataset[kind === "item" ? "managedItemType" : "managedEffectType"] || "text";
        if (type === "boolean") return control.checked;
        if (type === "number") return control.value === "" ? null : Number(control.value);
        if (type === "json") return parseManagedJson(control.value, "Dati della regola");
        if (type === "list") return String(control.value || "").split(",").map((value) => value.trim()).filter(Boolean);
        if (type === "richtext") return control.dataset.managedDescriptionDirty === "true"
            ? serializeManagedDescriptionEditor(control) : managedFieldBaselines.get(control)?.value ?? "";
        return control.value;
    }

    function setupManagedDraftTracking(root, editing) {
        if (editing) {
            root.querySelectorAll("[data-managed-actor-path]").forEach((control) => {
                let value = null;
                try { value = JSON.parse(control.dataset.managedActorOriginal || "null"); } catch (_) { /* Empty field. */ }
                const pending = findManagedActorUpdateCommand()?.status === "pending";
                const patch = findManagedActorUpdateCommand()?.patches?.find((entry) => entry.path === control.dataset.managedActorPath);
                managedFieldBaselines.set(control, { value, baseValue: pending && patch ? patch.value : readManagedActorBaseValue(control.dataset.managedActorPath, managedEditorSnapshot) ?? null });
            });
            for (const kind of ["item", "effect"]) {
                root.querySelectorAll(`[data-managed-${kind}-form]`).forEach((form) => {
                    const entity = kind === "item" ? findCurrentManagedItem(form.dataset.managedTransferId, form.dataset.managedItemId)
                        : findCurrentManagedEffect(form.dataset.managedEffectId, form.dataset.managedEffectClientId);
                    if (!entity) return;
                    const command = kind === "item" ? findManagedItemCommand(entity) : findManagedEffectCommand(entity);
                    form.querySelectorAll(`[data-managed-${kind}-path]`).forEach((control) => {
                        const path = control.dataset[kind === "item" ? "managedItemPath" : "managedEffectPath"];
                        const patch = command?.patches?.find((entry) => entry.path === path);
                        const baseValue = kind === "item" ? getManagedItemBaseValue(entity, path) : getManagedEffectBaseValue(entity, path);
                        const value = patch ? patch.value : baseValue;
                        managedFieldBaselines.set(control, { value: structuredCloneManaged(value ?? null), baseValue: structuredCloneManaged(command?.status === "pending" && patch ? patch.value : baseValue ?? null) });
                        // Compare the value actually displayed by the control, including empty numeric fields.
                        if (control.dataset.managedItemType !== "richtext") managedFieldBaselines.get(control).value = readManagedEditorField(control, kind);
                    });
                });
            }
            root.querySelectorAll("[data-managed-item-create-field], [data-managed-effect-create-field]").forEach((control) => {
                control._managedInitialInput = control.type === "checkbox" ? control.checked : control.value;
            });
        }
        if (!root._managedDraftHandler) {
            root._managedDraftHandler = () => {
                if (managedEditMode) root.dataset.managedDirty = hasManagedUnsavedChanges(root) ? "true" : "false";
                root._managedNpcUpdateDraft?.();
            };
            root.addEventListener("input", root._managedDraftHandler);
            root.addEventListener("change", root._managedDraftHandler);
        }
        window.CriptaApp.navigation?.addLeaveGuard?.("managed-actor", () => root.isConnected
            && (managedSaveInProgress || hasManagedUnsavedChanges(root))
            ? "Ci sono modifiche alla scheda non ancora salvate. Uscire dalla pagina?" : false);
    }

    function revealManagedInvalidField(control) {
        const root = control.closest?.("[data-managed-actor-root]");
        root?._managedNpcReveal?.(control);
        control.focus?.();
    }

    function collectManagedEntityPatches(form, kind, command, includeRetry = true) {
        return Array.from(form.querySelectorAll(`[data-managed-${kind}-path]`)).flatMap((control) => {
            const path = control.dataset[kind === "item" ? "managedItemPath" : "managedEffectPath"];
            const baseline = managedFieldBaselines.get(control);
            if (!baseline) return [];
            let value;
            try { value = readManagedEditorField(control, kind); }
            catch (error) { if (includeRetry) revealManagedInvalidField(control); throw error; }
            const commandPatch = command?.patches?.find((patch) => patch.path === path);
            const retrying = includeRetry && ["conflict", "failed"].includes(command?.status) && Boolean(commandPatch);
            if (sameManagedFormValue(value, baseline.value, path) && !retrying) return [];
            if (path === "name" && !String(value || "").trim()) {
                if (includeRetry) revealManagedInvalidField(control);
                throw new Error("Il nome non può essere vuoto.");
            }
            const type = control.dataset[kind === "item" ? "managedItemType" : "managedEffectType"];
            if (type === "number" && (value === null || !Number.isFinite(value))) {
                if (includeRetry) revealManagedInvalidField(control);
                throw new Error("Inserisci un numero valido nel campo modificato.");
            }
            if (includeRetry && control.reportValidity && !control.reportValidity()) throw new Error("Controlla il campo evidenziato.");
            const baseValue = retrying && Object.prototype.hasOwnProperty.call(command?.current || {}, path)
                ? command.current[path] : baseline.baseValue;
            return [{ path, value, baseValue: baseValue ?? null }];
        });
    }

    function acceptManagedFieldPatches(container, kind, patches) {
        container.querySelectorAll(`[data-managed-${kind}-path]`).forEach((control) => {
            const path = control.dataset[kind === "actor" ? "managedActorPath" : kind === "item" ? "managedItemPath" : "managedEffectPath"];
            const patch = patches.find((entry) => entry.path === path);
            if (!patch) return;
            managedFieldBaselines.set(control, { value: structuredCloneManaged(patch.value), baseValue: structuredCloneManaged(patch.value) });
            if (kind === "actor") control.dataset.managedActorOriginal = JSON.stringify(patch.value);
            if (control.dataset.managedItemType === "richtext") control.dataset.managedDescriptionDirty = "false";
        });
    }

    function hasManagedUnsavedChanges(root) {
        if (!managedEditMode) return false;
        if (root._managedCompleteEditor?.dirty()) return true;
        if (managedProfileDirty || managedProfileFiles.size) return true;
        try {
            if (collectManagedActorPatches(root, false).length) return true;
            if (managedEditorSnapshot && currentCanManageActor && hasManagedPresentationChanges(root, managedEditorSnapshot)) return true;
            for (const kind of ["item", "effect"]) {
                for (const form of root.querySelectorAll(`[data-managed-${kind}-form]`)) {
                    if (collectManagedEntityPatches(form, kind, null, false).length || form.querySelector("[data-managed-item-icon]")?.files?.length) return true;
                }
            }
            return Array.from(root.querySelectorAll("[data-managed-item-create-field], [data-managed-effect-create-field]")).some((control) => {
                if (control.closest('[data-managed-pending-create="true"]')) return false;
                return control.type === "file" ? control.files?.length > 0
                    : (control.type === "checkbox" ? control.checked : control.value) !== control._managedInitialInput;
            });
        } catch (_) { return true; }
    }
    async function enqueueManagedItemCreate(button) {
        const form = button.closest("[data-managed-item-create-form]");
        const result = form?.querySelector("[data-managed-item-create-result]");
        const token = getToken();
        if (!form || !result || !token || !currentDocument) return;
        if (form.dataset.managedPendingCreate === "true") return;
        button.disabled = true;
        try {
            const read = (field) => form.querySelector(`[data-managed-item-create-field="${field}"]`);
            const name = String(read("name")?.value || "").trim();
            const type = String(read("type")?.value || "feat");
            if (!name) throw new Error("Inserisci un nome.");
            const transferId = `item-${crypto.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`}`;
            const system = parseManagedJson(read("system")?.value || "{}", "Dati system");
            const description = String(read("description")?.value || "").trim();
            const level = Number(read("level")?.value || 0);
            if (description) system.description = { ...(system.description || {}), value: description };
            if (type === "spell") system.level = Math.max(0, Math.min(9, level));
            const iconFile = read("icon")?.files?.[0];
            const img = iconFile ? await uploadManagedItemIcon(iconFile, transferId, 1, token) : "";
            const response = await postManagedActorCommand({ kind: "item.create", target: { transferId }, document: { name, type, img, system, transferId } }, token);
            rememberManagedCommand(response.command, () => false);
            form.dataset.managedPendingCreate = "true";
            result.textContent = `Creazione di ${name} in attesa di Foundry.`;
        } catch (error) {
            console.error("Creazione elemento Managed Actor fallita", error);
            result.textContent = error.message || "Creazione non accodata.";
        } finally {
            button.disabled = form.dataset.managedPendingCreate === "true";
        }
    }

    async function enqueueManagedEffectUpdate(button) {
        const form = button.closest("[data-managed-effect-form]");
        const result = form?.querySelector("[data-managed-effect-result]");
        if (!form || !result) return;
        const effectId = String(form.dataset.managedEffectId || "");
        const clientId = String(form.dataset.managedEffectClientId || "");
        const effect = findCurrentManagedEffect(effectId, clientId);
        const existingCommand = effect ? findManagedEffectCommand(effect) : null;
        try {
            if (!effect) throw new Error("Effetto non più disponibile: ricarica la pagina.");
            button.disabled = true;
            const patches = collectManagedEntityPatches(form, "effect", existingCommand);
            form.inert = true;
            if (!patches.length) { result.textContent = "Nessuna modifica da inviare."; return true; }
            const token = getToken();
            const response = await postManagedActorCommand({ kind: "effect.update", target: { effectId, clientId }, patches }, token);
            rememberManagedCommand(response.command, (command) => managedCommandTargetsEffect(command, effectId, clientId));
            acceptManagedFieldPatches(form, "effect", patches);
            result.textContent = "Modifica in attesa di Foundry.";
            return true;
        } catch (error) {
            result.textContent = error.message || "Modifica non accodata.";
            return false;
        } finally {
            form.inert = false;
            button.disabled = false;
            form.closest?.("[data-managed-actor-root]")?._managedNpcUpdateDraft?.();
        }
    }

    async function enqueueManagedEffectDelete(button) {
        const form = button.closest("[data-managed-effect-form]");
        const effectId = String(form?.dataset.managedEffectId || "");
        const clientId = String(form?.dataset.managedEffectClientId || "");
        if (!form || !window.confirm("Eliminare questo effetto anche da Foundry?")) return;
        const result = form.querySelector("[data-managed-effect-result]");
        try {
            const response = await postManagedActorCommand({ kind: "effect.delete", target: { effectId, clientId } }, getToken());
            rememberManagedCommand(response.command, (command) => managedCommandTargetsEffect(command, effectId, clientId));
            result.textContent = "Eliminazione in attesa di Foundry.";
        } catch (error) {
            result.textContent = error.message || "Eliminazione non accodata.";
        }
    }

    async function enqueueManagedEffectCreate(button) {
        const form = button.closest("[data-managed-effect-create-form]");
        const result = form?.querySelector("[data-managed-effect-create-result]");
        if (!form || !result) return;
        if (form.dataset.managedPendingCreate === "true") return;
        button.disabled = true;
        try {
            const read = (field) => form.querySelector(`[data-managed-effect-create-field="${field}"]`);
            const name = String(read("name")?.value || "").trim();
            if (!name) throw new Error("Inserisci un nome.");
            const clientId = `effect-${crypto.randomUUID?.() || Date.now().toString(36)}`;
            const statuses = String(read("statuses")?.value || "").split(",").map((entry) => entry.trim()).filter(Boolean);
            const duration = parseManagedJson(read("duration")?.value || "{}", "Durata");
            const changes = parseManagedJson(read("changes")?.value || "[]", "Modifiche");
            const response = await postManagedActorCommand({ kind: "effect.create", target: { clientId }, document: { name, clientId, disabled: read("disabled")?.checked === true, statuses, duration, changes } }, getToken());
            rememberManagedCommand(response.command, () => false);
            form.dataset.managedPendingCreate = "true";
            result.textContent = `Creazione di ${name} in attesa di Foundry.`;
        } catch (error) {
            result.textContent = error.message || "Creazione non accodata.";
        } finally {
            button.disabled = form.dataset.managedPendingCreate === "true";
        }
    }

    function findCurrentManagedItem(transferId, itemId) {
        return (Array.isArray(currentDocument?.definition?.items) ? currentDocument.definition.items : []).find((candidate) => (transferId && candidate.transferId === transferId) || (!transferId && itemId && candidate.itemId === itemId));
    }

    function managedCommandTargetsItem(command, transferId, itemId) {
        return (transferId && command.target?.transferId === transferId) || (!transferId && itemId && command.target?.itemId === itemId);
    }

    function managedCommandTargetsEffect(command, effectId, clientId) {
        return (effectId && command.target?.effectId === effectId) || (!effectId && clientId && command.target?.clientId === clientId);
    }

    function parseManagedJson(value, label = "JSON") {
        try { return JSON.parse(String(value || "").trim() || "{}"); }
        catch (_) { throw new Error(`${label}: JSON non valido.`); }
    }

    function rerenderManagedActorLinkPanel(root) {
        const previous = root.querySelector("[data-managed-actor-link-panel]");
        const html = renderManagedActorLinkPanel(currentDocument, Boolean(managedEditMode && currentDocument?.permissions?.isEditor === true));
        if (!html) {
            previous?.remove();
            return;
        }
        const template = document.createElement("template");
        template.innerHTML = html.trim();
        const replacement = template.content.firstElementChild;
        if (!replacement) return;
        if (previous) previous.replaceWith(replacement);
        else root.querySelector(".managed-actor-panels")?.prepend(replacement);
        setupManagedActorLinkControls(root);
        scheduleManagedCommandRefresh(root);
    }

    function scheduleManagedActorLinkRefresh(root) {
        if (managedActorLinkRefreshTimer) window.clearTimeout(managedActorLinkRefreshTimer);
        managedActorLinkRefreshTimer = 0;
        const pending = getManagedActorLinkCommands().some((command) => command.status === "pending")
            || typeof managedActorLinkExpectedActorLink === "boolean";
        if (!pending || managedActorLinkPollAttempts >= 36) return;
        const delay = typeof managedActorLinkExpectedActorLink === "boolean"
            ? Math.min(2_500 + (managedActorLinkPollAttempts * 1_250), 10_000)
            : 10_000;
        managedActorLinkRefreshTimer = window.setTimeout(() => refreshManagedActorLinkState(root), delay);
    }

    async function refreshManagedActorLinkState(root) {
        managedActorLinkRefreshTimer = 0;
        managedActorLinkPollAttempts += 1;
        try {
            const token = getToken();
            const previousActual = currentDocument?.definition?.prototypeToken?.actorLink !== false;
            const payload = await window.CriptaApp.api.get(`api/managed-actors/${encodeURIComponent(currentDocument.worldId)}/${encodeURIComponent(currentDocument.actorId)}`, { cache: false, ...(token ? { token } : {}) });
            currentDocument = payload.data;
            const nextActual = currentDocument?.definition?.prototypeToken?.actorLink !== false;
            const freshState = getManagedActorLinkState();
            if ([freshState.apply, freshState.rollback].some((command) => ["failed", "conflict"].includes(String(command?.status || "")))) {
                managedActorLinkExpectedActorLink = null;
            }
            if (managedActorLinkExpectedActorLink === true && nextActual) {
                managedActorLinkExpectedActorLink = null;
                managedActorLinkPollAttempts = 0;
                managedActorLinkPreferredSourceId = "";
            }
            if (managedActorLinkExpectedActorLink === false && !nextActual) {
                managedActorLinkExpectedActorLink = null;
                managedActorLinkPollAttempts = 0;
                managedActorLinkPreferredSourceId = "";
            }
            if (previousActual !== nextActual && !hasManagedUnsavedChanges(root) && !managedSaveInProgress) {
                const scroll = window.scrollY;
                renderManagedActor(root, currentDocument, currentCanEdit, managedEditMode, currentCanManageActor);
                window.requestAnimationFrame(() => window.scrollTo({ top: scroll, behavior: "instant" }));
                return;
            }
            rerenderManagedActorLinkPanel(root);
        } catch (error) {
            console.warn("Stato Link Actor Data non aggiornato.", error);
            scheduleManagedActorLinkRefresh(root);
        }
    }

    async function requestManagedActorLinkInspection(root) {
        const token = getToken();
        if (!token) throw new Error("Sessione non disponibile.");
        const response = await postManagedActorCommand({ kind: "actor-link.inspect", document: { requestedActorLink: true } }, token);
        rememberManagedCommand(response.command, (command) => String(command.kind || "").startsWith("actor-link."));
        managedActorLinkPollAttempts = 0;
        rerenderManagedActorLinkPanel(root);
    }

    async function cancelManagedActorLinkInspection(root) {
        const state = getManagedActorLinkState();
        const inspectionId = state.inspection?.id || state.apply?.document?.inspectionId || "";
        if (!inspectionId) return;
        const token = getToken();
        await postManagedActorCommand({ kind: "actor-link.cancel", document: { inspectionId } }, token);
        const commands = (Array.isArray(currentDocument?.sync?.commands) ? currentDocument.sync.commands : []).filter((command) => !String(command.kind || "").startsWith("actor-link."));
        currentDocument.sync = { ...(currentDocument.sync || {}), commands };
        managedActorLinkExpectedActorLink = null;
        managedActorLinkPollAttempts = 0;
        managedActorLinkPreferredSourceId = "";
        rerenderManagedActorLinkPanel(root);
    }

    async function applyManagedActorLinkSelection(root) {
        const state = getManagedActorLinkState();
        const review = state.review;
        const inspectionId = state.inspection?.id || state.apply?.document?.inspectionId || "";
        const sourceId = root.querySelector('input[name="managed-actor-link-source"]:checked')?.value || "";
        managedActorLinkPreferredSourceId = sourceId;
        if (!inspectionId || !review?.snapshotHash || !sourceId) throw new Error("Scegli lo stato corrente da usare.");
        const structuralSources = (Array.isArray(review.sources) ? review.sources : []).filter((source) => source.kind === "token" && source.structuralDifferences);
        const selectedSource = (Array.isArray(review.sources) ? review.sources : []).find((source) => source.id === sourceId);
        const acceptStructural = structuralSources.length > 0;
        if (acceptStructural) {
            const selectedLabel = selectedSource?.kind === "token" ? `il token "${selectedSource.label || "selezionato"}"` : "l'Actor originale";
            const message = `Stai scegliendo ${selectedLabel} come stato autorevole.\n\nOggetti, attacchi, effetti e statistiche delle altre istanze verranno uniformati. Prima della modifica Foundry salvera un backup completo per il rollback.\n\nVuoi continuare?`;
            if (!window.confirm(message)) return;
        }
        const token = getToken();
        let response;
        try {
            response = await postManagedActorCommand({ kind: "actor-link.apply", document: { inspectionId, sourceId, snapshotHash: review.snapshotHash, acceptStructural } }, token);
        } catch (error) {
            const recoverable = ["VERSION_CONFLICT", "INSPECTION_STALE", "INSPECTION_MISSING"].includes(String(error?.code || ""));
            if (!recoverable) throw error;
            const payload = await window.CriptaApp.api.get(`api/managed-actors/${encodeURIComponent(currentDocument.worldId)}/${encodeURIComponent(currentDocument.actorId)}`, {
                cache: false,
                token
            });
            currentDocument = payload.data;
            const inspectionResponse = await postManagedActorCommand({ kind: "actor-link.inspect", document: { requestedActorLink: true } }, token);
            rememberManagedCommand(inspectionResponse.command, (command) => String(command.kind || "").startsWith("actor-link."));
            managedActorLinkPollAttempts = 0;
            rerenderManagedActorLinkPanel(root);
            window.alert("La scheda era stata aggiornata mentre sceglievi lo stato. Ho richiesto automaticamente una nuova ispezione: la tua selezione restera disponibile.");
            return;
        }
        managedActorLinkExpectedActorLink = true;
        rememberManagedCommand(response.command, (command) => command.kind === "actor-link.apply");
        managedActorLinkPollAttempts = 0;
        rerenderManagedActorLinkPanel(root);
    }

    async function rollbackManagedActorLinkSelection(root) {
        const message = "Disattivare Link Actor Data e ripristinare il backup completo precedente alla conversione?\n\nFoundry recuperera Actor, oggetti, attacchi, effetti, statistiche e stato indipendente dei token. Il backup restera intatto se il ripristino non supera la verifica.";
        if (!window.confirm(message)) return;
        const token = getToken();
        if (!token) throw new Error("Sessione non disponibile.");
        const response = await postManagedActorCommand({ kind: "actor-link.rollback", document: { restoreBackup: true } }, token);
        managedActorLinkExpectedActorLink = false;
        rememberManagedCommand(response.command, (command) => String(command.kind || "").startsWith("actor-link."));
        managedActorLinkPollAttempts = 0;
        rerenderManagedActorLinkPanel(root);
    }
    function setupManagedActorLinkControls(root) {
        const panel = root.querySelector("[data-managed-actor-link-panel]");
        if (!panel) return;
        const run = async (button, action) => {
            if (!button || button.disabled) return;
            button.disabled = true;
            try { await action(); }
            catch (error) {
                console.error("Operazione Link Actor Data non completata.", error);
                window.alert(error.message || "Operazione non completata.");
                button.disabled = false;
            }
        };
        panel.querySelectorAll('input[name="managed-actor-link-source"]').forEach((input) => input.addEventListener("change", () => {
            if (input.checked) managedActorLinkPreferredSourceId = String(input.value || "");
        }));
        const toggle = panel.querySelector("[data-managed-actor-link-toggle]");
        toggle?.addEventListener("click", () => run(toggle, async () => {
            const state = getManagedActorLinkState();
            if (state.inspection || state.apply) await cancelManagedActorLinkInspection(root);
            else if (state.actual) await rollbackManagedActorLinkSelection(root);
            else if (!state.actual) await requestManagedActorLinkInspection(root);
        }));
        const reinspect = panel.querySelector("[data-managed-actor-link-reinspect]");
        reinspect?.addEventListener("click", () => run(reinspect, () => requestManagedActorLinkInspection(root)));
        const cancel = panel.querySelector("[data-managed-actor-link-cancel]");
        cancel?.addEventListener("click", () => run(cancel, () => cancelManagedActorLinkInspection(root)));
        const apply = panel.querySelector("[data-managed-actor-link-apply]");
        apply?.addEventListener("click", () => run(apply, () => applyManagedActorLinkSelection(root)));
        scheduleManagedActorLinkRefresh(root);
    }

    async function postManagedActorCommand(payload, token) {
        if (!token || !currentDocument) throw new Error("Sessione non disponibile.");
        const endpoint = `api/managed-actors/${encodeURIComponent(currentDocument.worldId)}/${encodeURIComponent(currentDocument.actorId)}`;
        try {
            return await window.CriptaApp.api.post(`${endpoint}/commands`, { ...payload, expectedRevision: currentDocument.revision }, { token });
        } catch (error) {
            if (error.code !== "VERSION_CONFLICT" || String(payload.kind || "").startsWith("actor-link.")) throw error;
            const latest = await window.CriptaApp.api.get(endpoint, { token, cache: false });
            currentDocument = latest.data;
            // Keep the editor's field baselines when refreshing the envelope revision.
            return window.CriptaApp.api.post(`${endpoint}/commands`, { ...payload, expectedRevision: currentDocument.revision }, { token });
        }
    }

    function rememberManagedCommand(command, removePredicate) {
        const commands = Array.isArray(currentDocument?.sync?.commands) ? currentDocument.sync.commands : [];
        currentDocument.sync = { ...(currentDocument.sync || {}), commands: [...commands.filter((entry) => !removePredicate(entry)), command] };
        window.CriptaApp.api.clearCache?.();
        const root = document.querySelector("[data-managed-actor-root]");
        if (root) {
            managedCommandPollAttempts = 0;
            refreshManagedCommandIndicators(root);
            scheduleManagedCommandRefresh(root);
        }
    }

    function updateManagedCardStatus(card, command) {
        const previousStatus = card?.querySelector("[data-managed-item-sync]");
        const statusHtml = renderManagedItemSyncStatus(command);
        if (previousStatus) previousStatus.outerHTML = statusHtml;
        else card?.querySelector(".managed-entry-title")?.insertAdjacentHTML("afterend", statusHtml);
        if (card && command?.id) card.dataset.managedCommandTracking = String(command.id);
    }

    function scheduleManagedCommandRefresh(root) {
        if (managedCommandRefreshTimer) window.clearTimeout(managedCommandRefreshTimer);
        managedCommandRefreshTimer = 0;
        const pending = (Array.isArray(currentDocument?.sync?.commands) ? currentDocument.sync.commands : [])
            .some((command) => command.status === "pending" && !String(command.kind || "").startsWith("actor-link."));
        if (!root?.isConnected || !pending) return;
        if (managedCommandPollAttempts >= 20) {
            const indicator = root.querySelector(".managed-sync-indicator");
            if (indicator) indicator.textContent = "Modifiche ancora in coda. Ricarica la scheda per ricontrollare Foundry.";
            return;
        }
        const delay = Math.min(2_500 * (2 ** Math.min(managedCommandPollAttempts, 5)), 60_000);
        managedCommandRefreshTimer = window.setTimeout(() => refreshManagedCommandState(root), delay);
    }

    async function refreshManagedCommandState(root) {
        managedCommandRefreshTimer = 0;
        if (!root?.isConnected) return;
        if (document.hidden) {
            managedCommandRefreshTimer = window.setTimeout(() => refreshManagedCommandState(root), 30_000);
            return;
        }
        if (managedSaveInProgress || root.querySelector('[data-managed-item-form][inert], [data-managed-effect-form][inert]')) {
            scheduleManagedCommandRefresh(root);
            return;
        }
        managedCommandPollAttempts += 1;
        try {
            const identity = `${currentDocument.worldId}/${currentDocument.actorId}`;
            const previousCommands = currentDocument.sync?.commands || [];
            const token = getToken();
            const payload = await window.CriptaApp.api.get(`api/managed-actors/${encodeURIComponent(currentDocument.worldId)}/${encodeURIComponent(currentDocument.actorId)}`, {
                cache: false,
                ...(token ? { token } : {})
            });
            if (!root.isConnected || managedSaveInProgress || identity !== `${currentDocument.worldId}/${currentDocument.actorId}`) {
                scheduleManagedCommandRefresh(root);
                return;
            }
            if (root._npcReviewRefresh && (currentDocument.sync?.commands!==previousCommands || payload.data.revision<currentDocument.revision)) {
                scheduleManagedCommandRefresh(root);
                return;
            }
            currentDocument = payload.data;
            const completed = previousCommands.some((command) => command.status === "pending"
                && !(currentDocument.sync?.commands || []).some((entry) => entry.id === command.id && entry.status === "pending"));
            if (root._npcReviewRefresh) {
                if (completed) root._npcReviewChanged=true;
                root._npcReviewRefresh();
            } else if (completed && !hasManagedUnsavedChanges(root)) {
                const scroll = window.scrollY;
                renderManagedActor(root, currentDocument, currentCanEdit, managedEditMode, currentCanManageActor);
                const status = root.querySelector("[data-managed-status]");
                if (status) status.textContent = "Stato aggiornato da Foundry.";
                window.requestAnimationFrame(() => window.scrollTo({ top: scroll, behavior: "instant" }));
                return;
            }
            refreshManagedCommandIndicators(root);
            scheduleManagedCommandRefresh(root);
        } catch (error) {
            console.warn("Stato sincronizzazione elemento non aggiornato.", error);
            scheduleManagedCommandRefresh(root);
        }
    }

    function refreshManagedCommandIndicators(root) {
        if (!root?.isConnected) return;
        root.querySelectorAll("[data-managed-ai-command]").forEach(card => {
            const command = (currentDocument?.sync?.commands || []).find(entry => entry.id === card.dataset.managedAiCommand);
            if (!command || command.status === "applied") { card.remove(); return; }
            card.querySelector("span").textContent = command.status === "pending" ? "In attesa di Foundry" : command.error || "Sincronizzazione da verificare";
        });
        const currentIndicator = root.querySelector(".managed-command-actions > .managed-sync-indicator");
        if (currentIndicator) {
            const template = document.createElement("template");
            template.innerHTML = renderManagedSyncIndicator(currentDocument).trim();
            const replacement = template.content.firstElementChild;
            if (replacement) currentIndicator.replaceWith(replacement);
        }
        const statsHeading = root.querySelector("#managed-stats > header");
        statsHeading?.querySelector(".managed-actor-sync")?.remove();
        statsHeading?.insertAdjacentHTML("beforeend", renderManagedActorCommandStatus());
        root.querySelectorAll("[data-managed-effect-form]").forEach((form) => {
            const effect = findCurrentManagedEffect(form.dataset.managedEffectId, form.dataset.managedEffectClientId);
            const command = effect && findManagedEffectCommand(effect);
            form.querySelector(".managed-item-sync")?.remove();
            if (command) form.insertAdjacentHTML("afterbegin", renderManagedEntitySyncStatus(command));
        });
        const entries = Array.isArray(currentDocument?.definition?.items) ? currentDocument.definition.items : [];
        root.querySelectorAll("[data-managed-item-card]").forEach((card) => {
            const key = String(card.dataset.managedItemCard || "");
            const entry = entries.find((candidate) => String(candidate.transferId || candidate.itemId || "") === key);
            const command = entry ? findManagedItemCommand(entry) : null;
            const previousStatus = card.querySelector("[data-managed-item-sync]");
            if (command) {
                const statusHtml = renderManagedItemSyncStatus(command);
                if (previousStatus) previousStatus.outerHTML = statusHtml;
                else card.querySelector(".managed-entry-title")?.insertAdjacentHTML("afterend", statusHtml);
                return;
            }
            previousStatus?.remove();
            if (card.dataset.managedCommandTracking) {
                const result = card.querySelector("[data-managed-item-result]");
                if (result) result.textContent = "Stato aggiornato da Foundry.";
                delete card.dataset.managedCommandTracking;
            }
        });
    }

    async function uploadManagedItemIcon(file, transferId, revision, token) {
        const blob = await fileToWebp(file, 512);
        const folder = `managed-actors/${sanitizeId(currentDocument.worldId)}/${sanitizeId(currentDocument.actorId)}/icons/site`;
        const filename = `${sanitizeId(transferId) || "item"}-site-r${Math.max(1, Number(revision) || 1)}.webp`;
        const form = new FormData();
        form.set("campaignId", window.CriptaApp.campaigns.currentId());
        form.set("folder", folder);
        form.set("filename", filename);
        form.set("file", new File([blob], filename, { type: "image/webp" }));
        const url = new URL(window.CriptaApp.urls.api("media/upload"));
        url.searchParams.set("folder", folder);
        url.searchParams.set("campaign", window.CriptaApp.campaigns.currentId());
        const response = await fetch(url.toString(), { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form });
        const payload = await response.json().catch(() => null);
        if (!response.ok || payload?.ok === false) throw new Error(payload?.error || "Upload icona fallito");
        return payload.path || `media/${payload.key}`;
    }
    function sameManagedFormValue(left, right, path = "") {
        const normalizeScalar = (value) => {
            if (path === "system.attributes.init.bonus"
                && (value === null || value === undefined || value === "" || Number(value) === 0)) return 0;
            if (typeof value !== "string") return value;
            const clean = value.trim();
            if (!clean || !/^-?(?:\d+(?:\.\d+)?|\.\d+)$/.test(clean)) return value;
            const number = Number(clean);
            return Number.isFinite(number) ? number : value;
        };
        const comparable = (value) => Array.isArray(value) && value.every((entry) => ["string", "number"].includes(typeof entry))
            ? [...value].map(normalizeScalar).map(String).sort((a, b) => a.localeCompare(b))
            : normalizeScalar(value);
        return JSON.stringify(comparable(left)) === JSON.stringify(comparable(right));
    }

    function normalizeManagedChallengeRating(value) {
        if (value === null || value === undefined || value === "") return null;
        if (typeof value === "number") return Number.isFinite(value) ? value : null;
        const text = String(value).trim();
        const fraction = text.match(/^(\d+)\s*\/\s*(\d+)$/);
        if (fraction && Number(fraction[2]) > 0) return Number(fraction[1]) / Number(fraction[2]);
        const numeric = Number(text);
        return Number.isFinite(numeric) ? numeric : text;
    }
    function formatManagedPendingFields(patches = []) {
        const labels = Array.from(new Set(patches.map((patch) => managedActorFieldLabel(patch.path))));
        const visible = labels.slice(0, 4);
        const remainder = labels.length - visible.length;
        return `In attesa di Foundry (${labels.length}): ${visible.join(", ")}${remainder > 0 ? ` e altri ${remainder}` : ""}`;
    }

    function managedActorFieldLabel(path) {
        const labels = {
            name: "Nome",
            "system.attributes.hp.value": "PF attuali",
            "system.attributes.hp.temp": "PF temporanei",
            "system.attributes.hp.max": "PF massimi",
            "system.attributes.hp.tempmax": "Bonus PF massimi",
            "system.attributes.ac.flat": "Classe Armatura",
            ...incomingRollLabels,
            "system.attributes.ac.calc": "Metodo CA",
            "system.attributes.prof": "Competenza",
            "system.attributes.init.bonus": "Iniziativa",
            "system.attributes.movement.walk": "Velocità",
            "system.attributes.movement.fly": "Volo",
            "system.attributes.movement.swim": "Nuoto",
            "system.attributes.movement.climb": "Scalata",
            "system.attributes.movement.burrow": "Scavo",
            "system.attributes.movement.units": "Unità movimento",
            "system.attributes.movement.hover": "Fluttuare",
            "system.details.cr": "CR",
            "system.traits.size": "Taglia",
            "system.traits.dr.value": "Resistenze",
            "system.traits.dr.bypasses": "Resistenze magiche",
            "system.traits.dr.custom": "Nota resistenze",
            "system.traits.dv.value": "Vulnerabilità",
            "system.traits.dv.bypasses": "Vulnerabilità magiche",
            "system.traits.dv.custom": "Nota vulnerabilità",
            "system.traits.di.value": "Immunità",
            "system.traits.di.bypasses": "Immunità magiche",
            "system.traits.di.custom": "Nota immunità",
            "system.traits.ci.value": "Immunità condizioni",
            "system.traits.ci.custom": "Nota condizioni",
            "system.traits.languages.value": "Linguaggi",
            "system.traits.languages.custom": "Nota linguaggi"
        };
        if (labels[path]) return labels[path];
        const abilities = { str: "Forza", dex: "Destrezza", con: "Costituzione", int: "Intelligenza", wis: "Saggezza", cha: "Carisma" };
        const ability = String(path || "").match(/^system\.abilities\.(str|dex|con|int|wis|cha)\.(value|proficient)$/);
        if (ability) return ability[2] === "proficient" ? `TS ${abilities[ability[1]]}` : abilities[ability[1]];
        const skill = String(path || "").match(/^system\.skills\.([a-z0-9_-]+)\.value$/);
        if (skill) return `Abilità ${skill[1].toUpperCase()}`;
        const spell = String(path || "").match(/^system\.spells\.(spell[0-9]|pact)\.(value|spent|max|override)$/);
        if (spell) return `${spell[1] === "pact" ? "Patto" : `Slot livello ${spell[1].replace("spell", "")}`} (${spell[2] === "value" ? "disponibili" : spell[2] === "spent" ? "usati" : "massimi"})`;
        return String(path || "Campo").split(".").pop() || "Campo";
    }
    async function saveManagedActorPresentation(root) {
        if (!currentDocument) return;
        const status = root.querySelector("[data-managed-status]");
        const button = root.querySelector("[data-managed-save]");
        const token = getToken();
        if (!token) return;
        const actorPatches = collectManagedActorPatches(root);
        const presentationChanged = currentCanManageActor && hasManagedPresentationChanges(root, managedEditorSnapshot || currentDocument);
        if (!actorPatches.length && !presentationChanged) {
            status.textContent = "Nessuna modifica da salvare.";
            return true;
        }
        button.disabled = true;
        status.textContent = "Salvataggio...";
        try {
            const latest = await window.CriptaApp.api.get(`api/managed-actors/${encodeURIComponent(currentDocument.worldId)}/${encodeURIComponent(currentDocument.actorId)}`, { token, cache: false });
            if (presentationChanged && (!sameManagedFormValue(latest.data.media, managedEditorSnapshot?.media)
                || !sameManagedFormValue(latest.data.visibility, managedEditorSnapshot?.visibility))) {
                throw new Error("L'aspetto della scheda è cambiato anche online. Le tue modifiche sono conservate; verifica la versione aggiornata prima di sostituirlo.");
            }
            currentDocument = latest.data;
            const next = structuredCloneManaged(currentDocument);

            let revision = Number(currentDocument.revision || 0);
            if (presentationChanged) {
                next.expectedRevision = revision;
                next.media ||= {};
                const visibilityControl = root.querySelector("[data-managed-visibility]");
                if (visibilityControl) {
                    const visibility = visibilityControl.value || "dm";
                    next.visibility = { state: visibility, published: visibility === "public" };
                }
                for (const slot of ["avatar", "token"]) {
                    const file = root.querySelector(`[data-managed-file="${slot}"]`)?.files?.[0];
                    const current = next.media?.[slot] || null;
                    if (!file && slot !== "token") continue;
                    if (!file && !current?.path) continue;
                    const nextRevision = Number(current?.revision || 0) + 1;
                    const path = file ? await uploadSiteSlot(file, slot, next, token, nextRevision) : current.path;
                    next.media[slot] = {
                        ...(file ? {} : current),
                        path,
                        source: file ? "site" : (current.source || "site"),
                        revision: file ? nextRevision : Number(current.revision || 1),
                        ...(slot === "token" ? { presentation: collectManagedMediaPresentation(root, slot, current?.presentation) } : {})
                    };
                }
                for (const slot of ["idle", "hover"]) {
                    if (root.querySelector(`[data-managed-remove="${slot}"]`)?.checked) {
                        next.media[slot] = null;
                        continue;
                    }
                    const file = root.querySelector(`[data-managed-file="${slot}"]`)?.files?.[0];
                    const current = next.media?.[slot] || null;
                    const path = file ? await uploadSiteSlot(file, slot, next, token) : current?.path;
                    if (!path) continue;
                    next.media[slot] = {
                        path,
                        source: "site",
                        revision: Number(current?.revision || 0) + (file ? 1 : 0),
                        presentation: collectManagedMediaPresentation(root, slot, current?.presentation)
                    };
                }
                const cardFile = root.querySelector('[data-managed-file="card"]')?.files?.[0];
                if (root.querySelector('[data-managed-remove="card"]')?.checked) next.media.card = null;
                else if (cardFile) {
                    const path = await uploadSiteSlot(cardFile, "card", next, token);
                    next.media.card = {path, source:"site", revision:Number(next.media.card?.revision || 0) + 1};
                }
                next.media.variants = await collectManagedVariantEdits(root, next, token);
                next.variantSync = true;
                const result = await window.CriptaApp.api.post(`api/managed-actors/${encodeURIComponent(next.worldId)}/${encodeURIComponent(next.actorId)}`, next, { token });
                revision = Number(result.revision || revision);
                managedEditorSnapshot.media = structuredCloneManaged(next.media);
                managedEditorSnapshot.visibility = structuredCloneManaged(next.visibility);
                root.querySelectorAll("[data-managed-file], [data-managed-variant-file], [data-managed-variant-add-file]").forEach((control) => { control.value = ""; });
                root.querySelectorAll("[data-managed-remove]").forEach((control) => { control.checked = false; });
            }
            if (actorPatches.length) {
                await enqueueManagedActorUpdate(actorPatches, revision, token);
                acceptManagedFieldPatches(root, "actor", actorPatches);
            }

            status.textContent = actorPatches.length
                ? formatManagedPendingFields(actorPatches)
                : `Salvato · revisione ${revision}`;
            window.CriptaApp.api.clearCache?.();
            const payload = await window.CriptaApp.api.get(`api/managed-actors/${encodeURIComponent(next.worldId)}/${encodeURIComponent(next.actorId)}`, { token, cache: false });
            currentDocument = payload.data;
            refreshManagedCommandIndicators(root);
            scheduleManagedCommandRefresh(root);
            return true;
        } catch (error) {
            console.error("Salvataggio Managed Actor fallito", error);
            status.textContent = `${error.message || "Salvataggio fallito"} La bozza è conservata.`;
            return false;
        } finally {
            if (button) button.disabled = false;
        }
    }

    function hasManagedPresentationChanges(root, actor) {
        const visibilityControl = root.querySelector("[data-managed-visibility]");
        if (visibilityControl && visibilityControl.value !== String(actor.visibility?.state || "dm")) return true;
        if (["avatar", "token", "card"].some((slot) => root.querySelector(`[data-managed-file="${slot}"]`)?.files?.length)) return true;
        if (root.querySelector('[data-managed-remove="card"]')?.checked) return true;
        const token = actor.media?.token;
        if (token?.path) {
            const presentation = token.presentation || {};
            if (readAdjust(root, "token", "x", 50) !== Number(presentation.x ?? 50)
                || readAdjust(root, "token", "y", 50) !== Number(presentation.y ?? 50)
                || readAdjust(root, "token", "scale", 1) !== Number(presentation.scale ?? 1)) return true;
            if (!managedFrameCirclesEqual(readManagedFrameCircle(root, "token"), presentation.frameCircle)) return true;
        }
        for (const slot of ["idle", "hover"]) {
            if (root.querySelector(`[data-managed-remove="${slot}"]`)?.checked) return true;
            if (root.querySelector(`[data-managed-file="${slot}"]`)?.files?.length) return true;
            const current = actor.media?.[slot];
            if (current?.path) {
                const presentation = current.presentation || {};
                if (readAdjust(root, slot, "x", 50) !== Number(presentation.x ?? 50)
                    || readAdjust(root, slot, "y", 50) !== Number(presentation.y ?? 50)
                    || readAdjust(root, slot, "scale", 1) !== Number(presentation.scale ?? 1)) return true;
                if (!managedFrameCirclesEqual(readManagedFrameCircle(root, slot), presentation.frameCircle)) return true;
            }
        }
        for (const variant of Array.isArray(actor.media?.variants) ? actor.media.variants : []) {
            const id = String(variant.id || "");
            if (!id) continue;
            if (root.querySelector(`[data-managed-variant-remove="${CSS.escape(id)}"]`)?.checked) return true;
            if (root.querySelector(`[data-managed-variant-file="${CSS.escape(id)}"]`)?.files?.length) return true;
            const name = String(root.querySelector(`[data-managed-variant-name="${CSS.escape(id)}"]`)?.value || "").trim();
            const size = Number(root.querySelector(`[data-managed-variant-size="${CSS.escape(id)}"]`)?.value);
            if (name !== String(variant.name || "Variante") || size !== Number(variant.width || 1)) return true;
        }
        return Boolean(root.querySelector("[data-managed-variant-add-file]")?.files?.length);
    }
    function collectManagedActorPatches(root, includeRetry = true) {
        const patches = Array.from(root.querySelectorAll("[data-managed-actor-path]")).map((control) => {
            const path = String(control.dataset.managedActorPath || "");
            const type = String(control.dataset.managedActorType || "text");
            let original = null;
            try { original = JSON.parse(control.dataset.managedActorOriginal || "null"); } catch (_) { original = null; }
            let value;
            if (type === "chip-list") {
                const checked = Array.from(control.querySelectorAll('input[type="checkbox"]:checked')).map((input) => String(input.value || "").trim()).filter(Boolean);
                const other = String(control.querySelector("[data-managed-choice-other]")?.value || "").split(",").map((entry) => entry.trim()).filter(Boolean);
                value = Array.from(new Set([...checked, ...other]));
            }
            else if (type === "damage-matrix") {
                const matrix = control.closest(".managed-damage-matrix");
                const key = String(control.dataset.managedMatrixKey || "");
                const selected = Array.from(matrix?.querySelectorAll("select[data-managed-damage-select]") || [])
                    .filter((select) => String(select.value || "") === key)
                    .map((select) => String(select.dataset.managedDamageType || "").trim())
                    .filter(Boolean);
                const other = String(matrix?.querySelector(`[data-managed-matrix-other="${CSS.escape(key)}"]`)?.value || "").split(",").map((entry) => entry.trim()).filter(Boolean);
                value = Array.from(new Set([...selected, ...other]));
            }
            else if (type === "bypass-magic") {
                const matrix = control.closest(".managed-damage-matrix");
                const key = String(control.dataset.managedMatrixKey || "");
                const assigned = Array.from(matrix?.querySelectorAll("[data-managed-damage-row]") || []).some((row) => {
                    const type = String(row.querySelector("[data-managed-damage-select]")?.dataset.managedDamageType || "");
                    const effect = String(row.querySelector("[data-managed-damage-select]")?.value || "");
                    return ["bludgeoning", "piercing", "slashing"].includes(type) && effect === key;
                });
                if (!assigned) value = Array.isArray(original) ? original : [];
                else {
                    const includesMagical = control.dataset.managedIncludesMagical === "true";
                    value = normalizeManagedTraitValues(original).filter((entry) => entry !== "mgc");
                    if (!includesMagical) value.push("mgc");
                }
            }
            else if (type === "boolean") value = control.checked;
            else if (type === "spell-remaining") {
                const maximum = Math.max(0, Number(control.dataset.managedSpellMax) || 0);
                const remaining = Math.max(0, Math.min(maximum, Number(control.value) || 0));
                value = control.dataset.managedSpellMode === "spent" ? maximum - remaining : remaining;
            }
            else if (type === "number" || type === "select-number") {
                const raw = String(control.value ?? "").trim();
                value = raw === "" ? null : Number(raw);
                if (value !== null && !Number.isFinite(value)) value = original ?? null;
            }
            else if (type === "list") value = String(control.value || "").split(",").map((entry) => entry.trim()).filter(Boolean);
            else value = control.value;
            const originalComparable = path === "system.details.cr" ? normalizeManagedChallengeRating(original) : original;
            if (path === "system.details.cr") value = normalizeManagedChallengeRating(value);
            const command = findManagedActorUpdateCommand();
            const retrying = includeRetry && ["conflict", "failed"].includes(command?.status)
                && (Array.isArray(command?.patches) ? command.patches : []).some((patch) => patch.path === path);
            if (sameManagedFormValue(value, originalComparable, path) && !retrying) return null;
            if (["number", "select-number"].includes(type) && value === null && !Object.hasOwn(incomingRollLabels, path)) {
                if (includeRetry) revealManagedInvalidField(control);
                throw new Error(`Inserisci un valore per ${managedActorFieldLabel(path)}.`);
            }
            if (includeRetry && control.reportValidity && !control.reportValidity()) throw new Error(`Controlla ${managedActorFieldLabel(path)}.`);
            const hasConflictValue = retrying && command?.current && Object.prototype.hasOwnProperty.call(command.current, path);
            const baseline = managedFieldBaselines.get(control);
            const baseValue = hasConflictValue
                ? command.current[path]
                : baseline ? baseline.baseValue : original;
            return { path, value, baseValue: baseValue ?? null };
        }).filter(Boolean);
        const acPatch = patches.find((patch) => patch.path === "system.attributes.ac.flat");
        const currentAcMethod = String(readManagedActorBaseValue("system.attributes.ac.calc", managedEditorSnapshot || currentDocument) || "");
        if (acPatch && !patches.some((patch) => patch.path === "system.attributes.ac.calc") && !["flat", "natural"].includes(currentAcMethod)) {
            patches.push({ path: "system.attributes.ac.calc", value: "flat", baseValue: currentAcMethod || null });
        }
        return patches;
    }

    function readManagedActorBaseValue(path, source = currentDocument) {
        const customCurrency = String(path || "").match(/^flags\.khuzoe-merchant\.wallet\.([a-z0-9_-]+)$/);
        if (customCurrency) return source?.definition?.currency?.[customCurrency[1]];
        const nativeCurrency = String(path || "").match(/^system\.currency\.([a-z0-9_-]+)$/);
        if (nativeCurrency) return source?.definition?.currency?.[nativeCurrency[1]];
        if (path === "name") return source?.name;
        if (path === "system.attributes.hp.value") return source?.runtime?.hp?.value;
        if (path === "system.attributes.hp.temp") return source?.runtime?.hp?.temp;
        const spell = String(path || "").match(/^system\.spells\.(spell[0-9]|pact)\.(value|spent|max|override)$/);
        if (spell) {
            if (["value", "spent"].includes(spell[2])) return source?.runtime?.spellSlots?.[spell[1]]?.[spell[2]];
            return source?.definition?.spellSlots?.[spell[1]]?.[spell[2]];
        }
        const keys = String(path || "").replace(/^system\./, "").split(".").filter(Boolean);
        return keys.reduce((value, key) => value?.[key], source?.definition);
    }

    async function enqueueManagedActorUpdate(patches, expectedRevision, token) {
        const response = await postManagedActorCommand({
            kind: "actor.update",
            expectedRevision,
            patches
        }, token);
        const commands = Array.isArray(currentDocument.sync?.commands) ? currentDocument.sync.commands : [];
        currentDocument.sync = {
            ...(currentDocument.sync || {}),
            queueVersion: response.queueVersion,
            commands: [...commands.filter((command) => command.kind !== "actor.update"), response.command]
        };
        return response;
    }

    async function collectManagedVariantEdits(root, actor, token) {
        const variants = [];
        for (const variant of Array.isArray(actor.media?.variants) ? actor.media.variants : []) {
            const id = String(variant.id || "");
            if (!id || root.querySelector(`[data-managed-variant-remove="${CSS.escape(id)}"]`)?.checked) continue;
            const size = Math.max(.5, Math.min(12, Number(root.querySelector(`[data-managed-variant-size="${CSS.escape(id)}"]`)?.value) || 1));
            const file = root.querySelector(`[data-managed-variant-file="${CSS.escape(id)}"]`)?.files?.[0];
            const name = String(root.querySelector(`[data-managed-variant-name="${CSS.escape(id)}"]`)?.value || variant.name || "Variante").trim();
            const changed = Boolean(file) || name !== String(variant.name || "Variante") || size !== Number(variant.width || 1) || size !== Number(variant.height || variant.width || 1);
            const nextRevision = Number(variant.revision || 1) + (changed ? 1 : 0);
            const path = file ? await uploadManagedVariant(file, id, actor, token, nextRevision) : variant.path;
            variants.push({
                ...variant,
                name,
                width: size,
                height: size,
                path,
                source: changed ? "site" : variant.source,
                revision: nextRevision
            });
        }
        const addFile = root.querySelector("[data-managed-variant-add-file]")?.files?.[0];
        if (addFile) {
            const id = `variant-site-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
            const size = Math.max(.5, Math.min(12, Number(root.querySelector("[data-managed-variant-add-size]")?.value) || 1));
            const path = await uploadManagedVariant(addFile, id, actor, token, 1);
            variants.push({ id, name: String(root.querySelector("[data-managed-variant-add-name]")?.value || "Nuova variante").trim(), width: size, height: size, path, source: "site", revision: 1 });
        }
        return variants;
    }


    async function uploadManagedVariant(file, id, actor, token, revision = 1) {
        const blob = await fileToWebp(file, 2048);
        const folder = `managed-actors/${sanitizeId(actor.worldId)}/${sanitizeId(actor.actorId)}/variants`;
        const filename = `${sanitizeId(id)}-site-r${Math.max(1, Math.floor(Number(revision) || 1))}.webp`;
        const form = new FormData();
        form.set("campaignId", window.CriptaApp.campaigns.currentId());
        form.set("folder", folder);
        form.set("filename", filename);
        form.set("file", new File([blob], filename, { type: "image/webp" }));
        const url = new URL(window.CriptaApp.urls.api("media/upload"));
        url.searchParams.set("folder", folder);
        url.searchParams.set("campaign", window.CriptaApp.campaigns.currentId());
        const response = await fetch(url.toString(), { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form });
        const payload = await response.json().catch(() => null);
        if (!response.ok || payload?.ok === false) throw new Error(payload?.error || "Upload variante fallito");
        return payload.path || `media/${payload.key}`;
    }

    async function uploadSiteSlot(file, slot, actor, token, revision = 1) {
        const baseSlot = ["avatar", "token"].includes(slot);
        const blob = await fileToWebp(file, slot === "token" ? 2048 : slot === "card" ? 1888 : 1600);
        const folder = `managed-actors/${sanitizeId(actor.worldId)}/${sanitizeId(actor.actorId)}/${baseSlot ? "base" : "site"}`;
        const filename = slot === "card" ? `card-${crypto.randomUUID()}.webp` : baseSlot ? `${slot}-site-r${Math.max(1, Math.floor(Number(revision) || 1))}.webp` : `${slot}.webp`;
        const form = new FormData();
        form.set("campaignId", window.CriptaApp.campaigns.currentId());
        form.set("folder", folder);
        form.set("filename", filename);
        form.set("file", new File([blob], filename, { type: "image/webp" }));
        const url = new URL(window.CriptaApp.urls.api("media/upload"));
        url.searchParams.set("folder", folder);
        url.searchParams.set("campaign", window.CriptaApp.campaigns.currentId());
        const response = await fetch(url.toString(), { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form });
        const payload = await response.json().catch(() => null);
        if (!response.ok || payload?.ok === false) throw new Error(payload?.error || `Upload ${slot} fallito`);
        return payload.path || `media/${payload.key}`;
    }

    async function fileToWebp(file, maxDimension, mirrorVertically = false) {
        const bitmap = await createImageBitmap(file);
        const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        const height = Math.max(1, Math.round(bitmap.height * scale));
        canvas.height = mirrorVertically ? height * 2 : height;
        const context = canvas.getContext("2d", { alpha: true });
        context.drawImage(bitmap, 0, 0, canvas.width, height);
        if (mirrorVertically) {
            context.translate(0, canvas.height);
            context.scale(1, -1);
            context.drawImage(bitmap, 0, 0, canvas.width, height);
        }
        bitmap.close?.();
        return new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Conversione WebP fallita")), "image/webp", .9));
    }


    function collectManagedMediaPresentation(root, slot, current = {}) {
        const presentation = {
            ...(current && typeof current === "object" ? current : {}),
            x: readAdjust(root, slot, "x", 50),
            y: readAdjust(root, slot, "y", 50),
            scale: readAdjust(root, slot, "scale", 1)
        };
        const circle = readManagedFrameCircle(root, slot);
        if (circle) presentation.frameCircle = circle;
        else delete presentation.frameCircle;
        return presentation;
    }
    function readAdjust(root, slot, key, fallback) {
        const value = Number(root.querySelector(`[data-managed-adjust="${slot}:${key}"]`)?.value);
        return Number.isFinite(value) ? value : fallback;
    }

    function renderImage(path, alt) {
        return path ? `<img src="${escapeAttr(resolveMedia(path))}" alt="${escapeAttr(alt || "")}" loading="lazy" decoding="async">` : '<div class="managed-entry-icon"><i class="fas fa-user"></i></div>';
    }

    function resolveMedia(path, entity = null) {
        let imagePath = String(path || "");
        const changedDraftIcon = entity && typeof entity.draft?.img === "string" && entity.draft.img !== entity.base?.img;
        if (entity && !changedDraftIcon) {
            if (entity.type === "Item") {
                const items = Array.isArray(currentDocument?.definition?.items) ? currentDocument.definition.items : [];
                const entry = entity.target?.id ? items.find((item) => String(item.itemId || "") === String(entity.target.id)) : null;
                imagePath = entry?.media?.icon?.path || imagePath || entry?.definition?.img || "";
            } else if (entity.type === "Actor") {
                imagePath = currentDocument?.media?.avatar?.path || currentDocument?.media?.token?.path || imagePath;
            }
        }
        return window.CriptaApp.utils.resolveImageUrl(imagePath);
    }

    function getToken() {
        return String(window.CriptaDiscordAuth?.getToken?.() || window.CriptaApp?.auth?.getToken?.() || "").trim();
    }

    function buildActorBackLink(actor) {
        const ownerCharacterId = String(actor?.ownerCharacterId || "").trim();
        const relationshipType = getManagedActorRelationshipType(actor);
        const campaignId = window.CriptaApp?.campaigns?.currentId?.() || "";
        const target = new URL(relationshipType === "player" ? "../giocatori.html" : (relationshipType === "companion" && ownerCharacterId ? "./character.html" : "../npcs.html"), window.location.href);
        if (relationshipType === "companion" && ownerCharacterId) {
            target.searchParams.set("id", ownerCharacterId);
            target.searchParams.set("type", "player");
        }
        if (campaignId && campaignId !== "cripta-di-sangue") target.searchParams.set("campaign", campaignId);
        return `${target.pathname}${target.search}`;
    }

    function formatUpdatedAt(value) {
        const date = new Date(value || "");
        if (!Number.isFinite(date.getTime())) return "ultimo aggiornamento";
        return new Intl.DateTimeFormat("it-IT", {
            day: "2-digit",
            month: "short",
            hour: "2-digit",
            minute: "2-digit"
        }).format(date);
    }
    function formatDetails(details) {
        const type = typeof details.type === "object" ? details.type.value || details.type.label : details.type;
        const race = typeof details.race === "object" ? details.race.name : details.race;
        const typeLabels = { undead: "Non morto", humanoid: "Umanoide", aberration: "Aberrazione", beast: "Bestia", celestial: "Celestiale", construct: "Costrutto", dragon: "Drago", elemental: "Elementale", fey: "Fatato", fiend: "Immondo", giant: "Gigante", monstrosity: "Mostruosità", ooze: "Melma", plant: "Vegetale" };
        const alignmentLabels = { "lawful good": "Legale Buono", "neutral good": "Neutrale Buono", "chaotic good": "Caotico Buono", "lawful neutral": "Legale Neutrale", neutral: "Neutrale", "chaotic neutral": "Caotico Neutrale", "lawful evil": "Legale Malvagio", "neutral evil": "Neutrale Malvagio", "chaotic evil": "Caotico Malvagio", unaligned: "Senza allineamento" };
        const translatedType = typeLabels[String(type || "").toLowerCase()] || type;
        const translatedAlignment = alignmentLabels[String(details.alignment || "").toLowerCase()] || details.alignment;
        return [race, translatedType, translatedAlignment].filter(Boolean).join(" · ");
    }

    function formatVisibility(visibility) {
        return ({ dm: "solo DM", owners: "proprietari", players: "giocatori", public: "pubblico" })[visibility?.state] || "solo DM";
    }

    function formatMovement(movement) {
        if (!movement || typeof movement !== "object") return movement || "";
        const labels = { walk: "Terra", fly: "Volo", swim: "Nuoto", climb: "Scalata", burrow: "Scavo" };
        return Object.entries(movement).filter(([, value]) => Number(value) > 0).map(([key, value]) => `${labels[key] || key} ${value}`).join(", ");
    }

    function formatTrait(value) {
        if (!value) return "";
        if (Array.isArray(value)) return value.map((entry) => typeof entry === "object" ? entry.value || entry.name : entry).filter(Boolean).map(formatManagedTraitValue).join(", ");
        if (typeof value === "object") {
            const values = Array.isArray(value.value) ? value.value : [];
            return [...values.map(formatManagedTraitValue), value.custom].filter(Boolean).join(", ");
        }
        return formatManagedTraitValue(value);
    }

    function formatManagedTraitValue(value) {
        const labels = {
            acid: "acido", bludgeoning: "contundente", cold: "freddo", fire: "fuoco", force: "forza", lightning: "fulmine", necrotic: "necrotico", piercing: "perforante", poison: "veleno", psychic: "psichico", radiant: "radioso", slashing: "tagliente", thunder: "tuono",
            blinded: "accecato", charmed: "affascinato", deafened: "assordato", exhaustion: "indebolimento", frightened: "spaventato", grappled: "afferrato", incapacitated: "incapacitato", invisible: "invisibile", paralyzed: "paralizzato", petrified: "pietrificato", poisoned: "avvelenato", prone: "prono", restrained: "trattenuto", stunned: "stordito", unconscious: "privo di sensi",
            abyssal: "Abissale", celestial: "Celestiale", common: "Comune", deep: "Gergo delle Profondità", draconic: "Draconico", dwarvish: "Nanico", elvish: "Elfico", giant: "Gigante", gnomish: "Gnomesco", goblin: "Goblin", halfling: "Halfling", infernal: "Infernale", orc: "Orchesco", primordial: "Primordiale", sylvan: "Silvano", undercommon: "Sottocomune"
        };
        const text = String(value || "").trim();
        return labels[text.toLowerCase()] || text.replace(/[_-]+/g, " ");
    }

    function formatEntryMeta(entry) {
        const def = entry.definition || {};
        if (entry.type === "spell") {
            const schools = { abj: "Abiurazione", con: "Evocazione", div: "Divinazione", enc: "Ammaliamento", evo: "Invocazione", ill: "Illusione", nec: "Necromanzia", trs: "Trasmutazione" };
            return [Number(def.level || 0) ? `Livello ${def.level}` : "Trucchetto", schools[String(def.school || "").toLowerCase()] || def.school].filter(Boolean).join(" · ");
        }
        const typeLabels = { weapon: "Attacco", feat: "Capacità", equipment: "Equipaggiamento", consumable: "Consumabile", loot: "Oggetto", tool: "Strumento", container: "Contenitore" };
        const rarityLabels = { common: "Comune", uncommon: "Non comune", rare: "Raro", veryRare: "Molto raro", legendary: "Leggendario", artifact: "Artefatto" };
        return [typeLabels[entry.type] || entry.type, rarityLabels[def.rarity] || def.rarity, def.equipped ? "Equipaggiato" : ""].filter(Boolean).join(" · ");
    }

    function formatManagedVariantName(value) {
        let text = String(value || "Variante").trim();
        const actorFirstName = sanitizeId(currentDocument?.name || "").split("-")[0];
        if (actorFirstName) text = text.replace(new RegExp(`^${actorFirstName}-`, "i"), "");
        text = text.replace(/-token(?:-new)?(?:-webp)?$/i, "").replace(/[_-]+/g, " ").trim();
        return text ? text.charAt(0).toUpperCase() + text.slice(1) : "Variante";
    }

    function getManagedAbilitySave(value = {}) {
        if (value.save !== undefined && value.save !== null && value.save !== "" && Number.isFinite(Number(value.save))) return Number(value.save);
        const modifier = Number(value.mod || 0);
        const proficiency = Number(value.proficient || 0);
        const proficiencyBonus = Number(currentDocument?.definition?.attributes?.prof || 0);
        return modifier + (proficiency * proficiencyBonus);
    }

    function formatManagedStatValue(entry) {
        if (entry.type === "select" && Array.isArray(entry.options)) {
            return String(entry.options.find(([value]) => String(value) === String(entry.value))?.[1] || entry.value || "—");
        }
        return String(entry.value ?? "—");
    }
    function formatSigned(value) {
        const number = Number(value);
        return Number.isFinite(number) ? `${number >= 0 ? "+" : ""}${number}` : "—";
    }

    function readNumber(value) {
        const number = Number(value);
        return Number.isFinite(number) ? number : value;
    }

    function htmlToText(value, entry = null) {
        const documentValue = new DOMParser().parseFromString(String(value || ""), "text/html");
        documentValue.body.querySelectorAll("table").forEach((table) => {
            const rows = Array.from(table.querySelectorAll("tr")).map((row) => (
                Array.from(row.children)
                    .filter((cell) => ["TH", "TD"].includes(cell.tagName))
                    .map((cell) => String(cell.textContent || "").replace(/\s+/g, " ").trim())
                    .filter(Boolean)
                    .join(" | ")
            )).filter(Boolean);
            table.replaceWith(documentValue.createTextNode(`${rows.join(" - ")}\n`));
        });
        documentValue.body.querySelectorAll("br").forEach((node) => node.replaceWith(documentValue.createTextNode("\n")));
        documentValue.body.querySelectorAll("li").forEach((node) => {
            node.insertBefore(documentValue.createTextNode("- "), node.firstChild);
            node.append(documentValue.createTextNode("\n"));
        });
        documentValue.body.querySelectorAll("p, h1, h2, h3, h4, h5, h6").forEach((node) => node.append(documentValue.createTextNode("\n")));
        const text = String(documentValue.body.textContent || "")
            .replace(/(\]|\})(?=@[\w-]+\[)/g, "$1 ")
            .replace(/&(?:amp;)?Reference\[([^\]]+)\]/gi, (_, reference) => simplifyFoundryReference(reference))
            .replace(/@([\w-]+)\[([^\]]+)\](?:\{([^}]+)\})?/gi, (_, kind, target, explicitLabel) => resolveManagedFoundryLink(kind, target, explicitLabel))
            .replace(/\[\[(?:\/([\w-]+)\s+)?([^\]]+)\]\](?:\{([^}]+)\})?/gi, (_, command, args, explicitLabel) => formatManagedInlineRoll(command, args, explicitLabel, entry))
            .replace(/[ \t\f\v]+/g, " ")
            .replace(/ *\n */g, "\n")
            .replace(/\n{3,}/g, "\n\n")
            .trim();
        return resolveManagedDescriptionFormulas(text, entry);
    }

    function normalizeManagedFoundryUuid(value) {
        const uuid = String(value || "").trim().split("#")[0];
        // Older Foundry compendium links omit the document type.
        return /^Compendium\.[^.]+\.[^.]+\.[^.]+$/.test(uuid)
            ? uuid.replace(/\.([^.]+)$/, ".Item.$1") : uuid;
    }

    function findManagedLinkedItem(target, actor = currentDocument) {
        const uuid = normalizeManagedFoundryUuid(target);
        if (!uuid) return null;
        const entries = Array.isArray(actor?.definition?.items) ? actor.definition.items : [];
        const relativeId = uuid.match(/^\.(?:Item\.)?([^.]+)$/)?.[1];
        if (relativeId) return entries.find((entry) => entry.itemId === relativeId) || null;
        const actorUuid = actor?.actorUuid || (actor?.foundryActorId ? `Actor.${actor.foundryActorId}` : "");
        const direct = entries.find((entry) => normalizeManagedFoundryUuid(entry.uuid) === uuid
            || (actorUuid && `${actorUuid}.Item.${entry.itemId}` === uuid));
        if (direct) return direct;
        return entries.find((entry) => normalizeManagedFoundryUuid(entry.sourceId) === uuid) || null;
    }

    function getManagedVisibleEntries(actor = currentDocument) {
        const entries = Array.isArray(actor?.definition?.items) ? actor.definition.items : [];
        return entries.filter((entry) => {
            if (entry.type !== "spell") return true;
            // D&D5e creates cache Items for Cast activities. Follow its spellbook
            // setting; never merge ordinary spells merely because names match.
            const cachedFor = String(entry.cachedFor || "");
            if (cachedFor) {
                const link = cachedFor.match(/^(.*)\.Activity\.([^.]+)$/);
                const owner = link && findManagedLinkedItem(link[1], actor);
                const activity = owner?.definition?.activities?.[link?.[2]];
                if (activity?.type === "cast") return activity.spell?.spellbook === true;
                return true; // Keep orphaned/unknown cache records inspectable.
            }
            // Snapshots exported before cachedFor was included still contain the
            // native cache enchantment. Require the original and a Cast reference.
            const cacheEffect = entry.definition?.effects?.some((effect) => effect._id === "dnd5espellchange" && effect.type === "enchantment");
            if (!cacheEffect || !entry.sourceId) return true;
            const original = findManagedLinkedItem(entry.sourceId, actor);
            if (!original || original === entry || original.type !== "spell") return true;
            const casts = entries.flatMap((item) => Object.values(item.definition?.activities || {}))
                .filter((activity) => activity?.type === "cast" && findManagedLinkedItem(activity.spell?.uuid, actor) === original);
            return !casts.length || casts.some((activity) => activity.spell?.spellbook === true);
        });
    }

    function resolveManagedFoundryLink(kind, target, explicitLabel = "") {
        if (String(explicitLabel || "").trim()) return String(explicitLabel).trim();
        const rawTarget = String(target || "").trim();
        if (String(kind || "").toLowerCase() !== "uuid") return rawTarget.split("|")[0].replace(/[_-]+/g, " ").trim();
        const item = findManagedLinkedItem(rawTarget);
        if (item?.name) return String(item.name);
        const entries = currentDocument?.definition?.items || [];
        for (const entry of entries) {
            const links = entry.descriptionLinks;
            if (links && Object.hasOwn(links, rawTarget) && typeof links[rawTarget] === "string" && links[rawTarget].trim()) return links[rawTarget].trim();
        }
        return "Elemento collegato";
    }

    function simplifyFoundryReference(reference) {
        const content = String(reference || "").trim();
        const match = content.match(/[a-z0-9_-]+\s*=\s*("[^"]+"|'[^']+'|[^\s,\]|]+)/i);
        const rawValue = match?.[1] || content.replace(/^[a-z0-9_-]+\s*=\s*/i, "");
        return String(rawValue || "").trim().replace(/^["']|["']$/g, "").replace(/[_-]+/g, " ").trim();
    }

    function managedDescriptionFormulaValue(reference, entry = null) {
        const path = reference.replace(/^@(?:system\.)?/i, "").toLowerCase();
        const actor = currentDocument?.definition || {}, labels = { str: "Forza", dex: "Destrezza", con: "Costituzione", int: "Intelligenza", wis: "Saggezza", cha: "Carisma" };
        const number = value => ["number", "string"].includes(typeof value) && String(value).trim() !== "" && Number.isFinite(Number(value)) ? Number(value) : null;
        const ability = path.match(/^abilities\.(str|dex|con|int|wis|cha)\.(mod|value)$/);
        if (ability) {
            const data = actor.abilities?.[ability[1]], direct = number(data?.[ability[2]]), score = number(data?.value);
            return direct ?? (ability[2] === "mod" && score !== null ? Math.floor((score - 10) / 2) : `${ability[2] === "mod" ? "modificatore di " : "punteggio di "}${labels[ability[1]]} non disponibile`);
        }
        if (["prof", "attributes.prof"].includes(path)) return number(actor.attributes?.prof) ?? "competenza non disponibile";
        if (path === "mod") {
            const activities = Object.values(entry?.definition?.activities || {}), choices = [...new Set(activities.map(activity => activity.attack?.ability).filter(key => Object.hasOwn(labels, key)))];
            const key = entry?.definition?.attack?.ability || entry?.definition?.ability || (choices.length === 1 ? choices[0] : "") || (entry?.type === "spell" ? actor.attributes?.spellcasting : "");
            return Object.hasOwn(labels, key) ? managedDescriptionFormulaValue(`@abilities.${key}.mod`, entry) : "modificatore della caratteristica non disponibile";
        }
        const values = { "details.cr": actor.details?.cr, "details.level": actor.details?.level, "item.level": entry?.definition?.level, "item.quantity": entry?.definition?.quantity, "item.uses.max": entry?.definition?.uses?.max };
        return Object.hasOwn(values, path) ? number(values[path]) ?? "valore non disponibile" : reference;
    }

    // Only deterministic arithmetic is interpreted. No eval, JavaScript or dice
    // rolls; unknown data stays visible instead of silently becoming zero.
    function calculateManagedDescriptionFormula(source) {
        const tokens = String(source).match(/(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?|[a-z]+|[^\s]/gi) || [];
        if (tokens.length > 256) return null;
        let index = 0, depth = 0;
        const functions = { floor: Math.floor, ceil: Math.ceil, round: Math.round, abs: Math.abs, min: Math.min, max: Math.max };
        const factor = () => {
            if (++depth > 32) throw new Error("depth");
            let result, token = tokens[index++];
            if (token === "+" || token === "-") result = (token === "-" ? -1 : 1) * factor();
            else if (token === "(") { result = sum(); if (tokens[index++] !== ")") throw new Error("parenthesis"); }
            else if (Object.hasOwn(functions, token)) {
                if (tokens[index++] !== "(") throw new Error("function");
                const args = [sum()]; while (tokens[index] === ",") { index++; args.push(sum()); }
                if (tokens[index++] !== ")" || !["min", "max"].includes(token) && args.length !== 1) throw new Error("arguments");
                result = functions[token](...args);
            } else if (token && /^(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i.test(token)) result = Number(token);
            else throw new Error("token");
            depth--; return result;
        };
        const product = () => { let result = factor(); while (["*", "/", "%"].includes(tokens[index])) { const op = tokens[index++], right = factor(); result = op === "*" ? result * right : op === "/" ? result / right : result % right; } return result; };
        const sum = () => { let result = product(); while (["+", "-"].includes(tokens[index])) { const op = tokens[index++], right = product(); result = op === "+" ? result + right : result - right; } return result; };
        try { const value = sum(); if (index !== tokens.length || !Number.isFinite(value)) return null; const rounded = Math.round(value * 1e10) / 1e10; return Number.isFinite(rounded) && (rounded !== 0 || value === 0) ? rounded : value; } catch { return null; }
    }

    function resolveManagedDescriptionFormulas(value, entry = null) {
        const reference = /(?<![\w@])@[a-z_]\w*(?:\.[a-z0-9_]\w*)*/gi;
        const tokens = String(value ?? "").match(/(?<![\w@])@[a-z_]\w*(?:\.[a-z0-9_]\w*)*|\b\d*d(?:\d+|%)[a-z0-9<=>!]*|(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?|\b(?:floor|ceil|round|abs|min|max)\b|[()+\-*/%,]|\s+|[\s\S]/gi) || [];
        let result = "", expression = "";
        const flush = () => {
            if (!expression) return;
            let complete = true;
            const resolved = expression.replace(reference, raw => { const value = managedDescriptionFormulaValue(raw, entry); if (typeof value !== "number") complete = false; return typeof value === "number" ? `(${value})` : value; });
            if (resolved === expression) result += expression;
            else {
                const prefix = resolved.match(/^[,\s]+/)?.[0] || "";
                let suffix = resolved.slice(prefix.length).match(/[,\s]+$/)?.[0] || "", core = resolved.slice(prefix.length, resolved.length - suffix.length);
                let extraClosings = (core.match(/\)/g) || []).length - (core.match(/\(/g) || []).length;
                while (extraClosings-- > 0 && /\)\s*$/.test(core)) { const closing = core.match(/\)\s*$/)[0]; core = core.slice(0, -closing.length); suffix = closing + suffix; }
                let calculated = complete && !/\d*d(?:\d+|%)/i.test(expression) ? calculateManagedDescriptionFormula(core) : null;
                // Preserve the die and combine only its deterministic bonus.
                // Multiplication of a whole roll and multiple dice stay literal.
                const die = complete && core.trim().match(/^(\d*d(?:\d+|%)[a-z0-9<=>!]*)(\s*[+-][\s\S]+)$/i);
                if (die) { const bonus = calculateManagedDescriptionFormula(die[2]); if (bonus !== null) calculated = `${die[1]}${bonus ? ` ${bonus < 0 ? "-" : "+"} ${Math.abs(bonus)}` : ""}`; }
                result += calculated === null ? expression.replace(reference, raw => String(managedDescriptionFormulaValue(raw, entry))) : `${prefix}${typeof calculated === "number" && /^\s*\+/.test(core) && calculated >= 0 ? "+" : ""}${calculated}${suffix}`;
            }
            expression = "";
        };
        for (const token of tokens) {
            if (/^@|^\s+$|^[()+\-*/%,]$|^(?:\d|\.\d)|^(?:floor|ceil|round|abs|min|max)$/i.test(token)) expression += token;
            else { flush(); result += token; }
        }
        flush(); return result;
    }

    function formatManagedInlineRoll(command, args, explicitLabel = "", entry = null) {
        if (String(explicitLabel || "").trim()) return String(explicitLabel).trim();
        const rawArgs = String(args || "").trim();
        const values = Object.fromEntries(Array.from(rawArgs.matchAll(/([a-z0-9_-]+)=("[^"]+"|'[^']+'|[^\s]+)/gi)).map((match) => [match[1].toLowerCase(), match[2].replace(/^["']|["']$/g, "")]));
        const abilityLabels = { str: "Forza", dex: "Destrezza", con: "Costituzione", int: "Intelligenza", wis: "Saggezza", cha: "Carisma" };
        const ability = abilityLabels[String(values.ability || "").toLowerCase()] || values.ability || "";
        const dc = values.dc ? ` CD ${resolveManagedDescriptionFormulas(values.dc, entry)}` : "";
        const normalizedCommand = String(command || "").toLowerCase();
        if (normalizedCommand === "save") return `TS${ability ? ` ${ability}` : ""}${dc}`.trim();
        if (normalizedCommand === "check") return `Prova${ability ? ` ${ability}` : ""}${dc}`.trim();
        return resolveManagedDescriptionFormulas(rawArgs.split(/\s+(?=[a-z0-9_-]+=)/i)[0].trim() || rawArgs, entry);
    }

    function buildManagedDescriptionEditorHtml(value) {
        const withTokens = String(value || "")
            .replace(/&(?:amp;)?Reference\[([^\]]+)\]/gi, (raw, reference) => buildManagedFoundryToken(raw, simplifyFoundryReference(reference), "reference"))
            .replace(/@([\w-]+)\[([^\]]+)\](?:\{([^}]+)\})?/gi, (raw, kind, target, explicitLabel) => buildManagedFoundryToken(raw, resolveManagedFoundryLink(kind, target, explicitLabel), "link"))
            .replace(/\[\[(?:\/([\w-]+)\s+)?([^\]]+)\]\](?:\{([^}]+)\})?/gi, (raw, command, args, explicitLabel) => buildManagedFoundryToken(raw, formatManagedInlineRoll(command, args, explicitLabel), "roll"));
        const parsed = new DOMParser().parseFromString(withTokens, "text/html");
        parsed.body.querySelectorAll("script, style, iframe, object, embed").forEach((node) => node.remove());
        parsed.body.querySelectorAll("*").forEach((node) => Array.from(node.attributes).forEach((attribute) => {
            if (/^on/i.test(attribute.name)) node.removeAttribute(attribute.name);
        }));
        return parsed.body.innerHTML;
    }

    function buildManagedFoundryToken(raw, label, type) {
        return `<span class="managed-foundry-token managed-foundry-token--${escapeAttr(type)}" contenteditable="false" data-foundry-raw="${escapeAttr(raw)}">${escapeHtml(label || "Elemento collegato")}</span>`;
    }

    function serializeManagedDescriptionEditor(editor) {
        const clone = editor.cloneNode(true);
        const replacements = [];
        clone.querySelectorAll("[data-foundry-raw]").forEach((node, index) => {
            const placeholder = `__KHUZOE_FOUNDRY_TOKEN_${index}__`;
            replacements.push([placeholder, String(node.getAttribute("data-foundry-raw") || "")]);
            node.replaceWith(document.createTextNode(placeholder));
        });
        let html = clone.innerHTML.trim();
        for (const [placeholder, raw] of replacements) html = html.replace(placeholder, () => raw);
        return html;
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

    function formatManagedPreview(value) {
        return escapeHtml(resolveManagedDescriptionFormulas(value)).replace(/\n/g, "<br>");
    }
    function stripManagedDuplicateHeading(value, name) {
        const text = String(value || "").trim();
        const escapedName = String(name || "").trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        if (!escapedName) return text;
        const stripped = text.replace(new RegExp(`^${escapedName}\\.?\\s*`, "i"), "").trim();
        return stripped || text;
    }

    function truncatePreview(value, limit = 360) {
        const text = String(value || "").trim();
        if (text.length <= limit) return text;
        const clipped = text.slice(0, Math.max(0, limit - 1)).replace(/\s+\S*$/, "").trim();
        return `${clipped || text.slice(0, limit - 1).trim()}...`;
    }

    function sanitizeId(value) {
        return String(value || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9_-]+/g, "-").replace(/-+/g, "-").replace(/^-+|-+$/g, "").slice(0, 96);
    }

    function escapeHtml(value) {
        return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
    }

    function escapeAttr(value) {
        return escapeHtml(value);
    }
})();
