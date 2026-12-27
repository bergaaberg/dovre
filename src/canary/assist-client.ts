/**
 * Progressive mobile-first + desktop IntelliSense for `data-assist-*` inputs (#747).
 * Strict DOM APIs only (`createElement` + `textContent`), zero `innerHTML`, zero inline `style`.
 */
export const assistScript = String.raw`
let assistSeq = 0;

function mountAssistInputs(root) {
  const scope = root && root.querySelectorAll ? root : document;
  scope.querySelectorAll("[data-assist-pack][data-assist-action]").forEach(el => {
    if (el.dataset.assistMounted === "true") return;
    el.dataset.assistMounted = "true";
    const pack = el.dataset.assistPack || "";
    const action = el.dataset.assistAction || "";
    if (!pack || !action) return;

    const wrap = el.closest(".cx-assist-wrap") || el.parentElement;
    if (!wrap) return;

    const uid = "cx-assist-" + (++assistSeq);
    const listId = uid + "-list";
    el.setAttribute("role", "combobox");
    el.setAttribute("aria-autocomplete", "list");
    el.setAttribute("aria-expanded", "false");
    el.setAttribute("aria-controls", listId);

    const ribbon = document.createElement("div");
    ribbon.className = "cx-assist-ribbon";
    ribbon.id = listId;
    ribbon.setAttribute("role", "listbox");
    ribbon.setAttribute("aria-label", "Suggestions");
    ribbon.hidden = true;

    const tools = document.createElement("div");
    tools.className = "cx-assist-tools";
    tools.setAttribute("aria-label", "Quick SQL symbols");

    wrap.appendChild(ribbon);
    wrap.appendChild(tools);

    const defaultQuick = ["*", "=", "!=", "''", "()", ",", "LIMIT 25"];
    let timer, blurTimer, ctl;
    let items = [];
    let replaceStart = 0;
    let replaceEnd = 0;
    let activeIdx = -1;
    let navigated = false;
    let renderedQuick = "";

    function hideRibbon() {
      ribbon.hidden = true;
      activeIdx = -1;
      navigated = false;
      el.setAttribute("aria-expanded", "false");
      el.removeAttribute("aria-activedescendant");
    }

    function setActive(idx, fromArrow) {
      const opts = ribbon.querySelectorAll(".cx-assist-opt");
      opts.forEach((btn, i) => btn.setAttribute("aria-selected", i === idx ? "true" : "false"));
      activeIdx = idx;
      if (fromArrow) navigated = true;
      if (idx >= 0 && opts[idx]) {
        el.setAttribute("aria-activedescendant", opts[idx].id);
        opts[idx].scrollIntoView({ block: "nearest", inline: "nearest" });
      } else {
        el.removeAttribute("aria-activedescendant");
      }
    }

    function applyText(insert, start, end, caretOffset) {
      const text = el.value || "";
      const s = Math.max(0, Math.min(text.length, start));
      const e = Math.max(s, Math.min(text.length, end));
      if (typeof el.setRangeText === "function") {
        el.setRangeText(insert, s, e, "end");
      } else {
        el.value = text.slice(0, s) + insert + text.slice(e);
      }
      const nextPos = caretOffset !== undefined ? s + caretOffset : s + insert.length;
      if (typeof el.setSelectionRange === "function") {
        el.setSelectionRange(nextPos, nextPos);
      }
      el.focus({ preventScroll: true });
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }

    function acceptItem(idx) {
      const item = items[idx];
      if (!item) return;
      const cur = typeof el.selectionStart === "number" ? el.selectionStart : (el.value || "").length;
      const s = Math.min(replaceStart, cur);
      const e = Math.max(replaceEnd, cur);
      applyText(item.insert || item.label || "", s, e);
      navigated = false;
      scheduleFetch(0);
    }

    function renderQuick(keys) {
      const list = Array.isArray(keys) && keys.length ? keys : defaultQuick;
      const sig = list.join("\0");
      if (sig === renderedQuick) return;
      renderedQuick = sig;
      const frag = document.createDocumentFragment();
      list.forEach(tok => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "cx-assist-key";
        btn.tabIndex = -1;
        btn.textContent = tok;
        btn.addEventListener("pointerdown", e => e.preventDefault());
        btn.addEventListener("click", () => {
          const s = typeof el.selectionStart === "number" ? el.selectionStart : (el.value || "").length;
          const e = typeof el.selectionEnd === "number" ? el.selectionEnd : s;
          if (tok === "''" || tok === "()") {
            applyText(tok, s, e, 1);
          } else {
            const before = s > 0 ? (el.value || "").charAt(s - 1) : "";
            const needSpace = tok !== "," && before && !/[\s(,]/.test(before);
            applyText((needSpace ? " " : "") + tok, s, e);
          }
          scheduleFetch(0);
        });
        frag.appendChild(btn);
      });
      const clearBtn = document.createElement("button");
      clearBtn.type = "button";
      clearBtn.className = "cx-assist-key";
      clearBtn.tabIndex = -1;
      clearBtn.textContent = "Clear";
      clearBtn.addEventListener("pointerdown", e => e.preventDefault());
      clearBtn.addEventListener("click", () => {
        el.value = "";
        if (typeof el.setSelectionRange === "function") el.setSelectionRange(0, 0);
        el.focus({ preventScroll: true });
        el.dispatchEvent(new Event("input", { bubbles: true }));
        scheduleFetch(0);
      });
      frag.appendChild(clearBtn);
      tools.replaceChildren(frag);
    }

    function renderItems(nextItems) {
      items = nextItems;
      activeIdx = -1;
      navigated = false;
      if (!items.length) {
        ribbon.replaceChildren();
        hideRibbon();
        return;
      }
      const frag = document.createDocumentFragment();
      items.forEach((item, i) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "cx-assist-opt";
        btn.id = listId + "-opt-" + i;
        btn.tabIndex = -1;
        btn.setAttribute("role", "option");
        btn.setAttribute("aria-selected", "false");

        const badge = document.createElement("span");
        badge.className = "cx-assist-kind";
        badge.dataset.kind = item.kind || "kw";
        badge.textContent = item.kind || "kw";

        const label = document.createElement("span");
        label.className = "cx-assist-label";
        label.textContent = item.label || item.insert || "";

        btn.appendChild(badge);
        btn.appendChild(label);

        if (item.detail) {
          const detail = document.createElement("span");
          detail.className = "cx-assist-detail";
          detail.textContent = item.detail;
          btn.appendChild(detail);
        }

        btn.addEventListener("pointerdown", e => e.preventDefault());
        btn.addEventListener("click", () => acceptItem(i));
        frag.appendChild(btn);
      });
      ribbon.replaceChildren(frag);
      ribbon.hidden = false;
      el.setAttribute("aria-expanded", "true");
    }

    async function runFetch() {
      ctl?.abort();
      const myCtl = new AbortController();
      ctl = myCtl;
      const text = el.value || "";
      const cursor = typeof el.selectionStart === "number" ? el.selectionStart : text.length;
      const qs = new URLSearchParams({
        pack,
        action,
        text,
        cursor: String(cursor),
      });
      try {
        const res = await fetch("/api/assist?" + qs.toString(), { signal: myCtl.signal, redirect: "error" });
        if (!res.ok || myCtl.signal.aborted) return;
        const data = await res.json();
        if (myCtl.signal.aborted || !data || !Array.isArray(data.items)) return;
        replaceStart = typeof data.replaceStart === "number" ? data.replaceStart : cursor;
        replaceEnd = typeof data.replaceEnd === "number" ? data.replaceEnd : cursor;
        if (data.quick) renderQuick(data.quick);
        renderItems(data.items);
      } catch {}
    }

    function scheduleFetch(delayMs) {
      clearTimeout(timer);
      timer = setTimeout(runFetch, delayMs);
    }

    renderQuick(defaultQuick);

    el.addEventListener("focus", () => {
      clearTimeout(blurTimer);
      scheduleFetch(0);
    });
    el.addEventListener("input", () => scheduleFetch(80));
    el.addEventListener("click", () => scheduleFetch(40));
    el.addEventListener("keyup", e => {
      if (["ArrowDown", "ArrowUp", "Escape", "Tab", "Enter", "Shift", "Control", "Alt", "Meta"].includes(e.key)) return;
      scheduleFetch(60);
    });
    el.addEventListener("keydown", e => {
      if (e.isComposing) return;
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        hideRibbon();
        el.form?.requestSubmit();
        return;
      }
      if (e.ctrlKey && e.code === "Space") {
        e.preventDefault();
        scheduleFetch(0);
        return;
      }
      if (ribbon.hidden || !items.length) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActive((activeIdx + 1) % items.length, true);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActive(activeIdx <= 0 ? items.length - 1 : activeIdx - 1, true);
      } else if (e.key === "Tab") {
        e.preventDefault();
        acceptItem(activeIdx >= 0 ? activeIdx : 0);
      } else if (e.key === "Enter" && navigated && activeIdx >= 0) {
        e.preventDefault();
        acceptItem(activeIdx);
      } else if (e.key === "Escape") {
        e.preventDefault();
        hideRibbon();
      }
    });
    el.addEventListener("blur", () => {
      clearTimeout(blurTimer);
      blurTimer = setTimeout(() => {
        if (document.activeElement !== el) hideRibbon();
      }, 160);
    });
  });
}
`;
