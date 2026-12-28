// The AI's own limits of a process's config (migration 117). The package's schema says what is possible at all, for
// everybody; these are set per process by a person and hold only an AI's changes: a number's range (min, max) and its
// largest step in one change, or a field the AI may not touch (locked). Checked when a change is proposed and again
// when it is applied (proposals.ts) - on Auto and on a person's Accept alike; the person changes the field by hand.
// Pure functions: the database is in limitsStore.ts.

export interface FieldLimit {
  min?: number;
  max?: number;
  step?: number;
  locked?: boolean;
}
/** Field path ("heater.onBelow", "channels[].dailyMl") -> its limit. */
export type AiLimits = Record<string, FieldLimit>;

export interface SchemaNode {
  type?: string | string[];
  properties?: Record<string, SchemaNode>;
  items?: SchemaNode;
  minimum?: number;
  maximum?: number;
  default?: unknown;
  description?: string;
}

export interface LimitField {
  path: string;
  type: "number" | "other";
  // the package's own range
  min: number | null;
  max: number | null;
  default: unknown;
  description: string | null;
}

const typesOf = (n: SchemaNode) => (Array.isArray(n.type) ? n.type : n.type ? [n.type] : []);

/** The schema's fields a limit can stand on: the leaves, lists walked into ("[]"). */
export function limitFields(schema: SchemaNode | null, path = ""): LimitField[] {
  if (!schema) return [];
  if (schema.properties) return Object.entries(schema.properties).flatMap(([k, n]) => limitFields(n, path ? `${path}.${k}` : k));
  if (schema.items) return limitFields(schema.items, `${path}[]`);
  if (!path) return [];
  const number = typesOf(schema).some((t) => t === "number" || t === "integer");
  return [
    {
      path,
      type: number ? "number" : "other",
      min: schema.minimum ?? null,
      max: schema.maximum ?? null,
      default: schema.default ?? null,
      description: schema.description ?? null,
    },
  ];
}

/** A schema's default value - its own, or its fields' together. */
export const defaultsOf = (node: SchemaNode): unknown =>
  node.default !== undefined || !node.properties ? node.default : Object.fromEntries(Object.entries(node.properties).map(([k, x]) => [k, defaultsOf(x)]));

/** What is wrong with a process's limits (null - fine). */
export function limitsProblem(limits: unknown, fields: LimitField[]): string | null {
  if (typeof limits !== "object" || limits === null || Array.isArray(limits)) return "limits must be an object: field path -> limit";
  const byPath = new Map(fields.map((f) => [f.path, f]));
  for (const [path, l] of Object.entries(limits as Record<string, unknown>)) {
    const f = byPath.get(path);
    if (!f) return `"${path}" is not a field of this process's config`;
    if (typeof l !== "object" || l === null || Array.isArray(l)) return `${path}: a limit is {min, max, step} or {locked: true}`;
    const { min, max, step, locked, ...rest } = l as FieldLimit & Record<string, unknown>;
    if (Object.keys(rest).length) return `${path}: unknown "${Object.keys(rest)[0]}"`;
    if (locked !== undefined && locked !== true) return `${path}: locked is true or absent`;
    const numbers = { min, max, step };
    if (locked && Object.values(numbers).some((v) => v !== undefined)) return `${path}: locked - without min, max, step`;
    if (locked) continue;
    if (f.type !== "number") return `${path}: not a number - it can only be locked`;
    for (const [k, v] of Object.entries(numbers)) if (v !== undefined && (typeof v !== "number" || !Number.isFinite(v))) return `${path}: ${k} must be a number`;
    if (min === undefined && max === undefined && step === undefined) return `${path}: give min, max, step or locked`;
    if (step !== undefined && step <= 0) return `${path}: step must be above 0`;
    if (min !== undefined && max !== undefined && min > max) return `${path}: min is above max`;
    for (const [k, v] of [["min", min], ["max", max]] as const)
      if (v !== undefined && ((f.min !== null && v < f.min) || (f.max !== null && v > f.max)))
        return `${path}: ${k} ${v} is outside the package's own range (${f.min ?? "-"} to ${f.max ?? "-"})`;
  }
  return null;
}

interface Leaf {
  path: string;
  value: unknown;
}

// a config's leaves by where they are: a list's element - by its id (its place, if it has none or the id is taken
// already), so a reordered list isn't a change. A field left out is what the process then runs on - its default
function leaves(value: unknown, schema: SchemaNode, path: string, at: string, out: Map<string, Leaf>): Map<string, Leaf> {
  const v = value === undefined ? defaultsOf(schema) : value;
  if (schema.properties) {
    const o = typeof v === "object" && v !== null ? (v as Record<string, unknown>) : null;
    for (const [k, n] of Object.entries(schema.properties)) {
      const p = path ? `${path}.${k}` : k;
      // the whole block is null - its fields are nothing, not their defaults
      if (o || v === undefined) leaves(o?.[k], n, p, at ? `${at}.${k}` : k, out);
      else if (n.properties || n.items) leaves(null, n, p, `${at}.${k}`, out);
      else out.set(`${at}.${k}`, { path: p, value: v });
    }
  } else if (schema.items) {
    const seen = new Set<string>();
    (Array.isArray(v) ? v : []).forEach((x, i) => {
      const id = typeof x === "object" && x !== null ? ((x as { id?: unknown }).id ?? null) : null;
      const key = id === null || seen.has(String(id)) ? `#${i}` : String(id);
      seen.add(key);
      leaves(x, schema.items!, `${path}[]`, `${at}[${key}]`, out);
    });
  } else out.set(at, { path, value: v });
  return out;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const said = (v: unknown) => (v === undefined || v === null ? "nothing" : typeof v === "string" ? v : JSON.stringify(v));

/**
 * What an AI's new `sections` break in the process's limits, one line each (empty - nothing). Only what changes is
 * looked at: a value a person has set outside the AI's range stays where it is.
 */
export function limitsBroken(limits: AiLimits, schema: SchemaNode | null, current: Record<string, unknown>, sections: Record<string, unknown>): string[] {
  if (!Object.keys(limits).length) return [];
  const problems: string[] = [];
  for (const [section, value] of Object.entries(sections)) {
    const node = schema?.properties?.[section];
    if (!node) continue;
    const before = leaves(current[section], node, section, section, new Map());
    const after = leaves(value, node, section, section, new Map());
    for (const at of new Set([...before.keys(), ...after.keys()])) {
      const path = (after.get(at) ?? before.get(at))!.path;
      const limit = limits[path];
      const was = before.get(at)?.value;
      const now = after.get(at)?.value;
      if (!limit || same(was, now)) continue;
      if (limit.locked) {
        problems.push(`${at} is a person's to change, the AI may not`);
        continue;
      }
      if (!after.has(at)) continue; // a list's element taken out - its number goes with it
      if (typeof now !== "number") {
        problems.push(`${at}: ${said(now)} - it must stay a number within the AI's limits`);
        continue;
      }
      if ((limit.min !== undefined && now < limit.min) || (limit.max !== undefined && now > limit.max))
        problems.push(`${at}: ${now} is outside the AI's limits (${limit.min ?? "-"} to ${limit.max ?? "-"})`);
      // to the float's own error: 25.1 -> 26.1 is a step of 1
      if (limit.step !== undefined && typeof was === "number" && Math.abs(now - was) > limit.step + 1e-9)
        problems.push(`${at}: ${was} -> ${now} is more than the AI's step (${limit.step} in one change)`);
    }
  }
  return problems;
}
