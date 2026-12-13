import React, { useEffect, useMemo, useState } from 'react'
import { CAlert, CBadge, CButton, CButtonGroup, CSpinner, CTable } from '@coreui/react'
import { api } from '../../api/client'
import { t } from 'src/i18n'

/**
 * Logs -> Visits (the user, 2026-12-01 - the demo's administrator sees who looked at it; users.manage only): each
 * guest's visit - when and how long, the browser's own facts (the browser and the system, the language, the time
 * zone, the screen, where it came from, the first address; no IP address), the pages it opened in order and its
 * conversations with the AI Assistant. From api `GET /visits` (guest_visits - kept GUEST_VISITS_RETENTION_DAYS).
 */
const PERIODS = [1, 7, 30, 90]

const when = (iso) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })
const minutes = (a, b) => {
  const m = Math.max(0, (new Date(b) - new Date(a)) / 60000)
  return m < 1 ? '< 1 min' : `${Math.round(m)} min`
}

/** The browser and the system from the user agent - the common ones by name, else the raw string's start. */
export function browserOf(ua = '') {
  const browser =
    (/Edg\//.test(ua) && 'Edge') ||
    (/OPR\//.test(ua) && 'Opera') ||
    (/Firefox\//.test(ua) && 'Firefox') ||
    (/Chrome\//.test(ua) && 'Chrome') ||
    (/Safari\//.test(ua) && 'Safari') ||
    (/bot|crawl|spider/i.test(ua) && 'Bot') ||
    ''
  const os =
    (/Android/.test(ua) && 'Android') ||
    (/iPhone|iPad/.test(ua) && 'iOS') ||
    (/Windows/.test(ua) && 'Windows') ||
    (/Mac OS X/.test(ua) && 'macOS') ||
    (/Linux/.test(ua) && 'Linux') ||
    ''
  const mobile = /Mobile|Android|iPhone/.test(ua)
  return { browser: browser || ua.slice(0, 30), os, mobile }
}

const Visit = ({ v }) => {
  const [open, setOpen] = useState(false)
  const c = v.client ?? {}
  const b = browserOf(c.userAgent)
  return (
    <>
      <tr
        role="button"
        onClick={() => setOpen((x) => !x)}
        className={open ? 'table-active' : undefined}
      >
        <td className="text-nowrap">{when(v.started_at)}</td>
        <td className="text-nowrap">{minutes(v.started_at, v.last_at)}</td>
        <td className="text-end">{v.pages}</td>
        <td>
          {b.browser}
          {b.os && ` / ${b.os}`}
          {b.mobile && (
            <CBadge color="secondary" className="ms-1">
              {t('phone')}
            </CBadge>
          )}
        </td>
        <td className="text-nowrap">{c.language ?? '-'}</td>
        <td className="text-nowrap">{c.timeZone ?? '-'}</td>
        <td className="text-truncate" style={{ maxWidth: 240 }} title={c.referrer}>
          {c.referrer ? c.referrer.replace(/^https?:\/\//, '') : '-'}
        </td>
        <td className="text-end">{v.conversations.length || '-'}</td>
      </tr>
      {open && (
        <tr>
          <td colSpan={8} className="small">
            <div className="d-flex flex-wrap gap-4">
              <div>
                <div className="fw-semibold mb-1">{t('Pages')}</div>
                <ol className="mb-0 ps-3">
                  {v.page_list.map((p, k) => (
                    <li key={k}>
                      <span className="text-body-secondary me-2">
                        {new Date(p.at).toLocaleTimeString()}
                      </span>
                      <code>{p.path}</code>
                    </li>
                  ))}
                </ol>
              </div>
              <div>
                <div className="fw-semibold mb-1">{t('Browser')}</div>
                <div className="text-body-secondary" style={{ maxWidth: 420 }}>
                  {c.userAgent ?? '-'}
                </div>
                <div className="mt-1">
                  {t('Screen')}: {c.screen ?? '-'}; {t('Languages')}:{' '}
                  {(c.languages ?? []).join(', ') || '-'}
                </div>
                <div>
                  {t('First address')}: <code>{c.entry ?? '-'}</code>
                </div>
              </div>
              {v.conversations.length > 0 && (
                <div>
                  <div className="fw-semibold mb-1">{t('AI conversations')}</div>
                  <ul className="mb-0 ps-3">
                    {v.conversations.map((x) => (
                      <li key={x.id}>
                        {x.title || t('(untitled)')}{' '}
                        <span className="text-body-secondary">
                          - {x.messages} {t('messages')}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <div className="text-body-secondary mt-1">{t('Read them in the AI tab')}</div>
                </div>
              )}
            </div>
          </td>
        </tr>
      )}
    </>
  )
}

const VisitsTab = () => {
  const [days, setDays] = useState(7)
  // the visits loaded and the period they are for - another period shows the spinner till its own come
  const [loaded, setLoaded] = useState({ days: null, rows: null })
  const rows = loaded.days === days ? loaded.rows : null
  const [error, setError] = useState(null)
  useEffect(() => {
    let off = false
    api
      .listVisits(days)
      .then((r) => !off && setLoaded({ days, rows: r }))
      .catch((e) => !off && setError(e.message))
    return () => {
      off = true
    }
  }, [days])
  const totals = useMemo(
    () =>
      rows && {
        visits: rows.length,
        pages: rows.reduce((a, v) => a + v.pages, 0),
        ai: rows.filter((v) => v.conversations.length).length,
      },
    [rows],
  )
  return (
    <div>
      <div className="d-flex flex-wrap align-items-center gap-3 mb-3">
        <CButtonGroup size="sm" role="group">
          {PERIODS.map((d) => (
            <CButton
              key={d}
              color="secondary"
              variant={d === days ? undefined : 'outline'}
              onClick={() => setDays(d)}
            >
              {d === 1 ? t('Today') : `${d} ${t('days')}`}
            </CButton>
          ))}
        </CButtonGroup>
        {totals && (
          <span className="text-body-secondary small">
            {t('Visits')}: {totals.visits} · {t('Pages')}: {totals.pages} · {t('With the AI')}:{' '}
            {totals.ai}
          </span>
        )}
      </div>
      {error && <CAlert color="danger">{error}</CAlert>}
      {!rows && !error && <CSpinner size="sm" />}
      {rows && rows.length === 0 && (
        <div className="text-body-secondary">{t('No guest visits in this period.')}</div>
      )}
      {rows && rows.length > 0 && (
        <CTable small hover responsive>
          <thead>
            <tr>
              <th>{t('Started')}</th>
              <th>{t('Duration')}</th>
              <th className="text-end">{t('Pages')}</th>
              <th>{t('Browser')}</th>
              <th>{t('Language')}</th>
              <th>{t('Time zone')}</th>
              <th>{t('Came from')}</th>
              <th className="text-end">AI</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((v) => (
              <Visit key={v.id} v={v} />
            ))}
          </tbody>
        </CTable>
      )}
    </div>
  )
}

export default VisitsTab
