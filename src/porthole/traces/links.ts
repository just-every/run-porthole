import type {NormalizedExploration} from '../explore/model'
import {reject} from '../explore/model'

const filters=['minMs','operation','attribute']
const correlation=['relatedTrace','relatedSpan','search']
export const traceViewKeys=[...filters,...correlation]
const searchKeys=['signal','service','environment','team','from','through','snapshot','cursor','limit','trace','record','dialect','expression',...filters]

/** A return selection is data for the local Explore door, never a destination. */
export function traceSearch(value:string|null) {
 if(!value)return undefined
 const search=new URLSearchParams(value)
 if(search.get('signal')!=='traces'||!/^\d+$/.test(search.get('snapshot')??''))return undefined
 if([...search.keys()].some(k=>!searchKeys.includes(k)||search.getAll(k).length!==1))return undefined
 return search
}

export function exploreLink(selection:URLSearchParams) {
 return '/app/explore?'+selection.toString()
}

export function waterfallLink(trace:string,snapshot:number|undefined,search?:URLSearchParams) {
 const params=new URLSearchParams({trace})
 if(snapshot!==undefined)params.set('snapshot',String(snapshot))
 if(search)params.set('search',search.toString())
 return '/app/traces?'+params
}

export function selection(query:NormalizedExploration,snapshot:number) {
 const params=new URLSearchParams()
 for(const [key,value] of Object.entries(query.parameters))params.set(key,String(value))
 if(query.source.dialect!=='visual') {
  params.set('dialect',query.source.dialect)
  params.set('expression',query.source.text)
 }
 params.set('snapshot',String(snapshot))
 return params
}

/** These controls describe a view of the native result page. They are never
 * forwarded as predicates to storage or added to the public query API. */
export function traceView(params:URLSearchParams) {
 const query=new URLSearchParams(params),view=new URLSearchParams()
 for(const key of traceViewKeys) {
  if(!query.has(key))continue
  const signal=filters.includes(key)?'traces':'logs'
  if(query.get('signal')!==signal||query.getAll('signal').length!==1||query.getAll(key).length!==1)reject('invalid_trace_view','Use each '+signal+' view field once on the matching signal.',key)
  const value=query.get(key)!
  if(value)view.set(key,value)
  query.delete(key)
 }
 const duration=view.get('minMs')
 if(duration&&!/^\d{1,14}(?:\.\d{1,6})?$/.test(duration))reject('invalid_trace_duration','Enter nonnegative milliseconds with up to six decimal places.','minMs')
 for(const key of ['operation','attribute']) {
  const value=view.get(key)
  if(value&&(value.length>240||/[\u0000-\u001f\u007f]/u.test(value)))reject('invalid_trace_view','Use up to 240 printable characters.',key)
 }
 if(correlation.some(key=>params.has(key))) {
  const bounded=['snapshot','from','through'].every(key=>/^\d+$/.test(query.get(key)??''))
  if(!/^[a-f0-9]{32}$/.test(view.get('relatedTrace')??'')||!bounded)reject('invalid_log_context','Reopen logs from a trace snapshot.','relatedTrace')
  if(params.has('relatedSpan')&&!/^[a-f0-9]{16}$/.test(view.get('relatedSpan')??''))reject('invalid_log_context','Reopen logs from the selected span.','relatedSpan')
  if(params.has('search')&&!traceSearch(view.get('search')))reject('invalid_log_context','Reopen the original trace search.','search')
 }
 return {data:Object.fromEntries(query),view}
}
