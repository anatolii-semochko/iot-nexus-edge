import React, { useState } from 'react'
import UnitPopup from 'src/components/nodeInfo/UnitPopup'
import { packageT } from 'src/i18n'
import MockChart from './MockChart'
import { Stats, Table } from './ZonePopup'
import { useLineSeries } from './useLine'
// the package's words (its own locales/, then the core's)
const tr = packageT('metal-shop')

// The shop's efficiency (iot AGENTS_TO_DO.md 2026-11-28, stage 1 - the user: the OEE gauge gone from the plan, a
// popup of the efficiency of every element instead; opened from the sums' row over the plan): today's figures of
// the whole shop, each piece of equipment's OEE by its factors (the availability, the performance, the quality -
// the machining's metrics) and its utilisation (the line - a bar in it, the oven - drying, over their time
// running today), the busiest one - the shop's bottleneck; the parts' curves of the day.

const C = { a: 'var(--cui-primary)', b: 'var(--cui-success)' }

const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) : null)
const show = (v, unit = '%') => (v === null || v === undefined ? '-' : `${v} ${unit}`)

/** The equipment's rows: [name, availability, performance, quality, OEE, utilisation, output] and the
 * utilisations to find the busiest. */
const equipment = (live) => {
  const rows = []
  const busy = []
  const mach = live.machining?.m
  for (const x of mach?.machines ?? []) {
    const f = x.oeeFactors ?? {}
    const use = pct(x.runMin ?? 0, x.plannedMin ?? 0)
    rows.push([
      x.name,
      show(f.availability),
      show(f.performance),
      show(f.quality),
      show(x.oeePct),
      show(use),
      `${x.parts ?? 0} ${tr('pcs')}`,
    ])
    if (use !== null) busy.push([x.name, use])
  }
  if (mach)
    rows.push(['Band saw', '-', '-', '-', '-', '-', `${mach.today?.cuts ?? 0} ${tr('cuts')}`])
  const line = live.line?.m?.today
  if (line) {
    const use = pct(line.busyMin ?? 0, line.onMin ?? 0)
    rows.push([
      'Anodizing line',
      '-',
      '-',
      '-',
      '-',
      show(use),
      `${line.bars ?? 0} ${tr('bars')}, ${line.parts ?? 0} ${tr('pcs')}`,
    ])
    if (use !== null) busy.push(['Anodizing line', use])
  }
  const oven = live.oven?.m?.today
  if (oven) {
    const use = pct(oven.dryMin ?? 0, oven.onMin ?? 0)
    rows.push([
      'Drying oven',
      '-',
      '-',
      '-',
      '-',
      show(use),
      `${oven.batches ?? 0} ${tr('batches')}`,
    ])
    if (use !== null) busy.push(['Drying oven', use])
  }
  const qc = live.qc?.m?.today
  if (qc)
    rows.push([
      'QC and packing',
      '-',
      '-',
      show(qc.rejectsPct !== undefined ? Math.round(100 - qc.rejectsPct) : null),
      '-',
      '-',
      `${qc.passed ?? 0} ${tr('pcs')}`,
    ])
  busy.sort((a, b) => b[1] - a[1])
  return { rows, busiest: busy[0] ?? null }
}

/** The efficiency's popup (`live` - the shop's processes, useShopProcesses). */
const EfficiencyPopup = ({ live, onClose }) => {
  // "now" when the popup opened - the curves run to it (a render stays pure)
  const [now] = useState(() => Date.now())
  const machined = useLineSeries(live.machining?.process.id, ['mach.parts'], now)
  const passed = useLineSeries(live.qc?.process.id, ['qc.passed'], now)
  const shop = live.shop?.m
  const qc = live.qc?.m?.today
  const made = qc?.passed ?? 0
  const kwh = shop?.today?.kwh ?? null
  const eur = shop?.today?.eur ?? null
  const { rows, busiest } = equipment(live)
  return (
    <UnitPopup
      title={tr('Efficiency today')}
      charts={
        <MockChart
          title={tr('Parts today')}
          unit={tr('pcs')}
          now={now}
          lines={[
            {
              label: tr('Machined'),
              color: C.a,
              points: machined['mach.parts'] ?? [],
            },
            {
              label: tr('Passed QC'),
              color: C.b,
              points: passed['qc.passed'] ?? [],
            },
          ]}
        />
      }
      onClose={onClose}
    >
      <Stats
        items={[
          ['OEE today', shop?.oeePct ?? '-', '%'],
          ['Machined', live.machining?.m?.today?.parts ?? 0, tr('pcs')],
          ['Anodized', live.line?.m?.today?.parts ?? 0, tr('pcs')],
          ['Passed QC', made, tr('pcs')],
          ['Rejects', qc?.rejectsPct ?? '-', '%'],
          ['Energy per part', kwh !== null && made > 0 ? (kwh / made).toFixed(2) : '-', 'kWh'],
          ['Cost per part', eur !== null && made > 0 ? (eur / made).toFixed(2) : '-', '€'],
          ['The busiest', busiest ? `${tr(busiest[0])} ${busiest[1]} %` : '-', ''],
        ]}
      />
      <Table
        head={[
          'Equipment',
          'Availability',
          'Performance',
          'Quality',
          'OEE',
          'Utilisation',
          'Output today',
        ]}
        rows={rows}
      />
      <p className="small text-body-secondary mb-0">
        {tr(
          'OEE = availability (in cycle over on the shift) x performance (the norm cycles over the time in cycle) x quality (passed at QC). Utilisation - the time at work over the time running today; the busiest one holds the others up.',
        )}
      </p>
    </UnitPopup>
  )
}

export default EfficiencyPopup
