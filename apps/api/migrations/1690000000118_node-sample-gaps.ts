import type { MigrationBuilder } from "node-pg-migrate";

// The breaks in the nodes' sample numbers (iot AGENTS_TO_DO.md 2026-12-29; nodeSamples.ts): samples a node took and
// nobody received (`gap`), and its restarts (`restart`). `node_sample_state` - the last number received from each node
// and the device-service's run it came in: a break that began before the service (or this API) restarted is seen too.
export const up = (pgm: MigrationBuilder): void => {
  pgm.createTable("node_sample_state", {
    node_id: { type: "integer", primaryKey: true, references: "nodes", onDelete: "CASCADE" },
    session: { type: "text", notNull: true },
    gap_id: { type: "bigint", notNull: true, default: 0 },
    boot_id: { type: "bigint", notNull: true },
    seq: { type: "bigint", notNull: true },
    at: { type: "timestamptz", notNull: true },
  });
  pgm.createTable("node_sample_gaps", {
    id: { type: "bigserial", primaryKey: true },
    node_id: { type: "integer", notNull: true, references: "nodes", onDelete: "CASCADE" },
    kind: { type: "text", notNull: true, check: "kind IN ('gap', 'restart')" },
    from_at: { type: "timestamptz", notNull: true },
    to_at: { type: "timestamptz", notNull: true },
    missed: { type: "bigint", notNull: true },
  });
  pgm.createIndex("node_sample_gaps", ["node_id", "to_at"]);
};

export const down = (pgm: MigrationBuilder): void => {
  pgm.dropTable("node_sample_gaps");
  pgm.dropTable("node_sample_state");
};
