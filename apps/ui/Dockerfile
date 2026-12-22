FROM node:22-alpine AS base
WORKDIR /workspace
RUN corepack enable

FROM base AS deps
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml* ./
COPY apps/ui/package.json apps/ui/package.json
RUN pnpm install --frozen-lockfile --filter @nexus-edge/ui...

FROM deps AS build
COPY apps/ui apps/ui
# devices/ holds device-type UI components (ui/control, ui/simulator - see
# AGENTS.md section 7) that apps/ui imports directly via the 'devices/'
# alias in vite.config.mjs - needs to be present in the build context too.
COPY devices devices
# the user guide - the Docs page renders it (docs/guide, one source with the site and the AI)
COPY docs/guide docs/guide
# UI branding (extension points design, AGENTS_TO_DO.md 2026-07-29 "Фаза В") -
# defaults to "NexusEdge" for this repo's own build; a target project's
# own apps/ui/Dockerfile passes its own name as a build arg. Read by
# both src/projectName.js (import.meta.env) and index.html's
# %VITE_PROJECT_NAME% placeholder - Vite sources both from this same
# process.env var at build time.
ARG VITE_PROJECT_NAME="Nexus Edge"
ENV VITE_PROJECT_NAME=$VITE_PROJECT_NAME
# Deployment environment (AGENTS_TO_DO.md 2026-09-25) - the stack's own
# NODE_ENV, passed by docker-compose as a build arg and read by
# src/appEnv.js (e.g. the header's Simulation badge blinks only in
# production). Defaults to production when not passed.
ARG VITE_NODE_ENV=production
ENV VITE_NODE_ENV=$VITE_NODE_ENV
# The header's Simulation badge (appEnv.js): hide / show / blink; empty - blink in production, show otherwise.
ARG VITE_SIMULATION_BADGE=
ENV VITE_SIMULATION_BADGE=$VITE_SIMULATION_BADGE
# the theme before the person chose one - auto / light / dark (appEnv.js DEFAULT_THEME; 2026-12-01)
ARG VITE_DEFAULT_THEME=auto
ENV VITE_DEFAULT_THEME=$VITE_DEFAULT_THEME
# The project's own website (homeSite.js, 2026-11-01) - optional: the logo and the user menu link
# to it, in the interface's language when the site has it (VITE_HOME_LANGS). Empty - no link.
ARG VITE_HOME_URL=
ENV VITE_HOME_URL=$VITE_HOME_URL
ARG VITE_HOME_LANGS=
ENV VITE_HOME_LANGS=$VITE_HOME_LANGS
# The link preview (vite.config.mjs linkPreview, 2026-12-22) - optional Open Graph / Twitter tags in
# index.html; the image an absolute URL. All empty - no tags.
ARG VITE_LINK_PREVIEW_TITLE=
ENV VITE_LINK_PREVIEW_TITLE=$VITE_LINK_PREVIEW_TITLE
ARG VITE_LINK_PREVIEW_DESCRIPTION=
ENV VITE_LINK_PREVIEW_DESCRIPTION=$VITE_LINK_PREVIEW_DESCRIPTION
ARG VITE_LINK_PREVIEW_URL=
ENV VITE_LINK_PREVIEW_URL=$VITE_LINK_PREVIEW_URL
ARG VITE_LINK_PREVIEW_IMAGE=
ENV VITE_LINK_PREVIEW_IMAGE=$VITE_LINK_PREVIEW_IMAGE
RUN pnpm --filter @nexus-edge/ui build

FROM nginx:1.27-alpine AS runtime
COPY --from=build /workspace/apps/ui/build /usr/share/nginx/html
COPY apps/ui/nginx.conf.template /etc/nginx/templates/default.conf.template
EXPOSE 80
