import {operationDocument as document,escape as e} from '../document'
import type {TraceGraph,TraceSpan} from './graph'
import {exploreLink,waterfallLink} from './links'
import {type ChildTiming,childTimings,clock,milliseconds as ms,singleRoot} from './timing'

export const stylesheet='<link rel="stylesheet" href="/porthole/traces.css">'
const explanation=(code:string)=>e(code.replaceAll('_',' '))

export function returnLink(search?:URLSearchParams,trace?:string,snapshot?:number) {
 if(!search)return '<a href="/app/explore?signal=traces">Browse retained traces</a>'
 const original=search.get('snapshot')!
 const back=`<a href="${e(exploreLink(search))}${trace?'#trace-'+e(trace):''}">Back to results · snapshot ${e(original)}</a>`
 if(snapshot===undefined||original===String(snapshot))return back
 const updated=new URLSearchParams(search)
 updated.set('snapshot',String(snapshot))
 updated.delete('cursor')
 return `${back} (original) · <a href="${e(exploreLink(updated))}">Compare at snapshot ${snapshot} from the first page</a>`
}

function timingText(timing:ChildTiming) {
 return `<p><strong>${ms(timing.covered)}</strong> covered by ${timing.children} direct ${timing.children===1?'child':'children'}, including <strong>${ms(timing.overlap)}</strong> of overlap. <strong>${ms(timing.uncovered)}</strong> without an attached child.${timing.outside?' Only time inside the parent counts here.':''}</p>`
}

function bar(span:TraceSpan,start:bigint,duration:bigint) {
 const left=BigInt(span.startTimeNs)-start,right=BigInt(span.endTimeNs)-start
 const x=left*10000n/duration,width=right*10000n/duration-x
 return `<div class="trace-track"><span>+${ms(left)} to +${ms(right)}</span>
 <svg viewBox="0 0 10000 16" width="100%" height="16" preserveAspectRatio="none" role="img" aria-label="Span offset ${left} ns, duration ${e(span.durationNs)} ns">
 <path d="M2500 0v16 M5000 0v16 M7500 0v16" vector-effect="non-scaling-stroke" stroke="currentColor" opacity=".35"/>
 ${width?`<rect x="${x}" y="3" width="${width}" height="10" fill="currentColor"/>`:`<path d="M${x} 0v16" stroke="currentColor" vector-effect="non-scaling-stroke"/>`}</svg></div>`
}

function waterfall(graph:TraceGraph,snapshot:number,links:(target:string,original?:string)=>string,search?:URLSearchParams) {
 const start=BigInt(graph.startTimeNs),duration=BigInt(graph.durationNs)
 const timings=childTimings(graph),root=singleRoot(graph),summary=root&&timings.get(root.spanId)
 const before=root?BigInt(root.startTimeNs)-start:0n,after=root?BigInt(graph.endTimeNs)-BigInt(root.endTimeNs):0n
 const logs=new URLSearchParams({signal:'logs',from:graph.startTimeNs,through:graph.endTimeNs,snapshot:String(snapshot),relatedTrace:graph.traceId})
 if(search)logs.set('search',search.toString())
 const variants=new Map<string,TraceSpan[]>()
 for(const span of graph.spans)if(span.conflict) {
  const group=variants.get(span.spanId)??[]
  group.push(span)
  variants.set(span.spanId,group)
 }
 return `<section class="trace-summary" aria-label="Observed timing">
 <h2>${root?`${ms(root.durationNs)} request · ${e(root.service)} · ${e(root.name)}`:'Request duration unknown'}</h2>
 <p>${ms(duration)} observed window from ${clock(graph.startTimeNs)}.
 ${root?'':'No single unambiguous root.'}${before?`The window starts ${ms(before)} before the root. `:''}${after?`The window ends ${ms(after)} after the root.`:''}</p>
 ${summary?timingText(summary):root?'<p>No unambiguous direct children were attached to this root.</p>':''}
 <p>Coverage counts overlapping time once. Gaps may include work, waits or missing spans. Timing alone cannot prove what blocked the request.</p>
 <a href="${e(exploreLink(logs))}">Logs for this trace</a> · Same snapshot and observed window
 </section>
 ${[...variants].map(([id,group])=>`<p id="span-${e(id)}" tabindex="-1">Conflicting identity <code>${e(id)}</code>. No version chosen. ${group.map((_,i)=>`<a href="#span-${e(id)}-${i+1}">Variant ${i+1}</a>`).join(' · ')}<span class="trace-selection">${links('#span-'+e(id))}</span></p>`).join('')}
 <h2>Spans in start order</h2>
 <p>All bars run on a scale of 0 to ${ms(duration)}, from first start to last end. Parent links use recorded IDs. Detached and conflicting spans are excluded from child coverage.</p>
 <ol class="trace-rows" aria-label="Spans">${graph.spans.map(span=>{
  const group=variants.get(span.spanId),variant=group?group.indexOf(span)+1:0
  const original='span-'+e(span.spanId),id=original+(variant?'-'+variant:''),timing=timings.get(span.spanId)
  const logParams=new URLSearchParams(logs)
  logParams.set('relatedSpan',span.spanId)
  return `<li id="${id}" tabindex="-1">
   <div class="trace-selection"><strong>Selected span</strong> · Snapshot ${snapshot} <span>${links('#'+id,'#'+original)}</span></div>
   <div class="trace-line">
    <div><h3>Service ${e(span.service)} · ${e(span.name)}</h3><strong>${ms(span.durationNs)}</strong> · ${span.parentSpanId?span.parent?'depth '+span.depth:'detached':'root'}${variant?' · variant '+variant:''}</div>
    ${bar(span,start,duration||1n)}
   </div>
   <div class="trace-meta"><a href="#${id}">Span <code>${e(span.spanId)}</code></a>${span.parentSpanId?` · Parent ${span.parent?`<a href="#span-${e(span.parent)}">${e(span.parent)}</a>`:e(span.parentSpanId)}`:''}${span.copies>1?` · ${span.copies} identical copies`:''}</div>
   ${span.diagnostics.length?`<p class="trace-warning">${span.diagnostics.map(explanation).join(' · ')}</p>`:''}
   ${timing&&span!==root?timingText(timing):''}
   <details><summary>Span details · ${e(span.environment)} · ${e(span.team)}</summary>
   ${!span.conflict?`<p><a href="${e(exploreLink(logParams))}">Logs for this span</a></p>`:'<p>Logs with this span ID cannot distinguish the variants.</p>'}
   <dl><dt>Start (Unix ns)</dt><dd>${e(span.startTimeNs)}</dd><dt>End (Unix ns)</dt><dd>${e(span.endTimeNs)}</dd><dt>Duration (ns)</dt><dd>${e(span.durationNs)}</dd><dt>Identical copies</dt><dd>${span.copies}</dd></dl>
   <pre>${e(JSON.stringify({kind:span.kind,resource:span.resource,instrumentation:span.instrumentation,attributes:span.attributes,status:span.status,events:span.events,links:span.links},null,2))}</pre></details></li>`
 }).join('')}</ol>`
}

