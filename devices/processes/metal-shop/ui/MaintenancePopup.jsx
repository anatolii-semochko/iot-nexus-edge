import React, { useState } from 'react'
import UnitPopup from 'src/components/nodeInfo/UnitPopup'
import { packageT } from 'src/i18n'
// the package's words (its own locales/, then the core's)
const tr = packageT('metal-shop')

// The shop's maintenance list (iot AGENTS_TO_DO.md 2026-11-28, stage 4 - the user: the factory's own; what is
// due soon, the list and when): the shop's process lists the tasks (metal-shop maintenance.ts - the tools, the
// bar stock, the concentrates, the press's cloth, the baths' top-ups, the DI resin), the most urgent first; this
// popup shows them by urgency, each with its room and its moment.

const ROOMS = {
  cnc: 'CNC machining',
  line: 'Anodizing line and oven',
  chem: 'Chemistry and wastewater',
  utilities: 'Utilities',
  warehouse: 'Warehouse',
  blanks: 'Blanks and saw',
  qc: 'QC and packing',
}
const GROUPS = [
  ['now', 'Now', 'var(--cui-danger)'],
  ['soon', 'Soon', 'var(--cui-warning)'],
  ['planned', 'Planned', 'var(--cui-secondary-color)'],
]

/** A task's text: its English key translated, its {{params}} filled. */
export const taskText = (t) =>
  tr(t.what).replace(/\{\{(\w+)\}\}/g, (_, k) =>
    t.params?.[k] === undefined ? '' : tr(String(t.params[k])),
  )

/** "now" / "in 1 h 20 min" / "in 12 d" / "-" (by a state). */
const when = (dueAt, now) => {
  if (dueAt === null || dueAt === undefined) return '-'
  const min = Math.round((dueAt - now) / 60_000)
  if (min <= 0) return tr('now')
  if (min < 60) return `${tr('in')} ${min} ${tr('min')}`
  if (min < 48 * 60)
    return `${tr('in')} ${Math.floor(min / 60)} ${tr('h')} ${min % 60} ${tr('min')}`
  return `${tr('in')} ${Math.round(min / 1440)} ${tr('d')}`
}

/** The maintenance's popup (`tasks` - the shop's metrics' `maintenance`). */
const MaintenancePopup = ({ tasks = [], onClose }) => {
  // "now" when the popup opened (a render stays pure)
  const [now] = useState(() => Date.now())
  return (
    <UnitPopup title={tr('Maintenance')} onClose={onClose}>
      {!tasks.length && <p className="text-body-secondary">{tr('Nothing due.')}</p>}
      {GROUPS.map(([key, label, color]) => {
        const list = tasks.filter((t) => t.urgency === key)
        if (!list.length) return null
        return (
          <div key={key} className="mb-3">
            <h6 className="fw-semibold">
              <span
                className="d-inline-block rounded-circle me-2"
                style={{ width: 10, height: 10, background: color }}
              />
              {tr(label)} <span className="text-body-secondary fw-normal">{list.length}</span>
            </h6>
            <div className="table-responsive">
              <table className="table table-sm small mb-0" style={{ tableLayout: 'fixed' }}>
                <thead>
                  <tr>
                    <th className="fw-semibold text-body-secondary" style={{ width: '60%' }}>
                      {tr('Task')}
                    </th>
                    <th className="fw-semibold text-body-secondary" style={{ width: '25%' }}>
                      {tr('Room')}
                    </th>
                    <th className="fw-semibold text-body-secondary">{tr('When')}</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((t) => (
                    <tr key={t.key}>
                      <td>{taskText(t)}</td>
                      <td>{tr(ROOMS[t.where] ?? t.where)}</td>
                      <td className="text-nowrap">{when(t.dueAt, now)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )
      })}
    </UnitPopup>
  )
}

export default MaintenancePopup
