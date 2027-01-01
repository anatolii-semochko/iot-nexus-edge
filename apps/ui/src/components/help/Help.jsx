import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocation } from 'react-router-dom'
import { t } from 'src/i18n'

/**
 * The help (the user, 2027-01-01: it must not load the pages): nothing of it is seen but one quiet "?" - in the header when
 * the page has help, and in a large popup's title. It opens a small card; while the card is open, everything that has an
 * explanation carries a dot and a click on it explains it instead of doing it. The card closed - the page as before.
 *
 * - a page: PAGE_TOPICS by its address; a page whose content varies (the Dashboard): `usePageHelp(topic)`; a popup: `<HelpButton topic="aquarium" />` by its title;
 * - a thing: `{...helpFor('park.values')}` on its element, `helpFor(topic, false)` - explained, with no dot (the same thing
 *   repeated in a list: the dot on the first one only);
 * - a text on its own: `<HelpText topic="message:flow_unreachable" none={...} />` - `none` when there is no such topic.
 * The texts - sections of the guide marked with the topic (src/guide.js), one source, in every language, with no internet.
 */

const HelpCard = React.lazy(() => import('./HelpCard'))
const LazyText = React.lazy(() => import('./HelpCard').then((m) => ({ default: m.TopicText })))

// the pages' topics by their address's first part
const PAGE_TOPICS = {
  'ai-assistant': 'page.ai',
  nodes: 'page.nodes',
  devices: 'page.devices',
  simulator: 'page.simulator',
  library: 'page.library',
  processes: 'page.processes',
  communication: 'page.communication',
  logs: 'page.logs',
  notifications: 'page.notifications',
  users: 'page.users',
  service: 'page.service',
}

const HelpContext = createContext({
  root: null,
  open: () => {},
  close: () => {},
  setPage: () => {},
  page: null,
})

export const helpFor = (topic, dot = true) => ({
  'data-help': topic,
  ...(dot ? { 'data-help-dot': '' } : {}),
})

/** The open page's help - its "?" in the header while mounted. */
export const usePageHelp = (topic) => {
  const { setPage, close } = useContext(HelpContext)
  useEffect(() => {
    if (!topic) return undefined
    setPage(topic)
    return () => {
      setPage(null)
      close(topic)
    }
  }, [topic, setPage, close])
}

/** The same as a part of a page - where a hook can't stand. */
export const PageHelp = ({ topic }) => {
  usePageHelp(topic)
  return null
}

/** The quiet "?"; closes its card when it goes (a popup closed). */
export const HelpButton = ({ topic, className = '' }) => {
  const { root, open, close } = useContext(HelpContext)
  useEffect(() => () => close(topic), [topic, close])
  const active = root === topic
  return (
    <button
      type="button"
      className={`help-button${active ? ' is-active' : ''} ${className}`}
      title={t('Help')}
      aria-label={t('Help')}
      aria-pressed={active}
      onClick={() => (active ? close(topic) : open(topic))}
    >
      ?
    </button>
  )
}

export const HeaderHelp = () => {
  const { page: own } = useContext(HelpContext)
  const { pathname } = useLocation()
  const page = own ?? PAGE_TOPICS[pathname.split('/')[1]]
  return page ? (
    <li className="nav-item d-flex align-items-center py-1 mx-2">
      <HelpButton topic={page} className="wem-icon" />
    </li>
  ) : null
}

export const HelpText = ({ topic, none = null }) => (
  <React.Suspense fallback={null}>
    <LazyText topic={topic} none={none} />
  </React.Suspense>
)

export const HelpProvider = ({ children }) => {
  const [page, setPage] = useState(null)
  // {root, topic, side, path} - the card: where it was opened from, what it explains, on which side it stands, on which page
  const [opened, setCard] = useState(null)
  const { pathname } = useLocation()
  // another page - closed
  const card = opened?.path === pathname ? opened : null

  const open = useCallback(
    (root) => setCard({ root, topic: root, side: 'right', path: pathname }),
    [pathname],
  )
  // `root` - only the card opened there
  const close = useCallback((root) => setCard((c) => (root && c?.root !== root ? c : null)), [])

  const on = card !== null
  useEffect(() => {
    if (!on) return undefined
    document.body.classList.add('help-on')
    const pick = (e) => {
      if (e.target.closest?.('.help-card, .help-button')) return
      const el = e.target.closest?.('[data-help]')
      if (!el) return
      e.preventDefault()
      e.stopPropagation()
      const box = el.getBoundingClientRect()
      // never over what it explains
      const side = box.left + box.width / 2 > window.innerWidth * 0.55 ? 'left' : 'right'
      setCard((c) => c && { ...c, topic: el.dataset.help, side })
    }
    const key = (e) => {
      if (e.key !== 'Escape') return
      // the popup under it stays
      e.stopPropagation()
      setCard(null)
    }
    document.addEventListener('click', pick, true)
    window.addEventListener('keydown', key, true)
    return () => {
      document.body.classList.remove('help-on')
      document.removeEventListener('click', pick, true)
      window.removeEventListener('keydown', key, true)
    }
  }, [on])
  const root = card?.root ?? null
  const value = useMemo(() => ({ page, setPage, root, open, close }), [page, root, open, close])
  return (
    <HelpContext.Provider value={value}>
      {children}
      {card &&
        createPortal(
          <React.Suspense fallback={null}>
            <HelpCard
              root={card.root}
              topic={card.topic}
              side={card.side}
              onTopic={(topic) => setCard((c) => c && { ...c, topic })}
              onClose={() => setCard(null)}
            />
          </React.Suspense>,
          document.body,
        )}
    </HelpContext.Provider>
  )
}
