/**
 * AppHeader Component
 *
 * Main application header with theme switcher and user menu.
 * Features include:
 * - Sidebar toggle button
 * - Theme switcher (light/dark/auto)
 * - User dropdown menu
 * - Breadcrumb navigation
 * - Sticky positioning with scroll shadow effect
 *
 * @component
 * @example
 * return (
 *   <AppHeader />
 * )
 */

import { useHideSimulation } from '../presentation'
import React, { useEffect, useRef } from 'react'
import { useSelector, useDispatch } from 'react-redux'
import { useMenu } from './useMenu'
import { Link } from 'react-router-dom'
import BrandMark from './BrandMark'
import { HOME_HOST, homeUrl } from '../homeSite'
import { PROJECT_NAME } from '../projectName'
import { THEME_KEY, chooseTheme } from '../theme'
import { MESSAGES_PAGE, pageShown } from '../access'
import {
  CBadge,
  CContainer,
  CDropdown,
  CDropdownItem,
  CDropdownMenu,
  CDropdownToggle,
  CHeader,
  CHeaderNav,
  CHeaderToggler,
  useColorModes,
} from '@coreui/react'
import CIcon from '@coreui/icons-react'
import { cilContrast, cilMoon, cilSun } from '@coreui/icons'

import { useAnyNodeSimulated } from '../api/useLiveNode'
import { SIMULATION_BADGE } from '../appEnv'
import { AppHeaderDropdown } from './header/index'
import NotificationCenter from './header/NotificationCenter'
import SystemTickIndicator from './header/SystemTickIndicator'
import { HeaderHelp } from './help/Help'
import LanguageSelector from './header/LanguageSelector'
import { useTranslation } from 'react-i18next'

/**
 * AppHeader functional component
 *
 * Manages header UI including:
 * - Redux integration for sidebar state
 * - Theme management with CoreUI useColorModes hook
 * - Scroll-based shadow effect
 * - Responsive navigation
 *
 * @returns {React.ReactElement} Header component with navigation and controls
 */
