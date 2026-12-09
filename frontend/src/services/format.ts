let currentLocale = 'ar-SY-u-nu-latn'

// Numeric values use one stable Latin-digit convention independent of UI language.
export const NUMBER_LOCALE = 'en-US'
const countFormatter = new Intl.NumberFormat(NUMBER_LOCALE, { maximumFractionDigits: 1 })
const percentFormatter = new Intl.NumberFormat(NUMBER_LOCALE, { maximumFractionDigits: 2 })

export function setCurrentLocale(locale: string): void {
  currentLocale = locale
}

export function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—'
  return countFormatter.format(value)
}

export function formatChartNumber(value: number | string | null | undefined): string {
  const numeric = typeof value === 'number' ? value : Number(value)
  return formatNumber(Number.isFinite(numeric) ? numeric : null)
}

export function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—'
  return percentFormatter.format(value) + '%'
}

function parseDate(value: string): Date | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [year, month, day] = value.split('-').map(Number)
    const date = new Date(year, month - 1, day)
    if (date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day) return date
    return null
  }
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

// Fixed Gregorian DD/MM/YYYY regardless of browser or UI language.
function dayFirst(date: Date): string {
  return `${String(date.getDate()).padStart(2, '0')}/${String(date.getMonth() + 1).padStart(2, '0')}/${String(date.getFullYear()).padStart(4, '0')}`
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return '—'
  const date = parseDate(value)
  if (!date) return '—'
  return dayFirst(date)
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—'
  const date = parseDate(value)
  if (!date) return '—'
  const timeMatch = value.match(/(?:T|\s)(\d{2}):(\d{2})(?::(\d{2}))?/)
  const hasTime = Boolean(
    timeMatch && (Number(timeMatch[1]) !== 0 || Number(timeMatch[2]) !== 0 || Number(timeMatch[3] ?? 0) !== 0),
  )
  return dayFirst(date) + (hasTime ? ` ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}` : '')
}

export function formatShortDate(value: string | null | undefined): string {
  if (!value) return '—'
  const date = parseDate(value)
  if (!date) return '—'
  return dayFirst(date)
}

export function formatMonthYear(value: string | null | undefined): string {
  if (!value || !/^\d{4}-\d{2}$/.test(value)) return value ?? '—'
  const [year, month] = value.split('-').map(Number)
  const date = new Date(year, month - 1, 1)
  return date.toLocaleDateString(currentLocale, { year: 'numeric', month: 'long', numberingSystem: 'latn', calendar: 'gregory' })
}

export function formatTime(value: Date | null): string {
  if (!value) return '—'
  return value.toLocaleTimeString(currentLocale, { hour: '2-digit', minute: '2-digit', second: '2-digit', numberingSystem: 'latn', hourCycle: 'h23' })
}

export function calcDelayDays(
  writingDate: string | null | undefined,
  arrivalAt: string | null | undefined,
): number | null {
  if (!writingDate || !arrivalAt) return null
  const startDate = parseDate(writingDate)
  const endDate = parseDate(arrivalAt)
  if (!startDate || !endDate) return null
  return Math.max(0, Math.round((endDate.getTime() - startDate.getTime()) / 86400000))
}

export function complianceRate(totalNotes: number, onTime: number): number | null {
  if (!totalNotes || totalNotes <= 0) return null
  return Math.round((onTime / totalNotes) * 10000) / 100
}

export function percentage(total: number, part: number): number | null {
  if (!total || total <= 0) return null
  return Math.round((part / total) * 10000) / 100
}

export function rateAsPercent(numerator: number, denominator: number): number | null {
  if (!denominator || denominator <= 0) return null
  return Math.round((numerator / denominator) * 10000) / 100
}

export function hasEnoughSample(sampleSize: number, minimum: number): boolean {
  return sampleSize >= minimum
}