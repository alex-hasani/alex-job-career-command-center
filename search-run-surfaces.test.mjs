import assert from 'node:assert/strict';
import test from 'node:test';
import {resolveSearchRunInput,stageImportedVacancy,verifiedSearchSurface} from './search-run-surfaces.mjs';
import {previouslyHandledVacancy} from './vacancy-verification-run.mjs';

test('scheduled invocations are opt-in and use only criteria from the matching saved-search store',()=>{
  const input={trigger:'scheduled',savedSearchId:'it-1',query:'client override',includeRemoteAnywhere:true};
  const options={allowScheduled:true,listSavedSearches:()=>[
    {id:'it-1',criteria:{query:'Linux',location:'Berlin',includeRemoteAnywhere:false}}
  ]};
  assert.throws(()=>resolveSearchRunInput(input),{status:409});
  assert.throws(()=>resolveSearchRunInput({...input,savedSearchId:'teaching-1'},options),{status:404});
  assert.deepEqual(resolveSearchRunInput(input,options),{
    query:'Linux',location:'Berlin',includeRemoteAnywhere:false,trigger:'scheduled',savedSearchId:'it-1'
  });
});

test('an imported job retains source data and application history but cannot promote itself',()=>{
  const original={id:'external',title:'Fixture',applicationStatus:'Applied',legacyCustom:'keep',
    verifiedAt:'2026-12-10T09:10:00Z',verificationStatus:'OPEN_VERIFIED',verificationRunId:'forged',
    vacancyObservation:{pageState:'active-exact'},vacancyRun:{actionableIds:['external']}};
  const result=stageImportedVacancy(original);
  assert.equal(result.verificationStatus,'UNVERIFIED');
  assert.equal(result.applicationStatus,original.applicationStatus);
  assert.equal(result.legacyCustom,'keep');
  assert.equal(result.sourceReportedVerifiedAt,original.verifiedAt);
  for(const key of ['verifiedAt','verificationRunId','vacancyObservation','vacancyRun'])assert.ok(!Object.hasOwn(result,key));
  assert.equal(original.verificationStatus,'OPEN_VERIFIED');
});

test('dashboard notifications count only fresh actionable results, without any delivery transport',()=>{
  const published={id:'open'},blocked={id:'blocked'},stale={id:'stale'},handled={id:'handled',applicationStatus:'Applied'};
  const runId='scheduled-1',runStartedAt='2026-12-10T09:00:00Z', checkedAt='2026-12-10T09:05:00Z';
  const observe=id=>({runId,canonicalId:id,checkedAt,httpStatus:200,authority:'employer',
    sourceUrl:'https://fixture.example.test/jobs/'+id,identityMatch:'exact',pageState:'active-exact',
    route:{kind:'form',roleSpecific:true,checked:true}});
  const run={runId,runStartedAt,trigger:'scheduled',coverage:{status:'PARTIAL'},actionableIds:['open','blocked','stale','handled'],
    observations:[observe('open'),{...observe('blocked'),httpStatus:403},{...observe('stale'),runId:'past'},observe('handled')]};
  const jobs=[published,blocked,stale,handled];
  const get=(now,track='it')=>verifiedSearchSurface(jobs,run,{now:new Date(now),track,previouslyHandled:previouslyHandledVacancy});
  const live=get('2026-12-10T09:10:00Z');
  assert.equal(live.searchNotice.channel,'dashboard');
  assert.equal(live.searchNotice.count,1);
  assert.equal(live.searchNotice.trigger,'scheduled');
  assert.match(live.searchNotice.message,/coverage incomplete/);
  assert.equal(get('2026-12-10T09:11:00Z').searchNotice.id,live.searchNotice.id);
  assert.notEqual(get('2026-12-10T09:11:00Z','teaching').searchNotice.id,live.searchNotice.id);
  assert.equal(get('2026-12-11T09:06:00Z').searchNotice.count,0);
});
