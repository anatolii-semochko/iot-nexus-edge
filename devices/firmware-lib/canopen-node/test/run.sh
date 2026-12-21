#!/bin/sh
# The library's host check (no board): the CANopen layer's behaviour as CiA 301
# and the device emulator's node answer. Run from the library directory.
set -e
out=$(mktemp -d)
g++ -std=c++17 -Wall -Wextra -Isrc src/canopen.cpp test/canopen_host_test.cpp -o "$out/co"
"$out/co"
rm -rf "$out"
