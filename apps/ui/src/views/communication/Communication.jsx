import React from 'react'
import { useSearchParams } from 'react-router-dom'
import { CCard, CCardBody, CCardHeader, CTab, CTabList, CTabs } from '@coreui/react'
import { helpFor } from 'src/components/help/Help'
import PageTitle from '../../components/PageTitle'
import { usePersistedState } from '../../hooks/usePersistedState'
import BusesTab from './BusesTab'
import FramesTab from './FramesTab'
import InterfacesTab from './InterfacesTab'
import LiveEvents from '../logs/LiveEvents'
import { t as tr } from 'src/i18n'

// Communication (2026-12-17, the Modbus plan's stage 1e): how the installation
// talks - the physical buses (CAN, Modbus: traffic, errors, the devices on
// each link) and the platform's own event bus (the former Live Events page).
// The path the data takes reads left to right: a link on a bus -> the frames
// on it (the live frame monitor) -> an event on the event bus -> what a system
// outside reads and writes (Interfaces - the interface-service's adapters). `?tab=` opens a tab (the old /live-events link lands on Events).
const TABS = [
  { key: 'buses', label: () => tr('Buses') },
  { key: 'frames', label: () => tr('Frames') },
  { key: 'events', label: () => tr('Events') },
  { key: 'interfaces', label: () => tr('Interfaces') },
]

const PERSISTED_DEFAULTS = { activeTab: TABS[0].key }

const Communication = () => {
  const [params, setParams] = useSearchParams()
  const [pageState, setPageState] = usePersistedState(
    'rasbora.communicationPage',
    PERSISTED_DEFAULTS,
  )
  const requested = params.get('tab')
  const activeTab = TABS.some((t) => t.key === requested)
    ? requested
    : TABS.some((t) => t.key === pageState.activeTab)
      ? pageState.activeTab
      : TABS[0].key
  const setActiveTab = (key) => {
    setPageState({ activeTab: key })
    if (requested) setParams({}, { replace: true })
  }

  return (
    <CCard className="mb-4">
      <CCardHeader>
        <PageTitle title={tr('Communication')} />
      </CCardHeader>
      <CCardBody>
        <CTabs activeItemKey={activeTab} onChange={setActiveTab}>
          <CTabList variant="tabs" className="mb-3" {...helpFor('communication.tabs')}>
            {TABS.map((tab) => (
              <CTab key={tab.key} itemKey={tab.key}>
                {tab.label()}
              </CTab>
            ))}
          </CTabList>
        </CTabs>
        {activeTab === 'buses' && <BusesTab />}
        {activeTab === 'frames' && <FramesTab />}
        {activeTab === 'events' && <LiveEvents />}
        {activeTab === 'interfaces' && <InterfacesTab />}
      </CCardBody>
    </CCard>
  )
}

export default Communication
