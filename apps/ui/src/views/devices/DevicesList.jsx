import React, { useEffect, useRef, useState } from 'react'
import { simulationTint, useHideSimulation } from '../../presentation'
import {
  CAlert,
  CBadge,
  CButton,
  CCard,
  CCardBody,
  CCardHeader,
  CCol,
  CFormCheck,
  CFormInput,
  CFormSelect,
  CRow,
  CSpinner,
  CTab,
  CTabList,
  CTabs,
  CTable,
  CTableBody,
  CTableDataCell,
  CTableHead,
  CTableHeaderCell,
  CTableRow,
} from '@coreui/react'
import CIcon from '@coreui/icons-react'
import { cilCheck, cilLibrary, cilReload, cilSettings, cilX } from '@coreui/icons'
import { api } from '../../api/client'
import { useCan } from '../../access'
import { deviceSimulators } from '../../deviceTypeRegistry'
import GroupsConfigModal from '../../components/GroupsConfigModal'
import IconButton from '../../components/IconButton'
import ResetFiltersButton from '../../components/ResetFiltersButton'
import Switch from '../../components/Switch'
import ExpandAllToggleButton from '../../components/table/ExpandAllToggleButton'
import { NARROW_ONLY, NarrowFields, WIDE_ONLY, cx } from '../../components/table/narrow'
import PulseDot from '../../components/indicators/PulseDot'
import ExpandToggleButton from '../../components/table/ExpandToggleButton'
import LibraryTypeLink from '../../components/table/LibraryTypeLink'
import { useExpandableRows } from '../../hooks/useExpandableRows'
import { useNow } from '../../hooks/useNow'
import { usePagination } from '../../hooks/usePagination'
import { usePersistedState } from '../../hooks/usePersistedState'
import {
  useDeviceLiveState,
  useDevicesMetadataLiveState,
  useLiveConnectionStatus,
} from '../../api/useLiveDevice'
import { useNodesLiveState } from '../../api/useLiveNode'
import RowStatusBadge from '../../components/table/RowStatusBadge'
import TablePagination from '../../components/table/TablePagination'
import TableSearchInput from '../../components/table/TableSearchInput'
import { formatNumber, formatRelativeTime, formatSmartDateTime } from '../../utils/format'
import DeviceMediaTab from './DeviceMediaTab'
import DeviceSettingsModal from './DeviceSettingsModal'
import DeviceValueChart, { useValueTrail } from './DeviceValueChart'
import NumericStepper from './NumericStepper'
import AiButton from '../../components/ai/AiButton'
import PageTitle from '../../components/PageTitle'
import { t } from 'src/i18n'

// How long to wait after the last slider/stepper move before actually
// sending it (DeviceValueEditor's own handleSimulate below) - dragging a
// range input fires onChange on every pixel step; without this, every one
// of those would hit the API and the message bus. Same value the old Dev
// Simulator page used before this control moved here (AGENTS_TO_DO.md,
// 2026-08-29 "СИМУЛЯЦІЯ").
const SLIDER_DEBOUNCE_MS = 150

const modeColor = (mode) => {
  switch (mode) {
    case 'MANUAL':
      return 'warning'
    case 'SERVICE':
      return 'info'
    default:
      return 'success'
  }
}

// Registration for usePersistedState (AGENTS_TO_DO.md, 2026-08-01, joined
// 2026-08-02 by `expandedIds`) - flat variant, same as NodesList.jsx.
const PERSISTED_DEFAULTS = {
  search: '',
  groupFilter: '',
  nodeFilter: '',
  statusFilter: '',
  pageSize: 10,
  expandedIds: [],
}

const backendColor = (backend) => (backend === 'physical' ? 'primary' : 'info')

// Devices list redesign (AGENTS_TO_DO.md, 2026-08-14): icon column, with
// an optional colored-circle background when this device's own boolean
// value is true (device.capabilities.color, editable via
// DeviceSettingsModal).
const iconUrl = (iconPath) => (iconPath ? `/api${iconPath}` : null)

const DeviceIcon = ({ iconPath, activeColor, active }) => {
  const url = iconUrl(iconPath)
  const showBackground = active && Boolean(activeColor)
  return (
    <div
      style={{
        width: 32,
        height: 32,
        borderRadius: '50%',
        backgroundColor: showBackground ? activeColor : 'transparent',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {url ? (
        <img src={url} alt="" style={{ width: 20, height: 20, objectFit: 'contain' }} />
      ) : (
        <CIcon icon={cilLibrary} className="text-body-secondary" />
      )}
    </div>
  )
}

// Value column - number as-is, a green/red circle+check/x for Bool (same
// idiom as the icon's own active-color circle, just fixed colors since
// this one isn't user-configurable), "JSON" for anything compound (a
// Device is meant to be atomic - AGENTS.md section 30 - this is a
// display-safety fallback, not an expected case), "-" when no value is
// known yet.
const ValueCell = ({ value }) => {
  if (value === undefined || value === null) return <span className="text-body-secondary">-</span>
  if (typeof value === 'boolean') {
    return (
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: 22,
          height: 22,
          borderRadius: '50%',
          backgroundColor: value ? '#2eb85c' : '#e55353',
        }}
      >
        <CIcon icon={value ? cilCheck : cilX} style={{ color: '#fff', width: 12, height: 12 }} />
      </span>
    )
  }
  if (typeof value === 'number') return <span>{formatNumber(value)}</span>
  if (typeof value === 'object')
    return (
      <CBadge color="secondary" className="mb-1">
        JSON
      </CBadge>
    )
  return <span>{String(value)}</span>
}

