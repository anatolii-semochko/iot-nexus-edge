// The user guide's pages, read from docs/guide/ at build time - for the Docs page (views/docs/Docs.jsx) and the help
// (components/help). Large: only lazily loaded code imports it.
// the core's pages, then a target project's guide part over them (`guide-part/` - vite.config.mjs
// UI_GUIDE_PART_DIR, for the dev server; an image copies the part into docs/guide itself)
const FILES = {
  ...import.meta.glob('../../../docs/guide/**/*.md', {
    query: '?raw',
    import: 'default',
    eager: true,
  }),
  ...import.meta.glob('guide-part/**/*.md', { query: '?raw', import: 'default', eager: true }),
}
// a file's path inside its guide
const guidePath = (file) =>
  file.includes('/docs/guide/') ? file.split('/docs/guide/')[1] : file.split('guide-part/')[1]
const LOCALES = ['uk', 'de', 'es']
// the guide's screenshots - one English set, a light and a dark one each (docs/guide/_screens/<name>-<theme>.webp,
// taken by rasbora-site scripts/capture-docs-screens.mjs); a page writes ![caption](screen:<name>)
export const SHOTS = Object.fromEntries(
  Object.entries({
    ...import.meta.glob('../../../docs/guide/_screens/*.webp', {
      eager: true,
      import: 'default',
    }),
    ...import.meta.glob('guide-part/_screens/*.webp', { eager: true, import: 'default' }),
  }).map(([file, url]) => [file.match(/([^/]+)\.webp$/)[1], url]),
)

/** A page's front matter (title, description, order) and its body. */
const parse = (raw) => {
  const m = raw.match(/^---\n([\s\S]*?)\n---\n?/)
  const meta = {}
  if (m)
    for (const line of m[1].split('\n')) {
      const kv = line.match(/^(\w+):\s*(.*)$/)
      if (kv) meta[kv[1]] = kv[2].replace(/^"(.*)"$/, '$1').replace(/\\"/g, '"')
    }
  return { ...meta, body: m ? raw.slice(m[0].length) : raw }
}

// { lang: { id: page } } - the id: the path without ".md", a folder's index - the folder ("" - the root)
export const PAGES = {}
for (const [file, raw] of Object.entries(FILES)) {
  const rel = guidePath(file)
  if (!rel) continue
  const parts = rel.replace(/\.md$/, '').split('/')
  const lang = LOCALES.includes(parts[0]) && parts.length > 1 ? parts.shift() : 'en'
  if (parts[parts.length - 1] === 'index') parts.pop()
  PAGES[lang] = PAGES[lang] ?? {}
  PAGES[lang][parts.join('/')] = parse(raw)
}
export const pageOf = (id, lang) => PAGES[lang]?.[id] ?? PAGES.en?.[id] ?? null
export const parentOf = (id) =>
  id.includes('/') ? id.slice(0, id.lastIndexOf('/')) : id ? '' : null
export const pathTo = (id) => (id ? `/docs/${id}` : '/docs')

// a link between the guide's pages - relative to the page, as the site's URLs ("strategies/", "../ai/")
export const guideTarget = (href, fromId) => {
  if (!href || /^[a-z]+:/i.test(href) || href.startsWith('#')) return null
  const base = new URL(`http://guide/${fromId ? `${fromId}/` : ''}`)
  const id = new URL(href, base).pathname.replace(/^\/|\/$/g, '').replace(/(\/index)?\.md$/, '')
  return PAGES.en?.[id] ? id : null
}

/**
 * The help's texts live in the guide: `<!-- help: <topic> [<page>] -->` on the line before a heading makes that section (to
 * the next heading) the help's topic; `<page>` - the guide's page with more on it (else the section's own). A topic that ends with "_" stands for everything that begins with it ("message:check_" - the
 * code check_3 too). {lang: {topic: {id, title, body}}}
 */
const MARK = /^<!-- help: (\S+)(?: (\S+))? -->$/
const TOPICS = {}
for (const [lang, pages] of Object.entries(PAGES))
  for (const [id, page] of Object.entries(pages)) {
    let topic = null
    let waiting = null
    for (const line of page.body.split('\n')) {
      const mark = line.match(MARK)
      const heading = line.match(/^#+ (.*)$/)
      if (mark || heading) topic = null
      if (mark) waiting = mark
      else if (heading && waiting) {
        topic = { id, more: waiting[2] ?? id, title: heading[1], body: '' }
        TOPICS[lang] = { ...TOPICS[lang], [waiting[1]]: topic }
        waiting = null
      } else if (topic) topic.body += `${line}\n`
    }
    // the marks are no text of the page
    page.body = page.body.replace(/^<!-- help: .+ -->\n/gm, '')
  }

/** A topic in the language (not translated - English); null - there is none. */
export const helpTopic = (key, lang) => {
  const all = { ...TOPICS.en, ...TOPICS[lang] }
  if (all[key]) return all[key]
  const family = Object.keys(all)
    .filter((k) => k.endsWith('_') && key.startsWith(k))
    .sort((a, b) => b.length - a.length)[0]
  return family ? all[family] : null
}
