import React, { Suspense, useState } from 'react'
import {
  CAlert,
  CBadge,
  CButton,
  CCol,
  CFormSelect,
  CRow,
  CSpinner,
  CTable,
  CTableBody,
  CTableDataCell,
  CTableHead,
  CTableHeaderCell,
  CTableRow,
} from '@coreui/react'
import { cilSettings, cilTrash } from '@coreui/icons'
import { api } from '../../api/client'
import { useCan } from '../../access'
import { useProcessLiveState } from '../../api/useLiveProcess'
import IconButton from '../../components/IconButton'
import ResetFiltersButton from '../../components/ResetFiltersButton'
import RowStatusBadge from '../../components/table/RowStatusBadge'
import Switch from '../../components/Switch'
import ExpandAllToggleButton from '../../components/table/ExpandAllToggleButton'
import {
  NARROW_ONLY,
  NarrowFields,
  NarrowFieldsRow,
  WIDE_ONLY,
  cx,
} from '../../components/table/narrow'
import ExpandToggleButton from '../../components/table/ExpandToggleButton'
import LibraryTypeLink from '../../components/table/LibraryTypeLink'
import TablePagination from '../../components/table/TablePagination'
import TableSearchInput from '../../components/table/TableSearchInput'
import { useExpandableRows } from '../../hooks/useExpandableRows'
import { usePagination } from '../../hooks/usePagination'
import { processPanels } from '../../processTypeRegistry'
import ProcessSettingsModal from './ProcessSettingsModal'
import WemRow from './WemRow'
import AiButton from '../../components/ai/AiButton'
import { t } from 'src/i18n'

const statusColor = (status) => (status === 'on' ? 'success' : 'secondary')

// Exactly the ON/OFF pair (order-independent) - the one action set this
// row renders as a Switch instead of a button-per-action (AGENTS.md
// section 26). Any other action set (the still-unimplemented START/PAUSE/
// STOP - AGENTS.md section 10) keeps the original button rendering below,
// unchanged and still there for exactly that future case, not deleted.
const isOnOffActions = (actions) =>
  actions.length === 2 && actions.includes('ON') && actions.includes('OFF')

// Fixed width so a button's content swapping between its label and a busy
// spinner never changes the button's own box size - letting it changed
// the "Actions" column's width for every row the instant one row's button
// went busy, which looked like the whole table jumping.
const ACTION_BUTTON_STYLE = { width: '4rem' }

