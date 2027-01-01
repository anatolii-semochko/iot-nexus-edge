import React, { useEffect, useState } from 'react'
import { CAlert, CBadge, CButton } from '@coreui/react'
import { request } from 'src/api/client'
import { useCan } from 'src/access'
import { useProcessLiveState } from 'src/api/useLiveProcess'
import { formatSmartDateTime } from 'src/utils/format'
import { packageT } from 'src/i18n'
// the package's words (its own locales/, then the core's)
const t = packageT('remote-system')

// A remote system (docs/LINK.md): its connection, its objects by the last report, and its key - made here, shown once,
// set at the other side (LINK_URL, LINK_TOKEN there).

const COLORS = { ok: 'success', warning: 'warning', error: 'danger' }

const RemoteSystemPanel = ({ process }) => {
  const can = useCan()
  const m = useProcessLiveState(process.id).metrics ?? process.metrics ?? {}
  const [status, setStatus] = useState(null)
  const [token, setToken] = useState(null)
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    let cancelled = false
    request(`/fleet/systems/${process.id}`)
      .then((s) => !cancelled && setStatus(s))
      .catch((err) => !cancelled && setError(err.message))
    return () => {
      cancelled = true
    }
  }, [process.id, token, m.receivedAt])

  const makeKey = () => {
    setAsking(false)
    request(`/fleet/systems/${process.id}/key`, { method: 'POST' })
      .then((r) => setToken(r.token))
      .catch((err) => setError(err.message))
  }
  const hasKey = Boolean(status?.keyCreatedAt)

  return (
    <div className="pt-1 pb-3 px-2 d-flex flex-column gap-3">
      {error && <CAlert color="danger">{error}</CAlert>}
      <div className="d-flex flex-wrap align-items-center gap-3">
        <CBadge color={m.receivedAt ? (m.online ? 'success' : 'secondary') : 'info'}>
          {m.receivedAt
            ? m.online
              ? t('Connected')
              : t('No connection')
            : t('Waits for its first report')}
        </CBadge>
        {m.receivedAt && (
          <span className="text-body-secondary">
            {t('Last report')}: {formatSmartDateTime(m.receivedAt)}
          </span>
        )}
        {m.waitingChanges > 0 && (
          <span>{t('Changes on their way: {{n}}', { n: m.waitingChanges })}</span>
        )}
      </div>
      {(m.objects ?? []).map((o) => (
        <div key={o.key} className="d-flex align-items-center gap-2">
          <CBadge color={COLORS[o.state] ?? 'secondary'} shape="rounded-pill">
            &nbsp;
          </CBadge>
          <span className="fw-semibold">{o.name}</span>
        </div>
      ))}
      {token ? (
        <CAlert color="info" className="mb-0">
          <div className="fw-semibold">{t('The key - copy it now, it is not shown again')}</div>
          <code className="d-block my-2" style={{ overflowWrap: 'anywhere' }}>
            {token}
          </code>
          <div className="small">
            {t('At the other system set in its .env:')} <code>LINK_URL</code> -{' '}
            {`${window.location.origin}/api/link/v1/report`}, <code>LINK_TOKEN</code> -{' '}
            {t('this key')}, <code>LINK_USER</code> -{' '}
            {t('the account there whose rights the changes from here use')}
          </div>
        </CAlert>
      ) : (
        can('processes.config', { process: process.id }) && (
          <div className="d-flex align-items-center gap-2">
            {asking ? (
              <>
                <span>{t('The present key stops working at once. Make a new one?')}</span>
                <CButton size="sm" color="danger" onClick={makeKey}>
                  {t('Make a new key')}
                </CButton>
                <CButton
                  size="sm"
                  color="secondary"
                  variant="ghost"
                  onClick={() => setAsking(false)}
                >
                  {t('Cancel')}
                </CButton>
              </>
            ) : (
              <CButton
                size="sm"
                color="primary"
                variant={hasKey ? 'outline' : undefined}
                onClick={() => (hasKey ? setAsking(true) : makeKey())}
              >
                {hasKey ? t('Make a new key') : t('Make the key')}
              </CButton>
            )}
          </div>
        )
      )}
    </div>
  )
}

export default RemoteSystemPanel
