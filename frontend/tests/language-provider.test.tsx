import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider, useLanguage } from '../src/i18n/LanguageProvider'
import { LANGUAGE_STORAGE_KEY, SPRING_LANGUAGE_STORAGE_KEY, setCurrentLanguage, t } from '../src/i18n'
import { setCurrentLocale } from '../src/services/format'

function Probe() {
  const {language,direction,setLanguage}=useLanguage()
  return <><p data-testid="state" dir={direction}>{language}: {t('legacy.sections.summary')}</p>
    <button onClick={()=>setLanguage('en')}>English</button>
    <button onClick={()=>setLanguage('ar')}>Arabic</button></>
}
afterEach(()=>{
  cleanup()
  localStorage.removeItem(LANGUAGE_STORAGE_KEY)
  localStorage.removeItem(SPRING_LANGUAGE_STORAGE_KEY)
  vi.unstubAllEnvs()
  setCurrentLanguage('ar')
  setCurrentLocale('ar-SY-u-nu-latn')
  document.documentElement.lang='ar'
  document.documentElement.dir='rtl'
})
describe('stable analytics language',()=>{
  it('ignores stale legacy English preference in Spring and initializes Arabic before render',()=>{
    vi.stubEnv('VITE_MEMO_BACKEND','spring')
    localStorage.setItem(LANGUAGE_STORAGE_KEY,'en')
    setCurrentLanguage('en')
    render(<LanguageProvider><Probe/></LanguageProvider>)
    expect(screen.getByTestId('state')).toHaveTextContent('ar: ملخص')
    expect(screen.getByTestId('state')).toHaveAttribute('dir','rtl')
    expect(document.documentElement).toHaveAttribute('lang','ar')
    expect(document.documentElement).toHaveAttribute('translate','no')
    expect(localStorage.getItem(SPRING_LANGUAGE_STORAGE_KEY)).toBe('ar')
  })
  it('switches synchronously only on explicit selection and persists it across remounts',()=>{
    vi.stubEnv('VITE_MEMO_BACKEND','spring')
    const view=render(<LanguageProvider><Probe/></LanguageProvider>)
    fireEvent.click(screen.getByRole('button',{name:'English'}))
    expect(screen.getByTestId('state')).toHaveTextContent('en: Summary')
    expect(screen.getByTestId('state')).toHaveAttribute('dir','ltr')
    expect(document.documentElement).toHaveAttribute('lang','en')
    view.unmount()
    render(<LanguageProvider><Probe/></LanguageProvider>)
    expect(screen.getByTestId('state')).toHaveTextContent('en: Summary')
    fireEvent.click(screen.getByRole('button',{name:'Arabic'}))
    expect(screen.getByTestId('state')).toHaveTextContent('ar: ملخص')
    expect(localStorage.getItem(SPRING_LANGUAGE_STORAGE_KEY)).toBe('ar')
  })
  it('preserves the legacy explicit preference outside Spring',()=>{
    vi.stubEnv('VITE_MEMO_BACKEND','legacy')
    localStorage.setItem(LANGUAGE_STORAGE_KEY,'en')
    render(<LanguageProvider><Probe/></LanguageProvider>)
    expect(screen.getByTestId('state')).toHaveTextContent('en: Summary')
    expect(screen.getByTestId('state')).toHaveAttribute('dir','ltr')
  })
})
