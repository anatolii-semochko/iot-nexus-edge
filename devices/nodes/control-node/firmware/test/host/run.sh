#!/bin/sh
# The host check of the firmware's object dictionary (no board needed): od.cpp
# against the node type's node.yaml (od_dump.cpp; the core's firmware library's
# test/od_check.py). Run from the firmware directory.
set -e
co=../../../firmware-lib/canopen-node/src
out=$(mktemp -d)
g++ -std=c++17 -w -Isrc -I"$co" -Itest/host/stub "$co/canopen.cpp" src/od.cpp test/host/od_dump.cpp -o "$out/od_dump"
"$out/od_dump" | python3 "$co/../test/od_check.py" ../node.yaml
rm -rf "$out"
