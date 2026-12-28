// Small SVG charts. Each one is drawn for the current width of its container,
// so text keeps its size on a phone. All text is set with textContent.

const SVG = "http://www.w3.org/2000/svg";

export function el(tag, attributes = {}, ...children) {
  const svgTags = ["svg", "g", "line", "circle", "rect", "path", "text"];
  const node = svgTags.includes(tag) ? document.createElementNS(SVG, tag) : document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

const tooltip = document.getElementById("tooltip");

function place(x, y) {
  const box = tooltip.getBoundingClientRect();
  tooltip.style.left = `${Math.max(8, Math.min(x + 14, innerWidth - box.width - 8))}px`;
  tooltip.style.top = `${y + box.height + 26 > innerHeight ? y - box.height - 12 : y + 16}px`;
}

/** Show a value and its label on hover, touch and keyboard focus. */
export function describe(node, value, label) {
  node.setAttribute("tabindex", "0");
  node.setAttribute("aria-label", `${label}: ${value}`);
  if (node instanceof SVGElement) node.setAttribute("role", "img");
  const show = (x, y) => {
    tooltip.replaceChildren(el("strong", {}, value), label);
    tooltip.hidden = false;
    place(x, y);
  };
  node.addEventListener("pointermove", (e) => show(e.clientX, e.clientY));
  node.addEventListener("focus", () => {
    const box = node.getBoundingClientRect();
    show(box.left + box.width / 2, box.top + box.height / 2);
  });
  for (const event of ["pointerleave", "blur"]) node.addEventListener(event, () => (tooltip.hidden = true));
}
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") tooltip.hidden = true;
});

const drawn = new Map();
new ResizeObserver(() => {
  for (const [box, chart] of drawn) if (box.clientWidth !== chart.width) redraw(box);
}).observe(document.body);

function redraw(box) {
  const chart = drawn.get(box);
  chart.width = box.clientWidth;
  box.replaceChildren(chart.draw(Math.max(chart.width, 260)));
}

function mount(box, draw) {
  drawn.set(box, { draw, width: 0 });
  redraw(box);
}

const canvas = (width, height, label) =>
  el("svg", { viewBox: `0 0 ${width} ${height}`, width, height, role: "group", "aria-label": label });
const line = (x1, y1, x2, y2, className) => el("line", { x1, y1, x2, y2, class: className });
const text = (x, y, content, className = "", anchor = "start") =>
  el("text", { x, y, class: className, "text-anchor": anchor }, content);

function dot(svg, x, y, className, value, label) {
  svg.append(el("circle", { cx: x, cy: y, r: 6, class: className }));
  const hit = el("circle", { cx: x, cy: y, r: 13, class: "hit" });
  describe(hit, value, label);
  svg.append(hit);
}

/** Lines over ordered categories, each point with its own tooltip. */
export function lines(box, { categories, series, ticks, label, axis }) {
  mount(box, (width) => {
    const height = 320;
    const [left, right, top, bottom] = [36, width - 24, 12, height - 46];
    const svg = canvas(width, height, label);
    const x = (i) => left + 20 + (i * (right - left - 20)) / (categories.length - 1);
    const y = (v) => bottom - (v / ticks.at(-1)) * (bottom - top);
    for (const tick of ticks) {
      svg.append(line(left, y(tick), right, y(tick), "grid"), text(left - 8, y(tick) + 4, tick.toFixed(1), "", "end"));
    }
    categories.forEach((c, i) => svg.append(text(x(i), bottom + 20, c, "", i === categories.length - 1 ? "end" : "middle")));
    svg.append(text((left + right) / 2, height - 6, axis, "", "middle"));
    for (const { id, points } of series) {
      const d = points.map((p, i) => `${i ? "L" : "M"}${x(i)} ${y(p.value)}`).join("");
      svg.append(el("path", { d, class: `series stroke-${id}` }));
    }
    for (const { id, name, points } of series) {
      points.forEach((p, i) => dot(svg, x(i), y(p.value), `fill-${id} ring`, p.text, `${name}, ${p.label}`));
    }
    return svg;
  });
}

export function table(headings, rows) {
  const cell = (tag, content, scope) => el(tag, scope ? { scope } : {}, content instanceof Node ? content : String(content));
  return el("table", {},
    el("thead", {}, el("tr", {}, ...headings.map((h) => cell("th", h, "col")))),
    el("tbody", {}, ...rows.map(([first, ...rest]) =>
      el("tr", {}, cell("th", first, "row"), ...rest.map((v) => cell("td", v))))));
}
