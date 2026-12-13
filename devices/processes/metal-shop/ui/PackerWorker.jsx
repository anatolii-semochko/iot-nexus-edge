import React from 'react'
import { useClock } from './StepTimer'
import { Sprite } from './LineHoist'
import shopSpots from './factory-shop.json'

// The packer on the shop's plan (2026-11-26, iot AGENTS_TO_DO.md - the user's item 8: the shop's third worker): QC's
// process plans him (quality-control packer.ts - the metrics' `packer`: his plan between his places - the oven, the
// packing room, the warehouse, the saw, through the doors). The panel only draws the plan: his way - the render's
// stops along it (the hot spots `packer.stops`, each place's stop - `packer.places`); walking - the nearest stop's
// sprite turned along his way (factory-shop-packer-<fwd|back>-<k>.webp - forward is toward the saw), at a place -
// turned to his work (factory-shop-packer-face-<k>.webp - `packer.faces`: "<place>:<what he looks at>"); what he
// carries (the dried parts' crate, the bars, the packs - factory-shop-packer-item-<k>.webp, rendered at
// `packer.home`) moved to his hands (`packer.hands`). Transforms only (compositor-only animation, iot memory).

// the plan's and the zones' popups' (the cutting room's, the oven's - his stops there only, 2026-11-27)
const SPRITES = import.meta.glob('./factory-*-packer-*.webp', { eager: true, import: 'default' })
const ITEMS = ['parts', 'bars', 'packs']
const SKEW_MS = 60_000

const CSS = `
.ms-packer { position: absolute; inset: 0; pointer-events: none; overflow: hidden }
.ms-packer img { position: absolute; left: 0; top: 0; width: 100%; height: auto }
`

const point = (pts, f) => {
  const k = Math.max(0, Math.min(pts.length - 1, f))
  const a = pts[Math.floor(k)]
  const b = pts[Math.ceil(k)]
  const s = k - Math.floor(k)
  return [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s]
}

/** The packer at `t` by his plan: his stop now (fractional) and at the segment's end, his pose's sprite, what he
 * carries, the next moment to re-render. */
export const packerAt = (p, sp, t) => {
  const stopOf = (place) => sp.places?.[place] ?? 0
  const plan = p?.plan ?? []
  const seg = plan.find((x) => x.t0 <= t && t < x.t1)
  const rest = seg ?? plan.filter((x) => x.t1 <= t).pop()
  const a = stopOf(seg ? seg.from : (rest?.to ?? p?.at))
  const b = stopOf(seg ? seg.to : (rest?.to ?? p?.at))
  const share = seg ? (t - seg.t0) / Math.max(1, seg.t1 - seg.t0) : 1
  const f = a + (b - a) * share
  const walking = seg && a !== b
  const face = sp.faces?.indexOf(`${rest?.to ?? p?.at}:${rest?.face ?? p?.face}`) ?? -1
  const pose = walking
    ? { name: b > a ? 'fwd' : 'back', k: null }
    : face >= 0
      ? { name: 'face', k: face }
      : { name: 'fwd', k: Math.round(f) }
  return {
    f,
    fEnd: walking ? b : f,
    seg,
    pose,
    carry: rest?.carry ?? null,
    nextAt: seg?.t1 ?? null,
  }
}

/** The packer (`m` - QC's metrics) over the shop's plan (`view` "shop") or a zone's popup (`view` - its name,
 * `spots` - its picture's hot spots): only where he is in the picture (its stops' sprites rendered). */
const PackerWorker = ({ m, view = 'shop', spots }) => {
  const sp = (spots ?? shopSpots).packer
  const sprite = (name, k) => SPRITES[`./factory-${view}-packer-${name}-${k}.webp`]
  const first = useClock(null)
  const skew = 0
  const plan = m?.packer
  const pre = first && sp && plan ? packerAt(plan, sp, first) : null
  const local = useClock(pre?.nextAt ?? null)
  if (!first || !sp?.stops?.length || !plan) return null
  const t = Math.max(first, local) - skew
  const w = packerAt(plan, sp, t)
  const last = sp.stops.length - 1
  const secs = w.seg && w.fEnd !== w.f ? Math.max(0, (w.seg.t1 - t) / 1000) : 0
  const move = secs > 0 ? `transform ${secs}s linear` : 'none'
  const from = point(sp.stops, w.f)
  const to = point(sp.stops, w.fEnd)
  const out = []
  if (w.pose.name === 'face') {
    const src = sprite('face', w.pose.k)
    const home = sp.stops[Math.round(w.f)]
    if (src)
      out.push(
        <Sprite
          key={`f${w.pose.k}`}
          src={src}
          home={home}
          from={home}
          to={home}
          move="none"
          shown
        />,
      )
  } else {
    // the stops his walk passes mounted, the nearest one shown
    const lo = Math.round(Math.max(0, Math.min(w.f, w.fEnd)))
    const hi = Math.round(Math.min(last, Math.max(w.f, w.fEnd)))
    const near = Math.round(w.f)
    for (let k = lo; k <= hi; k++) {
      const src = sprite(w.pose.name, k)
      if (src)
        out.push(
          <Sprite
            key={`${w.pose.name}${k}${w.seg?.t0 ?? 'rest'}`}
            src={src}
            home={sp.stops[k]}
            from={from}
            to={to}
            move={move}
            shown={k === near}
          />,
        )
    }
  }
  // what he carries - with him only (not where his own sprite is not in the picture)
  const item = w.carry && out.length ? ITEMS.indexOf(w.carry) : -1
  if (item >= 0 && sprite('item', item) && sp.hands?.length)
    out.push(
      <Sprite
        key={`i${item}${w.seg?.t0 ?? 'rest'}`}
        src={sprite('item', item)}
        home={sp.home}
        from={point(sp.hands, w.f)}
        to={point(sp.hands, w.fEnd)}
        move={move}
        shown
      />,
    )
  return (
    <div className="ms-packer" aria-hidden="true">
      <style>{CSS}</style>
      {out}
    </div>
  )
}

export default PackerWorker
