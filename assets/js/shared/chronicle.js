// Read-only views of the approved Chronicle revisions. Never merge them into
// author-edited blocks, mission objectives, the game clock or journal storage.
const key = value => String(value ?? "").trim().replace(/\s+/g, " ").toLocaleLowerCase("it");
const app = () => window.CriptaApp;
let pending;

export const kinds = {
  fact: "Fatto", report: "Testimonianza", hypothesis: "Ipotesi", decision: "Decisione",
  promise: "Promessa", open: "Domanda", past: "Antefatto", resolution: "Risposta"
};

export async function read({ withPermissions = false } = {}) {
  const token = app().auth.getToken();
  const campaignId = app().campaigns.currentId();
  if (!token) throw new Error("Accedi con il tuo account della campagna per aprire le cronache.");
  if (!pending || pending.token !== token || pending.campaignId !== campaignId) {
    const request = app().api.get("api/chronicle", { token, campaignId, cache: false });
    pending = { request, token, campaignId };
  }
  const { request } = pending;
  try {
    const payload = await request;
    if (app().auth.getToken() !== token || app().campaigns.currentId() !== campaignId) throw new Error("Campagna cambiata.");
    if (!Array.isArray(payload?.data) || payload.campaignId !== campaignId) throw new Error("Cronache non disponibili.");
    const records = payload.data.filter(record => record.campaignId === campaignId)
      .sort((a,b) => b.playedOn.localeCompare(a.playedOn) || b.updatedAt.localeCompare(a.updatedAt));
    return withPermissions ? { records, canEdit: !!payload.permissions?.canEdit } : records;
  } finally {
    if (pending?.request === request) pending = null;
  }
}

export function asSearchItems(records) {
  return records.map(record => ({
    type: "session", title: record.title, subtitle: "Khuzoe Chronicle · " + dateLabel(record),
    tags: [...record.party, ...record.links.map(link => link.name), ...record.threads.map(t => t.topic)].filter(Boolean),
    content: [record.teaser, record.gameDate, record.resume.situation, record.resume.where,
      ...record.scenes.flatMap(scene => [scene.title, scene.text, ...scene.present, ...scene.mentioned]),
      ...record.threads.flatMap(t => [t.text, t.by, ...t.about]),
      ...record.deadlines.flatMap(d => [d.title, d.text, d.when])].join(" "),
    url: "pages/sessioni.html#" + record.id
  }));
}

export function dateLabel(record) {
  return record.playedOn.split("-").reverse().join("/");
}

export function threadNames(thread) {
  return [...new Set([thread.by, ...thread.about].filter(Boolean))];
}

// Only topics explicitly associated by the reviewers share a history.
// A later observation without a status does not reopen a solved question.
export function investigations(records) {
  const groups = new Map();
  for (const record of [...records].reverse()) {
    for (const thread of record.threads) {
      const topic = key(thread.topic);
      if (!topic) continue;
      if (!groups.has(topic)) groups.set(topic, { title: thread.topic, status: "", entries: [] });
      const group = groups.get(topic);
      if (thread.status) group.status = thread.status;
      group.entries.push({ record, thread });
    }
  }
  return [...groups.values()].sort((a, b) => b.entries.at(-1).record.playedOn.localeCompare(a.entries.at(-1).record.playedOn));
}

export function related(records, type, entity) {
  const ids = [entity.id, entity.legacyCharacterId, entity.ownerCharacterId, entity.actorId].filter(Boolean).map(String);
  const name = key(entity.name || entity.title);
  return records.flatMap(record => {
    const links = record.links.filter(link => link.type === type);
    const match = links.find(link => {
      if (entity.actorId && link.actorId) return entity.actorId === link.actorId &&
        (!entity.worldId || !link.worldId || entity.worldId === link.worldId);
      return ids.includes(link.id);
    });
    // Never redirect a confirmed link to a different entity with the same name.
    if (!match && (!name || record.links.some(link => key(link.name) === name))) return [];
    const names = [name, key(match?.name), ...(match?.aliases || []).map(key)].filter(Boolean);
    const mentions = value => names.includes(key(value));
    const threads = record.threads.filter(t => threadNames(t).some(mentions) || (type === "mission" && mentions(t.topic)));
    const scenes = record.scenes.filter(s => [...s.present, ...s.mentioned].some(mentions));
    if (!match && !threads.length && !scenes.length && !(type === "player" && record.party.some(mentions))) return [];
    return [{ record, threads, scenes, confirmed: !!match }];
  });
}

export function chapterNotes(entries, policy) {
  const approved = new Set(policy?.approved);
  return entries.flatMap(({ record, threads, confirmed }) => threads.flatMap(thread => {
    const ref = [record.id, record.revision, thread.id].join(":");
    const automatic = confirmed && ["fact", "decision", "resolution"].includes(thread.kind);
    if (policy !== "preview" && !(policy?.mode === "automatic" && automatic)
      && !(policy?.mode === "assisted" && approved.has(ref))) return [];
    return [{ ref, record, thread }];
  }));
}

