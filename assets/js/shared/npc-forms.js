(() => {
    let returningToForm = null;

    function mount(root, { group, selected, owner, canManage, token, escape, hasDraft }) {
        const forms = group?.forms || [];
        if (forms.length < 2 && !canManage) return;
        const ownerKey = `${owner.worldId}:${owner.actorId}`;
        const path = `api/managed-actors/${encodeURIComponent(owner.worldId)}/${encodeURIComponent(owner.actorId)}/forms`;
        const selectedIndex = forms.findIndex(form => form.key === selected?.key);
        const shell = document.createElement("section");
        shell.id = "managed-npc-forms";
        shell.className = "npc-forms-shell";
        shell.setAttribute("aria-label", "Forme del personaggio");
        const button = (action, label, icon = "") => `<button type="button" class="nf-button" data-action="${action}">${icon ? `<i class="fas fa-${icon}" aria-hidden="true"></i>` : ""}${label}</button>`;
        function formUrl(key, managing = false) {
            const url = new URL(location.href);
            url.searchParams.set("world", owner.worldId);
            url.searchParams.set("actor", owner.actorId);
            url.searchParams.delete("profile");
            if (key) url.searchParams.set("form", key);
            else url.searchParams.delete("form");
            if (managing) url.hash = shell.id;
            else if (url.hash === "#" + shell.id) url.hash = "";
            return url;
        }

        function arrow(step) {
            const target = forms[(selectedIndex + step + forms.length) % forms.length];
            const label = (step < 0 ? "Forma precedente" : "Forma successiva") + " · " + target.label;
            return `<a class="nf-arrow" data-step="${step}" href="${escape(formUrl(target.key).href)}" aria-label="${escape(label)}" aria-describedby="npc-form-caption" title="${escape(label)}"><span aria-hidden="true"></span></a>`;
        }
        let viewer = "";
        if (selected) {
            const state = selected.current ? "Forma attuale" : selected.past ? "Forma passata" : "Forma alternativa";
            const imagePath = selected.media?.token?.path || selected.media?.avatar?.path;
            const artwork = imagePath && window.CriptaApp.utils.resolveImageUrl(imagePath);
            viewer = `<div class="npc-form-switch" role="group" aria-label="Sfoglia le forme">
                ${forms.length > 1 ? arrow(-1) : ""}
                <div class="nf-slide" data-form-key="${escape(selected.key)}">
                    ${artwork ? `<img class="nf-token" src="${escape(artwork)}" alt="">` : ""}
                    <div class="nf-caption" id="npc-form-caption"><span class="nf-state${selected.current ? " is-current" : ""}">${state}</span>
                    <strong class="nf-name">${escape(selected.label)}</strong></div>
                    <span class="nf-count" aria-label="Forma ${selectedIndex + 1} di ${forms.length}">${selectedIndex + 1} / ${forms.length}</span>
                </div>${forms.length > 1 ? arrow(1) : ""}
            </div>`;
        }
        shell.innerHTML = `<div class="nf-bar">${viewer}
            ${canManage ? `<div class="nf-tools">
                ${selected ? button("edit", "Modifica", "pen") : ""}
                ${button("add", "Aggiungi forma", "plus")}
            </div>` : ""}</div>
            ${canManage ? '<div class="npc-forms-manager" id="npc-forms-manager" hidden></div>' : ""}
            <p class="nf-status" role="status"></p>`;
        const breadcrumb = root.querySelector(".managed-actor-breadcrumb");
        if (breadcrumb) breadcrumb.after(shell);
        else root.prepend(shell);
        shell.querySelector(".nf-token")?.addEventListener("error", event => { event.target.hidden = true; });
        const status = shell.querySelector(".nf-status");
        const manager = shell.querySelector(".npc-forms-manager");
        let pending = false;
        let mode = "";
        let candidates;

        function canLeave() {
            if (pending) return false;
            if (!hasDraft()) return true;
            status.textContent = "Salva o annulla le modifiche della scheda prima di cambiare forma.";
            return false;
        }
        const rail = shell.querySelector(".npc-form-switch");
        rail?.addEventListener("click", event => {
            const link = event.target.closest("[data-step]");
            if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            if (!canLeave()) { event.preventDefault(); return; }
            returningToForm = { key: new URL(link.href).searchParams.get("form"), owner: ownerKey, step: link.dataset.step };
        });
        rail?.addEventListener("keydown", event => {
            if (!["ArrowLeft", "ArrowRight"].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
            event.preventDefault();
            rail.querySelector(`[data-step="${event.key === "ArrowLeft" ? -1 : 1}"]`)?.click();
        });
        let touch;
        rail?.addEventListener("touchstart", event => {
            touch = event.touches.length === 1 && !event.target.closest("a") ? event.touches[0] : null;
        }, { passive: true });
        rail?.addEventListener("touchcancel", () => { touch = null; });
        rail?.addEventListener("touchend", event => {
            if (!touch) return;
            const end = event.changedTouches[0];
            const dx = end.clientX - touch.clientX, dy = end.clientY - touch.clientY;
            touch = null;
            if (Math.abs(dx) >= 44 && Math.abs(dx) > Math.abs(dy) * 1.5) rail.querySelector(`[data-step="${dx < 0 ? 1 : -1}"]`)?.click();
        }, { passive: true });
        if (returningToForm && returningToForm.key === selected?.key && returningToForm.owner === ownerKey) {
            shell.dataset.slide = returningToForm.step;
            rail?.querySelector(`[data-step="${returningToForm.step}"]`)?.focus({ preventScroll: true });
        }
        returningToForm = null;
        if (!canManage) return;

        const tools = shell.querySelector(".nf-tools");
        for (const trigger of tools.querySelectorAll("button")) {
            trigger.setAttribute("aria-controls", manager.id);
            trigger.setAttribute("aria-expanded", "false");
        }

        async function save(body) {
            if (!canLeave()) return;
            pending = true;
            shell.inert = true;
            status.textContent = "Salvataggio…";
            try {
                await window.CriptaApp.api.post(path, { ...body, expectedRevision: group?.revision || 0 }, { token });
                window.CriptaApp.api.clearCache?.();
                const target = formUrl(body.action === "unlink" || body.action === "current" ? "" : body.key, true);
                if (target.search === location.search) {
                    history.replaceState(null, "", target);
                    location.reload();
                } else location.assign(target);
            } catch (error) {
                status.textContent = error.message || "Impossibile salvare le forme.";
                shell.inert = false;
                pending = false;
            }
        }

        function showEditor() {
            const isOwner = selected.key === ownerKey;
            manager.innerHTML = `<h3>Modifica ${escape(selected.label)}</h3>
                <form class="nf-rename"><label>Nome della forma<input name="label" required maxlength="120" value="${escape(selected.label)}"></label><button class="nf-button" type="submit" disabled>Salva nome</button></form>
                ${!selected.current ? `<div class="nf-edit-actions">${selected.available ? button("current", "Imposta come attuale", "check") : ""}
                    ${button("past", selected.past ? "Rendi di nuovo disponibile" : "Segna come passata", "clock-rotate-left")}</div>` : ""}
                ${!isOwner ? `<label class="nf-portrait"><input type="checkbox" data-form-portrait ${selected.showPortrait ? "checked" : ""}> Mostra nome e immagini anche a chi può leggere soltanto il dossier</label>` : ""}
                ${!isOwner && !selected.current ? button("unlink", "Scollega Actor", "link-slash") : ""}`;
            const rename = manager.querySelector("form");
            rename.elements.label.addEventListener("input", () => {
                const label = rename.elements.label.value.trim();
                rename.querySelector("button").disabled = !label || label === selected.label;
            });
            rename.addEventListener("submit", event => {
                event.preventDefault();
                if (!rename.querySelector("button").disabled) save({ action: "rename", key: selected.key, label: rename.elements.label.value.trim() });
            });
            manager.querySelector("[data-form-portrait]")?.addEventListener("change", event => {
                const showPortrait = event.target.checked;
                event.target.checked = !showPortrait;
                save({ action: "portrait", key: selected.key, showPortrait });
            });
        }

        async function showPicker() {
            manager.innerHTML = `<h3>Aggiungi forma</h3><form data-form-link>
                <label>Cerca un Actor<input type="search" name="search" autocomplete="off" placeholder="Nome o mondo Foundry"></label>
                <div class="nf-results" role="group" aria-label="Actor disponibili">Caricamento Actor…</div>
                <div class="nf-link-footer"><label>Nome della forma<input name="label" maxlength="120" required placeholder="Es. Angelica"></label>
                <button class="nf-button nf-primary" type="submit" disabled>Collega Actor</button></div></form>`;
            const form = manager.querySelector("form");
            const results = form.querySelector(".nf-results");
            const submit = form.querySelector('[type="submit"]');
            const fields = form.elements;
            let chosen;
            form.addEventListener("submit", event => {
                event.preventDefault();
                if (chosen) save({ action: "link", key: chosen.key, label: fields.label.value.trim() });
            });
            const normalize = value => String(value).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("it");
            function renderResults() {
                const query = normalize(fields.search.value.trim());
                const matches = candidates.filter(actor => normalize(actor.name + " " + actor.key).includes(query));
                if (chosen && !matches.includes(chosen)) {
                    if (fields.label.value === chosen.name.slice(0, 120)) fields.label.value = "";
                    chosen = null;
                }
                submit.disabled = !chosen;
                results.innerHTML = matches.map(actor => `<label class="nf-result"><input type="radio" name="actor" value="${escape(actor.key)}" ${actor === chosen ? "checked" : ""}>
                    <span>${escape(actor.name)}</span><small>${escape(actor.worldId)}${duplicates.has(actor.name + ":" + actor.worldId) ? " · " + escape(actor.key.split(":")[1]) : ""}</small></label>`).join("")
                    || (query ? "Nessun Actor corrisponde alla ricerca." : "Nessun Actor disponibile da collegare.");
            }
            const duplicates = new Set();
            try {
                if (!candidates) {
                    const response = await window.CriptaApp.api.get(path, { token, query: { candidates: 1 }, cache: false });
                    candidates = response.candidates.sort((a, b) => a.name.localeCompare(b.name, "it"));
                }
                if (!form.isConnected) return;
                const seen = new Set();
                for (const actor of candidates) {
                    const identity = actor.name + ":" + actor.worldId;
                    if (seen.has(identity)) duplicates.add(identity);
                    seen.add(identity);
                }
                renderResults();
            } catch (error) {
                if (form.isConnected) {
                    results.textContent = error.message || "Impossibile caricare gli Actor.";
                    results.insertAdjacentHTML("beforeend", button("retry", "Riprova"));
                }
                return;
            }
            fields.search.addEventListener("input", renderResults);
            results.addEventListener("change", event => {
                const actor = candidates.find(entry => entry.key === event.target.value);
                if (!actor) return;
                if (!fields.label.value.trim() || fields.label.value === chosen?.name.slice(0, 120)) fields.label.value = actor.name.slice(0, 120);
                chosen = actor;
                submit.disabled = false;
            });
        }

        function openMode(next, focus = true) {
            if (pending) return;
            const previous = mode;
            mode = next;
            status.textContent = "";
            manager.hidden = !mode;
            for (const trigger of tools.querySelectorAll("button")) trigger.setAttribute("aria-expanded", String(trigger.dataset.action === mode));
            for (const link of shell.querySelectorAll("[data-step]")) {
                const key = new URL(link.href).searchParams.get("form");
                link.href = formUrl(key, mode === "edit").href;
            }
            if (!mode) {
                manager.replaceChildren();
                tools.querySelector(`[data-action="${previous}"]`)?.focus();
                return;
            }
            if (mode === "add") showPicker();
            else showEditor();
            manager.querySelector("h3").insertAdjacentHTML("afterend", button("close", "Chiudi", "xmark"));
            if (focus) manager.querySelector("input")?.focus({ preventScroll: true });
        }
        tools.addEventListener("click", event => {
            const action = event.target.closest("[data-action]")?.dataset.action;
            if (action) openMode(action === mode ? "" : action);
        });
        manager.addEventListener("keydown", event => {
            if (event.key === "Escape") { event.preventDefault(); openMode(""); }
        });
        manager.addEventListener("click", event => {
            const action = event.target.closest("[data-action]")?.dataset.action;
            if (action === "close") openMode("");
            if (action === "retry") openMode("add");
            if (action === "current") save({ action, key: selected.key });
            if (action === "past") save({ action, key: selected.key, past: !selected.past });
            if (action === "unlink" && window.confirm(`Scollegare la forma «${selected.label}» dal dossier?`)) save({ action, key: selected.key });
        });
        if (location.hash === "#" + shell.id) openMode(selected ? "edit" : "add", false);
    }
    window.CriptaNpcForms = { mount };
})();
