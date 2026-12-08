import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Header } from '../src/components/Header'
import { LanguageProvider } from '../src/i18n/LanguageProvider'
import { ThemeProvider } from '../src/theme/ThemeProvider'

describe('Header unified controls', () => {
  it('does not expose the removed dashboard-version switch', () => {
    render(
      <ThemeProvider>
        <LanguageProvider>
          <Header isConnected isLoading={false} lastUpdated={null} onRefresh={vi.fn()} />
        </LanguageProvider>
      </ThemeProvider>,
    )

    expect(screen.queryByRole('button', { name: 'الانتقال إلى الواجهة الثانية' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'تحديث الآن' })).toBeInTheDocument()
  })
  it('renders the approved sidebar with active navigation and memo search', () => {
    const onNavigate = vi.fn()
    render(<ThemeProvider><LanguageProvider><Header sidebar activeView="memos" onNavigate={onNavigate}/></LanguageProvider></ThemeProvider>)
    expect(screen.getByRole('navigation', {name:'التنقل الرئيسي'})).toBeInTheDocument()
    expect(screen.getByRole('button', {name:'سجل المذكرات',exact:true})).toHaveAttribute('aria-current','page')
    fireEvent.click(screen.getByRole('button', {name:'الرئيسية',exact:true}))
    expect(onNavigate).toHaveBeenCalledWith('dashboard')
    expect(screen.getByRole('search')).toBeInTheDocument()
    expect(screen.getByRole('button',{name:'تنفيذ البحث السريع'})).toBeDisabled()
  })
})
