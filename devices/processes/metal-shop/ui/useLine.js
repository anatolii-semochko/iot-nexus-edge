import { useEffect, useState } from 'react'
import { api, request } from 'src/api/client'
import { useProcessesLiveState } from 'src/api/useLiveProcess'

// The shop's live processes for its panel (steps 3-4, iot AGENTS_TO_DO.md 2026-11-18): the first
// `anodizing-line` and `drying-oven` processes the person sees, their metrics (live over the processes'
// stream). Each null - none yet (the panel keeps its mockup figures for that zone).

const KINDS = {
  line: ['anodizing-line', (m) => m?.baths],
  oven: ['drying-oven', (m) => m?.tempC !== undefined],
  qc: ['quality-control', (m) => m?.today?.passed !== undefined],
  utilities: ['shop-utilities', (m) => m?.compressor !== undefined],
  machining: ['machining', (m) => Array.isArray(m?.machines)],
  chem: ['chem-wastewater', (m) => Array.isArray(m?.tanks) && m?.wastewater !== undefined],
  shop: ['metal-shop', (m) => Array.isArray(m?.flow)],
}

export const useShopProcesses = () => {
  const [list, setList] = useState(null)
  const live = useProcessesLiveState()
  useEffect(() => {
    let cancelled = false
    api
      .listProcesses()
      .then((l) => !cancelled && setList(l))
      .catch(() => !cancelled && setList([]))
    return () => {
      cancelled = true
    }
  }, [])
  return Object.fromEntries(
    Object.entries(KINDS).map(([key, [kind, ready]]) => {
      const process = list?.find((p) => p.kind === kind)
      const m = process ? (live[process.id]?.metrics ?? process.metrics ?? null) : null
      return [key, process && ready(m) ? { process, m } : null]
    }),
  )
}

/** Today's points of the process's series (`keys` - the value keys) and whether they are the ones asked for
 * (`ready` - loaded for these keys: a panel switching its charts keeps the old ones till then). */
export const useSeriesLoad = (processId, keys, now) => {
  const [state, setState] = useState({ id: null, series: {} })
  const joined = keys.join(',')
  const id = processId && joined ? `${processId}|${joined}` : null
  useEffect(() => {
    if (!processId || !joined) return undefined
    let cancelled = false
    const start = new Date(now)
    start.setHours(0, 0, 0, 0)
    const full = joined.split(',').map((k) => `process:${processId}:${k}`)
    request(
      `/series/data?keys=${encodeURIComponent(full.join(','))}&from=${start.getTime()}&to=${now}&points=288`,
    )
      .then((d) => {
        if (cancelled) return
        setState({
          id: `${processId}|${joined}`,
          series: Object.fromEntries(
            joined.split(',').map((k, i) => [k, d.series?.[full[i]] ?? []]),
          ),
        })
      })
      .catch(() => !cancelled && setState({ id: `${processId}|${joined}`, series: {} }))
    return () => {
      cancelled = true
    }
  }, [processId, joined, now])
  return { series: state.series, ready: id === null || state.id === id }
}

/** Today's points of the process's series (`keys` - the value keys). */
export const useLineSeries = (processId, keys, now) => useSeriesLoad(processId, keys, now).series

/** The bar's step as "3 / 8" (a bar loaded, not yet in a bath - 0). */
export const barStep = (b) => `${Math.max(0, b.step + 1)} / ${b.steps}`

/** The zone card's lines and state from the line's metrics - the line and the oven, one zone (2026-11-28): `oven` -
 * the oven's metrics, `ovenCfg` - its config (its band). */
