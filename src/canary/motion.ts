import { landscapeScript } from "./motion-landscape.ts";

/** Client-only enhancement of the host's own blocks. Never infer success from a disappearing row. */
export const motionScript = String.raw`
const ridge = (() => {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const allowed = () => !reduced.matches && !document.hidden;
  const clamp = n => Math.max(0, Math.min(1, n));
  const ease = n => 1 - (1 - clamp(n)) ** 3;
  const tau = Math.PI * 2;
  const active = new Set();
  function stop() {
    for (const effect of active) effect.cancel();
  }
  reduced.addEventListener("change", stop);
  document.addEventListener("visibilitychange", stop);
  window.addEventListener("pagehide", stop);

  function animate(el, frames, duration, delay = 0) {
    const effect = el.animate(frames, { duration, delay, easing: "cubic-bezier(.2,.68,.3,1)", fill: "backwards" });
    active.add(effect);
    effect.onfinish = effect.oncancel = () => active.delete(effect);
    return effect;
  }

  // CSS sizes the canvas. Stop on removal, page hide or reduced motion, including mid-frame.
  function paint(parent, name, duration, render, keep = false) {
    if (!parent || !allowed()) return;
    const canvas = document.createElement("canvas");
    canvas.dataset.ridge = name;
    canvas.setAttribute("aria-hidden", "true");
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    parent.append(canvas);
    const css = getComputedStyle(canvas);
    // Custom properties can contain unresolved light-dark(). Read actual painted colors.
    const accent = css.color, paper = css.backgroundColor, muted = css.borderTopColor;
    let frame;
    const effect = { cancel() {
      cancelAnimationFrame(frame);
      canvas.remove();
      active.delete(effect);
    }};
    active.add(effect);
    function line(fn, from, to, ink, width, alpha = 1, steps = 60) {
      ctx.beginPath();
      for (let i = 0; i <= steps; i++) ctx.lineTo(...fn(from + (to-from)*i/steps));
      ctx.globalAlpha = clamp(alpha);
      ctx.strokeStyle = ink;
      ctx.lineWidth = width;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    function dot(x, y, radius, ink, alpha = 1) {
      ctx.globalAlpha = clamp(alpha);
      ctx.fillStyle = ink;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, tau);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    const start = performance.now();
    function tick(now) {
      if (!canvas.isConnected || !allowed()) return effect.cancel();
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (!w || !h) return effect.cancel();
      const d = Math.min(2, devicePixelRatio || 1);
      if (canvas.width !== Math.round(w*d) || canvas.height !== Math.round(h*d)) {
        canvas.width = Math.round(w*d);
        canvas.height = Math.round(h*d);
      }
      ctx.setTransform(d,0,0,d,0,0);
      ctx.clearRect(0,0,w,h);
      ctx.lineCap = "round";
      const p = clamp((now-start)/duration);
      // A pack's own drawing can throw. It ends there, without a canvas left behind.
      try { render({ctx, w, h, p, t: now-start, line, dot, accent, paper, muted}); }
      catch (err) { console.error(err); return effect.cancel(); }
      if (p < 1) frame = requestAnimationFrame(tick);
      else if (keep) active.delete(effect);
      else effect.cancel();
    }
    frame = requestAnimationFrame(tick);
    return effect;
  }

  ${landscapeScript}

  function snapshot() {
    const turns = new Map(), values = new Map(), requests = new Map(), stages = new Map();
    const view = document.querySelector(".cx-hero")?.dataset.view;
    if (!allowed()) return null;
    for (const entry of document.querySelectorAll(".cx-stream-entry[data-turn]")) {
      const id = entry.closest(".cx-stream-log").dataset.streamId;
      const pre = entry.querySelector(".cx-stream-text");
      turns.set(JSON.stringify([id, entry.dataset.turn, entry.dataset.role]), { pre, text: pre.textContent });
    }
    for (const metric of document.querySelectorAll(".cx-metric")) {
      const key = [metric.parentElement.dataset.group, metric.querySelector("small").textContent];
      const el = metric.querySelector("strong");
      values.set(JSON.stringify(key), { el, text: el.textContent });
    }
    for (const badge of document.querySelectorAll(".cx-badge[data-cue]")) {
      const row = badge.closest("tr");
      const group = badge.dataset.cue === "request" ? requests : stages;
      group.set(row.dataset.record, { badge, state: badge.textContent });
    }
    return { turns, values, requests, stages, view };
  }

  function ink(pre, offset) {
    const text = pre.textContent;
    // Bound the animated tail even for a large first turn. Keep whole words and code selectable.
    const chunks = text.slice(offset).match(/\s*\S+\s*|\s+/gu) || [];
    const tail = chunks.slice(-18);
    const prefix = text.slice(0, text.length - tail.join("").length);
    pre.replaceChildren(document.createTextNode(prefix));
    tail.forEach((word, i) => {
      const span = document.createElement("span");
      span.dataset.ridge = "ink";
      span.textContent = word;
      pre.append(span);
      animate(span, [{ opacity: .32, color: "var(--cx-accent)", filter: "blur(1.4px)" },
        { opacity: 1, color: "var(--cx-ink)", filter: "blur(0)" }], 320, i*21);
    });
  }

  function current(el, previous, text) {
    const digits = /^\d{1,12}$/;
    if (!digits.test(previous) || !digits.test(text)) {
      animate(el, [{ opacity: .5 }, { opacity: 1 }], 320);
      return;
    }
    const width = el.clientWidth;
    const valueWidth = document.createRange();
    valueWidth.selectNodeContents(el);
    const free = width - valueWidth.getBoundingClientRect().width;
    const flow = free > width*.65 && width > 90;
    el.replaceChildren();
    [...text].forEach((digit, i) => {
      const span = document.createElement("span");
      span.textContent = digit;
      span.dataset.ridge = "digit";
      el.append(span);
      const place = text.length - i;
      if (previous.at(-place) !== digit) {
        const direction = Number(previous) < Number(text) ? 1 : -1;
        animate(span, [{ transform: "translateY(" + direction*.36 + "em)", opacity: .4 },
          { transform: "translateY(0)", opacity: 1 }], 380, (flow ? 410 : 0) + place*28);
      }
    });
    if (flow) paint(el, "current", 840, ({w,h,p,line,dot,accent}) => {
      const v = clamp(p/.61), fade = 1-clamp((p-.62)/.38);
      const path = (u,j=0) => [5+(w-10)*(1-u), h/2+Math.sin(u*Math.PI)*(Math.sin(7*u)*h*.22+j*1.4)];
      for (let j=-4; j<=4; j++) line(u=>path(u,j), 0, 1, accent, .8, .27*fade);
      line(path, Math.max(0,v-.28), v, accent, 1.8, fade);
      dot(...path(v), 3, accent, fade);
      dot(...path(v), 5+ease((p-.6)/.4)*9, accent, .15*fade);
    });
  }

  function update(before, body, response) {
    if (!allowed() || !before) return;
    const after = snapshot();
    if (!after) return;
    if (before.view === after.view) {
      for (const [key, {el,text}] of after.values) {
        const old = before.values.get(key);
        if (old && old.text !== text) current(el, old.text, text);
      }
      let trails = 0;
      for (const [key, {badge,state}] of after.stages) {
        const old = before.stages.get(key);
        if (old && old.state !== state) {
          paint(badge, "trail", 1100, trail);
          if (++trails === 4) break;
        }
      }
      const fresh = [...after.requests].find(([key, item]) => before.requests.get(key)?.state !== item.state);
      if (fresh) {
        const {badge} = fresh[1];
        badge.dataset.ridge = "beacon";
        animate(badge.closest("tr"), [{ backgroundColor: "var(--cx-accent-wash)" }, { backgroundColor: "transparent" }], 980);
      }
      for (const [key, {pre,text}] of [...after.turns].slice(-4)) {
        const old = before.turns.get(key);
        if (!old) pre.closest("article").dataset.ridge = "trail";
        if (!old || (text.length > old.text.length && text.startsWith(old.text))) ink(pre, old?.text.length ?? 0);
      }
    }
    if (body?.get("op") === "tasks.set_status" && body.get("actionId") === "done" &&
        response?.ok && response.redirected && new URL(response.url).searchParams.get("act") === "ok") {
      const feedback = document.querySelector(".cx-rex p.cx-tone-ok");
      if (feedback) paint(feedback, "summit", 3600, summit, true);
    }
  }
  // Decoration must never turn a successful POST into a navigation fallback or break SSE.
  function optional(fn) {
    return (...args) => {
      try { return fn(...args); }
      catch { return null; }
    };
  }
  // What a page a pack draws itself gets. The text is there first, whatever moves.
  function count(el, text) {
    const old = el.textContent;
    if (old === text) return;
    el.textContent = text;
    if (old && allowed()) current(el, old, text);
  }
  const app = {
    animate: optional((el, frames, duration = 320, delay = 0) => allowed() ? animate(el, frames, duration, delay) : undefined),
    paint: optional(paint),
    count: optional(count),
  };
  return { snapshot: optional(snapshot), update: optional(update), sync: optional(sync), app };
})();
`;
