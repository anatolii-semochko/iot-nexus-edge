import type { MigrationBuilder } from "node-pg-migrate";

// Remote systems (iot AGENTS_TO_DO.md 2026-12-31, the aquarium park): another Rasbora - or anything that speaks the link's
// interface (docs/LINK.md) - reports its objects here and takes the changes waiting for it. A remote system is a process
// (kind `remote-system`), so its rights, log and messages are the usual ones; these tables hold what a process has no
// place for:
// - remote_systems - the key (its hash only) and the last report;
// - remote_changes - the queue of changes for it: waiting -> sent -> applied / refused (or cancelled while waiting);
// - link_results - on the reporting side: what became of each change, so a repeated one is never applied twice;
// - object_tasks - who took a piece of work of an object (local or remote) and when it was seen done.
export const up = (pgm: MigrationBuilder): void => {
  pgm.createTable("remote_systems", {
    process_id: { type: "integer", primaryKey: true, references: "processes", onDelete: "CASCADE" },
    token_hash: { type: "text", unique: true },
    token_created_at: { type: "timestamptz" },
    received_at: { type: "timestamptz" },
    report: { type: "jsonb" },
  });
  pgm.createTable("remote_changes", {
    id: "id",
    process_id: { type: "integer", notNull: true, references: "processes", onDelete: "CASCADE" },
    // the process there (its own id) and what to do with it: sections of its config, or a command
    remote_process: { type: "integer", notNull: true },
    operation: { type: "text", notNull: true, check: "operation IN ('config', 'command')" },
    payload: { type: "jsonb", notNull: true },
    status: { type: "text", notNull: true, default: "waiting", check: "status IN ('waiting', 'sent', 'applied', 'refused', 'cancelled')" },
    error: { type: "text" },
    created_by: { type: "integer", references: "users", onDelete: "SET NULL" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    sent_at: { type: "timestamptz" },
    done_at: { type: "timestamptz" },
  });
  pgm.createIndex("remote_changes", ["process_id", "status"]);
  pgm.createTable("link_results", {
    change_id: { type: "text", primaryKey: true },
    ok: { type: "boolean", notNull: true },
    error: { type: "text" },
    at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    reported: { type: "boolean", notNull: true, default: false },
  });
  pgm.createTable("object_tasks", {
    id: "id",
    process_id: { type: "integer", notNull: true, references: "processes", onDelete: "CASCADE" },
    object_key: { type: "text", notNull: true, default: "" },
    task_id: { type: "text", notNull: true },
    title: { type: "jsonb", notNull: true },
    // days until due when taken: the work is done once it leaves the list or is due much later than that
    days: { type: "double precision" },
    taken_by: { type: "integer", references: "users", onDelete: "SET NULL" },
    taken_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    done_at: { type: "timestamptz" },
  });
  // one open record per piece of work
  pgm.createIndex("object_tasks", ["process_id", "object_key", "task_id"], { unique: true, where: "done_at IS NULL", name: "object_tasks_open" });
};

export const down = (pgm: MigrationBuilder): void => {
  for (const table of ["object_tasks", "link_results", "remote_changes", "remote_systems"]) pgm.dropTable(table);
};
