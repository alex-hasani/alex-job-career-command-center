import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import {openJobDatabase} from './job-database.mjs';
import {inspectSavedVacancy,recheckSavedVacancies} from './vacancy-verification-run.mjs';

const now=()=>new Date('2026-12-11T12:00:00Z');
const job={id:'fixture',title:'Systems Engineer',company:'Fixture Employer',location:'Berlin',source:'Fixture',
  url:'https://careers.example.com/jobs/42',requisition:'42'};
const posting={url:job.url,'@type':'JobPosting',title:job.title,hiringOrganization:{name:job.company},
  jobLocation:{address:{addressLocality:'Berlin'}},identifier:{value:'42'}};
const page=(entry,{http=200,url=job.url}={})=>async(_url,options)=>{
  assert.equal(options.method,'GET');
  return {status:http,ok:http===200,url,text:async()=>`<script type="application/ld+json">${JSON.stringify(entry)}</script>`};
};

test('saved vacancy checks require matching closure evidence and leave access failures inconclusive',async()=>{
  const closed={...posting,description:'This position is no longer available.'};
  for(const [fixture,expected] of [
    [page(closed),'CLOSED'],
    [page({...posting,validThrough:'2026-12-10T12:00:00Z'}),'CLOSED'],
    [page({...posting,validThrough:'2026-12-12T12:00:00Z'}),'OPEN'],
    [page({...closed,hiringOrganization:{name:'Different employer'}}),'UNKNOWN'],
    [page({...closed,identifier:{value:'43'}}),'UNKNOWN'],
    [page(closed,{url:'https://careers.example.com/jobs/43'}),'UNKNOWN'],
    [page(closed,{http:404}),'UNKNOWN'],
    [page(closed,{http:403}),'UNKNOWN'],
    [page({}),'UNKNOWN'],
  ]){
    const result=await inspectSavedVacancy(job,{fetchPage:fixture,now});
    assert.equal(result.status,expected);
  }
  const publishers=[{authority:'employer',url:'https://careers.example.com/jobs'}];
  assert.equal((await inspectSavedVacancy(job,{publishers,fetchPage:page(closed,{http:404}),now})).status,'UNKNOWN');
  assert.equal((await inspectSavedVacancy(job,{publishers,fetchPage:page(closed,{http:410}),now})).status,'CLOSED');
});

test('rotating saved checks persist only confirmed closure as Case Closed without losing notes or changing other application statuses',async()=>{
  const database=openJobDatabase(':memory:');
  try{
    const listing=(id,title)=>({...job,id,title,url:`https://careers.example.com/jobs/${id}`});
    database.saveRefresh([listing('closed','Closed job'),listing('unknown','Unknown job'),listing('prepared','Prepared job'),listing('pending','Pending job')],[],'seed');
    database.updateApplication('closed',{applicationComment:'keep this note'});
    database.updateApplication('prepared',{applicationStatus:'Preparing'});
    const records=database.listJobs();
    assert.ok(records.every(row=>row.firstSeenAt));
    const result=await recheckSavedVacancies(records,{limit:2,record:database.recordSavedVacancyCheck,inspect:async row=>({
      status:row.id==='closed'?'CLOSED':'UNKNOWN',checkedAt:now().toISOString(),reason:'fixture'
    })});
    assert.deepEqual(result,{checked:2,closed:1,open:0,unknown:1,remaining:2});
    assert.equal(database.getJob('closed').applicationStatus,'Case Closed');
    assert.equal(database.getJob('closed').applicationComment,'keep this note');
    assert.equal(database.getJob('closed').applicationHistory[0].source,'system:saved-vacancy-check');
    assert.equal(database.getJob('prepared').applicationStatus,'Preparing');
    await recheckSavedVacancies(database.listJobs(),{record:database.recordSavedVacancyCheck,inspect:async row=>({
      status:row.id==='prepared'?'CLOSED':'UNKNOWN',checkedAt:now().toISOString(),reason:'fixture'
    })});
    assert.equal(database.getJob('unknown').applicationStatus,'Not recorded');
    assert.equal(database.getJob('prepared').applicationStatus,'Preparing');
    database.updateApplication('unknown',{applicationStatus:'Applied'});
    assert.equal(database.recordSavedVacancyCheck(records.find(row=>row.id==='unknown'),{status:'CLOSED',checkedAt:now().toISOString()}),false);
    database.saveRefresh([listing('closed','Closed job')],[],'repeat');
    assert.equal(database.getJob('closed').applicationStatus,'Case Closed');
    assert.equal(database.getJob('closed').applicationHistory.filter(event=>event.newStatus==='Case Closed').length,1);
  }finally{database.db.close();}
});

test('list and board append a small NEW badge only to newly discovered records',async()=>{
  const html=await readFile(new URL('./index.html',import.meta.url),'utf8');
  const helper=html.match(/function jobTitleHtml\(job\) \{[\s\S]*?\n      \}/)?.[0];
  assert.ok(helper);
  const render=runInNewContext(`(${helper})`,{escapeHtml:value=>value.replace('<','&lt;')});
  assert.equal(render({title:'<Saved'}),'&lt;Saved');
  assert.equal(render({title:'<New',newlyDiscovered:true}),'&lt;New <small class="job-new">NEW</small>');
  assert.match(html,/<h3>\$\{jobTitleHtml\(j\)\}<\/h3>/);
  assert.match(html,/<h4>\$\{jobTitleHtml\(j\)\}<\/h4>/);
});
