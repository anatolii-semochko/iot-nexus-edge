import React, { useEffect, useMemo, useRef, useState } from 'react'
import { cilTrash } from '@coreui/icons'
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
import { NARROW_ONLY, WIDE_ONLY, WIDE_ONLY_INLINE, cx } from '../../components/table/narrow'
import { smartDateTimeParts } from '../../utils/format'
import { subscribeToLiveEvents } from '../../api/liveSocket'
import ResetFiltersButton from '../../components/ResetFiltersButton'
import TableSearchInput from '../../components/table/TableSearchInput'
import { usePersistedState } from '../../hooks/usePersistedState'
import LiveBadge from '../devices/LiveBadge'
import IconButton from '../../components/IconButton'
import { t as tr } from 'src/i18n'

// How many recent messages to keep in the buffer - client-side only (no
// pagination, no server round trip - this is a raw tap on the socket, not
// a stored log), a user-picked cap rather than a fixed constant since
// "how much history" is a tradeoff the user watching the feed should make.
const LIMIT_OPTIONS = [100, 200, 500, 1000]
const DEFAULT_LIMIT = 500

// Registration for usePersistedState (AGENTS_TO_DO.md, 2026-08-01) - flat
// variant. `limit` rides along here too even though it's deliberately
// excluded from hasActiveFilters/resetFilters below (it changes what's
// buffered, not just what's shown) - it's still a UI preference worth
// restoring, the same role `pageSize` plays on every other persisted page.
const PERSISTED_DEFAULTS = {
  domainFilter: '',
  entityFilter: '',
  modeFilter: '',
  sourceFilter: '',
  search: '',
  limit: DEFAULT_LIMIT,
}

const modeColor = (mode) => (mode === 'MANUAL' ? 'warning' : 'success')

let nextRowId = 0

// Unique, non-empty values seen so far, for a filter dropdown's option
// list - built from the buffer itself (there's no fixed universe of
// domains/entities/resources/modes/sources to seed from, unlike e.g. the
// Processes page's Process Group selector), so a value only appears once
// at least one row carrying it has actually arrived. Normalized to String
// BEFORE deduping, not after - `event.entityId` arrives as a JS number in
// the initial device-state snapshot (cached from Redis, where it's a real
// integer) but as a string in every live event after that (parsed out of
// the routing key text) - deduping first and stringifying after let both
// forms of the same id through as two distinct Set entries, producing
// visibly duplicate options (e.g. "1" twice) once rendered.
const distinctValues = (values) =>
  [
    ...new Set(
      values.filter((value) => value !== undefined && value !== null && value !== '').map(String),
    ),
  ].sort()

// Same `domain.entityId` format the table's own Entity column renders -
// the entity filter/option list uses this composed key, not the bare
// entityId, both so the dropdown's labels actually mean something (a bare
// "1" doesn't say which domain it belongs to) and so an id that happens to
// collide across domains doesn't merge into one filter option.
const entityKey = (event) => `${event.domain}.${event.entityId}`

/**
 * Raw feed of every message the shared WebSocket receives (apps/messaging-
 * gateway, AGENTS.md section 9) - unfiltered at the socket level, newest
 * first. A debugging/visibility tool for the bus itself, distinct from the
 * per-device overlays on Device Detail / Dev Simulator. Lives in the Logs
 * nav group (section 29) alongside the Logs page - it moved out of
 * Devices, its component folder didn't (still imports LiveBadge from
 * views/devices).
 *
 * Filters (domain/entity/mode/source selectors + free-text search - no
 * resource selector anymore, a Device is atomic now, AGENTS_TO_DO.md's
 * 2026-07-27 Device/Node refactor) are purely client-side over the
 * in-memory buffer above, not a server query - "Clear" still empties the
 * whole buffer; "Reset filters" (only shown once a filter is active) just
 * narrows/widens what's shown of what's already buffered.
 */
// The Communication page's Events tab (2026-12-17 - the former Live Events page).
// Two buffers of `limit` events each: every event, and the events matching the
// filters - a filter on one device keeps `limit` events of that device, not the
// few of them left among the last `limit` of all (a filter change re-seeds it
// from the first buffer).
const matches = (filters, { routingKey, event }) => {
  const { domainFilter, entityFilter, modeFilter, sourceFilter, search } = filters
  if (domainFilter && event.domain !== domainFilter) return false
  if (entityFilter && entityKey(event) !== entityFilter) return false
  if (modeFilter && event.mode !== modeFilter) return false
  if (sourceFilter && event.source !== sourceFilter) return false
  if (search) {
    const haystack = [
      routingKey,
      event.domain,
      event.entityId,
      event.value,
      event.mode,
      event.source,
    ]
      .filter((value) => value !== undefined && value !== null)
      .join(' ')
      .toLowerCase()
    if (!haystack.includes(search.toLowerCase())) return false
  }
  return true
}

