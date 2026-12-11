import assert from 'node:assert/strict';
import test from 'node:test';
import { assertOpenVacancyBeforeSubmission, inspectAuthoritativeVacancy, previouslyHandledVacancy, runVacancyVerification, vacancyVerificationFeed } from './vacancy-verification-run.mjs';
import { classifyVacancyObservation } from './vacancy-verification.mjs';

const base='https://jobs.example.test';
const ad=base+'/roles/abc-42', form=base+'/apply/abc-42';
const job={id:'fixture-42',url:ad+'?utm_source=fixture',title:'Systems Engineer',company:'Fixture Systems',location:'Berlin'};
const runStartedAt='2026-12-10T09:00:00Z', now=()=>new Date('2026-12-10T09:10:00Z');
const publishers=[{url:base,authority:'employer'}];
const posting={url:ad,'@type':'JobPosting',title:job.title,hiringOrganization:{name:job.company},jobLocation:{address:{addressLocality:'Berlin'}},
  description:'Operates Windows and Linux enterprise infrastructure.',identifier:{value:'42'}};
const page=(entry=posting,link=form)=>`<script type="application/ld+json">${JSON.stringify(entry)}</script><a href="${link}">Apply for this role</a>`;
function fixture({advert=page(),target='<form><input name="name"></form>',status=200,final=ad}={}){
  const calls=[];
  return {calls,fetchPage:async(url,options)=>{
    assert.equal(options.method,'GET');
    assert.equal(options.body,undefined);
    calls.push(url);
    if(url===ad)return {url:final,status,ok:status===200,text:async()=>advert};
    assert.equal(url,form);
    return {url:form,status:200,ok:true,text:async()=>target};
  }};
}

test('a configured exact advert and its published role-specific form enter the staged NEW feed',async()=>{
  const {calls,fetchPage}=fixture();
  const rejected={...job,id:'old',applicationStatus:'Rejected'};
  const unconfigured={...job,id:'mirror',url:'https://mirror.example.test/jobs/abc-42'};
  const run=await runVacancyVerification([job,rejected,unconfigured,job],{
    publishers,runId:'demo-1',runStartedAt,now,fetchPage,previouslyHandled:previouslyHandledVacancy
  });
  assert.deepEqual(calls,[ad,form]);
  assert.deepEqual(run.actionableIds,[job.id]);
  assert.equal(run.notConfigured,1);
  assert.equal(run.duplicateRows,1);
  assert.equal(run.status,'PARTIAL');
  assert.match(run.observations[0].fingerprint,/^[a-f0-9]{64}$/);
  const read=(rows,date=now())=>vacancyVerificationFeed(rows,run,{now:date,previouslyHandled:previouslyHandledVacancy});
  assert.deepEqual(read([job,rejected]).actionableJobs.map(row=>row.id),[job.id]);
  assert.equal(read([{...job,applicationStatus:'Applied'}]).actionableJobs.length,0);
  assert.equal(read([job],new Date('2026-12-11T09:11:00Z')).actionableJobs.length,0);
  assert.equal(rejected.applicationStatus,'Rejected');
});

test('verification fails closed on generic routes, wrong identity, redirects, expired roles and unavailable forms',async()=>{
  for(const [options,expected,maxCalls] of [
    [{advert:page(posting,base+'/apply')},'UNVERIFIED',1],
    [{advert:page({...posting,hiringOrganization:{name:'Different employer'}})},'UNVERIFIED',1],
    [{final:base+'/careers'},'UNVERIFIED',1],
    [{advert:page({...posting,validThrough:'2026-12-09T23:59:59+01:00'})},'EXPIRED',1],
    [{advert:page({...posting,validThrough:'2026-12-09'})},'UNVERIFIED',2],
    [{advert:page({...posting,description:'This job has been filled'})},'CLOSED_CONFIRMED',1],
    [{status:410},'CLOSED_CONFIRMED',1],
    [{status:403},'ACCESS_BLOCKED',1],
    [{status:429},'SOURCE_ERROR',1],
    [{target:'Sign in to continue <form><input></form>'},'UNVERIFIED',2]
  ]){
    const {calls,fetchPage}=fixture(options);
    assert.equal(classifyVacancyObservation(await inspectAuthoritativeVacancy(job,{publishers,runId:'demo-1',now,fetchPage})),expected);
    assert.equal(calls.length,maxCalls);
  }
});

