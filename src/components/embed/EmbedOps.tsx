'use client'

import { OpsFormsTable } from '@/components/ops-forms/OpsFormsTable'
import type { OpsFilter } from '@/lib/ops-form'
import type { OpsFormConfig, OpsFormRow } from '@/server/ops-forms/ops-forms'
import { EmbedFrame } from './EmbedFrame'
import { OpenDashboard } from './OpenDashboard'

/**
 * Operations forms inside the CRM: the whole list (the area in the CRM's
 * menu), or the forms of the one quote the panel sits in. The screens are the
 * dashboard's own; only the frame around them differs.
 */
export function EmbedOps({
  frame,
  data,
  filter,
  recordRef,
  openId,
}: {
  frame: { signedIn: boolean; origins: string[]; panels: string[]; retried: boolean; publicUrl: string }
  /** Null until someone is signed in, and, for a record, until the panel has said which record. */
  data: { rows: OpsFormRow[]; counts: Record<OpsFilter, number>; config: OpsFormConfig } | null
  filter: OpsFilter
  /** Set on the record page once the record is known; undefined on the list. */
  recordRef?: string | null
  openId?: string
}) {
  const onRecord = recordRef !== undefined
  return (
    <EmbedFrame {...frame} needsRecord={onRecord && !recordRef}>
      {(context) =>
        data ? (
          <main className="min-h-dvh bg-bg p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              {onRecord ? <span /> : <h1 className="text-xl font-bold tracking-tight text-fg">טפסי תפעול</h1>}
              <OpenDashboard to="/operations" />
            </div>
            <OpsFormsTable
              key={openId ?? ''}
              rows={data.rows}
              counts={data.counts}
              filter={filter}
              config={data.config}
              isAdmin={false}
              openId={openId}
              basePath={onRecord ? `/embed/ops/record?ref=${recordRef}` : '/embed/ops'}
              record={recordRef ? { ref: recordRef, prefill: context.prefill } : undefined}
            />
          </main>
        ) : null
      }
    </EmbedFrame>
  )
}
