/**
 * T-225 (E1): deleting a closed account for good (server only). Called once a day through
 * `runAccountClosures` (closure.ts).
 *
 * WHICH accounts is decided in the database, not here. An account is taken only by
 * `account_purge_claim` (migration 64), which refuses any account that is not closed and past
 * its date, the example business and a platform admin's own; and every row-deleting step
 * (`account_purge_step`) checks the same again. This file cannot delete for an account the
 * database has not agreed to: it works only from the records the claim wrote
 * (`account_deletions`), and looks at the business once more itself before the first file goes.
 *
 * The order, for one account, each step finished before the next begins:
 *   1. the plan is ended in Stripe now, if one is still running (closing only stopped it renewing).
 *      If Stripe cannot be told, the account waits for tomorrow: a business is never deleted
 *      while a plan could still charge it;
 *   2. its stored files, folder by folder, a thousand at a time, until a listing comes back empty;
 *   3. its rows, a batch at a time, the business itself last;
 *   4. its sign-ins;
 *   5. the last email, to the address taken down when the deletion began; that address is then
 *      wiped from the record.
 * The record that is left holds the business's id and the dates, and nothing else.
 *
 * It can be stopped anywhere. Nothing is remembered between runs but the record's own columns, so
 * a run that ran out of time, or that failed half way, is simply carried on by the next one.
 *
 * Only files inside the business's own folders are deleted. A file row whose key is somewhere
 * else is left alone: a key outside those folders cannot be shown to be this business's only.
 *
 * Logged: ids, counts and dates. Never a name or an address.
 */
import { subscriptionLive, tenantFilePrefixes } from '@qolumns/shared'
import type { AccountDb, PlanPort } from './closure'

export interface PurgeDeps {
  /** false: file storage is not set up on this server (local development); there are then no files to delete */
  storage: boolean
  listFiles: (tenantId: string, prefix: string, max?: number) => Promise<string[]>
  /** Answers how many were deleted */
  deleteFiles: (keys: string[]) => Promise<number>
  plan: PlanPort | null
  emailDeleted: (to: string) => Promise<boolean>
  /** false: no email service on this server; the last email is then not waited for */
  emailConfigured: boolean
}

/** (a type, not an interface, so a daily job can hand it on as its counts) */
export type ClosuresResult = {
  /** Closed accounts past their date that had not been started */
  due: number
  claimed: number
  /** The database refused the claim (see the log for which and why) */
  refused: number
  /** Deletions worked on in this run */
  carried: number
  finished: number
  files: number
  /** Deletions that could not go further today (Stripe, storage or the database said no) */
  waiting: number
  stoppedForBudget: boolean
}

const CLAIMS_PER_RUN = 20
const OPEN_PER_RUN = 20
const ROWS_PER_STEP = 500
const KEYS_PER_LIST = 1000
/** No new step is started with less than this left */
const RESERVE_MS = 3000
/** The last email is tried for this long after the rows went; then the address is wiped unsent */
const EMAIL_GIVE_UP_MS = 7 * 86_400_000

interface DeletionRow {
  tenant_id: string
  files_deleted: number
  files_done_at: string | null
  rows_deleted_at: string | null
  user_ids: string[] | null
  notify_email: string | null
}

const DELETION_COLUMNS = 'tenant_id, files_deleted, files_done_at, rows_deleted_at, user_ids, notify_email'

const nameOf = (error: unknown): string => (error instanceof Error ? error.name : 'unknown error')

/** Stripe says the subscription is not there (already ended and gone): nothing left to cancel */
const alreadyGone = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === 'resource_missing'

/** The sign-in is not there (deleted by an earlier run) */
const noSuchUser = (error: { status?: number; code?: string } | null): boolean => error?.status === 404 || error?.code === 'user_not_found'

type Step = 'finished' | 'more' | 'waiting'

