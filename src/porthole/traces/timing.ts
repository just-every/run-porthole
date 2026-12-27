import type {TraceGraph,TraceSpan} from './graph'

const ms=1_000_000n

/** Keep the sub-millisecond part even for large Unix timestamps and short spans. */
export function milliseconds(value:string|bigint) {
 const ns=BigInt(value),fraction=String(ns%ms).padStart(6,'0').replace(/0+$/,'')
 return (ns/ms).toLocaleString('en-US')+(fraction?'.'+fraction:'')+' ms'
}

const eastern=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',month:'short',day:'numeric',year:'numeric',
 hour:'numeric',minute:'2-digit',second:'2-digit',fractionalSecondDigits:3,timeZoneName:'shortOffset'})
export function clock(ns:string) {
 return eastern.format(Number(BigInt(ns)/ms))
}

export function singleRoot(graph:TraceGraph) {
 const roots=graph.spans.filter(span=>!span.parentSpanId)
 return roots.length===1&&!roots[0].conflict?roots[0]:undefined
}

/** Only direct, attached children count. Clip their contribution to the
 * parent's interval without modifying the original spans or their bars.
 * At concurrency three, a millisecond still counts once in each measure. */
function coverage(parent:TraceSpan,children:TraceSpan[]) {
 const start=BigInt(parent.startTimeNs),end=BigInt(parent.endTimeNs)
 const events=new Map<bigint,number>()
 let outside=0
 for(const child of children) {
  const a=BigInt(child.startTimeNs),b=BigInt(child.endTimeNs)
  if(a<start||b>end)outside++
  const left=a<start?start:a,right=b>end?end:b
  if(left>=right)continue
  events.set(left,(events.get(left)??0)+1)
  events.set(right,(events.get(right)??0)-1)
 }
 let last=start,active=0,covered=0n,overlap=0n
 for(const time of [...events.keys()].sort((a,b)=>a<b?-1:a>b?1:0)) {
  if(active>0)covered+=time-last
  if(active>1)overlap+=time-last
  active+=events.get(time)!
  last=time
 }
 return {children:children.length,covered,overlap,uncovered:end-start-covered,outside}
}

export type ChildTiming=ReturnType<typeof coverage>

export function childTimings(graph:TraceGraph) {
 const children=new Map<string,TraceSpan[]>()
 for(const span of graph.spans)if(span.parent) {
  const group=children.get(span.parent)??[]
  group.push(span)
  children.set(span.parent,group)
 }
 const timings=new Map<string,ChildTiming>()
 for(const span of graph.spans) {
  const direct=children.get(span.spanId)
  if(direct)timings.set(span.spanId,coverage(span,direct))
 }
 return timings
}
