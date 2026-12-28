// Library Catalog (AGENTS.md section 32) - rebuilds `library_categories`/
// `library_items` from devices/'s design-time layout (section 7) plus
// whatever private target-project plugins/ directory is mounted for this
// running instance. Not a table this app lets a user edit directly -
// categories/items are managed by moving folders in git; this is a cache
// of what's currently there, safe to fully re-derive any time.
//
// Three independent trees under the public Library: `devices/standalone/`
// (kind "device"), `devices/nodes/` (kind "node") - confirmed with the
// user, 2026-08-01, a Device no longer lives inside a Node's own folder
// (section 7's 2026-08-01 correction), so these are never merged into one
// walk - and `devices/processes/` (kind "process", added 2026-08-14 for
// the process management/Dev Simulator planning discussion - AGENTS_TO_DO.md
// same date - process *kinds* are a design-time catalog exactly like
// device/node types, just sourced from a third folder; a process kind's
// library.json is the same {id, name, description} shape). Private
// plugins/ (a target project's own DNPs, AGENTS.md section 31) mirrors
// this with its own `plugins/devices/` (kind "device"), `plugins/nodes/`
// (kind "node"), and `plugins/processes/` (kind "process", added
// 2026-08-30 once the Type-column deep link - AGENTS_TO_DO.md same date -
// needed every process kind, not just device/node types, to actually
// resolve to something) subtrees. `plugins/processes/<kind>/library.json`
// is deliberately a SEPARATE location from where that kind's own
// `process.ts` actually lives (`plugins/<kind>/process.ts`, scanned by
// the orchestrator's own processPlugins.ts) - this tree only ever holds
// library.json/docs/icon, the same "design-time catalog is independent of
// runtime registration" split the public `devices/processes/` tree above
// already has.
//
// A folder is either:
// - a leaf item (`library.json` present) - not recursed into further,
//   the rest of its contents (config/, docs/, tests/, etc.) are that
//   item's own implementation detail, not catalog structure.
// - a category (`category.json` present) - recursed into, becomes the
//   parent of whatever's inside.
// - neither (e.g. `devices/standalone/` itself, or a category-less
//   pass-through folder) - recursed into with the same parent as its own
//   parent, contributing no row of its own.

import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

import { parse as parseYaml } from "yaml";

import { config } from "./config.js";
import { logger } from "./logger.js";
import { pool } from "./db.js";

type Kind = "device" | "node" | "process";

interface LibraryDescriptor {
  id: string;
  name: string;
  description?: string;
  // a device type's audit policy for process-written AUTO values
  // (migrations/1690000000059; default "change")
  auditAuto?: "change" | "transition" | "never";
  // a device type whose write is an action, not a state to hold - never written again on its own
  // (migrations/1690000000115, valueReassert.ts; default false)
  writeIsAction?: boolean;
  // ... and what a release to AUTO writes to such a device, to end what the person started (unset - nothing)
  releaseValue?: unknown;
  // the DNP's version (migrations/1690000000065; optional - "0" when unset):
  // shown by GET /dnp; compared once DNPs get updates
  version?: string;
}

interface CategoryDescriptor {
  name: string;
  description?: string;
}

const ICON_NAMES = ["icon.svg", "icon.png"];

async function readJsonIfExists<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, "utf-8")) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

/** Returns a URL path servable by the `/library-assets/<source>/*` static
 * mounts registered in server.ts, not a filesystem path - `sourceLabel`
 * ("library" or a project root's label) picks which mount, `relDir` is this folder's
 * path relative to that source's own root. */
async function findIcon(absDir: string, entryNames: Set<string>, sourceLabel: string, relDir: string): Promise<string | null> {
  for (const name of ICON_NAMES) {
    if (entryNames.has(name)) return path.posix.join("/library-assets", sourceLabel, relDir, name);
  }
  return null;
}

interface NodeYamlLists {
  supports: string[] | null;
  parents: string[] | null;
}

