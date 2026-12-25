// Run only inside the disposable Compose network via scripts/race.sh.
import http from 'k6/http'
import { check, fail, sleep } from 'k6'
import { Trend, Counter } from 'k6/metrics'
import crypto from 'k6/crypto'

const n = Number(__ENV.USERS)
const failover = __ENV.WRITE_FAILOVER === '1'
const stepped = __ENV.WRITE_STEPS === '1'
const steps = stepped ? [
  { first: 1, offset: 0, rate: 10 },
  { first: 101, offset: 10000, rate: 25 },
  { first: 251, offset: 16000, rate: 50 },
].map(step => ({
  ...step,
  duration: new Trend('write_ms_at_' + step.rate, true),
  lag: new Trend('start_lag_ms_at_' + step.rate, true),
  requests: new Counter('writes_at_' + step.rate),
})) : []
const base = 'http://api:8090/api/v1'
const latency = new Trend('allocation_ms',true)
const confirmed = new Counter('confirmed')
const waiting = new Counter('waiting')
export const options = {
  scenarios: { race:{executor:'per-vu-iterations',vus:n,iterations:1,maxDuration:'6m'} },
  summaryTrendStats:['avg','med','p(95)','p(99)','max'],
  thresholds:{ checks:['rate==1'], confirmed:['count=='+(n===100?1:100)],waiting:['count=='+(n===100?99:400)],http_req_failed:['rate==0'] }
}
// Stop this iteration on a missing prerequisite. Do not send an invalid booking
// or print tokens, cookies or response bodies in the diagnostic.
function prerequisite(stage, response, status, field) {
  const stop = () => fail(stage+' failed HTTP '+response.status+' request '+(response.headers['X-Request-Id'] || 'no-id'))
  if (response.status !== status) stop()
  if (!field) return
  let value
  try {
    value = response.json(field)
  } catch {
    stop()
  }
  if (!value) stop()
  return value
}
export function setup() {
  prerequisite('Startup', http.get(base+'/csrf'), 200, 'token')
  return Date.now()+Number(__ENV.PREP_SECONDS)*1000
}
export default function (start) {
  sleep((__VU-1)*0.13)
  const csrf=stage=>prerequisite(stage, http.get(base+'/csrf'), 200, 'token')
  const login=http.post(base+'/session',{username:'resident'+__VU,password:__ENV.DEMO_PASSWORD,_csrf:csrf('Login CSRF')})
  prerequisite('Login', login, 204)
  const id=prerequisite('Drive search', http.get(base+'/drives?q='+(n===100?'Willow':'Lakeview')), 200, '0.id')
  const bytes=new Uint8Array(crypto.randomBytes(16))
  const hex=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')
  const key=hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.*)$/,'$1-$2-$3-$4-$5')
  const params={timeout:'15s',headers:{'Content-Type':'application/json','X-CSRF-TOKEN':csrf('Booking CSRF'),'Idempotency-Key':key}}
  if(Date.now()>start) fail('Missed barrier')
  // Log in once via the internal API. Only failover writes use the reverse proxy.
  const endpoint = failover ? 'http://web:8080/api/v1/entries' : base+'/entries'
  if (failover) params.cookies={SESSION:http.cookieJar().cookiesForURL(base+'/entries').SESSION[0]}
  const step = stepped ? steps[__VU <= 100 ? 0 : __VU <= 250 ? 1 : 2] : null
  const due = step
    ? start + step.offset + (__VU - step.first) * 1000 / step.rate
    : start + (failover ? (__VU - 1) * 100 : 0)
  sleep(Math.max(0,due-Date.now())/1000)
  const began=Date.now()
  const body=JSON.stringify({driveId:id})
  let res=http.post(endpoint,body,params)
  if (failover && (res.status===0 || res.status>=500)) {
    sleep(0.25+Math.random()*0.25)
    res=http.post(endpoint,body,params)
  }
  if (step) {
    step.lag.add(began - due)
    step.duration.add(res.timings.duration)
    step.requests.add(1)
  }
  latency.add(failover ? Date.now()-began : res.timings.duration)
  if (res.status!==201) console.error('Booking failed: HTTP '+res.status+' request '+(res.headers['X-Request-Id']||'no-id'))
  if (!check(res,{'created':r=>r.status===201})) return
  confirmed.add(res.json('state')==='CONFIRMED'?1:0)
  waiting.add(res.json('state')==='WAITING'?1:0)
}
