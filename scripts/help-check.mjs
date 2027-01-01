// The help's topics (apps/ui/src/components/help/Help.jsx): every one the code names has its text in the guide, in every
// language, and every text in the guide is used.
//   node scripts/help-check.mjs [--part <a target project's folder> ...]   (its plugins/ and docs/guide/ join)
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const parts = args.flatMap((a, i) => (args[i - 1] === "--part" ? [a] : []));
const LANGS = ["en", "uk", "de", "es"];
const SKIP = new Set(["node_modules", "dist", ".git"]);

const filesOf = (dir, test) =>
  !fs.existsSync(dir)
    ? []
    : fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        if (SKIP.has(e.name)) return [];
        const file = path.join(dir, e.name);
        return e.isDirectory()
          ? filesOf(file, test)
          : test.test(e.name)
            ? [file]
            : [];
      });

const used = new Map();
const USES = [
  /helpFor\('([\w.]+)'/g,
  /(?:topic|help)="([\w.]+)"/g,
  /\bhelp: '([\w.]+)'/g,
  /: '(page\.[\w]+)'/g,
  /\?\? '(page\.[\w]+)'/g,
  /help=\{[^}]*'([\w.]+)'/g,
];
for (const dir of [
  "apps/ui/src",
  "devices",
  ...parts.map((p) => path.join(p, "plugins")),
])
  for (const file of filesOf(dir, /\.jsx?$/)) {
    const code = fs
      .readFileSync(file, "utf8")
      .replace(/^\s*(\/\/|\*|\/\*).*$/gm, "");
    for (const use of USES)
      for (const [, topic] of code.matchAll(use)) used.set(topic, file);
  }

const told = Object.fromEntries(LANGS.map((l) => [l, new Map()]));
const pages = new Set();
const marks = [];
for (const guide of [
  "docs/guide",
  ...parts.map((p) => path.join(p, "docs/guide")),
])
  for (const file of filesOf(guide, /\.md$/)) {
    const rel = path.relative(guide, file).split(path.sep);
    const lang = LANGS.includes(rel[0]) ? rel.shift() : "en";
    pages.add(rel.join("/").replace(/(\/index)?\.md$/, ""));
    for (const [, topic, more, next] of fs
      .readFileSync(file, "utf8")
      .matchAll(/^<!-- help: (\S+)(?: (\S+))? -->\n(.*)$/gm)) {
      if (told[lang].has(topic)) marks.push(`${file}: ${topic} - told twice`);
      if (!next.startsWith("#"))
        marks.push(`${file}: ${topic} - no heading after the mark`);
      told[lang].set(topic, file);
      if (more) marks.push({ file, topic, more });
    }
  }

const bad = marks.flatMap((m) =>
  typeof m === "string"
    ? [m]
    : pages.has(m.more)
      ? []
      : [`${m.file}: ${m.topic} - no page ${m.more}`],
);
for (const [topic, file] of used)
  for (const lang of LANGS)
    if (!told[lang].has(topic))
      bad.push(`${topic} (${file}) - no text in ${lang}`);
// "message:..." - by the messages' codes, not named in the code
for (const topic of told.en.keys())
  if (!used.has(topic) && !topic.startsWith("message:"))
    bad.push(`${topic} (${told.en.get(topic)}) - used nowhere`);
for (const topic of told.en.keys())
  for (const lang of LANGS)
    if (!told[lang].has(topic)) bad.push(`${topic} - no text in ${lang}`);
console.log(
  bad.length
    ? [...new Set(bad)].join("\n")
    : `help: ${told.en.size} topics in ${LANGS.length} languages`,
);
process.exit(bad.length ? 1 : 0);
