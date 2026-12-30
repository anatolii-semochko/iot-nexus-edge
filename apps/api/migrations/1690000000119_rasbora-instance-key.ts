import type { MigrationBuilder } from "node-pg-migrate";

// The whole system's assistant instance is "rasbora" (the product's name since 2026-12-28; was "nexus-edge"). The
// check still takes the old key: a target project's own migration, written before this one, may insert it on a fresh
// install - the project moves it over with a migration of its own.
const TABLES = ["ai_instances", "ai_conversations", "ai_reports", "ai_proposals", "ai_schedules", "ai_mcp_tokens"];

const setCheck = (pgm: MigrationBuilder, keys: string[]): void => {
  pgm.dropConstraint("ai_instances", "ai_instances_instance_key_check");
  pgm.addConstraint("ai_instances", "ai_instances_instance_key_check", {
    check: `instance_key IN (${keys.map((k) => `'${k}'`).join(", ")}) OR instance_key ~ '^process:[0-9]+$'`,
  });
};

const move = (pgm: MigrationBuilder, from: string, to: string): void => {
  for (const table of TABLES) pgm.sql(`UPDATE ${table} SET instance_key = '${to}' WHERE instance_key = '${from}'`);
  pgm.alterColumn("ai_mcp_tokens", "instance_key", { default: to });
};

export const up = (pgm: MigrationBuilder): void => {
  setCheck(pgm, ["rasbora", "nexus-edge"]);
  move(pgm, "nexus-edge", "rasbora");
};

export const down = (pgm: MigrationBuilder): void => {
  move(pgm, "rasbora", "nexus-edge");
  setCheck(pgm, ["nexus-edge"]);
};
