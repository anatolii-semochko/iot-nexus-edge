import React, { useEffect, useId, useState } from 'react'
import { CButton, CCol, CFormCheck, CFormInput, CFormLabel, CFormSelect, CRow } from '@coreui/react'
import { cilTrash } from '@coreui/icons'
import { api } from '../../api/client'
import IconButton from '../../components/IconButton'
import SearchChecklist from '../../components/SearchChecklist'
import { t } from 'src/i18n'

/**
 * A process's settings built from its kind's config schema (2026-12-18 - the interface adapters'
 * export maps: Modbus TCP Server, Sparkplug B, OPC UA Server, CANopen Device). A kind opts in with
 * `"x-ui": "form"` at its schema's root (GET /process-kinds/:kind/config-schema); a kind with its
 * own settings section keeps that one. What the schema gives, the form shows:
 *  - a scalar: a boolean - a check, an enum - a select, a number - a number field, a string - a text
 *    field; `title` is its label (translated);
 *  - an object: its scalars in a group;
 *  - an array of objects (the tags): a table, a row per item, its property `deviceId` - a device
 *    picked by a part of its name or its node's (a datalist), rows added and removed;
 *  - an array of strings with `"x-choices": "tags"`: the choice among the config's own tags' names.
 * The whole config is staged (configField "*"); the API checks it against the same schema, its
 * answer is shown by the popup. Empty fields are left out (the schema's default applies).
 */

const isScalar = (s) => s && (s.enum || ['string', 'integer', 'number', 'boolean'].includes(s.type))

// a config without its empty values - "" / undefined / NaN fields left out, recursively
const clean = (value) => {
  if (Array.isArray(value)) return value.map(clean)
  if (value && typeof value === 'object') {
    const out = {}
    for (const [k, v] of Object.entries(value)) {
      if (v === '' || v === undefined || (typeof v === 'number' && Number.isNaN(v))) continue
      out[k] = clean(v)
    }
    return out
  }
  return value
}

// a new item of an array: its properties' defaults
const newItem = (schema) => {
  const out = {}
  for (const [k, p] of Object.entries(schema.properties ?? {})) {
    if (p.default !== undefined) out[k] = p.default
  }
  return out
}

const label = (key, s) => t(s.title ?? key)

// a table cell's least width: the device and the texts readable, the choices whole, a check narrow
const cellWidth = (key, s) => {
  if (key === 'deviceId') return '16rem'
  if (s.type === 'boolean') return undefined
  if (s.enum) return '7.5rem'
  if (s.type === 'integer' || s.type === 'number') return '5.5rem'
  return key === 'name' ? '10rem' : '12rem'
}

const ScalarInput = ({ s, value, onChange, size, ariaLabel }) => {
  // an unset boolean or choice shows the schema's default - what the service applies
  if (s.type === 'boolean') {
    return (
      <CFormCheck
        checked={!!(value ?? s.default)}
        onChange={(e) => onChange(e.target.checked)}
        aria-label={ariaLabel}
      />
    )
  }
  if (s.enum) {
    return (
      <CFormSelect
        size={size}
        value={value ?? s.default ?? ''}
        onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)}
        aria-label={ariaLabel}
      >
        {s.default === undefined && <option value="">-</option>}
        {s.enum.map((v) => (
          <option key={v} value={v}>
            {v}
          </option>
        ))}
      </CFormSelect>
    )
  }
  const numeric = s.type === 'integer' || s.type === 'number'
  return (
    <CFormInput
      size={size}
      type={numeric ? 'number' : 'text'}
      min={s.minimum}
      max={s.maximum}
      step={s.type === 'integer' ? 1 : 'any'}
      placeholder={s.default !== undefined ? String(s.default) : undefined}
      value={value ?? ''}
      onChange={(e) => {
        const raw = e.target.value
        if (!numeric) onChange(raw)
        else onChange(raw === '' ? undefined : Number(raw))
      }}
      aria-label={ariaLabel}
    />
  )
}

// a device by a part of its name or its node's: "<name> - <node> #<id>" in a datalist
const deviceText = (d) => `${d.name}${d.node_name ? ` - ${d.node_name}` : ''} #${d.id}`

const DeviceInput = ({ devices, listId, value, onChange, ariaLabel }) => {
  const current = devices.find((d) => d.id === value)
  const [text, setText] = useState(current ? deviceText(current) : value ? `#${value}` : '')
  return (
    <CFormInput
      size="sm"
      list={listId}
      value={text}
      placeholder={t('Search')}
      aria-label={ariaLabel}
      onChange={(e) => {
        setText(e.target.value)
        const m = /#(\d+)\s*$/.exec(e.target.value)
        onChange(m ? Number(m[1]) : undefined)
      }}
    />
  )
}