const stringList = (value: unknown): string[] | null =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : null;

/** node.yaml's own `supports:` list (AGENTS.md section 7/32) and `parents:`
 * list (section 87 - node types this type may attach to) - best-effort: a
 * missing/malformed node.yaml just means no lists, not a sync failure. */
async function readNodeYamlLists(dir: string): Promise<NodeYamlLists> {
  try {
    const raw = await readFile(path.join(dir, "node.yaml"), "utf-8");
    const parsed = parseYaml(raw) as { supports?: unknown; parents?: unknown };
    return { supports: stringList(parsed?.supports), parents: stringList(parsed?.parents) };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      logger.warn({ err, dir }, "failed to read node.yaml for Library Catalog supports/parents lists");
    }
    return { supports: null, parents: null };
  }
}

interface WalkState {
  seenCategoryPaths: Set<string>;
  seenItemFolderPaths: Set<string>;
}

async function upsertCategory(
  folderPath: string,
  kind: Kind,
  parentId: number | null,
  descriptor: CategoryDescriptor,
  iconPath: string | null,
): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO library_categories (folder_path, kind, parent_id, name, description, icon_path, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, now())
     ON CONFLICT (folder_path) DO UPDATE
       SET kind = $2, parent_id = $3, name = $4, description = $5, icon_path = $6, updated_at = now()
     RETURNING id`,
    [folderPath, kind, parentId, descriptor.name, descriptor.description ?? null, iconPath],
  );
  return rows[0].id;
}

async function upsertItem(
  folderPath: string,
  kind: Kind,
  categoryId: number | null,
  descriptor: LibraryDescriptor,
  iconPath: string | null,
  typeName: string,
  { supports, parents }: NodeYamlLists,
): Promise<void> {
  await pool.query(
    `INSERT INTO library_items
       (id, folder_path, kind, category_id, name, description, icon_path, type_name, supports, parent_types,
        audit_auto, version, write_is_action, release_value, last_synced_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb, now(), now())
     ON CONFLICT (id) DO UPDATE
       SET folder_path = $2, kind = $3, category_id = $4, name = $5, description = $6,
           icon_path = $7, type_name = $8, supports = $9, parent_types = $10, audit_auto = $11, version = $12, write_is_action = $13, release_value = $14::jsonb,
           last_synced_at = now(), updated_at = now()`,
    [
      descriptor.id,
      folderPath,
      kind,
      categoryId,
      descriptor.name,
      descriptor.description ?? null,
      iconPath,
      typeName,
      supports ? JSON.stringify(supports) : null,
      parents ? JSON.stringify(parents) : null,
      ["change", "transition", "never"].includes(descriptor.auditAuto ?? "") ? descriptor.auditAuto : null,
      typeof descriptor.version === "string" ? descriptor.version : null,
      descriptor.writeIsAction === true,
      descriptor.releaseValue === undefined ? null : JSON.stringify(descriptor.releaseValue),
    ],
  );
}

async function walk(
  absDir: string,
  relPath: string,
  kind: Kind,
  parentCategoryId: number | null,
  state: WalkState,
): Promise<void> {
  let entries;
  try {
    entries = await readdir(absDir, { withFileTypes: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
    throw err;
  }
  const entryNames = new Set(entries.map((e) => e.name));
  // `relPath` doubles as the folder_path key (devices-root-relative, a
  // project root's label prefixed - "private" for the first - to keep the
  // trees from colliding) and, stripped of that prefix, the path relative to
  // whichever static mount (`/library-assets/library/*` or
  // `/library-assets/<label>/*`, server.ts) actually serves this folder's icon.
  const projectRoot = projectRootOf(relPath);
  const sourceLabel = projectRoot?.label ?? "library";
  const sourceRelDir = projectRoot ? relPath.slice(projectRoot.label.length).replace(/^\//, "") : relPath;

  const libraryDescriptor = entryNames.has("library.json")
    ? await readJsonIfExists<LibraryDescriptor>(path.join(absDir, "library.json"))
    : null;
  if (libraryDescriptor) {
    const iconPath = await findIcon(absDir, entryNames, sourceLabel, sourceRelDir);
    const typeName = path.basename(absDir);
    const lists = kind === "node" ? await readNodeYamlLists(absDir) : { supports: null, parents: null };
    await upsertItem(relPath, kind, parentCategoryId, libraryDescriptor, iconPath, typeName, lists);
    state.seenItemFolderPaths.add(relPath);
    return; // leaf - config/docs/tests/etc. below this are not catalog structure
  }

  const categoryDescriptor = entryNames.has("category.json")
    ? await readJsonIfExists<CategoryDescriptor>(path.join(absDir, "category.json"))
    : null;
  const categoryId = categoryDescriptor
    ? await upsertCategory(
        relPath,
        kind,
        parentCategoryId,
        categoryDescriptor,
        await findIcon(absDir, entryNames, sourceLabel, sourceRelDir),
      )
    : parentCategoryId;
  if (categoryDescriptor) state.seenCategoryPaths.add(relPath);

  for (const entry of entries) {
    if (entry.isDirectory()) {
      await walk(path.join(absDir, entry.name), path.join(relPath, entry.name), kind, categoryId, state);
    }
  }
}

/** Best-effort UTF-8 file read - `null` for a missing file (every file
 * this module reads is optional per-DN content, not a sync requirement),
 * rethrows anything else (a real I/O error shouldn't look like "this DN
 * just doesn't have one"). */
