import React, { useState } from 'react'
import {
  CAlert,
  CButton,
  CCol,
  CFormInput,
  CFormLabel,
  CFormSelect,
  CFormTextarea,
  CModal,
  CModalBody,
  CModalFooter,
  CModalHeader,
  CModalTitle,
  CRow,
  CSpinner,
} from '@coreui/react'
import { HelpButton } from 'src/components/help/Help'
import { request } from '../../api/client'
import { t as tr } from 'src/i18n'

// A bus record (Communication -> Buses, 2026-12-18; API /buses/settings): a
// link named as its devices name it, with a name, a description and - for
// Modbus - the line's own settings, which the device-service puts over what
// each device repeats. Only the settings the link takes are shown: a serial
// line's speed and framing for rtu:// links only, none for CAN or MQTT (CAN's
// bit rate is the operating system's, the MQTT broker the service's own).

const TRANSPORTS = [
  { value: 'modbus', label: 'Modbus' },
  { value: 'can', label: 'CAN / CANopen' },
  { value: 'mqtt', label: 'MQTT' },
]

const BAUDS = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200]

const LINK_HINT = {
  modbus: () =>
    tr(
      'tcp://10.0.0.5:502, rtuovertcp://10.0.0.6:4001 (RS-485 behind a converter) or rtu:///dev/ttyUSB0 - as the devices name it',
    ),
  can: () => tr('can0 or tcp://can-hub:7000 - as the devices name it'),
  mqtt: () => tr("The broker's URL - as the Buses table shows it"),
}

// "9600 8E1" -> the line's fields (a link without a record: its line as it runs)
const parseLine = (line) => {
  const m = /^(\d+) 8([NEO])([12])$/.exec(line ?? '')
  return m ? { baud: m[1], parity: m[2], stopBits: m[3] } : {}
}

const fromLink = (link) => {
  if (link?.bus) {
    const b = link.bus
    const str = (v) => (v === undefined || v === null ? '' : String(v))
    return {
      name: b.name,
      transport: b.transport,
      link: b.link,
      description: b.description ?? '',
      timeoutMs: str(b.timeoutMs),
      retries: str(b.retries),
      gapMs: str(b.gapMs),
      baud: str(b.baud),
      parity: str(b.parity),
      stopBits: str(b.stopBits),
      emulator: b.emulator ?? '',
    }
  }
  return {
    name: '',
    transport: link?.transport ?? 'modbus',
    link: link?.link ?? '',
    description: '',
    timeoutMs: '',
    retries: '',
    gapMs: '',
    baud: '',
    parity: '',
    stopBits: '',
    emulator: '',
    ...parseLine(link?.line),
  }
}

const isRtu = (form) =>
  form.transport === 'modbus' && (form.link.startsWith('rtu://') || form.link.startsWith('/'))

