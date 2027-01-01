# Alpine pinned: the runtime's postgresql16-client is gone from 3.25 (the
# floating node:22-alpine moved there, 2026-12-06)
FROM node:22-alpine3.24 AS base
WORKDIR /workspace
RUN corepack enable

FROM base AS deps
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml* ./
COPY apps/api/package.json apps/api/package.json
RUN pnpm install --frozen-lockfile --filter @rasbora/api...

FROM deps AS build
COPY tsconfig.base.json ./
COPY apps/api apps/api
RUN pnpm --filter @rasbora/api build

FROM base AS prod-deps
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml* ./
COPY apps/api/package.json apps/api/package.json
RUN pnpm install --frozen-lockfile --prod --filter @rasbora/api...

FROM base AS runtime
ENV NODE_ENV=production
# psql - a target project's own migrations (src/extraMigrations.ts) run with
# it, so a migration file may use psql's \gset / \if
RUN apk add --no-cache postgresql16-client
# pnpm workspaces link deps via symlinks into the root node_modules, so both
# the root and the app-level node_modules must be copied together for the
# symlinks to resolve at runtime.
COPY --from=prod-deps /workspace/node_modules ./node_modules
COPY --from=prod-deps /workspace/apps/api/node_modules ./apps/api/node_modules
COPY --from=prod-deps /workspace/apps/api/package.json ./apps/api/package.json
COPY --from=build /workspace/apps/api/dist ./apps/api/dist
COPY --from=build /workspace/apps/api/migrations ./apps/api/migrations
# EdgeX's records under their old names - the compose service `edgex-names`
COPY --from=build /workspace/apps/api/edgex ./apps/api/edgex
# the AI Assistant's prompt packs (src/ai/prompts.ts) and the platform's own
# documentation it searches (src/ai/docs.ts - source "core")
COPY --from=build /workspace/apps/api/prompts ./apps/api/prompts
# the notifications' words: their own, and the messages' the interface uses (src/notify/texts.ts)
COPY --from=build /workspace/apps/api/locales ./apps/api/locales
COPY apps/ui/src/i18n/locales ./locales-core
COPY AGENTS.md README.md ./docs-core/
COPY docs ./docs-core/docs
# Library DNP api.ts plugins (extension points design, AGENTS_TO_DO.md
# 2026-07-28) - scanned by apiPlugins.ts at BUILTIN_DEVICES_DIR (defaults
# to /workspace/devices, matching this COPY's destination). None exist
# yet; copied unconditionally so the day one is added it's already there.
COPY devices ./devices
WORKDIR /workspace/apps/api
EXPOSE 3001
# Migrations run on every container start (node-pg-migrate tracks applied
# ones in its own table, so this is a no-op once the schema is current).
# Invoked directly (not via `pnpm run`) - pnpm isn't needed at runtime and
# its own dependency/build-script checks have nothing to do with this app.
CMD ["sh", "-c", "DATABASE_URL=postgres://$POSTGRES_USER:$POSTGRES_PASSWORD@$POSTGRES_HOST:$POSTGRES_PORT/$POSTGRES_DB ./node_modules/.bin/node-pg-migrate up && node dist/index.js"]