function policyEditor(node, policy, entries) {
  const editor = document.createElement("details");
  editor.className = "kc-policy";
  editor.innerHTML = '<summary>Khuzoe Chronicle</summary><label>Integrazioni al capitolo' +
    '<select data-kc-mode><option value="protected">Protetto</option><option value="assisted">Assistito</option>' +
    '<option value="automatic">Automatico</option></select></label>' +
    '<small></small><div class="kc-policy-list" hidden></div>';
  const mode = editor.querySelector("select");
  const list = editor.querySelector(".kc-policy-list");
  const help = editor.querySelector("small");
  mode.value = policy?.mode || "protected";
  const redraw = () => {
    list.hidden = mode.value !== "assisted";
    help.textContent = ({
      protected: "Conserva il testo scritto a mano. La storia delle sessioni rimane separata.",
      assisted: "Seleziona le note da aggiungere in fondo al capitolo e salva il dossier. Una revisione richiede una nuova selezione.",
      automatic: "Mostra in fondo al capitolo fatti, decisioni e risposte delle sessioni con un collegamento confermato a questa scheda."
    })[mode.value];
    if (!list.hidden && !list.childElementCount) {
      const selected = new Set(policy?.approved);
      for (const { ref, record, thread } of chapterNotes(entries, "preview")) {
        const label = document.createElement("label");
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.dataset.kcApprove = "";
        checkbox.value = ref;
        checkbox.checked = selected.has(ref);
        label.append(checkbox, [dateLabel(record), kinds[thread.kind], thread.by, thread.text].filter(Boolean).join(" · "));
        list.append(label);
      }
      if (!list.childElementCount) list.textContent = "Nessuna annotazione disponibile.";
    }
  };
  mode.addEventListener("change", redraw);
  redraw();
  node.append(editor);
}

export function dossier(panel, records, type, entity, editing) {
  if (!panel.isConnected) return;
  const entries = related(records, type, entity);
  if (editing) {
    panel.querySelectorAll("[data-managed-profile-block]").forEach(node => {
      const block = entity.blocks?.find(b => b.id === node.dataset.managedProfileBlockId);
      const content = node.querySelector(".managed-profile-edit-block-content");
      if (content && block && block.type !== "secret_dossier" && !content.querySelector(".kc-policy")) {
        policyEditor(content, block.chronicle, entries);
      }
    });
    return;
  }
  if (!entries.length) return;
  const history = document.createElement("section");
  panel.append(history);
  mount(history, records, type, entity);
  panel.querySelectorAll(".managed-profile-block").forEach(node => {
    const block = entity.blocks?.find(b => b.id === node.dataset.kcChapter);
    if (!block?.chronicle || block.type === "secret_dossier") return;
    const notes = chapterNotes(entries, block.chronicle);
    const body = node.querySelector(".managed-profile-markdown");
    if (!notes.length || !body) return;
    const section = document.createElement("aside");
    section.className = "kc-addenda";
    for (const { record, thread } of notes) {
      const p = document.createElement("p");
      const source = document.createElement("a");
      source.href = app().urls.site("pages/sessioni.html#" + record.id);
      source.textContent = [dateLabel(record), kinds[thread.kind], thread.by].filter(Boolean).join(" · ");
      p.append(source, " ", thread.text);
      section.append(p);
    }
    body.after(section);
  });
}

export function mount(root, records, type, entity) {
  if (!root.isConnected) return;
  const entries = related(records, type, entity);
  if (!entries.length) return;
  const esc = app().utils.escapeHtml;
  root.classList.add("kc-history");
  root.innerHTML = '<details><summary><i class="fa-solid fa-feather-pointed" aria-hidden="true"></i> Storia nelle sessioni (' + entries.length + ')</summary>' +
    entries.map(({ record, threads, scenes }) => {
      const notes = threads.map(t => "<p><strong>" + esc(kinds[t.kind]) + (t.by ? " · " + esc(t.by) : "") + "</strong> " + esc(t.text) + "</p>").join("");
      const excerpt = scenes.map(s => "<p>" + esc(s.title) + "</p>").join("") || "<p>" + esc(record.teaser) + "</p>";
      return '<article><a href="' + esc(app().urls.site("pages/sessioni.html#" + record.id)) + '">' +
        esc(dateLabel(record) + " · " + record.title) + "</a>" + (notes || excerpt) + "</article>";
    }).join("") + "</details>";
  root.hidden = false;
}

function parseGameDate(value, definition, engine) {
  const numeric = /^(-?\d{1,8})-(\d+)-(\d+)$/.exec(value);
  const named = /^(\d+)\s+(.+)\s+(-?\d{1,8})$/.exec(value);
  if (!numeric && !named) return null;
  const months = numeric ? [definition.months[Number(numeric[2])-1]] : definition.months.filter(m => key(m.name) === key(named[2]));
  if (months.length !== 1 || !months[0]) return null;
  return engine.normalizeDate(definition, {
    year: Number(numeric ? numeric[1] : named[3]), monthId: months[0].id,
    day: Number(numeric ? numeric[3] : named[1])
  }, { strict: true });
}

export function calendarEvents(records, definition, engine) {
  const def = engine.normalizeDefinition(definition);
  return records.flatMap(record => {
    const base = parseGameDate(record.gameDate, def, engine);
    return record.deadlines.flatMap((d, index) => {
      const date = d.dayOffset == null ? parseGameDate(d.when, def, engine)
        : base && engine.addDays(def, base, d.dayOffset);
      const [hour, minute] = (d.time || "00:00").split(":").map(Number);
      const time = engine.normalizeTime(def, { hour, minute }, { strict: true });
      if (!date || !time) return [];
      return [{
        id: record.id + "-" + index, chronicleId: record.id, kind: "deadline", status: "scheduled",
        title: d.title, description: d.text, start: { date, time }, allDay: !d.time,
        end: null, visibility: "players", canEdit: false
      }];
    });
  });
}
