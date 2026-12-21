import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  CAlert,
  CBadge,
  CButton,
  CSpinner,
  CTable,
  CTableBody,
  CTableDataCell,
  CTableHead,
  CTableHeaderCell,
  CTableRow,
} from '@coreui/react'
import { request } from '../../api/client'
import { cilSettings } from '@coreui/icons'
import ExpandToggleButton from '../../components/table/ExpandToggleButton'
import IconButton from '../../components/IconButton'
import { useCan } from '../../access'
import BusModal from './BusModal'
import EmulatorUnits from './EmulatorUnits'
import { formatSmartDateTime } from '../../utils/format'
import { NARROW_ONLY, WIDE_ONLY } from '../../components/table/narrow'
import { t as tr } from 'src/i18n'

// Communication -> Buses (2026-12-17, the Modbus plan's stage 1e): every bus
// link the device-service has used - a CAN interface, a Modbus TCP host, a
// serial line - with its traffic, its errors and the devices served over it
// (API GET /buses). Re-read every REFRESH_MS while the tab is open. A bus
// record (BusModal) names a link and holds its own settings; a device whose
// properties ask for another serial line than the link runs is shown under it.
const REFRESH_MS = 5000

const TRANSPORT_LABEL = { can: 'CAN', modbus: 'Modbus', mqtt: 'MQTT' }

const EXPANDED_STYLE = { width: 0, minWidth: '100%' }

// the transport's own counters, in the order worth reading
const COUNTER_LABELS = {
  timeouts: () => tr('timeouts'),
  exceptions: () => tr('exceptions'),
  reconnects: () => tr('reconnects'),
}