export const lineZone = (m, tr, oven, ovenCfg) => {
  const anodize = m.baths.find((b) => b.role === 'anodize')
  const h = m.hoist ?? {}
  const carried = m.bars?.find((b) => b.carried)
  const station = h.to ?? h.from
  const target =
    station === 0
      ? tr('load')
      : station === m.baths.length + 1
        ? tr('unload')
        : (m.baths[station - 1]?.name ?? '-')
  const hoist =
    h.state === 'idle'
      ? tr('waiting')
      : carried
        ? `${tr(target)} - ${carried.id}`
        : `${tr('to')} ${tr(target)}`
  const r = m.rectifier ?? {}
  const tol = ovenCfg?.oven?.tolC ?? 4
  return {
    key: 'line',
    state: 'run',
    // the plan's gauges: the oven's temperature in its band (the baths' - on their fronts, BathFronts.jsx)
    gauges: oven
      ? [
          {
            name: tr('Oven'),
            value: oven.tempC,
            min: 0,
            max: Math.max(120, Math.ceil((oven.setC * 1.4) / 10) * 10),
            lo: oven.setC - tol,
            hi: oven.setC + tol,
            unit: '°C',
          },
        ]
      : [],
    lines: [
      ['Hoist', hoist],
      [
        'Anodize',
        anodize ? `${anodize.tempC.toFixed(1)} °C - ${(r.densityAdm2 ?? 0).toFixed(1)} A/dm²` : '-',
      ],
      ['Rectifier', r.on ? `${r.voltageV.toFixed(1)} V - ${r.currentA} A` : tr('off')],
      ['Bars today', `${m.today?.bars ?? 0} - ${m.today?.parts ?? 0} ${tr('parts')}`],
      ...(oven
        ? [
            ['Oven', `${oven.tempC.toFixed(1)} °C${oven.heating ? ' ▲' : ''}`],
            ['Dried today', String(oven.today?.batches ?? 0)],
          ]
        : []),
    ],
  }
}

/** QC and packing's zone card from its metrics. */
export const qcZone = (m, tr) => ({
  key: 'qc',
  state: m.results?.at(-1)?.verdict === 'check' ? 'warn' : 'run',
  // the packing room (the user, 2026-11-26): the dried parts on the shelf over it, the packs on the pallets - their
  // count and their parts under it (no packing's timer - a person packs)
  gauges: m.packer
    ? [
        {
          name: tr('Parts'),
          value: (m.shelf?.length ?? 0) * (m.spec?.partsPerBar ?? 0),
          min: 0,
          max: 6 * (m.spec?.partsPerBar || 1),
          unit: tr('pcs'),
          state: 'ok',
        },
        {
          name: tr('Packs'),
          value: m.packs?.packs ?? 0,
          min: 0,
          max: 2 * (m.spec?.carryPacks || 4),
          unit: `${m.packs?.parts ?? 0} ${tr('pcs')}`,
          state: 'ok',
        },
      ]
    : [],
  lines: [
    [
      'In QC',
      m.current
        ? m.current.reading != null
          ? `${m.current.id} - ${m.current.reading} µm`
          : m.current.id
        : tr('waiting'),
    ],
    // short - a card's value never wraps (the user, 2026-11-19)
    ['Passed / rejected', `${m.today.passed} / ${m.today.rejected}`],
    ['Pallets packed', String(m.today.pallets)],
    [`${tr('Pallet')} ${m.today.pallets + 1}`, `${m.pallets?.filling ?? 0} / ${m.spec?.perPallet}`],
  ],
})

/** The utilities' zone card from their metrics. */
export const utilitiesZone = (m, tr) => ({
  key: 'utilities',
  state: m.di.uScm > m.di.limit ? 'warn' : 'run',
  // the air in the compressor's band, the chiller's supply near its set point
  gauges: [
    {
      name: tr('Air'),
      value: m.compressor.bar,
      min: 0,
      max: 10,
      lo: m.compressor.loadBar,
      hi: m.compressor.unloadBar,
      unit: 'bar',
      digits: 1,
    },
    {
      name: tr('Chiller'),
      value: m.chiller.supplyC,
      min: 0,
      max: 20,
      lo: m.chiller.setC != null ? m.chiller.setC - 3 : undefined,
      hi: m.chiller.setC != null ? m.chiller.setC + 3 : undefined,
      unit: '°C',
    },
  ],
  lines: [
    [
      'Compressed air',
      `${m.compressor.bar.toFixed(1)} bar - ${m.compressor.powerKw.toFixed(1)} kW`,
    ],
    ['Chiller', `${m.chiller.supplyC.toFixed(1)} °C - ${m.chiller.loadKw.toFixed(0)} kW`],
    ['DI water', `${m.di.uScm.toFixed(1)} µS/cm`],
  ],
})