test('a closure between search and final confirmation blocks the next action without clicking or sending',async()=>{
  const first=fixture(),second=fixture({status:410});
  const run=await runVacancyVerification([job],{runId:'demo-1',runStartedAt,publishers,now,fetchPage:first.fetchPage});
  assert.deepEqual(run.actionableIds,[job.id]);
  await assert.rejects(assertOpenVacancyBeforeSubmission(job,{publishers,now,fetchPage:second.fetchPage}),
    {code:'OPEN_VACANCY_REQUIRED',decision:'CLOSED_CONFIRMED'});
  assert.deepEqual(second.calls,[ad]);
});

test('Inline ATS inline form requires a matching official job ID and exact employer and role',async()=>{
  const url='https://inline-ats.example.test/job-finden/job/285623';
  const scoped=[{url:'https://inline-ats.example.test/job-finden/job',authority:'exclusive-recruiter',adapter:'inlineAts-inline'}];
  const exact={...job,url,company:'Inline ATS',title:'IT-Systemadministrator (m/w/d)',location:'Stuttgart'};
  const entry={'@type':'JobPosting',title:exact.title,description:'Windows-Server und Wiederherstellung.',
    identifier:'inlineAts',hiringOrganization:{name:'Inline ATS Systems GmbH'},
    jobLocation:{address:{addressLocality:'Stuttgart'}}};
  const form='<form method="post" id="form" action="#form" enctype="multipart/form-data">'+
    '<input type="email" name="email"><input type="file" name="files[]"></form>';
  const html='<meta property="og:url" content="'+url+'/"><h1>'+exact.title+
    '</h1><p class="jobId"> JOB ID &nbsp;&nbsp; 285623 </p><script type="application/ld+json">'+JSON.stringify(entry)+'</script>'+form;
  for(const [text,verdict] of [[html,'OPEN_VERIFIED'],[html.replace('285623 </p>','285624 </p>'),'UNVERIFIED'],
    [html.replace('action="#form"','action="/contact"'),'UNVERIFIED'],
    [html.replace(form,'<form><input type="email"></form>'),'UNVERIFIED'],
    [html.replace('<h1>'+exact.title,'<h1>Diese Stelle wurde bereits besetzt'),'CLOSED_CONFIRMED']]){
    let reads=0;
    const fetchPage=async(value,opts)=>{
      reads++;
      assert.deepEqual([value,opts.method,opts.body],[url,'GET',undefined]);
      return {url:url+'/',ok:true,status:200,text:async()=>text};
    };
    const observed=await inspectAuthoritativeVacancy(exact,{publishers:scoped,fetchPage,runId:'inline-inlineAts',now});
    assert.equal(classifyVacancyObservation(observed),verdict);
    if(verdict==='OPEN_VERIFIED'){
      assert.equal(observed.requisition,'285623');
      await assert.rejects(assertOpenVacancyBeforeSubmission(exact,{channel:'email',recipient:'recruiter@example.com',publishers:scoped,fetchPage,now}),
        {code:'APPLICATION_ROUTE_MISMATCH'});
      await assert.rejects(assertOpenVacancyBeforeSubmission({...exact,requisition:'282833'},{channel:'portal',publishers:scoped,fetchPage,now}),
        {code:'OPEN_VACANCY_REQUIRED'});
      assert.equal(reads,3);
    }else assert.equal(reads,1);
  }
});

