import React, { useEffect, useState } from 'react'
import {
  CAlert,
  CBadge,
  CSpinner,
  CTable,
  CTableBody,
  CTableDataCell,
  CTableHead,
  CTableHeaderCell,
  CTableRow,
} from '@coreui/react'
import { cilSettings } from '@coreui/icons'
import { api, request } from '../../api/client'
import IconButton from '../../components/IconButton'
import { useCan } from '../../access'
import ProcessSettingsModal from '../processes/ProcessSettingsModal'
import { formatSmartDateTime } from '../../utils/format'
import { WIDE_ONLY } from '../../components/table/narrow'
import { t as tr } from 'src/i18n'

// Communication -> Interfaces (2026-12-18, the Modbus plan's stage 2): Nexus
// Edge seen from outside - the interface-service's adapters (the Modbus TCP
// server today): its export maps (the modbus-server processes), the clients
// it has seen (a SCADA, a PLC), the recent writes from outside - done or
// refused, with the exception the client got (API GET /interfaces). Re-read
// every REFRESH_MS while the tab is open. An adapter's export map is a process
// (its tags, writes, "Acts as") - its settings open here (ProcessSettingsModal);
// the adapter's own settings (a port, a broker) are the service's env, shown
// read-only: opening a port outside is decided where the stack is deployed.
const REFRESH_MS = 5000

const ADAPTER_LABEL = {
  'modbus-tcp': 'Modbus TCP',
  'sparkplug-b': 'Sparkplug B',
  opcua: 'OPC UA',
  canopen: 'CANopen',
}

const Section = ({ title, children }) => (
  <>
    <h6 className="mt-4 mb-2">{title}</h6>
    {children}
  </>
)

// the process's settings popup, with what it needs loaded on opening
const ConfigureProcess = ({ processId, onClose }) => {
  const [ctx, setCtx] = useState(null)
  const [error, setError] = useState(null)
  useEffect(() => {
    let alive = true
    Promise.all([api.listProcesses(), api.listTabGroups(), api.listMessageGroups()])
      .then(([processes, tabGroups, messageGroups]) => {
        if (!alive) return
        const process = processes.find((p) => p.id === processId)
        if (!process) setError(tr('Process not found'))
        else setCtx({ process, tabGroups, messageGroups })
      })
      .catch((err) => alive && setError(err.message ?? String(err)))
    return () => {
      alive = false
    }
  }, [processId])
  if (error) return <CAlert color="danger">{error}</CAlert>
  if (!ctx) return <CSpinner size="sm" />
  return (
    <ProcessSettingsModal
      visible
      onClose={onClose}
      process={ctx.process}
      tabGroups={ctx.tabGroups}
      messageGroups={ctx.messageGroups}
      onSaved={onClose}
    />
  )
}

