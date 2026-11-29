import { ingestResponse, drainIngest } from '../porthole/ingest/http'
import { collectorHeartbeat } from '../porthole/health/heartbeat'
import { seedInvestigation } from './investigation'
import { newSecret, secretHash } from '../porthole/credentials/policy'
import type { Bindings } from '../auth.server'
import { checkout, company, environment, hosts, metric, nanos, services, source, team, traceId } from './scenario'

const instrument = { name: 'northstar-market', version: '1.0.0' }
const attrs = (values: Record<string, string | number>) => Object.entries(values).map(([key, value]) =>
  ({ key, value: typeof value === 'string' ? { stringValue: value } : { intValue: String(value) } }))
const resource = (service: string, ownerTeam = team, version = 'v412') => ({
  attributes: attrs({ 'service.name': service, 'service.version': version, 'team.name': ownerTeam, 'deployment.environment.name': environment }),
})

function telemetry(now: number) {
  const started = now - 120_000
  const spanIds = Array.from({ length: 7 }, (_, index) => (index + 0xe4).toString(16).padStart(16, '0'))
  const span = (index: number, name: string, kind: number, offset: number, end: number, parent?: number, attributes = attrs({})) => ({
    traceId, spanId: spanIds[index], ...(parent === undefined ? {} : { parentSpanId: spanIds[parent] }),
    name, kind, startTimeUnixNano: nanos(started + offset), endTimeUnixNano: nanos(started + end), attributes,
  })
  const spans = [
    ['api-gateway', 'Edge', span(0, 'POST /checkout', 2, 0, 2310, undefined, attrs({ 'http.route': '/checkout', 'http.response.status_code': 200 }))],
    ['auth-svc', 'Identity', span(1, 'Validate customer session', 2, 12, 52, 0)],
    [checkout, team, span(2, 'Submit order', 2, 52, 2302, 0, attrs({ 'http.route': '/checkout', 'http.response.status_code': 200 }))],
    ['inventory-svc', 'Inventory', span(3, 'Reserve items', 2, 60, 180, 2)],
    ['orders-db', 'Data', span(4, 'Find recent orders', 3, 180, 2020, 2, attrs({ 'db.system.name': 'postgresql', 'db.operation.name': 'SELECT', 'db.collection.name': 'orders',
      'db.query.text': 'SELECT id, status, total FROM orders WHERE customer_id = $1 AND created_at > $2' }))],
    ['payments-svc', 'Payments', span(5, 'Authorize payment', 2, 2040, 2250, 2)],
    ['support-svc', 'Support', {
      ...span(6, 'Generate order status summary', 3, 2340, 2390),
      traceId: '1682da3adc1248d8b64490e1d48b597e',
      attributes: attrs({ 'gen_ai.provider.name': 'openai', 'gen_ai.operation.name': 'chat', 'gen_ai.request.model': 'gpt-4o-mini',
        'gen_ai.usage.input_tokens': 358, 'gen_ai.usage.output_tokens': 72, 'porthole.gen_ai.feature': 'order-status' }),
    }],
  ] as const
  const log = (after: number, message: string, severityText: string, index: number) => ({
    timeUnixNano: nanos(started + after), severityText, traceId, spanId: spanIds[index], body: { stringValue: message },
  })
  const logs = [
    [checkout, team, [log(52, 'Checkout submitted for 3 items', 'INFO', 2), log(2302, 'Checkout finished after 2250 ms', 'INFO', 2)]],
    ['orders-db', 'Data', [log(2020, 'Recent orders query exceeded its latency budget (1840 ms)', 'WARN', 4)]],
    ['payments-svc', 'Payments', [log(2250, 'Payment authorization completed in 210 ms', 'INFO', 5)]],
  ] as const

  return {
    traces: { resourceSpans: spans.map(([service, ownerTeam, record]) => ({
      resource: resource(service, ownerTeam), scopeSpans: [{ scope: instrument, spans: [record] }],
    })) },
    logs: { resourceLogs: logs.map(([service, ownerTeam, logRecords]) => ({
      resource: resource(service, ownerTeam), scopeLogs: [{ scope: instrument, logRecords }],
    })) },
    metrics: { resourceMetrics: [{ resource: resource(checkout), scopeMetrics: [{ scope: instrument, metrics: [{
      name: metric, unit: 'ms', gauge: { dataPoints: [184, 212, 198, 430, 980, 2250].map((value, index) => ({
        timeUnixNano: nanos(started - (5 - index) * 60_000), asDouble: value,
      })) },
    }] }] }] },
    profiles: {
      dictionary: {
        mappingTable: [{}, { memoryStart: '100', memoryLimit: '200', filenameStrindex: 3 }],
        locationTable: [{}, { mappingIndex: 1, address: '120', lines: [{ functionIndex: 1, line: '86' }] }],
        functionTable: [{}, { nameStrindex: 4 }], linkTable: [{}, { traceId, spanId: spanIds[4] }],
        stringTable: ['', 'cpu', 'nanoseconds', 'orders-db', 'orders.findRecent'],
        attributeTable: [{}], stackTable: [{}, { locationIndices: [1] }],
      },
      resourceProfiles: [{ resource: resource('orders-db', 'Data'), scopeProfiles: [{ scope: instrument, profiles: [{
        sampleType: { typeStrindex: 1, unitStrindex: 2 },
        samples: [{ stackIndex: 1, values: ['18000000', '27000000'], linkIndex: 1,
          timestampsUnixNano: [nanos(started + 220), nanos(started + 250)] }],
        timeUnixNano: nanos(started + 180), durationNano: '1840000000', period: '10000000',
        profileId: '5613d713e8164c3da93c197e44514030',
      }] }] }],
    },
  }
}

