import { IndicatorValue, type NoteModel } from '../types/memo'

// Explicit wire spellings, independent of TypeScript enum reverse lookup.
const wireNames = [
  'Unreviewed', 'Correct', 'Incorrect', 'Missing',
  'Unclear', 'Incomplete', 'NotApplicable',
] as const

export type WireIndicatorValue = typeof wireNames[number]

/** Legacy numeric JSON and Spring string JSON share the same UI enum. */
export function decodeIndicatorValue(value: unknown): IndicatorValue {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < wireNames.length) {
    return value as IndicatorValue
  }
  if (typeof value === 'string') {
    const index = wireNames.findIndex(name => name === value)
    if (index !== -1) return index as IndicatorValue
  }
  throw new Error('قيمة بند الفحص الواردة من الخادم غير معروفة.')
}

/** Restricted Spring write commands use names, not numeric ordinals. */
export function encodeIndicatorValue(value: IndicatorValue): WireIndicatorValue {
  if (typeof value !== 'number') throw new Error('قيمة بند الفحص غير صالحة.')
  return wireNames[decodeIndicatorValue(value)]
}

type WireNote = Omit<NoteModel, 'fieldValues'> & {
  fieldValues: Array<Omit<NoteModel['fieldValues'][number], 'fieldValue'> & { fieldValue: unknown }>
}

export function decodeNoteIndicators(note: WireNote): NoteModel {
  if (!note || !Array.isArray(note.fieldValues)) {
    throw new Error('قائمة بنود الفحص الواردة من الخادم غير صالحة.')
  }
  return {
    ...note,
    fieldValues: note.fieldValues.map(field => {
      if (!field || typeof field !== 'object') throw new Error('بيانات بند الفحص غير صالحة.')
      return { ...field, fieldValue: decodeIndicatorValue(field.fieldValue) }
    }),
  }
}
