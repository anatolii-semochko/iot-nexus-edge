import type { MigrationBuilder } from "node-pg-migrate";

// The AI's own limits per process (iot AGENTS_TO_DO.md 2026-12-28; ai/limits.ts): config field path -> {min, max,
// step} or {locked: true}, narrower than the package's schema and only for an AI's changes. Kept with the process, not
// with an assistant's instance: whichever agent asks (the process's own assistant, the whole system's, an MCP client)
// meets the same limits.
export const up = (pgm: MigrationBuilder): void => {
  pgm.addColumns("processes", { ai_limits: { type: "jsonb", notNull: true, default: "{}" } });
};

export const down = (pgm: MigrationBuilder): void => {
  pgm.dropColumns("processes", ["ai_limits"]);
};
