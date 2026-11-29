import React, { useState } from 'react'
import UnitPopup from 'src/components/nodeInfo/UnitPopup'
import { packageT } from 'src/i18n'
import MockChart from './MockChart'
import { Stats } from './ZonePopup'
import { useLineSeries } from './useLine'
// the package's words (its own locales/, then the core's)
const tr = packageT('metal-shop')

// The shop's consumption (iot AGENTS_TO_DO.md 2026-11-28, stage 5 - the user: factory - shop - room - device):
// the electricity now and today by room (the shop's process - its zones' kW and kWh), each room's devices under it
// (their processes' metrics), the other resources today (the DI water, the concentrates dosed, the wastewater
// treated, the compressed air's electricity); the rooms' curves of the day.

const C = ['var(--cui-primary)', 'var(--cui-warning)', 'var(--cui-danger)', 'var(--cui-info)']
const ZONES = [
  ['machining', 'Blanks and CNC'],
  ['line', 'Anodizing line'],
  ['oven', 'Drying oven'],
  ['utilities', 'Utilities'],
]

// the line's heat modes by the price (anodizing-line priceMode) - the kWh spent in each
const MODES = [
  ['cheap', 'In the cheap hours (storing heat)'],
  ['normal', 'In the normal hours'],
  ['dear', 'In the dear hours (saving)'],
]

const kw = (v) => (Number.isFinite(v) ? v.toFixed(2) : '-')

/** A zone's kW now - its processes' own metrics (the same moment as its devices'; the shop's sums lag a tick). */
const zoneKw = (key, live) => {
  if (key === 'machining') return live.machining?.m?.powerKw
  if (key === 'line') {
    const m = live.line?.m
    // its chiller counted in the utilities (the shop's process does the same)
    return m ? m.powerKw - (live.utilities ? (m.chillerKw ?? 0) : 0) : undefined
  }
  if (key === 'oven') return live.oven?.m?.powerKw
  if (key === 'utilities') return live.utilities?.m?.powerKw
  return undefined
}

/** Each zone's devices now: [name, kW]. */
const devicesOf = (key, live) => {
  if (key === 'machining') {
    const m = live.machining?.m
    return [
      ...(m?.machines ?? []).map((x) => [x.name, x.powerKw]),
      ...(m?.saw ? [['Band saw', m.saw.powerKw]] : []),
    ]
  }
  if (key === 'line') {
    const p = live.line?.m?.powerParts
    const heating = (live.line?.m?.baths ?? []).filter((b) => b.powerKw > 0)
    return p
      ? [
          ...heating.map((b) => [`${tr('Heater')} - ${tr(b.name)}`, b.powerKw]),
          ...(heating.length ? [] : [['Heaters', 0]]),
          ['Rectifier', p.rectifierKw],
          ['Hoist', p.hoistKw],
        ]
      : []
  }
  if (key === 'oven') return live.oven?.m ? [['Drying oven', live.oven.m.powerKw]] : []
  if (key === 'utilities') {
    const u = live.utilities?.m
    return u
      ? [
          ['Compressor', u.compressor?.powerKw],
          ['Chiller', u.chiller?.powerKw],
        ]
      : []
  }
  return []
}

/** The consumption's popup (`live` - the shop's processes, useShopProcesses). */
const ConsumptionPopup = ({ live, onClose }) => {
  // "now" when the popup opened - the curves run to it (a render stays pure)
  const [now] = useState(() => Date.now())
  const shop = live.shop?.m
  const series = useLineSeries(
    live.shop?.process.id,
    ZONES.map(([k]) => `shop.zone.${k}.kW`),
    now,
  )
  const zonesKwh = shop?.today?.zonesKwh ?? {}
  const totalKwh = Object.values(zonesKwh).reduce((a, v) => a + v, 0)
  const util = live.utilities?.m?.today
  const chem = live.chem?.m?.today
  return (
    <UnitPopup
      title={tr('Consumption today')}
      charts={
        <MockChart
          title={tr('The rooms, kW')}
          unit="kW"
          now={now}
          lines={ZONES.map(([k, label], i) => ({
            label: tr(label),
            color: C[i % C.length],
            points: series[`shop.zone.${k}.kW`] ?? [],
          }))}
        />
      }
      onClose={onClose}
    >
      <Stats
        items={[
          ['The shop now', shop?.powerKw ?? '-', 'kW'],
          ['Electricity today', shop?.today?.kwh ?? '-', 'kWh'],
          ['Its cost', shop?.today?.eur ?? '-', '€'],
          ['DI water', util?.diM3 ?? '-', 'm³'],
          ['Concentrates dosed', chem?.dosedL ?? '-', 'l'],
          ['Wastewater treated', chem?.treatedM3 ?? '-', 'm³'],
          ['Compressed air', util?.compressorKwh ?? '-', 'kWh'],
        ]}
      />
      {/* the energy savings (item 6.4, 2026-11-29): the kWh by the heat's price mode, against the day's mean price */}
      <h6 className="fw-semibold">{tr('Heat by the price')}</h6>
      <Stats
        items={[
          ['Mean price today', shop?.today?.meanCtKwh ?? '-', 'ct/kWh'],
          ['Saved against it', shop?.today?.savedEur ?? '-', '€'],
          ...MODES.map(([k, label]) => [label, shop?.today?.byMode?.[k] ?? 0, 'kWh']),
        ]}
      />
      <div className="table-responsive">
        <table className="table table-sm small mb-0">
          <thead>
            <tr>
              <th className="fw-semibold text-body-secondary">{tr('Room / device')}</th>
              <th className="fw-semibold text-body-secondary text-end">{tr('Now, kW')}</th>
              <th className="fw-semibold text-body-secondary text-end">{tr('Today, kWh')}</th>
              <th className="fw-semibold text-body-secondary text-end">{tr('Share')}</th>
            </tr>
          </thead>
          <tbody>
            {ZONES.map(([k, label]) => {
              const kwh = zonesKwh[k]
              return (
                <React.Fragment key={k}>
                  <tr>
                    <td className="fw-semibold">{tr(label)}</td>
                    <td className="text-end fw-semibold">{kw(zoneKw(k, live))}</td>
                    <td className="text-end fw-semibold">{kw(kwh)}</td>
                    <td className="text-end fw-semibold">
                      {totalKwh > 0 && Number.isFinite(kwh)
                        ? `${Math.round((kwh / totalKwh) * 100)} %`
                        : '-'}
                    </td>
                  </tr>
                  {devicesOf(k, live).map(([name, v]) => (
                    <tr key={`${k}:${name}`}>
                      <td className="ps-4 text-body-secondary">{tr(name)}</td>
                      <td className="text-end text-body-secondary">{kw(v)}</td>
                      <td />
                      <td />
                    </tr>
                  ))}
                </React.Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
    </UnitPopup>
  )
}

export default ConsumptionPopup