// A field whose own value is compound (capabilities, data_logger_control,
// heartbeat_control, dualState...) renders as inline JSON rather than
// being recursively flattened into more rows - simplest option that
// stays readable, per the user's own "якщо глибше - можливо json"
// suggestion (AGENTS_TO_DO.md, 2026-08-15).
const formatFieldValue = (value) => {
  if (value === undefined || value === null || value === '') {
    return <span className="text-body-secondary">-</span>
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'object') {
    return (
      <code className="small text-body-secondary" style={{ wordBreak: 'break-all' }}>
        {JSON.stringify(value)}
      </code>
    )
  }
  return String(value)
}

// Borderless label/value table, one per side of the expand row (below).
// Was a flexbox item with a fixed `flex: '0 1 420px'` basis (2026-08-15,
// to stop a plain 100%-wide Bootstrap table forcing its sibling onto its
// own line) - that fix over-corrected: the fixed basis reserved 420px
// regardless of how narrow the table's own content actually was, and
// capped it at 420px even when the page had far more room to spare, so
// wide values (Capabilities/Data Logger JSON) wrapped awkwardly into a
// narrow column while a large blank margin sat unused to the right
// (found live, 2026-08-16 - "права таблиця має великий відступ
// справа"). Replaced with a CSS Grid parent (below) instead: each table
// now fills its own grid column exactly (`w-auto` removed, default
// Bootstrap `width: 100%` applies within that column), and grid's own
// `auto-fit`/`minmax` sizing is what decides column count/width, not a
// per-table flex-basis guess.
const KeyValueTable = ({ title, rows }) => (
  <div>
    <div
      className="text-body-secondary text-uppercase fw-semibold text-decoration-underline mb-1"
      style={{ fontSize: '0.6875rem', letterSpacing: '0.04em' }}
    >
      {title}
    </div>
    <CTable small borderless className="mb-0 small">
      <CTableBody>
        {rows
          .filter((row) => row.value !== undefined)
          .map((row) => (
            <CTableRow key={row.label}>
              <CTableDataCell
                className="text-body-secondary bg-transparent"
                style={{ width: 150, padding: '0.125rem 0.5rem 0.125rem 0' }}
              >
                {row.label}
              </CTableDataCell>
              <CTableDataCell className="bg-transparent" style={{ padding: '0.125rem 0.5rem' }}>
                {formatFieldValue(row.value)}
              </CTableDataCell>
            </CTableRow>
          ))}
      </CTableBody>
    </CTable>
  </div>
)

// Detail row (AGENTS_TO_DO.md, 2026-08-02, redesigned 2026-08-15,
// re-laid-out 2026-08-16) - two borderless tables: live/reading data on
// the left (from `fetched`, the same GET /devices/:id DeviceRow already
// fetches once), permanent/registry data on the right (from `device`,
// the list row - id/type/node/backend/EdgeX identity/capabilities/...).
// Replaces the old LED/buzzer-specific big indicator entirely - the
// collapsed row's own icon+value cell already covers that at-a-glance
// role now (section 53). CSS Grid, not flexbox (see KeyValueTable's own
// comment) - `auto-fit`/`minmax(320px, 1fr)` puts both tables on one row
// when there's room for two >=320px columns, wraps to one column
// per row otherwise, and each column claims its own fair share of
// whatever width is actually available instead of a fixed guess.

