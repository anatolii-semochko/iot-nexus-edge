import type { MigrationBuilder } from "node-pg-migrate";

// Notifications outside the interface (iot AGENTS_TO_DO.md 2027-01-01; docs/NOTIFICATIONS.md): email, Telegram, webhooks.
// - notify_channels - how this system sends: one mail server, one Telegram bot, any number of webhooks (the password / the
//   bot's token / the signing key encrypted - ai/secrets.ts);
// - notify_people - what a person wants to be told, where and when, and their Telegram chat;
// - notify_incidents - a problem as people know it: the log's rows of one code that come back within minutes are one;
//   who took it;
// - notify_told - who was told what about it - each once;
// - notify_deliveries - the messages themselves: waiting, sent, failed, held (sending is off - NOTIFY_SEND).
// No foreign keys to users / processes: applying a saved state (systemStamps.ts) truncates those with everything that
// refers to them, and the notifications would go silent unnoticed.
export const up = (pgm: MigrationBuilder): void => {
  pgm.createTable("notify_channels", {
    id: "id",
    type: { type: "text", notNull: true, check: "type IN ('email', 'telegram', 'webhook')" },
    name: { type: "text", notNull: true },
    settings: { type: "jsonb", notNull: true, default: "{}" },
    secret_enc: { type: "text" },
    enabled: { type: "boolean", notNull: true, default: true },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.createIndex("notify_channels", "type", { unique: true, where: "type <> 'webhook'", name: "notify_channels_one" });
  pgm.createTable("notify_people", {
    user_id: { type: "integer", primaryKey: true },
    settings: { type: "jsonb", notNull: true, default: "{}" },
    telegram_chat: { type: "text" },
    telegram_name: { type: "text" },
    digest_date: { type: "text" },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.createIndex("notify_people", "telegram_chat", { unique: true, where: "telegram_chat IS NOT NULL" });
  pgm.createTable("notify_incidents", {
    id: "id",
    process_id: { type: "integer", notNull: true },
    type: { type: "text", notNull: true },
    code: { type: "text", notNull: true },
    text: { type: "text", notNull: true },
    i18n: { type: "jsonb" },
    opened_at: { type: "timestamptz", notNull: true },
    // it lasts without a break since
    since: { type: "timestamptz", notNull: true },
    cleared_at: { type: "timestamptz" },
    // cleared for long enough not to be the same one again
    closed: { type: "boolean", notNull: true, default: false },
    taken_by: { type: "integer" },
    taken_at: { type: "timestamptz" },
  });
  pgm.createIndex("notify_incidents", ["process_id", "type", "code"], { unique: true, where: "NOT closed", name: "notify_incidents_open" });
  pgm.createTable("notify_told", {
    incident_id: { type: "integer", notNull: true, references: "notify_incidents", onDelete: "CASCADE" },
    recipient: { type: "text", notNull: true }, // "user:<id>" | "channel:<id>"
    event: { type: "text", notNull: true }, // opened | over | escalated | taken
    at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("notify_told", "notify_told_pkey", { primaryKey: ["incident_id", "recipient", "event"] });
  pgm.createTable("notify_deliveries", {
    id: "id",
    channel_id: { type: "integer", references: "notify_channels", onDelete: "SET NULL" },
    channel_type: { type: "text", notNull: true },
    user_id: { type: "integer" },
    event: { type: "text", notNull: true }, // problems | digest | webhook
    message: { type: "jsonb", notNull: true },
    status: { type: "text", notNull: true, default: "waiting", check: "status IN ('waiting', 'sent', 'failed', 'held')" },
    attempts: { type: "integer", notNull: true, default: 0 },
    next_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    error: { type: "text" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    done_at: { type: "timestamptz" },
  });
  pgm.createIndex("notify_deliveries", "next_at", { where: "status = 'waiting'", name: "notify_deliveries_waiting" });
  pgm.createIndex("notify_deliveries", "created_at");
  // the roles with a list of pages of their own that show the messages - the new page too
  pgm.sql(`UPDATE roles SET pages = pages || '["notifications"]' WHERE jsonb_typeof(pages) = 'array' AND pages ? 'messages' AND NOT pages ? 'notifications'`);
};

export const down = (pgm: MigrationBuilder): void => {
  pgm.sql(`UPDATE roles SET pages = pages - 'notifications' WHERE jsonb_typeof(pages) = 'array'`);
  for (const table of ["notify_deliveries", "notify_told", "notify_incidents", "notify_people", "notify_channels"]) pgm.dropTable(table);
};
