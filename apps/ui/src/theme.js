// The theme (2026-12-01, the user): the person's own choice is remembered (THEME_CHOSEN_KEY - written only by the
// theme menus) and wins; without it - the stack's default (appEnv.js DEFAULT_THEME). CoreUI's useColorModes keeps
// the theme in force in its own key and writes it on every start, so its key alone cannot tell a choice from the
// system's preference. index.html applies the same before the first paint (no flash of the other theme).
export const THEME_KEY = 'coreui-free-react-admin-template-theme'
export const THEME_CHOSEN_KEY = 'nexusedge.theme.chosen'
const MODES = ['auto', 'light', 'dark']

/** The person's own choice, or null. */
export const chosenTheme = () => {
  try {
    const v = window.localStorage.getItem(THEME_CHOSEN_KEY)
    return MODES.includes(v) ? v : null
  } catch {
    return null
  }
}

/** A theme menu's choice: applied and remembered. */
export const chooseTheme = (setColorMode, mode) => {
  setColorMode(mode)
  try {
    window.localStorage.setItem(THEME_CHOSEN_KEY, mode)
  } catch {
    // storage off - the choice lasts while the page is open
  }
}
