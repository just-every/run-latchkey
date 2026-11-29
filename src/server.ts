import {latchkeyAgentDoor} from './latchkey/agent-door/index.ts'
import {businessSettings} from './auth.server'
import { runRuleSchedule } from './latchkey/rules/scheduled.mjs'
import { withDemo } from './modules/demo/index.mjs'
import { demoUnlockResponse, seedDemo } from './demo'
import {expireTrash} from './latchkey/lifecycle/scheduled.mjs'
import { runReviewSchedule } from './latchkey/reviews/scheduled.mjs'
import { latchkeyResponse } from './latchkey/service'
import { rejectedResponse } from './base/rejected-response'
import start from '@tanstack/react-start/server-entry'
import { Hono } from 'hono'
import { dispatch } from './base/dispatch'
import { staticAssetResponse } from './base/static-assets'
import { deploymentHealth } from './base/deployment-health'
import { lobbyResponse } from './base/lobby'
import { setupStateResponse } from './base/setup-state'
import { authResponse, operatorAuth, runtimeBindings, type Bindings } from './auth.server'
import { identity } from './identity'

const api = new Hono<{ Bindings: Bindings }>()
api.get('/health', (context) => context.json({ status: 'ok', ...deploymentHealth(context.env) }))

// Start documents keep their own cache policy and add no-transform, so no proxy
// rewrites the HTML React hydrates (Cloudflare's email address obfuscation
// honours it; src/base/hydration/README.md).
function noTransform(response: Response): Response {
  const headers = new Headers(response.headers), policy = headers.get('cache-control')
  headers.set('cache-control', policy ? `${policy}, no-transform` : 'no-transform')
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

export default withDemo<Bindings, ExportedHandler<Bindings>>({
  async scheduled(controller, env) { await expireTrash(env.DB,controller.scheduledTime,env); await runReviewSchedule(env.DB, controller.scheduledTime); await runRuleSchedule(env.DB, controller.scheduledTime) },
  async fetch(request, env, execution) {
    const asset = await staticAssetResponse(request, env)
    if (asset) return asset
    const path = new URL(request.url).pathname
    if (path === '/mcp' || path === '/api/latchkey/mcp' || path.startsWith('/agents') || path === '/api/rer/agent-decisions' || path === '/api/rer/agent-policy' || path.startsWith('/.well-known/oauth-protected-resource')) {
      const agent = await latchkeyAgentDoor(runtimeBindings(env)).handle(request)
      if (agent) return agent
    }
    if (['/api/rer/business-settings', '/rer-business-logo', '/rer-business.css'].includes(path)) {
      const settings = await businessSettings(runtimeBindings(env)).handle(request)
      if (settings) return settings
    }
    const auth = await authResponse(request, env)
    if (auth) return auth
    if (path === '/api/latchkey/demo/unlock') return demoUnlockResponse(request, runtimeBindings(env))
    const vault = new URL(request.url).pathname.startsWith('/api/latchkey/') ? await latchkeyResponse(request, runtimeBindings(env), operatorAuth(runtimeBindings(env))) : null
    if (vault) return vault
    // The installed variant: the Lobby at / and the public claim state it reads.
    // Local dev serves the saved origin's data at its own port (RER_DEV_ORIGIN).
    const state = await setupStateResponse(request, runtimeBindings(env))
    if (state) return state
    const lobby = await lobbyResponse(request, runtimeBindings(env), identity)
    if (lobby) return lobby
    return rejectedResponse(request, await dispatch(request, () => api.fetch(request, env, execution), async () => noTransform(await start.fetch(request))))
  },
} satisfies ExportedHandler<Bindings>, { seed: seedDemo })
