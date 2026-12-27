export { Ops } from "./dovre.ts";

export default {
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname !== "/") return new Response("Not found", { status: 404 });
    return new Response("Hello from " + {{nameJson}});
  },
} satisfies ExportedHandler;
