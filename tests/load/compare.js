// Paired runs with the same authenticated users. Alternate order across repeated experiments.
import http from 'k6/http'
import { check,fail,sleep } from 'k6'
import { Trend } from 'k6/metrics'
const hot=new Trend('hot_ms',true), spread=new Trend('spread_ms',true)
const base='http://api:8090/api/v1'
const ids=__ENV.DRIVES.split(',')
export const options={
  scenarios:{compare:{executor:'per-vu-iterations',vus:100,iterations:1,maxDuration:'2m'}},
  summaryTrendStats:['med','p(95)','p(99)','max'],
  thresholds:{checks:['rate==1'],http_req_failed:['rate==0']}
}
export function setup(){return Date.now()+40000}
export default function(start){
  sleep(__VU*0.15)
  const token=()=>http.get(base+'/csrf').json('token')
  const login=http.post(base+'/session',{username:'resident'+__VU,password:__ENV.DEMO_PASSWORD,_csrf:token()})
  if(login.status!==204) fail('Bad session')
  const csrf=token()
  for(let i=0;i<2;i++) {
    const at=start+12000*i
    const isHot=(__ENV.REVERSE==='1'?i===1:i===0)
    const driveId=ids[isHot?0:1+__VU%10]
    if(Date.now()>at) fail('Missed rendezvous')
    sleep((at-Date.now())/1000)
    const res=http.post(base+'/entries',JSON.stringify({driveId}),{headers:{
      'Content-Type':'application/json','X-CSRF-TOKEN':csrf,'Idempotency-Key':driveId
    }})
    ;(isHot?hot:spread).add(res.timings.duration)
    check(res,{'seat confirmed':r=>r.status===201&&r.json('state')==='CONFIRMED'})
  }
}
