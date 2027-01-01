import type { MigrationBuilder } from "node-pg-migrate";

// The batteries' monitor (iot AGENTS_TO_DO.md 2026-12-31): each storage unit's counters - the energy through it, the
// charge it moved - that its cycles, its measured capacity and efficiency come from. The energy-field process writes them
// every few minutes; kept here because they are for the battery's whole life, not for a cache's.
export const up = (pgm: MigrationBuilder): void => {
  pgm.createTable("battery_health", {
    process_id: { type: "integer", notNull: true, references: "processes", onDelete: "CASCADE" },
    node_id: { type: "integer", notNull: true, references: "nodes", onDelete: "CASCADE" },
    counters: { type: "jsonb", notNull: true },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("battery_health", "battery_health_pkey", { primaryKey: ["process_id", "node_id"] });
};

export const down = (pgm: MigrationBuilder): void => {
  pgm.dropTable("battery_health");
};
