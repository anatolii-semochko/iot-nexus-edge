import { describe, expect, it, vi } from "vitest";

vi.mock("./db.js", () => ({ pool: {} }));
vi.mock("./config.js", () => ({ config: {} }));

import { CONFIG_TABLES, parentsFirst } from "./systemStamps.js";

describe("system stamps", () => {
  it("writes a parent before its children, whatever the saved order", () => {
    const rows = [
      { id: 3, parent_id: 2 },
      { id: 2, parent_id: 1 },
      { id: 1, parent_id: null },
      { id: 4, parent_id: 99 },
    ];
    expect(parentsFirst(rows).map((r) => r.id)).toEqual([1, 2, 3, 4]);
  });
  it("keeps rows without a parent as they are", () => {
    const rows = [
      { process_id: 1, tab_group_id: 2 },
      { process_id: 1, tab_group_id: 3 },
    ];
    expect(parentsFirst(rows)).toEqual(rows);
  });
  it("lists the tables parents first", () => {
    const at = (t: (typeof CONFIG_TABLES)[number]) => CONFIG_TABLES.indexOf(t);
    expect(at("nodes")).toBeLessThan(at("devices"));
    expect(at("processes")).toBeLessThan(at("light_templates"));
    expect(at("processes")).toBeLessThan(at("dashboard_cards"));
    expect(at("roles")).toBeLessThan(at("role_members"));
  });
});
