import {operationDocument as document,escape as e} from '../document'
import type {NormalizedExploration} from '../explore/model'
import {attribute,comparePage,distribution,type RequestTiming} from './compare'
import type {TraceGraph,TraceRecord} from './graph'
import {exploreLink,selection,traceSearch,waterfallLink} from './links'
import {returnLink,stylesheet} from './page'
import {childTimings,clock,milliseconds as ms} from './timing'

type Page<T>={
 snapshot:number;from:string;through:string;cursor:string|null;queryRef:string
 records:T[]
 aggregate?:{kind:string;state:string;value:number|null;count:number}
}
interface LogRecord {
 service:string;trace_id:string|null;span_id:string|null;event_time_ns:string
 payload:{record:{body?:{stringValue?:string}}}
}

function filters(native:URLSearchParams,view:URLSearchParams) {
 const hidden=[...native].map(([key,value])=>`<input type="hidden" name="${e(key)}" value="${e(value)}">`).join('')
 const current=[view.get('operation'),view.has('minMs')?'≥ '+view.get('minMs')+' ms':'',view.get('attribute')].filter(Boolean)
 return `<details><summary>Filter and compare${current.length?' · '+e(current.join(' · ')):''}</summary>
 <form class="trace-filter" method="get" action="/app/explore">${hidden}
 <label>Operation in trace <input name="operation" maxlength="240" placeholder="Any exact span name" value="${e(view.get('operation')??'')}"></label>
 <label>Minimum root duration (ms) <input name="minMs" inputmode="decimal" pattern="[0-9]{1,14}([.][0-9]{1,6})?" title="Nonnegative milliseconds, up to six decimal places" placeholder="All durations" value="${e(view.get('minMs')??'')}"></label>
 <label>Compare root attribute <input name="attribute" maxlength="240" placeholder="e.g. service.version" value="${e(view.get('attribute')??'')}"></label>
 <button>Compare on this page</button></form></details>`
}

function summary(requests:RequestTiming[],name:string|null) {
 const times=requests.map(item=>item.elapsed).sort((a,b)=>a<b?-1:a>b?1:0)
 const first=times[0],last=times[times.length-1]
 const values=name?[...distribution(requests,name)].map(([value,count])=>`<code>${e(value)}</code> × ${count}`).join(', '):''
 return `${requests.length} ${times.length===1?'request':'requests'} · ${first===last?ms(first):`${ms(first)} to ${ms(last)} (${ms(last-first)} apart)`}${name?` · ${e(name)}: ${values}`:''}`
}

function comparison({cohorts,minimum}:ReturnType<typeof comparePage>,attribute:string|null) {
 const groups=cohorts.filter(group=>group.selected.length>1||attribute!==null||minimum>0n)
 if(!groups.length)return ''
 return `<section id="comparison" tabindex="-1" class="trace-summary" aria-label="Request comparison"><h2>Compare requests</h2>
 <p>Each group uses the same root operation, service, environment and team.${minimum?' The baseline is shorter requests on this page.':''} Only a single unambiguous root contributes, even when parts of the trace are missing.</p>
 ${groups.map(({selected,baseline})=>{
  const {root}=selected[0]
  return `<h3>${e(root.service)} · ${e(root.name)} · ${e(root.environment)} · ${e(root.team)}</h3>
  <p>${minimum?'At least '+ms(minimum)+' · ':''}${summary(selected,attribute)}
  ${minimum?`<br>Shorter baseline · ${baseline.length?summary(baseline,attribute):'No matching requests on this page.'}`:''}</p>`
 }).join('')}</section>`
}

function card(graph:TraceGraph,snapshot:number,search:URLSearchParams,root?:RequestTiming['root']) {
 const name=root?`${e(root.service)} · ${e(root.name)}`:'Unresolved root'
 const window=ms(graph.durationNs),field=search.get('attribute')
 const timing=root&&childTimings(graph).get(root.spanId),operation=search.get('operation')
 const waterfall=waterfallLink(graph.traceId,snapshot,search)
 const matches=graph.spans.filter(span=>span!==root&&(operation?span.name===operation:!root))
 const evidence=matches.map(span=>
  `<div><a href="${e(waterfall)}#span-${e(span.spanId)}">${e(span.service)} · ${e(span.name)} · ${ms(span.durationNs)} span</a> · <code>${e(span.spanId)}</code></div>`).join('')
 return `<li id="trace-${e(graph.traceId)}" tabindex="-1">
 <h3><a href="${e(waterfall)}">${name} · ${root?ms(root.durationNs):'duration unknown'} · Open waterfall</a></h3>
 ${clock(root?.startTimeNs??graph.startTimeNs)} · <code>${e(graph.traceId)}</code>
 <div class="trace-meta">${root?`${e(root.environment)} · ${e(root.team)} · `:''}${window} window · ${graph.spanCount} span ${graph.spanCount===1?'ID':'IDs'} · ${graph.recordCount} ${graph.recordCount===1?'record':'records'}</div>
 ${root&&field?`<div>${e(field)} · <code>${e(attribute(root,field))}</code></div>`:''}
 ${timing?`<div>${timing.children} attached ${timing.children===1?'child':'children'} · ${ms(timing.covered)} covered · ${ms(timing.overlap)} overlap</div>`:''}
 ${matches.length>1?`<details><summary>${matches.length} visible ${operation?'matching ':''}spans</summary>${evidence}</details>`:evidence}
 <strong>${e(graph.status)} on this page</strong>${graph.diagnostics.length?' · '+graph.diagnostics.map(code=>e(code.replaceAll('_',' '))).join(' · '):''}</li>`
}

