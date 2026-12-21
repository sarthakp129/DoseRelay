import http from 'k6/http'
import { fail } from 'k6'
const url='http://web:8080/api/v1'
export default function(){
  const token=()=>http.get(url+'/csrf').json('token')
  if(http.post(url+'/session',{username:__ENV.ACCOUNT,password:__ENV.DEMO_PASSWORD,_csrf:token()}).status!==204) fail('Login failed')
  const rows=http.get(url+'/me/entries').json()
  const entry=rows.find(e=>e.name==='Willow Health Centre' && e.state==='CONFIRMED')
  if(!entry || http.post(url+'/entries/'+entry.id+'/cancel',null,{headers:{'X-CSRF-TOKEN':token()}}).status!==200) fail('Cancellation failed')
}
