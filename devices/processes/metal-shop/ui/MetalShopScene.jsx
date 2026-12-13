import React, { useState } from 'react'
import { packageT } from 'src/i18n'
import { NARROW_ONLY, WIDE_ONLY, cx } from 'src/components/table/narrow'
import picture from './factory-shop.webp'
import spots from './factory-shop.json'
import { MOCK } from './mockData'
import LineHoist from './LineHoist'
import LineCart from './LineCart'
import BathFronts from './BathFronts'
import CncMachines from './CncMachines'
import BandSaw from './BandSaw'
import ZonePopup from './ZonePopup'
import EfficiencyPopup from './EfficiencyPopup'
import UtilisationPopup from './UtilisationPopup'
import MaintenancePopup from './MaintenancePopup'
import OrdersPopup from './OrdersPopup'
import ConsumptionPopup from './ConsumptionPopup'
import EventsPopup from './EventsPopup'
import TracePopup from './TracePopup'
import ZoneGauge, { GAUGE_CSS } from './ZoneGauge'
import UnitLights, { LIGHTS_CSS, utilityLights } from './UnitLights'
import OvenUnit from './OvenUnit'
import PanelButtons from './PanelButtons'
import PackerWorker from './PackerWorker'
import ShopStock from './ShopStock'
import {
  blanksZone,
  cncZone,
  lineZone,
  qcZone,
  useShopProcesses,
  utilitiesZone,
  chemZone,
  warehouseZone,
} from './useLine'
// the package's words (its own locales/, then the core's)
const tr = packageT('metal-shop')

// The small metal shop's panel (iot AGENTS_TO_DO.md 2026-11-17/18 - step 1, a mockup on fixed figures):
// the whole shop as one cartoon 3D plan (images/dashboard/v2 `factory-shop`), the shop's sums over it, the
// zones' cards and the batches in work under it. On the plan (2026-11-20 - the user: the cards over the plan
// never fitted every width): each zone's outline (the picture's hot spots - factory-shop.json) lights up under the
// pointer and opens the zone's window, like the Dashboard's map; each zone's main figures - gauges between its
// machines (ZoneGauge, GAUGE_AT); the rest - the zone's card under the plan (a link to the window too).

const STATE_COLORS = {
  run: 'var(--cui-success)',
  warn: 'var(--cui-warning)',
  stop: 'var(--cui-danger)',
}
const STATE_LABELS = { run: 'running', warn: 'attention', stop: 'stopped' }
const ZONE_TITLES = [
  'Blanks and saw',
  'CNC machining',
  // the line and the oven - one hall, one zone (the user, 2026-11-28)
  'Anodizing line and oven',
  'QC and packing',
  'Utilities',
  'Chemistry and wastewater',
  'Warehouse',
]

