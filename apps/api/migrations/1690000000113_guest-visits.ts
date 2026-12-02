import type { MigrationBuilder } from "node-pg-migrate";

// The guests' visits (2026-12-01, the user: the demo's administrator sees who looked at it): a visit is a guest's
// session (user_sessions' rows go when the session ends, so it is kept here by its id - the same id the guest's
// AI conversations carry in ai_conversations.guest_session) with what the browser told (no IP address - the
// language, the time zone, the screen, the browser, where it came from) and the pages it opened. The nightly
// maintenance keeps GUEST_VISITS_RETENTION_DAYS.
export const up = (pgm: MigrationBuilder): void => {
  pgm.createTable("guest_visits", {
    session_id: { type: "uuid", primaryKey: true },
    started_at: {
      type: "timestamptz",
      notNull: true,
      default: pgm.func("now()"),
    },
    last_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    pages: { type: "integer", notNull: true, default: 0 },
    // the browser's own facts: userAgent, language(s), timeZone, screen, referrer, the first address
    client: { type: "jsonb", notNull: true, default: "{}" },
  });
  pgm.createIndex("guest_visits", "started_at");
  pgm.createTable("guest_visit_pages", {
    id: "id",
    session_id: {
      type: "uuid",
      notNull: true,
      references: "guest_visits",
      onDelete: "CASCADE",
    },
    at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    path: { type: "text", notNull: true },
  });
  pgm.createIndex("guest_visit_pages", ["session_id", "at"]);
};

export const down = (pgm: MigrationBuilder): void => {
  pgm.dropTable("guest_visit_pages");
  pgm.dropTable("guest_visits");
};
