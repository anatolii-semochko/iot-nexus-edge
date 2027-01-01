import { describe, expect, it } from "vitest";
import { remoteMessages } from "./process.ts";

const NOW = Date.parse("2026-12-31T12:00:00Z");
const status = (minutesAgo: number | null, issues: { type: string; code: string; text: string }[] = []) => ({
  receivedAt: minutesAgo === null ? null : new Date(NOW - minutesAgo * 60_000).toISOString(),
  reportedName: null,
  waitingChanges: 0,
  objects: [{ key: "a", name: "Lobby", state: "ok", issues }],
});

describe("a remote system's messages", () => {
  it("is quiet before the first report and while it reports", () => {
    for (const s of [status(null), status(2)]) expect(remoteMessages(s, {}, NOW)).toEqual({ offline: false, errors: [], warnings: [] });
  });
  it("a silence is a warning, a long one an error", () => {
    expect(remoteMessages(status(15), {}, NOW)).toMatchObject({ offline: true, errors: [], warnings: [{ code: "offline" }] });
    expect(remoteMessages(status(25 * 60), {}, NOW)).toMatchObject({ offline: true, errors: [{ code: "lost" }], warnings: [] });
    expect(remoteMessages(status(15), { offlineAfterMin: 60 }, NOW).offline).toBe(false);
  });
  it("passes on what the object says, also while there is no connection", () => {
    const m = remoteMessages(status(15, [{ type: "error", code: "no_flow", text: "No flow" }]), {}, NOW);
    expect(m.errors).toMatchObject([{ code: "a:no_flow", text: "Lobby: No flow" }]);
  });
});
