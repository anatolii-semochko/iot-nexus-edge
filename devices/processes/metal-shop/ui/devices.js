// The zones' devices (iot AGENTS_TO_DO.md 2026-11-28, stage 2 - the user: each device's state and charts in its
// room's popup; "hybrid" - a strip of the room's devices under its picture, a device's panel in place of the
// room's readings): per zone its devices from the live metrics - each keyed by its picture's hot spot (the render's
// `items` kind: its outline on the picture, its thumbnail cut from it), its state, its main figure, its readings
// and its charts (`source` - the live process whose series the chart keys are).

const C = {
  a: 'var(--cui-primary)',
  b: 'var(--cui-success)',
  c: 'var(--cui-warning)',
  d: 'var(--cui-danger)',
  grey: 'var(--cui-secondary-color)',
}

const r1 = (x) => Math.round(x * 10) / 10

// the machines' states (machining) -> the strip's dot
const MACHINE_DOT = {
  run: 'run',
  setup: 'warn',
  wait: 'warn',
  load: 'warn',
  idle: 'idle',
  off: 'off',
  alarm: 'stop',
}

const lineDevices = (live) => {
  const m = live.line?.m
  if (!m) return []
  const out = (m.baths ?? []).map((b) => ({
    kind: `bath:${b.name}`,
    name: b.name,
    source: 'line',
    state: b.heating || b.cooling ? 'run' : 'idle',
    main: `${b.tempC.toFixed(1)} °C`,
    stats: [
      ['Temperature', b.tempC, '°C'],
      ['Set', b.setC ?? '-', b.setC === null ? '' : '°C'],
      ['Level', Math.round(b.levelPct), '%'],
      ['Heat', b.heating ? 'heating' : b.cooling ? 'cooling' : 'off', ''],
      ['Bar', b.barId ?? '-', ''],
    ],
    charts: [
      {
        title: 'Temperature, °C',
        unit: '°C',
        lines: [['temperature', `line.bath.${b.nodeId}.tempC`, C.d]],
      },
      {
        title: 'Level, %',
        unit: '%',
        lines: [['level', `line.bath.${b.nodeId}.levelPct`, C.a]],
      },
      {
        title: 'Heating (1) / cooling (-1)',
        unit: '',
        lines: [['heat', `line.bath.${b.nodeId}.heat`, C.c]],
      },
    ],
  }))
  const h = m.hoist
  if (h)
    out.push({
      kind: 'hoist',
      name: 'Hoist',
      source: 'line',
      state: h.state === 'idle' ? 'idle' : 'run',
      main: h.carrying ?? h.state,
      stats: [
        ['State', h.state, ''],
        ['Carrying', h.carrying ?? '-', ''],
        ['Position', Math.round(h.posMm), 'mm'],
      ],
      charts: [
        {
          title: 'The line, kW',
          unit: 'kW',
          lines: [['power', 'line.powerKw', C.c]],
        },
      ],
    })
  const o = live.oven?.m
  if (o)
    out.push({
      kind: 'oven',
      name: 'Drying oven',
      source: 'oven',
      state: o.heating ? 'run' : (o.drying?.length ?? 0) > 0 ? 'run' : 'idle',
      main: `${o.tempC.toFixed(1)} °C`,
      stats: [
        ['Temperature', o.tempC, '°C'],
        ['Set', o.setC, '°C'],
        ['Drying', `${o.drying?.length ?? 0} / ${o.capacity ?? '-'}`, ''],
        ['Door', o.door, ''],
        ['Power', o.powerKw, 'kW'],
      ],
      charts: [
        {
          title: 'Temperature, °C',
          unit: '°C',
          lines: [['temperature', 'oven.tempC', C.d]],
        },
        {
          title: 'Electricity, kW',
          unit: 'kW',
          lines: [['power', 'oven.powerKw', C.c]],
        },
      ],
    })
  return out
}

const cncDevices = (live) => {
  const m = live.machining?.m
  if (!m) return []
  return (m.machines ?? []).map((x, k) => ({
    kind: `cnc${k + 1}`,
    name: x.name,
    source: 'machining',
    state: MACHINE_DOT[x.state] ?? 'idle',
    main: x.state,
    stats: [
      ['State', x.state, ''],
      ['Program', x.program ?? '-', ''],
      ['Parts today', x.parts, 'pcs'],
      ['Blanks', x.blanks, 'pcs'],
      ['Tool', x.toolLeftMin, 'min'],
      ['Power', x.powerKw, 'kW'],
      ['OEE today', x.oeePct, '%'],
    ],
    charts: [
      {
        title: 'Electricity, kW',
        unit: 'kW',
        lines: [['power', `mach.m${k}.powerKw`, C.c]],
      },
      {
        title: 'State (4 cycle, 3 setup, 2 waits, 1 idle, 0 off, -1 alarm, -2 stop)',
        unit: '',
        lines: [['state', `mach.m${k}.state`, C.a]],
      },
    ],
  }))
}

