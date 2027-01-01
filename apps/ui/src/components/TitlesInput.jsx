import React from 'react'
import { CFormInput } from '@coreui/react'
import { LANGUAGES, t } from 'src/i18n'

/**
 * A title in the interface's languages (migration 112): a field per language, empty - the base title
 * (`base`, shown as its placeholder). The Dashboard shows the viewer's language's.
 */
const TitlesInput = ({ value, base, onChange }) => (
  <div className="d-grid gap-1" style={{ gridTemplateColumns: 'auto 1fr', alignItems: 'center' }}>
    {LANGUAGES.map(({ code, name }) => (
      <React.Fragment key={code}>
        <span className="small text-body-secondary text-uppercase" title={name}>
          {code}
        </span>
        <CFormInput
          size="sm"
          value={value?.[code] ?? ''}
          placeholder={base}
          maxLength={120}
          aria-label={`${t('Title')} - ${name}`}
          onChange={(e) => onChange({ ...(value ?? {}), [code]: e.target.value })}
        />
      </React.Fragment>
    ))}
  </div>
)

export default TitlesInput