async function readTextIfExists(file: string): Promise<string | null> {
  try {
    return await readFile(file, "utf-8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

async function readYamlIfExists<T>(file: string): Promise<T | null> {
  const raw = await readTextIfExists(file);
  if (raw === null) return null;
  return parseYaml(raw) as T;
}

interface SafetyFile {
  forbidden?: unknown[];
}

interface EdgexDeviceProfile {
  manufacturer?: string;
  model?: string;
  labels?: string[];
  deviceResources?: {
    name?: string;
    description?: string;
    properties?: { valueType?: string; readWrite?: string };
  }[];
}

interface NodeYaml {
  nodeType?: string;
  bus?: { type?: string };
}

export interface LibraryItemDetail {
  readme: string | null;
  changelog: string | null;
  forbidden: unknown[] | null;
  technical:
    | {
        kind: "device";
        manufacturer: string | null;
        model: string | null;
        labels: string[] | null;
        resources: { name: string; description: string | null; valueType: string | null; readWrite: string | null }[];
      }
    | { kind: "node"; busType: string | null; hasFirmware: boolean }
    | null;
  compatibility: { id: string; name: string; iconPath: string | null; typeName: string }[];
}

// the project root a folder_path starts with ("private/nodes/x" - the root labelled "private")
const projectRootOf = (folderPath: string) => config.apiPlugins.extraDirs.find((r) => folderPath === r.label || folderPath.startsWith(`${r.label}/`));

/** Resolves a `library_items.folder_path` back to the on-disk directory
 * it was walked from - mirrors syncLibrary()'s root trees ("<label>/..."
 * for a target project's plugin roots - projectRoots.ts, the first one
 * "private"; everything else under this repo's own devices/). */
export function resolveAbsDir(folderPath: string): string {
  const root = projectRootOf(folderPath);
  if (root) return path.join(root.dir, folderPath.slice(root.label.length + 1));
  return path.join(config.apiPlugins.builtinDevicesDir, folderPath);
}

/** Inverse of resolveAbsDir() - an on-disk package directory back to its
 * `folder_path` key, or `null` if it isn't under any known root (e.g.
 * a doc link pointing outside the Library entirely). Used by
 * rewriteDocLinks() below to turn a cross-item relative markdown link
 * into a lookup key. */
function absDirToFolderPath(absDir: string): string | null {
  const inside = (root: string) => {
    const rel = path.relative(root, absDir);
    return rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? rel.split(path.sep).join("/") : null;
  };
  const builtin = inside(config.apiPlugins.builtinDevicesDir);
  if (builtin) return builtin;
  for (const root of config.apiPlugins.extraDirs) {
    const rel = inside(root.dir);
    if (rel) return path.posix.join(root.label, rel);
  }
  return null;
}

// `[label](../../other-item/docs/README.md)` style relative links between
// two Library items' own docs/README.md|CHANGELOG.md (AGENTS_TO_DO.md,
// 2026-08-27 "розгортки елементів бібліотеки" - the markdown-viewer
// follow-up). Deliberately narrow: only `../`-relative `.md` links, not
// every possible markdown link shape.
const RELATIVE_MD_LINK_RE = /\[([^\]]+)\]\((\.\.?\/[^)\s]+\.md)\)/g;

/** Rewrites cross-item relative doc links in `text` (resolved against
 * `baseDir` - the directory the file containing `text` actually lives
 * in, e.g. `<pkg>/docs` for a README, `<pkg>` for a CHANGELOG) into an
 * app-internal `library-item://<id>` href the UI's Documentation tab
 * intercepts instead of navigating to a raw `.md` file path that has no
 * route of its own. A link whose target isn't itself a known Library
 * item's own package directory (typo, moved file, non-cross-item
 * relative link) is left exactly as written - best-effort, not a sync
 * failure. */
async function rewriteDocLinks(text: string, baseDir: string): Promise<string> {
  const matches = [...text.matchAll(RELATIVE_MD_LINK_RE)];
  if (matches.length === 0) return text;

  let result = text;
  for (const [full, label, relPath] of matches) {
    const resolvedFile = path.resolve(baseDir, relPath);
    // A link into another item's `docs/README.md` resolves one level
    // too deep for that item's own package directory - step back out of
    // `docs/`. Anything else (e.g. a CHANGELOG.md at the package root)
    // is already the package directory once its own filename is dropped.
    const packageDir =
      path.basename(path.dirname(resolvedFile)) === "docs"
        ? path.dirname(path.dirname(resolvedFile))
        : path.dirname(resolvedFile);
    const folderPath = absDirToFolderPath(packageDir);
    if (!folderPath) continue;
    const { rows } = await pool.query<{ id: string }>(`SELECT id FROM library_items WHERE folder_path = $1`, [
      folderPath,
    ]);
    if (!rows[0]) continue;
    result = result.replace(full, `[${label}](library-item://${rows[0].id})`);
  }
  return result;
}

// A package's own pictures / files linked from its docs with a plain
// relative path (`![Top](images/board-top.webp)`, `[PDF](schematic.pdf)` -
// the form that also reads right on GitHub): served from the package
// folder through /library-assets. Never a path out of the folder.
const RELATIVE_ASSET_RE = /(!?\[[^\]]*\])\((?!https?:|\/|#|\.\.)([^)\s]+\.(?:png|jpe?g|webp|svg|gif|pdf))\)/gi;

/** Rewrites `text`'s relative asset links (resolved against `relDir`, the
 * folder of the file inside the package: "docs" for a README) into their
 * /library-assets URLs. */
export function rewriteDocAssets(text: string, folderPath: string, relDir: string): string {
  return text.replace(RELATIVE_ASSET_RE, (full, label: string, rel: string) => {
    const inPkg = path.posix.normalize(path.posix.join(relDir, rel));
    if (inPkg.startsWith("..")) return full;
    return `${label}(${assetUrlOf(folderPath, inPkg)})`;
  });
}

/** On-demand detail read for one Library item's expanded row (AGENTS_TO_DO.md,
 * 2026-08-27 "розгортки елементів бібліотеки") - deliberately NOT synced
 * into Postgres alongside the rest of the catalog: this content
 * (README/CHANGELOG prose, EdgeX profile specs) is read-only reference
 * material a user only looks at when they expand one specific row, not
 * something any query filters/sorts by - re-reading straight from disk
 * on request keeps it perfectly fresh without a second sync pass to keep
 * in step with the first. `kind`/`typeName` come from the already-synced
 * `library_items` row (routes/library.ts), so this function only needs
 * `folderPath` to find the directory and `kind`/`typeName` to know which
 * kind-specific files to look for and which direction to resolve
 * compatibility in. */
export async function getLibraryItemDetail(
  folderPath: string,
  kind: Kind,
  typeName: string,
): Promise<LibraryItemDetail> {
  const absDir = resolveAbsDir(folderPath);

  const [readmeRaw, changelogRaw, safety] = await Promise.all([
    readTextIfExists(path.join(absDir, "docs", "README.md")),
    readTextIfExists(path.join(absDir, "CHANGELOG.md")),
    readYamlIfExists<SafetyFile>(path.join(absDir, "safety.yaml")),
  ]);
  const [readme, changelog] = await Promise.all([
    readmeRaw ? rewriteDocLinks(rewriteDocAssets(readmeRaw, folderPath, "docs"), path.join(absDir, "docs")) : Promise.resolve(null),
    changelogRaw ? rewriteDocLinks(rewriteDocAssets(changelogRaw, folderPath, "."), absDir) : Promise.resolve(null),
  ]);
  const forbidden = safety?.forbidden && safety.forbidden.length > 0 ? safety.forbidden : null;

  let technical: LibraryItemDetail["technical"] = null;
  let compatibility: LibraryItemDetail["compatibility"] = [];

  if (kind === "device") {
    const profile = await readYamlIfExists<EdgexDeviceProfile>(path.join(absDir, "edgex-device-profile.yaml"));
    if (profile) {
      technical = {
        kind: "device",
        manufacturer: profile.manufacturer ?? null,
        model: profile.model ?? null,
        labels: profile.labels ?? null,
        resources: (profile.deviceResources ?? []).map((r) => ({
          name: r.name ?? "",
          description: r.description ?? null,
          valueType: r.properties?.valueType ?? null,
          readWrite: r.properties?.readWrite ?? null,
        })),
      };
    }
    // Reverse of a node's own `supports` list - every node type whose
    // `supports` jsonb array contains this device's own type_name
    // (the `?` operator - "does this top-level array contain this
    // element" - not `@>`, which needs a jsonb value on both sides).
    const { rows } = await pool.query<{ id: string; name: string; icon_path: string | null; type_name: string }>(
      `SELECT id, name, icon_path, type_name FROM library_items
       WHERE kind = 'node' AND supports ? $1 ORDER BY name`,
      [typeName],
    );
    compatibility = rows.map((r) => ({ id: r.id, name: r.name, iconPath: r.icon_path, typeName: r.type_name }));
  } else if (kind === "node") {
    const [nodeYaml, firmwareEntries] = await Promise.all([
      readYamlIfExists<NodeYaml>(path.join(absDir, "node.yaml")),
      readdir(path.join(absDir, "firmware")).catch(() => []),
    ]);
    technical = { kind: "node", busType: nodeYaml?.bus?.type ?? null, hasFirmware: firmwareEntries.length > 0 };
    const { rows } = await pool.query<{ id: string; name: string; icon_path: string | null; type_name: string }>(
      `SELECT li.id, li.name, li.icon_path, li.type_name
       FROM library_items node, LATERAL jsonb_array_elements_text(node.supports) AS supported_type
       JOIN library_items li ON li.kind = 'device' AND li.type_name = supported_type
       WHERE node.folder_path = $1
       ORDER BY li.name`,
      [folderPath],
    );
    compatibility = rows.map((r) => ({ id: r.id, name: r.name, iconPath: r.icon_path, typeName: r.type_name }));
  }

  return { readme, changelog, forbidden, technical, compatibility };
}

/** Recreates the whole catalog from disk - called once on `apps/api`
 * startup and on demand via `POST /library/sync` (routes/library.ts). */
export async function syncLibrary(): Promise<{ categories: number; items: number }> {
  const state: WalkState = { seenCategoryPaths: new Set(), seenItemFolderPaths: new Set() };

  await walk(path.join(config.apiPlugins.builtinDevicesDir, "standalone"), "standalone", "device", null, state);
  await walk(path.join(config.apiPlugins.builtinDevicesDir, "nodes"), "nodes", "node", null, state);
  await walk(path.join(config.apiPlugins.builtinDevicesDir, "processes"), "processes", "process", null, state);
  for (const root of config.apiPlugins.extraDirs) {
    await walk(path.join(root.dir, "devices"), `${root.label}/devices`, "device", null, state);
    await walk(path.join(root.dir, "nodes"), `${root.label}/nodes`, "node", null, state);
    await walk(path.join(root.dir, "processes"), `${root.label}/processes`, "process", null, state);
  }

  // Delete rows for folders that no longer exist (moved/renamed/removed
  // since the last sync) - `folder_path` is how a row is matched back to
  // its filesystem origin.
  const { rowCount: deletedItems } = await pool.query(
    `DELETE FROM library_items WHERE NOT (folder_path = ANY($1::text[]))`,
    [[...state.seenItemFolderPaths]],
  );
  const { rowCount: deletedCategories } = await pool.query(
    `DELETE FROM library_categories WHERE NOT (folder_path = ANY($1::text[]))`,
    [[...state.seenCategoryPaths]],
  );

  const { rows: itemCount } = await pool.query<{ count: string }>(`SELECT count(*) FROM library_items`);
  const { rows: categoryCount } = await pool.query<{ count: string }>(`SELECT count(*) FROM library_categories`);
  logger.info(
    { items: Number(itemCount[0].count), categories: Number(categoryCount[0].count), deletedItems, deletedCategories },
    "Library Catalog sync complete",
  );
  return { categories: Number(categoryCount[0].count), items: Number(itemCount[0].count) };
}

/** A node type's reference model (its library.json `models[]`, AGENTS_TO_DO.md
 * 2026-10-20 X1) - what a node's information popup shows: the maker and
 * the model, what it is for, its main data; `image` (a file in the type's
 * folder) as a /library-assets URL. */
export interface LibraryModel {
  key: string;
  name: string;
  maker: string | null;
  purpose: string | null;
  specs: { label: string; value: string }[];
  image: string | null;
  url: string | null;
}

/** The /library-assets URL of a file inside a Library item's folder. */
function assetUrlOf(folderPath: string, rel: string): string {
  const root = projectRootOf(folderPath);
  const [label, relDir] = root ? [root.label, folderPath.slice(root.label.length + 1)] : ["library", folderPath];
  return path.posix.join("/library-assets", label, relDir, rel);
}

/** A node type's `models` from its library.json (read fresh from disk, like the item detail). */
export async function getLibraryModels(folderPath: string): Promise<LibraryModel[]> {
  const raw = await readJsonIfExists<{ models?: Partial<LibraryModel>[] }>(path.join(resolveAbsDir(folderPath), "library.json"));
  return (raw?.models ?? [])
    .filter((m): m is Partial<LibraryModel> & { key: string; name: string } => typeof m.key === "string" && typeof m.name === "string")
    .map((m) => ({
      key: m.key,
      name: m.name,
      maker: m.maker ?? null,
      purpose: m.purpose ?? null,
      specs: Array.isArray(m.specs) ? m.specs.filter((s) => s && typeof s.label === "string").map((s) => ({ label: s.label, value: String(s.value) })) : [],
      // a file inside the type's own folder only - never a path out of it
      image: typeof m.image === "string" && !m.image.includes("..") && !m.image.startsWith("/") ? assetUrlOf(folderPath, m.image) : null,
      url: typeof m.url === "string" && /^https?:\/\//.test(m.url) ? m.url : null,
    }));
}
