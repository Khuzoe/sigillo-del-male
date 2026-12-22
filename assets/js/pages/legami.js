(() => {
  "use strict";
  const app = window.CriptaApp;
  const esc = app.utils.escapeHtml;
  const counts = (n, one, many) => n + " " + (n === 1 ? one : many);
  const sessionsLabel = n => counts(n, "sessione", "sessioni");
  const statuses = { open: "Aperta", partial: "In parte risolta", resolved: "Risolta" };

  app.onPageReady("legami", async () => {
    const scope = app.createPageScope("legami");
    const root = document.getElementById("lm");
    const el = key => root.querySelector("#lm-" + key);
    const action = key => root.querySelector(`[data-do="${key}"]`);
    const active = () => !scope.signal.aborted && root.isConnected;
    const service = window.CriptaSessions;
    const [model, view] = await Promise.all([
      import("../shared/session-map.js"), import("../shared/session-map-view.js")
    ]).catch(() => []);
    if (!active()) return;
    if (!model || !view || !service) {
      el("state").textContent = "Impossibile caricare la mappa. Ricarica la pagina.";
      el("retry").hidden = false;
      scope.listen(el("retry"), "click", () => location.reload());
      return;
    }
    const { icon, categories, createBoard } = view;
    root.querySelectorAll("[data-icon]").forEach(node => { node.innerHTML = icon(node.dataset.icon); });
    el("journal").href = app.urls.site("pages/sessioni.html");
    const board = createBoard(root, scope);
    const query = el("query"), category = el("category"), details = el("details");
    const slider = el("slider"), until = el("until");
    let sessions = [], graph, center, edges = [], trail = [], tab = "passages", shared = null;
    let snapshot, token, loading = 0, cutoff = "", firstLoad = true, periodWithdrawn = false;
    const chapterLabel = chapter => chapter.number == null ? "Cronaca" : "Sessione " + chapter.number;
    const label = node => node.type === "session" ? chapterLabel(node) : categories[node.type][0];
    const site = path => esc(app.urls.site("pages/" + path));
    const source = chapter => site("sessioni.html#" + chapter.anchor);

    function showIndex(open) {
      el("index").hidden = !open;
      el("browse").setAttribute("aria-expanded", String(open));
      if (!open) return;
      const hits = model.findNodes(graph, query.value, category.value);
      el("results").innerHTML = hits.map(({ node, excerpt }) => {
        const subtitle = [label(node), node.date || sessionsLabel(node.chapters.size), excerpt?.label].filter(Boolean).join(" · ");
        const i = excerpt ? node.passages.indexOf(excerpt) : -1;
        return `<button type="button" data-node="${esc(node.id)}" data-index="${i}" data-type="${node.type}">
          ${icon(node.type)}<span>${esc(node.name)}<small>${esc(subtitle)}</small></span>${icon("right")}</button>`;
      }).join("") || "<p>Nessun risultato in questo periodo.</p>";
      el("results").scrollTop = 0;
    }

    function renderDetails() {
      action("links").setAttribute("aria-pressed", String(tab === "links"));
      action("passages").setAttribute("aria-pressed", String(tab === "passages"));
      action("links").textContent = "Legami (" + edges.length + ")";
      if (tab === "links") {
        details.innerHTML = edges.map(({ target, linked, passages }) => {
          const info = linked ? "Dal diario" : counts(passages.length, "passaggio in comune", "passaggi in comune");
          return `<button type="button" data-node="${esc(target.id)}" data-type="${target.type}">
            ${icon(target.type)}<span>${esc(target.name)}<small>${esc(label(target))} · ${info}</small></span>${icon("right")}</button>`;
        }).join("") || "<p>Nessun altro nodo collegato in questo periodo.</p>";
      } else {
        const passages = shared ? shared.passages : center.passages;
        const ordered = center.type === "session" ? passages : [...passages].reverse();
        const filter = shared ? `<button class="lm-filter" type="button" data-do="all" title="Mostra tutti i passaggi">
          Con ${esc(shared.target.name)} ${icon("close")}</button>` : "";
        const notes = ordered.map(({ chapter, label, text }) => `<article>
          <a href="${source(chapter)}" title="${esc(chapter.name)}">${esc(chapterLabel(chapter))} · ${esc(chapter.date)} ${icon("open")}</a>
          <h3>${esc(label)}</h3><p>${esc(text)}</p>
        </article>`).join("");
        // A participant can be explicitly listed without ever being named in prose.
        const listed = center.type === "session" ? [] : [...center.chapters].filter(chapter =>
          chapter.links.has(center) && (!shared || shared.target === chapter) && !passages.some(p => p.chapter === chapter));
        const refs = listed.map(chapter => `<article><a href="${source(chapter)}">${esc(chapterLabel(chapter))} · ${esc(chapter.date)} ${icon("open")}</a>
          <p>Collegamento nel diario · ${esc(chapter.name)}</p></article>`).join("");
        details.innerHTML = filter + (notes + refs || "<p>Nessun passaggio disponibile.</p>");
      }
      details.scrollTop = 0;
    }

    function select(node, { remember = false, focus = false, index = -1, viaEdge = false } = {}) {
      const previous = center;
      if (remember && previous && node !== previous) trail.push(previous.id);
      center = node;
      edges = model.connections(center);
      shared = viaEdge && center.type !== "session" ? edges.find(edge => edge.target === previous) : null;
      tab = "passages";
      const meta = [label(node), node.date || sessionsLabel(node.chapters.size), node.gameDate, statuses[node.status]].filter(Boolean).join(" · ");
      const link = node.type !== "session" ? "" :
        `<a href="${source(node)}">Apri nel diario ${icon("open")}</a>` +
        (node.number == null ? `<a href="${site("cronache.html#" + node.anchor)}">Indizi e impegni ${icon("open")}</a>` : "");
      el("identity").innerHTML = `<div data-type="${node.type}">${icon(node.type)} ${esc(meta)}</div>
        <h2 id="lm-title" tabindex="-1">${esc(node.name)}</h2>${link}`;
      action("back").disabled = !trail.length;
      board(center, edges);
      renderDetails();
      if (focus) root.querySelector(".is-center")?.focus({ preventScroll: true });
      if (index >= 0) {
        const article = details.querySelectorAll("article")[index];
        if (article) {
          article.classList.add("is-match");
          details.scrollTop = article.offsetTop;
        }
      }
    }

    function setPeriod(length, targetId) {
      const slice = sessions.slice(0, length);
      cutoff = length === sessions.length ? "" : slice.at(-1).id;
      graph = model.buildMap(slice);
      const latest = graph.chapters.at(-1);
      const types = new Set([...graph.nodes.values()].map(node => node.type));
      category.innerHTML = '<option value="">Tutte le categorie</option>' +
        Object.entries(categories).filter(([id]) => types.has(id)).map(([id, names]) =>
          `<option value="${id}">${names[1]}</option>`).join("");
      query.value = "";
      showIndex(false);
      el("results").replaceChildren();
      el("count").textContent = sessionsLabel(length) + " · " + counts(graph.nodes.size, "nodo", "nodi");
      slider.value = until.value = String(length);
      slider.setAttribute("aria-valuetext", chapterLabel(latest) + " · " + latest.date);
      slider.style.setProperty("--progress", ((length - 1) / Math.max(1, sessions.length - 1)) * 100 + "%");
      action("earlier").disabled = length === 1;
      action("later").disabled = !cutoff;
      trail = trail.filter(id => graph.nodes.has(id));
      select(graph.nodes.get(targetId) || latest);
    }

    function changePeriod(length) {
      const keep = center.type === "session" ? "" : center.id;
      trail = [];
      setPeriod(length, keep);
    }

    function clearMap() {
      el("content").hidden = true;
      board(null, []);
      for (const id of ["count", "identity", "details", "results", "stage", "category", "until"]) el(id).replaceChildren();
      graph = center = shared = snapshot = null;
      sessions = [];
      edges = [];
      trail = [];
      cutoff = "";
      query.value = "";
    }

    async function refresh() {
      if (periodWithdrawn && token === service.authToken()) return;
      periodWithdrawn = false;
      const current = ++loading;
      if (token !== service.authToken()) {
        clearMap();
        token = service.authToken();
      }
      action("refresh").disabled = true;
      el("retry").hidden = true;
      el("retry").textContent = "Riprova";
      if (!graph) {
        el("state").hidden = false;
        el("state").textContent = "Leggo le sessioni pubblicate…";
      }
      try {
        const journal = await service.load({ force: true, playerView: true });
        if (!active() || current !== loading) return;
        const next = model.chronological(journal.sessions);
        if (!next.length) {
          clearMap();
          el("state").hidden = false;
          el("state").textContent = token ? "Nessuna sessione pubblicata per questa campagna." :
            "Nessuna sessione pubblica. Accedi alla campagna per consultare i resoconti riservati ai giocatori.";
          el("retry").hidden = false;
          return;
        }
        const offline = journal.source === "legacy" && !journal.bootstrapAvailable;
        el("state").hidden = !offline;
        if (offline) el("state").textContent = "Diario online non raggiungibile. Sono visibili i resoconti disponibili nell’archivio locale.";
        const signature = JSON.stringify(next);
        if (signature === snapshot) return;
        const follow = !cutoff && graph?.chapters.at(-1) === center;
        const anchor = firstLoad && next.find(entry => "#" + service.anchor(entry) === location.hash);
        const selected = anchor ? "session:" + anchor.id : follow ? "" : center?.id;
        // A withdrawn chapter must not silently advance a historical view
        // to the present. Keep the last surviving chapter of that period.
        let length = cutoff ? next.findIndex(entry => entry.id === cutoff) + 1 : next.length;
        if (!length) {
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
        slider.max = String(next.length);
        slider.disabled = next.length === 1;
        until.innerHTML = next.map((entry, i) => {
          const name = entry.chronicle ? "Cronaca" : "Sessione " + entry.number;
          return `<option value="${i + 1}">${esc(name)} · ${esc(entry.dateLabel)}</option>`;
        }).join("");
        el("content").hidden = false;
        setPeriod(length, selected);
        firstLoad = false;
        snapshot = signature;
      } catch (error) {
        if (!active() || current !== loading) return;
        clearMap();
        el("state").hidden = false;
        el("state").textContent = "Non riesco ad aprire il diario della campagna.";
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
    scope.listen(action("home"), "click", () => select(graph.chapters.at(-1), { remember: true }));
    scope.listen(action("back"), "click", () => select(graph.nodes.get(trail.pop())));
    for (const key of ["links", "passages"]) {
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
        const fromIndex = button.dataset.index !== undefined;
        const target = graph.nodes.get(button.dataset.node);
        const keyboard = !event.detail;
        showIndex(false);
        query.value = "";
        category.value = "";
        select(target, { remember: true, focus: keyboard, viaEdge: !fromIndex, index: Number(button.dataset.index) });
      } else if (button.dataset.do === "details") {
        el("title").focus({ preventScroll: true });
        el("identity").scrollIntoView({ block: "nearest" });
      } else if (button.dataset.do === "close") {
        showIndex(false);
        query.focus();
      } else if (button.dataset.do === "all") {
        shared = null;
        renderDetails();
      }
    });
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
