/**
 * Progressive enhancement registry for host-owned `SurfaceBlock` mounts (#692, #710).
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

function appendInlineCode(parent, text) {
  const parts = text.split(/(\x60[^\x60]+\x60)/g);
  for (const part of parts) {
    if (part.length >= 2 && part.startsWith("\x60") && part.endsWith("\x60")) {
      const code = document.createElement("code");
      code.className = "cx-md-code";
      code.textContent = part.slice(1, -1);
      parent.appendChild(code);
    } else if (part) {
      parent.appendChild(document.createTextNode(part));
    }
  }
}

function renderMarkdownSurface(el, fallbackText) {
  const root = document.createElement("div");
  root.className = "cx-md";
  const lines = fallbackText.split(/\r?\n/);
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trimStart().startsWith("\x60\x60\x60")) {
      const codeLines = [];
      i++;
      while (i < lines.length && !lines[i].trimStart().startsWith("\x60\x60\x60")) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      const pre = document.createElement("pre");
      pre.className = "cx-md-pre";
      const code = document.createElement("code");
      code.textContent = codeLines.join("\n");
      pre.appendChild(code);
      root.appendChild(pre);
      continue;
    }
    if (!line.trim()) { i++; continue; }
    const hMatch = /^#{1,3}\s+(.+)$/.exec(line);
    if (hMatch) {
      const h = document.createElement("h3");
      h.className = "cx-md-h";
      appendInlineCode(h, hMatch[1]);
      root.appendChild(h);
      i++;
      continue;
    }
    if (/^\s*(?:[-*]|\d+\.)\s+/.test(line)) {
      const ul = document.createElement("ul");
      ul.className = "cx-md-list";
      while (i < lines.length && /^\s*(?:[-*]|\d+\.)\s+/.test(lines[i])) {
        const li = document.createElement("li");
        appendInlineCode(li, lines[i].replace(/^\s*(?:[-*]|\d+\.)\s+/, ""));
        ul.appendChild(li);
        i++;
      }
      root.appendChild(ul);
      continue;
    }
    const para = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trimStart().startsWith("\x60\x60\x60") &&
      !/^#{1,3}\s+/.test(lines[i]) &&
      !/^\s*(?:[-*]|\d+\.)\s+/.test(lines[i])
    ) {
      para.push(lines[i].trim());
      i++;
    }
    const p = document.createElement("p");
    p.className = "cx-md-p";
    appendInlineCode(p, para.join(" "));
    root.appendChild(p);
  }
  const pre = el.querySelector(".cx-surface-fallback");
  if (pre) pre.replaceWith(root);
  else el.appendChild(root);
}

surfaceRenderers.set("diff", (el, fallbackText) => renderDiffSurface(el, fallbackText));
surfaceRenderers.set("markdown", (el, fallbackText) => renderMarkdownSurface(el, fallbackText));
for (const kind of ["terminal", "sql"]) {
  surfaceRenderers.set(kind, () => {});
}

function mountCanarySurfaces(root) {
  const scope = root && root.querySelectorAll ? root : document;
  scope.querySelectorAll("[data-surface-mount]").forEach(el => {
    if (el.dataset.surfaceMounted === "true" || el.dataset.surfaceSsr === "true") return;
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
  if (typeof mountAssistInputs === "function") mountAssistInputs(scope);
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