export function tracePage(graph?:TraceGraph,snapshot?:number,status=200,error?:string,search?:URLSearchParams) {
 const form=`<form method="get" action="/app/traces">${search?`<input type="hidden" name="search" value="${e(search.toString())}">`:''}<label>Trace ID <input name="trace" pattern="[a-fA-F0-9]{32}" maxlength="32" required value="${e(graph?.traceId??'')}"></label><label>Snapshot (optional) <input name="snapshot" inputmode="numeric" pattern="[0-9]+" value="${snapshot??''}"></label><button>Open trace</button></form>`
 const back=returnLink(search,graph?.traceId,snapshot)
 if(error)return document('Trace unavailable',`<p role="alert">${explanation(error)}</p><p>${back}</p>${form}`,status,{forms:true})
 if(!graph||snapshot===undefined)return document('Trace waterfall',`<p>No trace selected. ${back} by elapsed time or open an original 32-character trace ID.</p>${form}<p>Only retained spans within your current service, environment and team scope are shown. <a href="/app/settings/instrumentation">Owner instrumentation policy</a> · <a href="/app/explore">Explore telemetry</a>.</p>`,200,{forms:true})
 const {traceId}=graph
 const pinned=e(waterfallLink(traceId,snapshot,search)),later=e(waterfallLink(traceId,undefined,search))
 // A variant number only identifies a row within its original snapshot.
 const links=(target='',original=target)=>`<a href="${pinned}${target}">Link to this snapshot</a> · <a href="${later}${original}">Check for later spans</a>`
 const missing=graph.diagnostics.includes('missing_or_out_of_scope_parent')
 const diagnostic=graph.diagnostics.length?`<section class="trace-warning" aria-label="Propagation diagnostics">
 <h2>Propagation diagnostics</h2><p>${graph.diagnostics.map(explanation).join(' · ')}</p>
 ${missing?'Missing parents can mean broken propagation, missing retained data or a boundary outside your scope. ':''}
 ${graph.truncated?'The trace exceeded the read limit. Timing and counts cover only returned records.':'Timing reflects only visible records.'}</section>`:''
 return document('Trace waterfall',`${stylesheet}<div class="trace-explorer">
 <p>${back}<span class="trace-unselected"> · ${links()}</span></p>
 <p><code>${e(traceId)}</code> · Snapshot ${snapshot}</p>
 <p role="status"><strong>${e(graph.status)}</strong> — ${graph.spanCount} span ${graph.spanCount===1?'identity':'identities'}${graph.variantCount!==graph.spanCount?', '+graph.variantCount+' variants':''}, ${graph.recordCount} retained ${graph.recordCount===1?'record':'records'}.</p>
 ${graph.spans.length?'<p class="trace-unselected">No span selected. Choose a span ID below. If you followed a span link, its ID is missing from this view.</p>':''}
 ${diagnostic}
 ${graph.spans.length?waterfall(graph,snapshot,links,search):'<p>No retained spans found in your current scope.</p>'}
 <p>A connected retained graph does not establish complete instrumentation or upstream sampling coverage.</p>
 <p>Observed duration: ${e(graph.durationNs)} ns. <a href="/api/porthole/v1/traces/${e(traceId)}?snapshot=${snapshot}">Read this trace snapshot as JSON</a> · <a href="/app/explore">Explore telemetry</a></p>
 <details><summary>Open another trace</summary>${form}</details></div>`,status,{forms:true})
}
