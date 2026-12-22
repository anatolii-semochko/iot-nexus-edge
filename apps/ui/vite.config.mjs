import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'node:fs'
import path from 'node:path'
import autoprefixer from 'autoprefixer'

// A target project's own UI plugins for `pnpm dev` (iot AGENTS_TO_DO.md 2026-11-09 - the demo's live
// reload): UI_PLUGINS_DIR - a folder of its plugins (the demo's `make ui-dev` makes one of links to the
// aquarium's and its own, as its Dockerfile copies them); UI_DEV_PROXY - a running stack's UI (its nginx)
// to send /api and /ws to, instead of a local API / messaging gateway; UI_DEV_PORT - the dev server's port.
const pluginsDir = process.env.UI_PLUGINS_DIR
  ? path.resolve(process.env.UI_PLUGINS_DIR)
  : path.resolve(__dirname, '../../plugins')
// the dev server may serve the linked plugins' real folders (other repositories)
const pluginRoots = () => {
  try {
    return fs.readdirSync(pluginsDir).map((n) => fs.realpathSync(path.join(pluginsDir, n)))
  } catch {
    return []
  }
}
const devProxy = process.env.UI_DEV_PROXY
// A target project's own guide pages for `pnpm dev` (2026-11-12): UI_GUIDE_PART_DIR - its docs/guide (the
// aquarium's), laid over the core's as its Dockerfile copies it; unset - an empty folder (no part)
const guidePartDir = process.env.UI_GUIDE_PART_DIR
  ? fs.realpathSync(path.resolve(process.env.UI_GUIDE_PART_DIR))
  : path.resolve(__dirname, 'src/views/docs/guide-part-none')

// The page's link preview (2026-12-22): Open Graph / Twitter tags in index.html when the stack names them
// (VITE_LINK_PREVIEW_TITLE / _DESCRIPTION / _URL / _IMAGE - build args; the image an absolute URL). A
// messenger or LinkedIn reads only the static HTML, never the running app, so they go in at build time.
// None set - no tags (an installation's own UI stays as it was).
const linkPreview = () => ({
  name: 'link-preview-meta',
  transformIndexHtml() {
    const env = process.env
    const title = env.VITE_LINK_PREVIEW_TITLE
    const description = env.VITE_LINK_PREVIEW_DESCRIPTION
    const url = env.VITE_LINK_PREVIEW_URL
    const image = env.VITE_LINK_PREVIEW_IMAGE
    if (!title && !description && !image) return []
    const tags = []
    const meta = (attr, key, content) => {
      if (content) tags.push({ tag: 'meta', attrs: { [attr]: key, content }, injectTo: 'head' })
    }
    meta('property', 'og:type', 'website')
    meta('property', 'og:site_name', env.VITE_PROJECT_NAME)
    meta('property', 'og:title', title)
    meta('property', 'og:description', description)
    meta('property', 'og:url', url)
    meta('property', 'og:image', image)
    meta('name', 'twitter:card', image ? 'summary_large_image' : 'summary')
    meta('name', 'twitter:title', title)
    meta('name', 'twitter:description', description)
    meta('name', 'twitter:image', image)
    return tags
  },
})

export default defineConfig(() => {
  return {
    base: './',
    build: {
      outDir: 'build',
    },
    css: {
      postcss: {
        plugins: [
          autoprefixer({}), // add options if needed
        ],
      },
    },
    plugins: [react(), linkPreview()],
    resolve: {
      alias: [
        {
          find: 'src/',
          replacement: `${path.resolve(__dirname, 'src')}/`,
        },
        // Lets apps/ui import a device type's ui/control and ui/simulator
        // components straight from devices/ (AGENTS.md section 7) via
        // 'devices/...' instead of a long chain of '../../../'.
        {
          find: 'devices/',
          replacement: `${path.resolve(__dirname, '../../devices')}/`,
        },
        // Extension points (AGENTS_TO_DO.md 2026-07-28) - lets
        // pluginDeviceTypes.js's import.meta.glob('plugins/*/ui/
        // register.js', ...) reach a target project's own plugins/,
        // same convention as devices/ above. Verified live (spike,
        // AGENTS_TO_DO.md) that import.meta.glob resolves through a custom
        // alias the same way a static import does.
        {
          find: 'plugins/',
          replacement: `${pluginsDir}/`,
        },
        { find: 'guide-part/', replacement: `${guidePartDir}/` },
        // devices/ lives outside apps/ui's own package, so plain Node
        // resolution (walking up node_modules from the importing file)
        // would never find react there - pin it to apps/ui's own copy so
        // device-type components (which only ever get imported by apps/ui)
        // share the exact same React instance rather than resolution
        // failing outright.
        {
          find: /^react$/,
          replacement: path.resolve(__dirname, 'node_modules/react'),
        },
        {
          find: /^react\//,
          replacement: `${path.resolve(__dirname, 'node_modules/react')}/`,
        },
        // Same reasoning as react above, surfaced by the FIRST real
        // plugins/*/ui/register.js consumer (AGENTS.md section 71) - a
        // static `import X from 'devices/...'` in a file that already
        // lives inside apps/ui's own package (e.g. builtinDeviceTypes.js)
        // resolves @coreui/* fine, but a glob-discovered plugin file
        // living entirely outside apps/ui's own package (plugins/ or
        // devices/'s own ui/control/ui/simulator components, imported
        // only via that glob) has no node_modules of its own to walk up
        // to - confirmed empirically (@coreui/react/@coreui/icons/
        // @coreui/icons-react only exist as symlinks under apps/ui's own
        // node_modules, never hoisted to the workspace root).
        {
          find: /^@coreui\/react$/,
          replacement: path.resolve(__dirname, 'node_modules/@coreui/react'),
        },
        {
          find: /^@coreui\/icons-react$/,
          replacement: path.resolve(__dirname, 'node_modules/@coreui/icons-react'),
        },
        {
          find: /^@coreui\/icons$/,
          replacement: path.resolve(__dirname, 'node_modules/@coreui/icons'),
        },
      ],
      extensions: ['.mjs', '.js', '.ts', '.jsx', '.tsx', '.json', '.scss'],
    },
    server: {
      port: Number(process.env.UI_DEV_PORT ?? 3000),
      fs: { allow: [path.resolve(__dirname, '../..'), pluginsDir, ...pluginRoots(), guidePartDir] },
      proxy: devProxy
        ? {
            '/api': { target: devProxy, changeOrigin: true },
            '/ws': { target: devProxy.replace(/^http/, 'ws'), ws: true, changeOrigin: true },
          }
        : {
            // Mirrors nginx.conf.template's /api reverse proxy, for local
            // `pnpm dev` (not the containerized workflow, which always goes
            // through nginx) - see apps/ui/src/api/client.js.
            '/api': {
              target: `http://localhost:${process.env.API_PORT ?? 3001}`,
              changeOrigin: true,
              rewrite: (path) => path.replace(/^\/api/, ''),
            },
            // Mirrors nginx.conf.template's /ws reverse proxy, for local
            // `pnpm dev` - see apps/ui/src/api/liveSocket.js.
            '/ws': {
              target: `http://localhost:${process.env.MESSAGING_GATEWAY_PORT ?? 3030}`,
              ws: true,
            },
          },
    },
  }
})
