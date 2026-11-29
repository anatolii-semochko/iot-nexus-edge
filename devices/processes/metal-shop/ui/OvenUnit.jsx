import React from 'react'
import StepTimer, { TIMER_CSS, useClock } from './StepTimer'
import shopSpots from './factory-shop.json'

// The oven on the shop's plan (2026-11-26, iot AGENTS_TO_DO.md - the user's items 1, 5, 6; the mockup
// Downloads/bugs/new/oven.png): the picture has it open (its chamber, its rack empty); its door and its rack's parts
// are sprites rendered with the same camera (factory-shop-oven-<door|parts>-0.webp - the picture's full frame),
// moved by transforms only (compositor-only animation, iot memory). By the drying oven's metrics:
//  - the door closed only while it dries; open while it is loaded, while a dried batch waits for the packer, while
//    it stands empty (as the CNC's);
//  - the parts on the rack while a batch is in it;
//  - on its top (the hot spots `oven`): the drying's timer (the first batch's, counted to `endAt`), the parts in it
//    over the timer (each batch a bar's - the line's `partsPerBar`); the temperature's gauge beside them is the
//    zone's (MetalShopScene GAUGE_AT);
//  - the status lamp on its pole (the hot spots `lights.oven`): green - fine, yellow blinking - waiting for a person
//    (a dried batch to take out, a batch being loaded), red blinking - drying while far under its set point.
// The saw's lamp (`lights.saw`, the user's mockup add-saw-light.png) - yellow blinking while a machine's blanks' bin
// is empty (the machining's metrics `machining`), green else.
// The line's lamp (`lights.line`, on the gantry's corner - the user's mockup line-light.png, 2026-11-28): green - the
// line works, yellow blinking - a bar done at the unload tray (the worker takes its parts off), red blinking - the
// line's process critical.

// the plan's and the oven zone's popup's (2026-11-27)
const SPRITES = import.meta.glob('./factory-*-oven-*-0.webp', { eager: true, import: 'default' })
const SKEW_MS = 60_000
// the drying's timer's size (a share of the picture's width) by the view - the plan's, the line popup's
const TIMER = { shop: 0.0245, line: 0.035 }
// the plan's timer's place (the user's mockup scales-2.png, 2026-11-28 - level with the temperature's gauge,
// MetalShopScene GAUGE_AT); the other views - their hot spots'
const TIMER_AT = { shop: [0.7177, 0.106] }
const COLORS = { ok: '#22c55e', wait: '#f0a500', alarm: '#e5484d' }

const pct = (v) => `${(v * 100).toFixed(3)}%`
const CSS = `
.ms-oven { position: absolute; inset: 0; pointer-events: none; overflow: hidden }
.ms-oven img { position: absolute; left: 0; top: 0; width: 100%; height: auto }
.ms-oven .ms-oven-door { transition: transform 1.6s ease-in-out }
.ms-lamp { position: absolute; width: 0.7%; aspect-ratio: 1; border-radius: 50%; transform: translate(-50%, -50%);
  will-change: opacity }
.ms-lamp.blink { animation: ms-lamp 1s steps(2, jump-none) infinite }
@keyframes ms-lamp { 0% { opacity: 1 } 100% { opacity: 0.25 } }
.ms-oven-count { position: absolute; transform: translate(-50%, -50%); font: 700 clamp(8px, 0.9vw, 13px) system-ui, sans-serif;
  color: #1f2933; text-shadow: 0 0 3px #fff, 0 0 3px #fff; white-space: nowrap }
@media (prefers-reduced-motion: reduce) { .ms-lamp.blink { animation: none } }
`

const Lamp = ({ at, state }) =>
  at && state ? (
    <span
      className={`ms-lamp${state === 'ok' ? '' : ' blink'}`}
      style={{
        left: pct(at[0]),
        top: pct(at[1]),
        background: COLORS[state],
        boxShadow: `0 0 0.6em 0.25em ${COLORS[state]}`,
      }}
    />
  ) : null

