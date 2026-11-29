import React, { useState } from 'react'
import UnitPopup from 'src/components/nodeInfo/UnitPopup'
import { packageT } from 'src/i18n'
// the package's words (its own locales/, then the core's)
const tr = packageT('metal-shop')

// The batches' traceability (iot AGENTS_TO_DO.md 2026-11-29, item 6.2 - the base of a quality certificate): the
// shop's process traces each bar (metal-shop trace.ts - the part and its material, each bath in and out, the
// anodize bath's current, the coating, the drying, QC's measurement and verdict, the packing); the list of the
// latest batches on the left, the picked one's way on the right.

const CSS = `
.ms-trace { display: grid; grid-template-columns: minmax(180px, 260px) 1fr; gap: 16px; align-items: start }
.ms-trace-list { display: flex; flex-direction: column; gap: 4px; max-height: 70vh; overflow-y: auto }
.ms-trace-list button { text-align: left }
@media (max-width: 767.98px) { .ms-trace { grid-template-columns: 1fr } .ms-trace-list { max-height: 30vh } }
`

const hm = (at) =>
  at
    ? new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
    : '-'
const mins = (a, b) => (a && b ? `${Math.max(0, Math.round((b - a) / 60_000))} ${tr('min')}` : '-')

/** Where the batch is now. */
const stageOf = (t) =>
  t.packed
    ? 'packed'
    : t.qc
      ? 'checked at QC'
      : t.dried
        ? 'dried'
        : t.anodized
          ? 'anodized'
          : t.baths.length
            ? 'in the baths'
            : 'hung'

/** The trace's steps: [step, start, end, details]. */
const stepsOf = (t) => [
  ['Machined', '-', '-', [t.part, t.material].filter(Boolean).join(' - ') || '-'],
  ...t.baths.map((b) => [
    b.bath,
    hm(b.in),
    hm(b.out),
    [
      mins(b.in, b.out),
      b.aN
        ? `${Math.round(b.aSum / b.aN)} A ${tr('mean')}, ${Math.round(b.aMax)} A ${tr('peak')}`
        : null,
    ]
      .filter(Boolean)
      .join(', '),
  ]),
  ...(t.anodized
    ? [
        [
          'Anodized',
          hm(t.anodized.at),
          '-',
          `${t.anodized.coatingUm} µm ${tr('estimated')}, ${t.anodized.ah} Ah`,
        ],
      ]
    : []),
  ...(t.dried ? [['Drying oven', '-', hm(t.dried), '-']] : []),
  ...(t.qc
    ? [
        [
          'QC',
          hm(t.qc.at),
          '-',
          `${t.qc.meanUm} µm (${t.qc.minUm} - ${t.qc.maxUm}), ${tr(t.qc.verdict)}, ${tr('rejected')} ${t.qc.rejected} / ${t.qc.parts}`,
        ],
      ]
    : []),
  ...(t.packed ? [['Packed', hm(t.packed), '-', '-']] : []),
]

/** The traceability's popup (`traces` - the shop's metrics' `traces`, `initial` - the batch to show first). */
const TracePopup = ({ traces = [], initial = null, onClose }) => {
  const list = traces.slice().reverse()
  const [id, setId] = useState(initial ?? list[0]?.id ?? null)
  const t = list.find((x) => x.id === id) ?? null
  return (
    <UnitPopup title={tr('Traceability')} onClose={onClose}>
      <style>{CSS}</style>
      {!list.length && <p className="text-body-secondary">{tr('No batches traced yet.')}</p>}
      {list.length > 0 && (
        <div className="ms-trace">
          <div className="ms-trace-list">
            {list.map((x) => (
              <button
                key={x.id}
                type="button"
                className={`btn btn-sm ${x.id === id ? 'btn-primary' : 'btn-outline-secondary'}`}
                onClick={() => setId(x.id)}
              >
                <b>{x.id}</b> {x.part ? `- ${x.part}` : ''}
                <div className="small opacity-75">{tr(stageOf(x))}</div>
              </button>
            ))}
          </div>
          {t && (
            <div>
              <h6 className="fw-semibold">
                {t.id} {t.part ? `- ${t.part}` : ''}{' '}
                <span className="text-body-secondary fw-normal">{tr(stageOf(t))}</span>
              </h6>
              <div className="table-responsive">
                <table className="table table-sm small mb-0">
                  <thead>
                    <tr>
                      {['Step', 'In', 'Out', 'Details'].map((h) => (
                        <th key={h} className="fw-semibold text-body-secondary">
                          {tr(h)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {stepsOf(t).map((r, i) => (
                      <tr key={i}>
                        <td className="fw-semibold">{tr(r[0])}</td>
                        <td>{r[1]}</td>
                        <td>{r[2]}</td>
                        <td>{r[3]}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </UnitPopup>
  )
}

export default TracePopup
