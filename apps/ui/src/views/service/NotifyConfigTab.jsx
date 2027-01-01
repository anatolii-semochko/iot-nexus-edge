import React, { useEffect, useState } from 'react'
import {
  CAlert,
  CBadge,
  CButton,
  CFormCheck,
  CFormInput,
  CFormLabel,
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
import { api } from '../../api/client'
import SearchChecklist from '../../components/SearchChecklist'
import { formatSmartDateTime } from '../../utils/format'
import { t } from 'src/i18n'

// Service -> Config -> Notifications (docs/NOTIFICATIONS.md): how this system sends - the mail server, the Telegram bot,
// webhooks; what the messages are signed with and where their link leads; who is told when nobody takes a problem; what was
// sent. What each person is told - their own Notifications page.

const TYPES = {
  email: {
    title: t('Mail server'),
    about: t('Email to the people of this system, by their address in the Profile.'),
    secret: t('Password'),
    settings: { host: '', port: 465, security: 'tls', user: '', from: '' },
    name: 'Rasbora',
  },
  telegram: {
    title: t('Telegram bot'),
    about: t(
      'Each person connects their own Telegram. Create the bot with @BotFather, it gives the token.',
    ),
    secret: t('Token'),
    settings: {},
    name: 'Telegram',
  },
  webhook: {
    title: t('Webhook'),
    about: t('Each problem as JSON to another system: a dispatcher, a messenger, an SMS service.'),
    secret: t('Signing key'),
    settings: { url: '', level: 'error', holdMin: 1 },
    name: '',
  },
}
// the port follows the security, until the person sets another
const PORTS = { tls: 465, starttls: 587, none: 25 }

const Field = ({ label, hint, children }) => (
  <div>
    <CFormLabel className="mb-1">{label}</CFormLabel>
    {children}
    {hint && <div className="small text-body-secondary mt-1">{hint}</div>}
  </div>
)

const ChannelModal = ({ channel, secretsAvailable, onClose, onSaved }) => {
  const type = TYPES[channel.type]
  const [form, setForm] = useState({
    name: channel.name ?? type.name,
    secret: '',
    settings: { ...type.settings, ...channel.settings },
  })
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const s = form.settings
  const set = (changes) => setForm({ ...form, settings: { ...s, ...changes } })
  const text = (key, props = {}) => (
    <CFormInput value={s[key] ?? ''} onChange={(e) => set({ [key]: e.target.value })} {...props} />
  )
  const save = async (e) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const body = {
      name: form.name,
      settings: s,
      // the stored one stays when nothing is typed
      ...(form.secret ? { secret: form.secret } : {}),
    }
    try {
      await (channel.id
        ? api.updateNotifyChannel(channel.id, body)
        : api.createNotifyChannel({ type: channel.type, ...body }))
      onSaved()
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }
  return (
    <CModal visible onClose={onClose} alignment="center">
      <CModalHeader>
        <CModalTitle>{type.title}</CModalTitle>
      </CModalHeader>
      <form onSubmit={save}>
        <CModalBody className="d-flex flex-column gap-3">
          <div className="text-body-secondary">{type.about}</div>
          {error && <CAlert color="danger">{error}</CAlert>}
          {channel.type === 'email' && (
            <>
              <Field label={t('Server')}>{text('host', { placeholder: 'smtp.example.com' })}</Field>
              <div className="d-flex gap-3">
                <div className="flex-fill">
                  <Field label={t('Protection')}>
                    <CFormSelect
                      value={s.security}
                      onChange={(e) =>
                        set({
                          security: e.target.value,
                          ...(s.port === PORTS[s.security] ? { port: PORTS[e.target.value] } : {}),
                        })
                      }
                    >
                      <option value="tls">TLS</option>
                      <option value="starttls">STARTTLS</option>
                      <option value="none">{t('none')}</option>
                    </CFormSelect>
                  </Field>
                </div>
                <div style={{ width: '7rem' }}>
                  <Field label={t('Port')}>
                    <CFormInput
                      type="number"
                      min={1}
                      max={65535}
                      value={s.port}
                      onChange={(e) => set({ port: Number(e.target.value) })}
                    />
                  </Field>
                </div>
              </div>
              <Field label={t('User name')} hint={t('Empty - the server asks for none.')}>
                {text('user', { autoComplete: 'off' })}
              </Field>
            </>
          )}
          {channel.type === 'webhook' && (
            <Field label={t('Address')}>
              {text('url', { type: 'url', placeholder: 'https://example.com/hook' })}
            </Field>
          )}
          <Field
            label={type.secret}
            hint={
              channel.type === 'webhook'
                ? t('Optional: each request is signed with it, so the other side knows it is you.')
                : null
            }
          >
            <CFormInput
              type="password"
              autoComplete="new-password"
              disabled={!secretsAvailable}
              value={form.secret}
              placeholder={channel.hasSecret ? t('Set - leave empty to keep it') : t('Not set')}
              onChange={(e) => setForm({ ...form, secret: e.target.value })}
            />
          </Field>
          {!secretsAvailable && (
            <div className="text-warning">
              {t('AI_SECRETS_KEY is not set in .env - it can not be stored.')}
            </div>
          )}
          {channel.type === 'email' && (
            <Field label={t('Sender')}>
              <div className="d-flex gap-2">
                <CFormInput
                  value={form.name}
                  aria-label={t('Name')}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
                {text('from', {
                  type: 'email',
                  placeholder: 'rasbora@example.com',
                  'aria-label': t('Address'),
                })}
              </div>
            </Field>
          )}
          {channel.type === 'webhook' && (
            <>
              <Field label={t('Name')}>
                <CFormInput
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </Field>
              <div className="d-flex gap-3">
                <div className="flex-fill">
                  <Field label={t('About what')}>
                    <CFormSelect value={s.level} onChange={(e) => set({ level: e.target.value })}>
                      <option value="error">{t('Problems only')}</option>
                      <option value="warning">{t('Problems and what needs attention')}</option>
                    </CFormSelect>
                  </Field>
                </div>
                <div style={{ width: '9rem' }}>
                  <Field label={t('Lasts longer, min')}>
                    <CFormInput
                      type="number"
                      min={0}
                      max={1440}
                      value={s.holdMin}
                      onChange={(e) => set({ holdMin: Number(e.target.value) })}
                    />
                  </Field>
                </div>
              </div>
            </>
          )}
        </CModalBody>
        <CModalFooter>
          <CButton color="secondary" variant="ghost" onClick={onClose}>
            {t('Cancel')}
          </CButton>
          <CButton type="submit" color="primary" disabled={busy}>
            {t('Save')}
          </CButton>
        </CModalFooter>
      </form>
    </CModal>
  )
}

const describe = (c) =>
  c.type === 'email'
    ? `${c.settings.from} · ${c.settings.host}:${c.settings.port}`
    : c.type === 'telegram'
      ? c.settings.username
        ? `@${c.settings.username}`
        : null
      : c.settings.url

const Channel = ({ type, c, sending, onEdit, onChanged, onError }) => {
  const [result, setResult] = useState(null)
  const [busy, setBusy] = useState(false)
  const [removing, setRemoving] = useState(false)
  const run = (job) => {
    setBusy(true)
    setResult(null)
    return job()
      .catch((err) => onError(err.message))
      .finally(() => setBusy(false))
  }
  return (
    <div className="d-flex flex-wrap align-items-center gap-3 py-3 border-bottom">
      <div style={{ flex: '1 1 18rem', minWidth: 0 }}>
        <div className="fw-semibold">
          {c?.type === 'webhook' ? c.name : TYPES[type].title}
          {c && !c.enabled && (
            <CBadge color="secondary" className="ms-2">
              {t('off')}
            </CBadge>
          )}
        </div>
        <div className="small text-body-secondary text-break">
          {c ? describe(c) : TYPES[type].about}
        </div>
        {result && (
          <div className={`small ${result.ok ? 'text-success' : 'text-danger'}`}>
            {result.ok ? t('The test is sent.') : result.error}
          </div>
        )}
      </div>
      {!c ? (
        <CButton color="primary" variant="outline" onClick={onEdit}>
          {type === 'webhook' ? t('Add') : t('Set up')}
        </CButton>
      ) : removing ? (
        <div className="d-flex align-items-center gap-2">
          <span>{t('Remove it with its settings?')}</span>
          <CButton
            size="sm"
            color="danger"
            disabled={busy}
            onClick={() => run(() => api.deleteNotifyChannel(c.id).then(onChanged))}
          >
            {t('Remove')}
          </CButton>
          <CButton size="sm" color="secondary" variant="ghost" onClick={() => setRemoving(false)}>
            {t('Cancel')}
          </CButton>
        </div>
      ) : (
        <div className="d-flex flex-wrap gap-2">
          {sending && c.enabled && (
            <CButton
              size="sm"
              color="secondary"
              variant="outline"
              disabled={busy}
              onClick={() =>
                run(() => api.testNotifyChannel(c.id).then((r) => setResult(r.results[0])))
              }
            >
              {busy ? <CSpinner size="sm" /> : t('Test')}
            </CButton>
          )}
          <CButton size="sm" color="secondary" variant="outline" onClick={onEdit}>
            {t('Change')}
          </CButton>
          <CButton
            size="sm"
            color="secondary"
            variant="outline"
            disabled={busy}
            onClick={() =>
              run(() => api.updateNotifyChannel(c.id, { enabled: !c.enabled }).then(onChanged))
            }
          >
            {c.enabled ? t('Turn off') : t('Turn on')}
          </CButton>
          <CButton size="sm" color="danger" variant="ghost" onClick={() => setRemoving(true)}>
            {t('Remove')}
          </CButton>
        </div>
      )}
    </div>
  )
}

const SystemForm = ({ data, onSaved }) => {
  const [form, setForm] = useState(data.settings)
  const [error, setError] = useState(null)
  const [saved, setSaved] = useState(false)
  const set = (changes) => (setForm({ ...form, ...changes }), setSaved(false))
  const save = () =>
    api
      .updateNotifySettings(form)
      .then(() => (setError(null), setSaved(true), onSaved()))
      .catch((err) => setError(err.message))
  const { escalate } = form
  // the address this page is open at - what the person most likely means
  const here = window.location.origin
  return (
    <div className="d-flex flex-column gap-3 py-3" style={{ maxWidth: '44rem' }}>
      {error && <CAlert color="danger">{error}</CAlert>}
      <Field label={t('What the messages are signed with')}>
        <CFormInput value={form.name} onChange={(e) => set({ name: e.target.value })} />
      </Field>
      <Field
        label={t("This system's address")}
        hint={t('The link in the messages leads here. Empty - the messages have no link.')}
      >
        <div className="d-flex gap-2">
          <CFormInput
            type="url"
            value={form.publicUrl ?? ''}
            placeholder={here}
            onChange={(e) => set({ publicUrl: e.target.value || null })}
          />
          {!form.publicUrl && (
            <CButton
              color="secondary"
              variant="outline"
              className="text-nowrap"
              onClick={() => set({ publicUrl: here })}
            >
              {t('This one')}
            </CButton>
          )}
        </div>
      </Field>
      <div>
        <div className="d-flex flex-wrap align-items-center gap-2">
          <CFormCheck
            id="notify-escalate"
            label={t('If nobody takes a problem in')}
            checked={escalate !== null}
            onChange={(e) => set({ escalate: e.target.checked ? { afterMin: 30, to: [] } : null })}
          />
          {escalate && (
            <>
              <CFormInput
                type="number"
                min={1}
                max={1440}
                style={{ width: '6rem' }}
                aria-label={t('Minutes')}
                value={escalate.afterMin}
                onChange={(e) =>
                  set({ escalate: { ...escalate, afterMin: Number(e.target.value) } })
                }
              />
              <span>{t('min, tell also')}</span>
            </>
          )}
        </div>
        {escalate && (
          <div className="mt-2">
            <SearchChecklist
              id="notify-backup"
              items={data.people.map((p) => ({
                key: p.id,
                label: p.name,
                detail: p.email || p.telegram ? null : t('no address yet'),
              }))}
              selected={escalate.to}
              onToggle={(id) =>
                set({
                  escalate: {
                    ...escalate,
                    to: escalate.to.includes(id)
                      ? escalate.to.filter((x) => x !== id)
                      : [...escalate.to, id],
                  },
                })
              }
            />
            <div className="small text-body-secondary mt-1">
              {t('At any hour, and only about the objects each of them may see.')}
            </div>
          </div>
        )}
      </div>
      <div className="d-flex align-items-center gap-2">
        <CButton
          color="primary"
          onClick={save}
          disabled={JSON.stringify(form) === JSON.stringify(data.settings)}
        >
          {t('Save')}
        </CButton>
        {saved && <span className="text-success">{t('Saved')}</span>}
      </div>
    </div>
  )
}

const STATUS = {
  sent: ['success', t('sent')],
  waiting: ['warning', t('waiting')],
  failed: ['danger', t('not sent')],
  held: ['secondary', t('held')],
}

const Deliveries = ({ items }) =>
  items.length === 0 ? (
    <div className="text-body-secondary py-3">{t('Nothing was sent yet.')}</div>
  ) : (
    <div className="table-responsive">
      <CTable small align="middle">
        <CTableHead>
          <CTableRow>
            <CTableHeaderCell>{t('Time')}</CTableHeaderCell>
            <CTableHeaderCell>{t('Recipient')}</CTableHeaderCell>
            <CTableHeaderCell>{t('Message')}</CTableHeaderCell>
            <CTableHeaderCell>{t('State')}</CTableHeaderCell>
          </CTableRow>
        </CTableHead>
        <CTableBody>
          {items.map((d) => (
            <CTableRow key={d.id}>
              <CTableDataCell className="text-nowrap">
                {formatSmartDateTime(d.createdAt)}
              </CTableDataCell>
              <CTableDataCell className="text-nowrap">
                {d.person ?? d.channel ?? '-'}
                {d.person && (
                  <div className="small text-body-secondary">
                    {d.type === 'email' ? t('Email') : 'Telegram'}
                  </div>
                )}
              </CTableDataCell>
              <CTableDataCell style={{ minWidth: '16rem' }}>{d.subject}</CTableDataCell>
              <CTableDataCell>
                <CBadge color={STATUS[d.status][0]}>{STATUS[d.status][1]}</CBadge>
                {d.error && <div className="small text-body-secondary">{d.error}</div>}
                {d.nextAt && d.attempts > 0 && (
                  <div className="small text-body-secondary">
                    {t('again at {{time}}', { time: formatSmartDateTime(d.nextAt) })}
                  </div>
                )}
              </CTableDataCell>
            </CTableRow>
          ))}
        </CTableBody>
      </CTable>
    </div>
  )

const NotifyConfigTab = () => {
  const [data, setData] = useState(null)
  const [deliveries, setDeliveries] = useState(null)
  const [error, setError] = useState(null)
  const [edited, setEdited] = useState(null)
  const load = () =>
    Promise.all([api.getNotifyChannels(), api.listNotifyDeliveries()])
      .then(([d, list]) => (setData(d), setDeliveries(list.items), setError(null)))
      .catch((err) => setError(err.message))
  useEffect(() => {
    load()
  }, [])
  if (!data) return error ? <CAlert color="danger">{error}</CAlert> : <CSpinner size="sm" />
  const one = (type) => data.channels.find((c) => c.type === type)
  const row = (type, c) => (
    <Channel
      key={c?.id ?? type}
      type={type}
      c={c}
      sending={data.sending}
      onEdit={() => setEdited(c ?? { type })}
      onChanged={load}
      onError={setError}
    />
  )
  return (
    <div>
      {error && <CAlert color="danger">{error}</CAlert>}
      {!data.sending && (
        <CAlert color="info">
          {t(
            'Sending is off in this system (NOTIFY_SEND=off): the messages are made and listed below, nothing goes out.',
          )}
        </CAlert>
      )}
      <h5>{t('How to send')}</h5>
      {row('email', one('email'))}
      {row('telegram', one('telegram'))}
      {data.channels.filter((c) => c.type === 'webhook').map((c) => row('webhook', c))}
      {row('webhook')}
      <h5 className="mt-4">{t('For everyone')}</h5>
      <SystemForm data={data} onSaved={load} />
      <div className="d-flex align-items-center gap-2 mt-3 mb-2">
        <h5 className="mb-0">{t('What was sent')}</h5>
        <CButton size="sm" color="secondary" variant="ghost" onClick={load}>
          {t('Refresh')}
        </CButton>
      </div>
      <Deliveries items={deliveries ?? []} />
      {edited && (
        <ChannelModal
          channel={edited}
          secretsAvailable={data.secretsAvailable}
          onClose={() => setEdited(null)}
          onSaved={() => (setEdited(null), load())}
        />
      )}
    </div>
  )
}

export default NotifyConfigTab
