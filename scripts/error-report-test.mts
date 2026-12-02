// T-225 (E3): send ONE test event to the error tracker, with the product's own sender, and say what
// the tracker answered. For the owner, once, after making the tracker's project:
//
//   SENTRY_DSN='<the project's DSN>' npx tsx scripts/error-report-test.mts
//
// The DSN is read from the setting and is never printed (only the tracker's host is). Nothing of
// the product is touched: no database, no server, no customer. The event is an error named
// "TestEvent" at "owner test", in the environment "test", so it is easy to find and to delete.
//
// It is the same envelope the web app and the worker send (packages/shared/src/error-report.ts),
// posted here by hand so that the tracker's answer can be shown: the sender itself never reports
// back whether an event was taken.
import { buildErrorEnvelope, parseDsn } from '../packages/shared/src/error-report'

const dsn = process.env.SENTRY_DSN
const target = parseDsn(dsn)
if (!target) {
  console.error('SENTRY_DSN is not set, or is not a DSN (https://<public key>@<host>/<project id>). Nothing was sent.')
  process.exit(1)
}

const error = Object.assign(new Error('A test event sent by the owner. Reach me at owner@example.com or +1 (415) 555-0132: neither should be readable in the tracker.'), { name: 'TestEvent' })
const envelope = buildErrorEnvelope(dsn, error, { where: 'owner test', environment: 'test', tags: { sent_by: 'scripts/error-report-test.mts' } })
if (!envelope) {
  console.error('The event could not be built. Nothing was sent.')
  process.exit(1)
}

try {
  const response = await fetch(envelope.url, { method: 'POST', headers: envelope.headers, body: envelope.body, signal: AbortSignal.timeout(10_000) })
  if (response.ok) {
    console.log(`Sent to ${target.host}: the tracker answered ${response.status}. Look for "TestEvent" under Issues (environment "test").`)
    console.log('Its message should read "… Reach me at [email] or [number]: …". If the address or the number is readable there, tell the developer.')
  } else {
    console.error(`The tracker at ${target.host} answered ${response.status}. Nothing was stored. (401 or 403: the DSN is wrong or the project was deleted. 429: the project is over its quota.)`)
    process.exit(1)
  }
} catch (error) {
  console.error(`The tracker at ${target.host} could not be reached (${error instanceof Error ? error.name : 'unknown error'}).`)
  process.exit(1)
}
