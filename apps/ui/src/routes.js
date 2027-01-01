/**
 * Application Routes Configuration
 *
 * Defines all protected routes in the application using React lazy loading
 * for code splitting and performance optimization.
 *
 * Each route object contains:
 * - path: URL path for the route
 * - name: Human-readable name for breadcrumbs
 * - element: Lazy-loaded React component
 * - exact: (optional) Requires exact path match
 *
 * @module routes
 */

import React from 'react'
import { Navigate } from 'react-router-dom'
import { t } from 'src/i18n'

const Dashboard = React.lazy(() => import('./views/dashboard/Dashboard'))
const AiAssistant = React.lazy(() => import('./views/ai/AiAssistant'))
const Docs = React.lazy(() => import('./views/docs/Docs'))

// Devices
const NodesList = React.lazy(() => import('./views/devices/NodesList'))
const DevicesList = React.lazy(() => import('./views/devices/DevicesList'))
const Simulator = React.lazy(() => import('./views/devices/Simulator'))

// Library
const LibraryBrowser = React.lazy(() => import('./views/library/LibraryBrowser'))

// Processes
const ProcessesList = React.lazy(() => import('./views/processes/ProcessesList'))

// Logs
const Communication = React.lazy(() => import('./views/communication/Communication'))
const LiveEventsRedirect = () =>
  React.createElement(Navigate, { to: '/communication?tab=events', replace: true })
const LogsList = React.lazy(() => import('./views/logs/LogsList'))

// Notifications
const Notifications = React.lazy(() => import('./views/notifications/Notifications'))

// Users
const UsersPage = React.lazy(() => import('./views/users/UsersPage'))

// Service
const Service = React.lazy(() => import('./views/service/Service'))

/**
 * Array of route configuration objects
 *
 * @type {Array<Object>}
 * @property {string} path - URL path pattern
 * @property {string} name - Display name for breadcrumbs and navigation
 * @property {React.LazyExoticComponent} element - Lazy-loaded component
 * @property {boolean} [exact] - Whether to match path exactly
 *
 * @example
 * // Route renders when URL matches '/dashboard'
 * { path: '/dashboard', name: 'Dashboard', element: Dashboard }
 *
 * @example
 * // Route with exact match required
 * { path: '/base', name: 'Base', element: Cards, exact: true }
 */
export const routes = [
  { path: '/', exact: true, name: t('Home') },
  { path: '/dashboard', name: t('Dashboard'), element: Dashboard },
  // a card of the Dashboard's tree (a folder or a component on the whole page)
  { path: '/dashboard/:cardId', name: t('Dashboard'), element: Dashboard },
  // the AI Assistant's messenger (2026-10-17)
  { path: '/ai-assistant', name: t('AI Assistant'), element: AiAssistant, bleed: true },
  // a conversation opened by link (a scheduled run's warning, the calendar)
  {
    path: '/ai-assistant/:conversationId',
    name: t('AI Assistant'),
    element: AiAssistant,
    bleed: true,
  },
  { path: '/docs', name: t('Docs'), element: Docs },
  { path: '/docs/*', name: t('Docs'), element: Docs },
  { path: '/nodes', name: t('Nodes'), element: NodesList },
  { path: '/devices', name: t('Devices'), element: DevicesList, exact: true },
  { path: '/simulator', name: t('Simulator'), element: Simulator },
  { path: '/library', name: t('Library'), element: LibraryBrowser },
  { path: '/processes', name: t('Processes'), element: ProcessesList },
  { path: '/communication', name: t('Communication'), element: Communication },
  // the former Live Events page - now Communication's Events tab
  { path: '/live-events', name: t('Communication'), element: LiveEventsRedirect },
  { path: '/logs', name: t('Logs'), element: LogsList },
  { path: '/notifications', name: t('Notifications'), element: Notifications },
  { path: '/users', name: t('Users'), element: UsersPage },
  { path: '/service', name: t('Service'), element: Service },
]

export default routes