/** The oven's lamp's state from its metrics (`tolC` - its band). */
export const ovenLamp = (m, tolC = 4) => {
  if (!m) return null
  if (m.stopped) return 'alarm'
  const drying = (m.drying?.length ?? 0) > 0
  if (drying && m.tempC < m.setC - 2 * tolC) return 'alarm'
  if ((m.out?.length ?? 0) > 0 || (drying && m.door === 'open')) return 'wait'
  return 'ok'
}

/** The line's lamp from its metrics (`critical` - its process's flag). */
export const lineLamp = (m, critical) => {
  if (!m) return null
  if (critical || m.stopped) return 'alarm'
  const unload = (m.baths?.length ?? 0) + 1
  return (m.bars ?? []).some((b) => b.station === unload && !b.carried) ? 'wait' : 'ok'
}

/** The saw's lamp: a machine's blanks' bin empty - waiting for the saw. */
export const sawLamp = (mach) => {
  if (!mach?.onShift) return null
  if (mach.buttons?.stopped?.saw !== undefined) return 'alarm'
  return (mach.machines ?? []).some((x) => (x.blanks ?? 0) === 0 && x.state !== 'off')
    ? 'wait'
    : 'ok'
}

/** The oven (`m` - its metrics, `cfg` - its config, `perBar` - a bar's parts), the saw's lamp (`mach` - the
 * machining's metrics) and the line's (`line` - its metrics, `lineCritical` - its process's flag) over the shop's
 * plan (`view` "shop") or a zone's popup (`view` - its name, `spots` - its picture's hot spots: what it has of them -
 * the oven's, the lamps). */
const OvenUnit = ({ m, cfg, perBar = 0, mach, line, lineCritical, view = 'shop', spots }) => {
  const sp = (spots ?? shopSpots).oven
  const lights = (spots ?? shopSpots).lights ?? {}
  const sprite = (name) => SPRITES[`./factory-${view}-oven-${name}-0.webp`]
  const first = useClock(null)
  const skew = m?.at && first && Math.abs(first - m.at) > SKEW_MS ? first - m.at : 0
  const local = useClock(m?.endAt ? m.endAt + skew : null)
  if (!first) return null
  const t = Math.max(first, local) - skew
  const open = m?.door !== 'closed'
  const batches = m?.batches ?? 0
  const size = TIMER[view] ?? 0.05
  const at = sp ? (TIMER_AT[view] ?? sp.timer) : null
  // the parts' count right over the timer's middle (the hot spots' own point leans with the perspective)
  const countAt = sp ? [at[0], at[1] + (sp.count[1] - sp.timer[1])] : null
  return (
    <div className="ms-oven" aria-hidden="true">
      <style>{CSS + TIMER_CSS}</style>
      {m && sprite('parts') && batches > 0 && <img src={sprite('parts')} alt="" />}
      {m && sp && sprite('door') && (
        <img
          src={sprite('door')}
          alt=""
          className="ms-oven-door"
          style={{ transform: open ? `translate(${pct(sp.door[0])}, ${pct(sp.door[1])})` : 'none' }}
        />
      )}
      {m && sp && Number.isFinite(m.endAt) && m.dryS > 0 && (
        <StepTimer at={at} size={size} leftS={Math.max(0, (m.endAt - t) / 1000)} needS={m.dryS} />
      )}
      {m && sp && batches > 0 && perBar > 0 && (
        <span className="ms-oven-count" style={{ left: pct(countAt[0]), top: pct(countAt[1]) }}>
          {batches * perBar}
        </span>
      )}
      <Lamp at={lights.oven} state={ovenLamp(m, cfg?.oven?.tolC)} />
      <Lamp at={lights.saw} state={sawLamp(mach)} />
      <Lamp at={lights.line} state={lineLamp(line, lineCritical)} />
    </div>
  )
}

export default OvenUnit
