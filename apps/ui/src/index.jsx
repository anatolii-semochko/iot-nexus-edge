import React from 'react'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'
import './i18n'
import './chunkReload'

import './builtinDeviceTypes'
import './pluginDeviceTypes'
import './builtinProcessTypes'
import './pluginProcessTypes'
import './builtinDashboardComponents'
import App from './App'
import store from './store'
import AppErrorBoundary from './components/AppErrorBoundary'

createRoot(document.getElementById('root')).render(
  <AppErrorBoundary>
    <Provider store={store}>
      <App />
    </Provider>
  </AppErrorBoundary>,
)
