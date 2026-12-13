import React from 'react'
import { t } from 'src/i18n'
import { api } from 'src/api/client'

// The whole interface's error boundary (2026-12-13: a phone's Chrome translated the demo by itself, React lost the
// nodes it had drawn and the page went blank - React 18 unmounts everything on an error nobody catches). What broke
// is reported to the API (POST /client-errors -> api_errors) and the page says so, with a reload, instead of an empty
// screen. A page's code that failed to load is chunkReload.js's (it reloads once by itself).

// Google Translate rewrote the page (it marks <html> with these classes) - the likely cause, said in the report
const translated = () =>
  document.documentElement.classList.contains('translated-ltr') ||
  document.documentElement.classList.contains('translated-rtl')

export default class AppErrorBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  componentDidCatch(error, info) {
    try {
      api
        .reportClientError({
          message: String(error?.message ?? error),
          stack: error?.stack,
          componentStack: info?.componentStack,
          url: window.location.href,
          userAgent: navigator.userAgent,
          language: document.documentElement.lang,
          translated: translated(),
        })
        .catch(() => {})
    } catch {
      // the report is best effort - the page still shows what happened
    }
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <div
        role="alert"
        style={{
          minHeight: '100vh',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 16,
          padding: 24,
          textAlign: 'center',
        }}
      >
        <h1 style={{ fontSize: '1.4rem', margin: 0 }}>{t('Something went wrong on this page')}</h1>
        <p style={{ margin: 0, maxWidth: 480, opacity: 0.8 }}>
          {translated()
            ? t(
                'The browser translated the page and the interface lost its place. Turn the translation off for this site - the interface has its own languages.',
              )
            : t('The error has been reported. Loading the page again usually helps.')}
        </p>
        <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
          {t('Reload the page')}
        </button>
      </div>
    )
  }
}
