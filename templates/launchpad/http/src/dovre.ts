/**
 * Dovre's way in, over HTTP. Call it first in your request handler:
 * `const answer = await dovre(request, process.env.DOVRE_TOKEN); if (answer) return answer;`
 * Without a token it answers nobody.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { health, ops } from "./ops.ts";

const digest = (s: string) => createHash("sha256").update(s).digest();

export async function dovre(request: Request, token: string | undefined): Promise<Response | undefined> {
  const { pathname } = new URL(request.url);
  if (!pathname.startsWith("/_dovre/")) return undefined;
  const given = request.headers.get("authorization") ?? "";
  if (!token || !timingSafeEqual(digest(given), digest(`Bearer ${token}`))) return new Response("Not found", { status: 404 });
  const headers = { "Cache-Control": "no-store" };
  if (request.method === "GET" && pathname === "/_dovre/health") return Response.json(await health(), { headers });
  if (request.method === "GET" && pathname === "/_dovre/ops") return Response.json(await ops(), { headers });
  return new Response("Not found", { status: 404 });
}
