import { describe, expect, it } from 'vitest'
import {
  DEFAULT_QUESTIONS,
  OTHER,
  cleanQuestions,
  fileAllowed,
  formatAnswer,
  mergeAnswers,
  missingAnswers,
  opsFormState,
  progressOf,
  visibleQuestions, hoursOf, cleanStages, currentStage, filterOf } from '../ops-form'

const form = (over: Partial<Parameters<typeof visibleQuestions>[0]> = {}) => ({ customerName: 'אלקטרה', orderNumber: '48213', questions: DEFAULT_QUESTIONS, ...over })
const full = { event_type: { value: 'פסח' }, distribution_date: { date: '2027-04-01', hour: '11:00' }, greeting: 'חג שמח', banners: { needed: 'no' } }

describe('the state is read off the timestamps', () => {
  const t = new Date()
  it('walks draft → sent → opened → filling → submitted → handled', () => {
    expect(opsFormState({})).toBe('draft')
    expect(opsFormState({ sentAt: t })).toBe('sent')
    expect(opsFormState({ sentAt: t, firstOpenedAt: t })).toBe('opened')
    expect(opsFormState({ sentAt: t, firstOpenedAt: t, startedAt: t })).toBe('filling')
    expect(opsFormState({ sentAt: t, startedAt: t, submittedAt: t })).toBe('submitted')
    expect(opsFormState({ submittedAt: t, handledAt: t })).toBe('handled')
  })
  it('a link that was only copied, then opened, still counts as opened', () => {
    expect(opsFormState({ firstOpenedAt: t })).toBe('opened')
  })
})

describe('what the customer is asked', () => {
  it('a detail staff filled in is not asked', () => {
    expect(visibleQuestions(form()).map((q) => q.id)).not.toContain('customerName')
  })
  it('a detail staff left empty becomes a required question, first', () => {
    const qs = visibleQuestions(form({ customerName: null, orderNumber: ' ' }))
    expect(qs.slice(0, 2).map((q) => [q.id, q.required])).toEqual([['customerName', true], ['orderNumber', true]])
  })
  it('a question staff switched off is not asked', () => {
    const questions = DEFAULT_QUESTIONS.map((q) => (q.id === 'greeting' ? { ...q, enabled: false } : q))
    expect(visibleQuestions(form({ questions })).map((q) => q.id)).not.toContain('greeting')
  })
})

describe('what is still missing', () => {
  const qs = visibleQuestions(form())
  it('an empty form misses its four required details; files and notes are optional', () => {
    expect(missingAnswers(qs, {})).toEqual(['event_type', 'distribution_date', 'greeting', 'banners'])
    expect(progressOf(qs, {})).toEqual({ done: 0, total: 4 })
  })
  it('a complete form misses nothing', () => {
    expect(missingAnswers(qs, full)).toEqual([])
  })
  it('"other" needs its own words', () => {
    expect(missingAnswers(qs, { ...full, event_type: { value: OTHER } })).toEqual(['event_type'])
    expect(missingAnswers(qs, { ...full, event_type: { value: OTHER, other: 'יום המשפחה' } })).toEqual([])
  })
  it('banners: "yes" needs who makes them', () => {
    expect(missingAnswers(qs, { ...full, banners: { needed: 'yes' } })).toEqual(['banners'])
    expect(missingAnswers(qs, { ...full, banners: { needed: 'yes', maker: 'xtra' } })).toEqual([])
  })
})

describe('saving answers', () => {
  const qs = visibleQuestions(form())
  it('merges per question and leaves the others alone', () => {
    expect(mergeAnswers(qs, { greeting: 'א' }, { distribution_date: { date: '2027-04-01' } })).toEqual({ greeting: 'א', distribution_date: { date: '2027-04-01' } })
  })
  it('drops a question that is not on this form — the locked details included', () => {
    expect(mergeAnswers(qs, {}, { customerName: 'חברה אחרת', nope: 'x' })).toEqual({})
  })
  it('drops a value of the wrong shape, an impossible date, an unknown choice', () => {
    expect(mergeAnswers(qs, {}, { greeting: { a: 1 }, distribution_date: '2027-02-31', event_type: { value: 'לא ברשימה' }, banners: { needed: 'maybe' } })).toEqual({})
  })
  it('trims, and cuts text at the question limit', () => {
    expect((mergeAnswers(qs, {}, { greeting: `  ${'א'.repeat(500)}  ` }).greeting as string).length).toBe(400)
  })
  it('null or an empty string clears an answer', () => {
    expect(mergeAnswers(qs, full, { greeting: null, distribution_date: '' })).toEqual({ event_type: full.event_type, banners: full.banners })
  })
  it('"no banners" forgets who would have made them', () => {
    expect(mergeAnswers(qs, {}, { banners: { needed: 'no', maker: 'xtra' } })).toEqual({ banners: { needed: 'no' } })
  })
})

