/** The `phone` surface on Signals: this person's devices. The script fills it in, because only the browser can subscribe. */
import { html } from "../../html.ts";
import type { SurfaceRenderer } from "../surface-registry.ts";

export const phoneSurface: SurfaceRenderer = (block) => html`<div class="cx-push" data-surface-mount="phone" data-surface-id="${block.id}">
    <p class="cx-push-say" role="status">${block.fallback}</p>
    <ul class="cx-push-list"></ul>
    <div class="cx-rex cx-actions cx-push-actions"></div>
  </div>`;

/** Runs after `surfaceScript`, whose `surfaceRenderers` and `mountCanarySurfaces` it uses. */
export const pushScript = String.raw`
async function renderPhoneSurface(el) {
  const say = el.querySelector(".cx-push-say"), list = el.querySelector(".cx-push-list"), actions = el.querySelector(".cx-push-actions");
  const button = (label, tone, run) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    if (tone) b.className = tone;
    b.onclick = async () => {
      b.disabled = true;
      try { await run(); } catch (err) { say.textContent = err?.message || "That didn't work."; }
      b.disabled = false;
    };
    return b;
  };
  const post = async (path, body) => {
    const res = await fetch("/push/" + path, { method: "POST", redirect: "error", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
    const { message } = await res.json().catch(() => ({}));
    if (!res.ok) throw Error(message || "Dovre said " + res.status + ".");
    return message;
  };
  const registration = () => navigator.serviceWorker?.getRegistration("/");
  const show = async (message) => {
    const res = await fetch("/push", { redirect: "error" });
    if (!res.ok) throw Error("Your devices couldn't be read.");
    const { publicKey, problem, devices } = await res.json();
    const mine = await (await registration())?.pushManager?.getSubscription();
    const here = devices.find(d => d.endpoint === mine?.endpoint);
    list.replaceChildren(...devices.map(d => {
      const row = document.createElement("li"), name = document.createElement("span"), since = document.createElement("small");
      name.textContent = d.name;
      since.textContent = (d === here ? "This device, since " : "Since ") + d.since;
      name.append(since);
      const remove = document.createElement("div");
      remove.className = "cx-rex";
      remove.append(button("Remove", "", async () => {
        const said = await post("remove", { id: d.id });
        if (d === here) await mine.unsubscribe();
        await show(said);
      }));
      row.append(name, remove);
      return row;
    }));
    const subscribe = async () => {
      if ((await Notification.requestPermission()) !== "granted") throw Error("Notifications aren't allowed for Dovre. Allow them in this device's settings, then try again.");
      await navigator.serviceWorker.register("/sw.js");
      const { pushManager } = await navigator.serviceWorker.ready;
      // One left over from another key or a removed device can't be used again.
      await (await pushManager.getSubscription())?.unsubscribe();
      const bytes = Uint8Array.from(atob(publicKey.replace(/-/g, "+").replace(/_/g, "/")), ch => ch.charCodeAt(0));
      const sub = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
      const { keys } = sub.toJSON();
      await show(await post("subscribe", { endpoint: sub.endpoint, p256dh: keys?.p256dh, auth: keys?.auth }));
    };
    const able = "serviceWorker" in navigator && "PushManager" in window;
    actions.replaceChildren(
      ...(able && publicKey && !here ? [button("Notify this device", "primary", subscribe)] : []),
      ...(publicKey && devices.length ? [button("Send a test", "", async () => { say.textContent = await post("test"); })] : []),
    );
    say.textContent = message || problem
      || (!able && !here ? "This browser can't show notifications. On an iPhone, add Dovre to the Home Screen and open it from there." : "")
      || (devices.length ? "Signals ring on these devices." : "No device rings yet.");
  };
  try { await show(); } catch (err) { say.textContent = err?.message || "Your devices couldn't be read."; }
}
surfaceRenderers.set("phone", renderPhoneSurface);
mountCanarySurfaces(document);
`;
