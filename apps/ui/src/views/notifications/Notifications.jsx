import React, { useEffect, useState } from 'react'
import { useSelector } from 'react-redux'
import { Link } from 'react-router-dom'
import { CAlert, CButton, CCard, CCardBody, CCardHeader, CFormInput, CSpinner } from '@coreui/react'
import { api } from '../../api/client'
import PageTitle from '../../components/PageTitle'
import ViewTabs, { useSavedTab } from '../../components/ViewTabs'
import { formatSmartDateTime } from '../../utils/format'
import MyNotifications from './MyNotifications'
import { t, messageText } from 'src/i18n'

// The notifications (docs/NOTIFICATIONS.md): the problems now and who is on them - where a message's link leads -, and the
// person's own settings: what they are told, where and when.

const RELOAD_MS = 15_000
// the search appears when the rows don't fit one look
const MANY = 8
const TABS = ['problems', 'mine']

const Problem = ({ p, me, onTake }) => (
  <div className="d-flex flex-wrap align-items-center gap-3 py-3 border-bottom">
    <span
      className={`rounded-circle flex-shrink-0 bg-${p.type === 'error' ? 'danger' : 'warning'}`}
      style={{ width: '0.8rem', height: '0.8rem' }}
      title={p.type === 'error' ? t('Problem') : t('Attention')}
    />
    <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
      <div>
        <b>{p.name}</b>
        {p.place && <span className="text-body-secondary"> · {p.place}</span>}
      </div>
      <div>{messageText(p)}</div>
      <div className="small text-body-secondary">
        {t('since {{time}}', { time: formatSmartDateTime(p.since) })}
      </div>
    </div>
    {p.taken ? (
      <div className="d-flex align-items-center gap-2">
        <span title={formatSmartDateTime(p.taken.at)}>
          {p.taken.userId === me
            ? t('You are on it')
            : t('{{name}} is on it', { name: p.taken.by ?? '-' })}
        </span>
        {p.taken.userId === me && (
          <CButton size="sm" color="secondary" variant="ghost" onClick={() => onTake(false)}>
            {t('Give back')}
          </CButton>
        )}
      </div>
    ) : (
      p.canTake && (
        <CButton color="primary" variant="outline" onClick={() => onTake(true)}>
          {t('I am on it')}
        </CButton>
      )
    )}
  </div>
)

const Problems = ({ problems, search, onChanged }) => {
  const me = useSelector((state) => state.user)?.id
  const [error, setError] = useState(null)
  const query = search.trim().toLowerCase()
  const shown = problems.filter(
    (p) => !query || `${p.name} ${p.place ?? ''} ${messageText(p)}`.toLowerCase().includes(query),
  )
  const take = (p, on) =>
    api
      .takeProblem(p.id, on)
      .then(() => setError(null))
      .catch((err) => setError(err.message))
      .then(onChanged)
  return (
    <>
      {error && <CAlert color="danger">{error}</CAlert>}
      {problems.length === 0 && <CAlert color="success">{t('No problems now.')}</CAlert>}
      {problems.length > 0 && shown.length === 0 && (
        <div className="text-body-secondary">{t('Nothing matches.')}</div>
      )}
      {shown.map((p) => (
        <Problem key={p.id} p={p} me={me} onTake={(on) => take(p, on)} />
      ))}
      <div className="small text-body-secondary mt-3">
        <Link to="/logs">{t('What was before - in the Logs')}</Link>
      </div>
    </>
  )
}

const order = (a, b) =>
  Number(Boolean(a.taken)) - Number(Boolean(b.taken)) ||
  a.type.localeCompare(b.type) ||
  b.since.localeCompare(a.since)

const Notifications = () => {
  const [tab, setTab] = useSavedTab('rasbora.notifications', TABS)
  const [problems, setProblems] = useState(null)
  const [error, setError] = useState(null)
  const [search, setSearch] = useState('')
  const [reload, setReload] = useState(0)
  useEffect(() => {
    let cancelled = false
    api
      .listProblems()
      .then((r) => !cancelled && (setProblems([...r.problems].sort(order)), setError(null)))
      .catch((err) => !cancelled && setError(err.message))
    const timer = setTimeout(() => setReload((n) => n + 1), RELOAD_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [reload])
  return (
    <CCard className="mb-4">
      <CCardHeader>
        <PageTitle title={t('Notifications')} />
      </CCardHeader>
      <CCardBody>
        <ViewTabs
          tabs={[
            { key: 'problems', label: t('Problems now'), count: problems?.length },
            { key: 'mine', label: t('What to tell me') },
          ]}
          tab={tab}
          onChange={setTab}
        >
          {tab === 'problems' && problems?.length > MANY && (
            <CFormInput
              size="sm"
              type="search"
              style={{ width: '14rem' }}
              placeholder={t('Search')}
              aria-label={t('Search')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          )}
        </ViewTabs>
        {tab === 'mine' ? (
          <MyNotifications />
        ) : (
          <>
            {error && <CAlert color="danger">{error}</CAlert>}
            {!problems && !error && <CSpinner size="sm" />}
            {problems && (
              <Problems
                problems={problems}
                search={problems.length > MANY ? search : ''}
                onChanged={() => setReload((n) => n + 1)}
              />
            )}
          </>
        )}
      </CCardBody>
    </CCard>
  )
}

export default Notifications
