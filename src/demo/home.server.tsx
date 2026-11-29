import type { Bindings } from '../auth.server'
import { searchEvents } from '../porthole/events/store'
import { readTelemetry } from '../porthole/ingest/read'
import { attributes } from '../porthole/services/model'
import { authority, fail } from '../porthole/security/authority'
import { traceGraph, type TraceRecord } from '../porthole/traces/graph'
import { AppBar } from '../ui/bar'
import { appDocument } from '../ui/document.server'
import { homeViews } from '../ui/home'
import { P95Strip } from '../ui/strip'
import { EvidenceCard, TraceCard } from '../ui/trace'
import type { Viewer } from '../ui/viewer'
import { Waterfall, type Span } from '../ui/waterfall'
import { checkout, company, environment, metric, team, traceId } from './scenario'

const toMs = (ns: string) => Number(BigInt(ns) / 1_000_000n)
const duration = (ms: number) => ms.toLocaleString('en-US') + ' ms'
const clock = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })
const detail = '/app/traces/' + traceId
const checkoutScope = { service: checkout, environment, team }
const explore = '/app/explore?' + new URLSearchParams({ signal: 'traces', ...checkoutScope })

async function retained<Row>(request: Request, env: Bindings, signal: string, filter: Record<string, string>) {
  const url = new URL('/api/porthole/v1/ingest/records', request.url)
  url.search = new URLSearchParams({ signal, ...filter }).toString()
  const response = await readTelemetry(new Request(url, { headers: request.headers }), env, { saveSnapshot: false })
  if (!response.ok) fail('demo_telemetry_unavailable', response.status)
  return (await response.json() as { records: Row[] }).records
}

interface Metric { event_time_ns: string; payload: { record: { asDouble: number } } }
interface Log { span_id: string; trace_id: string; payload: { record: { body?: { stringValue?: string } } } }
interface Profile {
  payload: {
    dictionary: { linkTable: { traceId?: string; spanId?: string }[] };
    record: { samples: { linkIndex: number; values: string[] }[] };
  };
}

export async function demoHome(request: Request, env: Bindings, viewer: Viewer) {
  const actor = await authority(request, env)
  const [records, points, logs, profiles, events] = await Promise.all([
    retained<TraceRecord>(request, env, 'traces', { trace: traceId }),
    retained<Metric>(request, env, 'metrics', { ...checkoutScope, metric }),
    retained<Log>(request, env, 'logs', { service: 'orders-db', environment, team: 'Data' }),
    retained<Profile>(request, env, 'profiles', { service: 'orders-db', environment, team: 'Data' }),
    searchEvents(env, actor, { ...checkoutScope, sourceId: 'v412' }, 1),
  ])
  if (!records.length) return appDocument('Traces · Porthole', <>
    <AppBar viewer={viewer} views={homeViews(viewer, '/app')} />
    <main className="trace-view" id="main"><TraceCard title="No retained checkout trace" facts={<a href={explore}>Explore telemetry</a>} /></main>
  </>)
  const graph = traceGraph(traceId, records, false)
  const root = graph.spans.find(span => !span.parentSpanId) ?? graph.spans[0]
  const selected = graph.spans.filter(span => span.depth > 1).reduce<typeof root | undefined>((slow, span) =>
    !slow || BigInt(span.durationNs) > BigInt(slow.durationNs) ? span : slow, undefined)
  const event = events.events[0]
  const query = attributes(selected)?.['db.query.text']
  const log = logs.find(row => row.trace_id === traceId && row.span_id === selected?.spanId)?.payload.record.body?.stringValue
  const samples = profiles.flatMap(({ payload }) => payload.record.samples.filter(sample => {
    const link = payload.dictionary.linkTable[sample.linkIndex]
    return link.traceId === traceId && link.spanId === selected?.spanId
  }))
  const cpuMs = toMs(samples.flatMap(sample => sample.values).reduce((sum, value) => sum + BigInt(value), 0n).toString())
  const start = toMs(graph.startTimeNs)
  const minute = 60_000
  const through = start + 2 * minute
  const from = through - 12 * minute
  const position = (ns: string) => (toMs(ns) - from) / (through - from)
  const spans: Span[] = graph.spans.map(span => ({
    id: span.spanId, team: span.team, service: span.service, depth: span.depth,
    start: toMs(span.startTimeNs) - start, end: toMs(span.endTimeNs) - start,
    tone: span === selected ? 'slow' : span.depth < 2 ? 'path' : 'done',
    guided: span.depth > 1, open: span === selected,
    ...(span === selected ? { details: <div className="evidence">
      {typeof query === 'string' && <EvidenceCard kind="query"><p className="code-box">{query}</p></EvidenceCard>}
      {log && <EvidenceCard kind="log"><p>{log}</p></EvidenceCard>}
      {samples.length > 0 && <EvidenceCard kind="profile"><p>{duration(cpuMs)} of sampled CPU time</p></EvidenceCard>}
      {event && <EvidenceCard kind="deploy"><p>{event.title}</p><a href={'/app/events/' + event.id}>Open deploy event</a></EvidenceCard>}
    </div> } : {}),
  }))
  const views = homeViews(viewer, '/app')
  views.splice(1, 0, { label: 'Services', href: '/app/services' }, { label: 'Dashboards', href: '/app/dashboards' })
  return appDocument('Traces · Porthole', <>
    <AppBar viewer={viewer} views={views} range={company} />
    <main className="trace-view" id="main">
      <P95Strip ticks={[0, 2, 4, 6, 8, 10, 12].map(offset => clock.format(from + offset * minute))}
        scale={[{ at: 1, label: '2,400 ms' }, { at: 0, label: '0' }]}
        points={points.map(point => ({ at: position(point.event_time_ns), ms: point.payload.record.asDouble }))}
        pin={event && { at: position(event.occurredAt), label: event.sourceId + ' deployed' }} />
      <TraceCard title={root.name} total={duration(toMs(graph.durationNs))} when={clock.format(start) + ' ET'}
        facts={<>{graph.spanCount} spans · {environment} · <a href={detail}>Trace details</a> · <a href={explore}>Explore telemetry</a> · <a href="/app/monitors">Monitors</a> · <a href="/app/notebooks">Notebooks</a></>} />
      <Waterfall label="Checkout trace waterfall" spans={spans} />
    </main>
  </>)
}