const blanksDevices = (live) => {
  const m = live.machining?.m
  if (!m?.saw) return []
  return [
    {
      kind: 'saw',
      name: 'Band saw',
      source: 'machining',
      state: m.saw.cutting ? 'run' : 'idle',
      main: m.saw.cutting ? 'cutting' : 'idle',
      stats: [
        ['State', m.saw.cutting ? 'cutting' : 'idle', ''],
        ['Cuts today', m.saw.cuts, ''],
        ['Power', m.saw.powerKw, 'kW'],
      ],
      charts: [
        {
          title: 'Machining, kW',
          unit: 'kW',
          lines: [['power', 'mach.powerKw', C.c]],
        },
      ],
    },
  ]
}

const utilitiesDevices = (live) => {
  const m = live.utilities?.m
  const out = []
  if (m) {
    out.push({
      kind: 'compressor',
      name: 'Compressor',
      source: 'utilities',
      state:
        m.compressor.state === 'off' ? 'off' : m.compressor.state === 'loaded' ? 'run' : 'idle',
      main: `${m.compressor.bar.toFixed(1)} bar`,
      stats: [
        ['Pressure', m.compressor.bar, 'bar'],
        ['State', m.compressor.state, ''],
        ['Demand', m.compressor.demandM3Min, 'm³/min'],
        ['Power', m.compressor.powerKw, 'kW'],
        ['Energy today', m.today?.compressorKwh, 'kWh'],
      ],
      charts: [
        {
          title: 'Compressed air, bar',
          unit: 'bar',
          lines: [['air', 'util.airBar', C.a]],
        },
      ],
    })
    out.push({
      kind: 'chiller',
      name: 'Chiller',
      source: 'utilities',
      state: m.chiller.running ? 'run' : 'idle',
      main: `${m.chiller.supplyC.toFixed(1)} °C`,
      stats: [
        ['Supply', m.chiller.supplyC, '°C'],
        ['Return', m.chiller.returnC, '°C'],
        ['Heat load', m.chiller.loadKw, 'kW'],
        ['Power', m.chiller.powerKw, 'kW'],
        ['Energy today', m.today?.chillerKwh, 'kWh'],
      ],
      charts: [
        {
          title: 'Chiller, kW',
          unit: 'kW',
          lines: [['power', 'util.chillerKw', C.c]],
        },
      ],
    })
    out.push({
      kind: 'di-water',
      name: 'DI water',
      source: 'utilities',
      state: m.di.regenLeftMin > 0 ? 'warn' : 'run',
      main: `${m.di.uScm.toFixed(1)} µS/cm`,
      stats: [
        ['Conductivity', m.di.uScm, 'µS/cm'],
        ['Limit', m.di.limit, 'µS/cm'],
        ['Column', m.di.column, ''],
        [
          'Regeneration',
          m.di.regenLeftMin > 0 ? m.di.regenLeftMin : '-',
          m.di.regenLeftMin > 0 ? 'min' : '',
        ],
        ['Today', m.today?.diM3, 'm³'],
      ],
      charts: [],
    })
  }
  const rect = live.line?.m?.rectifier
  if (rect)
    out.push({
      kind: 'rectifier',
      name: 'Rectifier',
      source: 'line',
      state: rect.on ? 'run' : 'idle',
      main: `${Math.round(rect.currentA)} A`,
      stats: [
        ['Current', rect.currentA, 'A'],
        ['Voltage', rect.voltageV, 'V'],
        ['Current density', rect.densityAdm2, 'A/dm²'],
      ],
      charts: [
        {
          title: 'Current, A',
          unit: 'A',
          lines: [['current', 'line.rectifierA', C.c]],
        },
        {
          title: 'Voltage, V',
          unit: 'V',
          lines: [['voltage', 'line.rectifierV', C.a]],
        },
      ],
    })
  return out
}

const TANK_DOT = { ok: 'run', reorder: 'warn', critical: 'stop' }

