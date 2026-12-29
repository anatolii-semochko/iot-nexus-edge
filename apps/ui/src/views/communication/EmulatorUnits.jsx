import React, { useCallback, useEffect, useState } from 'react'
import { CAlert, CFormSelect, CSpinner } from '@coreui/react'
import { request } from '../../api/client'
import { t as tr } from 'src/i18n'

// An emulated bus's devices (iot PLAN_SIMULATION.md stage 3, 2026-12-21; API
// GET /buses/:id/emulator): each address of the device emulator's line with the
// devices behind it and what it does - answers, or fails as a real device does:
// no answer at all, or an exception. A person who may simulate sets it (POST
// /buses/:id/emulator/fault); the frame monitor and the devices' state show the
// effect the way they would on a real line.

// what a unit may do - value: the body's mode and code
const FAULTS = {
  modbus: [
    ['none', () => tr('Answers')],
    ['silent', () => tr('No answer (the master times out)')],
    ['exception:4', () => tr('Exception 04 - device failure')],
    ['exception:6', () => tr('Exception 06 - device busy')],
    ['exception:11', () => tr('Exception 0B - gateway target failed to respond')],
  ],
  // network nodes (an MQTT broker): the node leaves the network - its status offline, as its Last Will says
  mqtt: [
    ['none', () => tr('Answers')],
    ['silent', () => tr('Off the network (status offline)')],
  ],
  // CANopen nodes (a CAN bus): gone - no heartbeat, no SDO answers; an SDO abort (CiA 301 codes)
  can: [
    ['none', () => tr('Answers')],
    ['silent', () => tr('Gone from the bus (no heartbeat, no answers)')],
    ['cut', () => tr('Cable cut (the node runs on, nothing gets through)')],
    [`abort:${0x06060000}`, () => tr('SDO abort 0x06060000 - hardware error')],
    [`abort:${0x08000022}`, () => tr('SDO abort 0x08000022 - not in the present state')],
  ],
}

const faultValue = (f) =>
  f?.mode === 'exception' || f?.mode === 'abort' ? `${f.mode}:${f.code}` : (f?.mode ?? 'none')

const EmulatorUnits = ({ busId, transport, canSimulate }) => {
  const [units, setUnits] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(null)

  const load = useCallback(async () => {
    try {
      const body = await request(`/buses/${busId}/emulator`)
      setUnits(body.units ?? [])
      setError(null)
    } catch (err) {
      setError(err.message ?? String(err))
    }
  }, [busId])

  useEffect(() => {
    let alive = true
    request(`/buses/${busId}/emulator`)
      .then((body) => alive && setUnits(body.units ?? []))
      .catch((err) => alive && setError(err.message ?? String(err)))
    return () => {
      alive = false
    }
  }, [busId])

  const setFault = async (unit, value) => {
    const [mode, code] = value.split(':')
    setBusy(unit)
    try {
      await request(`/buses/${busId}/emulator/fault`, {
        method: 'POST',
        body: JSON.stringify({ unit, mode, ...(code ? { code: Number(code) } : {}) }),
      })
      await load()
    } catch (err) {
      setError(err.message ?? String(err))
    } finally {
      setBusy(null)
    }
  }

  const options = FAULTS[transport] ?? FAULTS.modbus
  if (error)
    return (
      <CAlert color="warning" className="py-1 px-2 mb-0 small">
        {error}
      </CAlert>
    )
  if (!units) return <CSpinner size="sm" />
  return (
    <div className="d-flex flex-column gap-1">
      <div className="small fw-semibold">{tr("The emulator's devices")}</div>
      {units.map((u) => (
        <div key={u.unit} className="d-flex flex-wrap align-items-center gap-2 small">
          <span className="font-monospace text-body-secondary" style={{ minWidth: '4.5rem' }}>
            {transport === 'can'
              ? tr('node {{n}}', { n: u.unit })
              : tr('unit {{n}}', { n: u.unit })}
          </span>
          <CFormSelect
            size="sm"
            style={{ width: 'auto' }}
            value={faultValue(u.fault)}
            disabled={!canSimulate || busy === u.unit}
            onChange={(e) => setFault(u.unit, e.target.value)}
            aria-label={tr('What the device does')}
          >
            {options.map(([v, label]) => (
              <option key={v} value={v}>
                {label()}
              </option>
            ))}
          </CFormSelect>
          <span className="text-body-secondary">
            {u.devices.length ? u.devices.map((d) => d.name).join(', ') : tr('no devices here yet')}
          </span>
        </div>
      ))}
    </div>
  )
}

export default EmulatorUnits
