import {traceGraph,type TraceGraph,type TraceRecord,type TraceSpan} from './graph'
import {singleRoot} from './timing'

export interface RequestTiming {graph:TraceGraph;root:TraceSpan;elapsed:bigint}
export interface Cohort {selected:RequestTiming[];baseline:RequestTiming[]}

function minimumNs(input:string) {
 const [whole,fraction='']=input.split('.')
 return BigInt(whole)*1_000_000n+BigInt(fraction.padEnd(6,'0'))
}

/** The page may end in the middle of a trace. Do not turn a detached span
 * or the envelope of multiple roots into a request or baseline sample. */
export function comparePage(records:TraceRecord[],view:URLSearchParams) {
 const grouped=new Map<string,TraceRecord[]>()
 for(const row of records) {
  const group=grouped.get(row.trace_id)??[]
  group.push(row)
  grouped.set(row.trace_id,group)
 }
 const minimum=minimumNs(view.get('minMs')||'0'),operation=view.get('operation')
 const selected:RequestTiming[]=[],unresolved:TraceGraph[]=[],cohorts=new Map<string,Cohort>()
 for(const [id,rows] of grouped) {
  const graph=traceGraph(id,rows,false),root=singleRoot(graph)
  if(operation&&!graph.spans.some(span=>span.name===operation))continue
  if(!root){unresolved.push(graph);continue}
  const key=JSON.stringify([root.service,root.environment,root.team,root.name])
  const group=cohorts.get(key)??{selected:[],baseline:[]}
  const request={graph,root,elapsed:BigInt(root.durationNs)}
  if(request.elapsed>=minimum){selected.push(request);group.selected.push(request)}
  else group.baseline.push(request)
  cohorts.set(key,group)
 }
 selected.sort((a,b)=>a.elapsed===b.elapsed?a.graph.traceId.localeCompare(b.graph.traceId):a.elapsed>b.elapsed?-1:1)
 return {total:grouped.size,selected,unresolved,minimum,cohorts:[...cohorts.values()].filter(c=>c.selected.length)}
}

/** Read an explicitly chosen OTLP attribute, keeping value types distinct. */
export function attribute(span:TraceSpan,name:string) {
 for(const attrs of [span.attributes,span.resource.attributes]) {
  if(!Array.isArray(attrs))continue
  const entry=attrs.find(item=>item?.key===name)
  if(!entry)continue
  for(const type of ['stringValue','intValue','doubleValue','boolValue']) {
   const value=entry.value?.[type]
   if(value!==undefined)return type==='stringValue'?JSON.stringify(value):String(value)
  }
  return '(non-scalar)'
 }
 return '(missing)'
}

export function distribution(requests:RequestTiming[],name:string) {
 const counts=new Map<string,number>()
 for(const {root} of requests) {
  const value=attribute(root,name)
  counts.set(value,(counts.get(value)??0)+1)
 }
 return counts
}
