import { t } from 'src/i18n'
/**
 * Devices API client.
 *
 * Calls are made against the relative `/api` path, not an absolute host:port -
 * the UI is served by nginx, which reverse-proxies `/api/*` to the `api`
 * service (see apps/ui/nginx.conf.template). This keeps the browser same-origin
 * (no CORS) and independent of whatever host/port the api container is
 * actually mapped to.
 */
const BASE = '/api'

// Exported (AGENTS.md section 31) - lets a target project's own private
// UI (plugins/*/ui/*, reached via the `src/` alias) call its own private
// API routes (plugins/*/api.ts) the same way every method on `api` below
// already does, without needing those routes added to this shared object.
export async function request(path, options = {}) {
  // FormData (avatar upload) needs the browser to set its own multipart
  // boundary in Content-Type - never set it ourselves for that case.
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData
  const res = await fetch(`${BASE}${path}`, {
    // Only set Content-Type when there's actually a JSON body - Fastify's
    // default JSON parser rejects an empty body sent with this header
    // (FST_ERR_CTP_EMPTY_JSON_BODY), which bodyless requests like
    // releaseDevice below otherwise trigger. Cookies (the session - see
    // AGENTS.md section 13) ride along automatically since this is always a
    // same-origin request, no explicit `credentials` option needed.
    headers: options.body && !isFormData ? { 'Content-Type': 'application/json' } : {},
    ...options,
  })
  if (!res.ok) {
    const text = await res.text()
    let body = null
    let message = t('API {{v0}} {{path}} failed: {{status}} {{text}}', {
      v0: options.method ?? 'GET',
      path,
      status: res.status,
      text,
    })
    try {
      body = JSON.parse(text)
      message = body.reason ?? body.error ?? message
      // access control (api access/guard.ts): a refusal said in plain words
      if (res.status === 403 && body.guest) message = t('Sign in to change this.')
      else if (res.status === 403 && body.permission)
        message = t("You don't have the permission for this ({{permission}}).", {
          permission: body.permission,
        })
    } catch {
      // response wasn't JSON - keep the raw-text message above
    }
    // the HTTP status with it - a caller tells e.g. a conflict (409) apart
    throw Object.assign(new Error(message), { status: res.status, body })
  }
  if (res.status === 204) {
    return null
  }
  return res.json()
}

/**
 * An AI Assistant answer as it happens (api POST /ai/conversations/:id/
 * messages/stream - server-sent events over a POST, so not EventSource):
 * `onEvent(type, data)` - "status" {text}, "message" (a stored message),
 * "done", "error" {error}. Resolves when the stream ends.
 */