function requests(rows:Page<TraceRecord>,native:URLSearchParams,search:URLSearchParams,view:URLSearchParams) {
 const page=comparePage(rows.records,view),compared=comparison(page,view.get('attribute'))
 const incomplete=page.selected.filter(item=>item.graph.status==='Incomplete').length
 const percentile=rows.aggregate?.kind==='p95'?rows.aggregate:undefined
 const latest=new URLSearchParams(search)
 latest.delete('snapshot')
 latest.delete('cursor')
 const context=['service','environment','team','trace','record','from','through'].filter(key=>native.has(key)).map(key=>{
  const value=native.get(key)!
  return key==='from'||key==='through'?`${key} <span title="${e(value)} ns">${clock(value)}</span>`:`${key} <code>${e(value)}</code>`
 })
 return `<p><a href="${e(exploreLink(search))}">Link to this filtered snapshot</a> · <a href="${e(exploreLink(latest))}">Refresh from first page</a> · <a href="/app/explore">New query</a></p>
 <p>Snapshot ${rows.snapshot} · ${context.length?context.join(' · '):'All retained traces in your current scope'}</p>
 ${percentile?`<p>Page p95 span duration · ${percentile.value===null?e(percentile.state):e(percentile.value)+' ms'} across ${percentile.count} span records</p>`:''}
 ${filters(native,view)}
 <p role="status"><strong>${page.selected.length} matching ${page.selected.length===1?'request':'requests'}</strong>${incomplete?` (${incomplete} incomplete)`:''}${page.unresolved.length?` · ${page.unresolved.length} unranked without a single root`:''} · ${page.total} ${page.total===1?'trace':'traces'} from ${rows.records.length} ${rows.records.length===1?'record':'records'} on this page. ${view.size?`<a href="${e(exploreLink(native))}">Clear comparison</a>`:''}</p>
 <p>Longest root first. Filters and page boundaries can hide spans. Open a waterfall for the retained trace at this snapshot. ${compared?'<a href="#comparison">Jump to comparison</a>':''}</p>
 ${page.selected.length?`<ol class="trace-rows" aria-label="Requests by duration">${page.selected.map(({graph,root})=>card(graph,rows.snapshot,search,root)).join('')}</ol>`:'<p>No matching requests on this page.</p>'}
 ${page.unresolved.length?`<h2>Unresolved traces</h2><p>No single root to rank. Span durations below measure only the visible operations.</p><ul class="trace-rows">${page.unresolved.map(graph=>card(graph,rows.snapshot,search)).join('')}</ul>`:''}
 ${compared}`
}

function relatedLogs(rows:Page<LogRecord>,view:URLSearchParams) {
 const trace=view.get('relatedTrace')!,span=view.get('relatedSpan'),search=traceSearch(view.get('search'))
 const back=waterfallLink(trace,rows.snapshot,search)
 const {records}=rows
 const matches=records.filter(row=>row.trace_id===trace&&(!span||row.span_id===span))
 return `<p><a href="${e(back)}${span?'#span-'+e(span):''}">Back to waterfall</a> · ${returnLink(search,trace,rows.snapshot)}</p>
 <p>Trace <code>${e(trace)}</code>${span?` · Span <code>${e(span)}</code>`:''} · Snapshot ${rows.snapshot}</p>
 <p>From ${clock(rows.from)} to ${clock(rows.through)}. Offsets start at the observed trace window. Records match by ID, never by proximity.</p>
 <p role="status">${matches.length} matching ${matches.length===1?'log':'logs'} of ${records.length} checked on this page.</p>
 ${matches.length?`<ol class="trace-rows" aria-label="Related log observations">${matches.map(row=>{
  const body=row.payload.record.body
  return `<li><strong>+${ms(BigInt(row.event_time_ns)-BigInt(rows.from))}</strong> · ${e(row.service)} · ${row.span_id?`<a href="${e(back)}#span-${e(row.span_id)}">Span ${e(row.span_id)}</a>`:'Trace only'}
  <p>${e(body?.stringValue??JSON.stringify(body??{}))}</p><details><summary>Log details · ${e(row.event_time_ns)} ns</summary><pre>${e(JSON.stringify(row,null,2))}</pre></details></li>`
 }).join('')}</ol>`:'<p>No matching log observations on this page. Gaps do not rule out work or missing logs.</p>'}`
}

export function traceResults(query:NormalizedExploration,result:Record<string,unknown>,view:URLSearchParams) {
 const rows=result as Page<unknown>
 const native=selection(query,rows.snapshot),search=new URLSearchParams(native)
 for(const [key,value] of view)search.set(key,value)
 const logs=view.has('relatedTrace'),next=new URLSearchParams(search)
 if(rows.cursor)next.set('cursor',rows.cursor)
 const partial=!!rows.cursor||native.has('cursor')
 return document(logs?'Related logs':'Query results · Traces',`${stylesheet}<div class="trace-explorer">
 ${partial?`<p class="trace-warning">Partial page. Counts and comparisons cover only the records shown here.${rows.cursor?` <a href="${e(exploreLink(next))}">Next page</a>`:' Earlier records are outside this page.'}</p>`:''}
 ${logs?relatedLogs(rows as Page<LogRecord>,view):requests(rows as Page<TraceRecord>,native,search,view)}
 <p>Snapshot reference: ${e(rows.queryRef)} · <a href="/api/porthole/v1/query/${e(rows.queryRef)}">Repeat this snapshot</a> (all records on the underlying query page)</p>
 ${logs?'':`<details><summary>Original query and results</summary><pre>${e(JSON.stringify(result,null,2))}</pre></details>`}</div>`,200,{forms:!logs})
}
