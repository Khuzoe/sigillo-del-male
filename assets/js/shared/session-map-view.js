export const categories = {
  player: ["PG", "Personaggi"], npc: ["NPC", "NPC"], location: ["Luogo", "Luoghi"],
  item: ["Oggetto", "Oggetti"], mission: ["Missione", "Missioni"]
};

const paths = {
  session: "M12 6Q7 2 2 4v15q5-2 10 2 5-4 10-2V4q-5-2-10 2v15 M5 8l4 1m-4 3 4 1m6-4 4-1m-4 5 4-1",
  npc: "M3 3q9 4 18 0v7q0 8-9 12-9-4-9-12z M6 9q3-1 4 2-3 1-4-2zm12 0q-3-1-4 2 3 1 4-2z M9 16q3-2 6 0",
  player: "m3 3 4 1 12 13-2 2L4 7z M14.5 19.5l5-5M18 18l3 3m-7-13 3-4 4-1-1 4-4 4M8 13l-3 4 2 2 4-4M4.5 14.5l5 5M6 18l-3 3",
  location: "M3 21h18V5h-3v3h-3V5H9v3H6V5H3z M9 21v-6l3-3 3 3v6M12 5V1l5 1-5 2",
  mission: "M5 22V3q4-3 8 0t8 0v10q-4 3-8 0t-8 0",
  item: "M2 9l5-6h10l5 6-10 12z M2 9h20M12 3 8 9l4 12 4-12z",
  event: "M3 22 17 8M6 18Q4 4 21 2q0 6-2 9l-5 2h3q-3 4-11 5Z",
  mention: "M12 1q1 10 10 11-9 1-10 11Q11 13 2 12 11 11 12 1Z M19 2v5m-2.5-2.5h5M4 17v4m-2-2h4",
  topic: "M1 12Q12-4 23 12 12 28 1 12Z M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0Z",
  deadline: "M4 2h16M4 22h16M6 2v4q0 3 6 6t6 6v4M18 2v4q0 3-6 6t-6 6v4M9 19h6l-3-3z",
  left: "m15 5-7 7 7 7", right: "m9 5 7 7-7 7", back: "M4 11h11a6 6 0 0 1 0 12M4 11l6-6m-6 6 6 6",
  plus: "M5 12h14M12 5v14", minus: "M5 12h14", close: "M6 6l12 12M6 18 18 6",
  fit: "M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
  home: "m2 11 10-9 10 9M5 9v12h5v-7h4v7h5V9",
  list: "M8 5h13M3 5h.2M8 12h13M3 12h.2M8 19h13M3 19h.2",
  refresh: "M20 5v5h-5M4 19v-5h5M20 10a8.3 8.3 0 0 0-16-1M4 14a8.3 8.3 0 0 0 16 1",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM15 15l6 6",
  open: "M5 19 19 5M6 5h13v13"
};

export function icon(name) {
  return `<svg aria-hidden="true" class="lm-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`;
}

function compass(x, y, radius) {
  // A fixed set of fine ticks keeps the drawing still while exploring nodes.
  const ticks = Array.from({ length: 72 }, (_, i) =>
    `<path transform="rotate(${i * 5})" d="M0 -100v${i % 3 ? 2 : 5}"/>`).join("");
  const points = Array.from({ length: 8 }, (_, i) =>
    `<path transform="rotate(${i * 45})" d="M-5 -41 0 -${i % 2 ? 69 : 93} 5 -41 M0 -41V-${i % 2 ? 69 : 93}"/>`).join("");
  return `<g transform="translate(${x} ${y}) scale(${radius / 100})" class="lm-compass">
    <circle r="100"/><circle r="94"/><circle r="73" stroke-dasharray="1 3"/><circle r="45"/>
    ${ticks}${points}</g>`;
}


const esc = value => window.CriptaApp.utils.escapeHtml(String(value));
export function avatar(node, lazy = false) {
  const image = node.image && window.CriptaApp.utils.resolveImageUrl(node.image);
  const frame = node.frame ? [node.frame.x, node.frame.y, node.frame.zoom].join(",") : "";
  const img = image && /^(https?:|\.{0,2}\/|data:image\/(?:webp|png|jpeg);base64,|blob:)/i.test(image)
    ? `<img src="${esc(image)}" alt="" referrerpolicy="no-referrer" ${lazy ? 'loading="lazy"' : ""}
        data-frame="${esc(frame)}" class="${node.portrait ? "lm-portrait" : ""}">` : "";
  return `<span class="lm-avatar" aria-hidden="true">${icon(node.type)}${img}</span>`;
}

