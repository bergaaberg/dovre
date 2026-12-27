/**
 * Progressive enhancement registry for host-owned `SurfaceBlock` mounts (#692).
 * Strict DOM APIs only (`createElement` + `textContent`), zero `innerHTML`.
 */
export const surfaceScript = String.raw`
const surfaceRenderers = new Map();

function renderDiffSurface(el, fallbackText) {
  const body = document.createElement("div");
  body.className = "cx-surface-body";
  const lines = fallbackText.split(/\r?\n/);
  for (const line of lines) {
    const row = document.createElement("div");
    row.className = "cx-diff-line";
    if (line.startsWith("@@") || line.startsWith("+++") || line.startsWith("---") || line.startsWith("diff ")) {
      row.dataset.diff = "hunk";
    } else if (line.startsWith("+")) {
      row.dataset.diff = "add";
    } else if (line.startsWith("-")) {
      row.dataset.diff = "del";
    } else {
      row.dataset.diff = "ctx";
    }
    row.textContent = line;
    body.appendChild(row);
  }
  const pre = el.querySelector(".cx-surface-fallback");
  if (pre) pre.replaceWith(body);
  else el.appendChild(body);
}

surfaceRenderers.set("diff", (el, fallbackText) => renderDiffSurface(el, fallbackText));
for (const kind of ["terminal", "sql", "markdown"]) {
  surfaceRenderers.set(kind, () => {});
}

function mountCanarySurfaces(root) {
  const scope = root && root.querySelectorAll ? root : document;
  scope.querySelectorAll("[data-surface-mount]").forEach(el => {
    if (el.dataset.surfaceMounted === "true") return;
    const mount = el.dataset.surfaceMount || "";
    const fn = surfaceRenderers.get(mount);
    if (!fn) return;
    const pre = el.querySelector(".cx-surface-fallback");
    const fallbackText = pre ? pre.textContent || "" : "";
    let props = {};
    try { props = JSON.parse(el.dataset.surfaceProps || "{}"); } catch {}
    fn(el, fallbackText, props);
    el.dataset.surfaceMounted = "true";
  });
}

window.__canarySurfaces = {
  register(mount, fn) {
    if (typeof mount === "string" && typeof fn === "function") {
      surfaceRenderers.set(mount, fn);
      mountCanarySurfaces(document);
    }
  },
  mountAll: mountCanarySurfaces,
};
mountCanarySurfaces(document);
`;
