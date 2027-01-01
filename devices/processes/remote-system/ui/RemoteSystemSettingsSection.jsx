import React, { useState } from 'react'
import { CCol, CFormInput, CFormLabel, CRow } from '@coreui/react'
import { packageT } from 'src/i18n'
// the package's words (its own locales/, then the core's)
const t = packageT('remote-system')

// A remote system's settings ("Configuration" tab), staged until the modal's Save (registered with the '*' field).

const FIELDS = [
  { key: 'place', sm: 6, label: t('Place'), hint: t('Where it is') },
  {
    key: 'url',
    sm: 6,
    label: t('Address of its own interface'),
    hint: t('If it can be opened from here'),
  },
  {
    key: 'offlineAfterMin',
    number: true,
    label: t('No connection after, min'),
    hint: t('A warning. A satellite link needs more'),
    placeholder: 10,
  },
  {
    key: 'lostAfterHours',
    number: true,
    label: t('An error after, h'),
    hint: t('Time for somebody to look'),
    placeholder: 24,
  },
]

const RemoteSystemSettingsSection = ({ process, extraConfigRef }) => {
  const [values, setValues] = useState(process.config ?? {})
  const edit = (field, text) => {
    const value = field.number ? (text === '' ? undefined : Number(text)) : text
    setValues({ ...values, [field.key]: value })
    if (value !== undefined)
      extraConfigRef.current = { ...(extraConfigRef.current ?? {}), [field.key]: value }
  }
  return (
    <CRow className="g-3">
      {FIELDS.map((f) => (
        <CCol key={f.key} sm={f.sm ?? 3}>
          <CFormLabel className="small mb-1" htmlFor={`remote-${f.key}`}>
            {f.label}
          </CFormLabel>
          <CFormInput
            id={`remote-${f.key}`}
            type={f.number ? 'number' : 'text'}
            min={f.number ? 1 : undefined}
            placeholder={f.placeholder ? String(f.placeholder) : undefined}
            value={values[f.key] ?? ''}
            onChange={(e) => edit(f, e.target.value)}
          />
          <div className="small text-body-secondary">{f.hint}</div>
        </CCol>
      ))}
    </CRow>
  )
}

export default RemoteSystemSettingsSection