function medallion(node, members = []) {
  const group = members.length > 1;
  const art = group ? `<span class="lm-bunch">${members.slice(0, 4).map(n => avatar(n)).join("")}</span>` : avatar(node);
  return `<span class="lm-seal">${art}</span>
    <span class="lm-name">${group ? "Incaricati" : esc(node.name)}</span>
    <span class="lm-kind">${group ? members.length + " personaggi" : categories[node.type][0]}</span>`;
}

// Attach arrows to the actual rims. On a phone the upper lines leave below
// the names, so they never cross their captions. Reverse the path for incoming facts.
function connector(a, b, u, v, row, i) {
  if (!row.outgoing) { [a, b] = [b, a]; [u, v] = [v, u]; }
  const angle = Math.atan2(b[1] - v[1], b[0] - v[0]) * 180 / Math.PI;
  return `<g data-line="${i}" class="lm-thread ${row.edge.basis === "report" ? "lm-report" : ""}">
    <path d="M${a}C${u} ${v} ${b}" fill="none" stroke="currentColor"/>
    <path d="M0 0 -11 -4.5 -8 0 -11 4.5Z" fill="currentColor" transform="translate(${b}) rotate(${angle})"/>
  </g>`;
}

function arrange(stage, rows) {
  const w = stage.clientWidth;
  if (!w) return;
  const center = stage.querySelector(".is-center"), small = w < 640;
  const count = rows.length, solo = count === 1, flat = count <= 2;
  const r = center.firstElementChild.offsetWidth / 2;
  const sats = [...stage.querySelectorAll(".lm-peer")], verbs = [...stage.querySelectorAll(".lm-verb")];
  const s = sats[0]?.firstElementChild.offsetWidth / 2 || 0;
  const bottom = i => flat ? solo || i === 1 : i > 1;
  const maxHeight = low => Math.max(0, ...sats.map((el, i) => bottom(i) === low ? el.offsetHeight : 0));
  const place = (el, x, y) => { el.style.left = x + "px"; el.style.top = y + "px"; };
  const top = small ? 15 : 30;
  const upper = top + maxHeight(false) + 40;
  const cx = w * (!small && solo ? .285 : .5);
  const cy = !count ? 124 : small ? solo ? r + 36 : upper + r + (flat ? 52 : 18) : flat ? 143 : 184;
  const base = cy - r + center.offsetHeight;
  const lower = base + 39, lowY = base + 83 + s;
  const height = !count ? base + 42 : small ? lowY - s + maxHeight(true) + 20 :
    flat ? Math.max(300, base + 24) : Math.max(436, 318 - s + maxHeight(true) + 25);
  stage.style.height = height + "px";
  place(center, cx, cy - r);
  let lines = compass(cx, cy, r + 30);
  rows.forEach((row, i) => {
    const node = sats[i], label = verbs[i];
    const side = solo || i % 2 ? 1 : -1;
    const low = bottom(i), straight = flat || count === 3 && i === 2;
    const across = flat || count === 3 && i === 1;
    const x = small ? (straight ? cx : w * (.5 + .27 * side)) : solo ? w * .74 : w * (.5 + .362 * side);
    const y = small ? (low ? lowY : top + s) : across ? cy : low ? 318 : top + s;
    place(node, x, y - s);
    let a, b, u, v, lx, ly;
    if (small) {
      const d = low ? 1 : -1;
      lx = x;
      ly = low ? lower : upper;
      if (straight) {
        const start = low ? base + 5 : cy - r - 12;
        const end = low ? y - s - 6 : y - s + node.offsetHeight + 5;
        a = [cx, start]; b = [cx, end];
        u = [cx, start + d * 14]; v = [cx, end - d * 14];
        ly = (start + end) / 2;
      } else {
        a = [cx + side * (r + 11) * .92, cy + d * (r + 11) * .39];
        b = [x, low ? y - s - 6 : y - s + node.offsetHeight + 5];
        u = [x, cy + d * 34]; v = [x, low ? cy + 56 : cy - 33];
      }
      label.style.maxWidth = Math.min(175, w * (straight ? .8 : .425)) + "px";
    } else {
      const dy = across ? 0 : low ? 1 : -1;
      a = [cx + side * (r + 12) * (across ? 1 : .86), cy + dy * (r + 12) * .51];
      b = [x - side * (s + 7) * (across ? 1 : .95), y - dy * (s + 7) * .32];
      const lift = across ? 0 : low ? -24 : -17;
      lx = (a[0] + b[0]) / 2;
      ly = (a[1] + b[1]) / 2 + lift;
      u = [lx, a[1] + dy * 26 + lift * 4 / 3]; v = [lx, b[1] - dy * 26 + lift * 4 / 3];
      label.style.maxWidth = Math.min(168, Math.abs(a[0] - b[0]) - 20) + "px";
    }
    place(label, lx, ly);
    lines += connector(a, b, u, v, row, i);
  });
  stage.querySelector("svg.lm-lines").innerHTML = lines;
}

