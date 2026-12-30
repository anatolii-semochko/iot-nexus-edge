import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

// A node is registered with the devices its node.yaml declares (registry.ts) - each needs its type's
// edgex-device-profile.yaml, or the node can't be added at all.
const ROOT = path.resolve(import.meta.dirname, "../../../devices");

describe("the Library's device types", () => {
  it("have an EdgeX profile when a node declares them", () => {
    const profiles = new Set(
      readdirSync(path.join(ROOT, "standalone"), { recursive: true })
        .map(String)
        .filter((f) => f.endsWith("edgex-device-profile.yaml"))
        .map((f) => path.basename(path.dirname(f))),
    );
    const missing = readdirSync(path.join(ROOT, "nodes")).flatMap((node) => {
      const file = path.join(ROOT, "nodes", node, "node.yaml");
      const devices = existsSync(file) ? ((parse(readFileSync(file, "utf8")) as { devices?: { type: string }[] }).devices ?? []) : [];
      return devices.filter((d) => !profiles.has(d.type)).map((d) => `${node}: ${d.type}`);
    });
    expect(missing).toEqual([]);
  });
});
