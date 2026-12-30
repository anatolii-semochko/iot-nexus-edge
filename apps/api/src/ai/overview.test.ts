import { describe, expect, it } from "vitest";

import { setOperatingState } from "../deviceOperatingStates.js";
import { wholeOverview } from "./overview.js";

const process = (id: number, messages: { type: string; text: string }[] = []) => ({
  id,
  name: `Process ${id}`,
  kind: "energy-field",
  node_id: null,
  state: { status: "on", critical: messages.length > 0, warning: false, messages: messages.map((m) => ({ subject: null, created_at: "2026-12-30T10:00:00Z", ...m })) },
});
const node = (id: number, type: string, edgex: string[] | null = null) => ({ id, name: `Node ${id}`, type, parent_id: null, simulated: edgex === null, edgex });

describe("wholeOverview", () => {
  it("fits the tool's limit on a site of hundreds of nodes, the processes first", () => {
    const text = JSON.stringify(wholeOverview(Array.from({ length: 40 }, (_, i) => process(i + 1)), Array.from({ length: 500 }, (_, i) => node(i + 1, `type-${i % 20}`))));
    expect(text.length).toBeLessThan(12000);
    expect(text.indexOf('"processes"')).toBeLessThan(text.indexOf('"nodes"'));
  });

  it("names what needs attention - errors and warnings, not messages", () => {
    const o = wholeOverview([process(1, [{ type: "error", text: "pump" }, { type: "message", text: "done" }]), process(2)], []);
    expect(o.attention).toMatchObject([{ processId: 1, text: "pump" }]);
    expect(o.processes[0]).toMatchObject({ critical: true, activeWem: 1 });
    expect(o.processes[1]).not.toHaveProperty("activeWem");
  });

  it("lists a type's nodes on request and the physical ones that stopped answering", () => {
    setOperatingState("a", "DOWN");
    setOperatingState("b", "UP");
    const o = wholeOverview([], [node(1, "battery"), node(2, "weather-node", ["a", "b"])], "battery");
    expect(o.nodesOfType).toMatchObject([{ id: 1 }]);
    expect(o.nodesNotAnswering).toEqual(["2 Node 2: 1 of 2 devices silent"]);
  });
});
