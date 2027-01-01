// CORE Library process-kind UI registration (AGENTS.md section 82): the panel and the settings of a remote system.
import { processTypeRegistry } from 'src/processTypeRegistry'
import RemoteSystemPanel from './RemoteSystemPanel'
import RemoteSystemSettingsSection from './RemoteSystemSettingsSection'

processTypeRegistry.registerPanel('remote-system', RemoteSystemPanel)
processTypeRegistry.registerSettingsSection('remote-system', RemoteSystemSettingsSection, '*')