/** The days a tank lasts - over a year as "> 365 d" (the first days' estimate runs far). */
export const daysText = (days, tr) =>
  days > 365 ? `> 365 ${tr('d')}` : `${Math.round(days)} ${tr('d')}`

/** The chemistry and wastewater zone's card from its metrics: the lowest tank, the dosing, the wastewater. */
export const chemZone = (m, tr) => {
  const low = [...m.tanks].sort((a, b) => a.levelPct - b.levelPct)[0]
  const w = m.wastewater
  const phOut = w.ph < w.discharge.minPh || w.ph > w.discharge.maxPh
  const dosing = m.dosing.filter((d) => d.pump).map((d) => tr(d.bath))
  return {
    key: 'chem',
    // the lowest concentrate's tank, the wastewater's collection tank
    gauges: [
      low && {
        name: tr('Chemicals'),
        value: low.levelPct,
        min: 0,
        max: 100,
        state: low.state === 'critical' ? 'alarm' : low.state !== 'ok' ? 'warn' : 'ok',
        unit: '%',
      },
      {
        name: tr('Wastewater'),
        value: w.collectionPct,
        min: 0,
        max: 100,
        hi: w.highPct,
        unit: '%',
      },
    ].filter(Boolean),
    state: m.tanks.some((t) => t.state === 'critical')
      ? 'stop'
      : m.tanks.some((t) => t.state !== 'ok') || phOut || w.collectionPct > w.highPct
        ? 'warn'
        : 'run',
    lines: [
      low && [
        tr(low.name),
        `${Math.round(low.levelPct)} %${low.daysLeft !== null ? ` - ${daysText(low.daysLeft, tr)}` : ''}`,
      ],
      // one bath by its name, more - their count (a card's value never wraps)
      ['Dosing', dosing.length > 1 ? `${dosing.length} ${tr('baths')}` : (dosing[0] ?? tr('none'))],
      ['Collection tank', `${Math.round(w.collectionPct)} %${w.pump ? ` - ${tr('pumping')}` : ''}`],
      ['Discharge', `pH ${w.ph.toFixed(1)}${w.press ? ` - ${tr('press running')}` : ''}`],
    ].filter(Boolean),
  }
}

// wait / load - the operator awaited / at it (2026-11-26, the machines wait for him)
const STATE_OF = {
  run: 'run',
  setup: 'warn',
  idle: 'warn',
  alarm: 'stop',
  off: 'stop',
  wait: 'warn',
  load: 'warn',
}
const MACHINE_STATE = {
  run: 'running',
  setup: 'setup',
  idle: 'waiting',
  alarm: 'tool change',
  off: 'off',
  wait: 'waiting for the operator',
  load: 'operator at it',
}

/** A machine's line: "running - 14 / 40", "setup - 12 min". */
export const machineLine = (x, tr) =>
  x.stopped
    ? tr('alarm stop')
    : x.state === 'run'
      ? `${tr('running')} - ${x.done} / ${x.qty}`
      : x.state === 'setup'
        ? `${tr('setup')} - ${Math.ceil(x.setupLeftMin)} ${tr('min')}`
        : tr(MACHINE_STATE[x.state])

/** The bars' scales (2026-11-27 - the gauges and the plan's racks fill the same): the warehouse's stock - the
 * materials' minimums and a delivery over each (`lotM`; without it - twice the minimums), the saw's rack - each
 * material's packer's trip over his minimum there (QC's `spec`; without it - its own metres to the next 12 m). */
export const barScales = (m, qc) => {
  const total = m.stock.reduce((a, s) => a + s.stockM, 0)
  const min = m.stock.reduce((a, s) => a + s.minM, 0)
  const lots = m.stock.every((s) => s.lotM > 0)
    ? m.stock.reduce((a, s) => a + s.minM + s.lotM, 0)
    : 2 * min
  const saw = (m.sawStock ?? []).reduce((a, x) => a + x.stockM, 0)
  const trip =
    qc?.spec?.tripM > 0 ? (qc.spec.tripM + (qc.spec.rackMinM ?? 0)) * (m.sawStock?.length ?? 0) : 0
  return {
    total,
    stockMax: Math.max(lots, total),
    saw,
    sawMax: Math.max(trip || Math.max(24, Math.ceil(saw / 12) * 12), saw),
  }
}