const AppHeader = ({ bleed = false, scroller = null }) => {
  const headerRef = useRef()
  const { colorMode, setColorMode } = useColorModes(THEME_KEY)
  const { t, i18n } = useTranslation()

  const dispatch = useDispatch()
  const sidebarShow = useSelector((state) => state.sidebarShow)
  const anyNodeSimulated = useAnyNodeSimulated()
  const hideSimulation = useHideSimulation()
  // no menu (only the Dashboard) - no menu button; the messages - when the role shows them
  const { hidden: noMenu } = useMenu()
  const showMessages = pageShown(
    useSelector((state) => state.access),
    MESSAGES_PAGE,
  )

  // the shadow once the content under it is scrolled (DefaultLayout's scrolling area) - written only
  // when it changes
  useEffect(() => {
    if (!scroller) return undefined
    let shadow = null
    const handleScroll = () => {
      const next = scroller.scrollTop > 0
      if (next === shadow || !headerRef.current) return
      shadow = next
      headerRef.current.classList.toggle('shadow-sm', next)
    }
    handleScroll()
    scroller.addEventListener('scroll', handleScroll, { passive: true })
    return () => scroller.removeEventListener('scroll', handleScroll)
  }, [scroller])

  return (
    <CHeader className="p-0 flex-shrink-0" ref={headerRef}>
      <CContainer className="border-bottom px-2 px-sm-3 px-md-4 app-header-row" fluid>
        {noMenu &&
          // no menu - the brand (else in the sidebar)
          // the project's website when it has one (homeSite.js), else the app's start
          (HOME_HOST ? (
            <a
              href={homeUrl(i18n.resolvedLanguage)}
              title={HOME_HOST}
              className="d-flex align-items-center text-decoration-none text-body fw-semibold"
            >
              <BrandMark size={28} className="me-2" />
              {PROJECT_NAME}
            </a>
          ) : (
            <Link
              to="/"
              className="d-flex align-items-center text-decoration-none text-body fw-semibold"
            >
              <BrandMark size={28} className="me-2" />
              {PROJECT_NAME}
            </Link>
          ))}
        {!noMenu && (
          <CHeaderToggler
            onClick={() => dispatch({ type: 'set', sidebarShow: !sidebarShow })}
            className="app-header-toggler"
          >
            {/* three whole-pixel bars, not the 512-unit icon scaled to 20 px - its lines fell on fractions
                of a pixel and shimmered and jumped while the page scrolled (the user's screencast 2026-11-09) */}
            <span className="app-burger" aria-hidden="true">
              <span />
              <span />
              <span />
            </span>
          </CHeaderToggler>
        )}
        <CHeaderNav className="ms-auto">
          {anyNodeSimulated && !hideSimulation && SIMULATION_BADGE !== 'hide' && (
            // a phone - left out (the pulse instead; 2026-11-07)
            <li className="nav-item d-none d-sm-flex align-items-center py-1 me-1 me-sm-3">
              {/* hide / show / blink - the stack's SIMULATION_BADGE (appEnv.js); by default it blinks only
                  in production, where a node left in simulation is a problem worth attention. */}
              <CBadge
                color="primary"
                className={`${SIMULATION_BADGE === 'blink' ? 'wem-blink-ring ' : ''}rounded-pill px-3 py-2 me-2`}
                role="status"
                title={t('At least one node is in simulation mode')}
              >
                {t('Simulation')}
              </CBadge>
            </li>
          )}
          <li className="nav-item d-flex align-items-center py-1 me-3">
            <SystemTickIndicator />
          </li>
          {showMessages && (
            <li className="nav-item d-flex align-items-center py-1">
              <NotificationCenter />
            </li>
          )}
          <HeaderHelp />
          <li className="nav-item py-1 d-none d-sm-block">
            <div className="vr h-100 mx-2 text-body text-opacity-75"></div>
          </li>
          <LanguageSelector />
          {/* a phone - in the user's menu (AppHeaderDropdown.jsx) */}
          <CDropdown variant="nav-item" placement="bottom-end" className="d-none d-sm-block">
            <CDropdownToggle caret={false}>
              {colorMode === 'dark' ? (
                <CIcon icon={cilMoon} size="lg" />
              ) : colorMode === 'auto' ? (
                <CIcon icon={cilContrast} size="lg" />
              ) : (
                <CIcon icon={cilSun} size="lg" />
              )}
            </CDropdownToggle>
            <CDropdownMenu>
              <CDropdownItem
                active={colorMode === 'light'}
                className="d-flex align-items-center"
                as="button"
                type="button"
                onClick={() => chooseTheme(setColorMode, 'light')}
              >
                <CIcon className="me-2" icon={cilSun} size="lg" /> {t('Light')}
              </CDropdownItem>
              <CDropdownItem
                active={colorMode === 'dark'}
                className="d-flex align-items-center"
                as="button"
                type="button"
                onClick={() => chooseTheme(setColorMode, 'dark')}
              >
                <CIcon className="me-2" icon={cilMoon} size="lg" /> {t('Dark')}
              </CDropdownItem>
              <CDropdownItem
                active={colorMode === 'auto'}
                className="d-flex align-items-center"
                as="button"
                type="button"
                onClick={() => chooseTheme(setColorMode, 'auto')}
              >
                <CIcon className="me-2" icon={cilContrast} size="lg" /> {t('Auto')}
              </CDropdownItem>
            </CDropdownMenu>
          </CDropdown>
          <li className="nav-item py-1 d-none d-sm-block">
            <div className="vr h-100 mx-2 text-body text-opacity-75"></div>
          </li>
          <AppHeaderDropdown />
        </CHeaderNav>
      </CContainer>
    </CHeader>
  )
}

export default AppHeader
