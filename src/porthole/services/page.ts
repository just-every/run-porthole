import {themeFrame} from '../../base/theme-frame'
import {fontHead} from '../../base/font-head'
import branding from '../../branding.json'
import {privateHeaders,escape as e} from '../document'
import type {ServiceView} from './read'
import {networkMarkup} from '../network/page'
import {serviceBar,type ServiceHeader} from './bar'
import {count,dependencies} from './dependencies'

const list='/app/services'
type Service = ServiceView['services'][number]

async function serviceDocument(title:string, body:string, status:number, {forms=false,count,header}:{forms?:boolean;count?:number;header?:ServiceHeader}={}) {
 const frame=await themeFrame({href:'/rer-theme.css',productName:branding.name,accentColor:branding.primaryColor})
 return new Response(`<!doctype html><html lang="en"${frame.htmlClass}><head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${e(title)} · ${e(branding.name)}</title>${fontHead}${frame.head}
  <link rel="stylesheet" href="/porthole/operations.css">
  <link rel="stylesheet" href="/porthole/services.css">
 </head><body>
  ${serviceBar(header)}
  <main class="services"><h1>${e(title)}${count===undefined?'':` <span>${count}</span>`}</h1>${body}</main>
 </body></html>`, {status,headers:{
  ...privateHeaders,...(forms?{'referrer-policy':'strict-origin'}:{}),
  'content-type':'text/html; charset=utf-8',
  'content-security-policy':`default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'; ${frame.policy}`,
 }})
}

const milliseconds=new Intl.NumberFormat('en-US',{maximumFractionDigits:6})

function overview(s:Service, query:string, peak:number, content:string) {
 const {requests,errors,p95Ns}=s.summary
 const latency=p95Ns===null?'Unavailable':milliseconds.format(Number(p95Ns)/1e6)+' ms'
 const reason=p95Ns===null&&requests===0
  ? `<span class="reason">${s.spanCount?count(s.spanCount,'span')+' · No request spans':'No retained spans'}</span>` : ''
 const bar=p95Ns===null?'':`<svg aria-hidden="true" width="100%" height="8">
  <rect width="100%" height="8" rx="3" fill="var(--field)"/>
  <rect width="${peak?100*Number(p95Ns)/peak:0}%" height="8" rx="3" fill="var(--span-path)"/>
 </svg>`
 return `<section class="entry">
  <div class="metrics">
   <div class="identity"><div><a class="service-name" href="${list}/${s.id}${query}">${e(s.service)}</a><small>${e(s.environment)}</small></div>
   <span class="tag team"><span class="sr">Team </span>${e(s.team)}</span></div>
   <span class="quantity"><small>Requests</small>${requests}</span>
   <span class="quantity"><small>Errors</small>${errors}</span>
   <span class="latency"><small>p95 latency</small>${bar}${reason}<b>${latency}</b></span>
   <span class="age"><small>Freshness</small>${e(s.freshness)}</span>
  </div>
  <details><summary aria-label="Details for ${e(s.service)} · ${e(s.environment)} · ${e(s.team)}"></summary>
   ${content}
  </details>
 </section>`
}

