import { createClient } from '@/lib/supabase/server'
import { NextResponse } from 'next/server'
import { jsonRoute } from '@/lib/api-route'

/**
 * POST /api/auth/signout
 * Signs out the current user and redirects to the login page.
 */
async function POST() {
  const supabase = await createClient()
  await supabase.auth.signOut()

  return NextResponse.redirect(new URL('/login', process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'), {
    status: 302,
  })
}

// T-222: every outcome of this route is JSON, a thrown error included (lib/api-route.ts)
const routePOST = jsonRoute(POST)
export { routePOST as POST }