const ProcessRow = ({
  process,
  expanded,
  onToggleExpand,
  onReload,
  onError,
  tabGroups,
  messageGroups,
  onGroupsChange,
  extraAction,
  registeredKinds,
  statusLabel,
  showPower = true,
  overrideRowColor,
}) => {
  const live = useProcessLiveState(process.id)
  // `status` is a deliberately non-urgent, timer-only broadcast field
  // (AGENTS.md section 24) - `live.status` can lag the actual value by up
  // to a whole broadcast interval, which made the ON/OFF switch below
  // visibly snap back to its pre-click position right after every click.
  // The API route now forces an immediate broadcast right after the
  // action lands, so that lag is normally sub-second - but `status` below
  // still prefers `live.status` over `process.status` (REST), so
  // `optimisticStatus` MUST only be released once `live.status` itself
  // confirms the new value, not merely `process.status` (the REST reload
  // `onReload` triggers). Comparing against `process.status` too - an
  // earlier version of this did - let a stale `live.status` show through
  // for the remaining gap the instant the REST reload landed first,
  // producing a visible optimistic -> stale -> correct double-flip instead
  // of a single clean transition. Once released, an external change (a
  // safety cutoff, another operator) still wins as soon as the live
  // broadcast reports it, same as before.
  const [optimisticStatus, setOptimisticStatus] = useState(null)
  const pendingOptimisticStatus =
    optimisticStatus !== null && live.status !== optimisticStatus ? optimisticStatus : null
  const status = pendingOptimisticStatus ?? live.status ?? process.status
  const critical = live.critical ?? process.critical
  const warning = live.warning ?? process.warning
  // Simulation processes only (AGENTS_TO_DO.md, 2026-08-29) - whether this
  // process's own target Node/Device is currently in simulated mode, the
  // second gate alongside `status` above. Same live-over-REST fallback.
  const simulationTargetSimulated =
    live.simulationTargetSimulated ?? process.simulationTargetSimulated
  // Process management (AGENTS_TO_DO.md, 2026-08-14) - a row whose kind
  // isn't in the running orchestrator's own registered-kinds list yet
  // (registeredKinds === null while that fetch is still in flight, in
  // which case this deliberately reads as "not pending" rather than
  // flashing every row warning for a moment on every page load).
  const pendingRestart = registeredKinds !== null && !registeredKinds.includes(process.kind)
  // Error always wins over warning (AGENTS.md section 21), which wins over
  // pending-restart - a row is never more than one of these styles at
  // once, same "highest severity wins" precedence used everywhere else.
  const rowColor = critical
    ? 'danger'
    : warning
      ? 'warning'
      : pendingRestart
        ? 'warning'
        : undefined
  // Simulator.jsx's own "Off means fully inert" rule (AGENTS_TO_DO.md,
  // 2026-08-29: "процес і його статус не реагують на інші процеси і
  // статуси ніяк") - an operator-off simulation process shows neither a
  // leftover error tint from before it was switched off nor the label
  // that would come with it. No-op (returns `rowColor` unchanged) unless
  // a caller actually supplies this.
  const effectiveRowColor = overrideRowColor
    ? overrideRowColor(process, { status, rowColor })
    : rowColor
  const [deleteBusy, setDeleteBusy] = useState(false)
  const handleDelete = async () => {
    setDeleteBusy(true)
    try {
      await api.deleteProcess(process.id)
      onReload()
    } catch (err) {
      onError(err.message)
      setDeleteBusy(false)
    }
  }
  // Only actually rendered once the row is expanded (AGENTS.md section
  // 22) - see WemRow below, nested at the end of the detail panel.
  const messages = live.messages ?? process.messages ?? []
  // Which specific action is in flight, not a single shared boolean - only
  // the button the user actually clicked shows a spinner; the other one
  // (already disabled, since it matches the pre-click status) never did.
  // what this person may do with this process (access.js - the server decides)
  const can = useCan()
  const canControl = can('processes.control', { process: process.id })
  const canManage = can('processes.manage', { process: process.id })
  const [busyAction, setBusyAction] = useState(null)
  const [settingsVisible, setSettingsVisible] = useState(false)

  const handleAction = async (action) => {
    setBusyAction(action)
    if (isOnOffActions(process.actions)) {
      setOptimisticStatus(action.toLowerCase())
    }
    try {
      await api.doProcessAction(process.id, action)
      onReload()
    } catch (err) {
      setOptimisticStatus(null)
      onError(err.message)
    } finally {
      setBusyAction(null)
    }
  }

  const Panel = processPanels[process.kind]
  // Messages now render *inside* the expanded detail panel itself (its
  // last piece, after Panel's own content - see WemRow.jsx), not as their
  // own always-visible row - so they can no longer make the collapsed
  // table jump when they appear/disappear, and the only row that can ever
  // follow the plain row is the panel row.
  const noBorderWhenExpanded = expanded && Panel ? 'border-bottom-0' : undefined
  const typeLink = <LibraryTypeLink kind="process" typeName={process.kind} />
  const power = status ? (
    <CBadge color={statusColor(status)} className="mb-1">
      {status.toUpperCase()}
    </CBadge>
  ) : (
    <CBadge color="info" className="mb-1">
      {t('Running')}
    </CBadge>
  )
  // the columns a phone hides (components/table/narrow.jsx) - in the expanded part
  const narrowFields = [
    { label: t('Group'), value: process.group_name },
    { label: t('Type'), value: typeLink },
  ]

  return (
    <>
      <CTableRow color={effectiveRowColor}>
        <CTableDataCell className={noBorderWhenExpanded}>
          <RowStatusBadge
            rowColor={effectiveRowColor}
            defaultLabel={statusLabel?.(process, { status, simulationTargetSimulated })}
          />
          {pendingRestart && (
            <CBadge
              color="warning"
              className="ms-1 mb-1"
              title={t(
                "This kind isn't loaded in the running orchestrator yet - restart it to activate.",
              )}
            >
              {t('Pending restart')}
            </CBadge>
          )}
        </CTableDataCell>
        {showPower && (
          <CTableDataCell className={cx(WIDE_ONLY, noBorderWhenExpanded)}>{power}</CTableDataCell>
        )}
        <CTableDataCell className={noBorderWhenExpanded}>
          {process.name}
          {/* a phone: the power under the name - no column of its own */}
          {showPower && <div className={NARROW_ONLY}>{power}</div>}
        </CTableDataCell>
        <CTableDataCell className={cx(WIDE_ONLY, noBorderWhenExpanded)}>
          {process.group_name}
        </CTableDataCell>
        <CTableDataCell className={cx(WIDE_ONLY, noBorderWhenExpanded)}>{typeLink}</CTableDataCell>
        <CTableDataCell className={`text-end ${noBorderWhenExpanded ?? ''}`}>
          {/* Single row, right-aligned, left-to-right: on/off, settings,
              remove-from-dashboard, expand toggle - i.e. right-to-left
              detailsToggle/removeFromDashboard/settings/onOff, since that's
              the order the user actually reads it in. `flex-nowrap` keeps
              every control on one line instead of wrapping under a narrow
              column. */}
          <div className="d-flex justify-content-end align-items-center gap-1 flex-nowrap ne-row-actions ne-row-actions-wide">
            {isOnOffActions(process.actions) ? (
              <Switch
                checked={status === 'on'}
                onChange={(next) => handleAction(next ? 'ON' : 'OFF')}
                disabled={busyAction !== null || !canControl}
                ariaLabel={`${process.name} power`}
              />
            ) : (
              process.actions.map((action) => {
                const isCurrent = action.toLowerCase() === status
                return (
                  <CButton
                    key={action}
                    size="sm"
                    style={ACTION_BUTTON_STYLE}
                    color={isCurrent ? statusColor(status) : 'secondary'}
                    variant={isCurrent ? undefined : 'outline'}
                    disabled={busyAction !== null || isCurrent || !canControl}
                    onClick={() => handleAction(action)}
                  >
                    {busyAction === action ? <CSpinner size="sm" /> : action}
                  </CButton>
                )
              })
            )}
            <AiButton action subject={{ type: 'process', id: process.id }} label={process.name} />
            {canManage && (
              <IconButton
                icon={cilSettings}
                size="sm"
                center
                onClick={() => setSettingsVisible(true)}
                ariaLabel={t('Process settings')}
              />
            )}
            {canManage && (
              <IconButton
                icon={cilTrash}
                size="sm"
                center
                disabled={deleteBusy}
                onClick={handleDelete}
                ariaLabel={t('Delete {{name}}', { name: process.name })}
              />
            )}
            {extraAction?.(process)}
            {Panel ? (
              <ExpandToggleButton expanded={expanded} onClick={onToggleExpand} />
            ) : (
              <ExpandToggleButton
                className={NARROW_ONLY}
                expanded={expanded}
                onClick={onToggleExpand}
              />
            )}
          </div>
        </CTableDataCell>
      </CTableRow>
      {expanded && !Panel && <NarrowFieldsRow fields={narrowFields} colSpan={showPower ? 6 : 5} />}
      {expanded && Panel && (
        <CTableRow color={effectiveRowColor}>
          <CTableDataCell colSpan={showPower ? 6 : 5} className="p-0">
            <NarrowFields fields={narrowFields} />
            {/* `display: grid; grid-template-columns: minmax(0, 1fr)` -
                not decorative, load-bearing sizing (nexus-edge-aquarium's
                own AGENTS.md, "Power Curves polish: Viewer gridlines +
                Editor width/scroll fix", 2026-09-04): CoreUI's `CTable`
                defaults to `table-layout: auto`, which still consults a
                descendant's own preferred (min-content) width when sizing
                columns even through an `overflow: auto` wrapper with no
                explicit width - so a process kind whose own expanded
                Panel renders a wide table (aquarium-light-control's own
                Month/Year Profiles tabs, reported live 2026-09-19) can
                inflate this whole Processes table, and the whole page,
                instead of scrolling inside its own row. An explicit
                `minmax(0, ...)` grid track is the one sizing context that
                actually ignores a descendant's intrinsic content width -
                every Panel gets this for free here, not just aquarium's
                own. */}
            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)' }}>
              <Suspense fallback={<CSpinner size="sm" />}>
                <Panel process={process} onConfigChange={onReload} />
              </Suspense>
              <WemRow messages={messages} />
            </div>
          </CTableDataCell>
        </CTableRow>
      )}
      <ProcessSettingsModal
        visible={settingsVisible}
        onClose={() => setSettingsVisible(false)}
        process={process}
        tabGroups={tabGroups}
        messageGroups={messageGroups}
        onSaved={() => {
          // The popup can write both group membership (Tab/Message
          // Groups) AND this process's own `config` (any kind's
          // ExtraSection) in one Save - onGroupsChange alone only
          // refreshed the former, leaving `processes` (this table's own
          // data, sourced from a one-shot GET, not the live WS domain -
          // config was deliberately left out of that push, AGENTS.md
          // section 24) stale until an unrelated full reload happened to
          // fire. Confirmed live: a Settings-popup config save survived
          // even a hard page reload without this, since GET /processes
          // itself was always fresh - only this component's own cached
          // copy of it wasn't being asked to refetch.
          onReload()
          onGroupsChange()
        }}
      />
    </>
  )
}

