import React, { useEffect, useState } from 'react'
import { CBadge, CFormCheck, CProgress } from '@coreui/react'
import KeyValue from 'src/components/KeyValue'
import StatTile from 'src/components/StatTile'
import { HoverMarks, hoverValue, useChartHover } from 'src/components/charts/ChartHover'
import { request } from 'src/api/client'
import { packageT } from 'src/i18n'
import { fmt } from './useFieldData'
// the package's words (its own locales/, then the core's)
const tr = packageT('energy-field')

// The batteries' monitor (health.ts): one unit's wear with its history, all the units side by side with the strategy of
// their use. A figure not measured yet says how far the measurement is, never a guess.

const MANY_YEARS = 20
const SHOWN_MS = 6000 // a choice is shown this long before the metrics' own word counts

// Wear moves over months - its history is a year's, not the day's (SeriesChart); it starts where the data does
const DAY = 86_400_000
const HISTORY_DAYS = 365
const MIN_HISTORY_DAYS = 2 // less than this - nothing to compare yet
const COLORS = ['var(--cui-info)', 'var(--cui-success)', 'var(--cui-warning)', 'var(--cui-primary)']
const W = 680
const H = 190
const PAD = { left: 40, right: 8, top: 10, bottom: 22 }
const dayText = (at) => new Date(at).toLocaleDateString([], { day: '2-digit', month: '2-digit' })