// Interactive override control (AGENTS_TO_DO.md, 2026-08-29 "СИМУЛЯЦІЯ",
// Devices page Value tab) - moved in from the old Dev Simulator page
// (DeviceSimulatorRow there, now Simulator.jsx's own process-scoped
// page instead - see that file's header comment for the split), same
// write paths: `onWrite` (PUT /devices/:id, always MANUAL) for a
// writable device, `onSimulate` (PUT /devices/:id/simulate, debounced)
// for a readOnly one, `onRelease` (POST /devices/:id/release) to return
// a MANUAL device to AUTO. Only rendered for `backend: 'virtual'`
// devices (DeviceDetailRow below) - same scope the old page's own
// `listDevices().filter(d => d.backend === 'virtual')` already had, a
// physical device isn't meant to be poked from the UI this way.
const DeviceValueEditor = ({ device, value, mode, onWrite, onSimulate, onRelease }) => {
  const can = useCan()
  const [busy, setBusy] = useState(false)
  const debounceTimer = useRef(null)
  useEffect(() => () => clearTimeout(debounceTimer.current), [])

  const handleWrite = async (next) => {
    setBusy(true)
    try {
      await onWrite(next)
    } finally {
      setBusy(false)
    }
  }
  const handleSimulate = (next) => {
    clearTimeout(debounceTimer.current)
    debounceTimer.current = setTimeout(() => onSimulate(next), SLIDER_DEBOUNCE_MS)
  }
  const handleRelease = async () => {
    setBusy(true)
    try {
      await onRelease()
    } finally {
      setBusy(false)
    }
  }

  const readOnly = device.capabilities?.readOnly
  const CustomSimulator = deviceSimulators[device.type]
  // a sensor's value is simulated, an actuator's written - without that right (access.js) no override
  if (!can(readOnly ? 'devices.simulate' : 'devices.write', { device: device.id })) return null

  return (
    <div className="mt-2">
      <div
        className="text-body-secondary text-uppercase fw-semibold mb-1"
        style={{ fontSize: '0.6875rem', letterSpacing: '0.04em' }}
      >
        {t('Override')}
      </div>
      <div className="d-flex align-items-center gap-2 flex-wrap">
        {CustomSimulator ? (
          // Same readOnly branch the generic paths below use - a writable
          // device's own `.../simulate` call is rejected server-side (400
          // "not read-only", routes/devices.ts).
          <CustomSimulator
            value={value}
            min={device.capabilities?.min}
            max={device.capabilities?.max}
            step={device.capabilities?.step}
            color={device.capabilities?.color}
            onChange={readOnly ? handleSimulate : handleWrite}
          />
        ) : device.valueType === 'Bool' ? (
          <CFormCheck
            checked={value === true}
            disabled={busy}
            onChange={(e) => handleWrite(e.target.checked)}
          />
        ) : typeof value === 'string' ? (
          readOnly ? (
            <span className="text-body-secondary">{value}</span>
          ) : (
            <CFormInput
              size="sm"
              defaultValue={value ?? ''}
              disabled={busy}
              onBlur={(e) => handleWrite(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur()
              }}
            />
          )
        ) : (
          <NumericStepper
            value={value}
            step={device.capabilities?.step ?? (/^u?int/i.test(device.valueType ?? '') ? 1 : 0.5)}
            min={device.capabilities?.min}
            max={device.capabilities?.max}
            // AGENTS_TO_DO.md 2026-09-14 - this control was rounding a
            // Float device's own reading to 2 decimals, hiding real
            // precision (e.g. an aquarium light channel's own Watts
            // value). An integer device has nothing to gain from extra
            // decimals; a Float one gets enough to show its own value in
            // full for any practical reading, without displaying raw
            // floating-point noise.
            precision={/^u?int/i.test(device.valueType ?? '') ? 0 : 6}
            editable
            busy={busy}
            onCommit={(next) => (readOnly ? handleSimulate(next) : handleWrite(next))}
          />
        )}
        {!readOnly && (
          <CButton
            size="sm"
            color={mode === 'MANUAL' ? 'warning' : 'secondary'}
            variant={mode === 'MANUAL' ? undefined : 'outline'}
            disabled={busy || mode !== 'MANUAL'}
            onClick={handleRelease}
          >
            {busy ? <CSpinner size="sm" /> : t('Auto')}
          </CButton>
        )}
      </div>
    </div>
  )
}

const ValueTab = ({
  device,
  fetched,
  value,
  mode,
  valueAuto,
  valueManual,
  expiresAt,
  readError,
  effectivelySimulated,
  trail,
  pollable,
  onWrite,
  onSimulate,
  onRelease,
}) => (
  <div>
    {/* the table and, for a number or a Bool, its chart since the row opened (DeviceValueChart) */}
    <div className="d-flex flex-wrap gap-3 align-items-start">
      <div>
        <KeyValueTable
          title={t('Value')}
          rows={[
            // a failing device has no current value (Last reading says when the last one was)
            { label: t('Value'), value: readError ? undefined : formatNumber(value) },
            { label: t('Value type'), value: fetched?.valueType },
            { label: t('Units'), value: fetched?.units },
            { label: t('Mode'), value: mode },
            { label: t('Auto value'), value: valueAuto },
            { label: t('Manual value'), value: valueManual },
            // formatRelativeTime (utils/format.js, already used by
            // NodesList.jsx's own last-heartbeat column) is typed for an
            // ISO string but really just does `new Date(x)` - an epoch-ms
            // number (readingOrigin/expiresAt) works identically.
            {
              label: t('Last reading'),
              value: fetched?.readingOrigin ? formatRelativeTime(fetched.readingOrigin) : undefined,
            },
            // Same overdue threshold DeviceRow's own row-color check uses
            // (data_logger_control's periodSeconds * error.
            // numberSkippedPeriods) - previously only visible indirectly as
            // the row turning danger-red, not as an actual value (AGENTS_TO_DO.md,
            // 2026-08-15: "не бачу значення expiration").
            { label: t('Expires'), value: expiresAt ? formatRelativeTime(expiresAt) : undefined },
            // a physical device's last failed read - why its row is an Error (deviceReadErrors.ts)
            ...(readError
              ? [
                  {
                    label: t('Read error'),
                    value: `${formatRelativeTime(readError.at)}: ${readError.message}`,
                  },
                ]
              : []),
          ]}
        />
      </div>
      {trail && (
        <DeviceValueChart
          deviceId={device.id}
          points={trail.points}
          units={fetched?.units}
          bool={trail.bool}
          pollable={pollable}
        />
      )}
    </div>
    {/* A readOnly device's Override only makes sense while it's actually
        simulated - it writes straight through EdgeX (routes/devices.ts's
        own PUT .../simulate), and a physical sensor can never really be
        "overridden" (AGENTS_TO_DO.md, 2026-08-30: "фізично ми на нього
        впливати не можемо"). A writable device's Override is a real
        production MANUAL-mode control regardless of simulated state, so
        stays unconditional here (backend === 'virtual' only, as before). */}
    {device.backend === 'virtual' && (!device.capabilities?.readOnly || effectivelySimulated) && (
      <DeviceValueEditor
        device={device}
        value={value}
        mode={mode}
        onWrite={onWrite}
        onSimulate={onSimulate}
        onRelease={onRelease}
      />
    )}
  </div>
)

