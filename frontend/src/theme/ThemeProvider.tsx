import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from 'react'
import {
  isDarkTheme,
  loadSavedTheme,
  saveTheme,
  nextTheme,
  type ThemeId,
} from './theme'

interface ThemeContextValue {
  mode: ThemeId
  theme: ThemeId
  setMode: (mode: ThemeId) => void
  cycleMode: () => void
}

const ThemeContext = createContext<ThemeContextValue | null>(null)

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeId>(loadSavedTheme)
  // Set the document palette before passive effects (including Chart.js color reads).
  useLayoutEffect(() => {
    saveTheme(mode)
    document.documentElement.dataset.theme = mode
    document.documentElement.classList.toggle('dark', isDarkTheme(mode))
  }, [mode])

  const setMode = useCallback((next: ThemeId) => {
    setModeState(next)
  }, [])

  const cycleMode = useCallback(() => {
    setModeState((current) => nextTheme(current))
  }, [])

  const value = useMemo(
    () => ({ mode, theme: mode, setMode, cycleMode }),
    [mode, setMode, cycleMode],
  )

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext)
  if (!context) throw new Error('useTheme must be used within ThemeProvider')
  return context
}