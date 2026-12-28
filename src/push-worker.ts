/** The service worker's part of Web Push: shows what `sendPush` sends, and opens its page when it's clicked. */
export const PUSH_WORKER = String.raw`// Web Push from a pack (the payload is {title, body, href, tag, tone}). A click goes only to a
// path on this app: "/x", never "//host" or "/\\host".
const here = (href) => typeof href === "string" && href.startsWith("/") && !href.startsWith("//") && !href.startsWith("/\\") ? href : "/";
self.addEventListener("push", (e) => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch { data = { body: e.data ? e.data.text() : "" }; }
  e.waitUntil(self.registration.showNotification(String(data.title || "Dovre"), {
    body: String(data.body || ""),
    icon: "/assets/icon-192.png",
    badge: "/assets/icon-192.png",
    tag: String(data.tag || "signal"),
    renotify: true,
    data: { href: here(data.href) },
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const href = here(e.notification.data && e.notification.data.href);
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((ws) => {
    const w = ws.find((w) => "focus" in w);
    if (w) return w.navigate(href).then((n) => (n || w).focus(), () => w.focus());
    return self.clients.openWindow ? self.clients.openWindow(href) : null;
  }));
});
`;
