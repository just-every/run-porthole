import {queuedEntrypoint} from '@runeditrun/rer/queued-entry';
const queued=await queuedEntrypoint(import.meta.url,'verify:runtime');if(queued!==null)process.exit(queued);
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import { execFile, execFileSync } from 'node:child_process'
import { createServer } from 'node:net'
import { mkdtemp, readFile, rm, mkdir, writeFile, readdir, copyFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import {promisify} from 'node:util'
const execute=promisify(execFile)
if(process.env.PORTHOLE_STANDARD_ANALYTICAL_ONLY==='1'){const {standardAnalyticalJourney}=await import('./porthole/standard-reads.mjs');await standardAnalyticalJourney();process.exit(0)}
if(process.env.PORTHOLE_GENAI_CONTENT_ONLY==='1'){const {nativeGenaiContentRefusalJourney}=await import('./porthole/archive.mjs');await nativeGenaiContentRefusalJourney();process.exit(0)}
if(process.env.PORTHOLE_MAIL_ONLY==='1'){const {recipientMailJourney}=await import('./porthole/health.mjs');await recipientMailJourney();process.exit(0)}
if(process.env.PORTHOLE_GENAI_ANALYTICAL_ONLY==='1'){const {genaiAnalyticalJourney}=await import('./porthole/genai.mjs');await genaiAnalyticalJourney();process.exit(0)}
if(process.env.PORTHOLE_LOG_CLUSTERS_ANALYTICAL_ONLY==='1'){const {logClusterAnalyticalJourney}=await import('./porthole/log-clusters.mjs');await logClusterAnalyticalJourney();process.exit(0)}
if(process.env.PORTHOLE_METRIC_UNITS_ONLY==='1'){const {metricRangeQualificationJourney}=await import('./porthole/analytics.mjs');await metricRangeQualificationJourney();process.exit(0)}
if(process.env.PORTHOLE_ANALYTICAL_ONLY==='1'){const {analyticalConnectionJourney}=await import('./porthole/analytics.mjs');await analyticalConnectionJourney();process.exit(0)}

// Standalone journeys own their runtime and HTTP transport. Load Wrangler only
// for the emitted-Worker harness; its import configures the global dispatcher.
const {emittedWorker,runtimeTransport}=await import('./emitted-worker.mjs')

const socket = createServer()
await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve))
const port = socket.address().port
await new Promise(resolve => socket.close(resolve))
const inspectorSocket = createServer()
await new Promise(resolve => inspectorSocket.listen(0, '127.0.0.1', resolve))
const inspectorPort = inspectorSocket.address().port
await new Promise(resolve => inspectorSocket.close(resolve))
async function withPinnedClock(now, run) {
 const targets = await (await fetch(`http://127.0.0.1:${inspectorPort}/json`)).json()
 // Use Wrangler's own inspector transport with its required local origin.
 const {WebSocket:InspectorWebSocket}=createRequire(import.meta.resolve('wrangler/package.json'))('ws')
 const connection = new InspectorWebSocket(targets[0].webSocketDebuggerUrl,{origin:'http://localhost',handshakeTimeout:10000})
 await new Promise((resolve,reject) => {connection.addEventListener('open',resolve,{once:true});connection.addEventListener('error',reject,{once:true})})
 let next=0
 const command=(method,params={})=>new Promise((resolve,reject)=>{
  const id=++next
  const timer=setTimeout(()=>{connection.removeEventListener('message',receive);reject(Error('Inspector command timed out: '+method))},10000)
  const receive=event=>{const message=JSON.parse(event.data);if(message.id!==id)return;clearTimeout(timer);connection.removeEventListener('message',receive);message.error||message.result?.exceptionDetails?reject(Error(JSON.stringify(message))):resolve(message.result)}
  connection.addEventListener('message',receive);connection.send(JSON.stringify({id,method,params}))
 })
 let contextId,pinned=false
 const context=new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{connection.removeEventListener('message',receive);reject(Error('Worker execution context unavailable'))},10000)
  const receive=event=>{const message=JSON.parse(event.data);if(message.method!=='Runtime.executionContextCreated')return;clearTimeout(timer);connection.removeEventListener('message',receive);resolve(message.params.context.id)}
  connection.addEventListener('message',receive)
 })
 const evaluate=expression=>command('Runtime.evaluate',{expression,contextId})
 try {
  await command('Runtime.disable')
  const [,id]=await Promise.all([command('Runtime.enable'),context]);contextId=id
  await evaluate(`globalThis.__journeyDateNow=Date.now;Date.now=()=>${now}`);pinned=true
  return await run(at=>evaluate(`Date.now=()=>${at}`))
 } finally {if(pinned)await evaluate('Date.now=globalThis.__journeyDateNow;delete globalThis.__journeyDateNow');connection.close()}
}
// The installed homepage reads the claim state from D1: run the emitted Worker
// on its own migrated store, never the checkout's local data.
let persist = await mkdtemp(join(tmpdir(), 'foundation-runtime-'))
const stores=[persist]
const migrationEnv={...process.env,CI:'1',WRANGLER_SEND_METRICS:'false'}
const migrate=config=>execFileSync(process.execPath,['node_modules/wrangler/bin/wrangler.js','d1','migrations','apply','foundation','--local','--persist-to',persist,'--config',config],{stdio:'pipe',env:migrationEnv,maxBuffer:128*1024*1024})
const sql=async command=>{
 // Read the actual running Worker's D1 binding rather than starting another
 // Wrangler/Miniflare process for every assertion or session lookup. Fixture
 // writes still use the offline CLI, including the explicit restart drills.
 if(worker && /^\s*SELECT\b/i.test(command))return sql.read(command)
 return JSON.parse((await execute(process.execPath,['node_modules/wrangler/bin/wrangler.js','d1','execute','foundation','--local','--persist-to',persist,'--config','dist/server/wrangler.json','--json','--command',command],{encoding:'utf8',env:migrationEnv,maxBuffer:128*1024*1024})).stdout).flatMap(result=>result.results??[])
}
// Upgrade a real prior installation: Base first, then existing members, then
// the shipped product migrations through Wrangler's actual migration command.
const oldMigrations=join(persist,'previous-migrations');await mkdir(oldMigrations)
for(const name of (await readdir('migrations/core')).filter(name=>name<'0017')) await copyFile('migrations/core/'+name,join(oldMigrations,name))
const oldConfig=join(persist,'previous.json')
await writeFile(oldConfig,JSON.stringify({name:'justevery-porthole',compatibility_date:'2026-09-08',d1_databases:[{binding:'DB',database_name:'foundation',database_id:'local-foundation-only',migrations_dir:oldMigrations}]}))
migrate(oldConfig)
// The focused ingest shard first exercises the previous three-signal schema
// through public intake, then upgrades its populated real D1 to profiles.
const preProfilesMigrations=join(persist,'pre-profiles-migrations');await mkdir(preProfilesMigrations)
for(const name of (await readdir('migrations/core')).filter(name=>name<'0029'))await copyFile('migrations/core/'+name,join(preProfilesMigrations,name))
const preProfilesConfig=join(persist,'pre-profiles.json')
await writeFile(preProfilesConfig,JSON.stringify({name:'justevery-porthole',compatibility_date:'2026-09-08',d1_databases:[{binding:'DB',database_name:'foundation',database_id:'local-foundation-only',migrations_dir:preProfilesMigrations}]}))
const origin = `http://127.0.0.1:${port}`
// The emitted Worker's owner-claim setup token: a synthetic test value.
const setupToken = 'synthetic-runtime-setup-token-1234567890123456789'
let worker
// Snapshot the same live D1 used by HTTP without launching Wrangler for each read.
sql.read=async command=>(await (await worker.getD1Database('DB')).prepare(command).all()).results
let ownerEmail='owner@example.com'
let demoMode=false
let allOutput = ''
async function startWorker() {
 worker = await emittedWorker({config:'dist/server/wrangler.json',persist,port,inspectorPort,
  bindings:{AUTH_ORIGIN:origin,AUTH_LOCAL:'true',OWNER_EMAIL:ownerEmail,MAIL_FROM:'synthetic-porthole-4@example.com',SESSION_SECRET:'runtime-session-secret-1234567890123456',SETUP_TOKEN:setupToken,...(demoMode?{RER_DEMO:'1'}:{})},
  onLog:entry=>{allOutput+=entry.message+'\n'},
 })
 await worker.ready
}
async function stopWorker() {
 await worker?.dispose()
 worker=null
}
async function restartWorker(changeStorage) {
 await stopWorker(); if (changeStorage) await changeStorage(); await startWorker()
 assert.ok((await fetch(`${origin}/health`)).ok,'restarted emitted Worker is healthy')
}
const closeTransport=runtimeTransport()
const appHomeOnly=process.env.PORTHOLE_APP_HOME_ONLY==='1'
const checkDemo=appHomeOnly||process.env.PORTHOLE_CORE_ONLY==='1'
runtime: try {
  await startWorker()
  const health = await (await fetch(`${origin}/health`)).json()
  assert.equal(health.status, 'ok')
  assert.equal(health.ok, true)
  assert.deepEqual(Object.keys(health.deployment ?? {}).sort(), ['fingerprint', 'sourceSha', 'versionId'])
  const document = await fetch(origin)
  assert.equal(document.status, 200)
  const branding = JSON.parse(await readFile(new URL('../src/branding.json', import.meta.url)))
  assert.ok((await document.text()).includes(branding.name))
  for (const path of ['/missing', '/health/extra', '/api', '/api/missing']) {
    assert.equal((await fetch(`${origin}${path}`)).status, 404, path)
  }
  // A deployed installation must never accept demo or setup claims without its linked provider.
  for (const body of [{}, { token: 'wrong-setup-token' }]) {
    const claim = await fetch(`${origin}/auth/owner-claim`, {
      method: 'POST', headers: { origin, 'content-type': 'application/json', 'x-rer-demo': '1' },
      body: JSON.stringify(body), redirect: 'manual',
    })
    assert.equal(claim.status, 403)
    assert.deepEqual(await claim.json(), { error: 'provider_unlinked' })
    assert.equal(claim.headers.has('set-cookie'), false)
  }
  console.log('Installed owner claim rejects missing/wrong setup tokens and request demo flags')
  console.log('HTTP-001 passed against emitted local Worker: health, the installed homepage, HTTP and document 404s')
  // APP-HOME: the owner's first run on the emitted Worker. /app sits behind sign-in and setup, then serves the
  // trace view with every stylesheet it links.
  const form = (body, cookie) => ({ method: 'POST', redirect: 'manual', headers: { origin, 'content-type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) }, body: new URLSearchParams(body) })
  assert.equal((await fetch(`${origin}/app`, { redirect: 'manual' })).headers.get('location'), '/signin')
  const owner = await fetch(`${origin}/auth/bootstrap`, form({ token: setupToken, displayName: 'Runtime Owner', returnTo: '/setup' }))
  assert.equal(owner.status, 303)
  let cookie = owner.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
  await restartWorker(async()=>{
   await sql(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('${randomUUID()}','synthetic-porthole-10@example.com','Existing checkout administrator','admin','active',${Date.now()}),('${randomUUID()}','synthetic-porthole-11@example.com','Existing checkout analyst','member','active',${Date.now()})`)
   migrate(process.env.PORTHOLE_INGEST_ONLY==='1'?preProfilesConfig:'dist/server/wrangler.json')
  })
  assert.equal((await fetch(`${origin}/app`, { redirect: 'manual', headers: { cookie } })).headers.get('location'), '/setup')
  const setupPage=await fetch(`${origin}/setup`, { headers: { cookie } })
  assert.equal(setupPage.status,200)
  assert.match(await setupPage.text(),/Independent notices off — incomplete coverage/)
  if(!appHomeOnly && !process.env.PORTHOLE_SERVICES_ANALYTICAL_ONLY && !process.env.PORTHOLE_NETWORK_ONLY && !process.env.PORTHOLE_FLEET_ONLY && !process.env.PORTHOLE_COLLECTOR_INSTALL_ONLY && !process.env.PORTHOLE_HANDOVER_ONLY && !process.env.PORTHOLE_STANDARD_ONLY && !process.env.PORTHOLE_DATABASE_ONLY && !process.env.PORTHOLE_EVENTS_ONLY && !process.env.PORTHOLE_SERVICES_ONLY && !process.env.PORTHOLE_LOG_CLUSTERS_ONLY && !process.env.PORTHOLE_PIPELINES_ONLY && !process.env.PORTHOLE_GENAI_ONLY && !process.env.PORTHOLE_NOTEBOOKS_ONLY && !process.env.PORTHOLE_METRIC_RULES_ONLY && !process.env.PORTHOLE_SLO_ONLY && !process.env.PORTHOLE_ERASURE_ONLY && !process.env.PORTHOLE_API_ONLY && !process.env.PORTHOLE_DASHBOARD_ONLY && !process.env.PORTHOLE_EXPORT_ONLY && !process.env.PORTHOLE_MIGRATION_ONLY && !process.env.PORTHOLE_PROTOCOL_ONLY && !process.env.PORTHOLE_INGEST_ONLY && !process.env.PORTHOLE_ACCESS_ONLY && !process.env.PORTHOLE_TRACE_ONLY && (process.env.PORTHOLE_HEALTH_ONLY==='1' || !process.env.PORTHOLE_AUDIT_ONLY && !process.env.PORTHOLE_STOCK_ONLY)) {
   const {healthBrowser}=await import('./porthole/health.mjs')
   await healthBrowser({origin,cookie,name:'setup-notices-off',path:'/setup',contains:'Independent notices off — incomplete coverage'})
  }
  assert.equal((await fetch(`${origin}/setup`, form({ confirm: 'yes' }, cookie))).headers.get('location'), '/app')
  const home = await fetch(`${origin}/app`, { headers: { cookie } })
  assert.equal(home.status, 200)
  assert.match(home.headers.get('content-type'), /^text\/html/)
  const homeHtml = await home.text()
  if (checkDemo) assert.doesNotMatch(homeHtml, /class="fall-bar (?:done|slow)"/)
  const linked = [...homeHtml.matchAll(/<link rel="stylesheet" href="(\/[^"]+)"/g)].map(match => match[1])
  assert.ok(linked.length >= 2, 'the home links the theme and the look')
  for (const href of linked) {
    const sheet = await fetch(`${origin}${href}`)
    assert.equal(sheet.status, 200, href)
    for (const [, imported] of (await sheet.text()).matchAll(/@import url\('(\/[^']+)'\)/g)) assert.equal((await fetch(`${origin}${imported}`)).status, 200, imported)
  }
  // Obtain a valid native session from a second, independently bootstrapped
  // installation. Even with the same fixture secret, its account and session rows
  // belong only to its own store and cannot authenticate in the first one.
  const originalStore=persist
  const foreignStore=await mkdtemp(join(tmpdir(),'porthole-other-installation-'));stores.push(foreignStore)
  await restartWorker(async()=>{persist=foreignStore;migrate('dist/server/wrangler.json')})
  const foreignOwner=await fetch(origin+'/auth/bootstrap',form({token:setupToken,displayName:'Other installation owner'}))
  assert.equal(foreignOwner.status,303)
  const foreignCookie=foreignOwner.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ')
  assert.equal((await fetch(origin+'/auth/session',{headers:{cookie:foreignCookie}})).status,200)
  if (checkDemo) {
   // The tagged demo wrapper seeds after the native owner exists. Use the
   // isolated store, then check the same signed-in entry and its real trace.
   await restartWorker(()=>{demoMode=true})
   const demoHome=await fetch(origin+'/app',{redirect:'manual',headers:{cookie:foreignCookie}})
   assert.equal(demoHome.status,200)
   const html=await demoHome.text()
   const tracePath=html.match(/href="(\/app\/traces\/[a-f0-9]{32})"/)?.[1]
   assert.ok(tracePath && /class="fall-bar slow"/.test(html))
   const trace=await fetch(origin+tracePath.replace('/app/traces/','/api/porthole/v1/traces/'),{headers:{cookie:foreignCookie}})
   assert.equal(trace.status,200)
   assert.ok((await trace.json()).spans.some(span=>span.depth>1))
   const notebooks=await fetch(origin+'/api/porthole/v1/notebooks',{headers:{cookie:foreignCookie}})
   assert.equal(notebooks.status,200)
   assert.ok((await notebooks.json()).notebooks.length>0)
  }
  await restartWorker(()=>{persist=originalStore;demoMode=false})
  assert.equal((await fetch(origin+'/auth/session',{headers:{cookie:foreignCookie}})).status,401)
  if (appHomeOnly) {
   console.log('APP-HOME passed: demo lands on a retained trace and the ordinary install opens empty')
   break runtime
  }
  const {fixture}=await import('./porthole/fixture.mjs')
  const helpers=fixture({origin,sql,restartWorker,sessionSecret:'runtime-session-secret-1234567890123456'})
  cookie=await helpers.freshOwner()
  async function withEmptyDestination(run) {
   const savedStore=persist,savedOwner=ownerEmail
   const destination=await mkdtemp(join(tmpdir(),'porthole-archive-destination-'));stores.push(destination)
   try {
    await restartWorker(()=>{persist=destination;ownerEmail='synthetic-porthole-400@example.com';migrate('dist/server/wrangler.json')})
    const boot=await fetch(origin+'/auth/bootstrap',form({token:setupToken,displayName:'Destination owner'}))
    assert.equal(boot.status,303)
    let destinationCookie=boot.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ')
    await fetch(origin+'/setup',form({confirm:'yes'},destinationCookie))
    const destinationHelpers=fixture({origin,sql,restartWorker,sessionSecret:'runtime-session-secret-1234567890123456',ownerEmail})
    destinationCookie=await destinationHelpers.freshOwner()
    return await run({origin,cookie:destinationCookie,persist,...destinationHelpers,restartWorker})
   } finally {await restartWorker(()=>{persist=savedStore;ownerEmail=savedOwner})}
  }
  if(process.env.PORTHOLE_NETWORK_ONLY==='1') {
   const {networkJourney}=await import('./porthole/network.mjs')
   const {networkAnalyticalJourney}=await import('./porthole/analytics.mjs')
   let analytical
   try {
    await networkJourney({origin,restartWorker,withEmptyDestination,...helpers,onCaptured:()=>{
     analytical=networkAnalyticalJourney()
     // Observe rejection immediately while native assertions are still running.
     analytical.catch(()=>{})
    }})
   } finally {
    // Both proofs must finish, including cleanup, even if either one fails.
    await analytical
   }
  } else if(process.env.PORTHOLE_SERVICES_ANALYTICAL_ONLY==='1') {
   const {servicesAnalyticalJourney}=await import('./porthole/analytics.mjs')
   await servicesAnalyticalJourney()
  } else if(process.env.PORTHOLE_FLEET_ONLY==='1') {
   const {fleetJourney}=await import('./porthole/collector-install.mjs')
   await fleetJourney({origin,restartWorker,withEmptyDestination,withPinnedClock,...helpers})
  } else if(process.env.PORTHOLE_COLLECTOR_INSTALL_ONLY==='1') {
   const {collectorInstallJourney}=await import('./porthole/collector-install.mjs')
   const proof=await collectorInstallJourney({origin,restartWorker,withEmptyDestination,withPinnedClock,...helpers})
   const {collectorAnalyticalJourney}=await import('./porthole/analytics.mjs')
   await collectorAnalyticalJourney(proof)
  } else if(process.env.PORTHOLE_HANDOVER_ONLY==='1') {
   const {handoverJourney}=await import('./porthole/handover.mjs')
   await withEmptyDestination(destination=>handoverJourney({...destination,withEmptyDestination,sessionSecret:'runtime-session-secret-1234567890123456'}))
  } else if(process.env.PORTHOLE_STANDARD_ONLY==='1') {
   const {standardReadJourney}=await import('./porthole/standard-reads.mjs')
   await standardReadJourney({origin,cookie,restartWorker,withEmptyDestination,withPinnedClock,...helpers})
  } else if(process.env.PORTHOLE_DATABASE_ONLY==='1') {
   const {databaseJourney}=await import('./porthole/database.mjs')
   await databaseJourney({origin,cookie,restartWorker,withEmptyDestination,withPinnedClock,...helpers})
  } else if(process.env.PORTHOLE_EVENTS_ONLY==='1') {
   const {eventJourney}=await import('./porthole/events.mjs')
   await eventJourney({origin,restartWorker,withEmptyDestination,...helpers})
  } else if(process.env.PORTHOLE_LOG_CLUSTERS_ONLY==='1') {
   const {logClusterNativeJourney}=await import('./porthole/log-clusters.mjs')
   await logClusterNativeJourney({origin,restartWorker,withEmptyDestination,...helpers})
  } else if(process.env.PORTHOLE_SERVICES_ONLY==='1') {
   const {servicesJourney}=await import('./porthole/services.mjs')
   await servicesJourney({origin,restartWorker,withEmptyDestination,withPinnedClock,...helpers})
   const {routeInventory}=await import('./porthole/handoffs.mjs')
   await routeInventory({origin,cookie:await helpers.freshOwner()})
   const {servicesAnalyticalJourney}=await import('./porthole/analytics.mjs')
   await servicesAnalyticalJourney()
  } else if(process.env.PORTHOLE_PIPELINES_ONLY==='1') {
   const {pipelineJourney,pipelineReadJourney}=await import('./porthole/pipelines.mjs')
   await pipelineJourney({origin,cookie,restartWorker,withEmptyDestination,withPinnedClock,...helpers})
   await pipelineReadJourney({origin,restartWorker,...helpers})
   const {pipelineAnalyticalJourney}=await import('./porthole/pipelines-analytical.mjs')
   await pipelineAnalyticalJourney()
  } else if(process.env.PORTHOLE_HOST_HEARTBEAT_ONLY==='1') {
   const {hostHeartbeatJourney}=await import('./porthole/health.mjs')
   await hostHeartbeatJourney({origin,restartWorker,withPinnedClock,withEmptyDestination,...helpers})
  } else if(process.env.PORTHOLE_GENAI_ONLY==='1') {
   const {genaiJourney}=await import('./porthole/genai.mjs')
   await genaiJourney({origin,restartWorker,withEmptyDestination,...helpers})
  } else if(process.env.PORTHOLE_PUBLIC_DOCS_ONLY==='1') {
   const {publicDocsJourney}=await import('./porthole/public-docs.mjs')
   await publicDocsJourney({origin,cookie,...helpers})
  } else if(process.env.PORTHOLE_NOTEBOOKS_ONLY==='1') {
   const {notebookJourney}=await import('./porthole/notebooks.mjs')
   await notebookJourney({origin,restartWorker,withEmptyDestination,withPinnedClock,...helpers})
  } else if(process.env.PORTHOLE_LOG_SEARCH_ONLY==='1') {
   const {nativeLogSearchJourney}=await import('./porthole/explore.mjs')
   await nativeLogSearchJourney({origin,cookie})
  } else if(process.env.PORTHOLE_METRIC_RULES_ONLY==='1') {
   const {spanMetricJourney}=await import('./porthole/ingest.mjs')
   await spanMetricJourney({origin,restartWorker,withEmptyDestination,...helpers})
  } else if(process.env.PORTHOLE_SPLUNK_COLLECTOR_ONLY==='1') {
   const {splunkCollectorJourney}=await import('./porthole/migration-collector.mjs')
   const result=await splunkCollectorJourney({origin,cookie,restartWorker,...helpers})
   cookie=result.cookie
   const {cookie:privateSession,...qualification}=result
   console.log('Splunk collector qualification passed: '+JSON.stringify(qualification))
  } else if(process.env.PORTHOLE_SLO_ONLY==='1') {
   const {sloJourney}=await import('./porthole/health.mjs')
   await sloJourney({origin,withEmptyDestination,restartWorker,...helpers})
  } else if(process.env.PORTHOLE_FOLLOW_UP_ONLY==='1') {
   const {followUpJourney}=await import('./porthole/health.mjs')
   await followUpJourney({origin,cookie,restartWorker,withPinnedClock,withEmptyDestination,...helpers})
  } else if(process.env.PORTHOLE_ERASURE_ONLY==='1') {
   const {subjectErasureJourney}=await import('./porthole/archive.mjs')
   await subjectErasureJourney({origin,cookie,restartWorker,withEmptyDestination,withPinnedClock,...helpers})
  } else if(process.env.PORTHOLE_DASHBOARD_ONLY==='1') {
   const {dashboardJourney}=await import('./porthole/dashboards.mjs')
   await dashboardJourney({origin,cookie,restartWorker,withEmptyDestination,...helpers})
   const {metricRangeExplorationJourney}=await import('./porthole/explore.mjs')
   const metricRangeProof=await metricRangeExplorationJourney({origin,cookie:await helpers.freshOwner(),sql,restartWorker})
   const {nativeLogSearchJourney}=await import('./porthole/explore.mjs')
   await nativeLogSearchJourney({origin,cookie:await helpers.freshOwner()})
   const {logClusterNativeJourney}=await import('./porthole/log-clusters.mjs')
   await logClusterNativeJourney({origin,restartWorker,withEmptyDestination,...helpers,metricRangeProof})
  } else if(process.env.PORTHOLE_API_ONLY==='1') {
   const {publicDocsJourney}=await import('./porthole/public-docs.mjs')
   await publicDocsJourney({origin,cookie,...helpers})
   const {apiJourney}=await import('./porthole/api.mjs')
   await apiJourney({origin,cookie,restartWorker,...helpers})
   const {dashboardApiJourney}=await import('./porthole/dashboard-api.mjs')
   await dashboardApiJourney({origin,cookie,...helpers})
   const {terraformJourney}=await import('./porthole/terraform.mjs')
   await terraformJourney({origin,cookie,...helpers})
  } else if(process.env.PORTHOLE_MIGRATION_ONLY==='1') {
   const {migrationJourney}=await import('./porthole/migration.mjs')
   await migrationJourney({origin,cookie,foreignCookie,restartWorker,withEmptyDestination,withPinnedClock,...helpers})
  } else if(process.env.PORTHOLE_EXPORT_ONLY==='1') {
   const {signalExportJourney}=await import('./porthole/archive.mjs')
   await signalExportJourney({origin,cookie,restartWorker,withEmptyDestination,...helpers})
   const {browserProof}=await import('./porthole/audit.mjs')
   await browserProof({origin,cookie:await helpers.freshOwner(),paths:['/app/explore'],name:'signal-export-explore'})
  } else if(process.env.PORTHOLE_PROTOCOL_ONLY==='1') {
   const {otlpProtocolJourney,ingestBrowserJourney}=await import('./porthole/ingest.mjs')
   const protocol=await otlpProtocolJourney({origin,cookie,persist,restartWorker,withEmptyDestination,...helpers})
   await ingestBrowserJourney({origin,cookie:await helpers.freshOwner(),profile:protocol})
  } else if(process.env.PORTHOLE_INGEST_ONLY==='1') {
   const {ingestJourney,otlpProtocolJourney,ingestBrowserJourney}=await import('./porthole/ingest.mjs')
   await ingestJourney({origin,cookie,persist,restartWorker,...helpers})
   const beforeUpgrade={}
   for(const table of ['porthole_ingest_batches','porthole_telemetry_records','porthole_telemetry_archive'])beforeUpgrade[table]=await sql(`SELECT * FROM ${table} ORDER BY id`)
   await restartWorker(()=>migrate('dist/server/wrangler.json'))
   for(const [table,rows]of Object.entries(beforeUpgrade))assert.deepEqual(await sql(`SELECT * FROM ${table} ORDER BY id`),rows,'additive profile migration preserves existing '+table)
   assert.deepEqual(await sql('PRAGMA foreign_key_check'),[])
   console.log('Populated three-signal D1 upgrade passed: original envelopes, retained/archive rows, sequence watermarks and foreign keys preserved')
   const protocol=await otlpProtocolJourney({origin,cookie,persist,restartWorker,withEmptyDestination,...helpers})
   await ingestBrowserJourney({origin,cookie:await helpers.freshOwner(),profile:protocol})
  } else if(process.env.PORTHOLE_TRACE_ONLY==='1') {
   const {traceJourney}=await import('./porthole/traces.mjs')
   await traceJourney({origin,cookie,persist,restartWorker,withEmptyDestination,...helpers})
  } else if(process.env.PORTHOLE_HEALTH_ONLY==='1') {
   const {recoveryJourney,recipientMailJourney}=await import('./porthole/health.mjs')
   await recoveryJourney({origin,cookie,persist,restartWorker,...helpers})
   await recipientMailJourney()
  } else if(process.env.PORTHOLE_STOCK_ONLY==='1') {
   const {stockIngestJourney}=await import('./porthole/stock-ingest.mjs')
   await stockIngestJourney({origin,cookie,persist,restartWorker,...helpers})
  } else if(process.env.PORTHOLE_AUDIT_ONLY==='1') {
   const {auditJourney}=await import('./porthole/audit.mjs')
   await auditJourney({origin,cookie,persist,restartWorker})
   const {actionJourney}=await import('./porthole/actions.mjs')
   const actions=await actionJourney({origin,cookie,persist,restartWorker,...helpers});cookie=actions.cookie
   const {archiveJourney}=await import('./porthole/archive.mjs')
   await archiveJourney({origin,cookie,persist,restartWorker,withEmptyDestination,...helpers})
  } else {
  const {membershipJourney}=await import('./porthole/membership.mjs')
  const {credentialJourney}=await import('./porthole/credentials.mjs')
  const membership=await membershipJourney({origin,cookie,foreignCookie,persist,restartWorker,withEmptyDestination,...helpers,sessionSecret:'runtime-session-secret-1234567890123456'})
  cookie=membership.cookie
  await credentialJourney({origin,cookie,persist,restartWorker,...helpers,getLogs:()=>allOutput})
  const {credentialQueryJourney}=await import('./porthole/credentials.mjs')
  if(process.env.PORTHOLE_ACCESS_ONLY==='1') {
   await credentialQueryJourney({origin,sql,freshOwner:helpers.freshOwner,restartWorker,getLogs:()=>allOutput})
   const {browserProof}=await import('./porthole/audit.mjs')
   await browserProof({origin,cookie:await helpers.freshOwner(),paths:['/app/explore'],name:'credential-query'})
  }
  else {
  cookie=await helpers.freshOwner()
  const {healthJourney,browserProof}=await import('./porthole/audit.mjs')
  await healthJourney({origin,cookie})
  await credentialQueryJourney({origin,sql,freshOwner:helpers.freshOwner,restartWorker,getLogs:()=>allOutput})
  if(process.env.PORTHOLE_CORE_ONLY!=='1') {
  const { ingestJourney }=await import('./porthole/ingest.mjs')
  await ingestJourney({origin,cookie,persist,restartWorker,...helpers})
  if(process.env.PORTHOLE_STOCK_QUALIFICATION==='1') {const {stockIngestJourney}=await import('./porthole/stock-ingest.mjs');await stockIngestJourney({origin,cookie,persist,restartWorker,...helpers})}
  const {ingestBrowserJourney,otlpProtocolJourney}=await import('./porthole/ingest.mjs')
  const protocol=await otlpProtocolJourney({origin,cookie,persist,restartWorker,withEmptyDestination,...helpers})
  await ingestBrowserJourney({origin,cookie:await helpers.freshOwner(),profile:protocol})
  }
  cookie=await helpers.freshOwner()
  const { auditJourney } = await import('./porthole/audit.mjs')
  await auditJourney({ origin, cookie, persist, restartWorker })
  const {actionJourney}=await import('./porthole/actions.mjs')
  const actions=await actionJourney({origin,cookie,persist,restartWorker,...helpers});cookie=actions.cookie
  const { recoveryJourney,recipientMailJourney }=await import('./porthole/health.mjs')
  await recoveryJourney({origin,cookie,persist,restartWorker,...helpers})
   await recipientMailJourney()
  cookie=await helpers.freshOwner()
  await browserProof({origin,cookie,paths:['/app/health'],name:'health-recovered'})
  cookie=await helpers.freshOwner()
  const {bucketHistoryJourney}=await import('./porthole/bucket-history.mjs')
  await bucketHistoryJourney({origin,cookie,persist,restartWorker,withEmptyDestination,...helpers})
  const { archiveJourney }=await import('./porthole/archive.mjs')
  await archiveJourney({origin,cookie,persist,restartWorker,withEmptyDestination,...helpers})
  cookie=await helpers.freshOwner()
  await browserProof({origin,cookie,paths:['/app/settings/archive'],name:'archive'})
  }
  }
  console.log('APP-HOME passed against emitted local Worker: /app behind sign-in and setup, then the trace view with its stylesheets')
} catch(error) {
  console.error(allOutput.split('\n').filter(line=>/ERROR|Error|\[wrangler:info\]/.test(line)).slice(-50).join('\n').replace(/[A-Za-z0-9_-]{32,}/g,'[redacted]'))
  throw error
} finally {
  await closeTransport()
  await stopWorker()
  for(const store of stores) await rm(store, { recursive: true, force: true })
  // wrangler dev keeps its scratch (.wrangler/tmp) beside the config it runs, which here is the emitted Worker; the artifact producer refuses that folder in dist/server, so leave the build output as rer build wrote it.
  await rm('dist/server/.wrangler', { recursive: true, force: true })
}
