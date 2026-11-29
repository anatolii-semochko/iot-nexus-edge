import React from 'react'
import { useClock } from './StepTimer'
import { Sprite } from './LineHoist'
import lineSpots from './factory-line.json'
import shopSpots from './factory-shop.json'

// The anodizing line's cart and worker (2026-11-23 the cart, 2026-11-25 the worker; 2026-11-26, step A5 - the
// automation waits for a person, iot AGENTS_TO_DO.md): the line's process plans them (anodizing-line crew.ts - the
// metrics' `crew`: each one's plan, the places in metres along the line) - a new bar's parts on the cart at its rest
// (the unload tray), the cart and the worker to the load tray, the parts leave the cart, he turns to the tray, they
// are on the bar; a finished bar's parts off the bar onto the cart, both to the oven, the parts into it, he closes
// its door. The panel only draws the plans: a place's metres - the cart's stops (half the line's pitch apart). The
// dried batches waiting to be packed - crates on the shelf by the oven's door (the plan).
//
// The sprites - the cart (factory-<view>-cart[-full]-<k>.webp) and the worker (factory-<view>-lineworker-<right|
// left|work>-<k>.webp) rendered at each stop (their own perspective, the scene round them hiding them), the nearest
// stop's one shown, moved by transforms only (compositor-only animation, iot memory); beyond the picture's last stop
// (the line's popup - at the oven) not shown. The worker under the cart.

const SPRITES = import.meta.glob('./factory-*-{cart,cart-full,shelf,lineworker}-*.webp', {
  eager: true,
  import: 'default',
})
const sprite = (view, name, k) => SPRITES[`./factory-${view}-${name}-${k}.webp`]

const CSS = `
.ms-cart { position: absolute; inset: 0; pointer-events: none; overflow: hidden }
.ms-cart img { position: absolute; left: 0; top: 0; width: 100%; height: auto }
`

// a client clock further off the server's than this is corrected by the update's own time (`hoist.at`)
const SKEW_MS = 60_000

const point = (stops, f) => {
  const k = Math.max(0, Math.min(stops.length - 1, f))
  const a = stops[Math.floor(k)]
  const b = stops[Math.ceil(k)]
  const s = k - Math.floor(k)
  return [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s]
}

/** A mover at `t` by its plan (`p` - the metrics' person: `plan`, `at`), `stopOf(place)` - a place's stop: its stop
 * now (fractional) and at the segment's end, the segment, the next moment to re-render. */
const moverAt = (p, stopOf, t) => {
  const plan = p?.plan ?? []
  const seg = plan.find((x) => x.t0 <= t && t < x.t1)
  if (!seg) {
    const last = plan.filter((x) => x.t1 <= t).pop()
    const f = stopOf(last?.to ?? p?.at)
    return { f, fEnd: f, seg: null, rest: last ?? { face: p?.face, carry: null }, nextAt: null }
  }
  const a = stopOf(seg.from)
  const b = stopOf(seg.to)
  const share = (t - seg.t0) / Math.max(1, seg.t1 - seg.t0)
  return { f: a + (b - a) * share, fEnd: b, seg, rest: seg, nextAt: seg.t1 }
}

/** The sprites of a mover at stop `f` heading for `fEnd` by `endAt` (`name` - the sprites' name): the nearest
 * stop's one shown, those the walk passes mounted. */
const moverSprites = (view, name, stops, m, t, key) => {
  const last = stops.length - 1
  if (m.f > last + 0.25 || m.f === null || !Number.isFinite(m.f)) return []
  const secs = m.seg && m.fEnd !== m.f ? Math.max(0, (m.seg.t1 - t) / 1000) : 0
  const move = secs > 0 ? `transform ${secs}s linear` : 'none'
  const near = Math.round(Math.min(last, m.f))
  const from = point(stops, m.f)
  const to = point(stops, Math.min(last, m.fEnd))
  const lo = Math.round(Math.max(0, Math.min(m.f, m.fEnd)))
  const hi = Math.round(Math.min(last, Math.max(m.f, m.fEnd)))
  const out = []
  for (let k = lo; k <= hi; k++) {
    const src = sprite(view, name, k)
    if (src)
      out.push(
        <Sprite
          key={`${key}${name}${k}${m.seg?.t0 ?? 'rest'}`}
          src={src}
          home={stops[k]}
          from={from}
          to={to}
          move={move}
          shown={k === near}
        />,
      )
  }
  return out
}

// the worker's pose by what he faces (the line's trays - turned to them, the cart - to us, the oven - right)
const FACE_POSE = { line: 'work', cart: 'front', oven: 'right' }

/** The cart and the worker (`m` - the line's metrics) and, on the plan, the shelf's crates (`qc` - the QC's
 * metrics). */
const LineCart = ({ m, qc, view = 'line' }) => {
  const spots = view === 'shop' ? shopSpots : lineSpots
  const cs = spots.cart
  const ws = spots.lineWorker
  const first = useClock(null)
  const crew = m?.crew
  const at = m?.hoist?.at
  const skew = at && first && Math.abs(first - at) > SKEW_MS ? first - at : 0
  // a place's stop: its metres over half the line's pitch
  const half = (m?.hoist?.pitchMm ?? 900) / 1000 / 2
  const stopOf = (place) => (crew?.places?.[place] ?? 0) / half
  const pre =
    first && crew
      ? [moverAt(crew.cart, stopOf, first - skew), moverAt(crew.worker, stopOf, first - skew)]
      : []
  const next = Math.min(...pre.map((x) => x.nextAt ?? Infinity))
  const local = useClock(Number.isFinite(next) ? next + skew : null)
  if (!first) return null
  const t = Math.max(first, local) - skew
  // the dried batches waiting at QC - two crates each (the packer's shelf - a manned shop's)
  const batches = qc
    ? qc.packer
      ? (qc.shelf?.length ?? 0)
      : (qc.queue?.length ?? 0) + (qc.current ? 1 : 0)
    : 0
  const crates = Math.min(spots.shelf ?? 0, batches * 2)
  const shelf = Array.from({ length: crates }, (_, k) => sprite(view, 'shelf', k)).filter(Boolean)
  let cart = []
  let worker = []
  if (crew && cs?.stops?.length) {
    const c = moverAt(crew.cart, stopOf, t)
    cart = moverSprites(view, c.rest?.carry === 'parts' ? 'cart-full' : 'cart', cs.stops, c, t, 'c')
  }
  if (crew && ws?.stops?.length) {
    const w = moverAt(crew.worker, stopOf, t)
    const walking = w.seg && w.fEnd !== w.f
    const pose = walking ? (w.fEnd > w.f ? 'right' : 'left') : (FACE_POSE[w.rest?.face] ?? 'work')
    // the working pose only where it is rendered (the trays, the oven) - else turned the way he came
    const k = Math.round(w.f)
    const ok = (pose !== 'work' && pose !== 'front') || sprite(view, `lineworker-${pose}`, k)
    worker = moverSprites(view, `lineworker-${ok ? pose : 'right'}`, ws.stops, w, t, 'w')
  }
  if (!cart.length && !worker.length && !shelf.length) return null
  return (
    <div className="ms-cart" aria-hidden="true">
      <style>{CSS}</style>
      {shelf.map((src) => (
        <img key={src} src={src} alt="" />
      ))}
      {worker}
      {cart}
    </div>
  )
}

export default LineCart