// Info tab (AGENTS_TO_DO.md, 2026-08-29 "СИМУЛЯЦІЯ") - the old single
// "Device" table split into two side-by-side tables by category: registry
// identity (what this row IS) on the left, EdgeX/simulation wiring +
// per-feature config blobs on the right. Same CSS Grid two-column layout
// the old table pair already used (KeyValueTable's own comment explains
// why grid, not flexbox).
const InfoTab = ({ device }) => (
  <div
    style={{
      display: 'grid',
      gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
      gap: '0.5rem 2rem',
    }}
  >
    <KeyValueTable
      title={t('Identity')}
      rows={[
        { label: 'ID', value: device.id },
        { label: t('Type'), value: device.type },
        { label: t('Node'), value: device.node_name },
        { label: t('Backend'), value: device.backend },
        { label: t('Created'), value: formatSmartDateTime(device.created_at) },
        { label: t('Updated'), value: formatSmartDateTime(device.updated_at) },
      ]}
    />
    <KeyValueTable
      title={t('EdgeX & Config')}
      rows={[
        { label: t('EdgeX name'), value: device.edgex_device_name },
        { label: t('EdgeX status'), value: device.edgex?.operatingState },
        { label: t('Simulated'), value: device.simulated },
        { label: t('Simulated twin'), value: device.edgex_device_name_simulated },
        { label: t('Capabilities'), value: device.capabilities },
        { label: t('Data Logger'), value: device.data_logger_control },
        { label: t('Heartbeat Control'), value: device.heartbeat_control },
      ]}
    />
  </div>
)

const DETAIL_TABS = [
  { key: 'value', label: t('Value') },
  { key: 'info', label: t('Info') },
]
// Media devices (AGENTS.md section 81) get a Media tab between the two.
const MEDIA_DETAIL_TABS = [DETAIL_TABS[0], { key: 'media', label: t('Media') }, DETAIL_TABS[1]]

// Detail row (AGENTS_TO_DO.md, 2026-08-02, redesigned 2026-08-15,
// re-laid-out 2026-08-16, retabbed 2026-08-29 "СИМУЛЯЦІЯ") - Value/Info
// tabs, same "CTabs/CTabList + conditionally-rendered content, not
// CTabContent/CTabPanel" idiom LibraryItemDetailRow.jsx already
// established, so switching tabs never re-fetches or remounts the live
// value editor mid-edit.
const DeviceDetailRow = ({
  device,
  fetched,
  value,
  mode,
  valueAuto,
  valueManual,
  expiresAt,
  readError,
  lastReadingAt,
  pollable,
  effectivelySimulated,
  onWrite,
  onSimulate,
  onRelease,
}) => {
  const [activeTab, setActiveTab] = useState('value')
  // the value's trail while the row is open - held here, not in the tab, so the Info tab keeps it
  const points = useValueTrail(device.id, readError ? null : value, lastReadingAt)
  const bool = fetched?.valueType === 'Bool' || typeof value === 'boolean'
  const charted = bool || typeof value === 'number' || points.length > 0
  return (
    <div className="pt-0 pb-3 px-2">
      <CTabs activeItemKey={activeTab} onChange={setActiveTab}>
        <CTabList variant="tabs" className="mb-3">
          {(device.capabilities?.media ? MEDIA_DETAIL_TABS : DETAIL_TABS).map((tab) => (
            <CTab key={tab.key} itemKey={tab.key}>
              {tab.label}
            </CTab>
          ))}
        </CTabList>
      </CTabs>
      {activeTab === 'value' && (
        <ValueTab
          device={device}
          fetched={fetched}
          value={value}
          mode={mode}
          valueAuto={valueAuto}
          valueManual={valueManual}
          expiresAt={expiresAt}
          readError={readError}
          effectivelySimulated={effectivelySimulated}
          trail={charted ? { points, bool } : null}
          pollable={pollable}
          onWrite={onWrite}
          onSimulate={onSimulate}
          onRelease={onRelease}
        />
      )}
      {activeTab === 'media' && device.capabilities?.media && (
        <DeviceMediaTab device={device} value={value} effectivelySimulated={effectivelySimulated} />
      )}
      {activeTab === 'info' && <InfoTab device={device} />}
    </div>
  )
}

