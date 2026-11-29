import type { Bindings } from '../auth.server'
import { reconcileFollowUp } from '../porthole/follow-up/store'
import { observeHealth } from '../porthole/health/observe'
import { notebookBody } from '../porthole/notebooks/model'
import { evaluateMonitors } from '../porthole/recovery/monitors'
import { checkoutScope, countMonitor } from './scenario'

export async function seedInvestigation(env: Bindings, ownerId: string, now: number) {
  const existing = () => env.DB.prepare("SELECT id FROM porthole_monitor_evaluations WHERE object_id=? AND status='Firing' ORDER BY evaluated_at LIMIT 1")
    .bind(countMonitor).first<{ id: string }>()
  let evaluation = await existing()
  if (!evaluation) {
    await evaluateMonitors(env)
    evaluation = await existing()
  }
  if (!evaluation) throw new Error('Sample checkout monitor did not record a firing evaluation')
  const body = notebookBody({
    origin: { monitorId: countMonitor, revision: 1, evaluationId: evaluation.id },
    cells: [
      { id: 'observation', kind: 'text', text: 'The sample checkout completed in 2.31 seconds after v412. The recent-orders database lookup accounts for 1.84 seconds.' },
      { id: 'next', kind: 'text', text: 'Compare the checkout trace and deploy event. Review the rollback plan with the Checkout team before changing the service.' },
    ],
    comments: [],
  })
  await env.DB.prepare(`INSERT INTO porthole_notebooks (id,name,owner_ref,author_ref,scope,body,revision,state,created_at,updated_at)
    VALUES (?,?,?,?,?,?,1,'active',?,?) ON CONFLICT(id) DO NOTHING`)
    .bind('73d832bc-875c-4ab9-97cf-5a8676c688e8', 'Checkout slowdown after v412', ownerId, ownerId,
      JSON.stringify(checkoutScope), JSON.stringify(body), now, now).run()
  await reconcileFollowUp(env, await observeHealth(env))
}
