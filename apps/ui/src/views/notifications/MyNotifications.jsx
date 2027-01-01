import React, { useEffect, useState } from 'react'
import { CAlert, CButton, CFormCheck, CFormInput, CFormSelect, CSpinner } from '@coreui/react'
import { api } from '../../api/client'
import SearchChecklist from '../../components/SearchChecklist'
import Switch from '../../components/Switch'
import { t } from 'src/i18n'

// What one person is told (api notify/rules.ts PersonSettings): where - email, Telegram; about what - problems only or
// attention too, every object or some; when - how long a problem has to last, the quiet hours, the day's summary.
// The rest of the form shows once it is on.

const HOLD = [0, 1, 5, 15, 30, 60]
const QUIET = { from: '22:00', to: '07:00', errorsToo: false }
const SUMMARY_AT = '08:00'
// the Telegram link is open for so long (api notify/telegram.ts CODE_MIN); asked meanwhile whether the chat came
const WAIT_MS = 3000

const Row = ({ title, children }) => (
  <div className="row mx-0 py-3 border-bottom">
    <div className="col-md-3 px-0 fw-semibold mb-2 mb-md-0">{title}</div>
    <div className="col-md-9 px-0 d-flex flex-column gap-2">{children}</div>
  </div>
)

const Time = ({ value, onChange, label, disabled }) => (
  <CFormInput
    type="time"
    required
    value={value}
    disabled={disabled}
    onChange={(e) => e.target.value && onChange(e.target.value)}
    aria-label={label}
    style={{ width: '8rem' }}
  />
)