/**
 * Shared table body (filters + search + pagination + expandable rows) for
 * every Processes-page tab (AGENTS.md section 22 redesign) - extracted out
 * of the old single-tab ProcessesList.jsx so Dashboard/All/Controllable/
 * Permanent/each Tab Group tab all render through one implementation
 * instead of duplicating it six-plus times.
 *
 * `processes` is already scoped to whatever this tab means (the caller's
 * job, same client-side-filter style the page always used) - this
 * component only ever applies the filters below on top of that.
 *
 * `filters` (`{ search?, group?, type?, status? }`) is which controls to
 * actually render - a given tab declares its own combination
 * (ProcessesList.jsx's `TAB_FILTERS` map is the single place that decides
 * this), not a single on/off switch. `group`/`type`/`status` read/write
 * `groupFilter`/`typeFilter`/`statusFilter` + their `onXChange` callbacks;
 * when a flag is false the matching control isn't rendered and its filter
 * is skipped entirely, regardless of whatever stale value the prop might
 * still hold.
 *
 * The filter row always renders, even when the current filters match zero
 * processes - an earlier version returned the "no processes match" alert
 * *instead of* the whole component body, which took the filter controls
 * down with it the moment a filter combination produced an empty result,
 * leaving no way to change or clear whatever filter just caused that. Only
 * the table+pagination below the filter row is swapped for the empty-state
 * alert now.
 *
 * Persisted sub-state (`search`/`groupFilter`/`typeFilter`/`pageSize`) is
 * fully controlled by the caller - this component owns no persistence
 * itself, so every tab can keep its own independent state without this
 * component caring which cookie key or scoping any of that lives under.
 */
