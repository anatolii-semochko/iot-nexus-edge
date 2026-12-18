import type { MigrationBuilder } from "node-pg-migrate";

// The bus records (2026-12-18, Communication -> Buses): a bus is named by the
// link its devices already name (transport + link: "modbus" "rtu:///dev/ttyUSB0",
// "can" "tcp://can-hub:7000") - no device changes; the record gives it a name,
// a description and, for Modbus, the line's own settings (busSettings.ts), which
// the device-service puts over what each device repeats.
export const up = (pgm: MigrationBuilder): void => {
  pgm.createTable("buses", {
    id: "id",
    name: { type: "text", notNull: true, unique: true },
    transport: { type: "text", notNull: true },
    link: { type: "text", notNull: true },
    description: { type: "text" },
    settings: { type: "jsonb", notNull: true, default: "{}" },
    created_at: {
      type: "timestamptz",
      notNull: true,
      default: pgm.func("now()"),
    },
    updated_at: {
      type: "timestamptz",
      notNull: true,
      default: pgm.func("now()"),
    },
  });
  pgm.addConstraint("buses", "buses_transport_link_key", {
    unique: ["transport", "link"],
  });
};

export const down = (pgm: MigrationBuilder): void => {
  pgm.dropTable("buses");
};