describe('answers in words', () => {
  const q = (id: string) => DEFAULT_QUESTIONS.find((x) => x.id === id)!
  it('reads the way a person would say it', () => {
    expect(formatAnswer(q('event_type'), { value: OTHER, other: 'יום המשפחה' })).toBe('יום המשפחה')
    expect(formatAnswer(q('banners'), { needed: 'yes', maker: 'customer' })).toBe('כן, הלקוח מכין')
    expect(formatAnswer(q('banners'), { needed: 'no' })).toBe('לא צריך')
    expect(formatAnswer(q('distribution_date'), '2027-09-14')).toBe('14.9.2027')
    expect(formatAnswer(q('distribution_date'), { date: '2027-09-14', hour: '11:00' })).toBe('14.9.2027 בשעה 11:00')
    expect(formatAnswer(q('greeting'), undefined)).toBe('')
  })
})

describe('the questions staff may save', () => {
  it('keeps a valid list and gives an added question an id', () => {
    const out = cleanQuestions([...DEFAULT_QUESTIONS, { type: 'text', label: 'כתובת למשלוח', required: false, enabled: true }])
    expect(out).toHaveLength(DEFAULT_QUESTIONS.length + 1)
    expect(out!.at(-1)).toMatchObject({ label: 'כתובת למשלוח', type: 'text', custom: true })
    expect(out!.at(-1)!.id).toMatch(/^q_[a-z0-9]{6,}$/)
  })
  it('refuses rubbish', () => {
    expect(cleanQuestions('x')).toBeNull()
    expect(cleanQuestions([{ type: 'script', label: 'x' }])).toBeNull()
    expect(cleanQuestions([{ type: 'text', label: '' }])).toBeNull()
  })
  it('a choice question keeps only real, distinct options', () => {
    const out = cleanQuestions([{ id: 'event_type', type: 'choice', label: 'אירוע', required: true, enabled: true, allowOther: true, options: ['פסח', ' פסח ', '', 3, 'פורים'] }])
    expect(out![0].options).toEqual(['פסח', 'פורים'])
  })
})

describe('files a customer may attach', () => {
  it('takes artwork, documents and sheets; refuses programs', () => {
    for (const ok of ['logo.PNG', 'עובדים.xlsx', 'banner.psd', 'brand.pdf', 'a.zip']) expect(fileAllowed(ok)).toBe(true)
    for (const bad of ['run.exe', 'x.js', 'page.html', 'noext', 'a.svg']) expect(fileAllowed(bad)).toBe(false)
  })
})

describe('the distribution time', () => {
  const q = { ...DEFAULT_QUESTIONS.find((x) => x.id === 'distribution_date')! }
  it('offers round hours from 10:00 to 16:00 only', () => {
    expect(hoursOf(q)).toEqual(['10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00'])
    expect(mergeAnswers([q], {}, { distribution_date: { date: '2027-04-01', hour: '09:00' } })).toEqual({ distribution_date: { date: '2027-04-01' } })
    expect(mergeAnswers([q], {}, { distribution_date: { date: '2027-04-01', hour: '10:30' } })).toEqual({ distribution_date: { date: '2027-04-01' } })
    expect(mergeAnswers([q], {}, { distribution_date: { hour: '16:00' } })).toEqual({ distribution_date: { hour: '16:00' } })
  })
  it('is answered only with both the day and the hour; an old date-only question still takes a plain date', () => {
    expect(missingAnswers([q], { distribution_date: { date: '2027-04-01' } })).toEqual(['distribution_date'])
    expect(missingAnswers([q], { distribution_date: { date: '2027-04-01', hour: '12:00' } })).toEqual([])
    const old = { ...q, hours: undefined }
    expect(missingAnswers([old], { distribution_date: '2027-04-01' })).toEqual([])
  })
})

describe("the team's stages", () => {
  it('keeps names, drops duplicates and blanks, and caps the list', () => {
    expect(cleanStages([{ id: 'visuals', label: ' נראות נשלחה ' }, { label: 'אושר' }])?.map((s) => s.label)).toEqual(['נראות נשלחה', 'אושר'])
    expect(cleanStages([{ label: 'א' }, { label: 'א' }])).toBeNull()
    expect(cleanStages([{ label: '' }])).toBeNull()
    expect(cleanStages(Array.from({ length: 11 }, (_, i) => ({ label: `שלב ${i}` })))).toBeNull()
  })
  it('the current stage is the last mark; going back clears it', () => {
    expect(currentStage([{ stageId: 'visuals', label: 'נראות נשלחה', at: '', by: null }])?.label).toBe('נראות נשלחה')
    expect(currentStage([{ stageId: 'visuals', label: 'x', at: '', by: null }, { stageId: null, label: null, at: '', by: null }])).toBeNull()
    expect(filterOf('submitted', true)).toBe('working')
    expect(filterOf('handled', true)).toBe('handled')
  })
})
