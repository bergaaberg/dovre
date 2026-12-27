import {
  BLOCK_LIMITS,
  type BlockValidationOptions,
  type BuiltinSurfaceMount,
  type SurfaceBlock,
  type SurfaceMount,
  type SurfacePropValue,
} from "./types.ts";
import {
  assertId,
  assertKey,
  assertOptionalText,
  assertText,
  isRecord,
} from "./validate-actions.ts";

const BUILTIN_SURFACE_MOUNTS = new Set<string>(["diff", "terminal", "sql", "markdown"] satisfies BuiltinSurfaceMount[]);
const CUSTOM_MOUNT_RE = /^[a-z][a-z0-9-]{1,23}$/;
// Allows \n and \t for diffs/SQL/code/markdown while rejecting NUL, control, and bidi characters.
const FALLBACK_CONTROL_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/;

export function validateSurfaceBlock(
  block: Record<string, unknown>,
  path: string,
  opts?: BlockValidationOptions,
): SurfaceBlock {
  const id = assertId(block.id, `${path}.id`);
  const mount = block.mount;
  const allowed =
    typeof mount === "string" &&
    (BUILTIN_SURFACE_MOUNTS.has(mount) ||
      (CUSTOM_MOUNT_RE.test(mount) && Boolean(opts?.extraSurfaceMounts?.has(mount))));
  if (!allowed) {
    throw new Error(`Invalid surface mount "${String(mount)}" at ${path}.mount`);
  }
  const title = assertOptionalText(block.title, BLOCK_LIMITS.maxLabel, `${path}.title`);
  const fallback = block.fallback;
  if (typeof fallback !== "string" || fallback.trim().length === 0) {
    throw new Error(`Empty surface fallback at ${path}.fallback`);
  }
  if (fallback.length > BLOCK_LIMITS.maxSurfaceFallback) {
    throw new Error(`Surface fallback too long at ${path}.fallback (max ${BLOCK_LIMITS.maxSurfaceFallback})`);
  }
  if (FALLBACK_CONTROL_RE.test(fallback)) {
    throw new Error(`Control character rejected at ${path}.fallback`);
  }

  let props: Record<string, SurfacePropValue> | undefined;
  if (block.props !== undefined) {
    if (!isRecord(block.props)) throw new Error(`Expected object at ${path}.props`);
    const entries = Object.entries(block.props);
    if (entries.length > BLOCK_LIMITS.maxSurfaceProps) {
      throw new Error(`Too many surface props at ${path}.props (max ${BLOCK_LIMITS.maxSurfaceProps})`);
    }
    props = {};
    for (const [k, v] of entries) {
      const key = assertKey(k, `${path}.props.${k}`);
      const vp = `${path}.props.${key}`;
      if (typeof v === "boolean") {
        props[key] = v;
      } else if (typeof v === "number") {
        if (!Number.isFinite(v)) throw new Error(`Invalid number prop at ${vp}`);
        props[key] = v;
      } else if (typeof v === "string") {
        props[key] = assertText(v, BLOCK_LIMITS.maxSurfacePropValue, vp, true);
      } else {
        throw new Error(`Surface prop must be string, number, or boolean at ${vp}`);
      }
    }
  }

  return {
    kind: "surface",
    id,
    mount: mount as SurfaceMount,
    ...(title !== undefined ? { title } : {}),
    fallback,
    ...(props ? { props } : {}),
  };
}
