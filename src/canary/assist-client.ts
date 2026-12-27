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
    tools.setAttribute("role", "group");
    tools.setAttribute("aria-label", action === "sql" ? "Quick SQL symbols" : "Input tools");

    const canFormat = el.dataset.assistFormat === "true";
    const status = document.createElement("span");
    status.className = "cx-assist-status";
    status.setAttribute("role", "status");
    status.hidden = true;

    const sql = action === "sql" && el.tagName === "TEXTAREA";
    const mirror = document.createElement("span");
    const mark = document.createElement("span");
    const ghost = document.createElement("span");
    let inline = false;
    if (sql) {
      const editor = document.createElement("span");
      editor.className = "cx-sql-editor";
      mirror.className = "cx-sql-mirror";
      mirror.setAttribute("aria-hidden", "true");
      mark.className = "cx-sql-caret";
      ghost.className = "cx-sql-ghost";
      const label = wrap.closest("label");
      if (label) {
        el.id ||= uid;
        label.htmlFor = el.id;
      }
      el.setAttribute("aria-label", "SQL");
      el.before(editor);
      editor.append(el, mirror);
      const mode = document.createElement("button");
      mode.type = "button";
      mode.className = "cx-assist-key cx-sql-mode";
      mode.textContent = "Inline predictions";
      mode.setAttribute("aria-pressed", String(inline));
      mode.addEventListener("pointerdown", e => e.preventDefault());
      mode.addEventListener("click", () => {
        inline = !inline;
        wrap.classList.toggle("cx-sql-inline", inline);
        mode.setAttribute("aria-pressed", String(inline));
        el.setAttribute("aria-autocomplete", inline ? "both" : "list");
        el.focus({ preventScroll: true });
        if (isFresh() && !ribbon.hidden) preview();
        else scheduleFetch(0);
      });
      wrap.prepend(mode);
      wrap.classList.add("cx-sql-assist");
      el.addEventListener("scroll", () => { mirror.scrollTop = el.scrollTop; });
    }
    wrap.appendChild(ribbon);
    wrap.appendChild(tools);
    if (canFormat) wrap.appendChild(status);

    const defaultQuick = action === "sql" ? ["*", "=", "!=", "''", "()", ",", "LIMIT 25"] : [];
    let timer, blurTimer, ctl, fmtCtl;
    let items = [];
    let replaceStart = 0;
    let replaceEnd = 0;
    // What the shown suggestions were made for; anything else on screen makes them stale.
    let madeFor = null;
    let pending = false;
    let tabWaits = false;
    let activeIdx = -1;
    let navigated = false;
    let renderedQuick = null;

    // Mirror the textarea's line wrapping without touching its value or undo history.
    function preview() {
      if (!sql) return;
      const cursor = el.selectionStart;
      const head = el.value.slice(0, cursor);
      const tail = el.value.slice(cursor);
      const typed = head.slice(replaceStart);
      const insert = items[Math.max(0, activeIdx)]?.insert || "";
      const fits = inline && head && replaceEnd === cursor && (!tail || tail.startsWith("\n")) &&
        insert.toLowerCase().startsWith(typed.toLowerCase());
      ghost.textContent = fits ? insert.slice(typed.length).split("\n")[0] : "";
      mirror.replaceChildren(head, mark, ghost, tail, "\u200b");
      mirror.scrollTop = el.scrollTop;
    }

    function hideRibbon() {
      mirror.replaceChildren();
      ribbon.hidden = true;
      activeIdx = -1;
      navigated = false;
      el.setAttribute("aria-expanded", "false");
      el.removeAttribute("aria-activedescendant");
    }

    /** Close, and let nothing under way open it again. */
    function dismiss() {
      clearTimeout(timer);
      ctl?.abort();
      pending = false;
      tabWaits = false;
      hideRibbon();
    }

    function isFresh() {
      return Boolean(madeFor) && el.value === madeFor.text && el.selectionStart === madeFor.cursor && el.selectionEnd === madeFor.cursor;
    }

    /** Tab accepts a visible prediction, a relationship, a constrained value or a word prefix. */
    function tabCompletes() {
      const item = items[0];
      if (ribbon.hidden || !item || !isFresh()) return false;
      if (sql && (ghost.textContent || ["join", "value"].includes(item.kind) ||
          el.value.slice(0, el.selectionStart).endsWith("."))) return true;
      const typed = el.value.slice(replaceStart, replaceEnd).toLowerCase();
      return typed !== "" && String(item.label || "").toLowerCase().startsWith(typed) && String(item.insert || "").trim().toLowerCase() !== typed;
    }

    function setActive(idx, fromArrow) {
      const opts = ribbon.querySelectorAll(".cx-assist-opt");
      opts.forEach((btn, i) => btn.setAttribute("aria-selected", i === idx ? "true" : "false"));
      activeIdx = idx;
      if (fromArrow) navigated = true;
      preview();
      if (idx >= 0 && opts[idx]) {
        el.setAttribute("aria-activedescendant", opts[idx].id);
        if (fromArrow) opts[idx].scrollIntoView({ block: "nearest", inline: "nearest" });
      } else {
        el.removeAttribute("aria-activedescendant");
      }
    }

    function applyText(insert, start, end, caretOffset) {
      const text = el.value || "";
      const s = Math.max(0, Math.min(text.length, start));
      const e = Math.max(s, Math.min(text.length, end));
      el.focus({ preventScroll: true });
      el.setSelectionRange(s, e);
      // The browser's own edit, so it can be undone; it sends the input event itself.
      const edited = s === e && !insert ? true : document.execCommand(insert ? "insertText" : "delete", false, insert);
      if (!edited) {
        el.setRangeText(insert, s, e, "end");
        el.dispatchEvent(new Event("input", { bubbles: true }));
      }
      const nextPos = caretOffset !== undefined ? s + caretOffset : s + insert.length;
      el.setSelectionRange(nextPos, nextPos);
    }

    function acceptItem(idx) {
      const item = items[idx];
      if (!item) return;
      if (!isFresh()) {
        scheduleFetch(0);
        return;
      }
      applyText(item.insert || item.label || "", replaceStart, replaceEnd);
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
      if (canFormat) {
        const fmtBtn = document.createElement("button");
        fmtBtn.type = "button";
        fmtBtn.className = "cx-assist-key cx-assist-fmt";
        fmtBtn.tabIndex = -1;
        fmtBtn.textContent = "Format";
        fmtBtn.title = "Format (Shift+Alt+F)";
        fmtBtn.addEventListener("pointerdown", e => e.preventDefault());
        fmtBtn.addEventListener("click", runFormat);
        frag.appendChild(fmtBtn);
      }
      const clearBtn = document.createElement("button");
      clearBtn.type = "button";
      clearBtn.className = "cx-assist-key";
      clearBtn.tabIndex = -1;
      clearBtn.textContent = "Clear";
      clearBtn.addEventListener("pointerdown", e => e.preventDefault());
      clearBtn.addEventListener("click", () => {
        applyText("", 0, el.value.length);
        scheduleFetch(0);
      });
      frag.appendChild(clearBtn);
      tools.replaceChildren(frag);
    }

    function showStatus(msg, isError) {
      if (!canFormat) return;
      status.textContent = msg;
      status.dataset.tone = isError ? "bad" : "muted";
      status.hidden = !msg;
    }

    async function runFormat() {
      if (!canFormat) return;
      fmtCtl?.abort();
      const sentText = el.value || "";
      if (!sentText.trim()) return;
      const myCtl = new AbortController();
      fmtCtl = myCtl;
      try {
        const res = await fetch("/api/format", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pack, action, text: sentText }),
          signal: myCtl.signal,
          redirect: "error",
        });
        const data = await res.json().catch(() => null);
        if (myCtl.signal.aborted || el.value !== sentText) return;
        if (res.ok && data && data.ok && typeof data.text === "string") {
          // The browser would cut the text off at the field's limit.
          if (el.maxLength >= 0 && data.text.length > el.maxLength) {
            showStatus("Formatted, this is longer than the " + el.maxLength + " characters the field takes.", true);
            return;
          }
          showStatus("", false);
          if (data.text !== el.value) {
            applyText(data.text, 0, el.value.length);
          }
          if (document.activeElement === el) scheduleFetch(0);
        } else {
          showStatus((data && data.message) || "Format failed.", true);
        }
      } catch {
        if (!myCtl.signal.aborted) showStatus("Format request failed.", true);
      }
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
      if (sql) setActive(0, false);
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
        const data = res.ok ? await res.json() : null;
        if (myCtl.signal.aborted) return;
        pending = false;
        const tabbed = tabWaits;
        tabWaits = false;
        // Nothing for this text: the last suggestions belong to another one.
        if (!data || !Array.isArray(data.items) || document.activeElement !== el || el.value !== text || el.selectionStart !== cursor || el.selectionEnd !== cursor) {
          renderItems([]);
          return;
        }
        madeFor = { text, cursor };
        replaceStart = typeof data.replaceStart === "number" ? data.replaceStart : cursor;
        replaceEnd = typeof data.replaceEnd === "number" ? data.replaceEnd : cursor;
        if (data.quick) renderQuick(data.quick);
        renderItems(data.items);
        if (tabbed && tabCompletes()) acceptItem(0);
      } catch {
        if (!myCtl.signal.aborted) dismiss();
      }
    }

    function scheduleFetch(delayMs) {
      clearTimeout(timer);
      ctl?.abort();
      hideRibbon();
      pending = true;
      timer = setTimeout(runFetch, delayMs);
    }

    renderQuick(defaultQuick);

    el.addEventListener("focus", () => {
      clearTimeout(blurTimer);
      scheduleFetch(0);
    });
    el.addEventListener("input", () => {
      tabWaits = false;
      if (canFormat && !status.hidden) showStatus("", false);
      scheduleFetch(80);
    });
    el.addEventListener("click", () => scheduleFetch(40));
    el.addEventListener("keyup", e => {
      if (["ArrowDown", "ArrowUp", "Escape", "Tab", "Enter", "Shift", "Control", "Alt", "Meta"].includes(e.key)) return;
      scheduleFetch(60);
    });
    el.addEventListener("keydown", e => {
      if (e.isComposing) return;
      if (e.key === "Escape" && (!ribbon.hidden || pending)) {
        e.preventDefault();
        e.stopPropagation();
        dismiss();
        return;
      }
      if (canFormat && e.shiftKey && e.altKey && !e.ctrlKey && !e.metaKey && (e.code === "KeyF" || e.key.toLowerCase() === "f")) {
        e.preventDefault();
        runFormat();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        dismiss();
        el.form?.requestSubmit();
        return;
      }
      if (e.ctrlKey && e.code === "Space") {
        e.preventDefault();
        scheduleFetch(0);
        return;
      }
      const plainTab = e.key === "Tab" && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey;
      if (plainTab && pending && !navigated && !tabWaits && !isFresh() && el.selectionStart === el.selectionEnd && /[A-Za-z_]\w*$/.test(el.value.slice(0, el.selectionStart))) {
        // Typed faster than the suggestions came: finish the word when they do.
        e.preventDefault();
        tabWaits = true;
        scheduleFetch(0);
        return;
      }
      if (ribbon.hidden || !items.length || !isFresh()) return;
      if (e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActive((activeIdx + 1) % items.length, true);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActive(activeIdx <= 0 ? items.length - 1 : activeIdx - 1, true);
      } else if (plainTab) {
        if (navigated && activeIdx >= 0) {
          e.preventDefault();
          acceptItem(activeIdx);
        } else if (tabCompletes()) {
          e.preventDefault();
          acceptItem(0);
        }
      } else if (e.key === "Enter" && navigated && activeIdx >= 0) {
        e.preventDefault();
        acceptItem(activeIdx);
      }
    });
    el.addEventListener("blur", () => {
      clearTimeout(blurTimer);
      blurTimer = setTimeout(() => {
        if (document.activeElement !== el) dismiss();
      }, 160);
    });
  });
}
`;
