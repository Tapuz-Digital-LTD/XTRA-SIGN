import { describe, expect, it } from 'vitest'
import { fill, itemCells, itemsOf, newItem } from '../definition'
import { SUPPLIER_AGREEMENT as def } from '../supplier-agreement'
import { cleanSubmission, fieldError, firstInvalidStep, itemError, stepErrors } from '../validate'

const items = itemsOf(def)!
const field = (key: string) => def.steps.flatMap((s) => s.sections.flatMap((x) => (x.kind === 'fields' ? x.fields : []))).find((f) => f.key === key)!

describe('field checks', () => {
  it('says how to fix each kind of value', () => {
    expect(fieldError(field('taxId'), '51512')).toBe('ח.פ / ע.מ הוא 9 ספרות')
    expect(fieldError(field('taxId'), '515-123-456')).toBeNull()
    expect(fieldError(field('phone'), '0312345678')).toMatch(/05/)
    expect(fieldError(field('phone'), '052-1234567')).toBeNull()
    expect(fieldError(field('email'), 'ori@')).toMatch(/מייל/)
    expect(fieldError(field('bank'), '99')).toBe('בחרו בנק מהרשימה')
    expect(fieldError(field('branchName'), '')).toBeNull()
    expect(fieldError(field('city'), ' ')).toBe('שדה חובה')
  })

  it('accepts a payment term outside the offered ones', () => {
    expect(fieldError(field('paymentTerms'), 'שוטף + 20')).toBeNull()
  })
})

describe('items', () => {
  it('a gift card row needs a discount, a product row a net price under its price list', () => {
    const card = newItem(items, 'discount')
    expect(card.name).toBe('גיפטקארד / תו כספי')
    expect(itemError(card)).toMatch(/אחוז/)
    expect(itemError({ ...card, discountPct: '20' })).toBeNull()
    const product = { ...newItem(items, 'fixed'), name: 'כניסה ליחיד', listPrice: '40', netPrice: '60' }
    expect(itemError(product)).toBe('המחיר נטו גבוה מהמחירון')
    expect(itemError({ ...product, netPrice: '30' })).toBeNull()
    expect(itemCells({ ...product, netPrice: '30' }, items)).toEqual(['כניסה ליחיד', '', '40 ₪', '30 ₪'])
  })

  it('a step with the table needs at least one row', () => {
    expect(stepErrors(def, 1, { paymentTerms: 'שוטף + 45' }, [], null)._items).toBeTruthy()
  })
})

describe('what the server keeps from a submission', () => {
  it('drops unknown keys and row kinds, and names the chosen bank', () => {
    const { values, items: rows } = cleanSubmission(def, { businessName: '  פארק  ', bank: '12', hacker: 'x' }, [{ id: 'a', kind: 'discount', name: 'גיפטקארד', discountPct: '20', extra: 1 }, { kind: 'weird' }])
    expect(values.businessName).toBe('פארק')
    expect(values.bankName).toBe('בנק הפועלים')
    expect('hacker' in values).toBe(false)
    expect(rows).toHaveLength(1)
    expect(Object.keys(rows[0]).sort()).toEqual(['details', 'discountPct', 'id', 'kind', 'listPrice', 'name', 'netPrice'])
  })

  it('points at the first step that still has an error', () => {
    expect(firstInvalidStep(def, {}, [], 'agent')?.step).toBe(0)
  })
})

it('fills {{placeholders}} and leaves unknown ones empty', () => {
  expect(fill('בתנאי תשלום {{paymentTerms}} יום{{nope}}', { paymentTerms: 'שוטף + 45' })).toBe('בתנאי תשלום שוטף + 45 יום')
})
