import React, { useEffect, useMemo, useRef, useState } from 'react'
import { cilMediaPause, cilMediaPlay, cilTrash } from '@coreui/icons'
import {
  CAlert,
  CBadge,
  CCol,
  CFormSelect,
  CRow,
  CTable,
  CTableBody,
  CTableDataCell,
  CTableHead,
  CTableHeaderCell,
  CTableRow,
} from '@coreui/react'
import { request } from '../../api/client'
import { NARROW_ONLY, WIDE_ONLY, cx } from '../../components/table/narrow'
import ResetFiltersButton from '../../components/ResetFiltersButton'
import TableSearchInput from '../../components/table/TableSearchInput'
import IconButton from '../../components/IconButton'
import { usePersistedState } from '../../hooks/usePersistedState'
import { t as tr } from 'src/i18n'

// Communication -> Frames (2026-12-18, the Modbus plan's stage 1e): the live
// frame monitor - every exchange on the buses as the device-service records it
// (API GET /buses/frames): a CAN frame in or out, a Modbus request with its
// answer (the function, the registers, the time it took, an exception or a
// timeout), an MQTT message - each with the devices it belongs to. Like
// candump, but read through the devices. Polled every POLL_MS for what came
// after the last record seen; Pause stops the polling.
const POLL_MS = 1000

// The buffer sizes to pick from - two buffers like the Events tab: all frames,
// and the frames matching the filters (a filter on one device keeps `limit`
// frames of that device).
const LIMIT_OPTIONS = [100, 200, 500, 1000]
const DEFAULT_LIMIT = 200

const TRANSPORT_LABEL = { can: 'CAN', modbus: 'Modbus', mqtt: 'MQTT' }
// candump's words for a frame's direction; a Modbus exchange (a request and its
// answer in one record) has none
const DIR_LABEL = { in: 'RX', out: 'TX' }
const DIR_TITLE = { in: () => tr('received'), out: () => tr('sent') }

const PERSISTED_DEFAULTS = {
  transportFilter: '',
  linkFilter: '',
  deviceFilter: '',
  resultFilter: '',
  search: '',
  limit: DEFAULT_LIMIT,
}

const deviceNames = (frame) => frame.devices.map((d) => d.name)

const matches = (filters, frame) => {
  const { transportFilter, linkFilter, deviceFilter, resultFilter, search } = filters
  if (transportFilter && frame.transport !== transportFilter) return false
  if (linkFilter && frame.link !== linkFilter) return false
  if (deviceFilter && !deviceNames(frame).includes(deviceFilter)) return false
  if (resultFilter === 'errors' && !frame.error) return false
  if (resultFilter === 'ok' && frame.error) return false
  if (search) {
    const haystack = [frame.address, frame.op, frame.data, frame.error, ...deviceNames(frame)]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
    if (!haystack.includes(search.toLowerCase())) return false
  }
  return true
}

const distinct = (values) => [...new Set(values.filter(Boolean))].sort()

