import React, { useState } from 'react'
import UnitPopup from 'src/components/nodeInfo/UnitPopup'
import { packageT } from 'src/i18n'
import { taskText } from './MaintenancePopup'
// the package's words (its own locales/, then the core's)
const tr = packageT('metal-shop')

// The shop's event log (iot AGENTS_TO_DO.md 2026-11-29, item 6.3 - who, what, when): the shop's process logs the
// changes between its ticks (metal-shop events.ts - the machines' states, the bars, the batches, the packs, the
// people's walks, the maintenance due); the newest first, filtered by who.

const PLACES = {
  oven: 'the oven',
  pack: 'the packing room',
  store: 'the warehouse',
  saw: 'the saw',
  load: 'the load tray',
  unload: 'the unload tray',
  tray: 'the parts tray',
  bin: 'the blanks bin',
}
// a place's words: a machine's ("cnc1" - "CNC 1"), else the PLACES'
const placeOf = (v) => {
  const cnc = /^cnc(\d+)$/.exec(String(v))
  return cnc ? `CNC ${cnc[1]}` : (PLACES[v] ?? v)
}

const time = (at) =>
  new Date(at).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })

/** The log's popup (`events` - the shop's metrics' `events`, the newest last). */
const EventsPopup = ({ events = [], onClose }) => {
  const [who, setWho] = useState('')
  const names = [...new Set(events.map((e) => e.who))].sort()
  const shown = events
    .filter((e) => !who || e.who === who)
    .slice()
    .reverse()
  const text = (e) =>
    taskText({
      what: e.what,
      params: Object.fromEntries(
        Object.entries(e.params ?? {}).map(([k, v]) => [k, k === 'to' ? placeOf(v) : v]),
      ),
    })
  return (
    <UnitPopup title={tr('Event log')} onClose={onClose}>
      <div className="d-flex flex-wrap gap-1 mb-3">
        {['', ...names].map((n) => (
          <button
            key={n || 'all'}
            type="button"
            className={`btn btn-sm ${n === who ? 'btn-primary' : 'btn-outline-secondary'}`}
            onClick={() => setWho(n)}
          >
            {n ? tr(n) : tr('All')}
          </button>
        ))}
      </div>
      {!shown.length && <p className="text-body-secondary">{tr('No events yet.')}</p>}
      {shown.length > 0 && (
        <div className="table-responsive">
          <table className="table table-sm small mb-0">
            <thead>
              <tr>
                <th className="fw-semibold text-body-secondary" style={{ width: 90 }}>
                  {tr('Time')}
                </th>
                <th className="fw-semibold text-body-secondary" style={{ width: 160 }}>
                  {tr('Who')}
                </th>
                <th className="fw-semibold text-body-secondary">{tr('What')}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((e, i) => (
                <tr key={`${e.at}-${i}`}>
                  <td className="text-nowrap text-body-secondary">{time(e.at)}</td>
                  <td>{tr(e.who)}</td>
                  <td>{text(e)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </UnitPopup>
  )
}

export default EventsPopup
