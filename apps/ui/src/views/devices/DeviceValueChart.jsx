import React, { useEffect, useState } from 'react'
import { CButton, CFormSelect } from '@coreui/react'
import { subscribeToLiveEvents } from '../../api/liveSocket'
import { api } from '../../api/client'
import { HoverMarks, useChartHover } from '../../components/charts/ChartHover'
import { formatNumber } from '../../utils/format'
import { t } from 'src/i18n'

// A device's value while its row is open (2026-12-20) - the Value tab, beside
// the table. Its points are the device's own live events (the socket): what
// changes in the system - a simulation's step, a process's read of a physical
// meter, a write. Nothing is stored: the trail starts when the row opens and
// is gone when it closes. "Poll" reads a device that answers on request (a
// physical one) every chosen period until stopped - each read is an event
// like any other, so it lands on the same trail.

// how much of the past the trail keeps - by time and by count, whichever ends first
const KEEP_MS = 10 * 60 * 1000
const KEEP_POINTS = 600
const POLL_PERIODS_S = [1, 2, 5, 10, 30]
const DEFAULT_POLL_S = 5

const W = 600
const H = 170
const PAD = { left: 52, right: 10, top: 10, bottom: 22 }
const COLOR = 'var(--cui-info)'

const toNumber = (v) => (typeof v === 'boolean' ? (v ? 1 : 0) : typeof v === 'number' ? v : null)

const trim = (points) => {
  const last = points[points.length - 1]?.t ?? 0
  const kept = points.filter((p) => last - p.t <= KEEP_MS)
  return kept.length > KEEP_POINTS ? kept.slice(kept.length - KEEP_POINTS) : kept
}

/**
 * The device's points since the row opened: the value it opened with, then each
 * live event carrying a value. Mounted with the open row - its state is the trail.
 */
export function useValueTrail(deviceId, seedValue, seedAt) {
  const [points, setPoints] = useState(() => {
    const v = toNumber(seedValue)
    return v === null ? [] : [{ t: seedAt ?? Date.now(), v }]
  })
  useEffect(
    () =>
      subscribeToLiveEvents(({ event }) => {
        if (event.domain !== 'device' || event.entityId !== deviceId || !('value' in event)) return
        const v = toNumber(event.value)
        if (v === null) return
        const at = event.timestamp ? Date.parse(event.timestamp) : Date.now()
        setPoints((prev) => trim([...prev, { t: at, v }].sort((a, b) => a.t - b.t)))
      }),
    [deviceId],
  )
  return points
}

const clock = (ms) =>
  new Date(ms).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })

