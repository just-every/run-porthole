import { dashboardBody } from '../porthole/dashboards/model'
import { customEvent, eventDigest } from '../porthole/events/model'
import { canonical, sha256 } from '../porthole/ingest/model'
import { hostDefinition } from '../porthole/monitors/types/host-heartbeat'
import { validateBody } from '../porthole/objects/schema'
import { definition as pipelineDefinition } from '../porthole/pipelines/model'
import { definitionInput as sloDefinition } from '../porthole/slos/model'
import { checkout, checkoutScope as scope, company, countMonitor, deploy, environment, hostMonitor, hosts, metric, nanos, source, team, traceId } from './scenario'

const rolloutId = '94222df4-6cc2-40aa-95a8-ff952437d4f9'
const dashboardId = '27366f4f-997d-427d-a4b2-9b6a01bb050d'

export async function seedWorkspace(db: D1Database, owner: { id: string; revision: number }, now: number) {
  const timeline = [
    [rolloutId, 'v412', deploy, 'Rolled out the recent-orders lookup to checkout.', now - 4 * 60_000, 'info'],
    ['70245ef1-568a-4135-b2e0-ecc07678c39d', 'latency', 'Checkout latency under investigation',
      'The recent-orders lookup exceeded its latency budget. Checkout still completed.', now - 60_000, 'warning'],
  ] as const
  const events = await Promise.all(timeline.map(async ([id, sourceId, title, text, time, severity]) => {
    const event = customEvent({ source: 'northstar-release-log', sourceId, title, text, service: checkout,
      environment, team, severity, occurredAt: nanos(time), correlationKey: traceId, tags: ['checkout'] })
    return db.prepare(`INSERT INTO porthole_custom_events
      (id,source,source_id,service,environment,team,occurred_ns,received_at,body,digest,actor_ref,actor_revision,state)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'active') ON CONFLICT(id) DO NOTHING`)
      .bind(id, event.source, event.sourceId, event.service, event.environment, event.team, event.occurredAt,
        now, canonical(event), await eventDigest(event), owner.id, owner.revision)
  }))
  const dashboard = dashboardBody({
    panels: [
      { id: 'latency', title: 'Checkout latency', signal: 'metrics', service: checkout, aggregate: 'average', metric, unit: 'ms', widget: 'timeseries' },
      { id: 'requests', title: 'Retained checkout spans', signal: 'traces', service: checkout, aggregate: 'p95', unit: 'ms' },
      { id: 'logs', title: 'Checkout logs', signal: 'logs', service: checkout, aggregate: 'count', unit: '', widget: 'log_stream' },
    ],
    variables: { team, environment }, range: { from: nanos(now - 15 * 60_000), through: nanos(now) },
    annotations: [], eventOverlays: [rolloutId],
  })
  const monitor = JSON.stringify(hostDefinition({
    type: 'host-heartbeat', signal: 'metrics', hosts,
    missedAfterSeconds: 120, pendingSeconds: 60, recoverySeconds: 60,
  }))
  const serviceId = (await sha256(new TextEncoder().encode(canonical([checkout, environment, team])))).slice(0, 32)
  const pipeline = pipelineDefinition({
    service: checkout, environment, team,
    processors: [{ type: 'enrich', values: { application: 'northstar-checkout' } }],
    metrics: [{ name: 'checkout.log.count' }],
  })
  const slo = sloDefinition({ type: 'event-ratio', scope, sourceId: source, targetPpm: 990_000, latencyMs: 500, exclusions: [] })

  await db.batch([
    ...events,
    db.prepare(`INSERT INTO porthole_event_filters (id,owner_ref,name,definition,revision,state,created_at)
      VALUES (?,?,?,?,1,'active',?) ON CONFLICT(id) DO NOTHING`)
      .bind('c557495f-11ac-4c8a-8322-1659a0a6576b', owner.id, 'Checkout changes', JSON.stringify({ service: checkout, environment, team }), now),
    db.prepare(`INSERT INTO porthole_dashboards (id,name,scope,body,revision,state,created_at,updated_at)
      VALUES (?,?,?,?,1,'active',?,?) ON CONFLICT(id) DO NOTHING`)
      .bind(dashboardId, company + ' checkout', JSON.stringify(scope), JSON.stringify(dashboard), now, now),
    db.prepare(`INSERT INTO porthole_objects (id,kind,name,scope,body,revision,state,created_at,updated_at)
      VALUES (?,'monitor',?,?,?,1,'active',?,?),(?,'monitor',?,?,?,1,'active',?,?),
        (?,'repair',?,?,?,1,'inactive',?,?) ON CONFLICT(id) DO NOTHING`)
      .bind(hostMonitor, 'Checkout worker heartbeat', JSON.stringify(scope), monitor, now, now,
        countMonitor, 'Checkout log volume', JSON.stringify(scope),
        JSON.stringify(validateBody('monitor', { signal: 'logs', operator: 'above', threshold: 1, windowSeconds: 600 })), now, now,
        '052a8c17-bcc7-4ef8-9b6d-f494c401ad3d', 'Review checkout rollback', JSON.stringify(scope),
        JSON.stringify(validateBody('repair', { steps: [{ kind: 'rollback', target: checkout, revision: 'v411' }], expiresAt: now + 3_600_000 })), now, now),
    db.prepare(`INSERT INTO porthole_host_monitor_versions (object_id,revision,name,scope,body,created_at)
      SELECT id,revision,name,scope,body,created_at FROM porthole_objects WHERE id=? AND revision=1
      ON CONFLICT(object_id,revision) DO NOTHING`).bind(hostMonitor),
    db.prepare(`INSERT INTO porthole_service_versions
      (id,service,environment,team,revision,owner_ref,repository,runbook,criticality,author_ref,created_at,state)
      VALUES (?,?,?,?,1,?,'','','critical',?,?,'active') ON CONFLICT(id,revision) DO NOTHING`)
      .bind(serviceId, checkout, environment, team, owner.id, owner.id, now),
    db.prepare(`INSERT INTO porthole_pipeline_versions (revision,definition,created_at,owner_id,state)
      VALUES (1,?,?,?,'active') ON CONFLICT(revision) DO NOTHING`).bind(JSON.stringify(pipeline), now, owner.id),
    db.prepare(`INSERT INTO porthole_slo_versions (id,revision,name,definition,owner_id,created_at,state)
      VALUES (?,1,?,?,?,?,'active') ON CONFLICT(id,revision) DO NOTHING`)
      .bind('27c4b61c-abbe-4cb3-9b1c-1aea59c8c76f', 'Checkout under 500 ms', JSON.stringify(slo), owner.id, now),
  ])
}
