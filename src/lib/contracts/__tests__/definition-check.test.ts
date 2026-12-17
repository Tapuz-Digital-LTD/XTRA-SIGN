import { describe, expect, it } from 'vitest'
import { blankDefinition, definitionProblems, freshId, normalizeDefinition, placeholderKeys } from '../definition-check'
import { SUPPLIER_AGREEMENT } from '../supplier-agreement'

const copy = () => structuredClone(SUPPLIER_AGREEMENT)

describe('normalizeDefinition', () => {
  it('keeps a real agreement exactly as it is', () => {
    expect(normalizeDefinition(copy())).toEqual(SUPPLIER_AGREEMENT)
    expect(definitionProblems(SUPPLIER_AGREEMENT)).toEqual([])
  })

  it('drops what a definition may not hold', () => {
    const def = normalizeDefinition({ ...copy(), evil: '<script>', crm: 'anything', document: [{ type: 'script', text: 'x' }, { type: 'paragraph', text: 'ok', html: '<b>' }], invite: { editableSteps: ['nope'] } })
    expect(def).not.toHaveProperty('evil')
    expect(def).not.toHaveProperty('crm')
    expect(def).not.toHaveProperty('invite')
    expect(def.document).toEqual([{ type: 'paragraph', text: 'ok' }])
    expect(normalizeDefinition(null).steps).toEqual([])
    expect(normalizeDefinition({ sign: { signer: { key: 's', label: 'חותם', type: 'email', role: 'email' } } }).sign.signer).toMatchObject({ type: 'text', required: true, role: 'signerName' })
  })
})

describe('definitionProblems', () => {
  it('a new agreement starts publishable', () => {
    expect(definitionProblems(blankDefinition(SUPPLIER_AGREEMENT.company))).toEqual([])
  })

  it('says what is missing, and where', () => {
    const def = copy()
    def.title = ' '
    def.steps[0].title = ''
    def.steps[2].sections[0] = { kind: 'fields', fields: [{ key: 'taxId', label: 'עוד ח.פ', type: 'taxId', role: 'taxId' }] }
    def.document = def.document.filter((b) => b.type !== 'signatures' && b.type !== 'items')
    def.document.push({ type: 'paragraph', text: 'שלום {{nobody}}' })
    const problems = definitionProblems(def).join('\n')
    for (const part of ['חסרה כותרת להסכם', 'שלב 1: חסרה כותרת', 'כפול', 'רק אחד יכול', 'חסר חלק "חתימות"', 'היא לא מופיעה במסמך', '{{nobody}}', '{{bank}}']) expect(problems).toContain(part)
  })

  it('checks choices, the items table and what Fireberry needs', () => {
    const def = blankDefinition(SUPPLIER_AGREEMENT.company)
    def.steps[0].sections.push({ kind: 'fields', fields: [{ key: 'pick', label: 'בחירה', type: 'choice', options: [] }] })
    def.steps[0].sections[0] = { kind: 'fields', fields: [{ key: 'businessName', label: 'שם', type: 'text', role: 'businessName' }] }
    def.crm = 'supplier-quote'
    def.invite = { editableSteps: ['details'] }
    const problems = definitionProblems(def).join('\n')
    for (const part of ['לפחות אפשרות אחת', 'שמירה ב-Fireberry דורשת', 'קישור פרטי דורש']) expect(problems).toContain(part)
  })
})

describe('helpers', () => {
  it('lists what a text may show, and makes ids nobody uses', () => {
    const keys = placeholderKeys(SUPPLIER_AGREEMENT)
    expect(keys.get('businessName')).toContain('שם העסק')
    expect(keys.has('bankName')).toBe(true)
    expect(keys.has('signedAt')).toBe(true)
    expect(freshId('f', ['f1', 'f2', 'x'])).toBe('f3')
  })
})