export async function seedTelemetry(env: Bindings, ownerId: string, now: number) {
  const credential = await env.DB.prepare('SELECT status FROM porthole_credentials WHERE id=?').bind(source).first<{ status: string }>()
  if (credential?.status === 'revoked') return

  const packets = Object.entries(telemetry(now))
  const existing = await env.DB.prepare('SELECT signal FROM porthole_ingest_batches WHERE source_id = ?').bind(source).all<{ signal: string }>()
  const missing = packets.filter(([signal]) => !existing.results.some(row => row.signal === signal))
  const secret = newSecret()
  const scope = { services, environments: [environment], teams: ['Edge', 'Identity', team, 'Inventory', 'Data', 'Payments', 'Support'],
    actions: ['telemetry.write'], signals: packets.map(([signal]) => signal) }
  await env.DB.prepare(`INSERT INTO porthole_credentials
    (id,name,class,custodian_id,secret_hash,prefix,last_four,scope,created_at,expires_at,requests_per_minute,accepted_bytes_per_minute,scanned_bytes_per_day,usd_micros_per_day)
    VALUES (?,?,'ingest',?,?,?,?,?,?,?,30,1048576,1,1)
    ON CONFLICT(id) DO UPDATE SET secret_hash=excluded.secret_hash,prefix=excluded.prefix,last_four=excluded.last_four,expires_at=excluded.expires_at`)
    .bind(source, company + ' sample collector', ownerId, await secretHash(secret), secret.slice(0, 10), secret.slice(-4), JSON.stringify(scope), now, Date.now() + 120_000).run()

  const submit = (path: string, body: unknown, extra: Record<string, string> = {}) => new Request(new URL(path, env.AUTH_ORIGIN), {
    method: 'POST',
    headers: { authorization: 'Bearer ' + secret, 'content-type': 'application/json', ...extra },
    body: JSON.stringify(body),
  })
  for (const [signal, body] of missing) {
    const response = await ingestResponse(submit('/v1/' + signal, body, { 'x-porthole-batch-id': 'northstar-sample' }), env)
    if (!response?.ok) throw new Error(`Sample ${signal} intake failed (${response?.status}): ${await response?.text()}`)
  }
  for (const hostId of hosts) {
    await collectorHeartbeat(submit('/api/v1/health/heartbeat', { collectorId: 'northstar-' + hostId, hostId, team, service: checkout, environment, signal: 'metrics' }), env)
  }
  await collectorHeartbeat(submit('/api/v1/health/heartbeat', { collectorId: 'northstar-checkout-logs', team, service: checkout, environment, signal: 'logs' }), env)
  const result = await drainIngest(env)
  if (result.pendingBatches) throw new Error('Sample telemetry is still pending')
  await seedInvestigation(env, ownerId, now)
  await env.DB.prepare("UPDATE porthole_credentials SET status='revoked',revoked_at=?,revision=revision+1 WHERE id=? AND status='active'")
    .bind(Date.now(), source).run()
}