export async function streamAiMessage(conversationId, text, onEvent) {
  const res = await fetch(`${BASE}/ai/conversations/${conversationId}/messages/stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  })
  if (!res.ok || !res.body) {
    let message = t('the assistant failed: {{status}}', { status: res.status })
    try {
      message = (await res.json()).error ?? message
    } catch {
      // not JSON - keep the status
    }
    throw Object.assign(new Error(message), { status: res.status })
  }
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let end
    while ((end = buffer.indexOf('\n\n')) >= 0) {
      const block = buffer.slice(0, end)
      buffer = buffer.slice(end + 2)
      const type = /^event: (.*)$/m.exec(block)?.[1]
      const data = /^data: (.*)$/m.exec(block)?.[1]
      if (type) onEvent(type, data ? JSON.parse(data) : {})
    }
  }
}

/**
 * A remote system's process (api routes/fleet.ts) as an id the forms use like any other: its two writes - config and
 * commands - go to the queue of that system instead of a process here.
 */
export const remoteProcessId = (systemId, processId) => `remote:${systemId}:${processId}`
const processPath = (id) => {
  const [, systemId, processId] = String(id).match(/^remote:(\d+):(\d+)$/) ?? []
  return systemId ? `/fleet/systems/${systemId}/processes/${processId}` : `/processes/${id}`
}

export const api = {
  listNodes: () => request('/nodes'),
  getNode: (id) => request(`/nodes/${id}`),
  getNodeSampleGaps: (id) => request(`/nodes/${id}/sample-gaps`),
  // A Node is a physical workplace served by exactly one group of Nodes
  // (AGENTS_TO_DO.md, 2026-08-01) - single assignment, from this Node's
  // own per-row Settings popup.
  setNodeGroup: (id, groupId) =>
    request(`/nodes/${id}/group`, { method: 'PATCH', body: JSON.stringify({ groupId }) }),
  renameNode: (id, name) =>
    request(`/nodes/${id}/name`, { method: 'PATCH', body: JSON.stringify({ name }) }),
  setNodeLocation: (id, location) =>
    request(`/nodes/${id}/location`, { method: 'PATCH', body: JSON.stringify({ location }) }),
  // A node's information popup (AGENTS_TO_DO.md 2026-10-20, X1): its type,
  // its Library model, the photo, the point on the map; the engineer sets
  // the model / the point / the photo in the node's Settings.
  getNodeInfo: (id) => request(`/nodes/${id}/info`),
  setNodeDetails: (id, details) =>
    request(`/nodes/${id}/details`, { method: 'PATCH', body: JSON.stringify(details) }),
  uploadNodePhoto: (id, file) => {
    const formData = new FormData()
    formData.append('file', file)
    return request(`/nodes/${id}/photo`, { method: 'PUT', body: formData })
  },
  deleteNodePhoto: (id) => request(`/nodes/${id}/photo`, { method: 'DELETE' }),
  // Plain URLs (for <img src>): a path the API returned (a node's photo),
  // a map tile (the API's tile proxy, routes/map.ts)
  apiUrl: (path) => `${BASE}${path}`,
  mapTileUrl: (z, x, y) => `${BASE}/map/tiles/${z}/${x}/${y}`,
  getMapAttribution: () => request('/map/attribution'),
  // Node -> parent Node (AGENTS.md section 87) - null detaches.
  setNodeParent: (id, parentId) =>
    request(`/nodes/${id}/parent`, { method: 'PATCH', body: JSON.stringify({ parentId }) }),
  // Partial physical network (AGENTS_TO_DO.md, 2026-08-09/10) - a node
  // switches every attached device's EdgeX redirect at once.
  setNodeSimulated: (id, simulated) =>
    request(`/nodes/${id}/simulated`, { method: 'PATCH', body: JSON.stringify({ simulated }) }),
  listDevices: () => request('/devices'),
  getDevice: (id) => request(`/devices/${id}`),
  // Per-device Device Group membership (multiple at once - shared devices
  // like a siren in both a "fire" and "intrusion" group) plus this
  // device's Node assignment (single, nullable) - both edited together
  // from the same per-device Settings popup (AGENTS_TO_DO.md, 2026-08-01).
  getDeviceGroups: (id) => request(`/devices/${id}/device-groups`),
  setDeviceGroups: (id, deviceGroupIds) =>
    request(`/devices/${id}/device-groups`, {
      method: 'PUT',
      body: JSON.stringify({ deviceGroupIds }),
    }),
  setDeviceNode: (id, nodeId) =>
    request(`/devices/${id}/node`, { method: 'PATCH', body: JSON.stringify({ nodeId }) }),
  renameDevice: (id, name) =>
    request(`/devices/${id}/name`, { method: 'PATCH', body: JSON.stringify({ name }) }),
  // Same as setNodeSimulated above, for a standalone device (no node) -
  // rejected server-side for a node-attached one (toggle the node
  // instead).
  setDeviceSimulated: (id, simulated) =>
    request(`/devices/${id}/simulated`, { method: 'PATCH', body: JSON.stringify({ simulated }) }),
  // UI redesign (AGENTS_TO_DO.md, 2026-08-14) - partial merge onto
  // device.capabilities (color/physicalId for now, generic for any
  // future key).
  setDeviceCapabilities: (id, patch) =>
    request(`/devices/${id}/capabilities`, { method: 'PATCH', body: JSON.stringify(patch) }),
  // A UI write is always a manual override (Dual Devices Model MANUAL mode
  // - see AGENTS.md section 6). No `resource` param anymore (AGENTS_TO_DO.md's
  // 2026-07-27 Device/Node refactor) - a Device is atomic, exactly one value.
  writeDevice: (id, value) =>
    request(`/devices/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ value }),
    }),
  // Releases a device from MANUAL back to AUTO - the orchestrator's last
  // computed value takes over immediately.
  releaseDevice: (id) => request(`/devices/${id}/release`, { method: 'POST' }),
  getSystemMode: () => request('/system/mode'),
  // Dev-only: pushes a new reading for a read-only (sensor) device,
  // bypassing the Dual Devices Model entirely - simulates the physical
  // device producing a new value on its own (AGENTS.md section 7/9).
  simulateDevice: (id, value) =>
    request(`/devices/${id}/simulate`, {
      method: 'PUT',
      body: JSON.stringify({ value }),
    }),
  // Media Store (AGENTS.md section 81) - a media device's stored files.
  listDeviceMedia: (id, { offset = 0, limit = 20, from, to } = {}) => {
    const params = new URLSearchParams({ offset: String(offset), limit: String(limit) })
    if (from) params.set('from', from)
    if (to) params.set('to', to)
    return request(`/devices/${id}/media?${params}`)
  },
  // Plain URL (for <img src>) - the original when `part` is omitted.
  deviceMediaUrl: (id, mediaId, part) =>
    `${BASE}/devices/${id}/media/${encodeURIComponent(mediaId)}${part ? `/${encodeURIComponent(part)}` : ''}`,
  deleteDeviceMedia: (id, mediaId) =>
    request(`/devices/${id}/media/${encodeURIComponent(mediaId)}`, { method: 'DELETE' }),
  // A simulated media device's "capture": stores the file and sets it as
  // the device's value, exactly like a real device upload.
  simulateDeviceMedia: (id, file) => {
    const formData = new FormData()
    formData.append('file', file)
    return request(`/devices/${id}/media/simulate`, { method: 'POST', body: formData })
  },
  // Processes (AGENTS.md section 10 - orchestration).
  listProcesses: () => request('/processes'),
  setProcessConfig: (id, config) =>
    request(`${processPath(id)}/config`, { method: 'PATCH', body: JSON.stringify(config) }),
  // whom the process acts for (null - none; the people's administrator only)
  setProcessActsAs: (id, userId) =>
    request(`/processes/${id}/acts-as`, { method: 'PUT', body: JSON.stringify({ userId }) }),
  // AI connections (api routes/ai.ts, admin) - no keys come back (`hasKey`);
  // `apiKey` sent only when changed (null - remove it).
  listAiConnections: () => request('/ai/connections'),
  createAiConnection: (data) =>
    request('/ai/connections', { method: 'POST', body: JSON.stringify(data) }),
  updateAiConnection: (id, data) =>
    request(`/ai/connections/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteAiConnection: (id) => request(`/ai/connections/${id}`, { method: 'DELETE' }),
  testAiConnection: (id) => request(`/ai/connections/${id}/test`, { method: 'POST' }),
  // the assistant's instances (the whole system, the DNP instances): connection, access levels, logs
  listAiInstances: () => request('/ai/instances'),
  updateAiInstance: (key, data) =>
    request(`/ai/instances/${encodeURIComponent(key)}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  // the AI's own limits of a process's config (api ai/limits.ts)
  listAiLimits: (key) => request(`/ai/instances/${encodeURIComponent(key)}/limits`),
  getAiLimits: (processId) => request(`/ai/limits/${processId}`),
  saveAiLimits: (processId, limits) =>
    request(`/ai/limits/${processId}`, { method: 'PUT', body: JSON.stringify({ limits }) }),
  // AI Assistant conversations (api ai/agent.ts) and their logs (admin)
  // what the messenger can talk to: the instances the assistant is on for
  listAiEntities: () => request('/ai/entities'),
  startAiConversation: (data) =>
    request('/ai/conversations', { method: 'POST', body: JSON.stringify(data) }),
  listAiConversations: (query = {}) => request(`/ai/conversations?${new URLSearchParams(query)}`),
  getAiConversation: (id) => request(`/ai/conversations/${id}`),
  sendAiMessage: (id, text) =>
    request(`/ai/conversations/${id}/messages`, { method: 'POST', body: JSON.stringify({ text }) }),
  deleteAiConversation: (id) => request(`/ai/conversations/${id}`, { method: 'DELETE' }),
  // "Show in demo" - an administrator on a demo instance (B2)
  // the AI button on a thing: the object, work type and label it opens with (2026-10-24)
  getAiSubject: (subject) =>
    request(
      `/ai/subject?${new URLSearchParams(Object.fromEntries(Object.entries(subject).filter(([, v]) => v != null)))}`,
    ),
  // another topic on the way - the object and the work type (2026-10-24)
  setAiConversationTopic: (id, instanceKey, workType) =>
    request(`/ai/conversations/${id}/topic`, {
      method: 'PATCH',
      body: JSON.stringify({ instanceKey, workType }),
    }),
  setAiConversationShared: (id, shared) =>
    request(`/ai/conversations/${id}/shared`, {
      method: 'PATCH',
      body: JSON.stringify({ shared }),
    }),
  // the AI's tokens by day and kind, with the day limits (Logs -> AI usage)
  getAiUsage: (days) => request(`/ai/usage?${new URLSearchParams({ days })}`),
  // the guests' visits (2026-12-01): a page a guest opened (recorded only for a guest's session; the browser's
  // facts with the first one), the visits for the administrator (Logs -> Visits)
  reportVisitPage: (path, client) =>
    request('/visits/page', {
      method: 'POST',
      body: JSON.stringify(client ? { path, client } : { path }),
    }),
  listVisits: (days) => request(`/visits?${new URLSearchParams({ days })}`),
  // the interface's own error (components/AppErrorBoundary.jsx) - logged into api_errors
  reportClientError: (report) =>
    request('/client-errors', { method: 'POST', body: JSON.stringify(report) }),
  listAiLogs: ({ page, pageSize }) =>
    request(`/ai/logs?${new URLSearchParams({ page, pageSize })}`),
  listAiReports: ({ page, pageSize }) =>
    request(`/ai/reports?${new URLSearchParams({ page, pageSize })}`),
  // the agents' proposals (api ai/proposals.ts) - a page; a conversation's: { conversationId }
  listAiProposals: (params) =>
    request(
      `/ai/proposals?${new URLSearchParams(
        Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== '')),
      )}`,
    ),
  // the calendar (api ai/calendar.ts)
  listAiSchedules: (instanceKey) =>
    request(`/ai/schedules?${new URLSearchParams({ instanceKey })}`),
  createAiSchedule: (data) =>
    request('/ai/schedules', { method: 'POST', body: JSON.stringify(data) }),
  updateAiSchedule: (id, data) =>
    request(`/ai/schedules/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteAiSchedule: (id) => request(`/ai/schedules/${id}`, { method: 'DELETE' }),
  runAiSchedule: (id) => request(`/ai/schedules/${id}/run`, { method: 'POST' }),
  // `regardless` - accepted although its readings have changed (the 409's `body.changes`)
  decideAiProposal: (id, decision, regardless = false) =>
    request(`/ai/proposals/${id}/${decision}`, {
      method: 'POST',
      ...(regardless ? { body: JSON.stringify({ regardless }) } : {}),
    }),
  // MCP access tokens (api ai/mcp.ts) - a new token comes back once, on create
  listMcpTokens: () => request('/ai/mcp-tokens'),
  // every MCP tool call (Logs -> MCP calls)
  listMcpCalls: ({ page, pageSize }) =>
    request(`/ai/mcp-calls?${new URLSearchParams({ page, pageSize })}`),
  createMcpToken: (data) =>
    request('/ai/mcp-tokens', { method: 'POST', body: JSON.stringify(data) }),
  updateMcpToken: (id, data) =>
    request(`/ai/mcp-tokens/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteMcpToken: (id) => request(`/ai/mcp-tokens/${id}`, { method: 'DELETE' }),
  // A one-shot command to a process (a calibration start, a replacement
  // done, a test) - kept out of its config (api routes/processes.ts).
  sendProcessCommand: (id, action, params = {}) =>
    request(`${processPath(id)}/commands`, {
      method: 'POST',
      body: JSON.stringify({ action, params }),
    }),
  doProcessAction: (id, action) =>
    request(`/processes/${id}/action`, { method: 'POST', body: JSON.stringify({ action }) }),
  // Time series (api routes/series.ts): the logged values and their
  // recording policy - `query` {processId} or {deviceId}; `changes` - any
  // of {mode, periodS, deadband, maxIntervalS, staleS} (Settings -> Logs).
  listSeries: (query = {}) => request(`/series?${new URLSearchParams(query)}`),
  updateSeries: (id, changes) =>
    request(`/series/${id}`, { method: 'PATCH', body: JSON.stringify(changes) }),
  // Process management (AGENTS_TO_DO.md, 2026-08-14) - live create/delete,
  // plus which kinds the running orchestrator actually has loaded right
  // now (a row whose kind isn't in this list needs an orchestrator
  // restart before it does anything - see ProcessesList.jsx's own
  // "pending restart" badge).
  createProcess: (data) => request('/processes', { method: 'POST', body: JSON.stringify(data) }),
  // the Device Registry's writes (api registry.ts): a node with its declared devices, a device
  getNodeType: (type) => request(`/registry/node-types/${encodeURIComponent(type)}`),
  createNode: (data) => request('/nodes', { method: 'POST', body: JSON.stringify(data) }),
  deleteNode: (id) => request(`/nodes/${id}`, { method: 'DELETE' }),
  createDevice: (data) => request('/devices', { method: 'POST', body: JSON.stringify(data) }),
  // a device's backend and physical binding (BindingFields) - read and changed with devices.manage
  getDeviceBinding: (id) => request(`/devices/${id}/binding`),
  setDeviceBinding: (id, binding) =>
    request(`/devices/${id}/binding`, { method: 'PUT', body: JSON.stringify(binding) }),
  deleteDevice: (id) => request(`/devices/${id}`, { method: 'DELETE' }),
  deleteProcess: (id) => request(`/processes/${id}`, { method: 'DELETE' }),
  getRegisteredProcessKinds: () => request('/processes/registered-kinds'),
  // WEM (AGENTS.md section 22/25) - global dismiss (who/when is recorded
  // server-side from the session cookie, not sent here). `/log-messages`
  // (renamed from `/process-messages`, AGENTS_TO_DO.md's 2026-07-27 Device/Node
  // refactor) backs the underlying `log_messages` table (was
  // `process_messages`).
  hideMessage: (messageId) =>
    request(`/log-messages/${messageId}`, {
      method: 'PATCH',
      body: JSON.stringify({ hidden: true }),
    }),
  // Notification center (AGENTS.md section 25) - server-side paginated,
  // unlike every other list in this app (section 11). Historical (New/All
  // tabs) only - the Active tab reads live process state instead, never
  // this endpoint. Also reused by the Logs page's processes tab (section
  // 29, `from`/`to` date-range params), which the notification center
  // itself never sets.
  listProcessMessages: ({
    type,
    scope,
    processId,
    processIds,
    search,
    from,
    to,
    page,
    pageSize,
  }) => {
    const params = new URLSearchParams({ type, scope, page, pageSize })
    if (processId) params.set('processId', processId)
    if (processIds?.length) params.set('processIds', processIds.join(','))
    if (search) params.set('search', search)
    if (from) params.set('from', from)
    if (to) params.set('to', to)
    return request(`/log-messages?${params}`)
  },
  // Logs page (AGENTS.md section 29) - commands/devices tabs (renamed from
  // deviceCommands/sensors, AGENTS_TO_DO.md's 2026-07-27 Device/Node refactor -
  // matches the renamed log_command/log_device tables). The processes tab
  // reuses listProcessMessages above instead of a third function here.
  listCommandLogs: ({
    deviceId,
    processIds,
    action,
    actorUserId,
    search,
    from,
    to,
    page,
    pageSize,
  }) => {
    const params = new URLSearchParams({ page, pageSize })
    if (deviceId) params.set('deviceId', deviceId)
    if (processIds) params.set('processIds', processIds.join(','))
    if (action) params.set('action', action)
    if (actorUserId) params.set('actorUserId', actorUserId)
    if (search) params.set('search', search)
    if (from) params.set('from', from)
    if (to) params.set('to', to)
    return request(`/logs/commands?${params}`)
  },
  // Minimal user listing (AGENTS_TO_DO.md, 2026-08-01) - not admin-gated
  // like listUsers() below, for the Commands tab's actor filter.
  listUserDirectory: () => request('/users/directory'),
  listDeviceLogs: ({ deviceId, search, from, to, page, pageSize }) => {
    const params = new URLSearchParams({ page, pageSize })
    if (deviceId) params.set('deviceId', deviceId)
    if (search) params.set('search', search)
    if (from) params.set('from', from)
    if (to) params.set('to', to)
    return request(`/logs/devices?${params}`)
  },
  // Node Groups (AGENTS_TO_DO.md, 2026-08-01) - logical/business groups
  // for Nodes (heating, ventilation, lighting, garage...); single-FK, like
  // Process Groups below - a Node belongs to at most one at a time.
  listNodeGroups: () => request('/node-groups'),
  createNodeGroup: (name) =>
    request('/node-groups', { method: 'POST', body: JSON.stringify({ name }) }),
  renameNodeGroup: (id, name) =>
    request(`/node-groups/${id}`, { method: 'PATCH', body: JSON.stringify({ name }) }),
  deleteNodeGroup: (id) => request(`/node-groups/${id}`, { method: 'DELETE' }),
  // Device Groups (AGENTS_TO_DO.md, 2026-08-01) - logical/business groups
  // for Devices (entrance guard panel, boiler room boiler...); many-to-
  // many, like Tab/Message Groups below - a Device can be in several at
  // once.
  listDeviceGroups: () => request('/device-groups'),
  createDeviceGroup: (name) =>
    request('/device-groups', { method: 'POST', body: JSON.stringify({ name }) }),
  renameDeviceGroup: (id, name) =>
    request(`/device-groups/${id}`, { method: 'PATCH', body: JSON.stringify({ name }) }),
  deleteDeviceGroup: (id) => request(`/device-groups/${id}`, { method: 'DELETE' }),
  // Process groups (AGENTS.md section 10/17 - a real, admin-managed entity).
  listProcessGroups: () => request('/process-groups'),
  createProcessGroup: (name) =>
    request('/process-groups', { method: 'POST', body: JSON.stringify({ name }) }),
  renameProcessGroup: (id, name) =>
    request(`/process-groups/${id}`, { method: 'PATCH', body: JSON.stringify({ name }) }),
  deleteProcessGroup: (id) => request(`/process-groups/${id}`, { method: 'DELETE' }),
  // Tab Groups (AGENTS.md section 22) - an operator's own curated
  // workspace, distinct from Process Groups above; admin-managed, ordered,
  // each one a dynamic tab on the Processes page.
  // Dashboard cards (routes/dashboardCards.ts) - the Dashboard page's tree
  listDashboardCards: () => request('/dashboard-cards'),
  getDashboardSettings: () => request('/dashboard-settings'),
  updateDashboardSettings: (changes) =>
    request('/dashboard-settings', { method: 'PATCH', body: JSON.stringify(changes) }),
  createDashboardCard: (card) =>
    request('/dashboard-cards', { method: 'POST', body: JSON.stringify(card) }),
  updateDashboardCard: (id, changes) =>
    request(`/dashboard-cards/${id}`, { method: 'PATCH', body: JSON.stringify(changes) }),
  deleteDashboardCard: (id) => request(`/dashboard-cards/${id}`, { method: 'DELETE' }),
  moveDashboardCard: (id, direction) =>
    request(`/dashboard-cards/${id}/move`, { method: 'POST', body: JSON.stringify({ direction }) }),
  listTabGroups: () => request('/tab-groups'),
  createTabGroup: (name) =>
    request('/tab-groups', { method: 'POST', body: JSON.stringify({ name }) }),
  renameTabGroup: (id, name) =>
    request(`/tab-groups/${id}`, { method: 'PATCH', body: JSON.stringify({ name }) }),
  deleteTabGroup: (id) => request(`/tab-groups/${id}`, { method: 'DELETE' }),
  reorderTabGroups: (orderedIds) =>
    request('/tab-groups/reorder', { method: 'PATCH', body: JSON.stringify({ orderedIds }) }),
  // Per-process Tab Group assignment.
  getProcessTabGroups: (id) => request(`/processes/${id}/tab-groups`),
  setProcessTabGroups: (id, tabGroupIds) =>
    request(`/processes/${id}/tab-groups`, {
      method: 'PUT',
      body: JSON.stringify({ tabGroupIds }),
    }),
  // Message Groups (AGENTS.md section 22) - WEM notification routing,
  // distinct from both Process Groups and Tab Groups above - not tied to
  // either, no ordering (nothing here drives a tab).
  listMessageGroups: () => request('/message-groups'),
  createMessageGroup: (name) =>
    request('/message-groups', { method: 'POST', body: JSON.stringify({ name }) }),
  renameMessageGroup: (id, name) =>
    request(`/message-groups/${id}`, { method: 'PATCH', body: JSON.stringify({ name }) }),
  deleteMessageGroup: (id) => request(`/message-groups/${id}`, { method: 'DELETE' }),
  // Per-process Message Group assignment.
  getProcessMessageGroups: (id) => request(`/processes/${id}/message-groups`),
  setProcessMessageGroups: (id, messageGroupIds) =>
    request(`/processes/${id}/message-groups`, {
      method: 'PUT',
      body: JSON.stringify({ messageGroupIds }),
    }),
  // Message Levels (AGENTS.md section 22, beep-count/repeat-seconds
  // redesign AGENTS_TO_DO.md 2026-08-01) - fixed 8-row matrix, only
  // mode/beepCount/repeatSeconds are ever edited.
  listMessageLevels: () => request('/message-levels'),
  updateMessageLevel: (type, level, mode, beepCount, repeatSeconds) =>
    request(`/message-levels/${type}/${level}`, {
      method: 'PATCH',
      body: JSON.stringify({ mode, beepCount, repeatSeconds }),
    }),
  // The beep-pattern timing profile shared by every level/type (singleton
  // row) - to the right of Message Levels in Settings.
  getMessageSignalTiming: () => request('/message-signal-timing'),
  updateMessageSignalTiming: (patch) =>
    request('/message-signal-timing', { method: 'PATCH', body: JSON.stringify(patch) }),
  // Dashboard tab (AGENTS.md section 22) - clears the flag; the API 400s
  // if the process still has active WEM entries.
  clearDashboardFlag: (id) => request(`/processes/${id}/dashboard-flag`, { method: 'DELETE' }),
  // Heartbeating Control (AGENTS.md) - one mixed list across processes/
  // devices/nodes, one update path parameterized by `type` regardless of
  // which table it actually writes to.
  listHeartbeatControls: () => request('/heartbeat-controls'),
  updateHeartbeatControl: (type, id, { warning, error }) =>
    request(`/heartbeat-controls/${type}/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ warning, error }),
    }),
  setHeartbeatStopped: (type, id, stopped) =>
    request(`/heartbeat-controls/${type}/${id}/stopped`, {
      method: 'PUT',
      body: JSON.stringify({ stopped }),
    }),
  // "heartbeat-control-test" kind only - its own bespoke internal flag,
  // deliberately not the generic doProcessAction ON/OFF (AGENTS.md's
  // Heartbeating Control section - that field is timer-only/non-urgent
  // and visibly lagged for this exact use case).
  setHeartbeatTestFailure: (id, simulate) =>
    request(`/processes/${id}/heartbeat-test-failure`, {
      method: 'PUT',
      body: JSON.stringify({ simulate }),
    }),
  // Data Logger (AGENTS.md) - Devices-only list (unlike Heartbeating
  // Control's three-type merge, a Node has no value to log), plus the
  // process's own two global switches (settings, singleton - not
  // per-device).
  listDataLoggerControls: () => request('/data-logger-controls'),
  getDataLoggerSettings: () => request('/data-logger-controls/settings'),
  updateDataLoggerSettings: (patch) =>
    request('/data-logger-controls/settings', { method: 'PATCH', body: JSON.stringify(patch) }),
  updateDataLoggerControl: (deviceId, { periodSeconds, warning, error }) =>
    request(`/data-logger-controls/${deviceId}`, {
      method: 'PATCH',
      body: JSON.stringify({ periodSeconds, warning, error }),
    }),
  setDataLoggerWriteEnabled: (deviceId, writeEnabled) =>
    request(`/data-logger-controls/${deviceId}/write-enabled`, {
      method: 'PUT',
      body: JSON.stringify({ writeEnabled }),
    }),
  // Library Catalog (AGENTS.md) - read-only browser over devices/'s
  // design-time layout; categoryId omitted means the root of `kind`'s own
  // tree (device and node are two independent trees).
  browseLibrary: (kind, categoryId) =>
    request(`/library/browse?kind=${kind}${categoryId ? `&categoryId=${categoryId}` : ''}`),
  searchLibrary: (kind, q) => request(`/library/search?kind=${kind}&q=${encodeURIComponent(q)}`),
  syncLibrary: () => request('/library/sync', { method: 'POST' }),
  // Expanded-row detail (AGENTS_TO_DO.md, 2026-08-27) - read fresh from
  // disk on every call, not part of the synced catalog itself.
  getLibraryItemDetail: (id) => request(`/library/items/${encodeURIComponent(id)}/detail`),
  // Cross-item doc-link navigation (AGENTS_TO_DO.md, 2026-08-27 markdown-
  // viewer follow-up) - just enough (kind + categoryId) for
  // LibraryBrowser.jsx to re-navigate to a `library-item://` link's
  // target before expanding it.
  getLibraryItemLocation: (id) => request(`/library/items/${encodeURIComponent(id)}/location`),
  // Type-column deep link (see routes/library.ts's own comment) - resolves
  // a (kind, typeName) pair straight to its Library item + breadcrumb.
  getLibraryItemByType: (kind, typeName) =>
    request(
      `/library/items/by-type?kind=${encodeURIComponent(kind)}&typeName=${encodeURIComponent(typeName)}`,
    ),
  // Auth (AGENTS.md section 13 - UI login only, not per-endpoint API
  // authorization).
  // `account` - a group's link name (accountLink.js)
  login: (username, password, account) =>
    request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password, ...(account ? { account } : {}) }),
    }),
  logout: () => request('/auth/logout', { method: 'POST' }),
  getCurrentUser: (account) =>
    request(`/auth/me${account ? `?account=${encodeURIComponent(account)}` : ''}`),
  // the sign-in page: whether the guest is on ("Continue as a guest") - no guest session started
  getSignInInfo: async () => {
    const res = await fetch(`${BASE}/auth/me?signin=1`)
    const body = await res.json().catch(() => ({}))
    return { signedIn: res.ok, guestEnabled: Boolean(body.guestEnabled) }
  },
  // the guest (Users -> Guest): its account and its conversations' settings
  getGuest: () => request('/access/guest'),
  updateGuestSettings: (settings) =>
    request('/access/guest', { method: 'PUT', body: JSON.stringify(settings) }),
  // act in another of one's groups (G1) - the session narrowed to it, remembered
  setAccessContext: (context) =>
    request('/auth/context', { method: 'POST', body: JSON.stringify({ context }) }),
  // access management (api routes/access.ts - users.manage): roles as tables object x level
  getAccessCatalog: () => request('/access/catalog'),
  // the levels, the system sections and the objects a role's row can name
  listAccessObjects: () => request('/access/objects'),
  listRoles: () => request('/access/roles'),
  // what a role's rights table gives - the actions and the row giving each (before saving)
  previewRights: (data) =>
    request('/access/rights/preview', { method: 'POST', body: JSON.stringify(data) }),
  // `copyOf` - another role's rights, cards and AI tokens
  createRole: (data) => request('/access/roles', { method: 'POST', body: JSON.stringify(data) }),
  updateRole: (key, data) =>
    request(`/access/roles/${encodeURIComponent(key)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  deleteRole: (key) => request(`/access/roles/${encodeURIComponent(key)}`, { method: 'DELETE' }),
  setUserRoles: (id, roles) =>
    request(`/access/users/${id}/roles`, { method: 'PUT', body: JSON.stringify({ roles }) }),
  // User management (admin-only server-side - see apps/api/src/routes/users.ts).
  listUsers: () => request('/users'),
  getUser: (id) => request(`/users/${id}`),
  createUser: (data) => request('/users', { method: 'POST', body: JSON.stringify(data) }),
  updateUser: (id, data) =>
    request(`/users/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteUser: (id) => request(`/users/${id}`, { method: 'DELETE' }),
  uploadAvatar: (id, file) => {
    const formData = new FormData()
    formData.append('avatar', file)
    return request(`/users/${id}/avatar`, { method: 'POST', body: formData })
  },
  deleteAvatar: (id) => request(`/users/${id}/avatar`, { method: 'DELETE' }),
  // the person's own profile (apps/api/src/routes/users.ts profileRoutes)
  getProfile: () => request('/profile'),
  updateProfile: (data) => request('/profile', { method: 'PATCH', body: JSON.stringify(data) }),
  uploadProfileAvatar: (file) => {
    const formData = new FormData()
    formData.append('avatar', file)
    return request('/profile/avatar', { method: 'POST', body: formData })
  },
  deleteProfileAvatar: () => request('/profile/avatar', { method: 'DELETE' }),
  // notifications (docs/NOTIFICATIONS.md, apps/api/src/routes/notify.ts): the problems, one's own, the channels
  listProblems: () => request('/notify/problems'),
  takeProblem: (id, take) =>
    request(`/notify/problems/${id}/take`, { method: 'POST', body: JSON.stringify({ take }) }),
  getMyNotifications: () => request('/notify/me'),
  updateMyNotifications: (data) =>
    request('/notify/me', { method: 'PUT', body: JSON.stringify(data) }),
  testMyNotifications: () => request('/notify/me/test', { method: 'POST' }),
  linkTelegram: () => request('/notify/me/telegram', { method: 'POST' }),
  unlinkTelegram: () => request('/notify/me/telegram', { method: 'DELETE' }),
  getNotifyChannels: () => request('/notify/channels'),
  createNotifyChannel: (data) =>
    request('/notify/channels', { method: 'POST', body: JSON.stringify(data) }),
  updateNotifyChannel: (id, data) =>
    request(`/notify/channels/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteNotifyChannel: (id) => request(`/notify/channels/${id}`, { method: 'DELETE' }),
  testNotifyChannel: (id) => request(`/notify/channels/${id}/test`, { method: 'POST' }),
  updateNotifySettings: (data) =>
    request('/notify/settings', { method: 'PUT', body: JSON.stringify(data) }),
  listNotifyDeliveries: () => request('/notify/deliveries'),
  // Service->Commands (admin-only server-side - see apps/api/src/routes/service.ts).
  listSystemCommands: () => request('/service/commands'),
  runSystemCommand: (id) => request(`/service/commands/${id}/run`, { method: 'POST' }),
  // Service->Database (admin-only server-side - see
  // apps/api/src/routes/serviceDatabase.ts).
  getDatabaseStats: () => request('/service/database/stats'),
  listDatabaseBackups: () => request('/service/database/backups'),
  listDatabaseStamps: () => request('/service/database/stamps'),
  saveDatabaseStamp: (name) =>
    request('/service/database/stamps', { method: 'POST', body: JSON.stringify({ name }) }),
  deleteDatabaseStamp: (filename) =>
    request(`/service/database/stamps/${encodeURIComponent(filename)}`, { method: 'DELETE' }),
  applyDatabaseStamp: (filename) =>
    request(`/service/database/stamps/${encodeURIComponent(filename)}/apply`, { method: 'POST' }),
  uploadDatabaseStamp: (file) => {
    const formData = new FormData()
    formData.append('file', file)
    return request('/service/database/upload', { method: 'POST', body: formData })
  },
  // Clear Logs with a choice (api logCleanup.ts): the units' volumes up to `before`, then the ticked ones cleared
  getLogVolumes: (before) =>
    request(`/service/database/logs/volumes${before ? `?${new URLSearchParams({ before })}` : ''}`),
  clearDatabaseLogs: (data) =>
    request('/service/database/logs', { method: 'DELETE', body: JSON.stringify(data) }),
}
