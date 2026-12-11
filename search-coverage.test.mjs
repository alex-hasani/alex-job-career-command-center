import assert from 'node:assert/strict';
import test from 'node:test';
import { sourceDiscoveryFamily, summarizeSearchCoverage, VACANCY_SEARCH_FAMILIES } from './search-coverage.mjs';

test('nine discovery families report failed and unconfigured coverage without confusing a zero result with a failure',()=>{
  assert.equal(sourceDiscoveryFamily({kind:'Employer careers'}),'employers');
  assert.equal(sourceDiscoveryFamily({kind:'Professional network'}),'networks');
  assert.equal(sourceDiscoveryFamily({kind:'Recruitment agency'}),'networks');
  assert.equal(sourceDiscoveryFamily({type:'unknown'}),null);
  const report=summarizeSearchCoverage({track:'it',query:'Linux',location:'Berlin',
    attempts:[{family:'boards',status:'no_matches'},{family:'boards',status:'needs_key'},{family:'employers',status:'unavailable'},
      {family:'existing',status:'ok'},{family:null,status:'ok'}],excluded:{targets:'no-target-adapter'},
    verification:{notConfigured:0,budgetExcluded:0}});
  const byId=Object.fromEntries(report.families.map(item=>[item.id,item]));
  assert.equal(report.families.length,9);
  assert.equal(report.status,'PARTIAL');
  assert.equal(report.unclassified,1);
  assert.equal(byId.boards.status,'PARTIAL');
  assert.deepEqual(byId.boards.reasons,['credential-not-configured']);
  assert.equal(byId.employers.status,'PARTIAL');
  assert.equal(byId.existing.status,'ATTEMPTED');
  assert.equal(byId.targets.status,'NOT_RUN');
  assert.deepEqual(byId.targets.reasons,['no-target-adapter']);
});

test('complete coverage requires real attempts in all families and no outstanding verification budget',()=>{
  const attempts=Object.keys(VACANCY_SEARCH_FAMILIES).map(family=>({family,status:'no_matches'}));
  assert.equal(summarizeSearchCoverage({attempts,verification:{notConfigured:0,budgetExcluded:0}}).status,'COMPLETE');
  assert.equal(summarizeSearchCoverage({attempts,verification:{notConfigured:1,budgetExcluded:0}}).status,'PARTIAL');
  assert.equal(summarizeSearchCoverage({attempts,verification:{notConfigured:0,budgetExcluded:0,counts:{ACCESS_BLOCKED:1}}}).status,'PARTIAL');
});
