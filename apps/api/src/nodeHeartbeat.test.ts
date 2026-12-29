import { describe, expect, it } from "vitest";

import { withNodeHeartbeat, withNodeSamples } from "./nodeHeartbeat.js";

describe("withNodeHeartbeat", () => {
  it("gives a CAN node's devices its heartbeat frame and consumer time", () => {
    expect(withNodeHeartbeat({ type: "can", bus: "can0" }, { canId: "0x301", timeoutMs: 3000 })).toEqual({
      type: "can",
      bus: "can0",
      heartbeatCanId: "0x301",
      heartbeatTimeoutMs: "3000",
    });
  });

  it("a CANopen node - the consumer time only (its heartbeat is 0x700+node-ID)", () => {
    expect(withNodeHeartbeat({ type: "canopen", bus: "can0", nodeId: "5" }, { timeoutMs: 3000 })).toEqual({
      type: "canopen",
      bus: "can0",
      nodeId: "5",
      heartbeatTimeoutMs: "3000",
    });
  });

  it("keeps what the installer gave, and a transport without a heartbeat as it is", () => {
    expect(withNodeHeartbeat({ type: "can", heartbeatTimeoutMs: "5000" }, { canId: 1, timeoutMs: 3000 })).toEqual({
      type: "can",
      heartbeatTimeoutMs: "5000",
      heartbeatCanId: "1",
    });
    expect(withNodeHeartbeat({ type: "mqtt" }, undefined)).toEqual({ type: "mqtt" });
  });
});

describe("withNodeSamples", () => {
  it("names the TPDO on a CANopen node's devices only, the installer's own kept", () => {
    expect(withNodeSamples({ type: "canopen", nodeId: "5" }, { tpdo: 3 })).toEqual({ type: "canopen", nodeId: "5", samplesPdo: "3" });
    expect(withNodeSamples({ type: "canopen", samplesPdo: "4" }, { tpdo: 3 })).toEqual({ type: "canopen", samplesPdo: "4" });
    expect(withNodeSamples({ type: "can" }, { tpdo: 3 })).toEqual({ type: "can" });
    expect(withNodeSamples({ type: "canopen" }, undefined)).toEqual({ type: "canopen" });
  });
});