// One device's own row - owns the single fetch-once-then-overlay-live
// value (moved up from DeviceDetailRow, 2026-08-14, since the collapsed
// row now shows the value too, not just the expanded one) and the
// overdue/staleness check.
const DeviceRow = ({
  device,
  expanded,
  onToggleExpand,
  onToggleSimulated,
  onOpenSettings,
  onSimulateValue,
  onWriteValue,
  onReleaseValue,
  effectivelySimulated,
}) => {
  // what this person may do with this device (access.js - the server decides)
  const can = useCan()
  const [fetched, setFetched] = useState(null)
  const live = useDeviceLiveState(device.id)
  // Still needed even though isOverdue/expiresAt are no longer computed
  // here (AGENTS.md section 62) - the "Last reading"/"Expires" cells
  // (formatRelativeTime) read Date.now() internally at render time, so
  // this hook's own re-render-every-second is what makes "5 seconds ago"
  // keep ticking over on screen without any of *this* row's own data
  // actually changing.
  useNow()

  // AGENTS.md section 62 - one mount-time fetch for this row's own value/
  // isOverdue, same as NodesList.jsx's per-row state (section 61): both
  // GET /devices/:id (any on-demand UI read, including this one) and
  // POST /devices/:id/log (Data Logger's own periodic write-cadence read)
  // now publish a live `device` event whenever the *computed* overdue
  // status actually changes, so a passive transition converges without
  // this row ever polling again itself - useDeviceLiveState above already
  // subscribes to that. Previously mount-only was a real bug (section 60:
  // a row that went Error, computed from a stale client-side snapshot,
  // could never come back to OK) specifically *because* nothing else kept
  // it current; that's no longer true now that isOverdue is itself a
  // server-computed, live-pushed field.
  useEffect(() => {
    api
      .getDevice(device.id)
      .then(setFetched)
      .catch(() => {})
  }, [device.id])

  // "Read now" - a physical device answers a live read on demand (GET /devices/:id reads it
  // through EdgeX and pushes the result to every open page, a failure included); a virtual or
  // simulated one has nothing to poll - its value is the simulation's, already live
  const [reading, setReading] = useState(false)
  const canReadNow =
    device.backend === 'physical' &&
    !effectivelySimulated &&
    !!device.edgex_device_name &&
    !!device.capabilities?.edgexResource
  const readNow = () => {
    setReading(true)
    api
      .getDevice(device.id)
      .then(setFetched)
      .catch(() => {})
      .finally(() => setReading(false))
  }

  const value = live.value !== undefined ? live.value : fetched?.value
  // Mode/Auto/Manual (AGENTS_TO_DO.md, 2026-08-29 "СИМУЛЯЦІЯ", moved in
  // from the old Dev Simulator page's own DeviceSimulatorRow) - `live`
  // wins the same way `value` above does, falling back to the one-time
  // fetch's own `dualState`. A readOnly (sensor) device has no Dual
  // Devices Model mode at all (AGENTS.md section 6/7) - no fallback to a
  // misleading "AUTO" here either.
  const dualState = fetched?.dualState
  const mode = live.mode ?? dualState?.mode
  const valueAuto = live.valueAuto ?? dualState?.valueAuto
  const valueManual = live.valueManual ?? dualState?.valueManual
  // Reading timestamp: prefer a live WebSocket event (freshest, if one
  // has arrived this session) over the one-time fetch's own
  // `readingOrigin` (EdgeX's own reading timestamp - correct even on a
  // page that just loaded and hasn't seen a live event yet). `live.
  // timestamp` is an ISO string (dualDevicesModel.ts's own
  // `new Date().toISOString()`), not the ms-epoch number `readingOrigin`
  // already is - normalized to ms here so the two are comparable.
  const lastReadingAt = live.timestamp
    ? new Date(live.timestamp).getTime()
    : (fetched?.readingOrigin ?? null)

  // Overdue/staleness (AGENTS_TO_DO.md, 2026-08-14: "danger, якщо
  // прострочений"; moved server-side 2026-08-16, AGENTS.md section 62,
  // dataLoggerControl.ts's computeOverdue - same math as before, just no
  // longer duplicated client-side) - `live` wins when a push has arrived
  // this session (only present on an actual status change, see
  // useLiveDevice.js), otherwise whatever the last fetch computed.
  const isOverdue = live.isOverdue ?? fetched?.isOverdue ?? false
  const expiresAt = live.expiresAt ?? fetched?.expiresAt ?? null
  // a physical device's last failed read (the bus, the device not answering) - an Error
  // with its reason even without an overdue limit; `live` null - a read was good again
  const readError =
    live.readError !== undefined ? live.readError : (fetched?.readError ?? device.readError ?? null)
  // EdgeX's OperatingState (PLAN_LIVENESS.md): DOWN - the device-service gave up on the device
  // (AllowedFails failed requests, or its protocol said so) until it answers again
  const operatingState = live.operatingState ?? device.edgex?.operatingState
  const down = operatingState === 'DOWN'
  const statusReason =
    readError?.message ?? (down ? t('The device does not answer (EdgeX: DOWN)') : undefined)
  // while its reads fail a device has no current value - "-", not the last one (Last reading
  // still says when that was)
  const shownValue = readError || down ? null : value

  // Background-color rule (AGENTS_TO_DO.md, 2026-08-15, applied across
  // Devices/Nodes/Processes tables): error -> danger, simulation -> info
  // (not warning - a device has no separate "warning" tier of its own
  // today, only overdue/error and simulated). Overdue wins over
  // simulated - same "highest severity wins, never both at once"
  // precedence ProcessesTable.jsx's own row color already uses.
  // RowStatusBadge (column 1 below) derives its label from this exact
  // value, not a second parallel condition, so the two can't drift.
  const hideSimulation = useHideSimulation()
  const rowColor =
    isOverdue || readError || down ? 'danger' : simulationTint(effectivelySimulated, hideSimulation)
  const noBorderWhenExpanded = expanded ? 'border-bottom-0' : undefined
  const backend = (
    <CBadge color={backendColor(device.backend)} className="mb-1">
      {device.backend}
    </CBadge>
  )
  const typeLink = <LibraryTypeLink kind="device" typeName={device.type} />

  return (
    <React.Fragment>
      <CTableRow color={rowColor}>
        <CTableDataCell className={cx(WIDE_ONLY, noBorderWhenExpanded)}>
          <RowStatusBadge rowColor={rowColor} title={statusReason} />
        </CTableDataCell>
        <CTableDataCell className={cx(WIDE_ONLY, noBorderWhenExpanded)}>{backend}</CTableDataCell>
        <CTableDataCell className={cx(WIDE_ONLY, noBorderWhenExpanded)}>
          <DeviceIcon
            iconPath={device.icon_path}
            activeColor={device.capabilities?.color}
            active={value === true}
          />
        </CTableDataCell>
        <CTableDataCell className={cx('text-break', noBorderWhenExpanded)}>
          {/* the control node's Pulse: written every orchestrator tick, its value never changes - only
              its arrival matters; it pulses on every write, as the header's tick dot (PulseDot) */}
          {device.type === 'pulse' ? (
            <PulseDot beat={live.timestamp} label={t('Pulse - written every system tick')} />
          ) : (
            <ValueCell value={shownValue} />
          )}
        </CTableDataCell>
        <CTableDataCell className={noBorderWhenExpanded}>
          {device.name}
          {/* a phone: the status under the name - no column of its own (the row's tint shows it too) */}
          <div className={NARROW_ONLY}>
            <RowStatusBadge rowColor={rowColor} title={statusReason} />
          </div>
        </CTableDataCell>
        <CTableDataCell className={cx(WIDE_ONLY, noBorderWhenExpanded)}>
          {device.node_name ?? '-'}
        </CTableDataCell>
        <CTableDataCell className={cx(WIDE_ONLY, noBorderWhenExpanded)}>{typeLink}</CTableDataCell>
        <CTableDataCell className={`text-end ${noBorderWhenExpanded ?? ''}`}>
          <div className="d-flex justify-content-end align-items-center gap-1 flex-nowrap ne-row-actions">
            <AiButton action subject={{ type: 'device', id: device.id }} label={device.name} />
            {canReadNow && (
              <IconButton
                icon={cilReload}
                size="sm"
                center
                disabled={reading}
                onClick={readNow}
                title={t('Read now')}
                ariaLabel={t('Read {{name}} now', { name: device.name })}
              />
            )}
            {can('devices.manage', { device: device.id }) && (
              <IconButton
                icon={cilSettings}
                size="sm"
                center
                onClick={onOpenSettings}
                ariaLabel={`${device.name} settings`}
              />
            )}
            {/* physical <-> its simulated twin - only where a twin exists (or it is on it now); a
                device without one has nothing to switch, the control is left out, not disabled */}
            {device.node_id === null &&
              (device.simulated || !!device.edgex_device_name_simulated) &&
              (!hideSimulation || can('devices.simulate', { device: device.id })) && (
                <Switch
                  checked={device.simulated}
                  onChange={onToggleSimulated}
                  disabled={!can('devices.simulate', { device: device.id })}
                  activeColor="var(--cui-danger)"
                  ariaLabel={
                    device.simulated
                      ? t('{{name}} is simulated - switch to physical', { name: device.name })
                      : t('{{name}} is physical - switch to simulated', { name: device.name })
                  }
                />
              )}
            <ExpandToggleButton expanded={expanded} onClick={onToggleExpand} />
          </div>
        </CTableDataCell>
      </CTableRow>
      {expanded && (
        <CTableRow color={rowColor}>
          <CTableDataCell colSpan={8} className="p-0">
            <NarrowFields
              fields={[
                { label: t('Backend'), value: backend },
                { label: t('Node'), value: device.node_name },
                { label: t('Type'), value: typeLink },
              ]}
            />
            <DeviceDetailRow
              device={device}
              fetched={fetched}
              value={value}
              mode={mode}
              valueAuto={valueAuto}
              valueManual={valueManual}
              expiresAt={expiresAt}
              readError={readError}
              lastReadingAt={lastReadingAt}
              pollable={canReadNow}
              effectivelySimulated={effectivelySimulated}
              onWrite={onWriteValue}
              onSimulate={onSimulateValue}
              onRelease={onReleaseValue}
            />
          </CTableDataCell>
        </CTableRow>
      )}
    </React.Fragment>
  )
}

