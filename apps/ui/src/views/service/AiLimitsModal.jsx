import React, { useEffect, useMemo, useState } from 'react'
import {
  CAlert,
  CButton,
  CFormCheck,
  CFormInput,
  CFormSelect,
  CModal,
  CModalBody,
  CModalFooter,
  CModalHeader,
  CModalTitle,
  CSpinner,
  CTable,
  CTableBody,
  CTableDataCell,
  CTableHead,
  CTableHeaderCell,
  CTableRow,
} from '@coreui/react'
import TableSearchInput from '../../components/table/TableSearchInput'
import { api } from '../../api/client'
import { t } from 'src/i18n'

/**
 * Service -> Config -> AI -> an instance's Limits (api ai/limits.ts, 2026-12-28): how far an AI may
 * change a process's settings - narrower than the package's own range. A number - from / to / the largest
 * step in one change; any field - "Not for the AI". They hold every agent (this assistant, the whole
 * system's, MCP) on Confirm and on Auto; a person isn't limited. The process - one of the instance's group
 * (the CO2 and the dosing are processes of their own). Saved by the button, for the process shown.
 */

const KEYS = ['min', 'max', 'step']

// the current value(s) of a field path in a config; a list's - all of them
const valuesAt = (config, field) => {
  const walk = (v, parts) => {
    if (!parts.length) return [v]
    const [head, ...rest] = parts
    const list = head.endsWith('[]')
    const next = v?.[list ? head.slice(0, -2) : head]
    if (!list) return walk(next, rest)
    return Array.isArray(next) ? next.flatMap((x) => walk(x, rest)) : []
  }
  return walk(config, field.path.split('.')).map((v) => (v === undefined ? field.default : v))
}
const shown = (v) => (v === null || v === undefined ? '-' : typeof v === 'object' ? '...' : `${v}`)

const rangeText = ({ min, max }) => {
  if (min === null && max === null) return '-'
  if (max === null) return `≥ ${min}`
  return min === null ? `≤ ${max}` : `${min} - ${max}`
}

// what the inputs hold (texts) <-> the limits the api keeps
const toDraft = (limits) =>
  Object.fromEntries(
    Object.entries(limits).map(([path, l]) => [
      path,
      {
        locked: Boolean(l.locked),
        ...Object.fromEntries(KEYS.map((k) => [k, l[k] === undefined ? '' : `${l[k]}`])),
      },
    ]),
  )
const toLimits = (draft) =>
  Object.fromEntries(
    Object.entries(draft)
      .map(([path, d]) => [
        path,
        d.locked
          ? { locked: true }
          : Object.fromEntries(
              KEYS.filter((k) => (d[k] ?? '').trim() !== '').map((k) => [
                k,
                Number(d[k].replace(',', '.')),
              ]),
            ),
      ])
      .filter(([, l]) => Object.keys(l).length),
  )

