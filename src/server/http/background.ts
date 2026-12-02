import { after } from 'next/server'

/**
 * Work the person waiting should not wait for (a CRM write-back, an email to
 * the team): after the response when there is a request to hang it on, inline
 * otherwise, which is the case for the daily job's own steps and for tests.
 */
export async function background(task: () => Promise<unknown>): Promise<void> {
  try {
    after(task)
  } catch {
    await task()
  }
}