const MyNotifications = () => {
  const [data, setData] = useState(null)
  const [draft, setDraft] = useState(null)
  const [error, setError] = useState(null)
  const [note, setNote] = useState(null)
  const [busy, setBusy] = useState(false)
  const [waiting, setWaiting] = useState(null) // the Telegram link while it is not used yet

  const load = () =>
    api.getMyNotifications().then((d) => {
      setData(d)
      setDraft((now) => now ?? d.settings)
      return d
    })
  useEffect(() => {
    load().catch((err) => setError(err.message))
  }, [])
  useEffect(() => {
    if (!waiting) return undefined
    const timer = setInterval(
      () =>
        load()
          .then((d) => d.telegram && setWaiting(null))
          .catch(() => {}),
      WAIT_MS,
    )
    return () => clearInterval(timer)
  }, [waiting])

  if (!data) return error ? <CAlert color="danger">{error}</CAlert> : <CSpinner size="sm" />
  const { channels, canSave } = data
  const set = (changes) => (setDraft({ ...draft, ...changes }), setNote(null))
  const changed = JSON.stringify(draft) !== JSON.stringify(data.settings)
  const run = async (job) => {
    setBusy(true)
    setError(null)
    setNote(null)
    try {
      await job()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }
  const save = () =>
    run(async () => {
      await api.updateMyNotifications(draft)
      await load()
      setNote(t('Saved'))
    })
  const test = () =>
    run(async () => {
      const { results } = await api.testMyNotifications()
      const bad = results.filter((r) => !r.ok)
      if (results.length === 0) setError(t('There is nowhere to send yet.'))
      else if (bad.length > 0) setError(bad.map((r) => `${r.name}: ${r.error}`).join('; '))
      else setNote(t('Sent: {{where}}', { where: results.map((r) => r.name).join(', ') }))
    })
  const connect = () => run(async () => setWaiting((await api.linkTelegram()).url))
  const disconnect = () =>
    run(async () => {
      await api.unlinkTelegram()
      await load()
    })

  const nowhere =
    draft.enabled &&
    !(draft.email && channels.email && data.email) &&
    !(draft.telegram && channels.telegramSet && data.telegram)

  return (
    <div style={{ maxWidth: '60rem' }}>
      {!canSave && (
        <CAlert color="info">{t('This is how it looks. Sign in to set up your own.')}</CAlert>
      )}
      {!data.sending && (
        <CAlert color="info">
          {t(
            'Nothing is sent out of this system: the messages are only made and listed in Service.',
          )}
        </CAlert>
      )}
      {error && <CAlert color="danger">{error}</CAlert>}
      <div className="d-flex align-items-center gap-3 pb-3 border-bottom">
        <Switch
          checked={draft.enabled}
          disabled={!canSave}
          onChange={(enabled) => set({ enabled })}
          ariaLabel={t('Tell me about problems')}
        />
        <span className="fs-5 fw-semibold">{t('Tell me about problems')}</span>
      </div>

      {(draft.enabled || !canSave) && (
        <fieldset disabled={!canSave}>
          <Row title={t('Where')}>
            <div className="d-flex flex-wrap align-items-center gap-2">
              <CFormCheck
                id="notify-email"
                label={t('Email')}
                checked={draft.email}
                onChange={(e) => set({ email: e.target.checked })}
              />
              <span className="text-body-secondary">
                {!channels.email
                  ? t('the administrator has not set up the mail server yet')
                  : (data.email ?? t('add your address in the Profile'))}
              </span>
            </div>
            <div className="d-flex flex-wrap align-items-center gap-2">
              <CFormCheck
                id="notify-telegram"
                label="Telegram"
                checked={draft.telegram}
                onChange={(e) => set({ telegram: e.target.checked })}
              />
              {!channels.telegramSet ? (
                <span className="text-body-secondary">
                  {t('the administrator has not connected the bot yet')}
                </span>
              ) : data.telegram ? (
                <>
                  <span className="text-body-secondary">{data.telegram}</span>
                  <CButton size="sm" color="secondary" variant="ghost" onClick={disconnect}>
                    {t('Disconnect')}
                  </CButton>
                </>
              ) : waiting ? (
                <>
                  <a
                    className="btn btn-sm btn-primary"
                    href={waiting}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {t('Open Telegram')}
                  </a>
                  <span className="text-body-secondary">
                    {t('press Start there - this page sees it by itself')}
                  </span>
                </>
              ) : (
                draft.telegram && (
                  <CButton
                    size="sm"
                    color="primary"
                    variant="outline"
                    onClick={connect}
                    disabled={busy || !channels.telegram}
                  >
                    {t('Connect')}
                  </CButton>
                )
              )}
            </div>
            {nowhere && canSave && (
              <div className="text-warning">{t('There is nowhere to send yet.')}</div>
            )}
          </Row>

          <Row title={t('About what')}>
            <CFormCheck
              type="radio"
              name="notify-level"
              id="notify-level-error"
              label={t('Problems only')}
              checked={draft.level === 'error'}
              onChange={() => set({ level: 'error' })}
            />
            <CFormCheck
              type="radio"
              name="notify-level"
              id="notify-level-warning"
              label={t('Problems and what needs attention')}
              checked={draft.level === 'warning'}
              onChange={() => set({ level: 'warning' })}
            />
            <CFormCheck
              id="notify-over"
              className="mt-2"
              label={t('Also when a problem is over')}
              checked={draft.over}
              onChange={(e) => set({ over: e.target.checked })}
            />
          </Row>

          <Row title={t('Which objects')}>
            <CFormCheck
              type="radio"
              name="notify-objects"
              id="notify-objects-all"
              label={t('All I can see, the new ones too')}
              checked={draft.objects === null}
              onChange={() => set({ objects: null })}
            />
            <CFormCheck
              type="radio"
              name="notify-objects"
              id="notify-objects-some"
              label={t('Only the chosen ones')}
              checked={draft.objects !== null}
              onChange={() => set({ objects: [] })}
            />
            {draft.objects !== null && (
              <SearchChecklist
                id="notify-object"
                items={data.objects.map((o) => ({ key: o.key, label: o.name, detail: o.place }))}
                selected={draft.objects}
                onToggle={(key) =>
                  set({
                    objects: draft.objects.includes(key)
                      ? draft.objects.filter((k) => k !== key)
                      : [...draft.objects, key],
                  })
                }
              />
            )}
          </Row>

          <Row title={t('When')}>
            <div className="d-flex flex-wrap align-items-center gap-2">
              <label htmlFor="notify-hold">{t('If a problem lasts longer than')}</label>
              <CFormSelect
                id="notify-hold"
                value={draft.holdMin}
                onChange={(e) => set({ holdMin: Number(e.target.value) })}
                style={{ width: 'auto' }}
              >
                {[...new Set([...HOLD, draft.holdMin])]
                  .sort((a, b) => a - b)
                  .map((n) => (
                    <option key={n} value={n}>
                      {n === 0 ? t('at once') : t('{{n}} min', { n })}
                    </option>
                  ))}
              </CFormSelect>
            </div>
            <div className="d-flex flex-wrap align-items-center gap-2">
              <CFormCheck
                id="notify-quiet"
                label={draft.quiet ? t('Be quiet from') : t('Quiet hours')}
                checked={draft.quiet !== null}
                onChange={(e) => set({ quiet: e.target.checked ? QUIET : null })}
              />
              {draft.quiet && (
                <>
                  <Time
                    value={draft.quiet.from}
                    onChange={(from) => set({ quiet: { ...draft.quiet, from } })}
                    label={t('Be quiet from')}
                  />
                  <span>{t('to')}</span>
                  <Time
                    value={draft.quiet.to}
                    onChange={(to) => set({ quiet: { ...draft.quiet, to } })}
                    label={t('Quiet until')}
                  />
                </>
              )}
            </div>
            {draft.quiet && (
              <CFormCheck
                id="notify-quiet-errors"
                className="ms-4"
                label={t('but wake me for a problem')}
                checked={draft.quiet.errorsToo}
                onChange={(e) => set({ quiet: { ...draft.quiet, errorsToo: e.target.checked } })}
              />
            )}
            <div className="d-flex flex-wrap align-items-center gap-2">
              <CFormCheck
                id="notify-summary"
                label={draft.digestAt ? t("The day's summary at") : t("The day's summary")}
                checked={draft.digestAt !== null}
                onChange={(e) => set({ digestAt: e.target.checked ? SUMMARY_AT : null })}
              />
              {draft.digestAt && (
                <Time
                  value={draft.digestAt}
                  onChange={(digestAt) => set({ digestAt })}
                  label={t("The day's summary at")}
                />
              )}
            </div>
            {draft.digestAt && (
              <div className="small text-body-secondary ms-4">
                {t('Open problems, the works for today and what is going to be a problem.')}
              </div>
            )}
            {(draft.quiet || draft.digestAt) && (
              <div className="small text-body-secondary">
                {t("The system's time now: {{time}}", { time: data.systemTime })}
              </div>
            )}
          </Row>
        </fieldset>
      )}

      {canSave && (
        <div className="d-flex flex-wrap align-items-center gap-2 pt-3">
          <CButton color="primary" onClick={save} disabled={busy || !changed}>
            {t('Save')}
          </CButton>
          {data.settings.enabled && data.sending && (
            <CButton color="secondary" variant="outline" onClick={test} disabled={busy || changed}>
              {t('Send me a test')}
            </CButton>
          )}
          {note && <span className="text-success">{note}</span>}
        </div>
      )}
    </div>
  )
}

export default MyNotifications
