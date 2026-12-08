import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { setCurrentLocale } from '../services/format'
import {
  languageStorageKey,
  getCurrentLocale,
  setCurrentLanguage,
  loadSavedLanguage,
  type Language,
} from './index'

interface LanguageContextValue {
  language: Language
  direction: 'rtl' | 'ltr'
  setLanguage: (language: Language) => void
}

const LanguageContext = createContext<LanguageContextValue | null>(null)

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<Language>(() => {
    const initial = loadSavedLanguage()
    setCurrentLanguage(initial)
    setCurrentLocale(getCurrentLocale())
    return initial
  })
  const direction: LanguageContextValue['direction'] = language === 'ar' ? 'rtl' : 'ltr'

  useEffect(() => {
    document.documentElement.lang = language
    document.documentElement.dir = direction
    document.documentElement.translate = false
    try {
      localStorage.setItem(languageStorageKey(), language)
    } catch {
      // ignore storage failures
    }
  }, [language, direction])

  const setLanguage = useCallback((next: Language) => {
    // Translation helpers must see the new dictionary before children render.
    setCurrentLanguage(next)
    setCurrentLocale(getCurrentLocale())
    setLanguageState(next)
  }, [])

  const value = useMemo<LanguageContextValue>(
    () => ({ language, direction, setLanguage }),
    [language, direction, setLanguage],
  )

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>
}

export function useLanguage(): LanguageContextValue {
  const context = useContext(LanguageContext)
  if (!context) throw new Error('useLanguage must be used within LanguageProvider')
  return context
}

// 1.2.2: اتجاه آمن يعمل حتى خارج المزود (اختبارات/تضمينات) — يرجع dir الحاوية
// أو الوثيقة، ويفترض rtl (لغة الواجهة الافتراضية) عند غيابهما.
export function useDirection(): 'rtl' | 'ltr' {
  const context = useContext(LanguageContext)
  if (context) return context.direction
  if (typeof document !== 'undefined') {
    return document.documentElement.dir === 'ltr' ? 'ltr' : 'rtl'
  }
  return 'rtl'
}
