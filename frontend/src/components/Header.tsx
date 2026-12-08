import { useEffect, useState } from 'react'
import { formatTime } from '../services/format'
import { t, type Language } from '../i18n'
import { useLanguage } from '../i18n/LanguageProvider'
import { useTheme } from '../theme/ThemeProvider'
import { useAuth } from '../context/AuthContext'
import { ChangePasswordModal } from './common/ChangePasswordModal'
import { MemoEditorModal } from '../pages/memos/MemoEditorModal'
import SyrianLogo from '../assets/Syrian_logo_icon_gold.svg'

interface HeaderProps {
  sidebar?: boolean
  connectionUnknown?: boolean
  isConnected?: boolean
  isLoading?: boolean
  lastUpdated?: Date | null
  onRefresh?: () => void
  onEditConnection?: () => void
  onPrint?: () => void
  isDisplayMode?: boolean
  organizationName?: string | null
  subOrganizationName?: string | null
  activeView?: string
  onNavigate?: (view: string) => void
}

const navigationPaths: Record<string, string> = {
  "dashboard": "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  "memos": "M6 3h9l4 4v14H6z M14 3v5h5 M9 12h7 M9 16h7",
  "review": "M8 4h8v3H8z M7 5H5v16h14V5h-2 M9 13l2 2 4-5",
  "incomplete": "M12 3L2 21h20z M12 9v5 M12 17v1",
  "reports": "M4 20h16 M6 16V9h3v7 M11 16V4h3v12 M16 16V7h3v9",
  "master": "M3 6c0-5 18-5 18 0s-18 5-18 0 M3 6v6c0 5 18 5 18 0V6 M3 12v6c0 5 18 5 18 0v-6",
  "analytics": "M12 3v9h9 A9 9 0 1 1 12 3 M15 3a9 9 0 0 1 6 6h-6z",
  "admin": "M12 3v3 M12 18v3 M3 12h3 M18 12h3 M5 5l2 2 M17 17l2 2 M19 5l-2 2 M7 17l-2 2 M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10"
}

const buttonBase =
  'rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60'

