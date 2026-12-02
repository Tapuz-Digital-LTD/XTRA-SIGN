import { describe, expect, it } from 'vitest'
import { applyView, cleanViewDefinition, DEFAULT_COLUMNS, type ViewRow } from '../ops-views'

const row = (over: Partial<ViewRow> & { id: string }): ViewRow & { id: string } => ({
  state: 'sent', stageId: null, accountManager: null, sentBy: 'מורן', eventType: null, bannersMaker: 'unset', distribution: null,
  createdAt: '2026-12-01T08:00:00Z', lastActivityAt: '2026-12-01T08:00:00Z', ...over,
})
// Wednesday 2 December 2026, 11:00 in Israel.
const now = new Date('2026-12-02T09:00:00Z')
const ids = (rows: { id: string }[]) => rows.map((r) => r.id)

describe('operations views', () => {
  it('cleans what the browser sends, keeping only known columns, states and windows', () => {
    const d = cleanViewDefinition({ columns: ['customer', 'nope', 'manager'], filters: { states: ['sent', 'stage:visuals', 'drop table'], managers: ['בר שמיר', 7], distribution: ['this_week', 'someday'] }, sort: 'distribution' })
    expect(d).toEqual({ columns: ['customer', 'manager'], filters: { states: ['sent', 'stage:visuals'], managers: ['בר שמיר'], distribution: ['this_week'] }, sort: 'distribution' })
    expect(cleanViewDefinition(null)).toEqual({ columns: DEFAULT_COLUMNS, filters: {}, sort: 'newest' })
  })

  it('"לקוחות בר": by account manager; a team stage counts as its own state', () => {
    const rows = [
      row({ id: 'a', accountManager: 'בר שמיר', state: 'submitted', stageId: 'visuals' }),
      row({ id: 'b', accountManager: 'בר שמיר', state: 'submitted' }),
      row({ id: 'c', accountManager: 'רומי יניב', state: 'submitted', stageId: 'visuals' }),
      row({ id: 'd', accountManager: 'בר שמיר', state: 'handled', stageId: 'visuals' }),
    ]
    expect(ids(applyView(rows, { columns: DEFAULT_COLUMNS, filters: { managers: ['בר שמיר'] }, sort: 'newest' }))).toEqual(['a', 'b', 'd'])
    expect(ids(applyView(rows, { columns: DEFAULT_COLUMNS, filters: { managers: ['בר שמיר'], states: ['stage:visuals'] }, sort: 'newest' }, now))).toEqual(['a'])
    expect(ids(applyView(rows, { columns: DEFAULT_COLUMNS, filters: { states: ['submitted'] }, sort: 'newest' }))).toEqual(['b'])
  })

  it('distribution windows in Israeli days and weeks (Sunday to Saturday), and the order of the day', () => {
    const rows = [
      row({ id: 'today', distribution: { date: '2026-12-02', hour: '14:00' } }),
      row({ id: 'today-early', distribution: { date: '2026-12-02', hour: '10:00' } }),
      row({ id: 'sat', distribution: { date: '2026-12-05', hour: null } }),
      row({ id: 'next-sun', distribution: { date: '2026-12-06', hour: '11:00' } }),
      row({ id: 'past', distribution: { date: '2026-11-30', hour: null } }),
      row({ id: 'none' }),
    ]
    const view = (distribution: NonNullable<Parameters<typeof applyView>[1]['filters']['distribution']>) => ids(applyView(rows, { columns: DEFAULT_COLUMNS, filters: { distribution }, sort: 'distribution' }, now))
    expect(view(['today'])).toEqual(['today-early', 'today'])
    expect(view(['this_week'])).toEqual(['past', 'today-early', 'today', 'sat'])
    expect(view(['next_week'])).toEqual(['next-sun'])
    expect(view(['unset'])).toEqual(['none'])
    expect(view(['today', 'unset'])).toEqual(['today-early', 'today', 'none'])
  })
})