/** The blanks' zone card from the machining's metrics (`qc` - QC's, may be missing). */
export const blanksZone = (m, tr, qc) => {
  const low = m.stock.filter((s) => s.stockM < s.minM)
  // the blanks waiting in the CNC's tray against its machines' buffers (the conveyor plan, 2026-11-23 - the bar
  // stock's gauge went to the warehouse)
  const blanks = m.machines.reduce((a, x) => a + (x.blanks ?? 0), 0)
  const buffer = (m.saw.bufferMax ?? 0) * m.machines.length
  return {
    key: 'blanks',
    state: low.length ? 'warn' : 'run',
    gauges: [
      ...(buffer
        ? [
            {
              name: tr('Blanks'),
              value: blanks,
              min: 0,
              max: buffer,
              lo: buffer / 4,
              unit: tr('pcs'),
            },
          ]
        : []),
      // the bars at the saw (a manned saw's rack - the packer brings them; the user, 2026-11-26)
      ...(m.sawStock
        ? [
            {
              name: tr('Bars'),
              value: barScales(m, qc).saw,
              min: 0,
              max: barScales(m, qc).sawMax,
              unit: 'm',
              state: 'ok',
            },
          ]
        : []),
    ],
    lines: [
      [
        'Saw',
        m.saw.cutting
          ? `${tr('cutting')} - ${tr(m.saw.cutting)}`
          : tr(m.onShift ? 'waiting' : 'off'),
      ],
      ...(low.length
        ? low.map((s) => [s.name, `${s.stockM.toFixed(1)} / ${s.minM} m`])
        : [['Stock in metres', `${Math.round(m.stock.reduce((a, s) => a + s.stockM, 0))} m`]]),
      ['Cuts today', String(m.saw.cuts)],
    ],
  }
}

/** The warehouse's zone card (the conveyor plan, 2026-11-23): the bar stock (the machining's) and the packed
 * pallets (QC's) - `qc` may be missing. */
export const warehouseZone = (m, qc, tr) => {
  const low = m.stock.filter((s) => s.stockM < s.minM)
  const total = m.stock.reduce((a, s) => a + s.stockM, 0)
  return {
    key: 'warehouse',
    state: low.length ? 'warn' : 'run',
    // the packs stored (QC's, the user 2026-11-26 - in the bar stock's gauge's place), the bar stock's metres against
    // its scale (barScales) - yellow while any one is under its own
    gauges: [
      ...(qc?.store
        ? [
            {
              name: tr('Packs'),
              value: qc.store.packs,
              min: 0,
              max: 32,
              unit: `${qc.store.parts} ${tr('pcs')}`,
              state: 'ok',
            },
          ]
        : []),
      {
        name: tr('Bar stock'),
        value: total,
        min: 0,
        max: barScales(m, qc).stockMax,
        state: low.length ? 'warn' : 'ok',
        unit: 'm',
      },
    ],
    lines: [
      ['Stock in metres', `${Math.round(total)} m`],
      ...low.map((s) => [s.name, `${s.stockM.toFixed(1)} / ${s.minM} m`]),
      ...(qc ? [['Pallets packed', String(qc.today.pallets)]] : []),
    ],
  }
}

/** The CNC zone's card from the machining's metrics. */
export const cncZone = (m, tr) => ({
  key: 'cnc',
  gauges: [
    // the finished parts' tray (2026-11-24): two bars' parts its scale (the line's own default without `perBar`)
    ...(m.tray
      ? [
          {
            name: tr('Parts'),
            value: m.tray.parts,
            min: 0,
            max: 2 * (m.tray.perBar || 40),
            unit: tr('pcs'),
            state: 'ok',
          },
        ]
      : []),
  ],
  state: m.machines.some((x) => x.state === 'alarm')
    ? 'stop'
    : m.machines.every((x) => x.state === 'run')
      ? 'run'
      : 'warn',
  lines: [
    ...m.machines.map((x) => [tr(x.name), machineLine(x, tr)]),
    ['OEE today', `${m.today.oeePct} %`],
  ],
})

export { STATE_OF, MACHINE_STATE }
