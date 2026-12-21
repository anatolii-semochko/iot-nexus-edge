import React, { useEffect, useState } from 'react'
import { CCol, CFormCheck, CFormInput, CFormLabel, CFormSelect, CRow } from '@coreui/react'
import { request } from '../../api/client'
import { t as tr } from 'src/i18n'

/**
 * A device's backend and physical binding - Library -> "Add device" and
 * Devices -> the device's settings (API registry.ts: `backend`, `transport`
 * as EdgeX protocol properties). Virtual - played by a simulation; physical -
 * a transport of the device-service with that transport's own keys. Only the
 * keys of the chosen transport (and Modbus mode) are shown; an empty key is
 * not sent - the transport takes it from the device type's profile or its
 * default (the placeholder says which).
 *
 * `value` - { backend, transport }; `onChange(next)` - the whole value.
 */

// [key, label, kind ('text' | options[]), placeholder, shown(transport) - absent: always]
// tcp and rtuovertcp (an RS-485 line behind an Ethernet converter) reach a host
const tcp = (x) => (x.mode ?? 'tcp') === 'tcp' || x.mode === 'rtuovertcp'
const rtu = (x) => x.mode === 'rtu'
const FIELDS = {
  modbus: [
    ['mode', 'Mode', ['tcp', 'rtu', 'rtuovertcp']],
    ['host', 'Host', 'text', '192.168.1.20', tcp],
    ['port', 'Port', 'text', '502', tcp],
    ['serial', 'Serial port', 'text', '/dev/ttyUSB0', rtu],
    ['baud', 'Speed (baud)', 'text', '9600', rtu],
    ['parity', 'Parity', ['', 'N', 'E', 'O'], null, rtu],
    ['stopBits', 'Stop bits', ['', '1', '2'], null, rtu],
    ['unitId', 'Unit ID', 'text', '1'],
  ],
  can: [
    ['bus', 'Bus', 'bus', 'can0'],
    ['canId', 'CAN ID', 'text', '0x123'],
    ['byteOffset', 'Byte offset', 'text', '0'],
    ['prefix', 'Frame prefix', 'text', '0x03 0x00'],
  ],
  canopen: [
    ['bus', 'Bus', 'bus', 'can0'],
    ['nodeId', 'Node ID', 'text', '1..127'],
  ],
  mqtt: [
    ['node', 'MQTT node', 'text', 'boiler-room'],
    ['device', 'MQTT device', 'text', 'the device registration name'],
  ],
}
// Where the value sits on the device - the device type's profile says it; set here only to override.
const PLACE = {
  modbus: [
    ['table', 'Table', ['', 'holding', 'input', 'coil', 'discrete']],
    ['register', 'Register address', 'text', '0'],
    [
      'rawType',
      'Value type',
      ['', 'int16', 'uint16', 'int32', 'uint32', 'float32', 'int64', 'uint64', 'float64'],
    ],
    ['wordOrder', 'Word order', ['', 'big', 'little']],
    ['scale', 'Scale', 'text', '1'],
    ['offset', 'Offset', 'text', '0'],
  ],
  canopen: [
    ['index', 'Index', 'text', '0x6000'],
    ['subindex', 'Subindex', 'text', '0'],
    [
      'dataType',
      'Data type',
      ['', 'bool', 'int8', 'uint8', 'int16', 'uint16', 'int32', 'uint32', 'real32'],
    ],
    ['scale', 'Scale', 'text', '1'],
    ['offset', 'Offset', 'text', '0'],
  ],
}
const TYPES = [
  ['modbus', 'Modbus'],
  ['can', 'CAN'],
  ['canopen', 'CANopen'],
  ['mqtt', 'MQTT'],
]
// the keys a transport needs - the form refuses to save without them
const REQUIRED = {
  modbus: (x) => (rtu(x) ? ['serial'] : ['host']),
  can: () => ['bus'],
  canopen: () => ['bus', 'nodeId', 'index'],
  mqtt: () => ['node'],
}

/** The binding complete enough to send (the device-service checks the values themselves). */
export const bindingReady = (v) =>
  v.backend !== 'physical' ||
  (!!v.transport?.type &&
    (REQUIRED[v.transport.type]?.(v.transport) ?? []).every((k) =>
      `${v.transport[k] ?? ''}`.trim(),
    ))

