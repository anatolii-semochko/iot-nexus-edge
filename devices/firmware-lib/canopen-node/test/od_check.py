#!/usr/bin/env python3
"""The firmware's object dictionary (od_dump - src/od.cpp) against the node type's
node.yaml `canopen` - the same objects (index, sub-index, size, writable) and the
same TPDOs (event timers, mapped objects), so the device emulator's node and the
board are one node. A firmware runs it from its own test/host/run.sh:
    <its od_dump> | python3 <this library>/test/od_check.py <its node.yaml>
"""
import re
import sys

SIZES = {"bool": 1, "int8": 1, "uint8": 1, "int16": 2, "uint16": 2, "int32": 4, "uint32": 4, "real32": 4}

yaml = open(sys.argv[1]).read()
section = yaml[yaml.index("\ncanopen:"):]
objects, roles = {}, {}
for m in re.finditer(r"^    ([a-z0-9-]+):\s*\{([^}]*)\}", section, re.M):
    role, body = m.group(1), m.group(2)
    kv = dict(re.findall(r"(\w+):\s*([^,]+)", body))
    key = (int(kv["index"].strip(), 0), int(kv.get("subindex", "0").strip(), 0))
    dt = kv["dataType"].strip()
    size = int(kv["size"].strip()) if dt == "string" else SIZES[dt]  # a VISIBLE_STRING - its size
    objects[key] = (size, "rw" if kv.get("writable", "").strip() == "true" else "ro")
    roles[role] = key
tpdos = []
for m in re.finditer(r"number:\s*(\d+),\s*eventMs:\s*(\d+),\s*map:\s*\[([^\]]*)\]", section):
    tpdos.append((int(m.group(1)), int(m.group(2)), [roles[r.strip()] for r in m.group(3).split(",")]))

fw_objects, fw_tpdos = {}, []
for line in sys.stdin:
    parts = line.split()
    if parts[0] == "obj":
        fw_objects[(int(parts[1], 16), int(parts[2]))] = (int(parts[3]), parts[4])
    elif parts[0] == "tpdo":
        fw_tpdos.append((int(parts[1]), int(parts[2]), [(int(x.split(":")[0], 16), int(x.split(":")[1])) for x in parts[3:]]))

errors = []
for key, want in objects.items():
    got = fw_objects.get(key)
    if got != want:
        errors.append(f"0x{key[0]:04X}:{key[1]} node.yaml {want}, firmware {got}")
for key in fw_objects:
    if key[0] >= 0x2000 and key not in objects:
        errors.append(f"0x{key[0]:04X}:{key[1]} in the firmware, not in node.yaml")
if sorted(tpdos) != sorted(fw_tpdos):
    errors.append(f"TPDOs differ:\n  node.yaml {tpdos}\n  firmware  {fw_tpdos}")
if errors:
    print("\n".join(errors))
    sys.exit(1)
print(f"od check: ok - {len(objects)} objects, {len(tpdos)} TPDOs as node.yaml says")
