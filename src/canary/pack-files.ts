/**
 * Files dropped on a pack's page, or picked there (`files` in `contract.ts`). They come one at a time to
 * `POST /files/<id>?name=…`, behind Dovre's cookie and origin check, and go to the pack as they arrive:
 * nothing is held or written here. The page's part is `filesScript`.
 */
import type { ActionResult } from "./actions.ts";
import type { AnyPack, FilesDefinition, PackContext } from "./contract.ts";

export const FILE_MAX_BYTES = 256 * 1024 * 1024;
const EXT_RE = /^\.[a-z0-9]{1,16}$/;

/** What a page needs to offer it. */
export type FilesShown = { label: string; accept: readonly string[]; maxBytes: number };

/** Why a pack's `files` can't be used, for the log. */
export function filesProblem(def: AnyPack): string | undefined {
  const f = def.files;
  if (!f) return undefined;
  if (typeof f.take !== "function") return "its files has no take.";
  if (!Array.isArray(f.accept) || !f.accept.length || f.accept.some((e) => typeof e !== "string" || !EXT_RE.test(e))) return "its files doesn't say which endings it takes, such as .csv.";
  if (typeof f.label !== "string" || !f.label || f.label.length > 120) return "its files needs a label, of 120 characters at most.";
  // A limit that isn't a number would let any size through.
  if (f.maxBytes !== undefined && !(Number.isFinite(f.maxBytes) && f.maxBytes > 0)) return "its files has a maxBytes that isn't a size.";
  return undefined;
}

export const filesShown = (f: FilesDefinition): FilesShown => ({ label: f.label, accept: f.accept, maxBytes: f.maxBytes ?? FILE_MAX_BYTES });

/** A size for a person, rounded down. */
export const sizeText = (n: number) => (n >= 1024 ** 3 ? `${Math.floor((n / 1024 ** 3) * 10) / 10} GB` : n >= 1024 ** 2 ? `${Math.floor(n / 1024 ** 2)} MB` : `${Math.floor(n / 1024)} KB`);

/** Gives one file to the pack. What the pack throws goes on, for the runtime to log. */
export async function takeFile(f: FilesDefinition, ctx: PackContext, name: string, request: Request): Promise<ActionResult> {
  const max = f.maxBytes ?? FILE_MAX_BYTES;
  const tooBig = { ok: false, message: `That file is too big: ${sizeText(max)} is the most.` };
  const refuse = async (res: ActionResult) => {
    await request.body?.cancel().catch(() => {});
    return res;
  };
  // The last part of a path, should a browser send one.
  const last = name.split(/[\\/]/).pop()!.trim();
  if (!last || last.length > 255 || /[\x00-\x1f\x7f]/.test(last)) return refuse({ ok: false, message: "That file's name can't be used." });
  if (!f.accept.some((e) => last.toLowerCase().endsWith(e))) return refuse({ ok: false, message: `It takes ${f.accept.join(", ")}.` });
  const said = Number(request.headers.get("content-length") ?? NaN);
  if (said > max) return refuse(tooBig);
  let size = 0;
  let over = false;
  const counted = new TransformStream<Uint8Array, Uint8Array>({
    transform(part, out) {
      size += part.byteLength;
      if (size > max) {
        over = true;
        throw new Error("The file is too big.");
      }
      out.enqueue(part);
    },
  });
  const body = (request.body ?? new Blob([]).stream()).pipeThrough(counted);
  try {
    const res = await f.take(ctx, { name: last, body });
    if (typeof res?.message !== "string") throw new Error("it answered without a message.");
    return over ? tooBig : { ok: res.ok, message: res.message, ...(res.next ? { next: res.next } : {}) };
  } catch (err) {
    if (over) return tooBig;
    throw err;
  } finally {
    if (!body.locked) await body.cancel().catch(() => {});
  }
}

/** Anywhere on the page takes a drop. One file opens what the pack made of it; several, the pack's page. */
export const filesScript = String.raw`
if (!prompt) {
  const dropZone = () => document.querySelector(".cx-drop");
  const hasFiles = e => [...(e.dataTransfer?.types ?? [])].includes("Files");
  let sendingFiles = false, dragDepth = 0;
  // Its own page's place to drop, unless the person has gone to another page meanwhile.
  const zoneOf = id => { const zone = dropZone(); return zone?.dataset.drop === id ? zone : null; };
  function sayDrop(id, text, bad) {
    const p = zoneOf(id)?.querySelector("p");
    if (!p) return;
    p.textContent = text;
    p.className = bad ? "cx-tone-bad" : "";
  }
  function showDragging(on) {
    const zone = dropZone();
    if (on) zone?.setAttribute("data-over", ""); else zone?.removeAttribute("data-over");
  }
  function sendFile(id, file, at) {
    return new Promise(done => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", "/files/" + id + "?name=" + encodeURIComponent(file.name));
      xhr.setRequestHeader("Content-Type", "application/octet-stream");
      xhr.upload.onprogress = e => sayDrop(id, "Adding " + file.name + at + (e.lengthComputable && e.loaded < e.total ? ", " + Math.floor(e.loaded / e.total * 100) + "%" : "…"));
      xhr.onload = () => {
        try { done(JSON.parse(xhr.responseText)); }
        catch { done({ ok: false, message: "Dovre didn't take it. Reload the page and try again." }); }
      };
      xhr.onerror = () => done({ ok: false, message: "It didn't arrive whole. Try again." });
      xhr.send(file);
    });
  }
  async function sendFiles(list) {
    const zone = dropZone();
    const files = [...list];
    if (!zone || sendingFiles || !files.length) return;
    const { drop: id, max, maxText } = zone.dataset;
    const big = files.find(f => f.size > Number(max));
    if (big) return sayDrop(id, big.name + " is too big: " + maxText + " is the most.", true);
    sendingFiles = true;
    zone.setAttribute("aria-busy", "true");
    let last, added = 0;
    for (const [i, file] of files.entries()) {
      last = await sendFile(id, file, files.length > 1 ? " (" + (i + 1) + " of " + files.length + ")" : "");
      if (!last.ok) { sayDrop(id, file.name + ": " + last.message, true); break; }
      added++;
    }
    sendingFiles = false;
    const here = zoneOf(id);
    here?.removeAttribute("aria-busy");
    // Someone who went on to another page stays there.
    if (!here || (!last.ok && !added)) return;
    const packPage = (act, msg) => "/?" + new URLSearchParams({ q: "packs " + id, act, msg });
    if (!last.ok) location.assign(packPage("err", "Added " + added + " of " + files.length + ". " + files[added].name.slice(0, 80) + ": " + last.message));
    else location.assign(files.length > 1 ? packPage("ok", "Added " + files.length + " files.") : last.to);
  }
  document.addEventListener("dragenter", e => { if (dropZone() && hasFiles(e)) { dragDepth++; showDragging(true); } });
  document.addEventListener("dragleave", e => { if (dropZone() && hasFiles(e) && --dragDepth <= 0) { dragDepth = 0; showDragging(false); } });
  document.addEventListener("dragover", e => { if (dropZone() && hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; } });
  document.addEventListener("drop", e => {
    if (!dropZone() || !hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    showDragging(false);
    void sendFiles(e.dataTransfer.files);
  });
  document.addEventListener("change", e => {
    if (!e.target.matches?.(".cx-drop input[type=file]")) return;
    void sendFiles(e.target.files);
    e.target.value = "";
  });
}
`;
