window.CriptaApp.onPageReady("admin-directory", () => {
    const root = document.getElementById("directory");
    if (!root || root.dataset.ready) return;
    root.dataset.ready = "true";
    const app = window.CriptaApp, path = "api/admin/directory";
    const content = root.querySelector("#directory-content"), status = root.querySelector("#directory-status");
    const reload = root.querySelector("#directory-reload"), codeBox = root.querySelector("#directory-code");
    const account = root.querySelector("#directory-account"), campaign = root.querySelector("#directory-campaign");
    const player = root.querySelector("#directory-player"), roster = root.querySelector("#directory-roster");
    const field = (form, name) => form.elements.namedItem(name);
    let data, busy = false, conflict = false;
    const campaignId = app.campaigns.currentId(), token = app.auth.getToken();
    const options = () => ({campaignId, token, cache: false});

    function clearCode() {
        codeBox.hidden = true;
        codeBox.querySelector("input").value = "";
    }
    codeBox.querySelector("button").onclick = clearCode;
    function clearPrivateView() {
        clearCode();
        content.hidden = true;
        data = null;
        for (const form of [account, campaign, player]) {
            form.reset();
            for (const select of form.querySelectorAll("select")) select.replaceChildren();
        }
    }
    function currentSession() {
        if (root.isConnected && token && token === app.auth.getToken()) return true;
        clearPrivateView();
        status.textContent = "Accedi con l’account amministratore globale.";
        return false;
    }
    function choices(select, entries, emptyLabel, selected = "") {
        const sorted = [...entries].sort((a, b) => a.name.localeCompare(b.name, "it"));
        select.replaceChildren(new Option(emptyLabel, ""), ...sorted.map(row => new Option(row.name, row.id)));
        select.value = selected;
    }
    function accountChoices(select, selected, emptyLabel) {
        const entries = data.accounts.filter(row => row.active || row.id === selected)
            .map(row => ({id: row.id, name: row.name + (row.active ? "" : " · disattivato")}));
        if (selected && !entries.some(row => row.id === selected)) entries.push({id: selected, name: selected});
        choices(select, entries, emptyLabel, selected);
    }
    function showAccount(id) {
        clearCode();
        const row = data.accounts.find(a => a.id === id);
        field(account, "selected").value = id;
        field(account, "displayName").value = row?.name || "";
        field(account, "id").value = row?.id || "";
        field(account, "id").readOnly = Boolean(row);
        field(account, "discordId").value = row?.discordId || "";
        field(account, "active").checked = row?.active !== false;
        const protectedAccount = row?.protected === true;
        for (const name of ["displayName", "discordId", "active"]) field(account, name).disabled = protectedAccount;
        account.querySelector("[type=submit]").hidden = protectedAccount;
        account.querySelector("[data-protected]").hidden = !protectedAccount;
        const rotate = field(account, "rotate");
        rotate.hidden = !row?.active || protectedAccount;
        rotate.textContent = row?.hasCode ? "Sostituisci codice di accesso" : "Genera codice di accesso";
    }
    function showPlayer(id) {
        const row = data.players.find(p => p.id === id);
        field(player, "selected").value = id;
        field(player, "displayName").value = row?.name || "";
        field(player, "id").value = row?.id || "";
        field(player, "id").readOnly = Boolean(row);
        field(player, "active").checked = row?.isActive !== false;
        accountChoices(field(player, "owner"), row?.accountId || "", "Nessun account assegnato");
    }
    function showCampaign(create) {
        for (const label of campaign.querySelectorAll("[data-create-campaign]")) {
            label.hidden = !create;
            label.querySelector("input").disabled = !create;
        }
        accountChoices(field(campaign, "dm"), create ? "" : data.dmAccountId, "Nessun DM assegnato");
        campaign.querySelector("[type=submit]").textContent = create ? "Crea campagna" : "Salva Dungeon Master";
        roster.hidden = create;
    }
    function changeCampaign(id) {
        const url = new URL(location.href);
        url.searchParams.delete("campaignId");
        url.searchParams.set("campaign", id);
        location.assign(url.href);
    }
    function render(accountId, playerId) {
        choices(field(account, "selected"), data.accounts, "Nuovo account…", accountId);
        choices(field(campaign, "selected"), data.campaigns, "Nuova campagna…", campaignId);
        choices(field(player, "selected"), data.players, "Nuovo giocatore…", playerId);
        const current = data.campaigns.find(c => c.id === campaignId);
        root.querySelector("[data-campaign-name]").textContent = current ? "· " + current.name : "";
        showAccount(accountId);
        showPlayer(playerId);
        showCampaign(false);
        content.hidden = false;
    }
    function lock(value) {
        busy = value;
        for (const form of [account, campaign, player]) form.querySelector("fieldset").disabled = value || conflict;
        reload.disabled = value;
    }
    function report(error) {
        if ([401, 403].includes(error.status)) {
            clearPrivateView();
            status.textContent = "Accesso riservato all’amministratore globale.";
        } else {
            if (error.status === 409) conflict = true;
            status.textContent = error.payload?.error || "Servizio non disponibile. Riprova a caricare la configurazione.";
        }
        reload.hidden = false;
    }
    async function read(accountId, playerId) {
        const result = await app.api.get(path, options());
        if (!currentSession()) return false;
        if (result?.campaignId !== campaignId || !Array.isArray(result.accounts) || !Array.isArray(result.players)) throw new Error();
        data = result;
        conflict = false;
        render(accountId, playerId);
        return true;
    }
    async function load() {
        if (busy || !currentSession()) return;
        lock(true);
        try {
            if (!await read(field(account, "selected").value, field(player, "selected").value)) return;
            status.textContent = "";
            reload.hidden = true;
        } catch (error) { report(error); }
        finally { lock(false); }
    }
    async function save(body, message) {
        if (busy || conflict || !currentSession()) return;
        lock(true);
        clearCode();
        let saved;
        try {
            saved = await app.api.post(path, body, options());
            if (!currentSession()) return;
            app.data.clearCache();
            app.api.clearCache();
            if (body.action === "createCampaign") { changeCampaign(saved.id); return; }
            const accountId = ["rotateCode", "createAccount", "updateAccount"].includes(body.action) ? saved.id : field(account, "selected").value;
            const playerId = body.action.endsWith("Player") ? saved.id : field(player, "selected").value;
            if (await read(accountId, playerId)) {
                status.textContent = message;
                reload.hidden = true;
            }
        } catch (error) {
            report(error);
            if (saved && data) status.textContent = "Modifica salvata. Ricarica per aggiornare l’elenco.";
        } finally {
            if (saved?.code && data && currentSession()) {
                codeBox.querySelector("input").value = saved.code;
                codeBox.hidden = false;
                codeBox.querySelector("input").select();
            }
            lock(false);
        }
    }
    field(account, "selected").onchange = e => showAccount(e.target.value);
    field(player, "selected").onchange = e => showPlayer(e.target.value);
    field(campaign, "selected").onchange = e => {
        if (e.target.value && e.target.value !== campaignId) changeCampaign(e.target.value);
        else showCampaign(!e.target.value);
    };
    for (const form of [account, campaign, player]) {
        const name = field(form, "displayName"), id = field(form, "id");
        name.oninput = () => {
            if (!field(form, "selected").value && (!id.value || id.value === id.dataset.suggested)) {
                id.value = app.utils.slugify(name.value, "").slice(0, id.maxLength);
                id.dataset.suggested = id.value;
            }
        };
    }
    account.onsubmit = event => {
        event.preventDefault();
        const row = data.accounts.find(a => a.id === field(account, "selected").value);
        save({action: row ? "updateAccount" : "createAccount", revision: row?.revision || 0,
            id: field(account, "id").value, name: field(account, "displayName").value,
            discordId: field(account, "discordId").value.trim(), active: field(account, "active").checked}, "Account salvato.");
    };
    field(account, "rotate").onclick = () => {
        const row = data.accounts.find(a => a.id === field(account, "selected").value);
        if (row && (!row.hasCode || window.confirm("Sostituire il codice di " + row.name + " e chiudere le sue sessioni attive?"))) {
            save({action: "rotateCode", id: row.id, revision: row.revision}, "Codice generato per " + row.name + ".");
        }
    };
    campaign.onsubmit = event => {
        event.preventDefault();
        const create = !field(campaign, "selected").value;
        save({action: create ? "createCampaign" : "assignDm", revision: create ? 0 : data.revision,
            ...(create && {id: field(campaign, "id").value, name: field(campaign, "displayName").value}),
            dmAccountId: field(campaign, "dm").value}, "Dungeon Master aggiornato.");
    };
    player.onsubmit = event => {
        event.preventDefault();
        const row = data.players.find(p => p.id === field(player, "selected").value);
        save({action: row ? "updatePlayer" : "createPlayer", revision: row?.revision || 0,
            id: field(player, "id").value, name: field(player, "displayName").value,
            accountId: field(player, "owner").value, isActive: field(player, "active").checked}, "Giocatore salvato.");
    };
    reload.onclick = load;
    window.addEventListener("pagehide", clearCode, {once: true});
    load();
});
