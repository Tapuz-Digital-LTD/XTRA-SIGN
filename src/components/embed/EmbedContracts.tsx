'use client'

import { AgreementsTable, type TrackFilter } from '@/components/contracts/AgreementsTable'
import type { Tracking } from '@/server/contracts/invites'
import { EmbedAreaNav } from './EmbedAreaNav'
import { EmbedFrame } from './EmbedFrame'
import { OpenDashboard } from './OpenDashboard'

/** The supplier agreements inside the CRM's menu: the dashboard's own list, where a supplier's name opens its CRM card. */
export function EmbedContracts({ frame, data, filter, q }: { frame: { signedIn: boolean; origins: string[]; panels: string[]; retried: boolean; publicUrl: string }; data: Tracking | null; filter: TrackFilter; q: string }) {
  return (
    <EmbedFrame {...frame}>
      {(_context, openRecord) =>
        data ? (
          <main className="min-h-dvh bg-bg p-4">
            <EmbedAreaNav current="contracts" />
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-muted">כל הסכמי הספקים: מה נחתם ומה עוד מחכה. שולחים הסכם חדש מתוך כרטיס הספק.</p>
              <OpenDashboard to="/contracts" />
            </div>
            <AgreementsTable data={data} filter={filter} q={q} basePath="/embed/contracts" openCrmRecord={openRecord} empty={<p className="font-semibold text-fg">עדיין אין הסכמים</p>} />
          </main>
        ) : null
      }
    </EmbedFrame>
  )
}
