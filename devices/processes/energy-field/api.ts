/**
 * "energy-field" process kind - API side (CORE Library package, AGENTS.md
 * section 82): the config's schema (configSchemas.ts - config edits and
 * the commands' patches are checked) and the AI Assistant's tool
 * `energy.field` - the field's state now (from the process's metrics).
 * The commands themselves are the core's (POST /processes/:id/commands,
 * processes.control) - process.ts applies them.
 */
import { BATTERY_USES } from "./health.ts";

const item = {
  nodeId: { type: "integer" },
  name: { type: "string", maxLength: 60 },
  group: { type: "string", maxLength: 30 },
};

const CONFIG_SCHEMA = {
  title: "Energy Field config",
  description:
    "The site's generation and storage: PV blocks, wind turbines, the battery array, the consumption; the groups; the strategy (mode, reserve, export, grid charging, manual power); the weather and grid processes it uses",
  type: "object",
  properties: {
    timeZone: { type: "string", maxLength: 60 },
    weatherProcessId: { type: "integer" },
    gridProcessId: { type: "integer" },
    groups: {
      type: "array",
      maxItems: 20,
      items: {
        type: "object",
        // block - which units the group holds: generation (the PV blocks and the turbines - the default) or batteries
        properties: { key: { type: "string", maxLength: 30 }, name: { type: "string", maxLength: 60 }, block: { enum: ["generation", "batteries"] } },
        required: ["key", "name"],
        additionalProperties: false,
      },
    },
    pvBlocks: {
      type: "array",
      items: {
        type: "object",
        properties: { ...item, kWp: { type: "number", exclusiveMinimum: 0 }, acKw: { type: "number", exclusiveMinimum: 0 }, yieldFactor: { type: "number", minimum: 0, maximum: 1.2 } },
        required: ["nodeId", "name", "kWp", "acKw"],
      },
    },
    turbines: {
      type: "array",
      items: {
        type: "object",
        properties: {
          ...item,
          model: { type: "string" },
          yieldFactor: { type: "number", minimum: 0, maximum: 1.2 },
          ratedKw: { type: "number", exclusiveMinimum: 0 },
          cutInMs: { type: "number", minimum: 0 },
          ratedMs: { type: "number", exclusiveMinimum: 0 },
          cutOutMs: { type: "number", exclusiveMinimum: 0 },
          ratedRpm: { type: "number", exclusiveMinimum: 0 },
          hubHeightM: { type: "number", exclusiveMinimum: 0 },
        },
        required: ["nodeId", "name", "ratedKw", "cutInMs", "ratedMs", "cutOutMs", "ratedRpm", "hubHeightM"],
      },
    },
    batteries: {
      type: "array",
      items: {
        type: "object",
        properties: {
          ...item,
          capacityKwh: { type: "number", exclusiveMinimum: 0 },
          maxChargeKw: { type: "number", exclusiveMinimum: 0 },
          maxDischargeKw: { type: "number", exclusiveMinimum: 0 },
          nominalV: { type: "number", exclusiveMinimum: 0 },
          // its own upper bound (never over the plant's) and its part of the array's power (1 - as an equal unit)
          socMaxPct: { type: "number", minimum: 50, maximum: 100 },
          loadShare: { type: "number", minimum: 0.5, maximum: 1.5 },
          // the monitor: the maker's cycles to the end of life (6000), the ones made before it began to count
          ratedCycles: { type: "number", minimum: 100, maximum: 50000 },
          cyclesBefore: { type: "number", minimum: 0, maximum: 50000 },
          // a simulated unit's own: what it really stores against its nameplate, its one-way efficiency
          capacityFactor: { type: "number", minimum: 0.5, maximum: 1.2 },
          efficiency: { type: "number", minimum: 0.7, maximum: 1 },
        },
        required: ["nodeId", "name", "capacityKwh", "maxChargeKw", "maxDischargeKw"],
      },
    },
    consumer: {
      type: "object",
      properties: {
        ...item,
        profile: {
          type: "object",
          properties: {
            baseKw: { type: "number", minimum: 0 },
            weekdayPeakKw: { type: "number", minimum: 0 },
            weekendPeakKw: { type: "number", minimum: 0 },
            workFrom: { type: "string", pattern: "^([01]\\d|2[0-3]):[0-5]\\d$" },
            workTo: { type: "string", pattern: "^([01]\\d|2[0-3]):[0-5]\\d$" },
          },
          required: ["baseKw", "weekdayPeakKw", "weekendPeakKw", "workFrom", "workTo"],
        },
        subMeters: {
          type: "array",
          maxItems: 100,
          description: "the rooms' / areas' electricity meters (power-meter nodes): a simulated one gets `share` of the profile's consumption (withLoads - plus the loadProcessIds' electricity: true - all of them, or a list of process ids); `of` - a main meter (a building's) summing other sub-meters (their node ids) on top",
          items: {
            type: "object",
            properties: {
              ...item,
              share: { type: "number", minimum: 0, maximum: 1 },
              withLoads: { oneOf: [{ type: "boolean" }, { type: "array", items: { type: "integer" }, maxItems: 20 }] },
              of: { type: "array", items: { type: "integer" }, maxItems: 100 },
            },
            required: ["nodeId", "name"],
          },
        },
      },
      required: ["nodeId", "name", "profile"],
    },
    strategy: {
      type: "object",
      properties: {
        mode: { enum: ["auto", "manual", "island"] },
        socMinPct: { type: "number", minimum: 0, maximum: 50 },
        socMaxPct: { type: "number", minimum: 50, maximum: 100 },
        reservePct: { type: "number", minimum: 0, maximum: 100 },
        exportAllowed: { type: "boolean" },
        gridChargeAllowed: { type: "boolean" },
        manualBatteryKw: { type: "number" },
        batteryUse: { enum: [...BATTERY_USES], description: "how the battery units share the work: balanced (by their energy), evenWear (the less worn more), spareWeak (the stronger more), weakFirst (the weaker more - before a planned replacement)" },
      },
      additionalProperties: false,
    },
    ledgerProcessId: { type: "integer", description: "the energy-ledger whose plan Auto follows" },
    reverts: {
      type: "array",
      maxItems: 20,
      description: "Temporary changes to undo by the process itself (the operator's \"For\"): at (ms) - the values to put back (ops; null - the default) - whether to re-plan, why",
      items: {
        type: "object",
        required: ["at", "ops"],
        properties: { at: { type: "number" }, ops: { type: "object" }, replan: { type: "boolean" }, reason: { type: "string", maxLength: 300 } },
        additionalProperties: false,
      },
    },
    alerts: {
      type: "object",
      description: "The critical states the scene shows red: the import / the consumption over the plan's by overPlanPct (30) and overPlanMinKw (20); a unit over its rating by overRatedPct (2)",
      properties: {
        overPlanPct: { type: "number", minimum: 0, maximum: 500 },
        overPlanMinKw: { type: "number", minimum: 0 },
        overRatedPct: { type: "number", minimum: 0, maximum: 100 },
      },
      additionalProperties: false,
    },
    health: {
      type: "object",
      description: "The batteries' monitor: worn out at endOfLifePct (70) of the nameplate capacity; warned - capacityGapPct (10) / efficiencyGapPct (4) points under the other units' median, maxTemperatureC (45)",
      properties: {
        endOfLifePct: { type: "number", minimum: 40, maximum: 90 },
        capacityGapPct: { type: "number", minimum: 1, maximum: 50 },
        efficiencyGapPct: { type: "number", minimum: 1, maximum: 50 },
        maxTemperatureC: { type: "number", minimum: 20, maximum: 80 },
      },
      additionalProperties: false,
    },
    selfSufficiencyLevels: {
      type: "object",
      description: "the Ledger block's self-sufficiency today coloured: green from `good` (60) %, yellow from `fair` (30) %, red under it",
      properties: { good: { type: "number", minimum: 0, maximum: 100 }, fair: { type: "number", minimum: 0, maximum: 100 } },
      additionalProperties: false,
    },
    loadProcessIds: { type: "array", maxItems: 20, items: { type: "integer" }, description: "processes whose electricity (metrics electricKw) is part of the site's consumption - e.g. heating-control" },
    disabled: { type: "array", items: { type: "integer" } },
    simulation: {
      type: "object",
      properties: {
        intervalSeconds: { type: "integer", minimum: 5, maximum: 3600 },
        pvLosses: { type: "object", description: "a simulated fault the forecast doesn't know: PV block nodeId -> the share it really gives", additionalProperties: { type: "number", minimum: 0, maximum: 1 } },
      },
      additionalProperties: false,
    },
  },
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a Library package is loaded at run time by the api and imports nothing from it
export default async function energyFieldApi(app: any, ctx: any): Promise<void> {
  const { pool, registerConfigSchema, registerAiTool, processMetrics } = ctx;
  registerConfigSchema?.("energy-field", CONFIG_SCHEMA);

  // the batteries' counters for their whole life (the monitor, health.ts) - the process's own, read once at its start
  app.get("/energy-field/:processId/battery-health", { config: { permission: "service" } }, async (request: any) => {
    const { rows } = await pool.query("SELECT node_id, counters, updated_at FROM battery_health WHERE process_id = $1", [Number(request.params.processId)]);
    return rows.map((x: any) => ({ nodeId: x.node_id, counters: x.counters, at: x.updated_at.getTime() }));
  });
  app.put("/energy-field/:processId/battery-health", { config: { permission: "service" } }, async (request: any) => {
    const units = (Array.isArray(request.body) ? request.body : []).filter((x: any) => Number.isInteger(x?.nodeId) && x.counters);
    await pool.query(
      `INSERT INTO battery_health (process_id, node_id, counters)
       SELECT $1, x."nodeId", x.counters FROM jsonb_to_recordset($2::jsonb) AS x("nodeId" integer, counters jsonb)
       ON CONFLICT (process_id, node_id) DO UPDATE SET counters = EXCLUDED.counters, updated_at = now()`,
      [Number(request.params.processId), JSON.stringify(units)],
    );
    return { ok: true, units: units.length };
  });

  registerAiTool?.({
    processKind: "energy-field",
    name: "energy.field",
    description:
      "The energy field now (an energy-field process): the mode (auto / manual / island) and its current decision, the totals (PV, wind, consumption, battery + discharge / - charge, grid + import / - export, curtailed, the array's SoC), the price now and its rank in the day ahead, the weather it runs on, the groups (each a set of units: its PV blocks' and turbines' count and generation - a group is not a block), every PV block / turbine / battery (power, state, SoC; a battery's health - full cycles made and rated, measured capacity and round-trip efficiency in % of the nameplate, null while still measuring, years left to the end of life at the present use, temperature, issues), how the battery units share the work (strategy.batteryUse), today's energy (PV, wind, consumption, charge / discharge, import / export, curtailed, self-sufficiency %). Changes go through the process's commands (setMode, setManualPower, setExport, setReserve, setBatteryUse {use: balanced | evenWear | spareWeak | weakFirst}, setEnabled) - propose them with the control tool.",
    input: {
      type: "object",
      properties: {
        processId: { type: "integer", description: "the energy-field process; default - the instance's own, else the only one" },
        items: { type: "boolean", default: false, description: "include every block / turbine / battery" },
      },
      additionalProperties: false,
    },
    async run(input: Record<string, unknown>, toolCtx: { instance: { processId: number | null } }) {
      let processId = typeof input.processId === "number" ? input.processId : toolCtx.instance.processId;
      if (processId === null) {
        const { rows } = await pool.query("SELECT id, name FROM processes WHERE kind = 'energy-field' ORDER BY id");
        if (rows.length !== 1)
          throw new Error(`processId is required - an energy-field process: ${rows.map((r) => `${r.id} ${r.name}`).join(", ") || "none"}`);
        processId = rows[0].id as number;
      }
      const { rows } = await pool.query("SELECT id, name FROM processes WHERE id = $1 AND kind = 'energy-field'", [processId]);
      if (!rows[0]) throw new Error("energy-field process not found");
      const m = ((await processMetrics?.(processId)) ?? {}) as Record<string, any>;
      if (!m.totals) return { name: rows[0].name, note: "no state yet - the process hasn't run" };
      const { values: _values, healthCounters: _counters, hottest: _hottest, pv, wind, batteries, ...rest } = m;
      return input.items ? { name: rows[0].name, ...rest, pv, wind, batteries } : { name: rows[0].name, ...rest, batteries };
    },
  });
}