// the time to the millisecond - frames come many a second
const frameTime = (iso) => {
  const d = new Date(iso)
  const pad = (n, w = 2) => String(n).padStart(w, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`
}

const FramesTab = () => {
  const [rows, setRows] = useState([])
  const [matched, setMatched] = useState([])
  const [error, setError] = useState(null)
  const [available, setAvailable] = useState(true)
  const [paused, setPaused] = useState(false)
  const [pageState, setPageState] = usePersistedState(
    'nexusedge.communicationFrames',
    PERSISTED_DEFAULTS,
  )
  const { transportFilter, linkFilter, deviceFilter, resultFilter, search, limit } = pageState
  const limitRef = useRef(limit)
  const filtersRef = useRef({ transportFilter, linkFilter, deviceFilter, resultFilter, search })
  // the last record seen - the next poll asks for what came after it
  const lastRef = useRef(0)
  const [searchResetToken, setSearchResetToken] = useState(0)

  useEffect(() => {
    if (paused) return undefined
    let alive = true
    let timer
    const poll = async () => {
      try {
        const res = await request(
          `/buses/frames?after=${lastRef.current}&limit=${limitRef.current}`,
        )
        if (!alive) return
        setAvailable(res.available)
        setError(null)
        // a restarted device-service counts from 0 again
        if (res.last < lastRef.current) lastRef.current = 0
        else lastRef.current = res.last
        const fresh = (res.frames ?? []).slice().reverse() // newest first
        if (fresh.length) {
          setRows((prev) => [...fresh, ...prev].slice(0, limitRef.current))
          const hits = fresh.filter((f) => matches(filtersRef.current, f))
          if (hits.length) setMatched((prev) => [...hits, ...prev].slice(0, limitRef.current))
        }
      } catch (err) {
        if (alive) setError(err.message ?? String(err))
      }
      if (alive) timer = setTimeout(poll, POLL_MS)
    }
    poll()
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [paused])

  // a filter changed - its buffer starts from what the full one holds
  useEffect(() => {
    const filters = { transportFilter, linkFilter, deviceFilter, resultFilter, search }
    filtersRef.current = filters
    setMatched(rows.filter((f) => matches(filters, f)).slice(0, limitRef.current))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transportFilter, linkFilter, deviceFilter, resultFilter, search])

  const changeLimit = (next) => {
    limitRef.current = next
    setPageState({ limit: next })
    setRows((prev) => prev.slice(0, next))
    setMatched((prev) => prev.slice(0, next))
  }

  const clear = () => {
    setRows([])
    setMatched([])
  }

  const transports = useMemo(() => distinct(rows.map((f) => f.transport)), [rows])
  const links = useMemo(
    () => distinct(rows.map((f) => f.link).concat(linkFilter ? [linkFilter] : [])),
    [rows, linkFilter],
  )
  const devices = useMemo(
    () => distinct(rows.flatMap(deviceNames).concat(deviceFilter ? [deviceFilter] : [])),
    [rows, deviceFilter],
  )

  const hasActiveFilters = Boolean(
    transportFilter || linkFilter || deviceFilter || resultFilter || search,
  )
  const shown = hasActiveFilters ? matched : rows
  const resetFilters = () => {
    setPageState({
      transportFilter: '',
      linkFilter: '',
      deviceFilter: '',
      resultFilter: '',
      search: '',
    })
    setSearchResetToken((n) => n + 1)
  }

  if (!available) {
    return (
      <CAlert color="info">
        {tr('Bus traffic is not available: the device service address is not configured.')}
      </CAlert>
    )
  }

  return (
    <>
      <CRow className="mb-2 mx-1 g-2 align-items-center">
        <CCol xs="auto">
          <CFormSelect
            size="sm"
            value={limit}
            onChange={(e) => changeLimit(Number(e.target.value))}
            aria-label={tr('Buffer size')}
          >
            {LIMIT_OPTIONS.map((n) => (
              <option key={n} value={n}>
                {tr('Last {{count}}', { count: n })}
              </option>
            ))}
          </CFormSelect>
        </CCol>
        <CCol xs="auto">
          <CFormSelect
            size="sm"
            value={transportFilter}
            onChange={(e) => setPageState({ transportFilter: e.target.value })}
          >
            <option value="">{tr('All buses')}</option>
            {transports.map((x) => (
              <option key={x} value={x}>
                {TRANSPORT_LABEL[x] ?? x}
              </option>
            ))}
          </CFormSelect>
        </CCol>
        <CCol xs="auto">
          <CFormSelect
            size="sm"
            value={linkFilter}
            onChange={(e) => setPageState({ linkFilter: e.target.value })}
          >
            <option value="">{tr('All links')}</option>
            {links.map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </CFormSelect>
        </CCol>
        <CCol xs="auto">
          <CFormSelect
            size="sm"
            value={deviceFilter}
            onChange={(e) => setPageState({ deviceFilter: e.target.value })}
          >
            <option value="">{tr('All devices')}</option>
            {devices.map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </CFormSelect>
        </CCol>
        <CCol xs="auto">
          <CFormSelect
            size="sm"
            value={resultFilter}
            onChange={(e) => setPageState({ resultFilter: e.target.value })}
          >
            <option value="">{tr('All results')}</option>
            <option value="ok">{tr('Answered')}</option>
            <option value="errors">{tr('Errors only')}</option>
          </CFormSelect>
        </CCol>
        <CCol xs="auto">
          <TableSearchInput
            key={searchResetToken}
            value={search}
            onSearch={(value) => setPageState({ search: value })}
            placeholder={tr('Search...')}
          />
        </CCol>
        <CCol className="d-flex justify-content-end align-items-center gap-2">
          <CBadge
            color={paused ? 'secondary' : error ? 'danger' : 'success'}
            className="align-middle"
          >
            {paused ? tr('Paused') : error ? tr('Not reachable') : tr('Live')}
          </CBadge>
          <IconButton
            icon={paused ? cilMediaPlay : cilMediaPause}
            size="sm"
            center
            onClick={() => setPaused((p) => !p)}
            ariaLabel={paused ? tr('Resume') : tr('Pause')}
            title={paused ? tr('Resume') : tr('Pause')}
          />
          <IconButton icon={cilTrash} size="sm" center onClick={clear} ariaLabel={tr('Clear')} />
          <ResetFiltersButton active={hasActiveFilters} onClick={resetFilters} />
        </CCol>
      </CRow>

      {error && (
        <CAlert color="warning">
          {tr('Bus traffic is not available')}: {error}
        </CAlert>
      )}
      {rows.length === 0 ? (
        <p className="text-body-secondary mb-0">
          {tr('No frames yet - they appear as the buses work.')}
        </p>
      ) : shown.length === 0 ? (
        <CAlert color="info">{tr('No frames match this filter.')}</CAlert>
      ) : (
        <CTable hover responsive small className="align-middle">
          <CTableHead>
            <CTableRow>
              <CTableHeaderCell>{tr('Time')}</CTableHeaderCell>
              <CTableHeaderCell className={WIDE_ONLY}>{tr('Bus')}</CTableHeaderCell>
              <CTableHeaderCell>{tr('Address')}</CTableHeaderCell>
              <CTableHeaderCell>{tr('Data')}</CTableHeaderCell>
              <CTableHeaderCell className={WIDE_ONLY}>{tr('Devices')}</CTableHeaderCell>
              <CTableHeaderCell>{tr('Result')}</CTableHeaderCell>
            </CTableRow>
          </CTableHead>
          <CTableBody>
            {shown.map((f) => (
              <CTableRow key={f.seq}>
                <CTableDataCell>
                  <code>{frameTime(f.at)}</code>
                </CTableDataCell>
                <CTableDataCell className={WIDE_ONLY}>
                  <CBadge color="secondary" className="me-2">
                    {TRANSPORT_LABEL[f.transport] ?? f.transport}
                  </CBadge>
                  <span className="font-monospace small">{f.link}</span>
                </CTableDataCell>
                <CTableDataCell className="text-break">
                  {DIR_LABEL[f.dir] && (
                    <span
                      className="font-monospace small text-body-secondary me-2"
                      title={DIR_TITLE[f.dir]()}
                    >
                      {DIR_LABEL[f.dir]}
                    </span>
                  )}
                  <span className="font-monospace">{f.address}</span>
                  {f.op && <div className="small text-body-secondary font-monospace">{f.op}</div>}
                  {/* a phone: the devices under the address - no column of their own */}
                  {f.devices.length > 0 && (
                    <div className={cx(NARROW_ONLY, 'small text-body-secondary')}>
                      {deviceNames(f).join(', ')}
                    </div>
                  )}
                </CTableDataCell>
                <CTableDataCell className="text-break font-monospace small">
                  {f.data || '-'}
                </CTableDataCell>
                <CTableDataCell className={WIDE_ONLY}>
                  {f.devices.length
                    ? f.devices.map((d) => (
                        <div key={d.id}>
                          {d.name}
                          {d.nodeName && (
                            <span className="small text-body-secondary"> - {d.nodeName}</span>
                          )}
                        </div>
                      ))
                    : '-'}
                </CTableDataCell>
                <CTableDataCell className="text-break">
                  {f.error ? (
                    <span className="text-danger small" title={f.error}>
                      {f.error.length > 60 ? `${f.error.slice(0, 60)}...` : f.error}
                    </span>
                  ) : f.latencyMs ? (
                    <span className="small">
                      {f.latencyMs.toFixed(f.latencyMs < 1 ? 2 : 1)} {tr('ms')}
                    </span>
                  ) : (
                    <span className="small text-body-secondary">{tr('ok')}</span>
                  )}
                </CTableDataCell>
              </CTableRow>
            ))}
          </CTableBody>
        </CTable>
      )}
    </>
  )
}

export default FramesTab
