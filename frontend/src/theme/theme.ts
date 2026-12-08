export type ThemeId = 'light' | 'dark'
export interface ThemeOption {
  id: ThemeId
  labelKey: string
}
export const THEME_STORAGE_KEY = 'memo-dashboard-theme'
export const DEFAULT_THEME: ThemeId = 'light'
export const THEME_OPTIONS: ThemeOption[] = [
  { id: 'light', labelKey: 'theme.light' },
  { id: 'dark', labelKey: 'theme.dark' },
]
export function isDarkTheme(id: ThemeId): boolean {
  return id === 'dark'
}
export function loadSavedTheme(): ThemeId {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY)
    // Migrate previously supported palettes to the closest retained mode.
    if (raw === 'dark' || raw === 'violet' || raw === 'amber') return 'dark'
    if (raw === 'system' && typeof window !== 'undefined' && window.matchMedia)
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  } catch {
    // ignore storage failures
  }
  return DEFAULT_THEME
}
export function saveTheme(id: ThemeId): void {
  try { localStorage.setItem(THEME_STORAGE_KEY, id) } catch {
    // ignore storage failures
  }
}
export function nextTheme(current: ThemeId): ThemeId {
  return current === 'light' ? 'dark' : 'light'
}
