import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { config } from "../config.js";

// The notifications' words in the person's language: their own (apps/api/locales), and the messages' - a message names its
// template and package (`i18n`, processMessages.ts), its words are the package's interface ones (ui/locales). The English is
// the key; what has no translation stays English.

type Words = Record<string, string>;

export interface Template {
  text?: string;
  i18n?: { ns?: string; template: string; params?: Record<string, string | number | null> } | null;
}

const read = (file: string): Words => {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as Words;
  } catch {
    return {};
  }
};

const dirsIn = (dir: string): string[] => {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return [];
  }
};

let packages: Map<string, string> | null = null;
/** A package's folder -> its words' folder. */
function packageDirs(): Map<string, string> {
  if (packages) return packages;
  packages = new Map();
  const { builtinDevicesDir, extraDirs } = config.apiPlugins;
  for (const kind of dirsIn(builtinDevicesDir)) for (const pkg of dirsIn(path.join(builtinDevicesDir, kind))) packages.set(pkg, path.join(builtinDevicesDir, kind, pkg, "ui/locales"));
  for (const root of extraDirs) for (const pkg of dirsIn(root.dir)) packages.set(pkg, path.join(root.dir, pkg, "ui/locales"));
  return packages;
}

const cache = new Map<string, Words>();
function words(ns: string, lang: string): Words {
  const key = `${ns}/${lang}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const dir = ns === "notify" ? config.notify.localesDir : ns === "core" ? config.notify.coreLocalesDir : packageDirs().get(ns);
  const found = dir ? read(path.join(dir, `${lang}.json`)) : {};
  cache.set(key, found);
  return found;
}

const fill = (template: string, params: Record<string, string | number | null | undefined> = {}) =>
  template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => String(params[k] ?? ""));

export type Translate = (key: string, params?: Record<string, string | number | null>) => string;

/** The notifications' own words. */
export const notifyT = (lang: string): Translate => (key, params) => fill(words("notify", lang)[key] || key, params);

/** A message's (a work's, a forecast's) text in a language. */
export function textOf(x: Template | null | undefined, lang: string): string {
  const tpl = x?.i18n;
  if (!tpl?.template || lang === "en") return x?.text ?? "";
  const find = (key: string) => words(tpl.ns ?? "core", lang)[key] || words("core", lang)[key];
  const template = find(tpl.template);
  if (!template) return x?.text ?? "";
  const params = { ...tpl.params };
  // a named part ("Carbon") has a word of its own
  if (typeof params.name === "string") params.name = find(params.name) || params.name;
  return fill(template, params);
}