const chemDevices = (live) => {
  const m = live.chem?.m
  if (!m) return []
  const w = m.wastewater
  return [
    ...(m.tanks ?? []).map((t) => ({
      kind: `tank:${t.key}`,
      name: t.name,
      source: 'chem',
      state: TANK_DOT[t.state] ?? 'idle',
      main: `${Math.round(t.levelPct)} %`,
      stats: [
        ['Level', Math.round(t.levelPct), '%'],
        ['Volume', Math.round(t.levelL), 'l'],
        ['Lasts', t.daysLeft === null ? '-' : r1(t.daysLeft), t.daysLeft === null ? '' : 'd'],
        ['Dosing', t.dosing ? 'dosing' : '-', ''],
      ],
      charts: [
        {
          title: 'Level, %',
          unit: '%',
          lines: [['level', `chem.tank.${t.key}.pct`, C.a]],
        },
      ],
    })),
    {
      kind: 'collection',
      name: 'Collection tank',
      source: 'chem',
      state: w.pump ? 'run' : 'idle',
      main: `${Math.round(w.collectionPct)} %`,
      stats: [
        ['Level', Math.round(w.collectionPct), '%'],
        ['Pump', w.pump ? 'pumping' : 'off', ''],
      ],
      charts: [
        {
          title: 'Level, %',
          unit: '%',
          lines: [['level', 'chem.collectionPct', C.a]],
        },
      ],
    },
    {
      kind: 'neutralization',
      name: 'Neutralization',
      source: 'chem',
      state: w.naoh || w.acid ? 'run' : 'idle',
      main: `pH ${w.ph.toFixed(2)}`,
      stats: [
        ['pH', w.ph, ''],
        ['Dosing', w.naoh ? 'NaOH' : w.acid ? 'acid' : '-', ''],
        ['Discharge', w.dischargeLMin, 'l/min'],
      ],
      charts: [
        {
          title: 'Wastewater, pH',
          unit: 'pH',
          lines: [['pH', 'chem.wastewaterPh', C.b]],
        },
      ],
    },
    {
      kind: 'settler',
      name: 'Settler',
      source: 'chem',
      state: 'idle',
      main: `${Math.round(w.sludgePct)} %`,
      stats: [['Sludge', Math.round(w.sludgePct), '%']],
      charts: [],
    },
    {
      kind: 'press',
      name: 'Filter press',
      source: 'chem',
      state: w.press ? 'run' : 'idle',
      main: `${w.dpBar.toFixed(2)} bar`,
      stats: [
        ['Pressure drop', w.dpBar, 'bar'],
        ['State', w.press ? 'pressing' : 'idle', ''],
        ['Press cycles', m.today?.pressCycles, ''],
      ],
      charts: [],
    },
  ]
}

const qcDevices = (live) => {
  const m = live.qc?.m
  if (!m) return []
  return [
    {
      kind: 'qc',
      name: 'Coating gauge',
      source: 'qc',
      state: m.current ? 'run' : 'idle',
      main: `${m.today?.passed ?? 0} / ${m.today?.rejectsPct ?? 0} %`,
      stats: [
        ['Passed today', m.today?.passed ?? 0, 'pcs'],
        ['Rejected today', m.today?.rejected ?? 0, 'pcs'],
        ['Rejects', m.today?.rejectsPct ?? 0, '%'],
        ['Packs', m.packs?.packs ?? 0, ''],
      ],
      charts: [
        {
          title: 'Passed today',
          unit: 'pcs',
          lines: [['passed', 'qc.passed', C.b]],
        },
        {
          title: 'Rejects, %',
          unit: '%',
          lines: [['rejects', 'qc.rejectsPct', C.d]],
        },
      ],
    },
  ]
}

const warehouseDevices = (live) => {
  const m = live.machining?.m
  const q = live.qc?.m
  const out = []
  if (m?.stock) {
    const low = m.stock.some((s) => s.stockM < s.minM)
    out.push({
      kind: 'stock',
      name: 'Bar stock',
      source: 'machining',
      state: low ? 'warn' : 'run',
      main: `${Math.round(m.stock.reduce((a, s) => a + s.stockM, 0))} m`,
      stats: m.stock.map((s) => [s.name, r1(s.stockM), 'm']),
      charts: [],
    })
  }
  if (q?.store)
    out.push({
      kind: 'pallets',
      name: 'Pallets',
      source: 'qc',
      state: 'run',
      main: `${q.store.packs}`,
      stats: [
        ['Packs', q.store.packs, ''],
        ['Parts', q.store.parts, 'pcs'],
        ['Shipped', q.store.shipped, ''],
      ],
      charts: [],
    })
  return out
}

const BY_ZONE = {
  line: lineDevices,
  cnc: cncDevices,
  blanks: blanksDevices,
  utilities: utilitiesDevices,
  chem: chemDevices,
  qc: qcDevices,
  warehouse: warehouseDevices,
}

/** The zone's devices (`key` - the zone's, `live` - the shop's processes): [] - none known. */
export const zoneDevices = (key, live) => (BY_ZONE[key] ? BY_ZONE[key](live) : [])
