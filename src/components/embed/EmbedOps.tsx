'use client'

import { OpsFormsTable } from '@/components/ops-forms/OpsFormsTable'
import type { OpsFilter } from '@/lib/ops-form'
import type { OpsChoices, OpsFormConfig, OpsFormRow } from '@/server/ops-forms/ops-forms'
import type { OpsView } from '@/server/ops-forms/views'
import { EmbedAreaNav } from './EmbedAreaNav'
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
  data: { rows: OpsFormRow[]; counts: Record<OpsFilter, number>; config: OpsFormConfig; choices?: OpsChoices; views?: OpsView[]; viewId?: string } | null
  filter: OpsFilter
  /** Set on the record page once the record is known; undefined on the list. */
  recordRef?: string | null
  openId?: string
}) {
  const onRecord = recordRef !== undefined
  return (
    <EmbedFrame {...frame} needsRecord={onRecord && !recordRef}>
      {(context, openRecord) =>
        data ? (
          <main className={`min-h-dvh bg-bg ${onRecord ? "p-3" : "p-4"}`}>
            {onRecord ? null : <EmbedAreaNav current="ops" />}
            <OpsFormsTable
              key={`${openId ?? ''}:${data.viewId ?? filter}`}
              rows={data.rows}
              counts={data.counts}
              filter={filter}
              config={data.config}
              isAdmin={false}
              openId={openId}
              basePath={onRecord ? `/embed/ops/record?ref=${recordRef}` : '/embed/ops'}
              record={recordRef ? { ref: recordRef, prefill: context.prefill } : undefined}
              toolbar={<OpenDashboard to="/operations" />}
              views={onRecord ? [] : data.views}
              viewId={onRecord ? undefined : data.viewId}
              choices={data.choices}
              openCrmRecord={openRecord}
            />
          </main>
        ) : null
      }
    </EmbedFrame>
  )
}
