import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyVacancyObservation,selectActionableVacancies} from './vacancy-verification.mjs';

const runId='refresh-fixture', runStartedAt='2026-12-10T09:00:00Z';
const observation={
  canonicalId:'fixture-role',
  authority:'ats',
  identityMatch:'exact',
  runId,
  checkedAt:'2026-12-10T09:05:00Z',
  sourceUrl:'https://careers.example.test/roles/1',
  httpStatus:200,
  pageState:'active-exact',
  route:{kind:'form',roleSpecific:true,checked:true}
};

test('only authoritative exact positive vacancy and application-route evidence can qualify',()=>{
  assert.equal(classifyVacancyObservation(observation),'OPEN_VERIFIED');
  for(const [changes,expected] of [
    [{authority:'aggregator'},'UNVERIFIED'],
    [{sourceUrl:`https://user:secret${'@'}careers.example.test/roles/1`},'UNVERIFIED'],
    [{identityMatch:'unrelated'},'UNVERIFIED'],
    [{pageState:'careers-home'},'UNVERIFIED'],
    [{route:{...observation.route,roleSpecific:false}},'UNVERIFIED'],
    [{checkedAt:'2026-12-10T09:05:00'},'UNVERIFIED'],
    [{httpStatus:404},'CLOSED_CONFIRMED'],
    [{httpStatus:410},'CLOSED_CONFIRMED'],
    [{pageState:'soft-404'},'CLOSED_CONFIRMED'],
    [{pageState:'closed'},'CLOSED_CONFIRMED'],
    [{pageState:'superseded'},'SUPERSEDED'],
    [{deadlineAt:'2026-12-09T23:00:00Z'},'EXPIRED'],
    [{httpStatus:403},'ACCESS_BLOCKED'],
    [{pageState:'captcha'},'ACCESS_BLOCKED'],
    [{httpStatus:429},'SOURCE_ERROR'],
    [{httpStatus:503},'SOURCE_ERROR'],
    [{transportError:'timeout'},'SOURCE_ERROR'],
    [{postedAt:'2026-09-10'},'OPEN_VERIFIED'],
    [{authority:'exclusive-recruiter',route:{kind:'email',roleSpecific:true,checked:true}},'OPEN_VERIFIED'],
    [{authority:'ba',route:{kind:'official-instructions',roleSpecific:true,checked:true}},'OPEN_VERIFIED']
  ])assert.equal(classifyVacancyObservation({...observation,...changes}),expected,JSON.stringify(changes));
});

test('stale, historical, duplicate and contradicted candidates are not actionable in the current run',()=>{
  const candidate={id:observation.canonicalId,eligible:true,newApplicationEligible:true,observations:[observation]};
  const context={runId,runStartedAt,now:new Date('2026-12-10T10:00:00Z')};
  assert.deepEqual(selectActionableVacancies([candidate,candidate],context).map(row=>row.id),[candidate.id]);
  for(const excluded of [
    {...candidate,newApplicationEligible:false},
    {...candidate,observations:[]},
    {...candidate,observations:[{...observation,runId:'past'}]},
    {...candidate,observations:[{...observation,checkedAt:'2026-12-10T08:59:59Z'}]},
    {...candidate,observations:[{...observation,canonicalId:'different-requisition'}]},
    {...candidate,identityConflict:true},
    {...candidate,observations:[observation,{...observation,pageState:'closed'}]}
  ])assert.deepEqual(selectActionableVacancies([excluded],context),[]);
  assert.deepEqual(selectActionableVacancies([candidate,{...candidate,observations:[{...observation,pageState:'closed'}]}],context),[]);
  assert.deepEqual(selectActionableVacancies([candidate],{...context,freshnessMs:30*60*1000}),[]);
  assert.deepEqual(selectActionableVacancies([candidate],{...context,now:new Date('2026-12-11T09:05:01Z'),freshnessMs:48*60*60*1000}),[]);
});
