import type { MigrationBuilder } from "node-pg-migrate";

// A device type whose write is an action in itself, not a state to hold
// (iot AGENTS_TO_DO.md 2026-12-28): `library.json` `writeIsAction` - a timed
// output's "on for N ms", a pulse. Such a value is never written again on its
// own (valueReassert.ts) nor by a release to AUTO - it would dose or open a
// valve a second time. `releaseValue` - what a release writes instead, to end
// what the person started (a timed output: 0, "off now"); without it - nothing.
// One device of an ordinary type may say it too: capabilities `writeIsAction`.
// Synced from library.json like the rest.
export const up = (pgm: MigrationBuilder): void => {
  pgm.addColumn("library_items", { write_is_action: { type: "boolean" }, release_value: { type: "jsonb" } });
};

export const down = (pgm: MigrationBuilder): void => {
  pgm.dropColumn("library_items", ["write_is_action", "release_value"]);
};
