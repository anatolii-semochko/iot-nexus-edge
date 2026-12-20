import React from 'react'
import { formatNumber, formatSmartDateTime } from '../../utils/format'
import { t } from 'src/i18n'

// The expanded row of a process whose kind has no panel of its own (2026-12-20 - its warnings and errors
// were nowhere to be seen): what it reports that reads as one value - its metrics' plain fields (a number, a
// flag, a word; a nested table stays its dashboard's), and where the rest is. Its messages follow it (WemRow).

const plain = (v) => typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string'

// a moment in ms since the epoch (a metric's `at`) - as a time, not a 13-digit number
const EPOCH_MS = 1e12
const shown = (v) => {
  if (typeof v === 'number')
    return v > EPOCH_MS ? formatSmartDateTime(new Date(v).toISOString()) : formatNumber(v)
  if (typeof v === 'boolean') return v ? t('yes') : t('no')
  return v
}

const ProcessInfoPanel = ({ metrics }) => {
  const fields = Object.entries(metrics ?? {}).filter(([, v]) => plain(v))
  return (
    <div className="pt-0 pb-2 px-2">
      {fields.length > 0 && (
        <div
          className="small mb-2"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))',
            gap: '0.25rem 1.5rem',
          }}
        >
          {fields.map(([k, v]) => (
            <div key={k} className="d-flex justify-content-between gap-2">
              <span className="text-body-secondary">{k}</span>
              <span className="text-end text-break">{shown(v)}</span>
            </div>
          ))}
        </div>
      )}
      <div className="small text-body-secondary">
        {t(
          "This process kind has no panel of its own: its settings are behind the gear, its description in the Library (its type's link), its values on its dashboard.",
        )}
      </div>
    </div>
  )
}

export default ProcessInfoPanel
