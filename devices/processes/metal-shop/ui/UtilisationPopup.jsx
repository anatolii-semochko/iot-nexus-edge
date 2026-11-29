import React, { useState } from 'react'
import UnitPopup from 'src/components/nodeInfo/UnitPopup'
import { packageT } from 'src/i18n'
import MockChart from './MockChart'
import { useLineSeries } from './useLine'
// the package's words (its own locales/, then the core's)
const tr = packageT('metal-shop')

// The shop's utilisation and downtime (iot AGENTS_TO_DO.md 2026-11-28, stage 3 - the user: the equipment's and
// the workers' load and idle time): today's time of each machine by its state, of the line and the oven by what
// they did or waited for, of each worker by his activity (the processes' day accounts) - a bar of shares each,
// its biggest stop named; the states' steps of the day in the charts (the state series).

const COLORS = {
  work: 'var(--cui-success)',
  walk: 'var(--cui-info)',
  setup: 'var(--cui-primary)',
  wait: 'var(--cui-warning)',
  stop: 'var(--cui-danger)',
  idle: 'var(--cui-secondary-color)',
  off: 'var(--cui-border-color)',
}

const CSS = `
.ms-util { display: grid; grid-template-columns: minmax(120px, 180px) 1fr minmax(140px, 240px); gap: 6px 12px;
  align-items: center; margin-bottom: 12px; font-size: .875rem }
.ms-util-bar { display: flex; height: 18px; border-radius: 4px; overflow: hidden; background: var(--cui-tertiary-bg) }
.ms-util-bar span { height: 100% }
.ms-util-legend { display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: .8rem; margin-bottom: 12px }
.ms-util-legend i { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 4px }
@media (max-width: 575.98px) { .ms-util { grid-template-columns: 1fr } }
`

// each part: [its key, its label, its colour]
const MACHINE_PARTS = [
  ['run', 'in cycle', COLORS.work],
  ['setup', 'setup', COLORS.setup],
  ['wait', 'waits for the operator', COLORS.wait],
  ['load', 'waits for the operator', COLORS.wait],
  ['alarm', 'tool change', COLORS.stop],
  ['stop', 'alarm stop', COLORS.stop],
  ['idle', 'no blanks', COLORS.idle],
  ['off', 'off', COLORS.off],
]
const LINE_PARTS = [
  ['busyS', 'bars in the baths', COLORS.work],
  ['idleParts', 'no parts on the tray', COLORS.idle],
  ['idleOven', 'the oven full', COLORS.stop],
  ['idleOther', 'empty', COLORS.off],
]
const OVEN_PARTS = [
  ['dryS', 'drying', COLORS.work],
  ['loadS', 'loading', COLORS.setup],
  ['waitS', 'waits for the packer', COLORS.wait],
  ['idleS', 'empty', COLORS.off],
]
const PERSON_PARTS = [
  ['work', 'at work', COLORS.work],
  ['walk', 'walking', COLORS.walk],
  ['idle', 'waits for a job', COLORS.idle],
]

/** A row: its parts' seconds (or minutes) by key -> [{ label, color, value, share }] (the same labels joined). */
const shares = (values, parts) => {
  const byLabel = new Map()
  for (const [key, label, color] of parts) {
    const v = Number(values?.[key]) || 0
    const x = byLabel.get(label) ?? { label, color, value: 0 }
    x.value += v
    byLabel.set(label, x)
  }
  const list = [...byLabel.values()]
  const total = list.reduce((a, x) => a + x.value, 0)
  return total > 0 ? list.map((x) => ({ ...x, share: x.value / total })) : []
}

const Row = ({ name, parts, work }) => {
  // the biggest part that is not work - the row's main stop
  const stop = parts.filter((p) => !work.includes(p.label)).sort((a, b) => b.value - a.value)[0]
  const busy = parts.filter((p) => work.includes(p.label)).reduce((a, p) => a + p.share, 0)
  return (
    <>
      <span className="fw-semibold">
        {tr(name)} <span className="text-body-secondary fw-normal">{Math.round(busy * 100)} %</span>
      </span>
      <span className="ms-util-bar">
        {parts.map((p) =>
          p.share > 0 ? (
            <span
              key={p.label}
              title={`${tr(p.label)} ${Math.round(p.share * 100)} %`}
              style={{ width: `${p.share * 100}%`, background: p.color }}
            />
          ) : null,
        )}
      </span>
      <span className="small text-body-secondary">
        {stop && stop.share > 0 ? `${tr(stop.label)} ${Math.round(stop.share * 100)} %` : '-'}
      </span>
    </>
  )
}