// `link` - the Buses table's row (with its record, or without - a new record
// for it); null - a new bus from scratch. Mounted afresh for each opening.
const BusModal = ({ visible, link, onClose, onSaved }) => {
  const [form, setForm] = useState(() => fromLink(link))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const id = link?.bus?.id ?? null
  // a link the devices already use keeps its address - the record is named by it
  const fixedLink = !!link && !link.idle

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }))
  const modbus = form.transport === 'modbus'
  const rtu = isRtu(form)

  const save = async () => {
    setBusy(true)
    setError(null)
    const settings = {}
    if (form.emulator.trim()) settings.emulator = form.emulator.trim()
    if (modbus) {
      for (const k of ['timeoutMs', 'retries', 'gapMs']) if (form[k] !== '') settings[k] = form[k]
      if (rtu)
        for (const k of ['baud', 'parity', 'stopBits']) if (form[k] !== '') settings[k] = form[k]
    }
    const body = {
      name: form.name,
      transport: form.transport,
      link: form.link,
      description: form.description,
      settings,
    }
    try {
      await request(id === null ? '/buses/settings' : `/buses/settings/${id}`, {
        method: id === null ? 'POST' : 'PUT',
        body: JSON.stringify(body),
      })
      onSaved()
    } catch (err) {
      setError(err.message ?? String(err))
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    setBusy(true)
    setError(null)
    try {
      await request(`/buses/settings/${id}`, { method: 'DELETE' })
      onSaved()
    } catch (err) {
      setError(err.message ?? String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <CModal visible={visible} onClose={onClose} alignment="center">
      <CModalHeader>
        <CModalTitle>{id === null ? tr('New bus') : tr('Bus settings')}</CModalTitle>
        <HelpButton topic="popup.bus" className="ms-3" />
      </CModalHeader>
      <CModalBody>
        {error && <CAlert color="danger">{error}</CAlert>}
        <CRow className="g-3">
          <CCol sm={6}>
            <CFormLabel>{tr('Name')}</CFormLabel>
            <CFormInput value={form.name} onChange={set('name')} disabled={busy} />
          </CCol>
          <CCol sm={6}>
            <CFormLabel>{tr('Transport')}</CFormLabel>
            <CFormSelect
              value={form.transport}
              onChange={set('transport')}
              disabled={busy || fixedLink}
            >
              {TRANSPORTS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </CFormSelect>
          </CCol>
          <CCol xs={12}>
            <CFormLabel>{tr('Link')}</CFormLabel>
            <CFormInput
              className="font-monospace"
              value={form.link}
              onChange={set('link')}
              disabled={busy || fixedLink}
            />
            <div className="small text-body-secondary mt-1">{LINK_HINT[form.transport]()}</div>
          </CCol>
          <CCol xs={12}>
            <CFormLabel>{tr('Description')}</CFormLabel>
            <CFormTextarea
              rows={2}
              value={form.description}
              onChange={set('description')}
              disabled={busy}
            />
          </CCol>
          <CCol xs={12}>
            <CFormLabel>{tr('Emulator')}</CFormLabel>
            <CFormInput
              className="font-monospace"
              value={form.emulator}
              onChange={set('emulator')}
              placeholder="http://device-emulator:8090/lines/grid"
              disabled={busy}
            />
            <div className="small text-body-secondary mt-1">
              {tr(
                "The device emulator's line that stands in for this bus's devices: a simulation gives them what they measure over the emulator's own channel, not over the bus. Empty - a real line.",
              )}
            </div>
          </CCol>

          {rtu && (
            <>
              <CCol xs={12}>
                <div className="fw-semibold">{tr('Serial line')}</div>
                <div className="small text-body-secondary">
                  {tr(
                    'Every device on the line runs at these - whatever its own properties say. Empty - the line as its first device opens it.',
                  )}
                </div>
              </CCol>
              <CCol sm={4}>
                <CFormLabel>{tr('Speed, baud')}</CFormLabel>
                <CFormSelect value={form.baud} onChange={set('baud')} disabled={busy}>
                  <option value="">-</option>
                  {BAUDS.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </CFormSelect>
              </CCol>
              <CCol sm={4}>
                <CFormLabel>{tr('Parity')}</CFormLabel>
                <CFormSelect value={form.parity} onChange={set('parity')} disabled={busy}>
                  <option value="">-</option>
                  <option value="N">{tr('none (N)')}</option>
                  <option value="E">{tr('even (E)')}</option>
                  <option value="O">{tr('odd (O)')}</option>
                </CFormSelect>
              </CCol>
              <CCol sm={4}>
                <CFormLabel>{tr('Stop bits')}</CFormLabel>
                <CFormSelect value={form.stopBits} onChange={set('stopBits')} disabled={busy}>
                  <option value="">-</option>
                  <option value="1">1</option>
                  <option value="2">2</option>
                </CFormSelect>
              </CCol>
            </>
          )}

          {modbus && (
            <>
              <CCol xs={12}>
                <div className="fw-semibold">{tr('Requests')}</div>
                <div className="small text-body-secondary">
                  {tr("Empty - the service's defaults (MODBUS_TIMEOUT_MS, MODBUS_RETRIES).")}
                </div>
              </CCol>
              <CCol sm={4}>
                <CFormLabel>{tr('Timeout, ms')}</CFormLabel>
                <CFormInput
                  type="number"
                  min={50}
                  max={60000}
                  value={form.timeoutMs}
                  onChange={set('timeoutMs')}
                  disabled={busy}
                />
              </CCol>
              <CCol sm={4}>
                <CFormLabel>{tr('Retries')}</CFormLabel>
                <CFormInput
                  type="number"
                  min={0}
                  max={10}
                  value={form.retries}
                  onChange={set('retries')}
                  disabled={busy}
                />
              </CCol>
              <CCol sm={4}>
                <CFormLabel>{tr('Pause between requests, ms')}</CFormLabel>
                <CFormInput
                  type="number"
                  min={0}
                  max={10000}
                  value={form.gapMs}
                  onChange={set('gapMs')}
                  disabled={busy}
                />
              </CCol>
            </>
          )}
        </CRow>
      </CModalBody>
      <CModalFooter className="justify-content-between">
        <div>
          {id !== null && (
            <CButton color="danger" variant="outline" onClick={remove} disabled={busy}>
              {tr('Delete')}
            </CButton>
          )}
        </div>
        <div className="d-flex gap-2">
          <CButton color="secondary" variant="outline" onClick={onClose} disabled={busy}>
            {tr('Cancel')}
          </CButton>
          <CButton color="primary" onClick={save} disabled={busy || !form.name.trim()}>
            {busy && <CSpinner size="sm" className="me-1" />}
            {tr('Save')}
          </CButton>
        </div>
      </CModalFooter>
    </CModal>
  )
}

export default BusModal
