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
// The bus / link / device filters go to the server (2026-12-20): the
// device-service keeps a ring per link and narrows before the limit, so a
// rarely read device's exchanges are there however busy a meter's link is; a
// changed filter reloads from what it holds. Their choices come from the bus
// catalog (GET /buses - every link and the devices it serves), not only from
// the frames on screen. Result and search narrow on the page.
const POLL_MS = 1000
const CATALOG_REFRESH_MS = 30000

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

// a device filter is a device's id (a name stored by an older page - none)
const deviceIdOf = (v) => (/^\d+$/.test(String(v ?? '')) ? String(v) : '')

const matches = (filters, frame) => {
  const { transportFilter, linkFilter, deviceFilter, resultFilter, search } = filters
  if (transportFilter && frame.transport !== transportFilter) return false
  if (linkFilter && frame.link !== linkFilter) return false
  if (deviceFilter && !frame.devices.some((d) => String(d.id) === deviceFilter)) return false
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
  const { transportFilter, linkFilter, resultFilter, search, limit } = pageState
  const deviceFilter = deviceIdOf(pageState.deviceFilter)
  // every link the device-service knows and the devices on it (GET /buses)
  const [catalog, setCatalog] = useState([])
  const limitRef = useRef(limit)
  const filtersRef = useRef({ transportFilter, linkFilter, deviceFilter, resultFilter, search })
  // the last record seen - the next poll asks for what came after it
  const lastRef = useRef(0)
  // the server-side filter the buffers hold (a query string) - null before the first load
  const scopeRef = useRef(null)
  const [searchResetToken, setSearchResetToken] = useState(0)

  useEffect(() => {
    let alive = true
    let timer
    const load = async () => {
      try {
        const res = await request('/buses')
        if (alive) setCatalog(res.links ?? [])
      } catch {
        // the frames still show; the choices fall back to them
      }
      if (alive) timer = setTimeout(load, CATALOG_REFRESH_MS)
    }
    load()
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [])

  useEffect(() => {
    if (paused) return undefined
    let alive = true
    let timer
    const narrow = new URLSearchParams()
    if (transportFilter) narrow.set('transport', transportFilter)
    if (linkFilter) narrow.set('link', linkFilter)
    if (deviceFilter) narrow.set('deviceId', deviceFilter)
    // a changed server-side filter (not a resumed pause) - the buffers start again from
    // what the device-service holds for it; the first answer replaces them
    let restart = scopeRef.current !== narrow.toString()
    if (restart) {
      scopeRef.current = narrow.toString()
      lastRef.current = 0
    }
    const poll = async () => {
      try {
        const res = await request(
          `/buses/frames?after=${lastRef.current}&limit=${limitRef.current}${narrow.size ? `&${narrow}` : ''}`,
        )
        if (!alive) return
        setAvailable(res.available)
        setError(null)
        // a restarted device-service counts from 0 again
        if (res.last < lastRef.current) lastRef.current = 0
        else lastRef.current = res.last
        const fresh = (res.frames ?? []).slice().reverse() // newest first
        const hits = fresh.filter((f) => matches(filtersRef.current, f))
        if (restart) {
          restart = false
          setRows(fresh.slice(0, limitRef.current))
          setMatched(hits.slice(0, limitRef.current))
        } else if (fresh.length) {
          setRows((prev) => [...fresh, ...prev].slice(0, limitRef.current))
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
  }, [paused, transportFilter, linkFilter, deviceFilter])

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

  const transports = useMemo(
    () => distinct(catalog.map((l) => l.transport).concat(rows.map((f) => f.transport))),
    [catalog, rows],
  )
  // the links of the chosen bus; the devices of the chosen link (or bus) - from the catalog,
  // so a device read rarely is there to pick before any frame of it is on screen
  const inScope = (l) =>
    (!transportFilter || l.transport === transportFilter) && (!linkFilter || l.link === linkFilter)
  const links = useMemo(
    () =>
      distinct(
        catalog
          .filter((l) => !transportFilter || l.transport === transportFilter)
          .map((l) => l.link)
          .concat(
            rows.map((f) => f.link),
            linkFilter ? [linkFilter] : [],
          ),
      ),

    [catalog, rows, transportFilter, linkFilter],
  )
  const devices = useMemo(() => {
    const byId = new Map()
    for (const l of catalog.filter(inScope))
      for (const d of l.devices ?? []) byId.set(String(d.id), d.name)
    for (const f of rows) for (const d of f.devices) byId.set(String(d.id), d.name)
    return [...byId.entries()].sort((a, b) => a[1].localeCompare(b[1]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalog, rows, transportFilter, linkFilter])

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
            {devices.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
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