/** Only the keys the chosen transport (and mode) shows, empty ones dropped. */
export function bindingOut(v) {
  if (v.backend !== 'physical') return { backend: 'virtual', transport: null }
  const x = v.transport ?? {}
  const shown = [...(FIELDS[x.type] ?? []), ...(PLACE[x.type] ?? [])].filter(
    ([, , , , when]) => !when || when(x),
  )
  const transport = { type: x.type }
  for (const [key] of shown) if (`${x[key] ?? ''}`.trim()) transport[key] = `${x[key]}`.trim()
  return { backend: 'physical', transport }
}

const Field = ({ field, x, set, disabled, buses }) => {
  const [key, label, kind, placeholder] = field
  const id = `binding-${key}`
  return (
    <CCol xs={6} className="mb-2">
      <CFormLabel htmlFor={id} className="small mb-1">
        {tr(label)}
      </CFormLabel>
      {Array.isArray(kind) ? (
        <CFormSelect
          id={id}
          size="sm"
          value={x[key] ?? ''}
          disabled={disabled}
          onChange={(e) => set(key, e.target.value)}
        >
          {kind.map((o) => (
            <option key={o} value={o}>
              {o || tr('- from the type -')}
            </option>
          ))}
        </CFormSelect>
      ) : (
        <>
          <CFormInput
            id={id}
            size="sm"
            value={x[key] ?? ''}
            placeholder={placeholder ? tr(placeholder) : ''}
            disabled={disabled}
            list={kind === 'bus' ? `${id}-list` : undefined}
            onChange={(e) => set(key, e.target.value)}
          />
          {kind === 'bus' && (
            <datalist id={`${id}-list`}>
              {buses.map((b) => (
                <option key={b} value={b} />
              ))}
            </datalist>
          )}
        </>
      )}
    </CCol>
  )
}

const BindingFields = ({ value, onChange, disabled }) => {
  const [buses, setBuses] = useState([])
  const physical = value.backend === 'physical'
  const x = value.transport ?? {}
  useEffect(() => {
    if (!physical) return
    // the CAN links the device-service knows (Communication -> Buses) - suggestions for "Bus"
    request('/buses')
      .then((r) =>
        setBuses([
          ...new Set((r.links ?? []).filter((l) => l.transport === 'can').map((l) => l.link)),
        ]),
      )
      .catch(() => setBuses([]))
  }, [physical])
  const set = (key, v) => onChange({ ...value, transport: { ...x, [key]: v } })
  const shown = (list) => (list ?? []).filter(([, , , , when]) => !when || when(x))
  return (
    <div className="mb-3">
      <CFormLabel>{tr('Connection')}</CFormLabel>
      <div className="d-flex gap-3 mb-2">
        <CFormCheck
          type="radio"
          id="binding-virtual"
          label={tr('Virtual')}
          checked={!physical}
          disabled={disabled}
          onChange={() => onChange({ ...value, backend: 'virtual' })}
        />
        <CFormCheck
          type="radio"
          id="binding-physical"
          label={tr('Physical')}
          checked={physical}
          disabled={disabled}
          onChange={() =>
            onChange({
              backend: 'physical',
              transport: x.type ? x : { type: 'modbus', mode: 'tcp' },
            })
          }
        />
      </div>
      {!physical ? (
        <div className="small text-body-secondary">
          {tr('Virtual - played by a simulation until the hardware is wired.')}
        </div>
      ) : (
        <div className="border rounded p-2">
          <CRow>
            <CCol xs={6} className="mb-2">
              <CFormLabel htmlFor="binding-type" className="small mb-1">
                {tr('Transport')}
              </CFormLabel>
              <CFormSelect
                id="binding-type"
                size="sm"
                value={x.type ?? 'modbus'}
                disabled={disabled}
                onChange={(e) => onChange({ ...value, transport: { type: e.target.value } })}
              >
                {TYPES.map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </CFormSelect>
            </CCol>
            {shown(FIELDS[x.type]).map((f) => (
              <Field key={f[0]} field={f} x={x} set={set} disabled={disabled} buses={buses} />
            ))}
          </CRow>
          {PLACE[x.type] && (
            <>
              <div className="small text-body-secondary mb-1">
                {tr("Where the value is - empty takes the device type's")}
              </div>
              <CRow>
                {shown(PLACE[x.type]).map((f) => (
                  <Field key={f[0]} field={f} x={x} set={set} disabled={disabled} buses={buses} />
                ))}
              </CRow>
            </>
          )}
        </div>
      )}
    </div>
  )
}

export default BindingFields
