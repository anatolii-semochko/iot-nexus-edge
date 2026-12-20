import { describe, expect, it } from "vitest";

import { edgexReason } from "./edgexReason.js";

describe("edgexReason", () => {
  it("digs the device-service's reason out of core-command's wrapping", () => {
    const inner = JSON.stringify({
      apiVersion: "v3",
      message:
        "error reading Regex DeviceResource(s) Power for standalone-test-xxx -> resource Power: tcp://172.24.0.1:15020 holding 0: Modbus tcp://172.24.0.1:15020: open: dial tcp 172.24.0.1:15020: connect: connection refused",
      statusCode: 500,
    });
    const outer = JSON.stringify({ apiVersion: "v3", message: `request failed, status code: 500, err: ${inner}`, statusCode: 500 });
    expect(edgexReason(outer)).toBe(
      "resource Power: tcp://172.24.0.1:15020 holding 0: Modbus tcp://172.24.0.1:15020: open: dial tcp 172.24.0.1:15020: connect: connection refused",
    );
  });

  it("keeps a plain text answer", () => {
    expect(edgexReason("service unavailable")).toBe("service unavailable");
  });
});
