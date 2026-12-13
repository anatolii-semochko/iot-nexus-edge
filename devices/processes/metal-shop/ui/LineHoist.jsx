import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import StepTimer, { TIMER_CSS, useClock } from './StepTimer'
import { packageT } from 'src/i18n'
import lineSpots from './factory-line.json'
import shopSpots from './factory-shop.json'
// the package's words (its own locales/, then the core's)
const tr = packageT('metal-shop')

// The anodizing line's moving hoist over its picture (2026-11-19, iot AGENTS_TO_DO.md - "the hoist moves"): the
// picture has the line's gantry alone; the carriage, the hoist's bar and the bars resting in the baths are
// sprites rendered with the same camera (factory-<view>-<sprite>.webp - each the picture's full frame), moved to
// their places by transforms only (compositor-only animation, iot memory). The places - the render's
// `hoist.stations` (each its carriage, raised bar and bar-down point, in the picture's shares). Two views: the
// line's popup ("line") and the shop's plan ("shop").
//
// The process sends its move as a timeline (`hoist.plan` - each phase's end and the carriage's travel,
// anodizing-line model.ts hoistPlan): the panel plays it on its own clock, one phase after another - the
// carriage travels only with the bar up, the bar goes up and down only with the carriage standing (the user,
// 2026-11-19: snapshots of the state made the two overlap whenever an update skipped a phase). Each sprite is
// rendered at every station too (factory-<view>-<sprite>-<k>.webp - its own perspective): the nearest station's
// one is shown, switched at the half-way point - never two at once (a cross-fade doubled the carriage). The bar
// under the liquid is cut away at the bath's surface while it goes in or out; the gantry's front rail and posts
// (factory-<view>-rail.webp) lie over the bar and its cables, which hang behind them. Over each bar in a bath -
// its step's timer: a ring with a cut at its start, done (green) and left (yellow), the seconds left, counted to
// the bar's `doneAt` on the panel's clock.

const SPRITES = import.meta.glob('./factory-*-{carriage,bar-up,bar-down,rail}*.webp', {
  eager: true,
  import: 'default',
})

/** A view's sprites and stations; `home` - the station the sprites were rendered at (the nearest to `at`). */
const geometry = (view, spots) => {
  const stations = spots.hoist?.stations ?? []
  const at = spots.hoist?.at ?? [0.5, 0.3]
  const home = stations.reduce(
    (best, st, k) =>
      Math.abs(st.car[0] - at[0]) < Math.abs(stations[best].car[0] - at[0]) ? k : best,
    0,
  )
  const sprite = (name, k) =>
    SPRITES[
      k === undefined ? `./factory-${view}-${name}.webp` : `./factory-${view}-${name}-${k}.webp`
    ]
  // the carriage's and the raised bar's sprites at `sub` stops a pitch (stop j - station j / sub; 2026-11-23), the
  // bar down's at the stations
  const sub = spots.hoist?.sub ?? 1
  const stops = (name) => (name === 'bar-down' ? 1 : sub)
  const count = (name) => (stations.length - 1) * stops(name) + 1
  // the per-stop sprites - only when every stop has its own
  const perStation = (name) =>
    stations.length > 0 &&
    Array.from({ length: count(name) }, (_, k) => k).every((k) => sprite(name, k))
  return { stations, home, sprite, perStation, stops, count, fronts: spots.fronts ?? [] }
}
// the step timers: at a station's point `kind` moved by `dy` (the picture's shares), `size` - a bath's pitch share.
// The line's popup tags each bath over its back edge, so the timers go on the baths' front walls there.
const TIMERS = {
  // the front's middle, between the heater's coil and the service marks (BathFronts.jsx)
  line: { kind: 'down', dy: 0.131, size: 0.32 },
  shop: { kind: 'up', dy: 0, size: 0.5 },
}
const VIEWS = {
  line: { ...geometry('line', lineSpots), timer: TIMERS.line },
  shop: { ...geometry('shop', shopSpots), timer: TIMERS.shop },
}