/** The utilisation's popup (`live` - the shop's processes, useShopProcesses). */
const UtilisationPopup = ({ live, onClose }) => {
  // "now" when the popup opened - the curves run to it (a render stays pure)
  const [now] = useState(() => Date.now())
  const mach = live.machining?.m
  const line = live.line?.m
  const oven = live.oven?.m
  const qc = live.qc?.m
  const machKeys = [
    ...(mach?.machines ?? []).map((_, k) => `mach.m${k}.state`),
    ...(mach?.operatorDay ? ['mach.operator.activity'] : []),
  ]
  const machSeries = useLineSeries(live.machining?.process.id, machKeys, now)
  const lineSeries = useLineSeries(
    live.line?.process.id,
    line?.crew?.workerDay ? ['line.worker.activity'] : [],
    now,
  )
  const qcSeries = useLineSeries(
    live.qc?.process.id,
    qc?.packerDay ? ['qc.packer.activity'] : [],
    now,
  )
  const equipment = [
    ...(mach?.machines ?? []).map((x) => ({
      name: x.name,
      parts: shares(x.stateMin, MACHINE_PARTS),
      work: ['in cycle'],
    })),
    line?.today && {
      name: 'Anodizing line',
      parts: shares(line.today, LINE_PARTS),
      work: ['bars in the baths'],
    },
    oven?.today && { name: 'Drying oven', parts: shares(oven.today, OVEN_PARTS), work: ['drying'] },
  ].filter((x) => x && x.parts.length)
  const people = [
    mach?.operatorDay && { name: 'CNC operator', day: mach.operatorDay },
    line?.crew?.workerDay && { name: 'Line worker', day: line.crew.workerDay },
    qc?.packerDay && { name: 'Packer', day: qc.packerDay },
  ]
    .filter(Boolean)
    .map((p) => ({ name: p.name, parts: shares(p.day, PERSON_PARTS), work: ['at work'] }))
    .filter((p) => p.parts.length)
  const legend = (parts) => [...new Map(parts.map(([, l, c]) => [l, c])).entries()]
  const C = ['var(--cui-primary)', 'var(--cui-success)', 'var(--cui-warning)']
  return (
    <UnitPopup
      title={tr('Utilisation and downtime today')}
      charts={
        <div className="d-grid gap-3">
          {machKeys.some((k) => k.endsWith('.state')) && (
            <MockChart
              title={tr('State (4 cycle, 3 setup, 2 waits, 1 idle, 0 off, -1 alarm, -2 stop)')}
              unit=""
              now={now}
              lines={(mach?.machines ?? []).map((x, k) => ({
                label: x.name,
                color: C[k % C.length],
                points: machSeries[`mach.m${k}.state`] ?? [],
              }))}
            />
          )}
          {people.length > 0 && (
            <MockChart
              title={tr('Workers (2 work, 1 walk, 0 idle)')}
              unit=""
              now={now}
              lines={[
                ['CNC operator', machSeries['mach.operator.activity']],
                ['Line worker', lineSeries['line.worker.activity']],
                ['Packer', qcSeries['qc.packer.activity']],
              ]
                .filter(([, points]) => points)
                .map(([label, points], k) => ({
                  label: tr(label),
                  color: C[k % C.length],
                  points,
                }))}
            />
          )}
        </div>
      }
      onClose={onClose}
    >
      <style>{CSS}</style>
      <h6 className="fw-semibold">{tr('Equipment')}</h6>
      <div className="ms-util-legend">
        {legend([...MACHINE_PARTS, ...LINE_PARTS, ...OVEN_PARTS]).map(([l, c]) => (
          <span key={l}>
            <i style={{ background: c }} />
            {tr(l)}
          </span>
        ))}
      </div>
      <div className="ms-util">
        {equipment.map((x) => (
          <Row key={x.name} {...x} />
        ))}
      </div>
      {people.length > 0 && (
        <>
          <h6 className="fw-semibold">{tr('Workers')}</h6>
          <div className="ms-util-legend">
            {legend(PERSON_PARTS).map(([l, c]) => (
              <span key={l}>
                <i style={{ background: c }} />
                {tr(l)}
              </span>
            ))}
          </div>
          <div className="ms-util">
            {people.map((x) => (
              <Row key={x.name} {...x} />
            ))}
          </div>
        </>
      )}
      <p className="small text-body-secondary mb-0">
        {tr(
          "Today's time: the machines on the shift, the line and the oven while running, the workers while on the job. The right column - the biggest stop.",
        )}
      </p>
    </UnitPopup>
  )
}

export default UtilisationPopup
