'use client'

import type { ContractDefinition } from '@/lib/contracts/definition'
import { placeholderKeys } from '@/lib/contracts/definition-check'
import { AreaIn, FieldChips, Panel, TextIn, useInsertTarget, type Update } from './parts'

/** The last step of every agreement: the summary and the signature. Only its words change. */
export function SignTab({ def, update }: { def: ContractDefinition; update: Update }) {
  const { bind, insert } = useInsertTarget()
  return (
    <div className="flex flex-col gap-4">
      <Panel title="שלב החתימה" sub="השלב האחרון בכל הסכם: סיכום הפרטים, קריאת ההסכם וחתימה באצבע">
        <TextIn label="כותרת השלב" value={def.sign.title} onChange={(v) => update((d) => void (d.sign.title = v))} />
        <TextIn label="שורה מתחת לכותרת" hint="לא חובה" value={def.sign.subtitle ?? ''} onChange={(v) => update((d) => void (d.sign.subtitle = v))} />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextIn label="שם השדה של החותם" value={def.sign.signer.label} onChange={(v) => update((d) => void (d.sign.signer.label = v))} />
          <TextIn label="הסבר קצר מתחת לשדה" hint="לא חובה" value={def.sign.signer.hint ?? ''} onChange={(v) => update((d) => void (d.sign.signer.hint = v))} />
        </div>
      </Panel>
      <Panel title="אישור החותם" sub="המשפט שהחותם מסמן לפני החתימה">
        <AreaIn label="נוסח האישור" rows={2} value={def.sign.consent} onChange={(v) => update((d) => void (d.sign.consent = v))} focus={bind((v) => update((d) => void (d.sign.consent = v)))} />
        <FieldChips fields={placeholderKeys(def)} onPick={insert} />
        <AreaIn label="תקציר ההסכם" hint="כמה מילים על מה ההסכם כולל. מופיע מעל הקישור &quot;קריאת ההסכם המלא&quot;. לא חובה." rows={2} value={def.sign.termsSummary ?? ''} onChange={(v) => update((d) => void (d.sign.termsSummary = v))} />
      </Panel>
    </div>
  )
}
