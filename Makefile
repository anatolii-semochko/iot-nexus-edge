.PHONY: env rename-stack up down up-all down-all build logs ps restart edgex-up edgex-down sh new-project add-process-kind

COMPOSE_FILES      := -f docker-compose.yml
COMPOSE_FILES_FULL := -f docker-compose.yml -f docker-compose.edgex.yml
COMPOSE            := docker compose $(COMPOSE_FILES)
COMPOSE_FULL       := docker compose $(COMPOSE_FILES_FULL)

## Bootstrap a new target project from templates/target-project/
## (extension points design, AGENTS_TO_DO.md 2026-07-29 "Фаза В") - see
## docs/CREATING_A_TARGET_PROJECT.md.
new-project:
	@sh scripts/new-project.sh

## Copy a process-kind template from devices/processes/<kind>/ into a
## target project's own plugins/<new-kind>/ (AGENTS_TO_DO.md 2026-08-14).
## Usage: make add-process-kind KIND=example-threshold-monitor TARGET=../rasbora-aquarium [NEW_KIND=tank-ph-monitor]
add-process-kind:
	@sh scripts/add-process-kind.sh "$(KIND)" "$(TARGET)" "$(NEW_KIND)"

## The settings file of a new installation: .env from .env.example with random secrets (an existing one stays)
env:
	@./scripts/first-env.sh

## Platform services only (postgres, redis, rabbitmq, orchestrator, api, ui)
up: env rename-stack
	@./scripts/check-ports.sh $(COMPOSE_FILES)
	$(COMPOSE) up -d --build
	@./scripts/wait-ready.sh

down:
	$(COMPOSE) down

## A stack started before 2026-12-30 ran as "nexus-edge": its data is moved to the new name once, before the start
rename-stack:
	@./scripts/rename-stack.sh nexus-edge rasbora

## Platform + EdgeX Foundry stack
up-all: env rename-stack
	@./scripts/check-ports.sh $(COMPOSE_FILES_FULL)
	$(COMPOSE_FULL) up -d --build
	@./scripts/wait-ready.sh

down-all:
	$(COMPOSE_FULL) down

## EdgeX Foundry stack only
edgex-up: rename-stack
	docker compose -f docker-compose.edgex.yml up -d

edgex-down:
	docker compose -f docker-compose.edgex.yml down

build:
	$(COMPOSE_FULL) build

logs:
	$(COMPOSE_FULL) logs -f

ps:
	$(COMPOSE_FULL) ps

## Usage: make sh SERVICE=orchestrator
sh:
	$(COMPOSE_FULL) exec $(SERVICE) sh

restart:
	$(COMPOSE_FULL) restart
