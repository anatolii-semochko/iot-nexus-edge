import React, { useEffect, useRef, useState } from 'react'
import { helpFor } from 'src/components/help/Help'
import { simulationTint, useHideSimulation } from '../../presentation'
import {
  CAlert,
  CCard,
  CCardBody,
  CCardHeader,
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
import CIcon from '@coreui/icons-react'
import { cilLibrary, cilSettings } from '@coreui/icons'
import { api } from '../../api/client'
import { useCan } from '../../access'
import GroupsConfigModal from '../../components/GroupsConfigModal'
import IconButton from '../../components/IconButton'
import Switch from '../../components/Switch'
import ResetFiltersButton from '../../components/ResetFiltersButton'
import ExpandAllToggleButton from '../../components/table/ExpandAllToggleButton'
import { NarrowFields, WIDE_ONLY, cx } from '../../components/table/narrow'
import ExpandToggleButton from '../../components/table/ExpandToggleButton'
import LibraryTypeLink from '../../components/table/LibraryTypeLink'
import TablePagination from '../../components/table/TablePagination'
import TableSearchInput from '../../components/table/TableSearchInput'
import { useExpandableRows } from '../../hooks/useExpandableRows'
import { usePagination } from '../../hooks/usePagination'
import { usePersistedState } from '../../hooks/usePersistedState'
import { useLiveConnectionStatus } from '../../api/useLiveDevice'
import { useNodesLiveState } from '../../api/useLiveNode'
import RowStatusBadge from '../../components/table/RowStatusBadge'
import NodeSettingsModal from './NodeSettingsModal'
import AiButton from '../../components/ai/AiButton'
import PageTitle from '../../components/PageTitle'
import NodeSampleGaps from './NodeSampleGaps'
import { t } from 'src/i18n'

// Registration for usePersistedState (AGENTS_TO_DO.md, 2026-08-01, joined
// 2026-08-02 by `expandedIds`) - flat variant (no tabs), unlike
// ProcessesList.jsx's `perTab` shape. `page` itself is deliberately not
// persisted (AGENTS.md section 17) - only `pageSize`, same convention as
// every other persisted page.
const PERSISTED_DEFAULTS = {
  search: '',
  groupFilter: '',
  statusFilter: '',
  pageSize: 10,
  expandedIds: [],
}

// Detail row (AGENTS_TO_DO.md, 2026-08-02) - raw node state as JSON for
// now ("Поки що показуємо стан ноди. Можеш показувати JSON. Потім будемо
// допрацьовувати") - already have the full row object from the list, no
// extra fetch needed.
const NodeDetailRow = ({ node }) => (
  <div className="pt-0 pb-3 px-2">
    {node.samples && <NodeSampleGaps node={node} />}
    <pre className="mb-0 small">{JSON.stringify(node, null, 2)}</pre>
  </div>
)

// Library Catalog icon column (AGENTS_TO_DO.md, 2026-08-23) - same
// `/api${icon_path}` static-mount idiom DevicesList.jsx's own DeviceIcon
// already uses, minus that one's active-color background circle (not a
// Node concept). Kept as a plain local component here too, matching
// DeviceIcon's own precedent, rather than extracting a shared one for a
// second caller.
const NodeIcon = ({ iconPath }) => {
  const url = iconPath ? `/api${iconPath}` : null
  return (
    <div
      style={{
        width: 32,
        height: 32,
        borderRadius: '50%',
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

const matchesSearch = (node, search) => {
  if (!search) return true
  const needle = search.toLowerCase()
  return [node.name, node.type, node.location].some((field) =>
    field?.toLowerCase().includes(needle),
  )
}

// Background-color rule (AGENTS_TO_DO.md, 2026-08-15, same as
// DevicesList.jsx's own): error -> danger, simulation -> info. Factored
// out of the render loop (AGENTS_TO_DO.md, 2026-08-16) so the new status
// filter can use the exact same value the row itself is colored by,
// rather than a second parallel condition that could drift. `isError` is
// `heartbeatStale === 'error'` - a real, request-time staleness check
// (apps/api/src/heartbeatControl.ts's nodeHeartbeatStaleness) - NOT
// `heartbeatStopped`, which despite its name is only the "monitoring
// paused" toggle and never flips on a real disconnect (found live,
// 2026-08-15).
// Since 2026-12-20 (PLAN_LIVENESS.md) the row shows the node's liveness as a fact - drawn by the API
// from its devices' EdgeX OperatingStates (`liveness`: all of them DOWN - lost, some - degraded), whether
// or not an alarm is set for it (`heartbeatStale` - the alarm's level, heartbeat_control).
const nodeRowColor = (node, hideSimulation = false) =>
  node.heartbeatStale === 'error' || node.liveness?.level === 'error'
    ? 'danger'
    : node.liveness?.level === 'warning'
      ? 'warning'
      : simulationTint(node.simulated, hideSimulation)

// the reason on the status badge - how many of its devices do not answer
const livenessTitle = (node) =>
  node.liveness?.down
    ? t('{{down}} of {{total}} devices do not answer', {
        down: node.liveness.down,
        total: node.liveness.total,
      })
    : undefined

// Filter dropdown options, keyed by the exact rowColor value above ('' -
// unset - means OK, the same "anything not danger/info" default
// RowStatusBadge itself falls back to).
const STATUS_FILTER_OPTIONS = [
  { value: '', label: t('All statuses') },
  { value: 'ok', label: 'OK' },
  { value: 'danger', label: t('Error') },
  { value: 'warning', label: t('Warning') },
  { value: 'info', label: t('Simulation') },
]

/**
 * Nodes list (AGENTS_TO_DO.md, 2026-08-01) - now with a Node Group filter
 * and a page-level Config button (left of Clear Filters) that manages the
 * Node Group list itself, plus a per-row Settings popup that assigns
 * *this* node's single group. A Node is a physical workplace served
 * locally by exactly one group of Nodes - single assignment, unlike
 * Devices' many-to-many Device Groups (DevicesList.jsx).
 */
const NodesList = () => {
  // what this person may do here (access.js - the server decides)
  const can = useCan()
  const hideSimulation = useHideSimulation()
  const [nodes, setNodes] = useState(null)
  const [nodeGroups, setNodeGroups] = useState([])
  const [error, setError] = useState(null)
  const [pageState, setPageState] = usePersistedState('rasbora.nodesPage', PERSISTED_DEFAULTS)
  const { search, groupFilter, statusFilter, expandedIds } = pageState
  const setSearch = (value) => setPageState({ search: value })
  const setGroupFilter = (value) => setPageState({ groupFilter: value })
  const setStatusFilter = (value) => setPageState({ statusFilter: value })
  const setExpandedIds = (ids) => setPageState({ expandedIds: ids })
  const { isExpanded, toggleOne } = useExpandableRows(expandedIds, setExpandedIds)
  // Bumped on reset to force TableSearchInput to remount with a blank
  // value (AGENTS.md section 11/17) - it owns its own typing state after
  // mount, so a persisted `search` clear alone wouldn't clear what's
  // actually showing in the box. Not itself persisted - a remount trigger,
  // not meaningful state to restore.
  const [searchResetToken, setSearchResetToken] = useState(0)
  const [configVisible, setConfigVisible] = useState(false)
  const [settingsNode, setSettingsNode] = useState(null)
  const liveNodes = useNodesLiveState()
  const connected = useLiveConnectionStatus()

  const reloadNodes = () =>
    api
      .listNodes()
      .then(setNodes)
      .catch((err) => setError(err.message))
  const reloadNodeGroups = () =>
    api
      .listNodeGroups()
      .then(setNodeGroups)
      .catch((err) => setError(err.message))

  // Partial physical network (AGENTS_TO_DO.md, 2026-08-09/10) - toggles
  // every device attached to this node's simulated redirect at once.
  // Plain refetch-after-write, same as every other row mutation on this
  // page (rename/group reassignment) - no optimistic update, this is a
  // low-frequency admin action, not a hot path.
  const handleToggleSimulated = (node) =>
    api
      .setNodeSimulated(node.id, !node.simulated)
      .then(reloadNodes)
      .catch((err) => setError(err.message))

  useEffect(() => {
    reloadNodes()
    reloadNodeGroups()
  }, [])

  // AGENTS_TO_DO.md, 2026-08-16 - replaces the old NODES_POLL_MS interval
  // (AGENTS.md section 61): the `node` WS domain now pushes both discrete
  // writes (routes/nodes.ts's PATCH routes) and passive heartbeatStale
  // transitions (the orchestrator's own heartbeat-control tick diff), so a
  // recurring poll has nothing left to catch that the live overlay below
  // doesn't already cover - except a connection that was actually dropped
  // and just came back, which by definition can't have delivered whatever
  // happened while it was down. `connected` starts `false` before the
  // socket's own first `open` event, so this only fires on a *real*
  // reconnect (false -&gt; true again), not on initial mount.
  const isFirstConnect = useRef(true)
  useEffect(() => {
    if (!connected) return
    if (isFirstConnect.current) {
      isFirstConnect.current = false
      return
    }
    reloadNodes()
  }, [connected])

  const nodesWithLive = (nodes ?? []).map((node) => ({ ...node, ...liveNodes[node.id] }))

  const filtered = nodesWithLive
    .filter((node) => matchesSearch(node, search))
    .filter((node) => !groupFilter || String(node.group_id) === groupFilter)
    .filter(
      (node) => !statusFilter || (nodeRowColor(node, hideSimulation) || 'ok') === statusFilter,
    )
  const { page, pageSize, pageItems, totalItems, setPage, setPageSize } = usePagination(filtered, {
    pageSize: pageState.pageSize,
    onPageSizeChange: (size) => setPageState({ pageSize: size }),
  })

  const hasActiveFilters = Boolean(search) || Boolean(groupFilter) || Boolean(statusFilter)
  const handleResetFilters = () => {
    setPageState({ search: '', groupFilter: '', statusFilter: '' })
    setSearchResetToken((token) => token + 1)
  }

  return (
    <CCard className="mb-4">
      <CCardHeader>
        <PageTitle title={t('Nodes')} />
      </CCardHeader>
      <CCardBody>
        {error && <CAlert color="danger">{error}</CAlert>}
        {!error && !nodes && <CSpinner color="primary" />}
        {!error && nodes && (
          <>
            <CRow className="mb-2 mx-1 g-2 align-items-center">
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
                  {nodeGroups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </CFormSelect>
              </CCol>
              <CCol xs="auto">
                <TableSearchInput
                  key={searchResetToken}
                  value={search}
                  onSearch={setSearch}
                  placeholder={t('Search by name, type, location...')}
                />
              </CCol>
              <CCol className="d-flex justify-content-end gap-2">
                {can('nodes.manage') && (
                  <IconButton
                    icon={cilSettings}
                    size="sm"
                    center
                    onClick={() => setConfigVisible(true)}
                    ariaLabel={t('Configure Node Groups')}
                  />
                )}
                <ResetFiltersButton active={hasActiveFilters} onClick={handleResetFilters} />
              </CCol>
            </CRow>
            {filtered.length === 0 ? (
              <CAlert color="info">
                {nodes.length === 0
                  ? t('No nodes registered yet.')
                  : t('No nodes match these filters.')}
              </CAlert>
            ) : (
              <>
                <CTable responsive>
                  <CTableHead {...helpFor('nodes.list')}>
                    <CTableRow>
                      <CTableHeaderCell scope="col">{t('Status')}</CTableHeaderCell>
                      <CTableHeaderCell scope="col" className={WIDE_ONLY}></CTableHeaderCell>
                      <CTableHeaderCell scope="col">{t('Name')}</CTableHeaderCell>
                      <CTableHeaderCell scope="col" className={WIDE_ONLY}>
                        {t('Group')}
                      </CTableHeaderCell>
                      <CTableHeaderCell scope="col" className={WIDE_ONLY}>
                        {t('Location')}
                      </CTableHeaderCell>
                      <CTableHeaderCell scope="col" className={WIDE_ONLY}>
                        {t('Type')}
                      </CTableHeaderCell>
                      <CTableHeaderCell scope="col" className={WIDE_ONLY}>
                        {t('Devices answering')}
                      </CTableHeaderCell>
                      <CTableHeaderCell scope="col" className="text-end">
                        <div className="d-flex justify-content-end align-items-center gap-2">
                          <span>{t('Actions')}</span>
                          <ExpandAllToggleButton
                            ids={pageItems.map((node) => node.id)}
                            expandedIds={expandedIds}
                            setExpandedIds={setExpandedIds}
                          />
                        </div>
                      </CTableHeaderCell>
                    </CTableRow>
                  </CTableHead>
                  <CTableBody>
                    {pageItems.map((node) => {
                      // Same `border-bottom-0` idiom ProcessesTable.jsx's own
                      // expanded row already uses (AGENTS_TO_DO.md, 2026-08-10
                      // "візуальна консистентність") - removes the line
                      // between a row and its own expansion, only while
                      // actually expanded.
                      const expandedRow = isExpanded(node.id)
                      const noBorderWhenExpanded = expandedRow ? 'border-bottom-0' : undefined
                      const rowColor = nodeRowColor(node, hideSimulation)
                      const typeLink = <LibraryTypeLink kind="node" typeName={node.type} />
                      // its physical devices that answer of all of them - EdgeX OperatingState (PLAN_LIVENESS.md);
                      // "-" - none to judge (a simulated node, no physical devices)
                      const heartbeat = node.liveness?.total
                        ? `${node.liveness.total - node.liveness.down} / ${node.liveness.total}`
                        : '-'
                      return (
                        <React.Fragment key={node.id}>
                          <CTableRow color={rowColor}>
                            <CTableDataCell className={noBorderWhenExpanded}>
                              <RowStatusBadge rowColor={rowColor} title={livenessTitle(node)} />
                            </CTableDataCell>
                            <CTableDataCell className={cx(WIDE_ONLY, noBorderWhenExpanded)}>
                              <NodeIcon iconPath={node.icon_path} />
                            </CTableDataCell>
                            <CTableDataCell className={noBorderWhenExpanded}>
                              {node.name}
                              {node.parent_name && (
                                <div className="small text-body-secondary">
                                  {t('Attached to')} {node.parent_name}
                                </div>
                              )}
                            </CTableDataCell>
                            <CTableDataCell className={cx(WIDE_ONLY, noBorderWhenExpanded)}>
                              {node.group_name ?? '-'}
                            </CTableDataCell>
                            <CTableDataCell className={cx(WIDE_ONLY, noBorderWhenExpanded)}>
                              {node.location ?? '-'}
                            </CTableDataCell>
                            <CTableDataCell className={cx(WIDE_ONLY, noBorderWhenExpanded)}>
                              {typeLink}
                            </CTableDataCell>
                            <CTableDataCell className={cx(WIDE_ONLY, noBorderWhenExpanded)}>
                              {heartbeat}
                            </CTableDataCell>
                            <CTableDataCell className={`text-end ${noBorderWhenExpanded ?? ''}`}>
                              <div className="d-flex justify-content-end align-items-center gap-1 flex-nowrap ne-row-actions">
                                <AiButton
                                  action
                                  subject={{ type: 'node', id: node.id }}
                                  label={node.name}
                                />
                                {can('nodes.manage', { node: node.id }) && (
                                  <IconButton
                                    icon={cilSettings}
                                    size="sm"
                                    center
                                    onClick={() => setSettingsNode(node)}
                                    ariaLabel={`${node.name} settings`}
                                  />
                                )}
                                {(!hideSimulation ||
                                  can('devices.simulate', { node: node.id })) && (
                                  <Switch
                                    checked={node.simulated}
                                    onChange={() => handleToggleSimulated(node)}
                                    disabled={
                                      (!node.simulated && !node.can_enable_simulated) ||
                                      !can('devices.simulate', { node: node.id })
                                    }
                                    activeColor="var(--cui-danger)"
                                    ariaLabel={
                                      node.simulated
                                        ? t('{{name}} is simulated - switch to physical', {
                                            name: node.name,
                                          })
                                        : node.can_enable_simulated
                                          ? t('{{name}} is physical - switch to simulated', {
                                              name: node.name,
                                            })
                                          : t(
                                              "{{name}} has no device on an emulated line - the model can't reach it",
                                              { name: node.name },
                                            )
                                    }
                                  />
                                )}
                                <ExpandToggleButton
                                  expanded={isExpanded(node.id)}
                                  onClick={() => toggleOne(node.id)}
                                />
                              </div>
                            </CTableDataCell>
                          </CTableRow>
                          {expandedRow && (
                            <CTableRow color={rowColor}>
                              <CTableDataCell colSpan={8} className="p-0">
                                <NarrowFields
                                  fields={[
                                    { label: t('Group'), value: node.group_name },
                                    { label: t('Location'), value: node.location },
                                    { label: t('Type'), value: typeLink },
                                    { label: t('Devices answering'), value: heartbeat },
                                  ]}
                                />
                                <NodeDetailRow node={node} />
                              </CTableDataCell>
                            </CTableRow>
                          )}
                        </React.Fragment>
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
        title={t('Node Groups')}
        addLabel={t('Add Group')}
        namePlaceholder={t('Group name')}
        items={nodeGroups}
        onAdd={async (name) => {
          await api.createNodeGroup(name)
          reloadNodeGroups()
        }}
        onRename={async (id, name) => {
          await api.renameNodeGroup(id, name)
          reloadNodeGroups()
          reloadNodes()
        }}
        onDelete={async (id) => {
          await api.deleteNodeGroup(id)
          reloadNodeGroups()
        }}
      />
      <NodeSettingsModal
        visible={Boolean(settingsNode)}
        onClose={() => setSettingsNode(null)}
        node={settingsNode}
        nodes={nodes ?? []}
        nodeGroups={nodeGroups}
        onSaved={reloadNodes}
      />
    </CCard>
  )
}

export default NodesList