const CSS = `
.ms-hoist { position: absolute; inset: 0; pointer-events: none; overflow: hidden; container-type: inline-size }
.ms-hoist .ms-step-name { position: absolute; white-space: nowrap; font: 700 clamp(7px, 0.85cqw, 13px) system-ui, sans-serif;
  color: #1f2933; text-shadow: 0 0 3px #fff, 0 0 3px #fff, 0 0 2px #fff }
.ms-hoist img, .ms-hoist .ms-layer { position: absolute; left: 0; top: 0; width: 100% }
.ms-hoist img { height: auto }
.ms-hoist .ms-layer { height: 100% }
.ms-hoist .ms-clip { position: absolute; inset: 0 }
.ms-hoist .ms-cable { position: absolute; width: 2px; background: #5c636a; transform-origin: top center }
`

// the cut under the liquid between a station's bar-down (0) and raised-bar (1) points: just under the bar's end
// hooks resting on the rims (their bottom 0.40 m; the bath's top 0.412 m) - the bar's ends look the same moving
// and resting (the user, 2026-11-20); the bar 0.45 m down, 1.05 m up (images/dashboard/v2/make_folder_renders.py)
const SURFACE = -(0.45 - 0.395) / (1.05 - 0.45)
// a client clock further off the server's than this is corrected by the update's own time (`hoist.at`)
const SKEW_MS = 60_000
// the cable's top under the carriage's point (the picture's share)
const CABLE_TOP = 0.012

/** A station's point (`kind` - "car", "up", "down") at a fractional station (between two - interpolated). */
const point = (stations, f, kind) => {
  const k = Math.max(0, Math.min(stations.length - 1, f))
  const a = stations[Math.floor(k)][kind]
  const b = stations[Math.ceil(k)][kind]
  const t = k - Math.floor(k)
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
}

/** A full-frame layer's transform: from its home point to `to` (both in the picture's shares). */
const shift = (home, to) => `translate(${(to[0] - home[0]) * 100}%, ${(to[1] - home[1]) * 100}%)`

/** One station's sprite: mounted where the piece is now (`from`), moved to `to` over `move` (the cart's and the
 * CNC worker's too - LineCart.jsx, CncWorker.jsx). `children` instead of `src` - a full-frame layer moved the same
 * (the hoist's cable - one with its carriage's sprite). */
export const Sprite = ({ src, home, from, to, move, shown, children }) => {
  const ref = useRef(null)
  const [started, setStarted] = useState(false)
  useLayoutEffect(() => {
    // the first place laid out (a reflow) before the move starts - not on the next frame: a hidden tab has none,
    // a sprite mounted there stood still while the rest moved (the cable apart from its carriage, 2026-11-25)
    ref.current?.getBoundingClientRect()
    // deliberate: the first place laid out, then the move - one extra render on mount, never a cascade
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStarted(true)
  }, [])
  const style = {
    transform: shift(home, started ? to : from),
    opacity: shown ? 1 : 0,
    transition: started ? move : 'none',
  }
  return children ? (
    <div ref={ref} className="ms-layer" style={style}>
      {children}
    </div>
  ) : (
    <img ref={ref} src={src} alt="" style={style} />
  )
}

/** The hoist's cable at a carriage's stop (`home` - its point under the carriage): its full length to the bar down
 * (`full`), scaled to the bar's height (`from` - now, `to` - at the phase's end). */
const Cable = ({ home, full, from, to, move }) => {
  const ref = useRef(null)
  const [started, setStarted] = useState(false)
  useLayoutEffect(() => {
    ref.current?.getBoundingClientRect()
    // deliberate: the first place laid out, then the move - one extra render on mount, never a cascade
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStarted(true)
  }, [])
  return (
    <div
      ref={ref}
      className="ms-cable"
      style={{
        left: `${home[0] * 100}%`,
        top: `${(home[1] + CABLE_TOP) * 100}%`,
        height: `${full * 100}%`,
        transform: `scaleY(${started ? to : from})`,
        transition: started ? move : 'none',
      }}
    />
  )
}

/** A sprite moved from `from` to `to` (a station's points of `kind`) over `move` (a CSS transition): when each station
 * has its own sprite, only station `near`'s one is shown (switched, not faded); else the one rendered at the home one.
 * Only the stations this phase passes (`span` - the lowest and the highest) are mounted (2026-11-21: all ten stations'
 * full-frame sprites of each piece, on the plan and in the line's popup, ran a GPU out of its layers' memory - the
 * plan went blank). */
