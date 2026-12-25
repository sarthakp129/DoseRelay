import http from 'k6/http'
import { check, fail } from 'k6'
const url='http://web:8080/api/v1'
export const options={
  scenarios:{ reads:{executor:'ramping-arrival-rate',startRate:10,timeUnit:'1s',preAllocatedVUs:30,maxVUs:60,
    stages:[{target:10,duration:'15s'},{target:25,duration:'10s'},{target:25,duration:'15s'},
            {target:50,duration:'10s'},{target:50,duration:'15s'}]} },
  summaryTrendStats:['avg','med','p(95)','p(99)','max'],
  thresholds:{checks:['rate>0.99'],dropped_iterations:['count==0']}
}
export function setup(){
  const token=http.get(url+'/csrf').json('token')
  const r=http.post(url+'/session',{username:'resident1',password:__ENV.DEMO_PASSWORD,_csrf:token})
  if(r.status!==204) fail('Unable to start session')
  return http.cookieJar().cookiesForURL(url+'/drives').SESSION[0]
}
export default function(session){
  const r=http.get(url+'/drives',{cookies:{SESSION:session}})
  check(r,{'drive search':res=>res.status===200 && res.json().length>=2})
}