const ItemsTable = ({ s, items, onChange, devices }) => {
  const listId = useId()
  const props = Object.entries(s.items.properties ?? {})
  const setItem = (i, key, v) =>
    onChange(items.map((it, j) => (j === i ? { ...it, [key]: v } : it)))
  return (
    <>
      {devices && (
        <datalist id={listId}>
          {devices.map((d) => (
            <option key={d.id} value={deviceText(d)} />
          ))}
        </datalist>
      )}
      <div className="table-responsive">
        <table className="table table-sm align-middle mb-2">
          <thead>
            <tr>
              {props.map(([k, p]) => (
                <th key={k} className="small fw-semibold text-nowrap">
                  {label(k, p)}
                </th>
              ))}
              <th />
            </tr>
          </thead>
          <tbody>
            {items.map((it, i) => (
              // rows have no id of their own - the index; the device field is keyed by its device
              <tr key={i}>
                {props.map(([k, p]) => (
                  <td key={k} style={{ minWidth: cellWidth(k, p) }}>
                    {k === 'deviceId' && devices ? (
                      <DeviceInput
                        // remounted with its row's device: a removed row's text never moves to the next
                        key={it[k] ?? 'none'}
                        devices={devices}
                        listId={listId}
                        value={it[k]}
                        onChange={(v) => setItem(i, k, v)}
                        ariaLabel={label(k, p)}
                      />
                    ) : (
                      <ScalarInput
                        s={p}
                        size="sm"
                        value={it[k]}
                        onChange={(v) => setItem(i, k, v)}
                        ariaLabel={label(k, p)}
                      />
                    )}
                  </td>
                ))}
                <td className="text-end">
                  <IconButton
                    icon={cilTrash}
                    size="sm"
                    center
                    onClick={() => onChange(items.filter((_, j) => j !== i))}
                    ariaLabel={t('Remove')}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <CButton
        color="primary"
        variant="outline"
        size="sm"
        disabled={s.maxItems !== undefined && items.length >= s.maxItems}
        onClick={() => onChange([...items, newItem(s.items)])}
      >
        {t('Add')}
      </CButton>
    </>
  )
}

const ScalarFields = ({ entries, value, onChange }) => (
  <CRow className="g-2 mb-3">
    {entries.map(([k, p]) => (
      <CCol key={k} sm={p.type === 'boolean' ? 12 : 4}>
        {p.type === 'boolean' ? (
          <CFormCheck
            id={`schema-${k}`}
            label={label(k, p)}
            checked={!!(value[k] ?? p.default)}
            onChange={(e) => onChange({ ...value, [k]: e.target.checked })}
          />
        ) : (
          <>
            <CFormLabel className="small mb-1">{label(k, p)}</CFormLabel>
            <ScalarInput
              s={p}
              size="sm"
              value={value[k]}
              onChange={(v) => onChange({ ...value, [k]: v })}
              ariaLabel={label(k, p)}
            />
          </>
        )}
      </CCol>
    ))}
  </CRow>
)

const ObjectFields = ({ schema, value, onChange, root, devices }) => {
  const entries = Object.entries(schema.properties ?? {})
  const scalars = entries.filter(([, p]) => isScalar(p))
  const others = entries.filter(([, p]) => !isScalar(p))
  return (
    <>
      {scalars.length > 0 && <ScalarFields entries={scalars} value={value} onChange={onChange} />}
      {others.map(([k, p]) => {
        const set = (v) => onChange({ ...value, [k]: v })
        if (p.type === 'object') {
          return (
            <div key={k} className="mb-3">
              <div className="fw-semibold mb-1">{label(k, p)}</div>
              <ObjectFields
                schema={p}
                value={value[k] ?? {}}
                onChange={set}
                root={root}
                devices={devices}
              />
            </div>
          )
        }
        if (p.type === 'array' && p.items?.type === 'object') {
          return (
            <div key={k} className="mb-3">
              <div className="fw-semibold mb-1">
                {label(k, p)}{' '}
                <span className="small text-body-secondary fw-normal">
                  ({(value[k] ?? []).length})
                </span>
              </div>
              <ItemsTable s={p} items={value[k] ?? []} onChange={set} devices={devices} />
            </div>
          )
        }
        if (p.type === 'array' && p['x-choices']) {
          const names = (root[p['x-choices']] ?? []).map((x) => x.name).filter(Boolean)
          const selected = value[k] ?? []
          return (
            <div key={k} className="mb-3">
              <SearchChecklist
                id={`schema-${k}`}
                label={label(k, p)}
                items={names.map((n) => ({ key: n, label: n }))}
                selected={selected}
                onToggle={(n) =>
                  set(selected.includes(n) ? selected.filter((x) => x !== n) : [...selected, n])
                }
              />
            </div>
          )
        }
        return null
      })}
    </>
  )
}

const SchemaConfigSection = ({ process, extraConfigRef, schema }) => {
  const [config, setConfig] = useState(() => process.config ?? {})
  const [devices, setDevices] = useState(null)
  useEffect(() => {
    let alive = true
    api
      .listDevices()
      .then((list) => alive && setDevices(list))
      .catch(() => alive && setDevices([]))
    return () => {
      alive = false
    }
  }, [])
  const change = (next) => {
    setConfig(next)
    extraConfigRef.current = clean(next)
  }
  return (
    <div className="mt-3">
      <div className="fw-semibold mb-2">{t('Configuration')}</div>
      <ObjectFields
        schema={schema}
        value={config}
        onChange={change}
        root={config}
        devices={devices}
      />
    </div>
  )
}

export default SchemaConfigSection