const AiLimitsModal = ({ instance, onClose }) => {
  const [processes, setProcesses] = useState(null)
  const [processId, setProcessId] = useState(null)
  const [data, setData] = useState(null)
  const [draft, setDraft] = useState({})
  const [search, setSearch] = useState('')
  const [onlySet, setOnlySet] = useState(false)
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    api
      .listAiLimits(instance.key)
      .then((d) => {
        setProcesses(d.processes)
        setProcessId(d.processes[0]?.id ?? null)
      })
      .catch((err) => setError(err.message))
  }, [instance.key])

  useEffect(() => {
    if (processId === null) return undefined
    let current = true
    api
      .getAiLimits(processId)
      .then((d) => {
        if (!current) return
        setData(d)
        setDraft(toDraft(d.limits))
      })
      .catch((err) => current && setError(err.message))
    return () => {
      current = false
    }
  }, [processId])

  const limits = useMemo(() => toLimits(draft), [draft])
  // both through the draft - the database keeps the keys in its own order
  const changed =
    data !== null && JSON.stringify(limits) !== JSON.stringify(toLimits(toDraft(data.limits)))
  const set = (path, changes) =>
    setDraft((d) => ({ ...d, [path]: { ...(d[path] ?? {}), ...changes } }))

  const save = () => {
    setSaving(true)
    setError(null)
    api
      .saveAiLimits(processId, limits)
      .then((d) => {
        setData(d)
        setDraft(toDraft(d.limits))
        setProcesses((list) =>
          list.map((p) => (p.id === processId ? { ...p, count: Object.keys(d.limits).length } : p)),
        )
      })
      .catch((err) => setError(err.message))
      .finally(() => setSaving(false))
  }

  const word = search.trim().toLowerCase()
  const fields = (data?.fields ?? []).filter(
    (f) =>
      (!word || `${f.path} ${f.description ?? ''}`.toLowerCase().includes(word)) &&
      (!onlySet || limits[f.path]),
  )

  return (
    <CModal visible size="xl" scrollable backdrop="static" onClose={onClose}>
      <CModalHeader>
        <CModalTitle>{t('{{name}} - the limits for the AI', { name: instance.name })}</CModalTitle>
      </CModalHeader>
      <CModalBody style={{ height: '70vh' }}>
        {error && (
          <CAlert color="danger" dismissible onClose={() => setError(null)}>
            {error}
          </CAlert>
        )}
        <p className="text-body-secondary">
          {t(
            'How far the AI may change the settings - on Confirm and on Auto, whichever assistant asks. People are not limited. An empty field - only the range of the package.',
          )}
        </p>
        <div className="d-flex flex-wrap align-items-center gap-3 mb-3">
          <CFormSelect
            size="sm"
            style={{ width: '20rem' }}
            value={processId ?? ''}
            disabled={changed}
            title={changed ? t('Save or undo the changes first') : undefined}
            onChange={(e) => {
              setData(null)
              setProcessId(Number(e.target.value))
            }}
            aria-label={t('Process')}
          >
            {(processes ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.count ? `${p.name} (${p.count})` : p.name}
              </option>
            ))}
          </CFormSelect>
          <TableSearchInput value={search} onSearch={setSearch} />
          <CFormCheck
            id="ai-limits-only-set"
            label={t('Limited only')}
            checked={onlySet}
            onChange={(e) => setOnlySet(e.target.checked)}
          />
        </div>
        {processes?.length === 0 && <p>{t('No settings to limit here')}</p>}
        {!data && !error && processes?.length !== 0 && <CSpinner size="sm" />}
        {data && (
          <CTable small hover responsive className="align-middle">
            <CTableHead>
              <CTableRow>
                <CTableHeaderCell>{t('Setting')}</CTableHeaderCell>
                <CTableHeaderCell>{t('Now')}</CTableHeaderCell>
                <CTableHeaderCell>{t('Package range')}</CTableHeaderCell>
                <CTableHeaderCell>{t('AI: from')}</CTableHeaderCell>
                <CTableHeaderCell>{t('AI: to')}</CTableHeaderCell>
                <CTableHeaderCell title={t('The largest change in one proposal')}>
                  {t('Step')}
                </CTableHeaderCell>
                <CTableHeaderCell>{t('Not for the AI')}</CTableHeaderCell>
              </CTableRow>
            </CTableHead>
            <CTableBody>
              {fields.map((f) => {
                const d = draft[f.path] ?? {}
                const now = [...new Set(valuesAt(data.config, f).map(shown))]
                return (
                  <CTableRow key={f.path} color={limits[f.path] ? 'warning' : undefined}>
                    <CTableDataCell>
                      <div className="font-monospace small">{f.path}</div>
                      {f.description && (
                        <div className="small text-body-secondary">{f.description}</div>
                      )}
                    </CTableDataCell>
                    <CTableDataCell className="fw-semibold">
                      {now.slice(0, 4).join(', ') + (now.length > 4 ? ', ...' : '')}
                    </CTableDataCell>
                    <CTableDataCell className="text-nowrap text-body-secondary">
                      {rangeText(f)}
                    </CTableDataCell>
                    {KEYS.map((k) => (
                      <CTableDataCell key={k}>
                        {f.type === 'number' && !d.locked && (
                          <CFormInput
                            size="sm"
                            style={{ width: '5.5rem' }}
                            inputMode="decimal"
                            value={d[k] ?? ''}
                            onChange={(e) => set(f.path, { [k]: e.target.value })}
                            aria-label={`${f.path} - ${k}`}
                          />
                        )}
                      </CTableDataCell>
                    ))}
                    <CTableDataCell>
                      <CFormCheck
                        checked={Boolean(d.locked)}
                        onChange={(e) => set(f.path, { locked: e.target.checked })}
                        aria-label={`${f.path} - ${t('Not for the AI')}`}
                      />
                    </CTableDataCell>
                  </CTableRow>
                )
              })}
            </CTableBody>
          </CTable>
        )}
      </CModalBody>
      <CModalFooter>
        <CButton
          color="secondary"
          variant="outline"
          onClick={() => (changed ? setDraft(toDraft(data.limits)) : onClose())}
        >
          {changed ? t('Undo') : t('Close')}
        </CButton>
        <CButton color="primary" disabled={!changed || saving} onClick={save}>
          {t('Save')}
        </CButton>
      </CModalFooter>
    </CModal>
  )
}

export default AiLimitsModal