const CSS = `
.ms-scene { display: flex; flex-direction: column; gap: 12px }
.ms-sums { display: flex; flex-wrap: wrap; gap: 6px 22px; align-items: baseline }
.ms-sum b { font-size: 1.35rem; font-weight: 700 }
.ms-sum span { color: var(--cui-secondary-color); margin-left: 4px }
.ms-panels { display: inline-flex; gap: 6px; flex-wrap: wrap; align-self: center }
.ms-plan { position: relative }
.ms-plan > img { width: 100%; height: auto; display: block }
.ms-zone { text-align: left; color: inherit; cursor: pointer; position: absolute; transform: translate(-50%, -50%); min-width: 175px; max-width: 240px;
  background: color-mix(in srgb, var(--cui-body-bg) 45%, transparent); border: 1px solid var(--cui-border-color);
  border-radius: 8px; padding: 4px 8px; font-size: .78rem; line-height: 1.25; box-shadow: 0 2px 6px rgba(0,0,0,.12) }
.ms-zone:hover { border-color: var(--cui-primary) }
.ms-zone-head { display: flex; align-items: center; gap: 6px; font-weight: 600; font-size: .82rem }
.ms-dot { width: 9px; height: 9px; border-radius: 50%; flex: 0 0 auto }
.ms-line { display: flex; justify-content: space-between; gap: 8px }
.ms-line span:first-child { color: var(--cui-secondary-color) }
.ms-line span:first-child { min-width: 0 }
.ms-line span:last-child { font-weight: 600; text-align: right; white-space: nowrap }
.ms-list { display: grid; gap: 8px; grid-template-columns: repeat(auto-fill, minmax(max(220px, calc((100% - 24px) / 4)), 1fr)) }
.ms-list .ms-zone { position: static; transform: none; max-width: none }
.ms-rooms { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; z-index: 3 }
/* never an outline: the outlines' SVG is 1 x 1 stretched over the plan - a focus ring (the focus a closed window
   gives back) grew into an ellipse over the whole plan (2026-11-21); the focus shows as the hover's light */
.ms-room { cursor: pointer; pointer-events: all; fill: var(--cui-primary); fill-opacity: 0; stroke: var(--cui-primary);
  stroke-opacity: 0; stroke-width: 2.5; vector-effect: non-scaling-stroke; stroke-linejoin: round; outline: none }
.ms-room:hover, .ms-room:focus-visible { fill-opacity: .1; stroke-opacity: .95 }
.ms-gauges { position: absolute; inset: 0; pointer-events: none; z-index: 4 }
.ms-tip { position: absolute; transform: translate(-50%, calc(-100% - 6px)); z-index: 5; pointer-events: none; white-space: nowrap;
  display: flex; align-items: center; gap: 6px; padding: 3px 10px; border-radius: 6px; font-size: .82rem; font-weight: 600;
  background: var(--cui-body-bg); border: 1px solid var(--cui-border-color); box-shadow: 0 2px 6px rgba(0,0,0,.15) }
.ms-batches { width: 100%; font-size: .85rem }
.ms-batches th { font-weight: 600; color: var(--cui-secondary-color); padding: 4px 8px 4px 0 }
.ms-batches td { padding: 4px 8px 4px 0; border-top: 1px solid var(--cui-border-color) }
.ms-bar { height: 6px; border-radius: 3px; background: var(--cui-secondary-bg); min-width: 80px }
.ms-bar > div { height: 100%; border-radius: 3px; background: var(--cui-primary) }
`

// an item's box on the plan (the render's hot spots `items`): [x0, x1, y0, y1] or null
const itemBox = (kind) => {
  const it = spots.items?.find((x) => x.kind === kind)
  if (!it) return null
  const xs = it.poly.map((p) => p[0])
  const ys = it.poly.map((p) => p[1])
  return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
}
// over an item's top (the packing room's shelf)
const above = (kind, size) => {
  const b = itemBox(kind)
  return b ? [(b[0] + b[1]) / 2, b[2] - size * 0.2, size] : null
}

// each zone's gauges on the plan (the picture's shares, an optional third - the gauge's size; the gauges' order -
// useLine.js): over the zone's free floor, between its machines (2026-11-23 - the conveyor layout)
const GAUGE_AT = {
  // over the saw's bin in the CNC room (the user's mockup, 2026-11-24 - the render's hot spot); the saw's bars right
  // of their rack
  blanks: [
    spots.trays?.blanks ? [...spots.trays.blanks, 0.032] : [0.6, 0.685],
    // the saw's bars: off the room's back wall and its rack as the warehouse's packs off theirs (the user's mockup
    // scales-2.png, 2026-11-28)
    [0.6386, 0.5815, 0.03],
  ],
  // the finished parts over their tray (the mockup, the hot spot); the OEE - no gauge (the user, 2026-11-28: its
  // own efficiency window instead)
  cnc: spots.trays?.parts ? [[...spots.trays.parts, 0.032]] : [],
  // the line and the oven (one zone since 2026-11-28): the baths' temperatures on their fronts (BathFronts.jsx); the
  // oven's on its top, right of its drying's timer, level with it (the user's mockup scales-2.png)
  line: [[0.7441, 0.106, 0.0245]],
  // the dried parts over the shelf, the packs on their pallets (2026-11-26)
  qc: [above('parts', 0.03), [0.8338, 0.3645, 0.03]],
  // smaller, each one level with its machine, half-way between it and the room's wall (the user's mockup,
  // 2026-11-25)
  utilities: [
    [0.1572, 0.3893, 0.0265], // the compressor's
    [0.1655, 0.2531, 0.0265], // the chiller's
  ],
  chem: [
    [0.095, 0.515, 0.04], // the concentrates - behind their tanks
    [0.1902, 0.704, 0.04], // the wastewater - in front of the last tanks, by the filter press (the mockup)
  ],
  // the packs between the pallets and the forklift (the bar stock's place and size), the bars right of their rack
  // (2026-11-28, the mockup scales-2.png: the bars off the back wall and the rack's bars as the packs off the front
  // wall and their pallets)
  warehouse: [
    [0.84, 0.832],
    [0.8598, 0.5531, 0.05],
  ],
}
// a gauge's default width - a share of the plan's (ZoneGauge clamps it)
const GAUGE_SIZE = 0.05