const BusesTab = () => {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const can = useCan()
  const canManage = can('devices.manage')
  const canSimulate = can('devices.simulate')
  // the bus being edited: a row of the table, null - a new bus; undefined - none
  const [editing, setEditing] = useState(undefined)
  const reloadRef = useRef(() => {})
  const reload = useCallback(() => reloadRef.current(), [])
  // the links whose devices are shown (a link may serve dozens - the row stays one line)
  const [expanded, setExpanded] = useState(() => new Set())
  const toggle = (key) =>
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  useEffect(() => {
    let alive = true
    let timer
    const load = async () => {
      try {
        const res = await request('/buses')
        if (!alive) return
        setData(res)
        setError(null)
      } catch (err) {
        if (alive) setError(err.message ?? String(err))
      }
      if (alive) timer = setTimeout(load, REFRESH_MS)
    }
    reloadRef.current = () => {
      clearTimeout(timer)
      load()
    }
    load()
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [])

  if (error)
    return (
      <CAlert color="warning">
        {tr('Bus traffic is not available')}: {error}
      </CAlert>
    )
  if (!data) return <CSpinner size="sm" />
  if (!data.available) {
    return (
      <CAlert color="info">
        {tr('Bus traffic is not available: the device service address is not configured.')}
      </CAlert>
    )
  }
  const modal =
    editing !== undefined ? (
      <BusModal
        visible
        link={editing}
        onClose={() => setEditing(undefined)}
        onSaved={() => {
          setEditing(undefined)
          reload()
        }}
      />
    ) : null
  const addButton = canManage && (
    <div className="d-flex justify-content-end mb-2">
      <CButton color="primary" variant="outline" size="sm" onClick={() => setEditing(null)}>
        {tr('New bus')}
      </CButton>
    </div>
  )

  if (!data.links.length) {
    return (
      <>
        {addButton}
        <div className="text-body-secondary">
          {tr('No bus has been used yet - a link appears with its first device.')}
        </div>
        {modal}
      </>
    )
  }

  return (
    <>
      {addButton}
      <CTable hover responsive small className="align-middle">
        <CTableHead>
          <CTableRow>
            <CTableHeaderCell>{tr('Bus')}</CTableHeaderCell>
            <CTableHeaderCell>{tr('State')}</CTableHeaderCell>
            <CTableHeaderCell className={WIDE_ONLY}>{tr('Received')}</CTableHeaderCell>
            <CTableHeaderCell className={WIDE_ONLY}>{tr('Sent')}</CTableHeaderCell>
            <CTableHeaderCell>{tr('Errors')}</CTableHeaderCell>
            <CTableHeaderCell className={WIDE_ONLY}>{tr('Last activity')}</CTableHeaderCell>
            <CTableHeaderCell>{tr('Devices')}</CTableHeaderCell>
            <CTableHeaderCell />
          </CTableRow>
        </CTableHead>
        <CTableBody>
          {data.links.map((l) => {
            const counters = Object.entries(l.counters ?? {}).filter(
              ([k, v]) => v > 0 && COUNTER_LABELS[k],
            )
            const key = `${l.transport} ${l.link}`
            const open = expanded.has(key)
            return (
              <React.Fragment key={key}>
                <CTableRow>
                  <CTableDataCell>
                    {l.bus && (
                      <div className="fw-semibold" title={l.bus.description ?? undefined}>
                        {l.bus.name}
                      </div>
                    )}
                    <CBadge color="secondary" className="me-2">
                      {TRANSPORT_LABEL[l.transport] ?? l.transport}
                    </CBadge>
                    <span className="font-monospace small">{l.link}</span>
                    {l.line && <span className="small text-body-secondary ms-2">{l.line}</span>}
                    {l.bus?.emulator && (
                      <CBadge
                        color="info"
                        className="ms-2"
                        title={tr("This bus's devices are emulated by {{url}}", {
                          url: l.bus.emulator,
                        })}
                      >
                        {tr('Emulated')}
                      </CBadge>
                    )}
                    {l.conflicts?.length > 0 && (
                      <div className="small text-warning-emphasis">
                        {tr('Asks for another line')}:{' '}
                        {l.conflicts.map((c) => `${c.device} (${c.line})`).join(', ')}
                      </div>
                    )}
                    {l.lastLatencyMs > 0 && (
                      <div className="small text-body-secondary">
                        {tr('answer')} {l.lastLatencyMs.toFixed(1)} {tr('ms')}
                      </div>
                    )}
                  </CTableDataCell>
                  <CTableDataCell>
                    {l.idle ? (
                      <CBadge color="secondary">{tr('no devices yet')}</CBadge>
                    ) : (
                      <CBadge color={l.up ? 'success' : 'danger'}>
                        {l.up ? tr('open') : tr('down')}
                      </CBadge>
                    )}
                    <div className={`${NARROW_ONLY} small text-body-secondary`}>
                      {l.received} / {l.sent}
                    </div>
                  </CTableDataCell>
                  <CTableDataCell className={WIDE_ONLY}>{l.received}</CTableDataCell>
                  <CTableDataCell className={WIDE_ONLY}>{l.sent}</CTableDataCell>
                  <CTableDataCell>
                    <span className={l.errors ? 'text-danger fw-semibold' : ''}>{l.errors}</span>
                    {counters.length > 0 && (
                      <div className="small text-body-secondary">
                        {counters.map(([k, v]) => `${COUNTER_LABELS[k]()} ${v}`).join(', ')}
                      </div>
                    )}
                    {l.lastError && (
                      <div className="small text-body-secondary" title={l.lastError}>
                        {formatSmartDateTime(l.lastErrorAt)}:{' '}
                        {l.lastError.length > 60 ? `${l.lastError.slice(0, 60)}...` : l.lastError}
                      </div>
                    )}
                  </CTableDataCell>
                  <CTableDataCell className={WIDE_ONLY}>
                    {l.lastActivity ? formatSmartDateTime(l.lastActivity) : '-'}
                  </CTableDataCell>
                  <CTableDataCell>{l.devices.length}</CTableDataCell>
                  <CTableDataCell className="text-end text-nowrap">
                    {canManage && (
                      <IconButton
                        icon={cilSettings}
                        size="sm"
                        center
                        className="me-1"
                        onClick={() => setEditing(l)}
                        ariaLabel={tr('Bus settings')}
                      />
                    )}
                    {l.devices.length > 0 && (
                      <ExpandToggleButton expanded={open} onClick={() => toggle(key)} />
                    )}
                  </CTableDataCell>
                </CTableRow>
                {open && (
                  <CTableRow>
                    <CTableDataCell colSpan={8} className="bg-body-tertiary">
                      {/* width 0 / min-width 100%: the devices wrap within the row's width and take no part
                        in sizing the table's columns - opening a row doesn't move the columns above */}
                      {/* an emulated bus lists its devices by their addresses, with what each does */}
                      {!l.bus?.emulator && (
                        <div className="d-flex flex-wrap gap-2 py-1" style={EXPANDED_STYLE}>
                          {l.devices.map((d) => (
                            <span key={d.id} className="badge text-bg-light border fw-normal">
                              {d.name}
                              {d.nodeName && (
                                <span className="text-body-secondary"> - {d.nodeName}</span>
                              )}
                            </span>
                          ))}
                        </div>
                      )}
                      {l.bus?.emulator && (
                        <div className="py-2" style={EXPANDED_STYLE}>
                          <EmulatorUnits
                            busId={l.bus.id}
                            transport={l.transport}
                            canSimulate={canSimulate}
                          />
                        </div>
                      )}
                    </CTableDataCell>
                  </CTableRow>
                )}
              </React.Fragment>
            )
          })}
        </CTableBody>
      </CTable>
      {modal}
    </>
  )
}

export default BusesTab