const Moving = ({ g, name, kind, from, to, f, span, move, layer }) => {
  if (!g.perStation(name))
    return (
      <img
        src={g.sprite(name)}
        alt=""
        style={{ transform: shift(g.stations[g.home][kind], to), transition: move }}
      />
    )
  // the stops: `n` a pitch; the one nearest to the piece shown, those this phase passes mounted
  const n = g.stops(name)
  const near = Math.round(f * n)
  const out = []
  for (let k = Math.round(span[0] * n); k <= Math.round(span[1] * n); k++)
    out.push(
      <Sprite
        key={k}
        src={g.sprite(name, k)}
        home={point(g.stations, k / n, kind)}
        from={from}
        to={to}
        move={move}
        shown={k === near}
      >
        {layer?.(point(g.stations, k / n, kind))}
      </Sprite>,
    )
  return out
}

/**
 * The hoist at `t` (the server's ms) from its timeline: the phase, the carriage's station (fractional) now and
 * at the phase's end, the bar's lift (0 - down, 1 - up) now and at the end, the next moment to re-render.
 */
const hoistAt = (h, pitch, t, sub = 1) => {
  const plan = Array.isArray(h.plan) ? h.plan : []
  const k = plan.findIndex((p) => p.endAt > t)
  if (k < 0) {
    const last = plan[plan.length - 1]
    const f = (last ? last.toMm : h.posMm) / pitch
    return { phase: null, ended: !!last, f, fEnd: f, lift: 0, liftEnd: 0, nextAt: null }
  }
  const p = plan[k]
  const start = k === 0 ? (h.at ?? t) : plan[k - 1].endAt
  const share = p.endAt > start ? Math.min(1, Math.max(0, (t - start) / (p.endAt - start))) : 1
  const f = (p.fromMm + (p.toMm - p.fromMm) * share) / pitch
  const fEnd = p.toMm / pitch
  const LIFT = {
    'to-pick': [0, 0],
    wait: [0, 0],
    'lift-up': [0, 1],
    drip: [1, 1],
    carry: [1, 1],
    'lift-down': [1, 0],
  }
  const [l0, l1] = LIFT[p.state] ?? [0, 0]
  // the next half-way point between two stations on a travel
  let nextAt = p.endAt
  if (p.toMm !== p.fromMm) {
    const dir = Math.sign(fEnd - f)
    // the next switch of the shown stop: half-way between two stops (`sub` a pitch)
    const half = (dir > 0 ? Math.floor(f * sub + 0.5) + 0.5 : Math.ceil(f * sub - 0.5) - 0.5) / sub
    if ((half - f) * dir > 0 && (fEnd - half) * dir > 0) {
      const at = start + ((half * pitch - p.fromMm) / (p.toMm - p.fromMm)) * (p.endAt - start)
      nextAt = Math.min(nextAt, Math.ceil(at) + 1)
    }
  }
  return { phase: p, ended: false, f, fEnd, lift: l0 + (l1 - l0) * share, liftEnd: l1, nextAt }
}