const matchesSearch = (device, search) => {
  if (!search) return true
  const needle = search.toLowerCase()
  return [device.name, device.type].some((field) => field?.toLowerCase().includes(needle))
}

// A node-attached device has no `simulated` switch of its own - it's
// visually "simulated" right now whenever its parent node is
// (`node_simulated`, from SELECT_DEVICE_LIST_BASE's own join). Factored
// out (AGENTS_TO_DO.md, 2026-08-16) so the new status filter and the row
// loop's own `effectivelySimulated` prop use the exact same rule.
const deviceEffectivelySimulated = (device) =>
  device.node_id === null ? device.simulated : device.node_simulated

// Background-color rule (section 56): error -> danger, simulation -> info.
// `device.isOverdue` here is the list route's own last-known snapshot
// (AGENTS_TO_DO.md, 2026-08-16 - GET /devices now includes it), which is
// what the status filter runs against; each DeviceRow's own rendered
// color instead uses its live-updated isOverdue (mount fetch + live
// push) - marginally fresher, but the two agree within one read/push
// interval of each other.
const deviceRowColor = (device, hideSimulation = false) =>
  device.isOverdue || device.readError || device.edgex?.operatingState === 'DOWN'
    ? 'danger'
    : simulationTint(deviceEffectivelySimulated(device), hideSimulation)

const STATUS_FILTER_OPTIONS = [
  { value: '', label: t('All statuses') },
  { value: 'ok', label: 'OK' },
  { value: 'danger', label: t('Error') },
  { value: 'info', label: t('Simulation') },
]

/**
 * Devices list (AGENTS_TO_DO.md, 2026-08-01, redesigned 2026-08-14) - Device
 * Group and Node filters, a page-level Config button (left of Clear
 * Filters) that manages the Device Group list itself, and a per-row
 * Settings popup that edits *this* device's group memberships (multiple -
 * shared devices), Node assignment (single, nullable), and capabilities
 * (Physical ID placeholder, active-background-color) together. Name is
 * plain text now, not a link - the old dedicated /devices/:id page was
 * removed (2026-08-14, "У нас є розгортка" - the expand row already
 * covers it).
 */
