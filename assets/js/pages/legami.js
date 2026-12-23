(() => {
  "use strict";
  const app = window.CriptaApp;
  const esc = app.utils.escapeHtml;
  const counts = (n, one, many) => n + " " + (n === 1 ? one : many);
  const sessionsLabel = n => counts(n, "sessione", "sessioni");

  app.onPageReady("legami", async () => {
    const scope = app.createPageScope("legami");
    const root = document.getElementById("lm");
    const el = key => root.querySelector("#lm-" + key);
    const action = key => root.querySelector(`[data-do="${key}"]`);
    const active = () => !scope.signal.aborted && root.isConnected;
    const service = window.CriptaSessions;
    const [model, view, indexApi, directoryApi] = await Promise.all([
      import("../shared/relationships.js?v=20261223-mappa2"), import("../shared/session-map-view.js?v=20261223-mappa2"),
      import("../shared/session-map.js?v=20261223-mappa2"), import("../shared/relationship-catalog.js?v=20261223-mappa2")
    ]).catch(() => []);
    if (!active()) return;
    if (!model?.withJournalRelationships || !view?.avatar || !indexApi?.chronological || !directoryApi?.readCatalog || !service) {
      el("state").textContent = "Impossibile caricare la mappa. Ricarica la pagina.";
      el("retry").hidden = false;
      scope.listen(el("retry"), "click", () => location.reload());
      return;
    }
    const { icon, categories, createBoard, avatar } = view;
    root.querySelectorAll("[data-icon]").forEach(node => { node.innerHTML = icon(node.dataset.icon); });
    el("journal").href = app.urls.site("pages/sessioni.html");
    const board = createBoard(root, scope);
    const query = el("query"), category = el("category"), details = el("details");
    const slider = el("slider"), until = el("until"), source = el("source");
    const tabs = ["links", "history", "passages"];
    let catalog, sessions = [], graph, center, rows = [], trail = [], tab = "links", selected = "";
    let snapshot, token, loading = 0, cutoff = "", firstLoad = true, periodWithdrawn = false;
    const site = path => esc(app.urls.site("pages/" + path));
    const label = node => categories[node.type][0];
    const chapterLabel = ch => (ch.number == null ? "Cronaca" : "Sessione " + ch.number) + " · " + ch.date;
    const labelRef = node => node.type === "mission" ? "«" + node.name + "»" : node.name;
    const relation = edge => [labelRef(edge.from), edge.verb, labelRef(edge.to)].join(" ");
    const sheet = (node, text) => node.url ? `<a href="${site(node.url)}">${esc(text)} ${icon("open")}</a>` : "";
    const chapterLink = ch => `<a href="${site("sessioni.html#" + ch.anchor)}">${esc(chapterLabel(ch))} ${icon("open")}</a>`;
    const evidence = edge => {
      const src = edge.source;
      const link = src.chapter ? chapterLink(src.chapter) + " · " + esc(src.title) : sheet(src, "Scheda · " + src.name);
      return link + (edge.basis === "report" ? " · Testimonianza" : "");
    };
    const result = (node, subtitle) => `<button type="button" data-node="${esc(node.key)}" data-type="${node.type}">
      ${avatar(node, true)}<span>${esc(node.name)}<small>${esc(subtitle)}</small></span>${icon("right")}</button>`;

    function showIndex(open) {
      el("index").hidden = !open;
      el("browse").setAttribute("aria-expanded", String(open));
      if (!open || !graph) return;
      const hits = model.searchRelationships(graph, query.value, category.value);
      el("results").innerHTML = hits.map(node => result(node, label(node) + " · " +
        counts(node.edges.length, "legame", "legami"))).join("") || "<p>Nessun risultato in questo periodo.</p>";
      el("results").scrollTop = 0;
    }

    function showSource(id) {
      const edge = center.edges.find(e => e.id === id);
      selected = edge?.id || "";
      board.highlight(selected);
      details.querySelectorAll("[data-edge]").forEach(button =>
        button.setAttribute("aria-pressed", String(button.dataset.edge === selected)));
      source.hidden = !edge;
      if (!edge) return source.replaceChildren();
      const group = edge.role === "party" && center.type === "mission"
        ? rows.find(r => r.edge.role === "party")?.members : null;
      const chips = group?.length > 1 ? `<div class="lm-members">${group.map(n =>
        `<button data-node="${esc(n.key)}" type="button" data-type="${n.type}">${avatar(n)}${esc(n.name)}</button>`).join("")}</div>` : "";
      const excerpt = edge.source.text ? `<details><summary>Leggi il passaggio</summary><p>${esc(edge.source.text)}</p></details>` : "";
      source.innerHTML = `<small>${evidence(edge)}</small><p>${esc(edge.note)}</p>${chips}${excerpt}`;
    }

    function renderDetails() {
      for (const id of tabs) action(id).setAttribute("aria-pressed", String(tab === id));
      if (tab === "links") {
        details.innerHTML = rows.map(({ edge, target, members }) => {
          const grouped = members.length > 1;
          const text = grouped ? "Vedi tutti gli incaricati" : relation(edge);
          const title = grouped ? `<div class="lm-members">${members.map(n =>
            `<button type="button" data-node="${esc(n.key)}" data-type="${n.type}" aria-label="${esc(n.name)}">${avatar(n, true)}</button>`
          ).join("")}</div>` : result(target, label(target) + (edge.status === "temporary" ? " · In questa sessione" : ""));
          return `<div class="lm-connection">${title}
            <button type="button" class="lm-action" aria-controls="lm-source" aria-pressed="${edge.id === selected}"
              data-edge="${esc(edge.id)}">${esc(text)} ${icon("session")}</button></div>`;
        }).join("") || "<p>Nessun legame attivo. Consulta lo storico e i passaggi in cui compare questa scheda.</p>";
      } else if (tab === "history") {
        details.innerHTML = center.history.map(edge => {
          const state = edge.superseded ? "Aggiornato" : edge.status === "resolved" ? "Concluso" :
            edge.status === "temporary" ? "Nella scena" : "Attivo";
          return `<article><span class="lm-tag">${state}</span><h3>${esc(relation(edge))}</h3>
            <p>${esc(edge.note)}</p><div class="lm-evidence">${evidence(edge)}</div></article>`;
        }).join("") || "<p>Nessun rapporto documentato per questa scheda.</p>";
      } else {
        const text = [...center.passages].reverse().map(p => `<article>${chapterLink(p.chapter)}
          <h3>${esc(p.label)}</h3><p>${esc(p.text)}</p></article>`).join("");
        const listed = center.chapters.filter(ch => !center.passages.some(p => p.chapter === ch)).map(ch =>
          `<article>${chapterLink(ch)}<p>${esc(ch.name)}</p></article>`).join("");
        details.innerHTML = text + listed || "<p>Nessun passaggio associato in questo periodo.</p>";
      }
      details.scrollTop = 0;
    }

    function select(node, { remember = false, focus = false, edgeId, activeTab } = {}) {
      if (!node) return;
      const previous = center;
      if (remember && previous && node !== previous) {
        trail.push({ key: previous.key, edgeId: selected, activeTab: tab });
        if (trail.length > 50) trail.shift();
      }
      center = node;
      rows = model.branches(node);
      const via = rows.find(row => row.members.includes(previous));
      const durable = rows.find(row => row.edge.status === "active");
      selected = edgeId ?? via?.edge.id ?? durable?.edge.id ?? rows[0]?.edge.id ?? "";
      tab = activeTab || (rows.length ? "links" : node.history.length ? "history" : "passages");
      const meta = [label(node), counts(node.edges.length, "legame", "legami")].join(" · ");
      el("identity").innerHTML = `<div data-type="${node.type}">${icon(node.type)} ${esc(meta)}</div>
        <h2 id="lm-title" tabindex="-1">${esc(node.name)}</h2>${sheet(node, node.type === "mission" ? "Apri missione" : "Apri scheda")}`;
      action("back").disabled = !trail.length;
      board.show(center, rows, selected);
      renderDetails();
      showSource(selected);
      if (focus) root.querySelector(".is-center")?.focus({ preventScroll: true });
    }

    function setPeriod(length, keep, anchor = "") {
      const slice = sessions.slice(0, length);
      cutoff = length === sessions.length ? "" : slice.at(-1).id;
      graph = model.buildRelationships(slice, catalog, { historic: !!cutoff });
      const types = new Set([...graph.nodes.values()].map(node => node.type));
      category.innerHTML = '<option value="">Tutte le categorie</option>' +
        Object.entries(categories).filter(([id]) => types.has(id)).map(([id, names]) =>
          `<option value="${id}">${names[1]}</option>`).join("");
      query.value = "";
      showIndex(false);
      el("results").replaceChildren();
      el("count").textContent = counts(graph.indexNodes.length, "scheda", "schede") + (length ? " · " + sessionsLabel(length) : "");
      root.querySelector(".lm-time").hidden = sessions.length < 2;
      if (length) {
        slider.value = until.value = String(length);
        slider.setAttribute("aria-valuetext", chapterLabel(graph.chapters.at(-1)));
        slider.style.setProperty("--progress", ((length - 1) / Math.max(1, sessions.length - 1)) * 100 + "%");
      }
      action("earlier").disabled = length <= 1;
      action("later").disabled = !cutoff;
      trail = trail.filter(t => graph.nodes.has(t.key));
      const requested = keep && graph.nodes.get(graph.resolve(keep));
      const node = requested || graph.defaultNode(anchor || undefined);
      const warnings = [];
      if (catalog.unavailable.length) warnings.push("Fonti non raggiungibili · " + catalog.unavailable.join(", "));
      if (!node) warnings.push(token ? "Nessuna scheda disponibile in questo periodo." : "Accedi per vedere i legami della campagna.");
      else if (firstLoad && keep && !requested) warnings.push("La scheda richiesta non è disponibile. Mostro i legami della campagna.");
      if (periodWithdrawn) warnings.push("Le sessioni del periodo scelto sono state ritirate.");
      el("state").textContent = warnings.join(" ");
      el("state").hidden = !warnings.length;
      el("retry").hidden = !!node || !!cutoff;
      el("content").hidden = !node && !cutoff;
      root.querySelector(".lm-reader").hidden = !node;
      el("viewport").hidden = !node;
      if (node) select(node, requested && center?.key === node.key ? { activeTab: tab, edgeId: selected } : {});
      else {
        center = null;
        board.show(null, [], "");
        for (const id of ["source", "identity", "details"]) el(id).replaceChildren();
        source.hidden = true;
      }
    }

    function changePeriod(length) {
      const key = center?.key;
      trail = [];
      setPeriod(length, key);
    }

    function clearMap() {
      el("content").hidden = true;
      board.show(null, [], "");
      for (const id of ["count", "identity", "details", "results", "stage", "category", "until", "source"]) el(id).replaceChildren();
      graph = center = catalog = snapshot = null;
      sessions = []; rows = []; trail = [];
      cutoff = ""; selected = ""; query.value = "";
    }

    async function refresh() {
      if (periodWithdrawn && token === service.authToken()) return;
      periodWithdrawn = false;
      const current = ++loading, campaign = app.campaigns.currentId();
      if (token !== service.authToken()) {
        clearMap();
        token = service.authToken();
        firstLoad = true;
      }
      action("refresh").disabled = true;
      el("retry").hidden = true;
      el("retry").textContent = "Riprova";
      if (!graph) {
        el("state").hidden = false;
        el("state").textContent = "Carico i legami della campagna…";
      }
      try {
        const [journal, directory, register] = await Promise.all([
          service.load({ force: true, playerView: true }), directoryApi.readCatalog(app, campaign, token),
          app.api.get("api/session-journal/relationships", { token: token || undefined, campaignId: campaign, cache: false })
            .catch(() => null)
        ]);
        if (!active() || current !== loading || campaign !== app.campaigns.currentId() || token !== service.authToken()) return;
        const next = indexApi.chronological(model.withJournalRelationships(journal, register, campaign));
        if (next.some(s => !s.chronicle) && register?.campaignId !== campaign) directory.unavailable.push("legami storici");
        if (journal.source === "legacy" && !journal.bootstrapAvailable) directory.unavailable.push("diario online");
        const signature = JSON.stringify([next, directory]);
        if (signature === snapshot && graph?.nodes.size) return;
        const anchor = firstLoad && next.find(entry => "#" + service.anchor(entry) === location.hash);
        const selectedKey = firstLoad ? new URLSearchParams(location.search).get("focus")?.toLowerCase() : center?.key;
        let length = anchor ? next.indexOf(anchor) + 1 : cutoff ? next.findIndex(entry => entry.id === cutoff) + 1 : next.length;
        if (cutoff && !length) {
          const previous = new Set(sessions.slice(0, Number(slider.value)).map(entry => entry.id));
          length = next.findLastIndex(entry => previous.has(entry.id)) + 1;
          if (!length) {
            clearMap();
            periodWithdrawn = true;
            el("state").hidden = false;
            el("state").textContent = "Le sessioni del periodo scelto sono state ritirate. Riapri la mappa per vedere le sessioni disponibili.";
            el("retry").textContent = "Riapri la mappa";
            el("retry").hidden = false;
            return;
          }
        }
        sessions = next;
        catalog = directory;
        slider.max = String(Math.max(1, next.length));
        until.innerHTML = next.map((entry, i) => {
          const name = entry.chronicle ? "Cronaca" : "Sessione " + entry.number;
          return `<option value="${i + 1}">${esc(name)} · ${esc(entry.dateLabel)}</option>`;
        }).join("");
        setPeriod(length, selectedKey, anchor && service.anchor(anchor));
        firstLoad = false;
        snapshot = signature;
      } catch (error) {
        if (!active() || current !== loading) return;
        clearMap();
        el("state").hidden = false;
        el("state").textContent = "Non riesco ad aprire i legami della campagna.";
        el("retry").hidden = false;
        console.warn("Mappa dei legami", error);
      } finally {
        if (active() && current === loading) action("refresh").disabled = false;
      }
    }

    scope.listen(el("retry"), "click", () => { periodWithdrawn = false; refresh(); });
    scope.listen(action("refresh"), "click", refresh);
    scope.listen(slider, "input", () => changePeriod(Number(slider.value)));
    scope.listen(until, "change", () => changePeriod(Number(until.value)));
    scope.listen(action("earlier"), "click", () => changePeriod(Number(slider.value) - 1));
    scope.listen(action("later"), "click", () => changePeriod(Number(slider.value) + 1));
    scope.listen(action("home"), "click", () => select(graph.defaultNode(), { remember: true }));
    scope.listen(action("back"), "click", () => {
      const previous = trail.pop();
      if (previous) select(graph.nodes.get(previous.key), previous);
    });
    for (const key of tabs) {
      scope.listen(action(key), "click", () => { tab = key; renderDetails(); });
    }
    scope.listen(action("browse"), "click", () => {
      if (!el("index").hidden) return showIndex(false);
      query.value = "";
      category.value = "";
      query.focus();
      showIndex(true);
    });
    scope.listen(query, "click", () => showIndex(true));
    scope.listen(query, "input", () => showIndex(true));
    scope.listen(category, "change", () => showIndex(true));
    scope.listen(root, "keydown", event => {
      if (event.key === "Escape" && !el("index").hidden) {
        event.preventDefault();
        showIndex(false);
        query.focus();
      } else if (event.target === query && ["ArrowDown", "Enter"].includes(event.key)) {
        event.preventDefault();
        if (el("index").hidden) showIndex(true);
        const first = el("results").querySelector("button");
        if (event.key === "ArrowDown") first?.focus();
        else first?.click();
      }
    });
    scope.listen(document, "click", event => {
      if (!event.target.closest(".lm-search, #lm-browse")) showIndex(false);
    });
    scope.listen(root, "click", event => {
      const button = event.target.closest("button");
      if (!button) return;
      if (button.dataset.node) {
        const target = graph.nodes.get(button.dataset.node);
        showIndex(false);
        query.value = "";
        category.value = "";
        select(target, { remember: true, focus: !event.detail });
        el("viewport").scrollIntoView({ block: "nearest" });
      } else if (button.dataset.edge) {
        const id = button.dataset.edge;
        showSource(selected === id && !button.classList.contains("lm-peer") ? "" : id);
        if (selected) source.scrollIntoView({ block: "nearest" });
      } else if (button.dataset.do === "details") {
        el("title").focus({ preventScroll: true });
        el("identity").scrollIntoView({ block: "nearest" });
      } else if (button.dataset.do === "close") {
        showIndex(false);
        query.focus();
      }
    });
    scope.listen(root, "error", event => {
      if (event.target.matches?.(".lm-avatar img")) event.target.remove();
    }, { capture: true });
    scope.listen(root, "load", event => {
      const img = event.target;
      if (!img.matches?.(".lm-portrait")) return;
      // Position the selected point at the centre, clamped to the true
      // photograph bounds. Keep token art and unframed landscapes uncropped.
      if (!img.dataset.frame && img.naturalWidth >= img.naturalHeight) {
        img.classList.remove("lm-portrait");
        return;
      }
      const [x, y, zoom] = (img.dataset.frame || "50,13,170").split(",").map(Number);
      if (![x, y, zoom].every(Number.isFinite) || !img.naturalWidth) return;
      const ratio = img.naturalHeight / img.naturalWidth;
      const width = Math.max(100, 100 / ratio, Math.min(300, zoom));
      const offset = (size, point) => Math.min(0, Math.max(100 - size, 50 - point * size / 100)) + "%";
      img.style.width = width + "%";
      img.style.height = "auto";
      img.style.left = offset(width, x);
      img.style.top = offset(width * ratio, y);
    }, { capture: true });
    scope.listen(window, "storage", event => {
      if (!event.key || event.key === app.config.tokenStorageKey) refresh();
    });
    scope.listen(document, "visibilitychange", () => { if (!document.hidden) refresh(); });
    scope.listen(window, "pageshow", event => { if (event.persisted) refresh(); });
    const timer = window.setInterval(() => {
      if (!document.hidden && !action("refresh").disabled) refresh();
    }, 60000);
    scope.signal.addEventListener("abort", () => clearInterval(timer));
    await refresh();
  });
})();
