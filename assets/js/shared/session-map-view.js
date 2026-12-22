export const categories = {
  session: ["Sessione", "Sessioni"], player: ["Personaggio giocante", "Giocatori"],
  npc: ["NPC", "NPC"], location: ["Luogo", "Luoghi"], item: ["Oggetto", "Oggetti e bottino"],
  mission: ["Missione", "Missioni"], event: ["Evento", "Eventi"], topic: ["Indagine", "Indagini"],
  deadline: ["Scadenza", "Scadenze"], mention: ["Nome nel testo", "Nomi nel testo"]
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

function line(x, y, dx, dy, linked, index) {
  const mx = x + dx / 2, my = y + dy / 2;
  const bend = (index % 2 ? 1 : -1) * .075;
  return `<g class="lm-thread ${linked ? "is-linked" : ""}">
    <path d="M${x} ${y} Q${mx - dy * bend} ${my + dx * bend} ${x + dx} ${y + dy}"/>
    <rect x="-2.5" y="-2.5" width="5" height="5" transform="translate(${mx - dy * bend / 2} ${my + dx * bend / 2}) rotate(45)"/>
  </g>`;
}

export function createBoard(root, scope) {
  const esc = window.CriptaApp.utils.escapeHtml;
  const viewport = root.querySelector("#lm-viewport");
  const stage = root.querySelector("#lm-stage");
  const control = action => root.querySelector(`[data-do="${action}"]`);
  let center, edges, start = 0, pageSize = 8;
  let scale = 1, panX = 0, panY = 0, drag;

  function draw() {
    const w = viewport.clientWidth, h = viewport.clientHeight;
    if (!center || !w || !h) return;
    pageSize = w < 430 ? 4 : w < 570 || h < 400 ? 6 : 8;
    start -= start % pageSize;
    const visible = edges.slice(start, start + pageSize);
    const x = w / 2, y = h / 2 - 15;
    const width = Math.min(164, w * .286);
    const rx = x - width / 2 - 10, ry = h / 2 - 58;
    let wires = "", buttons = "";
    function button(node, cx, cy, primary) {
      const label = categories[node.type][0] + " · " + node.name;
      return `<button class="lm-node ${primary ? "is-center" : ""}" type="button" data-type="${node.type}"
          ${primary ? 'data-do="details"' : 'data-node="' + esc(node.id) + '"'}
          style="left:${cx}px;top:${cy}px;--lm-width:${width}px" title="${esc(label)}"
          aria-label="${primary ? "Leggi i dettagli di " : "Esplora "}${esc(label)}">
          <span class="lm-seal">${icon(node.type)}</span><span class="lm-name">${esc(node.name)}</span></button>`;
    }
    for (const [i, edge] of visible.entries()) {
      const angle = 2 * Math.PI * i / visible.length - (visible.length === 2 ? 0 : Math.PI / 2);
      const dx = rx * Math.cos(angle), dy = ry * Math.sin(angle);
      wires += line(x, y, dx, dy, edge.linked, i);
      buttons += button(edge.target, x + dx, y + dy, false);
    }
    stage.innerHTML = `<svg class="lm-lines" aria-hidden="true" width="${w}" height="${h}" fill="none">
      ${compass(x, y, Math.min(rx, ry) * .84)}${wires}</svg>${button(center, x, y, true)}${buttons}`;
    const lines = stage.querySelectorAll(".lm-thread");
    stage.querySelectorAll("[data-node]").forEach((el, i) => {
      for (const type of ["pointerenter", "focus", "pointerleave", "blur"]) {
        el.addEventListener(type, () => lines[i].classList.toggle("is-lit", el.matches(":hover, :focus")));
      }
    });
    root.querySelector("#lm-pager").hidden = edges.length <= pageSize;
    root.querySelector("#lm-range").textContent = (start + 1) + "–" + (start + visible.length) + " / " + edges.length;
    control("prev").disabled = !start;
    control("next").disabled = start + pageSize >= edges.length;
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
  const observer = new ResizeObserver(() => { transform(1); draw(); });
  observer.observe(viewport);
  scope.signal.addEventListener("abort", () => observer.disconnect());
  return (selected, links) => {
    center = selected;
    edges = links;
    start = 0;
    transform(1);
    draw();
  };
}
