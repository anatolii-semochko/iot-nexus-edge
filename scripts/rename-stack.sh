#!/usr/bin/env bash
# Moves a compose stack to a new project name with its data: ./scripts/rename-stack.sh <old> <new>
# (the product is Rasbora since 2026-12-28: nexus-edge-* -> rasbora-*). Docker names the volumes after the project, so
# under a new name a stack would start empty. The old stack is stopped, each of its volumes is copied into the new
# project's one and compared; the old volumes stay as the way back. Nothing under the old name - nothing done, so it
# may run before every `up`.
#
# Back: remove the new stack (`docker compose -p <new> down`), check out the version before and start it.
# When all is well: `docker volume rm` the old volumes this script lists.
set -euo pipefail
OLD=${1:?usage: rename-stack.sh <old project> <new project>}
NEW=${2:?usage: rename-stack.sh <old project> <new project>}
COPY_IMAGE=${COPY_IMAGE:-alpine:3}
LABEL=com.docker.compose

volumes_of() { docker volume ls -q --filter "label=$LABEL.project=$1"; }
containers_of() { docker ps -aq --filter "label=$LABEL.project=$1"; }

OLD_VOLUMES=$(volumes_of "$OLD")
if [ -z "$(containers_of "$OLD")" ] && [ -z "$OLD_VOLUMES" ]; then exit 0; fi

# what is left to copy: a finished copy is marked on the new volume (an interrupted one is made again)
TODO=()
for volume in $OLD_VOLUMES; do
  key=$(docker volume inspect -f "{{ index .Labels \"$LABEL.volume\" }}" "$volume")
  if [ "$(docker volume inspect -f '{{ index .Labels "rasbora.copied-from" }}' "${NEW}_$key" 2>/dev/null || true)" = "$volume" ]; then
    docker run --rm -v "${NEW}_$key:/to:ro" "$COPY_IMAGE" test ! -e /to/.rename-stack-unfinished && continue
  elif docker volume inspect "${NEW}_$key" >/dev/null 2>&1; then
    echo "rename-stack: the volume ${NEW}_$key exists and is not a copy of $volume - left as it is, nothing copied over it" >&2
    exit 1
  fi
  TODO+=("$volume=$key")
done
if [ -z "$(containers_of "$OLD")" ] && [ ${#TODO[@]} -eq 0 ]; then exit 0; fi

echo "rename-stack: $OLD -> $NEW"
# the containers and the network only - never the volumes
docker compose -p "$OLD" down
for item in ${TODO[@]+"${TODO[@]}"}; do
  volume=${item%%=*} key=${item#*=}
  docker volume create --label "$LABEL.project=$NEW" --label "$LABEL.volume=$key" --label "rasbora.copied-from=$volume" "${NEW}_$key" >/dev/null
  docker run --rm -v "$volume:/from:ro" -v "${NEW}_$key:/to" "$COPY_IMAGE" sh -ec '
    touch /to/.rename-stack-unfinished
    cp -a /from/. /to/
    list() { (cd "$1" && find . ! -name .rename-stack-unfinished ! -type s -exec stat -c "%n %u:%g %a %F" {} + | sort; find . -type f ! -name .rename-stack-unfinished -exec stat -c "%n %s" {} + | sort) | sha256sum; }
    [ "$(cd /from && list .)" = "$(cd /to && list .)" ] || { echo "the copy differs from the original" >&2; exit 1; }
    rm /to/.rename-stack-unfinished'
  echo "  $volume -> ${NEW}_$key"
done
echo "rename-stack: done. The old volumes are kept: $(echo $OLD_VOLUMES)"