test('secret-like advert query parameters are rejected without any fetch',async()=>{
  const {calls,fetchPage}=fixture();
  for(const param of ['access_token','SessionId','signature','authorization']){
    const observed=await inspectAuthoritativeVacancy({...job,url:ad+'?'+param+'=fixture-secret'},{publishers,runId:'demo-1',now,fetchPage});
    assert.notEqual(classifyVacancyObservation(observed),'OPEN_VERIFIED');
  }
  assert.deepEqual(calls,[]);
});

test('an official application email is verified from the advert only; German date-only cutoffs use Berlin time',async()=>{
  const {calls,fetchPage}=fixture({advert:page({...posting,validThrough:'2026-12-10'},'mailto:apply@example.com')});
  const configured=[{...publishers[0],dateOnlyTimeZone:'Europe/Berlin'}];
  const observation=await inspectAuthoritativeVacancy(job,{publishers:configured,now,fetchPage});
  assert.equal(classifyVacancyObservation(observation),'OPEN_VERIFIED');
  assert.equal(observation.route.kind,'email');
  assert.equal(observation.deadlineAt,'2026-12-10T23:00:00.000Z');
  assert.deepEqual(calls,[ad]);
  const options={publishers:configured,now,fetchPage};
  await assertOpenVacancyBeforeSubmission(job,{...options,channel:'email',recipient:'APPLY@example.com'});
  await assertOpenVacancyBeforeSubmission(job,{...options,channel:'email',recipient:'apply@example.com',message:'Bewerbung, Ref. 42'});
  await assert.rejects(assertOpenVacancyBeforeSubmission(job,{...options,channel:'email',recipient:'apply@example.com',message:'Bewerbung (Referenz 282833)'}),
    {code:'APPLICATION_REFERENCE_MISMATCH'});
  await assert.rejects(assertOpenVacancyBeforeSubmission(job,{...options,channel:'email',recipient:'wrong@example.com'}),
    {code:'APPLICATION_ROUTE_MISMATCH'});
  await assert.rejects(assertOpenVacancyBeforeSubmission(job,{...options,channel:'portal'}),
    {code:'APPLICATION_ROUTE_MISMATCH'});
  const expired=await inspectAuthoritativeVacancy(job,{publishers:configured,now:()=>new Date('2026-12-10T23:01:00Z'),fetchPage});
  assert.equal(classifyVacancyObservation(expired),'EXPIRED');
  const info=fixture({advert:page(posting,'mailto:apply@example.com').replace('Apply for this role','Privacy contact')});
  assert.equal(classifyVacancyObservation(await inspectAuthoritativeVacancy(job,{publishers,now,fetchPage:info.fetchPage})),'UNVERIFIED');
});

test('verified aliases of the same publisher requisition collapse without merging distinct locations or IDs',async()=>{
  const alternate=base+'/roles/alternate-42', another=base+'/roles/abc-43', stuttgart=base+'/roles/stuttgart-42';
  const jobs=[job,{...job,id:'alias',url:alternate},{...job,id:'different-location',url:stuttgart,location:'Stuttgart'},
    {...job,id:'different-requisition',url:another}];
  const fetchPage=async(url,{method,body})=>{
    assert.equal(method,'GET');assert.equal(body,undefined);
    const isAdvert=/\/roles\//.test(url);
    const role=url.endsWith('-43')?'43':'42';
    const text=isAdvert?page({...posting,url,identifier:{value:role},jobLocation:{address:{addressLocality:url===stuttgart?'Stuttgart':'Berlin'}}},base+'/apply/abc-'+role):'<form><input name="name"></form>';
    return {ok:true,status:200,url,text:async()=>text};
  };
  const result=await runVacancyVerification(jobs,{runId:'demo-1',runStartedAt,publishers,now,fetchPage});
  assert.deepEqual(result.actionableIds,[job.id,'different-location','different-requisition']);
  assert.equal(result.duplicateVerifiedRequisitions,1);
});