export function createBoard(root, scope) {
  const viewport = root.querySelector("#lm-viewport");
  const stage = root.querySelector("#lm-stage");
  const control = action => root.querySelector(`[data-do="${action}"]`);
  let center, edges = [], start = 0, selected = "", visible = [];
  const pageSize = 4;
  let scale = 1, panX = 0, panY = 0, drag;

  function highlight(id) {
    selected = id;
    stage.querySelectorAll(".lm-verb").forEach((el, i) => {
      const active = selected === el.dataset.edge;
      el.setAttribute("aria-pressed", String(active));
      stage.querySelector(`[data-line="${i}"]`)?.classList.toggle("is-lit", active);
    });
  }
  function position() {
    if (!center || !stage.isConnected) return;
    arrange(stage, visible);
    highlight(selected);
  }
  function draw() {
    if (!center) return stage.replaceChildren();
    visible = edges.slice(start, start + pageSize);
    stage.innerHTML = `<svg class="lm-lines" aria-hidden="true" width="100%" height="100%" fill="none"></svg>
      <button type="button" class="lm-node is-center" data-type="${center.type}" data-do="details"
        aria-label="${esc(center.name)} · Vai ai dettagli">${medallion(center)}</button>` +
      visible.map(({ edge, target, members }) => {
        const group = members.length > 1;
        const action = group ? `data-edge="${esc(edge.id)}"` : `data-node="${esc(target.key)}"`;
        const label = group ? "Mostra gli incaricati" : "Esplora i legami di " + target.name;
        const relation = group ? "Incaricati della missione" : [edge.from.name, edge.verb, edge.to.name].join(" ");
        return `<button type="button" class="lm-node lm-peer" data-type="${target.type}" ${action}
          aria-label="${esc(label)}">${medallion(target, members)}</button>
          <button type="button" class="lm-verb" data-edge="${esc(edge.id)}" aria-controls="lm-source"
            aria-label="${esc(relation)} · Mostra la fonte"><span>${esc(group ? "seguono" : edge.verb)}</span></button>`;
      }).join("");
    root.querySelector("#lm-pager").hidden = edges.length <= pageSize;
    root.querySelector("#lm-range").textContent = (start + 1) + "–" + (start + visible.length) + " / " + edges.length;
    control("prev").disabled = !start;
    control("next").disabled = start + pageSize >= edges.length;
    position();
  }

  function transform(factor) {
    scale = Math.min(2.5, Math.max(1, factor));
    const limitX = viewport.clientWidth * (scale - 1) / 2;
    const limitY = viewport.clientHeight * (scale - 1) / 2;
    panX = Math.min(limitX, Math.max(-limitX, panX));
    panY = Math.min(limitY, Math.max(-limitY, panY));
    stage.style.transform = `translate(${panX}px,${panY}px) scale(${scale})`;
    viewport.classList.toggle("is-zoomed", scale > 1);
    control("out").disabled = scale === 1;
    control("in").disabled = scale === 2.5;
  }
  scope.listen(control("in"), "click", () => transform(scale + .5));
  scope.listen(control("out"), "click", () => transform(scale - .5));
  scope.listen(control("fit"), "click", () => transform(1));
  scope.listen(viewport, "pointerdown", event => {
    if (scale === 1 || event.button || event.target.closest("button")) return;
    viewport.setPointerCapture(event.pointerId);
    drag = { x: event.clientX - panX, y: event.clientY - panY };
  });
  scope.listen(viewport, "pointermove", event => {
    if (!drag || !viewport.hasPointerCapture(event.pointerId)) return;
    panX = event.clientX - drag.x;
    panY = event.clientY - drag.y;
    transform(scale);
  });
  scope.listen(viewport, "lostpointercapture", () => { drag = null; });
  scope.listen(viewport, "focusin", event => {
    if (event.target.matches(":focus-visible")) transform(1);
  });
  for (const action of ["prev", "next"]) {
    scope.listen(control(action), "click", () => {
      start += pageSize * (action === "prev" ? -1 : 1);
      transform(1);
      draw();
    });
  }
  const observer = new ResizeObserver(() => { transform(1); position(); });
  observer.observe(viewport);
  document.fonts?.ready.then(position);
  scope.signal.addEventListener("abort", () => observer.disconnect());
  return {
    show(node, rows, id) {
      center = node;
      edges = rows;
      selected = id;
      start = 0;
      transform(1);
      draw();
    },
    highlight
  };
}