const ProcessesTable = ({
  processes,
  groups,
  filters = {},
  groupFilter = '',
  onGroupFilterChange,
  typeFilter = '',
  onTypeFilterChange,
  statusFilter = '',
  onStatusFilterChange,
  search,
  onSearchChange,
  searchResetToken,
  pageSize,
  onPageSizeChange,
  expandedIds,
  setExpandedIds,
  onReload,
  onError,
  tabGroups,
  messageGroups,
  onGroupsChange,
  onResetFilters,
  renderExtraRowAction,
  emptyMessage = t('No processes match this filter.'),
  registeredKinds = null,
  statusLabel,
  showPower = true,
  overrideRowColor,
}) => {
  const { isExpanded, toggleOne } = useExpandableRows(expandedIds, setExpandedIds)

  const filtered = processes.filter(
    (p) =>
      (!filters.group || !groupFilter || p.group_name === groupFilter) &&
      (!filters.type || !typeFilter || p.type === typeFilter) &&
      // A process with no `status` (permanent/system kinds - AGENTS.md
      // section 21) has no on/off state at all, so it's always "active"
      // here, same as the "Running" badge it always shows instead of
      // ON/OFF - only an explicit 'off' counts as inactive.
      (!filters.status ||
        !statusFilter ||
        (statusFilter === 'active' ? p.status !== 'off' : p.status === 'off')) &&
      (!filters.search || !search || p.name.toLowerCase().includes(search.toLowerCase())),
  )
  const {
    page,
    pageSize: currentPageSize,
    pageItems,
    totalItems,
    setPage,
    setPageSize,
  } = usePagination(filtered, {
    pageSize,
    onPageSizeChange,
  })

  // "Expand/collapse all" (ExpandAllToggleButton, in the header) only ever
  // considers the current page's rows that actually have a panel
  // (processPanels) - toggling doesn't touch rows on other pages, matching
  // what's actually visible.
  const expandableIds = pageItems.filter((p) => processPanels[p.kind]).map((p) => p.id)

  const hasActiveFilters =
    (filters.search && Boolean(search)) ||
    (filters.group && Boolean(groupFilter)) ||
    (filters.type && Boolean(typeFilter)) ||
    (filters.status && Boolean(statusFilter))

  return (
    <>
      <CRow className="mb-2 mx-1 g-2 align-items-center">
        {filters.group && (
          <CCol xs="auto">
            <CFormSelect
              size="sm"
              value={groupFilter}
              onChange={(e) => onGroupFilterChange(e.target.value)}
            >
              <option value="">{t('All groups')}</option>
              {groups.map((g) => (
                <option key={g.id} value={g.name}>
                  {g.name}
                </option>
              ))}
            </CFormSelect>
          </CCol>
        )}
        {filters.type && (
          <CCol xs="auto">
            <CFormSelect
              size="sm"
              value={typeFilter}
              onChange={(e) => onTypeFilterChange(e.target.value)}
            >
              <option value="">{t('All types')}</option>
              <option value="controllable">{t('Controllable')}</option>
              <option value="permanent">{t('Permanent')}</option>
            </CFormSelect>
          </CCol>
        )}
        {filters.status && (
          <CCol xs="auto">
            <CFormSelect
              size="sm"
              value={statusFilter}
              onChange={(e) => onStatusFilterChange(e.target.value)}
            >
              <option value="">{t('All statuses')}</option>
              <option value="active">{t('Active')}</option>
              <option value="inactive">{t('Inactive')}</option>
            </CFormSelect>
          </CCol>
        )}
        {filters.search && (
          <CCol xs="auto">
            <TableSearchInput
              key={searchResetToken}
              value={search}
              onSearch={onSearchChange}
              placeholder={t('Search by name...')}
            />
          </CCol>
        )}
        {/* Pushed to the far right of this same row, not the tab strip
            above it - a plain (non-`xs="auto"`) CCol takes the remaining
            row width, and this inner flex box right-aligns within it. */}
        <CCol className="d-flex justify-content-end">
          <ResetFiltersButton active={hasActiveFilters} onClick={onResetFilters} />
        </CCol>
      </CRow>
      {filtered.length === 0 ? (
        <CAlert color="info">{emptyMessage}</CAlert>
      ) : (
        <>
          <CTable>
            <CTableHead>
              <CTableRow>
                {/* "Status" (col 1, OK/Warning/Error) vs "Power" (col 2,
                    ON/OFF/Running) - named "Power" rather than a second
                    "Status" to avoid the obvious collision, matching this
                    file's own existing `power` terminology (see the
                    ON/OFF Switch's own `ariaLabel` below). Simulator.jsx
                    hides this column (AGENTS_TO_DO.md, 2026-08-29) - its
                    own Status column already folds the switch's raw on/off
                    into Off/Sleep/Active/Error, making the separate ON/OFF
                    badge redundant there. */}
                <CTableHeaderCell scope="col">{t('Status')}</CTableHeaderCell>
                {showPower && (
                  <CTableHeaderCell scope="col" className={WIDE_ONLY}>
                    {t('Power')}
                  </CTableHeaderCell>
                )}
                <CTableHeaderCell scope="col">{t('Name')}</CTableHeaderCell>
                <CTableHeaderCell scope="col" className={WIDE_ONLY}>
                  {t('Group')}
                </CTableHeaderCell>
                <CTableHeaderCell scope="col" className={WIDE_ONLY}>
                  {t('Type')}
                </CTableHeaderCell>
                <CTableHeaderCell scope="col" className="text-end">
                  <div className="d-flex justify-content-end align-items-center gap-2">
                    <span>{t('Actions')}</span>
                    <ExpandAllToggleButton
                      ids={expandableIds}
                      expandedIds={expandedIds}
                      setExpandedIds={setExpandedIds}
                    />
                  </div>
                </CTableHeaderCell>
              </CTableRow>
            </CTableHead>
            <CTableBody>
              {pageItems.map((process) => (
                <ProcessRow
                  key={process.id}
                  process={process}
                  expanded={isExpanded(process.id)}
                  onToggleExpand={() => toggleOne(process.id)}
                  onReload={onReload}
                  onError={onError}
                  tabGroups={tabGroups}
                  messageGroups={messageGroups}
                  onGroupsChange={onGroupsChange}
                  extraAction={renderExtraRowAction}
                  registeredKinds={registeredKinds}
                  statusLabel={statusLabel}
                  showPower={showPower}
                  overrideRowColor={overrideRowColor}
                />
              ))}
            </CTableBody>
          </CTable>
          <TablePagination
            page={page}
            pageSize={currentPageSize}
            totalItems={totalItems}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
          />
        </>
      )}
    </>
  )
}

export default ProcessesTable
