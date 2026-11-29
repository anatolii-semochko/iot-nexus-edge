import React, { useState } from 'react'
import UnitPopup from 'src/components/nodeInfo/UnitPopup'
import { packageT } from 'src/i18n'
// the package's words (its own locales/, then the core's)
const tr = packageT('metal-shop')

// The orders and the plan (iot AGENTS_TO_DO.md 2026-11-29, item 6.1): the shop's process counts the parts machined
// into the open orders (metal-shop orders.ts - the earliest due first) and forecasts each one's end by its part's
// pace; here - the open ones (the earliest due first), each with its progress, its due date, its forecast and its
// risk; under them the finished ones.

const STATUS = {
  ok: ['On time', 'var(--cui-success)'],
  risk: ['At risk', 'var(--cui-warning)'],
  late: ['Late', 'var(--cui-danger)'],
  done: ['Done', 'var(--cui-secondary-color)'],
  'done late': ['Done late', 'var(--cui-danger)'],
}

const CSS = `
.ms-order-bar { height: 6px; border-radius: 3px; background: var(--cui-tertiary-bg); overflow: hidden; min-width: 60px }
.ms-order-bar > span { display: block; height: 100%; background: var(--cui-primary) }
`

const hm = (at, now) => {
  if (!at) return '-'
  const d = new Date(at)
  const t = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
  return new Date(now).toDateString() === d.toDateString()
    ? t
    : `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })} ${t}`
}

const Orders = ({ list, now, done }) => (
  <div className="table-responsive">
    <table className="table table-sm small mb-0 align-middle">
      <thead>
        <tr>
          {[
            'Order',
            'Customer',
            'Part',
            'Made',
            'Due',
            done ? 'Finished' : 'Forecast',
            'Status',
          ].map((h) => (
            <th key={h} className="fw-semibold text-body-secondary">
              {tr(h)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {list.map((o) => {
          const [label, color] = STATUS[o.status] ?? [o.status, 'inherit']
          return (
            <tr key={o.id}>
              <td className="fw-semibold">{o.id}</td>
              <td>{tr(o.customer)}</td>
              <td>{o.part}</td>
              <td>
                <div className="d-flex align-items-center gap-2">
                  <span className="text-nowrap">
                    <b>{o.made}</b> / {o.qty}
                  </span>
                  {!done && (
                    <span className="ms-order-bar flex-grow-1">
                      <span style={{ width: `${Math.min(100, (o.made / (o.qty || 1)) * 100)}%` }} />
                    </span>
                  )}
                </div>
              </td>
              <td>{hm(o.dueAt, now)}</td>
              <td>{hm(done ? o.doneAt : o.etaAt, now)}</td>
              <td className="text-nowrap">
                <span
                  className="d-inline-block rounded-circle me-1"
                  style={{ width: 8, height: 8, background: color }}
                />
                {tr(label)}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  </div>
)

/** The orders' popup (`orders` - the shop's metrics' `orders`). */
const OrdersPopup = ({ orders = [], onClose }) => {
  // "now" when the popup opened (a render stays pure)
  const [now] = useState(() => Date.now())
  const open = orders.filter((o) => !o.doneAt)
  const done = orders.filter((o) => o.doneAt).reverse()
  return (
    <UnitPopup title={tr('Orders')} onClose={onClose}>
      <style>{CSS}</style>
      <p className="small text-body-secondary">
        {tr(
          'The parts machined go into the open orders of their part, the earliest due first; the forecast - by the part’s pace over the last hour.',
        )}
      </p>
      {!orders.length && <p className="text-body-secondary">{tr('No orders yet.')}</p>}
      {open.length > 0 && (
        <div className="mb-3">
          <h6 className="fw-semibold">
            {tr('Open')} <span className="text-body-secondary fw-normal">{open.length}</span>
          </h6>
          <Orders list={open} now={now} />
        </div>
      )}
      {done.length > 0 && (
        <div>
          <h6 className="fw-semibold">
            {tr('Finished')} <span className="text-body-secondary fw-normal">{done.length}</span>
          </h6>
          <Orders list={done} now={now} done />
        </div>
      )}
    </UnitPopup>
  )
}

export default OrdersPopup
