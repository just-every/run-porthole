import assert from 'node:assert/strict'
import test from 'node:test'
import {runnerImport} from 'vite'
import {otlpLogBatch} from './ingest.mjs'

const load=async path=>(await runnerImport('./src/porthole/'+path+'.ts',{configFile:false})).module
const {traceGraph}=await load('traces/graph')
const {tracePage}=await load('traces/page')
const {traceResults}=await load('traces/explore')
const {traceSearch,traceView}=await load('traces/links')
const {normalizeExploration}=await load('explore/normalize')
const {otlpRecords}=await load('ingest/normalize')

const a='a'.repeat(32),b='b'.repeat(32),fast='c'.repeat(32),other='d'.repeat(32)
const id=n=>String(n).padStart(16,'0')
const time=ms=>String(1793232000000123456n+BigInt(ms)*1_000_000n)
function span(trace_id,n,parent,name,start,end,build='one') {
 const span_id=id(n)
 return {id:trace_id+span_id,trace_id,span_id,service:parent?'worker':'entry',team:'lab',environment:'local',
  payload:{record:{traceId:trace_id,spanId:span_id,parentSpanId:parent?id(parent):'',name,startTimeUnixNano:time(start),
   endTimeUnixNano:time(end),attributes:[{key:'build',value:{stringValue:build}}]}}}
}
const early=[span(a,3,1,'lookup',400,900),span(a,2,1,'lookup',100,700),span(a,1,null,'render',0,1200,'two')]
const second=[span(b,5,4,'lookup',1900,2200),span(b,6,99,'lookup',2050,2500),span(b,4,null,'render',1800,2700)]
function link(html,label) {
 const href=[...html.matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g)].find(([,_,title])=>label.test(title))?.[1]
 assert.ok(href,'missing link '+label)
 return new URL(href.replaceAll('&#38;','&'),'http://127.0.0.1')
}
async function results(params,records,snapshot) {
 const {data,view}=traceView(params),query=normalizeExploration(data)
 return (await traceResults(query,{...data,records,snapshot,queryRef:'local-page'},view)).text()
}

test('Compare like roots, follow the pinned waterfall and matching logs, then recover the original selection',async()=>{
 const params=new URLSearchParams({signal:'traces',team:'lab',environment:'local',from:time(0),through:time(5000),operation:'render',minMs:'900',attribute:'build'})
 const rows=[...second,...early,span(fast,7,null,'ping',3000,3040),span(other,8,null,'render',4000,4200)]
 const html=await results(params,rows,2)
 assert.match(html,/2 matching requests<\/strong> \(1 incomplete\)/)
 assert.ok(html.indexOf('1,200 ms · Open waterfall')<html.indexOf('900 ms · Open waterfall'))
 assert.match(html,/Incomplete on this page.*missing or out of scope parent/)
 assert.match(html,/300 ms apart/)
 assert.match(html,/Shorter baseline · 1 request · 200 ms/)
 assert.doesNotMatch(html,/ping · 40 ms · Open waterfall/)
 const detail=link(html,/1,200 ms · Open waterfall/)
 assert.equal(detail.searchParams.get('trace'),a)
 assert.equal(detail.searchParams.get('snapshot'),'2')
 const search=traceSearch(detail.searchParams.get('search'))
 const waterfall=await (await tracePage(traceGraph(a,early,false),2,200,undefined,search)).text()
 assert.match(waterfall,/800 ms.*300 ms.*400 ms/)
 const logs=link(waterfall,/Logs for this trace/)
 assert.equal(logs.searchParams.get('from'),time(0))
 assert.equal(logs.searchParams.get('through'),time(1200))
 assert.equal(logs.searchParams.get('snapshot'),'2')
 const packet=otlpLogBatch([time(500),time(775)])
 const entries=packet.resourceLogs[0].scopeLogs[0].logRecords
 Object.assign(entries[0],{traceId:fast,spanId:id(3),body:{stringValue:'unrelated probe'}})
 Object.assign(entries[1],{traceId:a,spanId:id(3),body:{stringValue:'lookup waiting'}})
 const records=otlpRecords(packet,'logs',new Headers()).map(row=>({service:row.service,trace_id:row.traceId,span_id:row.spanId,event_time_ns:row.eventTimeNs,payload:row.payload}))
 const observed=await results(logs.searchParams,records,2)
 assert.match(observed,/\+775 ms/)
 assert.match(observed,/lookup waiting/)
 assert.doesNotMatch(observed,/unrelated probe/)
 assert.equal(link(observed,/Back to waterfall/).href,detail.href)
 params.set('snapshot','2')
 assert.deepEqual(Object.fromEntries(link(observed,/Back to results/).searchParams),Object.fromEntries(params))
})

test('Late evidence changes only the new coverage, with no duplicate time or guessed correction',async()=>{
 const original=traceGraph(a,early,false)
 const late=traceGraph(a,[span(a,8,1,'load',850,1100),...early,{...early[1],id:'repeat'}],false)
 const html=await (await tracePage(late,4)).text()
 assert.match(html,/1,200 ms observed window/)
 assert.match(html,/1,000 ms.*350 ms.*200 ms/)
 assert.match(html,/2 identical copies/)
 assert.match(await (await tracePage(original,2)).text(),/800 ms.*300 ms.*400 ms/)
 const asyncChild=traceGraph(a,[...early,span(a,8,1,'load',850,1370)],false)
 const extended=await (await tracePage(asyncChild,4)).text()
 assert.match(extended,/1,200 ms request/)
 assert.match(extended,/1,370 ms observed window[^]*170 ms after the root/)
 assert.match(extended,/1,100 ms.*350 ms.*100 ms/)
 const corrected=traceGraph(b,[...second,{...span(b,5,4,'lookup',1900,2250),id:'correction'}],false)
 const partial=await (await tracePage(corrected,4)).text()
 assert.match(partial,/Incomplete/)
 assert.match(partial,/missing or out of scope parent/)
 assert.match(partial,/No unambiguous direct children/)
 const labels=partial.replace(/<[^>]+>/g,'')
 assert.match(labels,/300 ms · detached · variant 1/)
 assert.match(labels,/350 ms · detached · variant 2/)
 const anchors=[...partial.matchAll(/ id="([^"]+)"/g)].map(match=>match[1])
 assert.equal(new Set(anchors).size,anchors.length)
})
