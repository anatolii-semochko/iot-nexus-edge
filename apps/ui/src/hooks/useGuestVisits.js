import { useEffect } from 'react'
import { useSelector } from 'react-redux'
import { useLocation } from 'react-router-dom'
import { api } from '../api/client'

// A guest's pages reported for the administrator's Logs -> Visits (2026-12-01, the user): each page the guest
// opens (its address in the app - the dashboard's card, a popup's zone), the browser's own facts once with the
// first one (the language, the time zone, the screen, the browser, where it came from) - no IP address, nothing
// for a signed-in person. A failed report is dropped (the visit is not the guest's business).
let reportedClient = false

const clientFacts = () => ({
  userAgent: navigator.userAgent,
  language: navigator.language,
  languages: navigator.languages ? [...navigator.languages] : undefined,
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  screen: `${window.screen.width}x${window.screen.height}`,
  referrer: document.referrer || undefined,
  entry: window.location.href.replace(window.location.origin, ''),
})

export function useGuestVisits() {
  const guest = useSelector((state) => state.guest)
  const { pathname, search } = useLocation()
  useEffect(() => {
    if (!guest) return
    const client = reportedClient ? undefined : clientFacts()
    reportedClient = true
    api.reportVisitPage(`${pathname}${search}`, client).catch(() => {})
  }, [guest, pathname, search])
}
