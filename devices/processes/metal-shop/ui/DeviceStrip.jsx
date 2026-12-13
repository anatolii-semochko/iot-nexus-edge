import React from 'react'
import { packageT } from 'src/i18n'
import { zonePicture } from './ZoneScene'
// the package's words (its own locales/, then the core's)
const tr = packageT('metal-shop')

// The zone's devices' strip under its picture (iot AGENTS_TO_DO.md 2026-11-28, stage 2 - "hybrid"): each device -
// its thumbnail (the zone's picture cut to its hot spot's box - no render of its own), its state's dot, its name
// and main figure; a click picks it (its panel in place of the room's readings), again - the whole room.

const DOTS = {
  run: 'var(--cui-success)',
  warn: 'var(--cui-warning)',
  stop: 'var(--cui-danger)',
  idle: 'var(--cui-secondary-color)',
  off: 'var(--cui-border-color)',
}

const CSS = `
.ms-devs { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 4px; margin-bottom: 12px }
.ms-dev { display: flex; align-items: center; gap: 6px; flex: 0 0 auto; padding: 4px 8px 4px 4px; text-align: left;
  border: 1px solid var(--cui-border-color); border-radius: 8px; background: var(--cui-body-bg); color: inherit;
  font-size: .8rem; line-height: 1.2 }
.ms-dev:hover { border-color: var(--cui-primary) }
.ms-dev.on { border-color: var(--cui-primary); box-shadow: 0 0 0 1px var(--cui-primary) inset }
.ms-dev-thumb { height: 40px; border-radius: 4px; background-repeat: no-repeat; flex: 0 0 auto }
.ms-dev-dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 4px }
.ms-dev b { display: block; font-weight: 600 }
`

/** A hot spot's box in the picture's shares: [x0, y0, x1, y1]. */
const boxOf = (poly) => {
  const xs = poly.map((p) => p[0])
  const ys = poly.map((p) => p[1])
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

/** A thumbnail's style: the picture (`src`, `size` - its px) cut to `box`, `h` px high. */
export const thumbStyle = (src, size, box, h = 40) => {
  const [x0, y0, x1, y1] = box
  const w = Math.max(0.01, x1 - x0)
  const hh = Math.max(0.01, y1 - y0)
  const aspect = (w * size[0]) / (hh * size[1])
  const pos = (a, len) => (len >= 1 ? 0 : (a / (1 - len)) * 100)
  return {
    width: Math.round(Math.min(3, Math.max(0.6, aspect)) * h),
    height: h,
    backgroundImage: `url(${src})`,
    backgroundSize: `${100 / w}% ${100 / hh}%`,
    backgroundPosition: `${pos(x0, w)}% ${pos(y0, hh)}%`,
  }
}

/** The strip (`zone` - its key, `devices` - zoneDevices', `picked` - the kind picked, `onPick(kind | null)`). */
const DeviceStrip = ({ zone, devices, picked, onPick }) => {
  const pic = zonePicture(zone)
  if (!devices.length) return null
  const boxes = new Map((pic?.spots.items ?? []).map((it) => [it.kind, boxOf(it.poly)]))
  const size = pic?.spots.size ?? [1, 1]
  return (
    <div className="ms-devs" role="list">
      <style>{CSS}</style>
      {devices.map((d) => {
        const box = boxes.get(d.kind)
        return (
          <button
            key={d.kind}
            type="button"
            role="listitem"
            className={`ms-dev${d.kind === picked ? ' on' : ''}`}
            onClick={() => onPick(d.kind === picked ? null : d.kind)}
          >
            {pic && box && <span className="ms-dev-thumb" style={thumbStyle(pic.src, size, box)} />}
            <span>
              <b>
                <span className="ms-dev-dot" style={{ background: DOTS[d.state] ?? DOTS.idle }} />
                {tr(d.name)}
              </b>
              {typeof d.main === 'string' ? tr(d.main) : d.main}
            </span>
          </button>
        )
      })}
    </div>
  )
}

export default DeviceStrip