export function Header({
  sidebar = false,
  connectionUnknown = false,
  isConnected = true,
  isLoading = false,
  lastUpdated = null,
  onRefresh,
  onEditConnection,
  onPrint,
  isDisplayMode = false,
  organizationName,
  subOrganizationName,
  activeView,
  onNavigate,
}: HeaderProps) {
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [quickSearch, setQuickSearch] = useState('')
  const { language, setLanguage } = useLanguage()
  const { mode, cycleMode } = useTheme()
  const { user, role, isAdmin, isReviewer, isDataEntry, logout } = useAuth()

  const [isPasswordModalOpen, setIsPasswordModalOpen] = useState(false)
  const [isNewMemoOpen, setIsNewMemoOpen] = useState(false)

  const mainOrganization = organizationName?.trim() || t('app.defaultOrganization')
  const subOrganization = subOrganizationName?.trim()

  useEffect(() => {
    const handleChange = () => setIsFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', handleChange)
    return () => document.removeEventListener('fullscreenchange', handleChange)
  }, [])

  const toggleFullscreen = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined)
    } else {
      void document.documentElement.requestFullscreen().catch(() => undefined)
    }
  }

  const toggleLanguage = () => {
    const next: Language = language === 'ar' ? 'en' : 'ar'
    setLanguage(next)
  }

  const currentViewKey = activeView || (typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('view') || 'dashboard' : 'dashboard')

  const handleNavClick = (viewId: string) => {
    if (onNavigate) {
      onNavigate(viewId)
      return
    }
    const params = new URLSearchParams(window.location.search)
    // Navigation to a normal application page must leave special presentation routes.
    for (const key of ['report', 'display', 'dashboardResetPreview', 'systemStatus', 'noteNumber']) params.delete(key)
    if (viewId === 'dashboard') {
      params.delete('view')
    } else {
      params.set('view', viewId)
    }
    const query = params.toString()
    window.location.href = `${window.location.pathname}${query ? `?${query}` : ''}`
  }

  const navItems = [
    { id: 'dashboard', label: 'الرئيسية', icon: '🏛️', visible: true },
    { id: 'memos', label: 'سجل المذكرات', icon: '📝', visible: true },
    { id: 'review', label: 'طابور التدقيق', icon: '🛡️', visible: isReviewer || isAdmin },
    { id: 'incomplete', label: 'مؤشرات غير مكتملة', icon: '⚠️', visible: isDataEntry || isReviewer || isAdmin },
    { id: 'reports', label: 'مركز التقارير', icon: '📑', visible: true },
    { id: 'master', label: 'البيانات الأساسية', icon: '🏢', visible: isAdmin || isReviewer },
    { id: 'analytics', label: 'التحليلات البيانية', icon: '📊', visible: import.meta.env.VITE_MEMO_BACKEND !== 'spring' || isAdmin },
    { id: 'admin', label: 'لوحة الإدارة', icon: '⚙️', visible: isAdmin },
  ]

  const getRoleArabicName = (r?: string | null) => {
    switch (r) {
      case 'ADMIN':
        return 'مدير النظام'
      case 'REVIEWER':
        return 'مدقق معتمد'
      case 'DATA_ENTRY':
        return 'مدخل بيانات'
      case 'VIEWER':
        return 'مشاهد ومطلع'
      default:
        return r || 'مستخدم'
    }
  }

  return (
    <header className={sidebar ? "olive-shell-header" : "app-surface border-b app-border shadow-sm sticky top-0 z-30 print:hidden"}>
      {/* Top Banner */}
      <div className={sidebar ? "olive-topbar" : "mx-auto flex max-w-[1800px] flex-wrap items-center justify-between gap-4 px-4 py-3"}>
        {!sidebar && <div className="flex min-w-0 items-center gap-3">
          <div className="shrink-0 h-11 w-11 flex items-center justify-center p-1 rounded-xl border border-amber-400/40 bg-gradient-to-br from-amber-500/15 via-amber-500/5 to-transparent shadow-sm">
            <img
              src={SyrianLogo}
              alt={t('app.officialLogoAlt')}
              className="h-full w-full object-contain"
              onError={(e) => { e.currentTarget.src = '/brand/Syrian_logo_icon_gold.svg'; }}
            />
          </div>
          <div className="min-w-0" dir={language === 'ar' ? 'rtl' : 'ltr'}>
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-bold app-text">{mainOrganization}</h1>
              <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300">
                Release 2.0.2
              </span>
            </div>
            {subOrganization && <p className="text-xs app-text-muted">{subOrganization}</p>}
            <p className="text-xs font-semibold text-blue-600 dark:text-blue-400">{t('app.title')}</p>
          </div>
        </div>}

        {sidebar && <form className="olive-quick-search" role="search" onSubmit={event => {
          event.preventDefault()
          const value = quickSearch.trim()
          if (value) window.location.assign(window.location.pathname + '?view=memos&noteNumber=' + encodeURIComponent(value))
        }}>
          <label className="sr-only" htmlFor="olive-global-search">بحث سريع برقم المذكرة</label>
          <input id="olive-global-search" value={quickSearch} onChange={event => setQuickSearch(event.target.value)}
            placeholder="بحث سريع برقم المذكرة..." />
          <button type="submit" aria-label="تنفيذ البحث السريع" disabled={!quickSearch.trim()}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/></svg></button>
        </form>}
        {sidebar && <time className="olive-topbar-date" dateTime={new Date().toISOString().slice(0,10)}>{new Intl.DateTimeFormat(language === 'ar' ? 'ar-SY' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', weekday: 'short' }).format(new Date())}</time>}
        {/* User profile & Action controls */}
        <div className="print-controls flex flex-wrap items-center gap-2 text-xs">
          {(isDataEntry || isAdmin) && (
            <button
              type="button"
              onClick={() => setIsNewMemoOpen(true)}
              className="btn-primary flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-bold shadow-sm transition-colors"
            >
              <span>+</span>
              <span>مذكرة جديدة</span>
            </button>
          )}

          {user && (
            <div className="flex items-center gap-2 px-2.5 py-1 rounded-lg border app-border app-surface-muted">
              <div className="text-right">
                <span className="font-bold app-text block">{user.fullName || user.username}</span>
                <span className="text-[10px] text-blue-600 dark:text-blue-400 font-semibold">
                  {getRoleArabicName(role)}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setIsPasswordModalOpen(true)}
                title="تغيير كلمة المرور"
                className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500"
              >
                🔑
              </button>
              <button
                type="button"
                onClick={() => {
                  if (window.confirm('هل تريد تسجيل الخروج؟')) {
                    void logout()
                  }
                }}
                title="تسجيل الخروج"
                className="p-1 rounded hover:bg-rose-100 dark:hover:bg-rose-950 text-rose-600"
              >
                🚪
              </button>
            </div>
          )}

          <span className="flex items-center gap-1.5 rounded-lg border app-border app-surface-muted px-2.5 py-1.5 app-text">
            <span
              className={'h-2 w-2 rounded-full ' + (connectionUnknown ? 'bg-slate-400' : isConnected ? 'bg-emerald-500' : 'bg-rose-500')}
            />
            {connectionUnknown ? 'جارٍ التحقق من الاتصال' : isConnected ? t('common.connected') : t('common.disconnected')}
          </span>

          {lastUpdated && (
            <span className="rounded-lg border app-border app-surface-muted px-2.5 py-1.5 app-text">
              {t('common.lastUpdated')}: {formatTime(lastUpdated)}
            </span>
          )}

          {!isDisplayMode && onPrint && (
            <button type="button" onClick={onPrint} className={buttonBase + ' app-hover border app-border app-text'}>
              {t('common.printDashboard')}
            </button>
          )}

          {!isDisplayMode && onEditConnection && (
            <button type="button" onClick={onEditConnection} className={buttonBase + ' app-hover border app-border app-text'}>
              {t('common.connectionSettings')}
            </button>
          )}

          {onRefresh && (
            <button type="button" onClick={onRefresh} disabled={isLoading} className={buttonBase + ' btn-primary'}>
              {isLoading ? t('common.refreshing') : t('common.refresh')}
            </button>
          )}

          <button
            type="button"
            onClick={toggleLanguage}
            title={language === 'ar' ? t('lang.en') : t('lang.ar')}
            className={buttonBase + ' app-hover border app-border app-text'}
          >
            {language === 'ar' ? t('lang.en') : t('lang.ar')}
          </button>

          <button type="button" onClick={cycleMode} title={t('theme.cycle')} className={buttonBase + ' app-hover border app-border app-text'}>
            {t('theme.' + mode)}
          </button>

          {!isDisplayMode && (
            <button type="button" onClick={toggleFullscreen} className={buttonBase + ' app-hover border app-border app-text'}>
              {isFullscreen ? t('common.exitFullscreen') : t('common.fullscreen')}
            </button>
          )}
        </div>
      </div>

      {/* Navigation Tabs Bar */}
      <nav aria-label="التنقل الرئيسي" className={sidebar ? "olive-sidebar" : "border-t app-border bg-slate-50/60 dark:bg-slate-900/40"}>
        {sidebar && <div className="olive-sidebar-brand">
          <img src={SyrianLogo} alt={t('app.officialLogoAlt')}/>
          <strong>نظام المذكرات والتدقيق</strong>
          <small>{mainOrganization}</small>
          {subOrganization && <small>{subOrganization}</small>}
        </div>}
        <div className={sidebar ? "olive-nav-items" : "mx-auto flex max-w-[1800px] items-center gap-1 px-4 overflow-x-auto"}>
          {navItems
            .filter((item) => item.visible)
            .map((item) => {
              const isActive = currentViewKey === item.id || (item.id === 'dashboard' && (currentViewKey === '' || currentViewKey === 'central'))
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavClick(item.id)}
                  aria-current={isActive ? "page" : undefined}
                  className={sidebar ? `olive-nav-link${isActive ? " is-active" : ""}` : `flex items-center gap-1.5 px-4 py-2.5 text-xs font-bold transition-colors whitespace-nowrap border-b-2 ${
                    isActive
                      ? 'border-blue-600 text-blue-600 dark:text-blue-400 bg-white dark:bg-slate-800 shadow-sm'
                      : 'border-transparent app-text-muted hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100/60 dark:hover:bg-slate-800/40'
                  }`}
                >
                  {sidebar ? <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d={navigationPaths[item.id]}/></svg> : <span>{item.icon}</span>}
                  <span>{item.label}</span>
                </button>
              )
            })}
        </div>
      </nav>

      {/* Modals */}
      <ChangePasswordModal
        isOpen={isPasswordModalOpen}
        onClose={() => setIsPasswordModalOpen(false)}
      />

      {isNewMemoOpen && (
        <MemoEditorModal
          isOpen={isNewMemoOpen}
          noteId={null}
          onClose={() => setIsNewMemoOpen(false)}
          onSaved={() => {
            setIsNewMemoOpen(false)
            if (onRefresh) onRefresh()
          }}
        />
      )}
    </header>
  )
}