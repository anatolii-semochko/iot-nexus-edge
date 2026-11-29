import React from 'react'
import { useClock } from './StepTimer'
import { Sprite } from './LineHoist'
import cncSpots from './factory-cnc.json'
import shopSpots from './factory-shop.json'

// The CNC operator (2026-11-24, iot AGENTS_TO_DO.md - the factory's visualization, the CNC room; the user's mockup
// Downloads/bugs/new/CNC-1.png): the render's poses (factory-<view>-cnc-worker-<k>.webp, the scene round each
// hiding him - the bench in front of his legs; no shadow): by CNC 1 or by CNC 2, looking at his machine, at the
// finished parts' tray (from CNC 1's place) or at the saw's blanks' bin (from CNC 2's), walking either way. The
// poses' feet - the hot spots `worker`; what he carries - the blank's and the part's sprites (factory-<view>-cnc-
// <blank|part>-0.webp, rendered at `carry.home`) moved between the bin, his hands (`hands`, the part higher -
// `handsPart`), the machine's window and the tray. Transforms only (compositor-only animation, iot memory).
//
// What he does - the machining process's plan (2026-11-26, step A4: the machines wait for him - the metrics'
// `operator.plan`, lib/person.ts): its segments - a walk between his places (cnc1, cnc2) or a stay turned to
// something, what he carries, a thing moved. The panel only draws it.

const SPRITES = import.meta.glob('./factory-*-cnc-{worker,blank,part}-*.webp', {
  eager: true,
  import: 'default',
})
const sprite = (view, name, k) => SPRITES[`./factory-${view}-cnc-${name}-${k}.webp`]
const SPOTS = { cnc: cncSpots, shop: shopSpots }

const CSS = `
.ms-worker { position: absolute; inset: 0; pointer-events: none; overflow: hidden }
.ms-worker img { position: absolute; left: 0; top: 0; width: 100%; height: auto }
`

const lerp = (a, b, s) => [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s]
// a client clock further off the server's than this is corrected by the update's own time (`at`)
const SKEW_MS = 60_000
// the process's places - the poses' places
const POS = { cnc1: 0, cnc2: 1 }

/** The sprite and the points at `t` by the operator's plan: `{ k, from, to, secs, item }` - pose `k`, his feet
 * now and at the segment's end, the segment's time left; `item` - what moves ({ name, from, to } points). */
export const operatorAt = (op, sp, t) => {
  const poses = sp.worker
  const idx = (pos, face) => poses.findIndex((p) => p.pos === pos && p.face === face)
  const hands = (pos, name) =>
    (name === 'part' && sp.handsPart?.length ? sp.handsPart : sp.hands)[pos]
  const point = (key, pos, name) =>
    key === 'hands'
      ? hands(pos, name)
      : key === 'bin'
        ? sp.carry.bin
        : key === 'tray'
          ? sp.carry.tray
          : key.startsWith('window:')
            ? (sp.carry.windows[Number(key.slice(7))] ?? sp.carry.windows[0])
            : null
  const plan = op?.plan ?? []
  const seg = plan.find((x) => x.t0 <= t && t < x.t1)
  if (!seg) {
    // between his tasks - as he stands
    const pos = POS[op?.at] ?? 0
    const k = idx(pos, op?.face ?? 'parts')
    const at = poses[k >= 0 ? k : idx(0, 'parts')]?.at
    return at
      ? { k: k >= 0 ? k : idx(0, 'parts'), from: at, to: at, secs: 0, item: null, key: 'rest' }
      : null
  }
  const share = (t - seg.t0) / Math.max(1, seg.t1 - seg.t0)
  const secs = Math.max(0, (seg.t1 - t) / 1000)
  const a = POS[seg.from] ?? 0
  const b = POS[seg.to] ?? 0
  if (a === b) {
    const k = Math.max(0, idx(b, seg.face ?? 'cnc'))
    const at = poses[k].at
    const item = seg.move
      ? {
          name: seg.move.item,
          from: lerp(
            point(seg.move.from, b, seg.move.item),
            point(seg.move.to, b, seg.move.item),
            share,
          ),
          to: point(seg.move.to, b, seg.move.item),
        }
      : seg.carry
        ? { name: seg.carry, from: hands(b, seg.carry), to: hands(b, seg.carry) }
        : null
    return { k, from: at, to: at, secs, item, key: `${seg.t0}`, nextAt: seg.t1 }
  }
  // a walk: past the bench's end - the other place's walking pose (the bench hides his legs over it)
  const [A, B] = [poses[idx(a, 'right')], poses[idx(b, 'right')]]
  const dir = B.xy[0] > A.xy[0] ? 'right' : 'left'
  const c = Math.min(1, Math.max(0, (sp.benchEnd - A.xy[0]) / (B.xy[0] - A.xy[0])))
  const [s0, s1, onBench] = share < c ? [0, c, a === 0] : [c, 1, a !== 0]
  const k = idx(onBench ? 0 : 1, dir)
  const part = Math.min(1, Math.max(0, (share - s0) / Math.max(1e-6, s1 - s0)))
  const p0 = lerp(A.at, B.at, s0)
  const p1 = lerp(A.at, B.at, s1)
  const legMs = (seg.t1 - seg.t0) * (s1 - s0)
  const item = seg.carry
    ? {
        name: seg.carry,
        from: lerp(hands(a, seg.carry), hands(b, seg.carry), share),
        to: lerp(hands(a, seg.carry), hands(b, seg.carry), s1),
      }
    : null
  return {
    k,
    from: lerp(p0, p1, part),
    to: p1,
    secs: Math.max(0, (legMs * (1 - part)) / 1000),
    item,
    key: `${seg.t0}-${s0}`,
    nextAt: seg.t0 + (seg.t1 - seg.t0) * s1,
  }
}

/** The CNC operator and what he carries over the zone's picture or the plan (`m` - the machining's metrics). */
const CncWorker = ({ m, view = 'cnc' }) => {
  const sp = SPOTS[view]
  const first = useClock(null)
  const at = m?.at
  const skew = at && first && Math.abs(first - at) > SKEW_MS ? first - at : 0
  const ok = first && sp?.worker?.length && sp.carry && m?.onShift && m.operator
  // a render at each segment's (a walk's leg's) end - its pose changes there
  const pre = ok ? operatorAt(m.operator, sp, first - skew) : null
  const local = useClock(pre?.nextAt ? pre.nextAt + skew : null)
  if (!ok) return null
  const t = Math.max(first, local) - skew
  const w = operatorAt(m.operator, sp, t)
  if (!w || w.k < 0 || !sprite(view, 'worker', w.k)) return null
  const item = w.item && sprite(view, w.item.name, 0) ? w.item : null
  return (
    <div className="ms-worker" aria-hidden="true">
      <style>{CSS}</style>
      <Sprite
        key={`w${w.k}${w.key}`}
        src={sprite(view, 'worker', w.k)}
        home={sp.worker[w.k].at}
        from={w.from}
        to={w.to}
        move={`transform ${w.secs}s linear`}
        shown
      />
      {item && (
        <Sprite
          key={`i${item.name}${w.key}`}
          src={sprite(view, item.name, 0)}
          home={sp.carry.home}
          from={item.from}
          to={item.to}
          move={`transform ${w.secs}s linear`}
          shown
        />
      )}
    </div>
  )
}

export default CncWorker
