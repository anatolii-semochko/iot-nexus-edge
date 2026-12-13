import React from 'react'
import shopSpots from './factory-shop.json'
import { barScales } from './useLine'

// The stock on the shop's plan (2026-11-27, iot AGENTS_TO_DO.md - the packs and the bars come and go): the picture
// has the pallets and the racks empty; what lies on them - sprites rendered with the same camera (each the picture's
// full frame, the scene round it hiding it), shown by the metrics (the hot spots `stock` - each group's count):
//  - the packing room's pallet - a carton each pack made (QC's `packs`), factory-shop-packs-<k>.webp;
//  - the warehouse's pallets - a layer of 4 cartons each 4 packs stored (QC's `store`), factory-shop-pallets-<k>.webp;
//  - the warehouse's rack - its bar stock a level of 4 bars each share of its scale (the gauge's - useLine
//    barScales), factory-shop-stock-<k>.webp;
//  - the cutting room's rack - its bars the same (the saw's rack, a manned saw's), factory-shop-rack-<k>.webp.
// The sprites in their render order - the back ones first, the lower first (each one hides what is behind it). Two
// layers (`part`): "back" - the racks (along the back walls, under the packer), "front" - the pallets (he walks
// behind them). A shop without the packer: its pallets half full, its saw's rack full (still pictures).

// the plan's and the cutting room's popup's (its rack, 2026-11-27)
const SPRITES = import.meta.glob('./factory-*-{packs,pallets,stock,rack}-*.webp', {
  eager: true,
  import: 'default',
})
const PACKS_PER_LAYER = 4

const CSS = `
.ms-stock { position: absolute; inset: 0; pointer-events: none; overflow: hidden }
.ms-stock img { position: absolute; left: 0; top: 0; width: 100%; height: auto }
`

// a share of `n` places (any stock at all - one at least)
const share = (value, max, n) =>
  value > 0 && max > 0 ? Math.max(1, Math.min(n, Math.round((value / max) * n))) : 0

/** The plan's stock (`qc` - QC's metrics, `mach` - the machining's) - its `part` ("back" or "front"); a zone's
 * popup's (`view` - its name, `spots` - its picture's hot spots: the groups it has). */
const ShopStock = ({ qc, mach, part, view = 'shop', spots }) => {
  const n = (spots ?? shopSpots).stock
  const sprite = (name, k) => SPRITES[`./factory-${view}-${name}-${k}.webp`]
  if (!n) return null
  const shown = []
  const add = (name, count) => {
    for (let k = 0; k < Math.min(count, n[name] ?? 0); k++) {
      const src = sprite(name, k)
      if (src) shown.push(src)
    }
  }
  if (part === 'front' && qc) {
    if (qc.packer) {
      add('packs', qc.packs?.packs ?? 0)
      add('pallets', Math.ceil((qc.store?.packs ?? 0) / PACKS_PER_LAYER))
    } else add('pallets', Math.ceil((n.pallets ?? 0) / 2))
  }
  if (part === 'back' && mach?.stock) {
    const s = barScales(mach, qc)
    add('stock', share(s.total, s.stockMax, n.stock ?? 0))
    add('rack', mach.sawStock ? share(s.saw, s.sawMax, n.rack ?? 0) : (n.rack ?? 0))
  }
  if (!shown.length) return null
  return (
    <div className="ms-stock" aria-hidden="true">
      <style>{CSS}</style>
      {shown.map((src) => (
        <img key={src} src={src} alt="" />
      ))}
    </div>
  )
}

export default ShopStock