const ZoneCard = ({ zone, title, style, onOpen }) => (
  <button
    type="button"
    className="ms-zone"
    style={style}
    title={tr('{{title}} - the details, the charts', { title: tr(title) })}
    onClick={onOpen}
  >
    <div className="ms-zone-head">
      <span
        className="ms-dot"
        style={{ background: STATE_COLORS[zone.state] }}
        title={tr(STATE_LABELS[zone.state])}
      />
      {tr(title)}
    </div>
    {zone.lines.map(([label, value]) => (
      <div key={label} className="ms-line">
        <span>{tr(label)}</span>
        <span>{tr(value)}</span>
      </div>
    ))}
  </button>
)

const MetalShopScene = () => {
  // the zone whose popup is open (its index in the plan's zones), null - none
  const [open, setOpen] = useState(null)
  // the zone under the pointer (its index) - its name over its outline
  const [tip, setTip] = useState(null)
  // the shop's popup open from the sums' row (2026-11-28, stage 1: "efficiency"), null - none
  const [panel, setPanel] = useState(null)
  // the batch the traceability's popup shows first (a click on the batches' table)
  const [traced, setTraced] = useState(null)
  // each zone live once its process runs (steps 3-7), the mockup's figures until then
  const live = useShopProcesses()
  const liveZone = {
    line: live.line && lineZone(live.line.m, tr, live.oven?.m, live.oven?.process.config),
    qc: live.qc && qcZone(live.qc.m, tr),
    utilities: live.utilities && utilitiesZone(live.utilities.m, tr),
    chem: live.chem && chemZone(live.chem.m, tr),
    blanks: live.machining && blanksZone(live.machining.m, tr, live.qc?.m),
    cnc: live.machining && cncZone(live.machining.m, tr),
    warehouse: live.machining && warehouseZone(live.machining.m, live.qc?.m, tr),
  }
  const shop = live.shop?.m
  // the sums and the bars in work - the summary process's (step 8), the mockup's until it runs
  const s = shop
    ? {
        powerKw: shop.powerKw,
        todayEur: shop.today.eur,
        todayKwh: shop.today.kwh,
        batches: shop.inWork,
        oee: shop.oeePct ?? '-',
        // the day's peak - the highest 15-minute average (the grid's billing peak)
        peakKw: shop.today.peakKw || null,
      }
    : MOCK.summary
  const batches = shop
    ? shop.flow.map((b) => ({
        id: b.id,
        part: b.part ?? '-',
        qty: b.qty,
        stage: b.stage,
        where: b.where,
        pct: b.pct,
        eta: new Date(b.readyAt).toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }),
      }))
    : MOCK.batches
  const data = { zones: MOCK.zones.map((z) => liveZone[z.key] ?? z), batches }
  return (
    <div className="ms-scene">
      <style>{CSS + GAUGE_CSS + LIGHTS_CSS}</style>
      <div className="ms-sums">
        <span className="ms-sum">
          <b>{s.powerKw.toFixed(1)}</b>
          <span>{tr('kW the shop now')}</span>
        </span>
        <span className="ms-sum">
          {/* no grid price yet - the kWh instead of the euros */}
          <b>{s.todayEur !== null ? s.todayEur.toFixed(2) : s.todayKwh.toFixed(1)}</b>
          <span>{tr(s.todayEur !== null ? '€ energy today' : 'kWh today')}</span>
        </span>
        {s.peakKw ? (
          <span className="ms-sum">
            <b>{s.peakKw.toFixed(0)}</b>
            <span>{tr("kW the day's peak (15 min)")}</span>
          </span>
        ) : null}
        <span className="ms-sum">
          <b>{s.batches}</b>
          <span>{tr('batches in work')}</span>
        </span>
        <span className="ms-sum">
          <b>{s.oee}</b>
          <span>{tr('% OEE today')}</span>
        </span>
        {/* the shop's popups (the user, 2026-11-28: their buttons in this row) - live only */}
        {shop && (
          <span className="ms-panels">
            <button
              type="button"
              className="btn btn-sm btn-outline-primary"
              onClick={() => setPanel('orders')}
            >
              {tr('Orders')}
              {(shop.orders ?? []).some((o) => o.status === 'late' || o.status === 'risk') && (
                <span className="badge text-bg-warning ms-1">
                  {shop.orders.filter((o) => o.status === 'late' || o.status === 'risk').length}
                </span>
              )}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-outline-primary"
              onClick={() => setPanel('efficiency')}
            >
              {tr('Efficiency')}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-outline-primary"
              onClick={() => setPanel('utilisation')}
            >
              {tr('Utilisation')}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-outline-primary"
              onClick={() => setPanel('maintenance')}
            >
              {tr('Maintenance')}
              {(shop.maintenance ?? []).some((t) => t.urgency === 'now') && (
                <span className="badge text-bg-danger ms-1">
                  {shop.maintenance.filter((t) => t.urgency === 'now').length}
                </span>
              )}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-outline-primary"
              onClick={() => setPanel('consumption')}
            >
              {tr('Consumption')}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-outline-primary"
              onClick={() => setPanel('events')}
            >
              {tr('Event log')}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-outline-primary"
              onClick={() => {
                setTraced(null)
                setPanel('trace')
              }}
            >
              {tr('Traceability')}
            </button>
          </span>
        )}
        {!shop && (
          <span className="small text-body-secondary ms-auto">
            {tr('A mockup - fixed figures')}
          </span>
        )}
      </div>
      <div className="ms-plan">
        <img
          src={picture}
          alt={tr(
            'The shop: the blanks, the CNC machines, the anodizing line, the oven, QC, the utilities',
          )}
        />
        {live.line && (
          <BathFronts
            m={live.line.m}
            cfg={live.line.process.config}
            chem={live.chem?.m}
            view="shop"
          />
        )}
        {live.line && (
          <LineHoist
            m={live.line.m}
            view="shop"
            perBar={live.line.process.config?.line?.partsPerBar ?? 0}
          />
        )}
        {/* the oven's door, its parts, its timer and lamp, the saw's lamp (2026-11-26) - under the line's worker and the
            cart standing in front of it (2026-11-27: its closed door hid him) */}
        {live.oven && (
          <OvenUnit
            m={live.oven.m}
            cfg={live.oven.process.config}
            perBar={live.line?.process.config?.line?.partsPerBar ?? 0}
            mach={live.machining?.m}
            line={live.line?.m}
            lineCritical={live.line?.process.critical}
          />
        )}
        {/* the cart and the line's worker in front of the gantry's front posts (their sprites cut by what hides them) */}
        {live.line && <LineCart m={live.line.m} qc={live.qc?.m} view="shop" />}
        {/* the stock (2026-11-27): the racks' bars under the packer, the pallets' packs over him */}
        <ShopStock qc={live.qc?.m} mach={live.machining?.m} part="back" />
        {live.qc && <PackerWorker m={live.qc.m} />}
        <ShopStock qc={live.qc?.m} mach={live.machining?.m} part="front" />
        {live.machining && <CncMachines m={live.machining.m} view="shop" />}
        {live.machining && <BandSaw m={live.machining.m} view="shop" />}
        <UnitLights
          spots={spots}
          states={{
            ...(live.utilities ? utilityLights(live.utilities.m) : {}),
          }}
        />
        <svg className="ms-rooms" viewBox="0 0 1 1" preserveAspectRatio="none">
          {data.zones.map((z, i) => {
            const room = spots.rooms[i]
            if (!room) return null
            const title = tr(ZONE_TITLES[i])
            return (
              <polygon
                key={z.key}
                className="ms-room"
                points={room.poly.map((p) => p.join(',')).join(' ')}
                tabIndex={0}
                role="link"
                aria-label={title}
                onMouseEnter={() => setTip(i)}
                onMouseLeave={() => setTip((x) => (x === i ? null : x))}
                // the name on a keyboard's focus only - not on the focus a closed window gives back
                onFocus={(e) => e.target.matches(':focus-visible') && setTip(i)}
                onBlur={() => setTip(null)}
                onClick={() => {
                  setTip(null)
                  setOpen(i)
                }}
                onKeyDown={(e) => e.key === 'Enter' && setOpen(i)}
              />
            )
          })}
        </svg>
        {/* the action panels' buttons (2026-11-29) - over the zones' outlines: a press doesn't open the zone */}
        <PanelButtons live={live} />
        <div className="ms-gauges" aria-hidden="true">
          {data.zones.flatMap((z) =>
            (z.gauges ?? []).map((g, k) =>
              GAUGE_AT[z.key]?.[k] ? (
                <ZoneGauge
                  key={`${z.key}${k}`}
                  at={GAUGE_AT[z.key][k]}
                  size={GAUGE_AT[z.key][k][2] ?? GAUGE_SIZE}
                  g={g}
                />
              ) : null,
            ),
          )}
        </div>
        {tip !== null && spots.rooms[tip] && (
          <span
            className="ms-tip"
            style={{
              left: `${(Math.min(...spots.rooms[tip].poly.map((p) => p[0])) + Math.max(...spots.rooms[tip].poly.map((p) => p[0]))) * 50}%`,
              top: `${Math.min(...spots.rooms[tip].poly.map((p) => p[1])) * 100}%`,
            }}
          >
            <span className="ms-dot" style={{ background: STATE_COLORS[data.zones[tip].state] }} />
            {tr(ZONE_TITLES[tip])}
            <span className="fw-normal text-body-secondary">
              · {tr(STATE_LABELS[data.zones[tip].state])}
            </span>
          </span>
        )}
      </div>
      <div className="ms-list">
        {data.zones.map((z, i) => (
          <ZoneCard onOpen={() => setOpen(i)} key={z.key} zone={z} title={ZONE_TITLES[i]} />
        ))}
      </div>
      <section>
        <b>{tr('Batches in work')}</b>
        <table className="ms-batches">
          <thead>
            <tr>
              <th>{tr('Batch')}</th>
              <th className={WIDE_ONLY}>{tr('Part')}</th>
              <th className={WIDE_ONLY}>{tr('Qty')}</th>
              <th>{tr('Where')}</th>
              <th>{tr('Done')}</th>
              <th>{tr('Ready at')}</th>
            </tr>
          </thead>
          <tbody>
            {data.batches.map((b) => (
              <tr
                key={b.id}
                // a live batch's way (the traceability's popup)
                style={shop ? { cursor: 'pointer' } : undefined}
                onClick={
                  shop
                    ? () => {
                        setTraced(b.id)
                        setPanel('trace')
                      }
                    : undefined
                }
              >
                <td className="fw-semibold">
                  {b.id}
                  {/* a phone: the part and the quantity under the batch - no columns of their own */}
                  <div className={cx(NARROW_ONLY, 'small fw-normal text-body-secondary')}>
                    {tr(b.part)} x {b.qty}
                  </div>
                </td>
                <td className={WIDE_ONLY}>{tr(b.part)}</td>
                <td className={WIDE_ONLY}>{b.qty}</td>
                <td>
                  {tr(b.stage)}
                  {b.where && <span className="text-body-secondary"> - {tr(b.where)}</span>}
                </td>
                <td>
                  <div className="ms-bar" title={`${b.pct} %`}>
                    <div style={{ width: `${b.pct}%` }} />
                  </div>
                </td>
                <td>{b.eta}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {open !== null && <ZonePopup index={open} live={live} onClose={() => setOpen(null)} />}
      {panel === 'orders' && <OrdersPopup orders={shop?.orders} onClose={() => setPanel(null)} />}
      {panel === 'efficiency' && <EfficiencyPopup live={live} onClose={() => setPanel(null)} />}
      {panel === 'utilisation' && <UtilisationPopup live={live} onClose={() => setPanel(null)} />}
      {panel === 'consumption' && <ConsumptionPopup live={live} onClose={() => setPanel(null)} />}
      {panel === 'events' && <EventsPopup events={shop?.events} onClose={() => setPanel(null)} />}
      {panel === 'trace' && (
        <TracePopup traces={shop?.traces} initial={traced} onClose={() => setPanel(null)} />
      )}
      {panel === 'maintenance' && (
        <MaintenancePopup tasks={shop?.maintenance} onClose={() => setPanel(null)} />
      )}
    </div>
  )
}

export default MetalShopScene
