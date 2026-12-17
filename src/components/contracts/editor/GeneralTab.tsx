'use client'

import { Switch } from '@/components/ops-forms/shared'
import type { ContractDefinition } from '@/lib/contracts/definition'
import { Panel, TextIn, type Update } from './parts'

const row = 'flex items-start justify-between gap-4'

/** What the agreement is called, who collects the signature, and what happens with Fireberry. */
export function GeneralTab({ def, update }: { def: ContractDefinition; update: Update }) {
  const withoutItems = def.steps.filter((s) => !s.sections.some((x) => x.kind === 'items')).map((s) => s.id)
  return (
    <div className="flex flex-col gap-4">
      <Panel title="כותרת" sub="מה שהחותם רואה בראש הטופס ובראש המסמך">
        <TextIn label="כותרת ההסכם" value={def.title} onChange={(v) => update((d) => void (d.title = v))} />
        <TextIn label="שורה מתחת לכותרת" hint="לא חובה" value={def.subtitle ?? ''} onChange={(v) => update((d) => void (d.subtitle = v))} />
      </Panel>

      <Panel title="מי מחתים" sub="כשסוכן ממלא את הטופס יחד עם הלקוח">
        <div className={row}>
          <div>
            <p className="text-sm font-medium text-fg">לשאול מי הסוכן שמחתים</p>
            <p className="mt-0.5 text-xs text-muted">בפתיחת הטופס בוחרים שם מרשימת הסוכנים. הסוכן מקבל הודעה כשההסכם נחתם, והשם שלו מופיע במסמך.</p>
          </div>
          <Switch checked={def.askAgent} onChange={(v) => update((d) => void (d.askAgent = v))} label="לשאול מי הסוכן שמחתים" />
        </div>
      </Panel>

      <Panel title="החברה" sub="הצד שלנו בהסכם. חתימת החברה והלוגו מתווספים למסמך אוטומטית">
        <TextIn label="שם החברה" value={def.company.name} onChange={(v) => update((d) => void (d.company.name = v))} />
        <TextIn label="שורה בתחתית כל עמוד" value={def.company.footer} onChange={(v) => update((d) => void (d.company.footer = v))} />
      </Panel>

      <Panel title="Fireberry" sub="מתאים להסכם עם ספק">
        <div className={row}>
          <div>
            <p className="text-sm font-medium text-fg">שמירה ב-Fireberry</p>
            <p className="mt-0.5 text-xs text-muted">ההסכם החתום נשמר בכרטיס הספק (לפי ח.פ) וכהצעת מחיר חתומה, עם ה-PDF. צריך בטופס שדה שמסומן &quot;שם העסק&quot; ושדה שמסומן &quot;ח.פ / ע.מ&quot;.</p>
          </div>
          <Switch
            checked={def.crm === 'supplier-quote'}
            onChange={(v) =>
              update((d) => {
                if (v) d.crm = 'supplier-quote'
                else delete d.crm
              })
            }
            label="שמירה ב-Fireberry"
          />
        </div>
        <div className={row}>
          <div>
            <p className="text-sm font-medium text-fg">שליחה מכרטיס ספק ב-Fireberry (קישור פרטי)</p>
            <p className="mt-0.5 text-xs text-muted">שולחים לספק קישור עם הפרטים מהכרטיס. הספק מתקן רק את השלבים שמסומנים כאן, וכל השאר ממולא על ידינו לפני השליחה.</p>
          </div>
          <Switch
            checked={Boolean(def.invite)}
            onChange={(v) =>
              update((d) => {
                if (v) d.invite = { editableSteps: withoutItems.length ? withoutItems : d.steps.map((s) => s.id) }
                else delete d.invite
              })
            }
            label="שליחה מכרטיס ספק"
          />
        </div>
        {def.invite ? (
          <fieldset>
            <legend className="text-sm font-medium text-fg">מה הספק יכול לתקן בעצמו?</legend>
            <div className="mt-1 flex flex-wrap gap-2">
              {def.steps.map((s) => {
                const on = def.invite!.editableSteps.includes(s.id)
                return (
                  <label key={s.id} className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm ${on ? 'border-brand' : 'border-line'}`}>
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() =>
                        update((d) => {
                          const list = d.invite!.editableSteps
                          d.invite!.editableSteps = on ? list.filter((id) => id !== s.id) : d.steps.map((x) => x.id).filter((id) => id === s.id || list.includes(id))
                        })
                      }
                    />
                    {s.title || 'שלב בלי שם'}
                  </label>
                )
              })}
            </div>
            {def.invite.editableSteps.length === 0 ? <p className="mt-2 text-xs text-red-700">סמנו לפחות שלב אחד, אחרת הקישור הפרטי יכובה בשמירה.</p> : null}
          </fieldset>
        ) : null}
      </Panel>
    </div>
  )
}