const InterfacesTab = () => {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const can = useCan()
  // the process whose settings are open
  const [configuring, setConfiguring] = useState(null)

  useEffect(() => {
    let alive = true
    let timer
    const load = async () => {
      try {
        const res = await request('/interfaces')
        if (!alive) return
        setData(res)
        setError(null)
      } catch (err) {
        if (alive) setError(err.message ?? String(err))
      }
      if (alive) timer = setTimeout(load, REFRESH_MS)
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
        {tr('Interfaces are not available')}: {error}
      </CAlert>
    )
  if (!data) return <CSpinner size="sm" />
  if (!data.available) {
    return (
      <CAlert color="info">
        {tr('Interfaces are not available: the interface service address is not configured.')}
      </CAlert>
    )
  }

  const adapters = data.adapters.map((a) => (
    <div key={a.kind} className="mb-4">
      <div className="d-flex align-items-center gap-2">
        <CBadge color="secondary">{ADAPTER_LABEL[a.kind] ?? a.kind}</CBadge>
        {a.listen && <span className="font-monospace small">{a.listen}</span>}
        <CBadge color={a.up ? 'success' : 'secondary'}>{a.up ? tr('serving') : tr('off')}</CBadge>
      </div>
      {a.settings?.length > 0 && (
        <div className="small text-body-secondary mt-1">
          {tr("The service's settings (env, set where the stack is deployed)")}:{' '}
          {a.settings.map((st, i) => (
            <span key={st.env}>
              {i > 0 && ', '}
              <span className="font-monospace">{st.env}</span> ={' '}
              <span className="font-monospace">{st.value || '-'}</span>
            </span>
          ))}
        </div>
      )}

      <Section title={tr('Export maps')}>
        {a.maps.length === 0 ? (
          <div className="text-body-secondary">
            {tr('No export map yet - add a Modbus TCP Server process with its tags.')}
          </div>
        ) : (
          <CTable hover responsive small className="align-middle">
            <CTableHead>
              <CTableRow>
                <CTableHeaderCell>{tr('Process')}</CTableHeaderCell>
                <CTableHeaderCell>{tr('Address')}</CTableHeaderCell>
                <CTableHeaderCell>{tr('Tags')}</CTableHeaderCell>
                <CTableHeaderCell>{tr('Writes')}</CTableHeaderCell>
                <CTableHeaderCell className={WIDE_ONLY}>{tr('Acts as')}</CTableHeaderCell>
                <CTableHeaderCell className={WIDE_ONLY}>{tr('Requests')}</CTableHeaderCell>
                <CTableHeaderCell>{tr('Refused / errors')}</CTableHeaderCell>
                <CTableHeaderCell className={WIDE_ONLY}>{tr('Last request')}</CTableHeaderCell>
                <CTableHeaderCell />
              </CTableRow>
            </CTableHead>
            <CTableBody>
              {a.maps.map((m) => (
                <CTableRow key={m.processId}>
                  <CTableDataCell>
                    {m.processName ?? `#${m.processId}`}
                    {m.problems.map((p) => (
                      <div key={p} className="small text-warning-emphasis">
                        {p}
                      </div>
                    ))}
                  </CTableDataCell>
                  <CTableDataCell>
                    {m.address && <span className="font-monospace small">{m.address}</span>}
                    {!m.serving && (
                      <CBadge color="warning" className="ms-1">
                        {tr('not served')}
                      </CBadge>
                    )}
                  </CTableDataCell>
                  <CTableDataCell>
                    {m.tags}
                    {/* a Sparkplug node: its births and data messages, its session's bdSeq */}
                    {m.births !== undefined && (
                      <div className="small text-body-secondary">
                        {tr('BIRTH {{births}}, DATA {{data}}, bdSeq {{bdSeq}}', m)}
                      </div>
                    )}
                    {/* a CANopen node: its NMT state, its PDOs, its EDS to download */}
                    {m.state && (
                      <div className="small text-body-secondary">
                        {tr('NMT {{state}}, PDO {{pdos}}', m)}
                      </div>
                    )}
                    {m.eds && (
                      <div className="small">
                        <a href={`/api/interfaces/canopen/${m.processId}/eds`} download>
                          EDS
                        </a>
                      </div>
                    )}
                  </CTableDataCell>
                  <CTableDataCell>
                    <CBadge color={m.writesEnabled ? 'warning' : 'secondary'}>
                      {m.writesEnabled ? tr('allowed') : tr('off')}
                    </CBadge>
                  </CTableDataCell>
                  <CTableDataCell className={WIDE_ONLY}>{m.actsAs ?? '-'}</CTableDataCell>
                  <CTableDataCell className={WIDE_ONLY}>{m.requests}</CTableDataCell>
                  <CTableDataCell>
                    <span className={m.refused + m.errors ? 'text-danger fw-semibold' : ''}>
                      {m.refused} / {m.errors}
                    </span>
                  </CTableDataCell>
                  <CTableDataCell className={WIDE_ONLY}>
                    {m.lastRequestAt ? formatSmartDateTime(m.lastRequestAt) : '-'}
                  </CTableDataCell>
                  <CTableDataCell className="text-end">
                    {can('processes.manage', { process: m.processId }) && (
                      <IconButton
                        icon={cilSettings}
                        size="sm"
                        center
                        onClick={() => setConfiguring(m.processId)}
                        ariaLabel={tr('Process settings')}
                      />
                    )}
                  </CTableDataCell>
                </CTableRow>
              ))}
            </CTableBody>
          </CTable>
        )}
      </Section>

      {a.kind === 'modbus-tcp' && (
        <Section title={tr('Clients')}>
          {a.clients.length === 0 ? (
            <div className="text-body-secondary">{tr('No client lately.')}</div>
          ) : (
            <CTable hover responsive small className="align-middle">
              <CTableHead>
                <CTableRow>
                  <CTableHeaderCell>{tr('Address')}</CTableHeaderCell>
                  <CTableHeaderCell>{tr('Unit ID')}</CTableHeaderCell>
                  <CTableHeaderCell>{tr('Requests')}</CTableHeaderCell>
                  <CTableHeaderCell>{tr('Last request')}</CTableHeaderCell>
                </CTableRow>
              </CTableHead>
              <CTableBody>
                {a.clients.map((c) => (
                  <CTableRow key={c.addr}>
                    <CTableDataCell className="font-monospace small">{c.addr}</CTableDataCell>
                    <CTableDataCell>{c.unitId}</CTableDataCell>
                    <CTableDataCell>{c.requests}</CTableDataCell>
                    <CTableDataCell>{formatSmartDateTime(c.lastAt)}</CTableDataCell>
                  </CTableRow>
                ))}
              </CTableBody>
            </CTable>
          )}
        </Section>
      )}

      <Section title={tr('Writes from outside')}>
        {a.writes.length === 0 ? (
          <div className="text-body-secondary">{tr('No write from outside yet.')}</div>
        ) : (
          <CTable hover responsive small className="align-middle">
            <CTableHead>
              <CTableRow>
                <CTableHeaderCell>{tr('Time')}</CTableHeaderCell>
                <CTableHeaderCell className={WIDE_ONLY}>{tr('Client')}</CTableHeaderCell>
                <CTableHeaderCell>{tr('Address')}</CTableHeaderCell>
                <CTableHeaderCell>{tr('Device')}</CTableHeaderCell>
                <CTableHeaderCell>{tr('Value')}</CTableHeaderCell>
                <CTableHeaderCell>{tr('Result')}</CTableHeaderCell>
              </CTableRow>
            </CTableHead>
            <CTableBody>
              {a.writes.map((w, i) => (
                <CTableRow key={`${w.at}-${i}`}>
                  <CTableDataCell>{formatSmartDateTime(w.at)}</CTableDataCell>
                  <CTableDataCell className={`${WIDE_ONLY} font-monospace small`}>
                    {w.client}
                  </CTableDataCell>
                  <CTableDataCell className="font-monospace small">
                    {w.address ?? `${w.unitId} / ${w.table} ${w.register}`}
                    {/* the tag's name, unless the address already ends with it (an OPC UA node id) */}
                    {w.tag && !w.address?.endsWith(w.tag) && (
                      <div className="text-body-secondary">{w.tag}</div>
                    )}
                  </CTableDataCell>
                  <CTableDataCell>{w.deviceName ?? '-'}</CTableDataCell>
                  <CTableDataCell>{w.value === undefined ? '-' : String(w.value)}</CTableDataCell>
                  <CTableDataCell className="text-break">
                    {w.error ? (
                      <span className="small text-danger">{w.error}</span>
                    ) : (
                      <CBadge color="success">{tr('done')}</CBadge>
                    )}
                  </CTableDataCell>
                </CTableRow>
              ))}
            </CTableBody>
          </CTable>
        )}
      </Section>
    </div>
  ))

  return (
    <>
      {adapters}
      {configuring !== null && (
        <ConfigureProcess processId={configuring} onClose={() => setConfiguring(null)} />
      )}
    </>
  )
}

export default InterfacesTab
