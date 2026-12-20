import React from 'react'
import { CBadge } from '@coreui/react'
import { t } from 'src/i18n'

/**
 * Row-level status label (AGENTS_TO_DO.md, 2026-08-15 background-color
 * rule, applied to Devices/Nodes/Processes tables): error -> danger,
 * warning -> warning, simulation -> info. Takes the SAME `rowColor`
 * value each table already computes for its own `<CTableRow color=...>`
 * background, rather than a second parallel condition - guarantees the
 * label and the row tint can never drift out of sync, by construction.
 *
 * One deliberate divergence: the row background for "simulation" is
 * `info`, but this label reads `primary` instead - confirmed with the
 * user (2026-08-15) as an intentional accent/background split, not an
 * oversight.
 *
 * `defaultLabel` (AGENTS_TO_DO.md, 2026-08-29, Simulator page) - lets a
 * caller override just the "everything's fine" fallback (normally "OK")
 * without touching the danger/warning/info severity labels above, which
 * stay identical everywhere. Simulator.jsx uses this for its own
 * Sleep/Active distinction - two different "not erroring" states a plain
 * "OK" can't tell apart.
 */
const LABELS = {
  danger: { text: t('Error'), color: 'danger' },
  warning: { text: t('Warning'), color: 'warning' },
  info: { text: t('Simulation'), color: 'primary' },
}

/** `title` - the reason, shown on hover (a device's read error). */
const RowStatusBadge = ({ rowColor, defaultLabel, title }) => {
  const { text, color } = LABELS[rowColor] ?? defaultLabel ?? { text: 'OK', color: 'success' }
  return (
    <CBadge color={color} className="mb-1" title={title}>
      {text}
    </CBadge>
  )
}

export default RowStatusBadge
