import { operatorAuth, runtimeBindings, type Bindings } from './auth.server'
import { seedSample, type SampleSession } from './demo/sample.mjs'
import { latchkeyResponse } from './latchkey/service'

const profileName = 'latchkey-vault-profile'
const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }

export async function seedDemo(original: Bindings, { ownerEmail, now }: { ownerEmail: string; now: Date }) {
 if (original.RER_DEMO !== '1') return
 const env = runtimeBindings(original)
 const auth = operatorAuth(env)
 const owner = await auth.accounts.owner()
 if (!owner || owner.email !== ownerEmail || !auth.oneClick) throw new Error('Demo owner is missing')

 if (!await env.DB.prepare('SELECT 1 FROM rer_demo WHERE name=?').bind(profileName).first()) {
  const origin = env.AUTH_ORIGIN
  const internalHeaders = { host: new URL(origin).host, ...(env.RER_DEV_KEY ? { 'x-rer-dev-key': env.RER_DEV_KEY } : {}) }
  const emails = { owner: ownerEmail, member: 'maya@harborandpine.example', custodian: 'jules@harborandpine.example' }
  // Active sample people make sharing and recovery reviewable without sending invitations.
  const addMember = (email: string, name: string) => env.DB.prepare(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
   VALUES(?,?,?,'member','active',?) ON CONFLICT(email) DO NOTHING`).bind(crypto.randomUUID(), email, name, now.getTime())
  await env.DB.batch([addMember(emails.member, 'Maya Chen'), addMember(emails.custodian, 'Jules Park')])
  const withSession: SampleSession = async (role, work) => {
   const session = await auth.oneClick!.enter(new Request(`${origin}/auth/one-click`, { headers: internalHeaders }), { as: emails[role] })
   const cookie = session.cookie.split(';')[0]
   // Use the public write handlers without routing sample credentials through the network.
   const fetcher = async (url: string, init: RequestInit & { headers: Record<string, string> }) => {
    const request = new Request(url, { ...init, redirect: 'manual', headers: { ...init.headers, ...internalHeaders } })
    return (await latchkeyResponse(request, env, auth))!
   }
   try { return await work({ origin, cookie, fetcher }) }
   finally { await auth.signOut(new Request(`${origin}/auth/signout`, { method: 'POST', headers: { ...internalHeaders, origin, cookie } })) }
  }
  const credentials = await seedSample(withSession, env.DB, now)
  await env.DB.prepare('INSERT INTO rer_demo(name, value) VALUES(?, ?)').bind(profileName, JSON.stringify(credentials)).run()
 }
 await env.DB.prepare('INSERT INTO oa_first_run(singleton, completed_by, completed_at) VALUES(1, ?, ?) ON CONFLICT DO NOTHING').bind(owner.id, now.getTime()).run()
}

export async function demoUnlockResponse(request: Request, env: Bindings) {
 const url = new URL(request.url)
 if (env.RER_DEMO !== '1') return new Response(null, { status: 404, headers })
 if (request.method !== 'POST') return new Response(null, { status: 405, headers: { ...headers, allow: 'POST' } })
 if (url.origin !== env.AUTH_ORIGIN || url.search || request.headers.get('origin') !== env.AUTH_ORIGIN || request.headers.get('sec-fetch-site') === 'cross-site') {
  return new Response(null, { status: 403, headers })
 }
 const session = await demoOwnerSession(request, env)
 if (!session) return new Response(null, { status: 403, headers })
 const row = await env.DB.prepare(`SELECT d.value FROM rer_demo d JOIN lky_accounts a ON a.id=json_extract(d.value, '$.profile.account')
  WHERE d.name=? AND a.operator_id=?`).bind(profileName, session.operator.id).first<{ value: string }>()
 if (!row) return new Response(null, { status: 404, headers })
 return new Response(row.value, { headers: { ...headers, 'content-type': 'application/json' } })
}

export async function demoOwnerSession(request: Request, original: Bindings) {
 if (original.RER_DEMO !== '1') return null
 const env = runtimeBindings(original)
 const session = await operatorAuth(env).getSession(request)
 return session?.operator.role === 'owner' && session.operator.email === env.OWNER_EMAIL ? session : null
}