test('configured Rexx split route requires the exact canonical advert and same numbered form',async()=>{
  const rexAd=base+'/Teaching-j334.html',rexForm=base+'/Teaching-f334.html';
  const school={...job,url:rexAd};
  const configured=[{...publishers[0],adapter:'rexx-job-page'}];
  const {url,identifier,...structured}=posting;
  for(const link of [rexForm,base+'/Teaching-f335.html']){
    const calls=[];
    const result=await inspectAuthoritativeVacancy(school,{publishers:configured,now,fetchPage:async(url,options)=>{
      assert.equal(options.method,'GET');calls.push(url);
      return {url,status:200,ok:true,text:async()=>url===rexAd
        ? `<link rel="canonical" href="${rexAd}">`+page(structured,link)
        : '<form><input name="name"></form>'};
    }});
    assert.equal(classifyVacancyObservation(result),link===rexForm?'OPEN_VERIFIED':'UNVERIFIED');
    assert.deepEqual(calls,link===rexForm?[rexAd,rexForm]:[rexAd]);
  }
});

test('configured Personio route requires the canonical job ID and exact same-tenant form',async()=>{
  const personio=base+'/job/2824723?language=de',application=base+'/job/2824723/apply?language=de';
  const configured=[{...publishers[0],adapter:'personio-job-page'}];
  const {url,identifier,...structured}=posting;
  for(const [providerId,form,expected] of [
    ['2824723-109003',application,'OPEN_VERIFIED'],
    ['9988776-109003',application,'UNVERIFIED'],
    ['2824723-109003',base+'/job/9988776/apply?language=de','UNVERIFIED'],
    ['2824723-109003',base+'/job/2824723/contact?language=de','UNVERIFIED']
  ]){
    const calls=[];
    const observed=await inspectAuthoritativeVacancy({...job,url:personio},{publishers:configured,now,
      fetchPage:async(url,options)=>{
        assert.equal(options.method,'GET');assert.equal(options.body,undefined);calls.push(url);
        const markup=url===personio?`<link rel="canonical" href="${personio}">`+page({...structured,identifier:{value:providerId}},form)
          :'<form><input name="name"></form>';
        return {ok:true,status:200,url,text:async()=>markup};
      }});
    assert.equal(classifyVacancyObservation(observed),expected);
    assert.deepEqual(calls,expected==='OPEN_VERIFIED'?[personio,application]:[personio]);
  }
});

test('Personio accepts a canonical default locale on a bare path, but no different identity or arbitrary selector',async()=>{
  const detail=base+'/job/2824723',apply=detail+'/apply';
  const configured=[{...publishers[0],adapter:'personio-job-page'}];
  const {url,identifier,...structured}=posting;
  for(const [canonical,form,expected] of [
    [detail+'?language=en',apply,'OPEN_VERIFIED'],
    [detail+'?language=en',apply+'?language=en','OPEN_VERIFIED'],
    [detail+'?language=en&language=de',apply,'UNVERIFIED'],
    [detail+'?role=other',apply,'UNVERIFIED'],
    [base+'/job/9988776?language=en',apply,'UNVERIFIED'],
    ['https://other.example.test/job/2824723?language=en',apply,'UNVERIFIED'],
    [detail+'?language=en',apply+'?redirect=other','UNVERIFIED']
  ]){
    const calls=[];
    const result=await inspectAuthoritativeVacancy({...job,url:detail},{publishers:configured,now,
      fetchPage:async(u,options)=>{
        assert.equal(options.method,'GET');assert.equal(options.body,undefined);
        calls.push(u);
        return {ok:true,status:200,url:u,text:async()=>u===detail?
          `<link rel="canonical" href="${canonical}">`+page({...structured,identifier:{value:'2824723-109003'}},form):
          '<form><input name="name"></form>'};
      }});
    assert.equal(classifyVacancyObservation(result),expected);
    assert.deepEqual(calls,expected==='OPEN_VERIFIED'?[detail,form]:[detail]);
  }
});
