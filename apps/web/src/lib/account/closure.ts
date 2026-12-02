/**
 * T-225 (E1): closing an account, keeping it again, and deleting it for good (server only).
 *
 * CLOSE (`closeAccount`). The owner types the business's name exactly. Then, in this order:
 *   1. The plan is told not to renew. In Stripe this is `cancel_at_period_end: true` on the
 *      subscription, NOT an immediate cancel: nothing more is ever charged, the business keeps
 *      what it has paid for until the account goes, and (the reason it is this call) it can be
 *      turned back with one call if the account is kept inside the 14 days. An immediate cancel
 *      cannot be undone: keeping the account would always mean buying the plan again. If Stripe
 *      cannot be told, nothing is closed and the owner is asked to try again.
 *   2. The account is marked as closing and what takes new work is switched off, in one
 *      transaction in the database (`account_closure_begin`, migration 64): the website form and
 *      the quote link (`tenant_sites.is_active`, the switch every public route already reads, so
 *      no customer's path reads anything new), the assistant, WhatsApp and SMS. What was on is
 *      remembered. Estimates already sent still open.
 *   3. An email says the date the account is deleted and how to keep it.
 *
 * KEEP (`keepAccount`). `account_closure_undo` puts back exactly what closing switched off and
 * clears the marks; the plan is set to renew again if it is still running, and otherwise the
 * owner is told to pick a plan. Refused once the deletion has started.
 *
 * DELETE (`runAccountClosures`, in closure-purge.ts, for the daily job). Only for an account that
 * is closed and past its date, and that is checked in the database as well as here.
 *
 * Never closed or deleted: the example business, and a business that a platform admin's own
 * sign-in belongs to (the database refuses both).
 *
 * The webhook is not touched: Stripe reports the change to the subscription as it does when a
 * business cancels in Stripe's own portal, and lib/billing-sync.ts stores it as it always has
 * (`cancel_at`).
 */
import type Stripe from 'stripe'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  ACCOUNT_DATA,
  accountClosingEmail,
  accountDeletedEmail,
  accountKeptEmail,
  closeNameMatches,
  subscriptionLive,
  type AccountActor,
  type AccountEmail,
  type ClosePlanOutcome,
  type KeepPlanOutcome,
} from '@qolumns/shared'
import { isPostmarkConfigured, sendEmail } from '@/lib/postmark'
import { deleteFromR2, isR2Configured } from '@/lib/r2'
import { PLATFORM_ADMIN_ROLE } from '@/lib/roles'
import { getStripeClient, isStripeConfigured } from '@/lib/stripe'
import { runClosures, type ClosuresResult, type PurgeDeps } from './closure-purge'
import { ACCOUNT_SETTINGS_PATH, CLOSE_COPY, type ClosureView } from './copy'
import { listTenantFiles } from './tenant-files'

export { CLOSE_COPY }
export type { ClosureView, ClosuresResult }

export type AccountDb = Pick<SupabaseClient, 'from' | 'rpc' | 'auth'>

/** The three things closing asks of Stripe. A stand-in in tests; Stripe's own client in the app. */
export interface PlanPort {
  /** The plan runs to the end of what is paid for and does not renew. Can be turned back. */
  endAtPeriodEnd(subscriptionId: string): Promise<void>
  /** Turn that back: the plan renews as before */
  renewAgain(subscriptionId: string): Promise<void>
  /** End the subscription now (when the account is deleted) */
  cancelNow(subscriptionId: string): Promise<void>
}

export function stripePlanPort(stripe: Stripe | null = isStripeConfigured() ? getStripeClient() : null): PlanPort | null {
  if (!stripe) return null
  return {
    endAtPeriodEnd: async (id) => void (await stripe.subscriptions.update(id, { cancel_at_period_end: true })),
    renewAgain: async (id) => void (await stripe.subscriptions.update(id, { cancel_at_period_end: false })),
    cancelNow: async (id) => void (await stripe.subscriptions.cancel(id)),
  }
}

export interface ClosureDeps {
  plan: PlanPort | null
  /** true when the email was handed to the email service */
  email: (to: string, message: AccountEmail, tag: string) => Promise<boolean>
  appUrl: string
}

