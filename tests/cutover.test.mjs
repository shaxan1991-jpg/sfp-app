import test from 'node:test'
import assert from 'node:assert/strict'
import {preflight} from '../tools/verify-cutover.mjs'

const source={
 botId:'111111',groupId:'-222222',mode:'production',demoProfiles:0,labEnabled:false,
 through:'2026-12-31',lastUpdate:91,
 people:[{employeeKey:'owner',telegramId:'300001',role:'ADMIN',active:true},
 {employeeKey:'former',telegramId:'300003',role:'HOSTESS',active:false,accessRevoked:true},
 {employeeKey:'a',telegramId:'300002',role:'HOSTESS',team:'Test',active:true}],
 periods:[{employeeKey:'a',month:'2026-12',closed:true,grade:'A',ratesVersion:'fixture',cut:'2026-12-31',
  plan:{ecc:50,meet:10,ea:3,hours:20},gt:null,tg:60,calls:55,yap:0,net:100}],
 reports:[{employeeKey:'a',day:'2026-12-31',source:'official',ecc:60,meet:12,ea:4,hours:20.5}]
}
const checks={backupRestored:true,rollbackRehearsed:true,tokenRotated:true,phoneRolesChecked:true,
 deliveryReplayChecked:true,pendingQueueReconciled:true,testAccessDisabled:true,ownerApproved:true}
test('matching exports can only go to review, not automatic activation',()=>{
 const target=structuredClone(source);target.people.reverse()
 assert.equal(preflight({source,target,checks}).decision,'REVIEW')
 assert.equal(preflight({}).decision,'STOP')
 assert.equal(preflight({source,target}).decision,'STOP')
})
test('block identity, financial, rollover and replay errors without printing employee details',()=>{
 for(const mutate of [
  x=>x.people[2].telegramId=x.people[0].telegramId,
  x=>x.people[2].role='OBSERVER',x=>x.people[1].accessRevoked=false,
  x=>x.periods[0].net++,x=>x.periods[0].yap=1,x=>x.periods[0].cut='2026-12-27',
  x=>x.reports[0].hours=21,x=>x.reports.push(x.reports[0]),x=>x.reports=[],
  x=>x.groupId='-222223',x=>x.botId='111112',x=>x.labEnabled=true,x=>x.lastUpdate--,
  x=>x.through='2027-01-01',x=>x.mode='test'
 ]){
  const target=structuredClone(source)
  mutate(target)
  const result=preflight({source,target,checks})
  assert.equal(result.decision,'STOP')
  assert.doesNotMatch(JSON.stringify(result),/300002|300001|300003|former/)
 }
 for(const flag of Object.keys(checks))assert.equal(preflight({source,target:source,checks:{...checks,[flag]:false}}).decision,'STOP')
})

test('even matching exports must reject shared or malformed identities',()=>{
 for(const mutate of [
  x=>x.people[1].telegramId=x.people[2].telegramId,
  x=>x.people[0].employeeKey=' owner',
  x=>x.reports[0].employeeKey=['a'],
  x=>x.reports[0].day='2026-12-32'
 ]){
  const bad=structuredClone(source)
  mutate(bad)
  assert.equal(preflight({source:bad,target:bad,checks}).decision,'STOP')
 }
})

test('matching exports cannot hide invalid plans, deductions or reports',()=>{
 for(const mutate of [
  x=>x.periods[0].plan.ea=0.5,
  x=>x.periods[0].plan.meet=100001,
  x=>x.periods[0].plan.hours=744.01,
  x=>x.periods[0].plan.hours=20.001,
  x=>x.periods[0].yap=1001,
  x=>x.periods[0].gt=79.999,
  x=>x.periods[0].net=99.99,
  x=>x.reports[0].ecc=100001,
  x=>x.reports[0].hours=7.001,
  x=>x.through='2026-12-30'
 ]){
  const bad=structuredClone(source)
  mutate(bad)
  assert.equal(preflight({source:bad,target:structuredClone(bad),checks}).decision,'STOP')
 }
 const good=structuredClone(source)
 Object.assign(good.periods[0],{tg:30.01,gt:80,yap:0,net:0})
 Object.assign(good.reports[0],{ecc:100000,hours:7.25})
 assert.equal(preflight({source:good,target:structuredClone(good),checks}).decision,'REVIEW')
})