const LineHoist = ({ m, view = 'line', perBar = 0 }) => {
  const g = VIEWS[view] ?? VIEWS.line
  const h = m?.hoist
  const pitch = h?.pitchMm || 900
  const local = useClock(null)
  // the server's clock: the client's, unless it is far off the update's own time
  const skew = h?.at && local && Math.abs(local - h.at) > SKEW_MS ? local - h.at : 0
  const pre = h && local ? hoistAt(h, pitch, local - skew, g.stops('carriage')) : null
  // the worker's turn to the cart at the unload tray after this update - the bar's parts off it then (the line's
  // next update a moment later; 2026-11-30, the user: the parts seen in the tray while he loaded the oven)
  const offAt =
    (m?.crew?.worker?.plan ?? []).find(
      (x) => x.from === 'unload' && x.to === 'unload' && x.face === 'cart' && h?.at && x.t0 > h.at,
    )?.t0 ?? null
  const wakes = [pre?.nextAt, offAt].filter((x) => x != null && local && x > local - skew)
  const now = useClock(wakes.length ? Math.min(...wakes) + skew : null)
  // the first frame stands where the hoist is now; the transitions to the phase's end start from the next one
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (!local || ready) return undefined
    const frame = requestAnimationFrame(() => setReady(true))
    return () => cancelAnimationFrame(frame)
  }, [local, ready])
  const { stations: STATIONS, home: HOME, sprite } = g
  if (!h || !local || STATIONS.length < 2 || !sprite('carriage')) return null
  const t = Math.max(local, now) - skew
  const s = hoistAt(h, pitch, t, g.stops('carriage'))
  const secs = s.phase ? Math.max(0, (s.phase.endAt - t) / 1000) : 0
  const move = ready && secs > 0 ? `transform ${secs}s linear` : 'none'
  const near = Math.max(0, Math.min(STATIONS.length - 1, Math.round(s.f)))
  // the carriage and the bar: at the phase's end (a CSS transition takes them there over its time left)
  const fTo = ready ? s.fEnd : s.f
  const lTo = ready ? s.liftEnd : s.lift
  const car = point(STATIONS, fTo, 'car')
  const shown = s.phase !== null && s.phase.state !== 'to-pick' && s.phase.state !== 'wait'
  const up = point(STATIONS, fTo, 'up')
  const dn = point(STATIONS, fTo, 'down')
  const barAt = [dn[0] + (up[0] - dn[0]) * lTo, dn[1] + (up[1] - dn[1]) * lTo]
  // where the pieces are now - a sprite mounted mid-phase starts there; the stations this phase passes
  const carNow = point(STATIONS, s.f, 'car')
  const upNow = point(STATIONS, s.f, 'up')
  const dnNow = point(STATIONS, s.f, 'down')
  const barNow = [
    dnNow[0] + (upNow[0] - dnNow[0]) * s.lift,
    dnNow[1] + (upNow[1] - dnNow[1]) * s.lift,
  ]
  const span = [
    Math.max(0, Math.min(s.f, s.fEnd)),
    Math.min(STATIONS.length - 1, Math.max(s.f, s.fEnd)),
  ]
  const H = STATIONS[HOME]
  // the cable: from under the carriage to the bar - its full length (the bar down), scaled to the bar's height;
  // moved with the carriage's sprites (one with each - never apart from it, 2026-11-25)
  const full = Math.max(0.001, H.down[1] - H.car[1] - CABLE_TOP)
  const scale = Math.max(0, barAt[1] - car[1] - CABLE_TOP) / full
  const scaleNow = Math.max(0, barNow[1] - carNow[1] - CABLE_TOP) / full
  const cable = (home) => <Cable home={home} full={full} from={scaleNow} to={scale} move={move} />
  // the bar going in or out of a bath or a load / unload tray (empty baths - their walls hide it the same, 2026-11-25):
  // cut at the liquid's surface (a station's line, the bar's plane)
  const lifting = s.phase && (s.phase.state === 'lift-up' || s.phase.state === 'lift-down')
  const st = STATIONS[near]
  const surface = st.down[1] + (st.up[1] - st.down[1]) * SURFACE
  // the load / unload trays hold no liquid (the user, 2026-11-26 - the bars sank under an unseen surface there): the
  // bar seen inside them from above, cut only by their front wall's top (the baths' fronts' - the same line and height)
  const last = STATIONS.length - 1
  const rim = (station) => {
    const f = g.fronts[station === 0 ? 0 : g.fronts.length - 1]
    return f ? Math.max(f[2][1], f[3][1]) : null
  }
  const cutAt = (station) => (station === 0 || station === last ? rim(station) : null)
  const trayCut = cutAt(near)
  const clip = lifting ? `inset(0 0 ${(1 - (trayCut ?? surface)) * 100}% 0)` : 'none'
  // the bars resting in the baths - all but the one on the hoist now; the moved one in its new bath while the
  // next update is not there yet (the timeline played out)
  const onHoist = h.bar ?? null
  const resting = (m.bars ?? []).filter(
    (b) =>
      b.station !== null &&
      !(onHoist && b.id === onHoist && (shown || s.ended)) &&
      !(b.carried && !s.ended),
  )
  // the unload tray too while the bar is still there (2026-11-30, the user: it vanished there till the hoist left -
  // the hoist keeps naming its last bar; once the worker took it off, it is gone from the line's bars)
  if (
    s.ended &&
    onHoist &&
    h.to > 0 &&
    (h.to < STATIONS.length - 1 || (m.bars ?? []).some((b) => b.id === onHoist))
  )
    resting.push({ id: onHoist, station: h.to, needMin: 0 })
  const shownResting =
    offAt != null && t >= offAt ? resting.filter((b) => b.station !== last) : resting
  const T = g.timer
  const size = Math.abs(STATIONS[2].car[0] - STATIONS[1].car[0]) * T.size
  return (
    <div className="ms-hoist" aria-hidden="true">
      <style>{CSS + TIMER_CSS}</style>
      {shownResting.map((b) => {
        // in a tray - the raised bar's sprite (its parts seen) lowered to the tray, cut by its front wall
        const cut = cutAt(b.station)
        const up = g.perStation('bar-up') ? sprite('bar-up', b.station * g.stops('bar-up')) : null
        if (cut !== null && up && STATIONS[b.station])
          return (
            <div
              key={b.id}
              className="ms-clip"
              style={{ clipPath: `inset(0 0 ${(1 - cut) * 100}% 0)` }}
            >
              <img
                src={up}
                alt=""
                style={{ transform: shift(STATIONS[b.station].up, STATIONS[b.station].down) }}
              />
            </div>
          )
        return (
          <img
            key={b.id}
            src={g.perStation('bar-down') ? sprite('bar-down', b.station) : sprite('bar-down')}
            alt=""
            style={
              g.perStation('bar-down')
                ? undefined
                : { transform: shift(H.down, STATIONS[b.station]?.down ?? H.down) }
            }
          />
        )
      })}
      <div className="ms-clip" style={{ clipPath: clip, opacity: shown ? 1 : 0 }}>
        {g.perStation('carriage') ? (
          <Moving
            g={g}
            name="carriage"
            kind="car"
            from={carNow}
            to={car}
            f={s.f}
            span={span}
            move={move}
            layer={cable}
          />
        ) : (
          <Sprite home={H.car} from={carNow} to={car} move={move} shown>
            {cable(H.car)}
          </Sprite>
        )}
        <div className="ms-layer">
          <Moving
            g={g}
            name="bar-up"
            kind="up"
            from={barNow}
            to={barAt}
            f={s.f}
            span={span}
            move={move}
          />
        </div>
      </div>
      {sprite('rail') && <img src={sprite('rail')} alt="" />}
      <Moving
        g={g}
        name="carriage"
        kind="car"
        from={carNow}
        to={car}
        f={s.f}
        span={span}
        move={move}
      />
      {/* the step timers - over everything (the carriage passes over the baths' points) */}
      {shownResting.map((b) => {
        const at0 = STATIONS[b.station]
        if (!at0 || !(b.needMin > 0)) return null
        const needS = b.needMin * 60
        const leftS = Math.max(
          0,
          Number.isFinite(b.doneAt)
            ? (b.doneAt - t) / 1000
            : (b.leftS ?? needS - b.elapsedMin * 60),
        )
        const at = [at0[T.kind][0], at0[T.kind][1] + T.dy]
        // over the timer - the step's name and the bar's parts (the user, 2026-11-26: "Травлення (20)")
        return (
          <React.Fragment key={b.id}>
            <StepTimer at={at} size={size} leftS={leftS} needS={needS} />
            {b.bath && (
              <span
                className="ms-step-name"
                style={{
                  left: `${at[0] * 100}%`,
                  top: `${at[1] * 100}%`,
                  transform: `translate(-50%, calc(-100% - ${size * 50}cqw))`,
                }}
              >
                {perBar > 0 ? `${tr(b.bath)} (${perBar})` : tr(b.bath)}
              </span>
            )}
          </React.Fragment>
        )
      })}
    </div>
  )
}

export default LineHoist