export function closureDeps(): ClosureDeps {
  return {
    plan: stripePlanPort(),
    email: async (to, message, tag) => {
      if (!isPostmarkConfigured()) return false
      return (await sendEmail({ from: { kind: 'business' }, to, subject: message.subject, htmlBody: message.html, tag })).success
    },
    appUrl: (process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000').replace(/\/+$/, ''),
  }
}

interface TenantClosureRow {
  id: string
  name: string | null
  is_demo: boolean | null
  closing_at: string | null
  delete_after: string | null
  closed_by: string | null
  purge_started_at: string | null
}

const TENANT_COLUMNS = 'id, name, is_demo, closing_at, delete_after, closed_by, purge_started_at'

const viewOf = (row: Pick<TenantClosureRow, 'closing_at' | 'delete_after' | 'closed_by' | 'purge_started_at'>): ClosureView => ({
  closing: Boolean(row.closing_at),
  closedAt: row.closing_at,
  deleteAfter: row.closing_at ? row.delete_after : null,
  closedBy: row.closing_at ? (row.closed_by === 'admin' ? 'admin' : 'owner') : null,
  deletionStarted: Boolean(row.purge_started_at),
})

async function readTenant(db: AccountDb, tenantId: string): Promise<TenantClosureRow | null> {
  const { data } = await db.from('tenants').select(TENANT_COLUMNS).eq('id', tenantId).maybeSingle()
  const row = data as TenantClosureRow | null
  return row && row.id === tenantId ? row : null
}

/** Where an account stands, and the name that closing asks for. Null when there is no such business. */
export async function readClosure(db: AccountDb, tenantId: string): Promise<{ view: ClosureView; businessName: string } | null> {
  const row = await readTenant(db, tenantId)
  return row ? { view: viewOf(row), businessName: (row.name ?? '').trim() } : null
}

/**
 * The address the account signs in with (the business's first account). Closing and deleting are
 * told to that address, not to the "notification email" of Settings, which may be a shared inbox.
 */
export async function accountEmailOf(db: AccountDb, tenantId: string): Promise<string | null> {
  const { data } = await db.from('user_profiles').select('id, tenant_id').eq('tenant_id', tenantId).order('created_at', { ascending: true }).limit(1)
  const first = ((data ?? []) as Array<{ id: string; tenant_id: string }>)[0]
  if (!first || first.tenant_id !== tenantId) return null
  const { data: found } = await db.auth.admin.getUserById(first.id)
  return found?.user?.email ?? null
}

interface PlanRow {
  status: string | null
  stripe_subscription_id: string | null
  cancel_at: string | null
}

async function readPlan(db: AccountDb, tenantId: string): Promise<PlanRow | null> {
  const { data } = await db.from('subscriptions').select('tenant_id, status, stripe_subscription_id, cancel_at').eq('tenant_id', tenantId).maybeSingle()
  return (data as PlanRow | null) ?? null
}

/** A plan Stripe is still running for this business, or null */
const livePlan = (plan: PlanRow | null): string | null => (plan && subscriptionLive(plan.status) && plan.stripe_subscription_id ? plan.stripe_subscription_id : null)

export type CloseRefusal = 'name' | 'already' | 'demo' | 'platform_admin' | 'not_found' | 'billing' | 'failed'

export type CloseResult = { ok: true; view: ClosureView; plan: ClosePlanOutcome; emailed: boolean } | { ok: false; why: CloseRefusal; message: string; view?: ClosureView }

const CLOSE_REFUSALS: Record<CloseRefusal, string> = {
  name: CLOSE_COPY.wrongName,
  already: CLOSE_COPY.already,
  demo: CLOSE_COPY.demo,
  platform_admin: CLOSE_COPY.platformAdmin,
  not_found: CLOSE_COPY.failed,
  billing: CLOSE_COPY.billing,
  failed: CLOSE_COPY.failed,
}

const refuse = (why: CloseRefusal, view?: ClosureView): CloseResult => ({ ok: false, why, message: CLOSE_REFUSALS[why], ...(view && { view }) })

/**
 * Close an account. `confirmName` must be the business's name, exactly, whoever asks: the owner
 * in Settings, or a platform admin for it.
 */
export async function closeAccount(db: AccountDb, input: { tenantId: string; by: AccountActor; confirmName: unknown }, deps: ClosureDeps = closureDeps()): Promise<CloseResult> {
  const tenant = await readTenant(db, input.tenantId)
  if (!tenant) return refuse('not_found')
  if (!closeNameMatches(input.confirmName, tenant.name)) return refuse('name')
  if (tenant.closing_at) return refuse('already', viewOf(tenant))
  // (the database refuses these two as well; asked here first so that Stripe is not told for nothing)
  if (tenant.is_demo) return refuse('demo')
  const { data: profiles } = await db.from('user_profiles').select('id, role, tenant_id').eq('tenant_id', input.tenantId)
  if (((profiles ?? []) as Array<{ role?: string | null }>).some((profile) => profile.role === PLATFORM_ADMIN_ROLE)) return refuse('platform_admin')

  // 1. the plan does not renew
  const stored = await readPlan(db, input.tenantId)
  const subscriptionId = livePlan(stored)
  let plan: ClosePlanOutcome = 'no_plan'
  if (subscriptionId) {
    if (stored?.cancel_at) plan = 'already_ending'
    else {
      if (!deps.plan) return refuse('billing')
      try {
        await deps.plan.endAtPeriodEnd(subscriptionId)
        plan = 'will_not_renew'
      } catch (error) {
        console.error(`[Account] Stripe could not be told to end the plan of ${input.tenantId} (${error instanceof Error ? error.name : 'unknown error'})`)
        return refuse('billing')
      }
    }
  }

  // 2. the marks and the switches, in one transaction
  const begun = await db.rpc('account_closure_begin', { p_tenant_id: input.tenantId, p_closed_by: input.by, p_days: ACCOUNT_DATA.closeUndoDays, p_state: { plan } })
  const answer = ((begun.data ?? []) as Array<{ started: boolean; reason: string; closing_since: string | null; deletes_after: string | null }>)[0]
  if (begun.error || !answer?.started) {
    // what Stripe was told is taken back: the account is not closing
    if (plan === 'will_not_renew' && subscriptionId) {
      await deps.plan?.renewAgain(subscriptionId).catch((error) => console.error(`[Account] The plan of ${input.tenantId} was set to end and could not be set back (${error instanceof Error ? error.name : 'unknown error'})`))
    }
    if (begun.error) console.error(`[Account] ${input.tenantId} could not be closed (${begun.error.code ?? 'no code'})`)
    const reason = answer?.reason
    if (reason === 'already') return refuse('already', viewOf({ closing_at: answer!.closing_since, delete_after: answer!.deletes_after, closed_by: null, purge_started_at: null }))
    return refuse(reason === 'demo' ? 'demo' : reason === 'platform_admin' ? 'platform_admin' : reason === 'not_found' ? 'not_found' : 'failed')
  }
  const view: ClosureView = { closing: true, closedAt: answer.closing_since, deleteAfter: answer.deletes_after, closedBy: input.by, deletionStarted: false }
  // ids and dates only
  console.log(`[Account] ${input.tenantId} closed by ${input.by}; it is deleted after ${answer.deletes_after}`)

  // 3. the email (the account is closed whether or not it goes)
  let emailed = false
  try {
    const to = await accountEmailOf(db, input.tenantId)
    if (to && answer.deletes_after) {
      emailed = await deps.email(to, accountClosingEmail({ businessName: (tenant.name ?? '').trim(), deleteAfter: answer.deletes_after, settingsUrl: `${deps.appUrl}${ACCOUNT_SETTINGS_PATH}`, by: input.by, plan }), 'account-closing')
    }
  } catch (error) {
    console.error(`[Account] The closing email for ${input.tenantId} could not be sent (${error instanceof Error ? error.name : 'unknown error'})`)
  }
  return { ok: true, view, plan, emailed }
}

export type KeepRefusal = 'not_closing' | 'too_late' | 'not_found' | 'failed'

export type KeepResult = { ok: true; view: ClosureView; plan: KeepPlanOutcome; emailed: boolean } | { ok: false; why: KeepRefusal; message: string }

const KEEP_REFUSALS: Record<KeepRefusal, string> = {
  not_closing: CLOSE_COPY.notClosing,
  too_late: CLOSE_COPY.tooLate,
  not_found: CLOSE_COPY.keepFailed,
  failed: CLOSE_COPY.keepFailed,
}

/** "Keep my account": undo a closing. Clears the marks and puts back what closing switched off. */
export async function keepAccount(db: AccountDb, input: { tenantId: string; by: AccountActor }, deps: ClosureDeps = closureDeps()): Promise<KeepResult> {
  const undone = await db.rpc('account_closure_undo', { p_tenant_id: input.tenantId })
  const answer = ((undone.data ?? []) as Array<{ kept: boolean; reason: string; state: { plan?: string } | null }>)[0]
  if (undone.error || !answer?.kept) {
    if (undone.error) console.error(`[Account] ${input.tenantId} could not be kept (${undone.error.code ?? 'no code'})`)
    const why: KeepRefusal = answer?.reason === 'not_closing' ? 'not_closing' : answer?.reason === 'too_late' ? 'too_late' : answer?.reason === 'not_found' ? 'not_found' : 'failed'
    return { ok: false, why, message: KEEP_REFUSALS[why] }
  }
  console.log(`[Account] ${input.tenantId} kept by ${input.by}`)

  // the plan: renew again if closing was what stopped it and it is still running
  const before = answer.state?.plan
  const subscriptionId = livePlan(await readPlan(db, input.tenantId))
  let plan: KeepPlanOutcome = 'no_plan'
  if (before === 'will_not_renew') {
    if (!subscriptionId) plan = 'ended'
    else {
      try {
        if (!deps.plan) throw new Error('billing is not set up')
        await deps.plan.renewAgain(subscriptionId)
        plan = 'carries_on'
      } catch (error) {
        console.error(`[Account] The plan of ${input.tenantId} could not be set to renew again (${error instanceof Error ? error.name : 'unknown error'})`)
        plan = 'not_resumed'
      }
    }
  } else if (before === 'already_ending') plan = subscriptionId ? 'still_ending' : 'ended'

  let emailed = false
  try {
    const [to, tenant] = [await accountEmailOf(db, input.tenantId), await readTenant(db, input.tenantId)]
    if (to) emailed = await deps.email(to, accountKeptEmail({ businessName: (tenant?.name ?? '').trim(), settingsUrl: `${deps.appUrl}${ACCOUNT_SETTINGS_PATH}`, plan }), 'account-kept')
  } catch (error) {
    console.error(`[Account] The "open again" email for ${input.tenantId} could not be sent (${error instanceof Error ? error.name : 'unknown error'})`)
  }
  return { ok: true, view: { closing: false, closedAt: null, deleteAfter: null, closedBy: null, deletionStarted: false }, plan, emailed }
}

/** What the deletion uses outside the database: storage, Stripe, the sign-ins and the email service */
export function purgeDeps(closure: ClosureDeps = closureDeps()): PurgeDeps {
  return {
    storage: isR2Configured(),
    listFiles: listTenantFiles,
    deleteFiles: deleteFromR2,
    plan: closure.plan,
    emailDeleted: (to) => closure.email(to, accountDeletedEmail(), 'account-deleted'),
    emailConfigured: isPostmarkConfigured(),
  }
}

/**
 * The daily deletion of closed accounts whose date has passed, for the daily job (api/cron):
 *
 *     await runAccountClosures(supabase, { budgetMs })
 *
 * It works through the accounts that are due, and carries on with any it could not finish the
 * day before; it stops starting new work when `budgetMs` is used up, and the next run carries on
 * from there. The steps and their order are in closure-purge.ts.
 */
export function runAccountClosures(supabase: AccountDb, options: { budgetMs: number; now?: Date; deps?: PurgeDeps }): Promise<ClosuresResult> {
  return runClosures(supabase, { budgetMs: options.budgetMs, now: options.now }, options.deps ?? purgeDeps(), (tenantId) => accountEmailOf(supabase, tenantId))
}