const DevicesList = () => {
  const hideSimulation = useHideSimulation()
  const [devices, setDevices] = useState(null)
  const [deviceGroups, setDeviceGroups] = useState([])
  const [nodes, setNodes] = useState([])
  const [error, setError] = useState(null)
  const [pageState, setPageState] = usePersistedState('nexusedge.devicesPage', PERSISTED_DEFAULTS)
  const { search, groupFilter, nodeFilter, statusFilter, expandedIds } = pageState
  const setSearch = (value) => setPageState({ search: value })
  const setGroupFilter = (value) => setPageState({ groupFilter: value })
  const setNodeFilter = (value) => setPageState({ nodeFilter: value })
  const setStatusFilter = (value) => setPageState({ statusFilter: value })
  const setExpandedIds = (ids) => setPageState({ expandedIds: ids })
  const { isExpanded, toggleOne } = useExpandableRows(expandedIds, setExpandedIds)
  // Not persisted - a TableSearchInput remount trigger only, see
  // NodesList.jsx's identical comment.
  const [searchResetToken, setSearchResetToken] = useState(0)
  const [configVisible, setConfigVisible] = useState(false)
  const [settingsDevice, setSettingsDevice] = useState(null)
  const deviceMetadata = useDevicesMetadataLiveState()
  const liveNodes = useNodesLiveState()
  const connected = useLiveConnectionStatus()

  const reloadDevices = () =>
    api
      .listDevices()
      .then(setDevices)
      .catch((err) => setError(err.message))
  const reloadDeviceGroups = () =>
    api
      .listDeviceGroups()
      .then(setDeviceGroups)
      .catch((err) => setError(err.message))

  // Partial physical network (AGENTS_TO_DO.md, 2026-08-09/10) - standalone
  // devices only (node-attached ones switch via their node instead, see
  // NodesList.jsx - the server rejects this call for those anyway).
  const handleToggleSimulated = (device) =>
    api
      .setDeviceSimulated(device.id, !device.simulated)
      .then(reloadDevices)
      .catch((err) => setError(err.message))

  // Value tab's own DeviceValueEditor (AGENTS_TO_DO.md, 2026-08-29
  // "СИМУЛЯЦІЯ", moved in from the old Dev Simulator page) - three write
  // paths, same ones that page's own DeviceSimulatorRow used. No
  // reloadDevices() after any of them - unlike handleToggleSimulated
  // above (a registry/metadata change with no live push of its own until
  // section 65 built one), a value/mode write already lands via the live
  // `device` event useDeviceLiveState subscribes to, so every open tab
  // (including this row's own) converges without a refetch.
  const handleSimulateValue = (device, value) =>
    api.simulateDevice(device.id, value).catch((err) => setError(err.message))
  const handleWriteValue = (device, value) =>
    api.writeDevice(device.id, value).catch((err) => setError(err.message))
  const handleReleaseValue = (device) =>
    api.releaseDevice(device.id).catch((err) => setError(err.message))

  useEffect(() => {
    reloadDevices()
    reloadDeviceGroups()
    api
      .listNodes()
      .then(setNodes)
      .catch((err) => setError(err.message))
  }, [])

  // AGENTS_TO_DO.md, 2026-08-23 - replaces the old DEVICES_POLL_MS list
  // poll (section 15/63's own deferred item - "toggling a node's own
  // simulated flag from a different tab doesn't push any live event this
  // page subscribes to... not migrated to [`node`] in this pass"). Two
  // live sources now cover what that poll used to converge every 10s:
  // `deviceMetadata` (routes/devices.ts's publishDeviceMetadata, on
  // rename/group/node reassignment/simulated/capabilities) patches a
  // device's own row directly; `liveNodes` (the same `node` domain
  // NodesList.jsx already uses) patches `node_name`/`node_simulated` for
  // every device attached to a node that changed - no full refetch
  // either way. Only a dropped-then-restored WebSocket connection still
  // needs a one-shot catch-up fetch (can't have delivered anything while
  // down) - `connected`'s own `false -> true` transition, skipping the
  // initial mount (see NodesList.jsx's identical pattern).
  const isFirstConnect = useRef(true)
  useEffect(() => {
    if (!connected) return
    if (isFirstConnect.current) {
      isFirstConnect.current = false
      return
    }
    reloadDevices()
  }, [connected])

  const devicesWithLive = (devices ?? []).map((device) => {
    const metadata = deviceMetadata[device.id]
    const liveNode = device.node_id !== null ? liveNodes[device.node_id] : undefined
    if (!metadata && !liveNode) return device
    return {
      ...device,
      ...metadata,
      ...(liveNode && { node_name: liveNode.name, node_simulated: liveNode.simulated }),
    }
  })

  const filtered = devicesWithLive
    .filter((device) => matchesSearch(device, search))
    .filter(
      (device) => !groupFilter || (device.device_group_ids ?? []).includes(Number(groupFilter)),
    )
    .filter((device) => !nodeFilter || String(device.node_id) === nodeFilter)
    .filter(
      (device) =>
        !statusFilter || (deviceRowColor(device, hideSimulation) || 'ok') === statusFilter,
    )
  const { page, pageSize, pageItems, totalItems, setPage, setPageSize } = usePagination(filtered, {
    pageSize: pageState.pageSize,
    onPageSizeChange: (size) => setPageState({ pageSize: size }),
  })

  const hasActiveFilters =
    Boolean(search) || Boolean(groupFilter) || Boolean(nodeFilter) || Boolean(statusFilter)
  const handleResetFilters = () => {
    setPageState({ search: '', groupFilter: '', nodeFilter: '', statusFilter: '' })
    setSearchResetToken((token) => token + 1)
  }

  return (
    <CCard className="mb-4">
      <CCardHeader>
        <PageTitle title={t('Devices')} />
      </CCardHeader>
      <CCardBody>
        {error && <CAlert color="danger">{error}</CAlert>}
        {!error && !devices && <CSpinner color="primary" />}
        {!error && devices && (
          <>
            <CRow className="mb-2 mx-1  g-2 align-items-center">
              <CCol xs="auto">
                <CFormSelect
                  size="sm"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  aria-label={t('Filter by status')}
                >
                  {STATUS_FILTER_OPTIONS.filter(
                    (opt) => !hideSimulation || opt.value !== 'info',
                  ).map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </CFormSelect>
              </CCol>
              <CCol xs="auto">
                <CFormSelect
                  size="sm"
                  value={groupFilter}
                  onChange={(e) => setGroupFilter(e.target.value)}
                >
                  <option value="">{t('All groups')}</option>
                  {deviceGroups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </CFormSelect>
              </CCol>
              <CCol xs="auto">
                <CFormSelect
                  size="sm"
                  value={nodeFilter}
                  onChange={(e) => setNodeFilter(e.target.value)}
                >
                  <option value="">{t('All nodes')}</option>
                  {nodes.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.name}
                    </option>
                  ))}
                </CFormSelect>
              </CCol>
              <CCol xs="auto">
                <TableSearchInput
                  key={searchResetToken}
                  value={search}
                  onSearch={setSearch}
                  placeholder={t('Search by name, type...')}
                />
              </CCol>
              <CCol className="d-flex justify-content-end gap-2">
                <IconButton
                  icon={cilSettings}
                  size="sm"
                  center
                  onClick={() => setConfigVisible(true)}
                  ariaLabel={t('Configure Device Groups')}
                />
                <ResetFiltersButton active={hasActiveFilters} onClick={handleResetFilters} />
              </CCol>
            </CRow>
            {filtered.length === 0 ? (
              <CAlert color="info">
                {devices.length === 0
                  ? t('No devices registered yet.')
                  : t('No devices match these filters.')}
              </CAlert>
            ) : (
              <>
                <CTable responsive>
                  <CTableHead>
                    <CTableRow>
                      <CTableHeaderCell scope="col" className={WIDE_ONLY}>
                        {t('Status')}
                      </CTableHeaderCell>
                      <CTableHeaderCell scope="col" className={WIDE_ONLY}>
                        {t('Backend')}
                      </CTableHeaderCell>
                      <CTableHeaderCell scope="col" className={WIDE_ONLY}></CTableHeaderCell>
                      <CTableHeaderCell scope="col">{t('Value')}</CTableHeaderCell>
                      <CTableHeaderCell scope="col">{t('Name')}</CTableHeaderCell>
                      <CTableHeaderCell scope="col" className={WIDE_ONLY}>
                        {t('Node')}
                      </CTableHeaderCell>
                      <CTableHeaderCell scope="col" className={WIDE_ONLY}>
                        {t('Type')}
                      </CTableHeaderCell>
                      <CTableHeaderCell scope="col" className="text-end">
                        <div className="d-flex justify-content-end align-items-center gap-2">
                          <span>{t('Actions')}</span>
                          <ExpandAllToggleButton
                            ids={pageItems.map((device) => device.id)}
                            expandedIds={expandedIds}
                            setExpandedIds={setExpandedIds}
                          />
                        </div>
                      </CTableHeaderCell>
                    </CTableRow>
                  </CTableHead>
                  <CTableBody>
                    {pageItems.map((device) => {
                      const effectivelySimulated = deviceEffectivelySimulated(device)
                      return (
                        <DeviceRow
                          key={device.id}
                          device={device}
                          expanded={isExpanded(device.id)}
                          onToggleExpand={() => toggleOne(device.id)}
                          onToggleSimulated={() => handleToggleSimulated(device)}
                          onOpenSettings={() => setSettingsDevice(device)}
                          onSimulateValue={(value) => handleSimulateValue(device, value)}
                          onWriteValue={(value) => handleWriteValue(device, value)}
                          onReleaseValue={() => handleReleaseValue(device)}
                          effectivelySimulated={effectivelySimulated}
                        />
                      )
                    })}
                  </CTableBody>
                </CTable>
                <TablePagination
                  page={page}
                  pageSize={pageSize}
                  totalItems={totalItems}
                  onPageChange={setPage}
                  onPageSizeChange={setPageSize}
                />
              </>
            )}
          </>
        )}
      </CCardBody>
      <GroupsConfigModal
        visible={configVisible}
        onClose={() => setConfigVisible(false)}
        title={t('Device Groups')}
        addLabel={t('Add Group')}
        namePlaceholder={t('Group name')}
        items={deviceGroups}
        onAdd={async (name) => {
          await api.createDeviceGroup(name)
          reloadDeviceGroups()
        }}
        onRename={async (id, name) => {
          await api.renameDeviceGroup(id, name)
          reloadDeviceGroups()
          reloadDevices()
        }}
        onDelete={async (id) => {
          await api.deleteDeviceGroup(id)
          reloadDeviceGroups()
          reloadDevices()
        }}
      />
      <DeviceSettingsModal
        visible={Boolean(settingsDevice)}
        onClose={() => setSettingsDevice(null)}
        device={settingsDevice}
        deviceGroups={deviceGroups}
        nodes={nodes}
        onSaved={reloadDevices}
      />
    </CCard>
  )
}

export default DevicesList
