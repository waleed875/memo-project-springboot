import { describe, expect, it } from 'vitest'
import { calcDelayDays, complianceRate, formatChartNumber, formatDate, formatDateTime, formatShortDate, formatNumber, formatPercent, percentage, setCurrentLocale, formatMonthYear, formatTime } from '../src/services/format'

describe('حساب أيام التأخير بين الكتابة والوصول', () => {
  it('يحسب عدد الأيام عند توفر التاريخين', () => {
    expect(calcDelayDays('2026-08-01', '2026-08-10')).toBe(9)
    expect(calcDelayDays('2026-08-01', '2026-08-06')).toBe(5)
  })

  it('يعيد null عند غياب أحد التاريخين أو عدم صحته', () => {
    expect(calcDelayDays(null, '2026-08-10')).toBeNull()
    expect(calcDelayDays('2026-08-01', undefined)).toBeNull()
    expect(calcDelayDays('invalid', '2026-08-10')).toBeNull()
  })

  it('لا يعيد قيماً سالبة عند الوصول قبل الكتابة', () => {
    expect(calcDelayDays('2026-08-10', '2026-08-01')).toBe(0)
  })
})

describe('النسب المئوية', () => {
  it('نسبة الالتزام تحسب من إجمالي المذكرات وفي الوقت المحدد', () => {
    expect(complianceRate(7, 4)).toBe(57.14)
    expect(complianceRate(10, 10)).toBe(100)
  })

  it('نسبة المتأخرة تحسب بنفس الطريقة', () => {
    expect(percentage(7, 2)).toBe(28.57)
  })

  it('تعيد null عندما يكون الإجمالي صفراً', () => {
    expect(complianceRate(0, 0)).toBeNull()
    expect(percentage(0, 5)).toBeNull()
  })
})

describe('تنسيق تواريخ قاعدة البيانات', () => {
  it('لا يعرض منتصف الليل كتوقيت وهمي لقيمة تاريخ PostgreSQL', () => {
    expect(formatDateTime('2026-08-05T00:00:00')).toBe(formatDate('2026-08-05'))
  })
})
describe('سياسة الأرقام العربية', () => {
  it('تستخدم الأرقام اللاتينية في الأرقام والنسب والمحاور', () => {
    setCurrentLocale('ar-SY-u-nu-latn')
    expect(formatNumber(1234)).toMatch(/[0-9]/)
    expect(formatNumber(1234)).not.toMatch(/[٠-٩]/)
    expect(formatPercent(57.14)).toContain('57.14')
    expect(formatChartNumber('57.14')).toContain('57.1')
  })
})
 it('always displays day before month in Arabic and English', () => {
  for (const locale of ['ar-SY-u-nu-latn', 'en-US']) {
    setCurrentLocale(locale)
    expect(formatDate('2026-12-09')).toBe('09/12/2026')
    expect(formatShortDate('2026-01-23')).toBe('23/01/2026')
    expect(formatDateTime('2026-12-09T14:05:00')).toBe('09/12/2026 14:05')
    expect(formatShortDate('2026-02-30')).toBe('—')
  }
  setCurrentLocale('ar-SY-u-nu-latn')
 })

it('keeps Latin digits and English numeric separators even when UI locale changes', () => {
  try {
    for (const locale of ['ar-SY', 'ar-SA-u-nu-arab', 'en-US']) {
      setCurrentLocale(locale)
      expect(formatNumber(12450.5)).toBe('12,450.5')
      expect(formatPercent(96.8)).toBe('96.8%')
      expect(formatPercent(0)).toBe('0%')
      expect(formatNumber(null)).toBe('—')
      expect(formatMonthYear('2026-12')).toContain('2026')
      expect(formatTime(new Date(2026,11,9,14,5,9))).toBe('14:05:09')
    }
  } finally {
    setCurrentLocale('ar-SY-u-nu-latn')
  }
})
