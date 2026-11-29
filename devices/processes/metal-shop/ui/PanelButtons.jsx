import React, { useState } from 'react'
import { api } from 'src/api/client'
import { useCan } from 'src/access'
import { packageT } from 'src/i18n'
import { useClock } from './StepTimer'
import shopSpots from './factory-shop.json'

// the package's words (its own locales/, then the core's)
const tr = packageT('metal-shop')

// The units' action panels (2026-11-29, the user's mockup action-panels.png - the CNC machines, the oven, the line's
// load and unload posts, the saw's pole): each a dark panel with two buttons under its LCD - green "done, go on" (the
// worker confirms his step: the blank clamped, the bars hung or taken off, the oven's door closed; the automation
// goes on only then), red "alarm, stop" (the unit stops till the green one). The processes keep the presses and the
// stops (devices/lib/buttons.ts - their metrics' `buttons`); here, over the picture's buttons (the hot spots
// `panels.<unit>.ok / .stop`):
//  - a green one pressed lights up a moment; a red one blinks while its unit is stopped;
//  - a person allowed to control the process presses them himself (its one-shot command `press`).

// a press lit this long, ms
const LIT_MS = 1500
const SKEW_MS = 60_000
// each unit's process (the live processes by kind - MetalShopScene's `live`)
const OWNER = {
  cnc1: 'machining',
  cnc2: 'machining',
  saw: 'machining',
  lineLoad: 'line',
  lineUnload: 'line',
  oven: 'oven',
}
// the presses of a unit kept by another process too (the oven's green pressed by the line's worker)
const PRESSED_BY = { oven: ['oven', 'line'] }

const pct = (v) => `${(v * 100).toFixed(3)}%`
const CSS = `
.ms-actpanels { position: absolute; inset: 0; pointer-events: none; overflow: hidden }
.ms-panel-btn { position: absolute; aspect-ratio: 1; border-radius: 50%; transform: translate(-50%, -50%);
  border: 0; padding: 0; background: transparent; pointer-events: none }
.ms-panel-btn.can { pointer-events: auto; cursor: pointer }
.ms-panel-btn.can:hover, .ms-panel-btn.can:focus-visible { outline: 2px solid #fff; outline-offset: 1px }
.ms-panel-btn.lit-ok { background: #4dff7a; box-shadow: 0 0 0.6em 0.3em #4dff7a }
.ms-panel-btn.lit-stop { background: #ff4d3d; box-shadow: 0 0 0.6em 0.3em #ff4d3d; animation: ms-panel-blink 1s steps(2, jump-none) infinite;
  will-change: opacity }
@keyframes ms-panel-blink { 0% { opacity: 1 } 100% { opacity: 0.3 } }
@media (prefers-reduced-motion: reduce) { .ms-panel-btn.lit-stop { animation: none } }
`

/** The action panels' buttons over the plan (`view` "shop") or a zone's popup (`spots` - its picture's hot spots);
 * `live` - the shop's processes by kind ({process, m}); `size` - a button's width, % of the picture. */
const PanelButtons = ({ live, spots, size = 0.45 }) => {
  const can = useCan()
  const [sent, setSent] = useState({})
  const now = useClock(null)
  const panels = (spots ?? shopSpots).panels ?? {}
  if (!now) return null
  // the processes' clock against this one (a far-off one - its presses' times corrected)
  const skewOf = (m) => (m?.at && Math.abs(now - m.at) > SKEW_MS ? now - m.at : 0)
  const press = (unit, button) => {
    const p = live[OWNER[unit]]?.process
    if (!p) return
    setSent((x) => ({ ...x, [`${unit}:${button}`]: Date.now() }))
    api.sendProcessCommand(p.id, 'press', { unit, button }).catch(() => {})
  }
  return (
    <div className="ms-actpanels">
      <style>{CSS}</style>
      {Object.entries(panels).map(([unit, at]) => {
        const owner = live[OWNER[unit]]
        if (!owner) return null
        const allowed = can('processes.control', { process: owner.process.id })
        const stopped = owner.m?.buttons?.stopped?.[unit] !== undefined
        // the green presses done and planned (the worker's next ones - lit at their time)
        const oks = [
          sent[`${unit}:ok`] ?? 0,
          ...(PRESSED_BY[unit] ?? [OWNER[unit]]).flatMap((k) => {
            const btn = live[k]?.m?.buttons
            return [...(btn?.presses ?? []), ...(btn?.ahead ?? [])]
              .filter((x) => x.unit === unit && x.button === 'ok')
              .map((x) => x.at + skewOf(live[k].m))
          }),
        ]
        const lit = {
          ok: oks.some((t) => now >= t && now - t < LIT_MS),
          stop: stopped || now - (sent[`${unit}:stop`] ?? 0) < LIT_MS,
        }
        return ['ok', 'stop'].map((b) =>
          at[b] ? (
            <button
              key={`${unit}:${b}`}
              type="button"
              tabIndex={allowed ? 0 : -1}
              disabled={!allowed}
              className={`ms-panel-btn${allowed ? ' can' : ''}${lit[b] ? ` lit-${b}` : ''}`}
              style={{ left: pct(at[b][0]), top: pct(at[b][1]), width: `${size}%` }}
              title={tr(b === 'ok' ? 'Done, go on' : 'Alarm, stop')}
              aria-label={tr(b === 'ok' ? 'Done, go on' : 'Alarm, stop')}
              onClick={(e) => {
                e.stopPropagation()
                press(unit, b)
              }}
            />
          ) : null,
        )
      })}
    </div>
  )
}

export default PanelButtons
