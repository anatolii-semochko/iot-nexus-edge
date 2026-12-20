import React, { useEffect, useState } from 'react'
import {
  CAlert,
  CButton,
  CCol,
  CFormInput,
  CFormSelect,
  CModal,
  CModalBody,
  CModalFooter,
  CModalHeader,
  CModalTitle,
  CRow,
} from '@coreui/react'
import { api } from '../../api/client'
import { formatMessageLevel } from '../../utils/messageLevel'
import { t } from 'src/i18n'

const LEVEL_OPTIONS = [1, 2, 3, 4]

// "Level 2 - Warning 3 short beeps (repeatable)" instead of a bare "Level
// 2" - shows what picking this level will actually sound like, sourced
// from Processes -> Settings -> Message Levels. Falls back to the bare
// label while messageLevels hasn't loaded yet, or if a row is missing.
const levelOptionLabel = (type, level, messageLevels) => {
  const row = messageLevels?.find((r) => r.type === type && r.level === level)
  if (!row) return t('Level {{level}}', { level })
  return t('Level {{level}} - {{formatMessageLevel}}', {
    level,
    formatMessageLevel: formatMessageLevel({
      type,
      mode: row.mode,
      beepCount: row.beep_count,
      repeatSeconds: row.repeat_seconds,
    }),
  })
}

// One threshold row (warning or error) - a level select that also carries
// "off" (null - not monitored at this severity at all, AGENTS.md's
// Heartbeating Control section) plus a skipped-ticks number input, only
// enabled once a level is actually picked.
const ThresholdRow = ({ type, label, value, onChange, messageLevels, ticks = true }) => {
  // `!= null` (not `!== null`) - belt and braces against a sparse
  // `heartbeatControl` object (an entity whose column was never written
  // comes back missing this key entirely, `undefined`, not explicit
  // `null` - apps/api/src/heartbeatControl.ts's own normalizer is the
  // real fix, this is defense-in-depth so a future gap in that
  // normalization degrades to "off" instead of crashing on
  // `value.numberSkippedTicks`, confirmed live, AGENTS_TO_DO.md
  // 2026-08-26).
  const enabled = value != null
  return (
    <CRow className="align-items-center g-2 mb-2">
      <CCol xs="3">
        <div className="text-body-secondary small">{label}</div>
      </CCol>
      <CCol xs="4">
        {/* a node has no ticks (PLAN_LIVENESS.md) - its state comes from its devices' EdgeX states */}
        <CFormInput
          className={ticks ? undefined : 'd-none'}
          size="sm"
          type="number"
          min={1}
          disabled={!enabled}
          value={enabled ? value.numberSkippedTicks : ''}
          onChange={(e) =>
            onChange({ ...value, numberSkippedTicks: Math.max(1, Number(e.target.value) || 1) })
          }
        />
      </CCol>
      <CCol xs="5">
        <CFormSelect
          size="sm"
          value={enabled ? value.level : ''}
          onChange={(e) =>
            onChange(
              e.target.value === ''
                ? null
                : {
                    numberSkippedTicks: value?.numberSkippedTicks ?? 3,
                    level: Number(e.target.value),
                  },
            )
          }
        >
          <option value="">{t('Off (not monitored)')}</option>
          {LEVEL_OPTIONS.map((level) => (
            <option key={level} value={level}>
              {levelOptionLabel(type, level, messageLevels)}
            </option>
          ))}
        </CFormSelect>
      </CCol>
    </CRow>
  )
}

/**
 * Edit popup for one heartbeat-monitored entity's warning/error thresholds
 * (AGENTS.md's Heartbeating Control section) - `stoppable` is deliberately
 * not editable here at all (system-set, per the user's own spec), only
 * `warning`/`error` are ever sent to the PATCH.
 */
const HeartbeatEditModal = ({ entry, onClose, onSaved }) => {
  const [warning, setWarning] = useState(entry.heartbeatControl.warning)
  const [error_, setError_] = useState(entry.heartbeatControl.error)
  const [saveError, setSaveError] = useState(null)
  const [saving, setSaving] = useState(false)
  const [messageLevels, setMessageLevels] = useState(null)

  useEffect(() => {
    api
      .listMessageLevels()
      .then(setMessageLevels)
      .catch(() => {})
  }, [])

  const handleSave = async () => {
    setSaving(true)
    setSaveError(null)
    try {
      await api.updateHeartbeatControl(entry.type, entry.id, { warning, error: error_ })
      onSaved()
    } catch (err) {
      setSaveError(err.message)
      setSaving(false)
    }
  }

  return (
    <CModal visible onClose={onClose}>
      <CModalHeader>
        <CModalTitle>
          {t('Heartbeat thresholds -')} {entry.name}
        </CModalTitle>
      </CModalHeader>
      <CModalBody>
        {saveError && <CAlert color="danger">{saveError}</CAlert>}
        {entry.type === 'node' && (
          <div className="small text-body-secondary mb-2">
            {t(
              "A node's state comes from its devices: they answer, their heartbeat comes, their node's Last Will says online (EdgeX: UP / DOWN). Warning - some of its devices do not answer, Error - none does.",
            )}
          </div>
        )}
        <ThresholdRow
          type="warning"
          label={entry.type === 'node' ? t('Some devices down') : t('Warning')}
          value={warning}
          onChange={setWarning}
          messageLevels={messageLevels}
          ticks={entry.type !== 'node'}
        />
        <ThresholdRow
          type="error"
          label={entry.type === 'node' ? t('All devices down') : t('Error')}
          value={error_}
          onChange={setError_}
          messageLevels={messageLevels}
          ticks={entry.type !== 'node'}
        />
      </CModalBody>
      <CModalFooter>
        <CButton color="secondary" variant="outline" onClick={onClose} disabled={saving}>
          {t('Cancel')}
        </CButton>
        <CButton color="primary" onClick={handleSave} disabled={saving}>
          {t('Save')}
        </CButton>
      </CModalFooter>
    </CModal>
  )
}

export default HeartbeatEditModal
