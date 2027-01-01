import React from 'react'
import { CNav, CNavLink } from '@coreui/react'
import { helpFor } from './help/Help'
import { usePersistedState } from '../hooks/usePersistedState'

/**
 * A Dashboard component's tabs - the standard look of a component that has several views or filters (the
 * user, 2027-01-01: as the navigator's at the root). One row from the left: the component's title (plain
 * text, `hint` - what it is, on hover), the tabs, then its tools (`children` - a search, a settings button;
 * a button's word in `view-tabs-word` gives way to its icon when the row is short).
 * `tabs` - [{key, label, hint?, mark?, count?}] (`mark` - a node before the label, e.g. a status dot);
 * `tab` - the open one's key; `onChange(key)`. Narrow - the tabs wrap, the open one underlined.
 * `help` - the help's topic of the tabs (components/help).
 * The open tab is kept in the browser - useSavedTab, or the component's own usePersistedState.
 */
const ViewTabs = ({ title, hint, help, tabs, tab, onChange, children }) => (
  <div className="view-tabs-box mb-3">
    <div className="view-tabs">
      {title && (
        <div className="view-tabs-title" title={hint}>
          {title}
        </div>
      )}
      <CNav variant="tabs" role="tablist">
        {tabs.map((x, i) => (
          // a plain item: CNavItem gives no attributes on
          <li
            key={x.key}
            className="nav-item"
            role="presentation"
            {...(help ? helpFor(help, i === tabs.length - 1) : {})}
          >
            <CNavLink
              as="button"
              type="button"
              role="tab"
              active={x.key === tab}
              aria-selected={x.key === tab}
              title={x.hint}
              onClick={() => onChange(x.key)}
            >
              {x.mark}
              {x.label}
              {x.count !== undefined && <span className="view-tabs-count">{x.count}</span>}
            </CNavLink>
          </li>
        ))}
      </CNav>
      {children && <div className="view-tabs-tools">{children}</div>}
    </div>
  </div>
)

/** The open tab, kept in this browser under `storageKey`: [key, setKey]; one no longer there - the first. */
export const useSavedTab = (storageKey, keys) => {
  const [{ tab }, setState] = usePersistedState(storageKey, { tab: keys[0] })
  return [keys.includes(tab) ? tab : keys[0], (key) => setState({ tab: key })]
}

export default ViewTabs
