(() => {
  "use strict";
  const app = window.CriptaApp;
  const esc = app.utils.escapeHtml;
  const url = path => esc(app.urls.site("pages/" + path));
  const encode = encodeURIComponent;
  const labels = { open: "Aperta", partial: "In parte risolta", resolved: "Risolta" };

  function destination(link) {
    const id = encode(link.id);
    if (link.type === "mission") return "missioni.html?mission=" + id;
    if (link.type === "item") return "oggetti.html#" + id;
    if (link.type === "location") return "locations/location.html?id=" + id;
    if (link.worldId && link.actorId) return "characters/managed-actor.html?profile=1&world=" + encode(link.worldId) + "&actor=" + encode(link.actorId);
    return "characters/character.html?id=" + id + "&type=" + (link.type === "player" ? "player" : "npc");
  }

  app.onPageReady("cronache", async () => {
    const summary = document.getElementById("kc-summary");
    const results = document.getElementById("kc-results");
    const tools = document.getElementById("kc-tools");
    try {
      const library = await import("../shared/chronicle.js");
      const { records, canEdit } = await library.read({ withPermissions: true });
      if (!results.isConnected) return;
      if (!records.length) {
        summary.textContent = "Le cronache approvate compariranno qui dopo la prima pubblicazione.";
        return;
      }
      const { dateLabel, kinds, threadNames } = library;
      const topics = library.investigations(records);
      const notes = records.flatMap(record => record.threads.map(thread => ({ record, thread })));
      const names = [...new Set(notes.flatMap(({ thread }) => threadNames(thread)))].sort((a,b) => a.localeCompare(b,"it"));
      const search = tools.querySelector("input");
      const filter = tools.querySelector("#kc-status");
      const entity = tools.querySelector("#kc-entity");
      entity.innerHTML = names.map(name => `<option>${esc(name)}</option>`).join("");
      const active = topics.filter(t => t.status === "open" || t.status === "partial").length;
      summary.textContent = [records.length === 1 ? "Una sessione" : records.length + " sessioni",
        active === 1 ? "Un’indagine in corso" : active + " indagini in corso"].join(" · ");
      tools.hidden = false;
      let view = "time";
      const anchor = records.find(r => "#" + r.id === location.hash);
      const source = (record, ref) => {
        const scene = record.scenes.find(s => s.id === ref);
        const title = [dateLabel(record), record.title, scene?.title || (ref === "resume" ? "Ripresa" : "")].filter(Boolean).join(" · ");
        return `<a class="kc-source" href="${url("sessioni.html#" + record.id)}">${esc(title)}</a>`;
      };
      const threadHtml = ({ record, thread }, showSource = true) => {
        const names = threadNames(thread);
        const meta = [kinds[thread.kind], thread.by, thread.topic].filter(Boolean).join(" · ");
        return `<div class="kc-note">
          <strong>${esc(meta)}</strong><p>${esc(thread.text)}</p>
          ${names.length > 1 && view === "ties" ? `<small>${esc(names.join(" · "))}</small>` : ""}
          ${showSource ? source(record, thread.ref) : ""}
        </div>`;
      };
      const timeline = record => {
        const links = record.links.map(link => `<a href="${url(destination(link))}">${esc(link.name)}</a>`).join("");
        return `<article class="kc-entry" id="${esc(record.id)}">
          <div class="kc-date">${esc([dateLabel(record), record.gameDate].filter(Boolean).join(" · "))}</div>
          <h2><a href="${url("sessioni.html#" + record.id)}">${esc(record.title)}</a></h2>
          <p>${esc(record.teaser || record.scenes[0].text)}</p>
          ${links ? `<nav class="kc-links" aria-label="Schede collegate">${links}</nav>` : ""}
          ${record.threads.length ? `<details ${record === anchor || search.value ? "open" : ""}><summary>Indizi e decisioni (${record.threads.length})</summary>
            ${record.threads.map(thread => threadHtml({ record, thread }, false)).join("")}</details>` : ""}
        </article>`;
      };
      const items = library.asSearchItems(records);
      function render() {
        const query = app.utils.normalizeText(search.value);
        const matches = text => !query || app.utils.normalizeText(text).includes(query);
        const relevant = ({ record, thread }) => matches([record.title, thread.topic, thread.text, ...threadNames(thread)].join(" "));
        entity.hidden = view !== "ties" || !names.length;
        filter.hidden = view !== "topics";
        tools.querySelectorAll("button").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.view === view)));
        let html;
        if (view === "time") {
          html = records.filter((r,i) => matches([r.title, r.playedOn, dateLabel(r), items[i].content, ...items[i].tags].join(" "))).map(timeline).join("");
        } else if (view === "topics") {
          html = topics.filter(t => (!filter.value || filter.value === t.status) && t.entries.some(relevant))
            .map(t => `<article class="kc-entry"><div class="kc-date">${esc(labels[t.status] || "Indagine")}</div>
              <h2>${esc(t.title)}</h2>${t.entries.map(e => threadHtml(e)).join("")}</article>`).join("");
        } else if (view === "ties") {
          html = notes.filter(e => threadNames(e.thread).includes(entity.value) && relevant(e))
            .map(e => `<article class="kc-entry">${threadHtml(e)}</article>`).join("");
        } else {
          const deadlines = records.flatMap(r => r.deadlines.filter(d => matches([d.title, d.text, d.when].join(" "))).map(d =>
            `<article class="kc-entry"><div class="kc-date">${esc([d.when || "Data da precisare", d.time].filter(Boolean).join(" · "))}</div>
              <h2>${esc(d.title)}</h2><p>${esc(d.text)}</p>${source(r, d.ref)}</article>`));
          const proposals = notes.filter(e => ["promise","open","decision"].includes(e.thread.kind) && relevant(e)).map(e => {
            const ref = [e.record.id, e.record.revision, e.thread.id].join(":");
            return `<article class="kc-entry">${threadHtml(e)}
              ${canEdit ? `<a class="kc-link" href="${url("missioni.html?proposal=" + encode(ref))}">Valuta come missione</a>` : ""}</article>`;
          });
          html = deadlines.concat(proposals).join("");
        }
        results.innerHTML = html || "<p>Nessun elemento corrisponde a questa selezione.</p>";
      }
      tools.querySelectorAll("button").forEach(button => button.addEventListener("click", () => { view = button.dataset.view; render(); }));
      search.addEventListener("input", render);
      filter.addEventListener("change", render);
      entity.addEventListener("change", render);
      render();
      if (anchor) document.getElementById(anchor.id)?.scrollIntoView({ block: "start" });
    } catch (error) {
      summary.textContent = error.message || "Impossibile aprire le cronache.";
    }
  });
})();
