import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ThemeProvider, useTheme } from '../src/theme/ThemeProvider'
import { useChartTheme } from '../src/hooks/useChartTheme'
import { THEME_OPTIONS, THEME_STORAGE_KEY, loadSavedTheme } from '../src/theme/theme'

function Probe() {
  const { theme, setMode, cycleMode } = useTheme()
  const colors = useChartTheme()
  return <>
    <output aria-label="resolved theme">{theme}</output>
    <output aria-label="chart primary">{colors.primary}</output>
    <button onClick={() => setMode('light')}>light</button>
    <button onClick={() => setMode('dark')}>dark</button>
    <button onClick={cycleMode}>cycle</button>
  </>
}

let style: HTMLStyleElement
let previous: string | null
let previousTheme: string | undefined
let previousDark: boolean
beforeEach(() => {
  previous = localStorage.getItem(THEME_STORAGE_KEY)
  previousTheme = document.documentElement.dataset.theme
  previousDark = document.documentElement.classList.contains('dark')
  style = document.createElement('style')
  style.textContent = ':root[data-theme=light]{--primary:#5b654a}:root[data-theme=dark]{--primary:#a6bd85}'
  document.head.appendChild(style)
})
afterEach(() => {
  cleanup()
  style.remove()
  if (previous === null) localStorage.removeItem(THEME_STORAGE_KEY)
  else localStorage.setItem(THEME_STORAGE_KEY, previous)
  if (previousTheme === undefined) delete document.documentElement.dataset.theme
  else document.documentElement.dataset.theme = previousTheme
  document.documentElement.classList.toggle('dark', previousDark)
})

describe('selected palette and chart synchronization', () => {
  it('reads the saved dark palette on mount and updates chart colors when the user switches modes', async () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'dark')
    render(<ThemeProvider><Probe /></ThemeProvider>)
    await waitFor(() => expect(screen.getByLabelText('chart primary')).toHaveTextContent('#a6bd85'))
    expect(document.documentElement).toHaveClass('dark')
    fireEvent.click(screen.getByRole('button', { name: 'light' }))
    await waitFor(() => expect(screen.getByLabelText('chart primary')).toHaveTextContent('#5b654a'))
    expect(document.documentElement).not.toHaveClass('dark')
    expect(document.documentElement.dataset.theme).toBe('light')
    fireEvent.click(screen.getByRole('button', { name: 'dark' }))
    await waitFor(() => expect(screen.getByLabelText('chart primary')).toHaveTextContent('#a6bd85'))
    expect(document.documentElement).toHaveClass('dark')
  })
  it.each([['ocean','light'],['violet','dark'],['amber','dark'],['unknown','light']] as const)('migrates stored %s to %s',(old,expected)=>{
    localStorage.setItem(THEME_STORAGE_KEY,old)
    render(<ThemeProvider><Probe/></ThemeProvider>)
    expect(screen.getByLabelText('resolved theme')).toHaveTextContent(expected)
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe(expected)
    expect(document.documentElement.dataset.theme).toBe(expected)
    expect(document.documentElement.classList.contains('dark')).toBe(expected==='dark')
  })
  it.each([true,false])('migrates system preference once (%s)',dark=>{
    const original=Object.getOwnPropertyDescriptor(window,'matchMedia')
    Object.defineProperty(window,'matchMedia',{configurable:true,value:vi.fn(()=>({matches:dark}))})
    try {
      localStorage.setItem(THEME_STORAGE_KEY,'system')
      expect(loadSavedTheme()).toBe(dark?'dark':'light')
      render(<ThemeProvider><Probe/></ThemeProvider>)
      expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe(dark?'dark':'light')
    } finally {
      if(original)Object.defineProperty(window,'matchMedia',original)
      else Reflect.deleteProperty(window,'matchMedia')
    }
  })
  it('cycles only between the two retained palettes',()=>{
    expect(THEME_OPTIONS.map(o=>o.id)).toEqual(['light','dark'])
    localStorage.setItem(THEME_STORAGE_KEY,'light')
    render(<ThemeProvider><Probe/></ThemeProvider>)
    const toggle=screen.getByRole('button',{name:'cycle'})
    for(const expected of ['dark','light','dark','light']){
      fireEvent.click(toggle)
      expect(screen.getByLabelText('resolved theme')).toHaveTextContent(expected)
      expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe(expected)
    }
  })
})