export function servicesPage(view?:ServiceView,id?:string,settings=false,owner=false,members:{id:string;display_name:string}[]=[],{header,error='',status=200}:{header?:ServiceHeader;error?:string;status?:number}={}) {
 if(!view)return serviceDocument('Services',`<p role="alert">${e(error.replaceAll('_',' '))}</p><a href="${list}">Reload Services</a>`,status)
 const scopeQuery='?'+new URLSearchParams({from:view.from,through:view.through,snapshot:String(view.snapshot),budget:String(view.budget)}),selected=id?view.services.find(s=>s.id===id):undefined
 const rows=id?(selected?[selected]:[]):view.services
 const timing=(ns:string|null)=>ns===null?'Unavailable':(Number(ns)/1e6).toFixed(2)+' ms'
 const context=(s:ServiceView['services'][number])=>`<section><h3>Observed associations</h3>${s.associations.length?`<ul>${s.associations.map(a=>`<li>${e(a.kind)} · ${e(a.system)} · ${e(a.relation)} ${e(a.target??'Unknown target')}${a.address?` at ${e(a.address)}${a.port?':'+a.port:''}`:''} · ${count(a.observations,'span observation')} · <a href="/app/traces?trace=${e(a.evidence.traceId)}&amp;snapshot=${view.snapshot}#span-${e(a.evidence.spanId)}">Inspect association trace</a></li>`).join('')}</ul>`:'<p>No retained association evidence in this window.</p>'}<p>Observed identities confer no infrastructure or database access. Missing targets remain unknown. This view is limited to observed associations.</p></section>
 <section><h3>Firing monitor context</h3>${s.alerts.length?`<ul>${s.alerts.map(a=>`<li><strong>${e(a.name)}</strong>: ${e(a.status)} · monitor revision ${a.revision}<br>First firing ${e(new Date(a.firstFiringAt).toISOString())}; service revision ${a.metadataAtFirstFiring?.revision??'unavailable'}<br>Current service revision ${a.currentMetadata?.revision??'unavailable'} · ${e(a.currentMetadata?.criticality??'unclassified')} · owner ${e(a.currentMetadata?.owner_ref?view.names[a.currentMetadata.owner_ref]??'Unavailable member':'Unassigned')}${a.currentMetadata?.runbook?` · <a href="${e(a.currentMetadata.runbook)}" rel="noreferrer noopener">Open alert runbook</a> (access checked by destination)`:''}<br>No outbound delivery requested. Recorded firing context does not establish present health.</li>`).join('')}</ul>`:'<p>No unresolved firing episode is visible for this service.</p>'}</section>`
 const peak=rows.reduce((max,s)=>Math.max(max,Number(s.summary.p95Ns)),0)
 const html=rows.map(s=>{
  const m=s.metadata,revision=m?.revision??0
  const metadata=`<dl><dt>Owner</dt><dd>${e(m?.owner_ref?view.names[m.owner_ref]??'Unavailable member':'Unassigned')}</dd><dt>Criticality</dt><dd>${e(m?.criticality??'unclassified')}</dd><dt>Runbook</dt><dd>${m?.runbook?`<a href="${e(m.runbook)}" rel="noreferrer noopener">Open runbook</a> (access checked by destination)`:'Unassigned'}</dd><dt>Repository</dt><dd>${m?.repository?`<a href="${e(m.repository)}" rel="noreferrer noopener">Open repository</a>`:'Unassigned'}</dd><dt>Revision</dt><dd>${revision}${m?.state==='quarantined'?' · Inactive restored metadata':''}</dd></dl>`
  const form=settings?`<h2>Review service metadata</h2><p>Ownership is attribution only. This change grants no membership, telemetry or document access.</p><form method="post" action="/app/settings/services/${s.id}"><input type="hidden" name="revision" value="${revision}"><label>Owner<select name="ownerRef" aria-label="Owner"><option value="">Unassigned</option>${members.map(a=>`<option value="${e(a.id)}"${m?.owner_ref===a.id?' selected':''}>${e(a.display_name)}</option>`).join('')}</select></label><label>Runbook URL<input type="url" name="runbook" value="${e(m?.runbook??'')}" maxlength="1000"></label><label>Repository URL<input type="url" name="repository" value="${e(m?.repository??'')}" maxlength="1000"></label><label>Criticality<select name="criticality" aria-label="Criticality">${['unclassified','low','medium','high','critical'].map(v=>`<option${m?.criticality===v?' selected':''}>${v}</option>`).join('')}</select></label><label><input type="checkbox" name="confirm" value="save-service-metadata" required> I approve these exact values and this ownership revision</label><button type="submit">Save reviewed metadata</button></form>`:''
  const content=`<section class="report">
   <header><h2><a href="${list}/${s.id}${scopeQuery}">${e(s.service)}</a></h2>
    <p>${e(s.environment)} · ${e(s.team)} · Versions: ${e(s.versions.join(', ')||'Unknown')}</p>
    <p>Freshness: ${e(s.freshness)}. Last observed: ${s.lastSeenNs==='0'?'Unavailable':e(new Date(Number(BigInt(s.lastSeenNs)/1000000n)).toISOString())}</p>
   </header>
   <section><h3>Service metadata</h3>${metadata}${owner&&!settings?`<a href="/app/settings/services/${s.id}${scopeQuery}">Service settings</a>`:''}
    <h3>Revision history</h3>${s.history.length?`<ol>${s.history.map(r=>`<li>Revision ${r.revision}: ${e(r.criticality)}, owner ${e(r.owner_ref?view.names[r.owner_ref]??'Unavailable member':'Unassigned')}, runbook ${e(r.runbook||'Unassigned')}; reviewed by ${e(view.names[r.author_ref]??'Unavailable member')}</li>`).join('')}</ol>`:'<p>No reviewed metadata.</p>'}
   </section>
   <section><h3>Observed requests</h3>
    <p>${count(s.summary.requests,'request')} · ${count(s.summary.errors,'error')} · ${s.summary.requestsPerSecond===0?'0':s.summary.requestsPerSecond.toPrecision(3)} req/s</p>
    <p>p50 ${timing(s.summary.p50Ns)} · p95 ${timing(s.summary.p95Ns)} · p99 ${timing(s.summary.p99Ns)}</p>
    <p>Only retained server and consumer spans count as requests. Client and producer spans can appear in a trace without contributing to p95. Full-traffic rates, errors and durations are unavailable.</p>
    <h3>Endpoints</h3>${s.endpoints.length?`<ul>${s.endpoints.map(r=>`<li><strong>${e(r.endpoint)}</strong>: ${count(r.requests,'request')}, ${count(r.errors,'error')} · p50 ${timing(r.p50Ns)}, p95 ${timing(r.p95Ns)}, p99 ${timing(r.p99Ns)}</li>`).join('')}</ul>`:'<p>No retained request evidence in this window.</p>'}
   </section>
   ${form?`<section class="review">${form}</section>`:''}
   ${context(s)}
   <section class="network">${networkMarkup(view,s.key)}</section>
   <section><h3>Neighboring products</h3><p>External navigation confers no Porthole or destination access; partner results are never locally measured recovery.</p>${s.handoffs.length?`<ul>${s.handoffs.map(p=>`<li><a href="${e(p.href)}" rel="noreferrer noopener" referrerpolicy="no-referrer">Open ${e(p.name)}</a> · ${e(p.owns)}</li>`).join('')}</ul>`:'<p>No handoffs configured.</p>'}${owner&&!settings?`<p><a href="/app/services/${s.id}/evidence${scopeQuery}">Review service evidence packet</a></p>`:''}</section>
  </section>`
  return id?content:overview(s,scopeQuery,peak,content)
 }).join('')
 const catalog=id||!rows.length?html:`<div class="catalog">
  <div class="metrics headings" aria-hidden="true">
   <span>Service</span><span>Team</span><span>Requests</span><span>Errors</span><span>p95 latency</span><span>Freshness</span>
  </div>${html}
 </div>`
 const date=(ns:string)=>{
  const iso=new Date(Number(BigInt(ns)/1000000n)).toISOString()
  return `<time datetime="${iso}">${iso.slice(0,-1).replace('T',' ')}</time>`
 }
 return serviceDocument(settings?'Service settings':'Services',`
  <div class="actions">
   <a href="${list}${scopeQuery}">All services</a>
   <a href="/api/porthole/v1/services${id?'/'+id:''}${scopeQuery}">Read this snapshot as JSON</a>
  </div>
  <div class="scope">
   <strong role="status">${view.coverage.scanComplete?'Scan complete':'Partial scan: record budget reached'}</strong>
   <span>${date(view.from)} through ${date(view.through)} UTC, inclusive.</span>
  </div>
  ${error?`<p role="alert">${e(error.replaceAll('_',' '))}</p>`:''}
  ${rows.length?catalog:'<p>No services with retained evidence or reviewed metadata in your scope.</p>'}
  <div class="notes">
   ${!id&&peak?'Bars compare p95 latency with the highest p95 in this snapshot. ':''}
   Request counts and p95 use only retained server and consumer spans. ${rows.some(s=>s.spanCount>0&&s.summary.requests===0&&s.summary.p95Ns===null)?'The trace waterfall shows individual span durations. Without request spans, there is no service p95. ':''} Upstream sampling and loss are unknown.
   Conflicting span identities excluded: ${view.coverage.conflictingIdentities}. Default detection and outbound alert continuity are unavailable.</div>
  <section class="dependencies">${dependencies(view,scopeQuery,id)}
   <div class="notes">Snapshot ${view.snapshot}. Freshness measures the age of the evidence. It does not establish service health.</div>
  </section>`,status,{forms:settings,count:id?undefined:rows.length,header})
}