// an event's time as ISO - the system tick sends epoch milliseconds, the others ISO text
const eventTime = (event) =>
  typeof event.timestamp === 'number' ? new Date(event.timestamp).toISOString() : event.timestamp

// a value as people read it: a float's binary noise trimmed (2784.9900000000002 -> 2784.99)
const showValue = (value) => {
  if (value === undefined) return '-'
  if (typeof value === 'number' && !Number.isInteger(value))
    return String(Number(value.toPrecision(12)))
  return String(value)
}

const LiveEvents = () => {
  const [rows, setRows] = useState([])
  const [matched, setMatched] = useState([])
  const [pageState, setPageState] = usePersistedState(
    'nexusedge.liveEventsPage',
    PERSISTED_DEFAULTS,
  )
  const { domainFilter, entityFilter, modeFilter, sourceFilter, search, limit } = pageState
  const setDomainFilter = (value) => setPageState({ domainFilter: value })
  const setEntityFilter = (value) => setPageState({ entityFilter: value })
  const setModeFilter = (value) => setPageState({ modeFilter: value })
  const setSourceFilter = (value) => setPageState({ sourceFilter: value })
  const setSearch = (value) => setPageState({ search: value })
  // The subscription effect below reads this instead of `limit` directly
  // so changing the limit doesn't need to unsubscribe/resubscribe from the
  // socket - only `changeLimit` (a plain event handler, not an effect)
  // needs to react to the change, by trimming the buffer immediately.
  // Seeded from the persisted value, not the module default, so a
  // restored buffer-size preference applies from the very first live
  // event, not only after the next manual change.
  const limitRef = useRef(limit)
  // the subscription below reads the filters through this ref (kept current by the
  // filter effect further down) - no resubscribing to the socket on every change
  const filtersRef = useRef({ domainFilter, entityFilter, modeFilter, sourceFilter, search })
  // Bumped on reset to force TableSearchInput to remount with a blank
  // value - same pattern already established elsewhere (it owns its own
  // typing state after mount and never resyncs from a changed `value` prop).
  // Not itself persisted - a remount trigger, not meaningful state.
  const [searchResetToken, setSearchResetToken] = useState(0)

  useEffect(
    () =>
      subscribeToLiveEvents(({ routingKey, event }) => {
        const row = { id: nextRowId++, routingKey, event }
        setRows((prev) => [row, ...prev].slice(0, limitRef.current))
        if (matches(filtersRef.current, row)) {
          setMatched((prev) => [row, ...prev].slice(0, limitRef.current))
        }
      }),
    [],
  )

  // a filter changed - its buffer starts from what the full one holds
  useEffect(() => {
    const filters = { domainFilter, entityFilter, modeFilter, sourceFilter, search }
    filtersRef.current = filters
    setMatched(rows.filter((row) => matches(filters, row)).slice(0, limitRef.current))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [domainFilter, entityFilter, modeFilter, sourceFilter, search])

  // Not a filter (excluded from hasActiveFilters/resetFilters below) - this
  // changes what's actually kept in the buffer, not just what's shown of
  // it. Trims the existing buffer right away rather than waiting for it to
  // shrink naturally as old rows age out, so lowering the limit has an
  // immediate, visible effect.
  const changeLimit = (nextLimit) => {
    limitRef.current = nextLimit
    setPageState({ limit: nextLimit })
    setRows((prev) => prev.slice(0, nextLimit))
    setMatched((prev) => prev.slice(0, nextLimit))
  }

  const clear = () => {
    setRows([])
    setMatched([])
  }

  const domains = useMemo(() => distinctValues(rows.map((row) => row.event.domain)), [rows])
  const entities = useMemo(
    () =>
      distinctValues(
        rows
          .filter(
            (row) =>
              row.event.entityId !== undefined &&
              row.event.entityId !== null &&
              row.event.entityId !== '',
          )
          .map((row) => entityKey(row.event))
          // the chosen one stays in the list after it left the full buffer
          .concat(entityFilter ? [entityFilter] : []),
      ),
    [rows, entityFilter],
  )
  const modes = useMemo(() => distinctValues(rows.map((row) => row.event.mode)), [rows])
  const sources = useMemo(() => distinctValues(rows.map((row) => row.event.source)), [rows])

  const hasActiveFilters = Boolean(
    domainFilter || entityFilter || modeFilter || sourceFilter || search,
  )
  const filtered = hasActiveFilters ? matched : rows
  const resetFilters = () => {
    setPageState({
      domainFilter: '',
      entityFilter: '',
      modeFilter: '',
      sourceFilter: '',
      search: '',
    })
    setSearchResetToken((t) => t + 1)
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
            value={domainFilter}
            onChange={(e) => setDomainFilter(e.target.value)}
          >
            <option value="">{tr('All domains')}</option>
            {domains.map((domain) => (
              <option key={domain} value={domain}>
                {domain}
              </option>
            ))}
          </CFormSelect>
        </CCol>
        <CCol xs="auto">
          <CFormSelect
            size="sm"
            value={entityFilter}
            onChange={(e) => setEntityFilter(e.target.value)}
          >
            <option value="">{tr('All entities')}</option>
            {entities.map((entity) => (
              <option key={entity} value={entity}>
                {entity}
              </option>
            ))}
          </CFormSelect>
        </CCol>
        <CCol xs="auto">
          <CFormSelect size="sm" value={modeFilter} onChange={(e) => setModeFilter(e.target.value)}>
            <option value="">{tr('All modes')}</option>
            {modes.map((mode) => (
              <option key={mode} value={mode}>
                {mode}
              </option>
            ))}
          </CFormSelect>
        </CCol>
        <CCol xs="auto">
          <CFormSelect
            size="sm"
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
          >
            <option value="">{tr('All sources')}</option>
            {sources.map((source) => (
              <option key={source} value={source}>
                {source}
              </option>
            ))}
          </CFormSelect>
        </CCol>
        <CCol xs="auto">
          <TableSearchInput
            key={searchResetToken}
            value={search}
            onSearch={setSearch}
            placeholder={tr('Search...')}
          />
        </CCol>
        <CCol className="d-flex justify-content-end align-items-center gap-2">
          <LiveBadge />
          <IconButton icon={cilTrash} size="sm" center onClick={clear} ariaLabel={tr('Clear')} />
          <ResetFiltersButton active={hasActiveFilters} onClick={resetFilters} />
        </CCol>
      </CRow>

      {rows.length === 0 ? (
        <p className="text-body-secondary mb-0">
          {tr('No messages yet - waiting for live events...')}
        </p>
      ) : filtered.length === 0 ? (
        <CAlert color="info">{tr('No events match this filter.')}</CAlert>
      ) : (
        <CTable hover responsive small>
          <CTableHead>
            <CTableRow>
              <CTableHeaderCell scope="col">{tr('Time')}</CTableHeaderCell>
              <CTableHeaderCell scope="col" className={WIDE_ONLY}>
                {tr('Routing key')}
              </CTableHeaderCell>
              <CTableHeaderCell scope="col">{tr('Entity')}</CTableHeaderCell>
              <CTableHeaderCell scope="col">{tr('Value')}</CTableHeaderCell>
              <CTableHeaderCell scope="col" className={WIDE_ONLY}>
                {tr('Mode')}
              </CTableHeaderCell>
              <CTableHeaderCell scope="col" className={WIDE_ONLY}>
                {tr('Source')}
              </CTableHeaderCell>
            </CTableRow>
          </CTableHead>
          <CTableBody>
            {filtered.map((row) => (
              <CTableRow key={row.id}>
                <CTableDataCell>
                  <code className={WIDE_ONLY_INLINE}>{eventTime(row.event) ?? '-'}</code>
                  {/* a phone: the time alone (the day is today's - a live stream) */}
                  <code className={NARROW_ONLY}>{smartDateTimeParts(eventTime(row.event))[1]}</code>
                </CTableDataCell>
                <CTableDataCell className={WIDE_ONLY}>
                  <code>{row.routingKey}</code>
                </CTableDataCell>
                <CTableDataCell className="text-break">
                  {row.event.domain}.{row.event.entityId}
                  {/* a phone: the mode and the source under the entity - no columns of their own */}
                  <div className={cx(NARROW_ONLY, 'small text-body-secondary')}>
                    {[row.event.mode, row.event.source].filter(Boolean).join(' - ')}
                  </div>
                </CTableDataCell>
                <CTableDataCell className="text-break">{showValue(row.event.value)}</CTableDataCell>
                <CTableDataCell className={WIDE_ONLY}>
                  {row.event.mode ? (
                    <CBadge color={modeColor(row.event.mode)} className="mb-1">
                      {row.event.mode}
                    </CBadge>
                  ) : (
                    '-'
                  )}
                </CTableDataCell>
                <CTableDataCell className={WIDE_ONLY}>{row.event.source ?? '-'}</CTableDataCell>
              </CTableRow>
            ))}
          </CTableBody>
        </CTable>
      )}
    </>
  )
}

export default LiveEvents