export async function runClosures(
  db: AccountDb,
  options: { budgetMs: number; now?: Date },
  deps: PurgeDeps,
  emailOf: (tenantId: string) => Promise<string | null>
): Promise<ClosuresResult> {
  const started = Date.now()
  const now = options.now ?? new Date()
  const timeLeft = () => options.budgetMs - (Date.now() - started)
  const out: ClosuresResult = { due: 0, claimed: 0, refused: 0, carried: 0, finished: 0, files: 0, waiting: 0, stoppedForBudget: false }
  const record = (tenantId: string, values: Record<string, unknown>) => db.from('account_deletions').update(values).eq('tenant_id', tenantId)

  // ---- 1. accounts whose date has passed are claimed, in the database, which checks the date itself ----
  const dueRead = await db.from('tenants').select('id').not('closing_at', 'is', null).lte('delete_after', now.toISOString()).is('purge_started_at', null).order('delete_after', { ascending: true }).limit(CLAIMS_PER_RUN)
  if (dueRead.error) throw new Error(`account closures: ${dueRead.error.code ?? 'the due accounts could not be listed'}`)
  const due = (dueRead.data ?? []) as Array<{ id: string }>
  out.due = due.length
  for (const tenant of due) {
    if (timeLeft() < RESERVE_MS) break
    const email = await emailOf(tenant.id).catch(() => null)
    const claim = await db.rpc('account_purge_claim', { p_tenant_id: tenant.id, p_notify_email: email })
    const answer = ((claim.data ?? []) as Array<{ claimed: boolean; reason: string }>)[0]
    if (!claim.error && answer?.claimed) {
      out.claimed++
      console.log(`[Account] the deletion of ${tenant.id} has started`)
    } else {
      out.refused++
      console.error(`[Account] the deletion of ${tenant.id} was refused (${claim.error?.code ?? answer?.reason ?? 'no answer'})`)
    }
  }

  // ---- 2. every deletion that is not finished is carried on from where it stands ----
  const openRead = await db.from('account_deletions').select(DELETION_COLUMNS).is('finished_at', null).order('purge_started_at', { ascending: true }).limit(OPEN_PER_RUN)
  if (openRead.error) throw new Error(`account closures: ${openRead.error.code ?? 'the open deletions could not be listed'}`)

  const carry = async (row: DeletionRow): Promise<Step> => {
    const tenantId = row.tenant_id
    const prefixes = tenantFilePrefixes(tenantId)

    if (!row.rows_deleted_at) {
      // Looked at once more here, before anything that cannot be undone: the business must be
      // closed, claimed and past its date. (If its row is already gone, only the record is left to finish.)
      const { data: found, error: readError } = await db.from('tenants').select('id, closing_at, delete_after, purge_started_at, is_demo').eq('id', tenantId).maybeSingle()
      if (readError) return 'waiting'
      const tenant = found as { id: string; closing_at: string | null; delete_after: string | null; purge_started_at: string | null; is_demo: boolean | null } | null
      if (tenant) {
        const pastDate = Boolean(tenant.closing_at && tenant.purge_started_at && tenant.delete_after && new Date(tenant.delete_after).getTime() <= now.getTime())
        if (!pastDate || tenant.is_demo) {
          console.error(`[Account] ${tenantId} has a deletion record but is not closed and past its date; nothing was deleted`)
          return 'waiting'
        }

        // the plan, if one is still running
        const { data: stored } = await db.from('subscriptions').select('tenant_id, status, stripe_subscription_id').eq('tenant_id', tenantId).maybeSingle()
        const plan = stored as { status: string | null; stripe_subscription_id: string | null } | null
        if (plan?.stripe_subscription_id && subscriptionLive(plan.status)) {
          if (!deps.plan) {
            console.error(`[Account] ${tenantId} still has a plan and billing is not set up here; its deletion waits`)
            return 'waiting'
          }
          try {
            await deps.plan.cancelNow(plan.stripe_subscription_id)
          } catch (error) {
            if (!alreadyGone(error)) {
              console.error(`[Account] the plan of ${tenantId} could not be ended (${nameOf(error)}); its deletion waits`)
              return 'waiting'
            }
          }
        }

        // the files, folder by folder
        if (!row.files_done_at) {
          if (deps.storage) {
            let deleted = row.files_deleted ?? 0
            for (const prefix of prefixes) {
              for (;;) {
                if (timeLeft() < RESERVE_MS) return 'more'
                const keys = (await deps.listFiles(tenantId, prefix, KEYS_PER_LIST)).filter((key) => key.startsWith(prefix))
                if (keys.length === 0) break
                const gone = await deps.deleteFiles(keys)
                deleted += gone
                out.files += gone
                await record(tenantId, { files_deleted: deleted })
                if (gone === 0) {
                  console.error(`[Account] files of ${tenantId} could not be deleted; its deletion waits`)
                  return 'waiting'
                }
              }
            }
          } else {
            console.warn(`[Account] file storage is not set up here: no files were looked for (${tenantId})`)
          }
          await record(tenantId, { files_done_at: new Date().toISOString() })
        }

        // the rows, a batch at a time; the database checks the date again at every step
        for (;;) {
          if (timeLeft() < RESERVE_MS) return 'more'
          const step = await db.rpc('account_purge_step', { p_tenant_id: tenantId, p_batch: ROWS_PER_STEP })
          if (step.error) {
            console.error(`[Account] rows of ${tenantId} could not be deleted (${step.error.code ?? 'no code'}); its deletion waits`)
            return 'waiting'
          }
          if (step.data === 'done') break
        }
      } else {
        const step = await db.rpc('account_purge_step', { p_tenant_id: tenantId, p_batch: ROWS_PER_STEP })
        if (step.error) return 'waiting'
      }
    }

    // the sign-ins
    const ids = row.user_ids ?? []
    if (ids.length > 0) {
      const left: string[] = []
      for (const id of ids) {
        const { error } = await db.auth.admin.deleteUser(id)
        if (error && !noSuchUser(error as { status?: number; code?: string })) left.push(id)
      }
      await record(tenantId, { user_ids: left })
      if (left.length > 0) {
        console.error(`[Account] ${left.length} sign-in(s) of ${tenantId} could not be deleted; its deletion waits`)
        return 'waiting'
      }
    }

    // the last email, then the address is wiped
    if (row.notify_email) {
      let sent = false
      if (deps.emailConfigured) sent = await deps.emailDeleted(row.notify_email).catch(() => false)
      const since = row.rows_deleted_at ? now.getTime() - new Date(row.rows_deleted_at).getTime() : 0
      if (!sent && deps.emailConfigured && since < EMAIL_GIVE_UP_MS) {
        console.error(`[Account] the last email for ${tenantId} could not be sent; it is tried again tomorrow`)
        return 'waiting'
      }
    }
    await record(tenantId, { notify_email: null, user_ids: [], finished_at: new Date().toISOString() })
    console.log(`[Account] ${tenantId} has been deleted`)
    return 'finished'
  }

  for (const row of (openRead.data ?? []) as DeletionRow[]) {
    if (timeLeft() < RESERVE_MS) {
      out.stoppedForBudget = true
      break
    }
    out.carried++
    let step: Step
    try {
      step = await carry(row)
    } catch (error) {
      console.error(`[Account] the deletion of ${row.tenant_id} stopped (${nameOf(error)}); it is carried on tomorrow`)
      step = 'waiting'
    }
    if (step === 'finished') out.finished++
    else if (step === 'waiting') out.waiting++
    else {
      out.stoppedForBudget = true
      break
    }
  }
  return out
}