/** The measured figures over the months; `lines` - [[series key, label]]. */
const WearChart = ({ lines }) => {
  const [data, setData] = useState(null)
  const keys = lines.map(([k]) => k).join(',')
  useEffect(() => {
    let gone = false
    const to = Date.now()
    request(
      `/series/data?keys=${encodeURIComponent(keys)}&from=${to - HISTORY_DAYS * DAY}&to=${to}&points=${HISTORY_DAYS}`,
    )
      .then((d) => !gone && setData({ series: d.series ?? {}, to }))
      .catch(() => !gone && setData({ series: {}, to }))
    return () => {
      gone = true
    }
  }, [keys])
  const curves = lines.map(([k, label], i) => ({
    label,
    color: COLORS[i % COLORS.length],
    pts: data?.series[k] ?? [],
  }))
  const all = curves.flatMap((c) => c.pts)
  const t1 = data?.to ?? 0
  const t0 = all.length ? Math.min(...all.map((p) => p.t)) : t1 - DAY
  const [hoverT, hoverProps] = useChartHover({ W, left: PAD.left, right: PAD.right, t0, t1 })
  if (!data) return null
  if (t1 - t0 < MIN_HISTORY_DAYS * DAY)
    return (
      <p className="small text-body-secondary mb-3">
        {tr('The chart of the wear appears after two days of measuring.')}
      </p>
    )
  const min = Math.floor((Math.min(...all.map((p) => p.v)) - 1) / 5) * 5
  const max = Math.ceil((Math.max(...all.map((p) => p.v)) + 1) / 5) * 5
  const x = (at) => PAD.left + ((at - t0) / (t1 - t0)) * (W - PAD.left - PAD.right)
  const y = (v) => PAD.top + ((max - v) / (max - min)) * (H - PAD.top - PAD.bottom)
  const at = (pts) => pts.filter((p) => p.t <= hoverT).pop()
  return (
    <div className="mb-3">
      <div className="small d-flex flex-wrap gap-3">
        {curves.map((c) => (
          <span key={c.label}>
            <span style={{ color: c.color }}>■</span> {c.label}, %
          </span>
        ))}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ maxHeight: 320 }} {...hoverProps}>
        {[max, (max + min) / 2, min].map((v) => (
          <g key={v}>
            <line
              x1={PAD.left}
              x2={W - PAD.right}
              y1={y(v)}
              y2={y(v)}
              stroke="var(--cui-border-color)"
            />
            <text x={PAD.left - 6} y={y(v) + 3} textAnchor="end" fontSize="9" fill="currentColor">
              {v}
            </text>
          </g>
        ))}
        {[t0, t1].map((d, i) => (
          <text
            key={d}
            x={x(d)}
            y={H - 6}
            textAnchor={i ? 'end' : 'start'}
            fontSize="9"
            fill="currentColor"
          >
            {dayText(d)}
          </text>
        ))}
        {curves.map((c) => (
          <polyline
            key={c.label}
            points={c.pts.map((p) => `${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ')}
            fill="none"
            stroke={c.color}
            strokeWidth="2"
          />
        ))}
        {hoverT !== null && (
          <HoverMarks
            x={x(hoverT)}
            top={PAD.top}
            bottom={H - PAD.bottom}
            W={W}
            right={PAD.right}
            title={dayText(hoverT)}
            rows={curves
              .map((c) => ({ c, p: at(c.pts) }))
              .filter((r) => r.p)
              .map(({ c, p }) => ({
                label: c.label,
                value: `${hoverValue(p.v)} %`,
                color: c.color,
                y: y(p.v),
              }))}
          />
        )}
      </svg>
    </div>
  )
}

const ISSUES = {
  worn: ['danger', tr('Due for replacement')],
  weaker: ['warning', tr('Ages faster')],
  losses: ['warning', tr('Loses more')],
  hot: ['danger', tr('Too hot')],
}

const USES = [
  ['balanced', tr('Balanced'), tr('Every unit works by the energy it holds')],
  ['evenWear', tr('Even wear'), tr('The less worn work more - all reach replacement together')],
  ['spareWeak', tr('Spare the weak'), tr('The stronger work more - an old unit lasts longer')],
  [
    'weakFirst',
    tr('The weak first'),
    tr('Before a planned replacement: the old are used up, the new are spared'),
  ],
]

const State = ({ health }) =>
  health.issues.length ? (
    health.issues.map((k) => (
      <CBadge key={k} color={ISSUES[k][0]} className="me-1">
        {ISSUES[k][1]}
      </CBadge>
    ))
  ) : health.capacityPct === null ? (
    <span
      className="text-body-secondary"
      title={tr('Needs 25 % of the charge moved each way - usually a day or two')}
    >
      {tr('Measuring')} {fmt(health.measuredPct, 0)} %
    </span>
  ) : (
    <CBadge color="success">{tr('Good')}</CBadge>
  )

const yearsText = (years) =>
  years > MANY_YEARS ? `> ${MANY_YEARS}` : fmt(years, years < 3 ? 1 : 0)

export const UnitHealth = ({ health, seriesKey, nodeId }) => {
  if (!health) return null
  return (
    <>
      <div
        className="d-grid mb-3"
        style={{
          gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))',
          gap: 12,
        }}
      >
        <StatTile label={tr('State')}>
          <State health={health} />
        </StatTile>
        <StatTile
          label={tr('Full cycles')}
          hint={tr(
            "The energy given, in the unit's full charges - out of the maker's rated number",
          )}
        >
          <KeyValue value={fmt(health.cycles, 0)} /> {tr('of')} {health.ratedCycles}
          <CProgress
            className="mt-1"
            height={6}
            value={Math.min(100, (health.cycles / health.ratedCycles) * 100)}
          />
        </StatTile>
        <StatTile
          label={tr('Real capacity')}
          hint={tr('Measured from the power and the charge, against the nameplate')}
        >
          <KeyValue value={fmt(health.capacityPct, 0)} unit="%" />
        </StatTile>
        <StatTile
          label={tr('Round-trip efficiency')}
          hint={tr('How much of the energy put in comes back')}
        >
          <KeyValue value={fmt(health.efficiencyPct, 0)} unit="%" />
        </StatTile>
        <StatTile label={tr('Temperature / highest today')}>
          <KeyValue value={fmt(health.temperatureC, 0)} unit="°C" /> /{' '}
          <KeyValue value={fmt(health.hottestTodayC, 0)} unit="°C" />
        </StatTile>
        <StatTile
          label={tr('Left to replacement')}
          hint={tr('By the cycles at the present use; the age itself may shorten it')}
        >
          {health.yearsLeft === null ? (
            <span className="text-body-secondary">{tr('after 3 days of work')}</span>
          ) : (
            <KeyValue value={yearsText(health.yearsLeft)} unit={tr('years')} />
          )}
        </StatTile>
      </div>
      {health.capacityPct !== null && (
        <WearChart
          lines={[
            [seriesKey(`battery.${nodeId}.capacityPct`), tr('Real capacity')],
            [seriesKey(`battery.${nodeId}.efficiencyPct`), tr('Round-trip efficiency')],
          ]}
        />
      )}
    </>
  )
}

export const ArrayHealth = ({ batteries, seriesKey, use, control, send }) => {
  // the choice shown at once - the process's own word comes with its next metrics
  const [chosen, setChosen] = useState(null)
  const choose = async (key) => {
    setChosen(key)
    await send('setBatteryUse', { use: key })
    setTimeout(() => setChosen(null), SHOWN_MS)
  }
  return (
    <>
      <div className="table-responsive mb-4">
        <table className="table align-middle mb-0">
          <thead>
            <tr>
              <th>{tr('Battery')}</th>
              <th>{tr('State')}</th>
              <th className="text-end">{tr('Full cycles')}</th>
              <th className="text-end">{tr('Cycles a day')}</th>
              <th className="text-end">{tr('Real capacity')}</th>
              <th className="text-end">{tr('Round-trip efficiency')}</th>
              <th className="text-end">{tr('Temperature')}</th>
              <th className="text-end">{tr('Left to replacement')}</th>
            </tr>
          </thead>
          <tbody>
            {batteries
              .filter((b) => b.health)
              .map((b) => (
                <tr key={b.nodeId}>
                  <td className="fw-semibold text-nowrap">{b.name}</td>
                  <td>
                    <State health={b.health} />
                  </td>
                  <td className="text-end text-nowrap">
                    <KeyValue value={fmt(b.health.cycles, 0)} /> {tr('of')} {b.health.ratedCycles}
                  </td>
                  <td className="text-end">
                    <KeyValue value={fmt(b.health.cyclesPerDay, 2)} />
                  </td>
                  <td className="text-end">
                    <KeyValue value={fmt(b.health.capacityPct, 0)} unit="%" />
                  </td>
                  <td className="text-end">
                    <KeyValue value={fmt(b.health.efficiencyPct, 0)} unit="%" />
                  </td>
                  <td className="text-end">
                    <KeyValue value={fmt(b.health.temperatureC, 0)} unit="°C" />
                  </td>
                  <td className="text-end text-nowrap">
                    {b.health.yearsLeft === null ? (
                      <span className="text-body-secondary">{tr('after 3 days of work')}</span>
                    ) : (
                      <KeyValue value={yearsText(b.health.yearsLeft)} unit={tr('years')} />
                    )}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      {batteries.some((b) => b.health && b.health.capacityPct !== null) && (
        <>
          <h6>{tr('Real capacity over time')}</h6>
          <WearChart
            lines={batteries
              .filter((b) => b.health)
              .map((b) => [seriesKey(`battery.${b.nodeId}.capacityPct`), b.name])}
          />
        </>
      )}
      <h6>{tr('How the batteries share the work')}</h6>
      <p className="small text-body-secondary mb-2">
        {tr(
          "The array's power stays as planned - only its units' parts change. Most is gained on part cycles: when the array is emptied to the reserve every day, the difference is smaller.",
        )}
      </p>
      {USES.map(([key, label, hint]) => (
        <CFormCheck
          key={key}
          type="radio"
          name="ef-battery-use"
          id={`ef-battery-use-${key}`}
          className="mb-1"
          checked={(chosen ?? use) === key}
          disabled={!control}
          onChange={() => choose(key)}
          label={
            <>
              <span className="fw-semibold">{label}</span>{' '}
              <span className="text-body-secondary">- {hint}</span>
            </>
          }
        />
      ))}
    </>
  )
}