/** "Poll" - reads the device every period while on; off when the row closes. */
const PollControl = ({ deviceId }) => {
  const [periodS, setPeriodS] = useState(DEFAULT_POLL_S)
  const [running, setRunning] = useState(false)
  useEffect(() => {
    if (!running) return undefined
    let alive = true
    let timer
    // one read at a time - the next one waits for this one's answer (a slow bus is not flooded)
    const tick = async () => {
      await api.getDevice(deviceId).catch(() => {})
      if (alive) timer = setTimeout(tick, periodS * 1000)
    }
    tick()
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [running, periodS, deviceId])
  return (
    <div className="d-flex align-items-center gap-2">
      <span className="small text-body-secondary">{t('Poll every')}</span>
      <CFormSelect
        size="sm"
        style={{ width: 'auto' }}
        value={periodS}
        onChange={(e) => setPeriodS(Number(e.target.value))}
        aria-label={t('Poll period')}
      >
        {POLL_PERIODS_S.map((s) => (
          <option key={s} value={s}>
            {t('{{count}} s', { count: s })}
          </option>
        ))}
      </CFormSelect>
      <CButton
        size="sm"
        color={running ? 'danger' : 'primary'}
        variant="outline"
        onClick={() => setRunning((r) => !r)}
      >
        {running ? t('Stop') : t('Start')}
      </CButton>
    </div>
  )
}

/**
 * The chart. `points` - useValueTrail's; `units` - the value's unit; `bool` - a
 * Bool device (a step 0 / 1); `pollable` - a device that answers on request.
 */
const DeviceValueChart = ({ deviceId, points, units, bool, pollable }) => {
  const t0 = points[0]?.t ?? 0
  const t1 = points[points.length - 1]?.t ?? 0
  const span = Math.max(1, t1 - t0)
  const [hoverT, hoverProps] = useChartHover({
    W,
    left: PAD.left,
    right: PAD.right,
    t0,
    t1: t0 + span,
    last: t1,
  })

  const values = points.map((p) => p.v)
  let lo = bool ? 0 : Math.min(...values)
  let hi = bool ? 1 : Math.max(...values)
  if (hi === lo) {
    const d = Math.abs(hi) * 0.05 || 1
    lo -= d
    hi += d
  }
  const pad = bool ? 0.1 : (hi - lo) * 0.08
  lo -= pad
  hi += pad
  const x = (tm) => PAD.left + ((tm - t0) / span) * (W - PAD.left - PAD.right)
  const y = (v) => PAD.top + (1 - (v - lo) / (hi - lo)) * (H - PAD.top - PAD.bottom)
  const bottom = H - PAD.bottom

  // a Bool steps (holds its value until the next one); a number joins its points
  const path = points
    .map((p, i) => {
      if (i === 0) return `M${x(p.t)},${y(p.v)}`
      return bool ? `H${x(p.t)}V${y(p.v)}` : `L${x(p.t)},${y(p.v)}`
    })
    .join('')
  const area = points.length > 1 ? `${path}V${bottom}H${x(points[0].t)}Z` : null

  // the reading nearest the pointer - the cursor snaps to a real point, its dot on the line
  const at =
    hoverT === null
      ? null
      : points.reduce((best, p) => (Math.abs(p.t - hoverT) < Math.abs(best.t - hoverT) ? p : best))
  const shown = (v) =>
    bool ? (v ? 'true' : 'false') : `${formatNumber(v)}${units ? ` ${units}` : ''}`

  return (
    <div
      className="rounded p-2 flex-grow-1"
      style={{ minWidth: 0, background: 'rgba(var(--cui-emphasis-color-rgb), 0.05)' }}
    >
      <div className="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-1">
        <span className="small text-body-secondary">
          {points.length > 1
            ? t('Since the row opened - {{count}} readings', { count: points.length })
            : t('Since the row opened - the changes appear as they come')}
        </span>
        {pollable && <PollControl deviceId={deviceId} />}
      </div>
      {points.length > 0 && (
        <svg
          viewBox={`0 0 ${W} ${H}`}
          width="100%"
          style={{ display: 'block', touchAction: 'pan-y' }}
          {...hoverProps}
        >
          {[lo + pad, hi - pad].map((v, i) => (
            <g key={i}>
              <line
                x1={PAD.left}
                x2={W - PAD.right}
                y1={y(v)}
                y2={y(v)}
                stroke="var(--cui-border-color)"
                strokeDasharray="3 3"
              />
              <text
                x={PAD.left - 6}
                y={y(v) + 4}
                fontSize="11"
                textAnchor="end"
                fill="var(--cui-secondary-color)"
              >
                {bool ? (v ? '1' : '0') : formatNumber(Number(v.toPrecision(4)))}
              </text>
            </g>
          ))}
          <text x={PAD.left} y={H - 6} fontSize="11" fill="var(--cui-secondary-color)">
            {clock(t0)}
          </text>
          <text
            x={W - PAD.right}
            y={H - 6}
            fontSize="11"
            textAnchor="end"
            fill="var(--cui-secondary-color)"
          >
            {clock(t1)}
          </text>
          {area && <path d={area} fill={COLOR} fillOpacity="0.12" stroke="none" />}
          <path d={path} fill="none" stroke={COLOR} strokeWidth="2" />
          {points.length === 1 && (
            <circle cx={x(points[0].t)} cy={y(points[0].v)} r="3" fill={COLOR} />
          )}
          {at && (
            <HoverMarks
              x={x(at.t)}
              top={PAD.top}
              bottom={bottom}
              W={W}
              right={PAD.right}
              title={clock(at.t)}
              rows={[{ value: shown(at.v), color: COLOR, y: y(at.v) }]}
            />
          )}
        </svg>
      )}
    </div>
  )
}

export default DeviceValueChart
