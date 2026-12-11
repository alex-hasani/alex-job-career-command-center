import assert from 'node:assert/strict';
import test from 'node:test';
import {researchRobotsAllows,runPublicResearchDiscovery} from './public-research-discovery.mjs';

test('research honors crawler-specific robots policy and longest matching rule',()=>{
  const robots='User-agent: *\nDisallow: /\n\nUser-agent: AlexJobDiscovery\nDisallow: /private\nAllow: /private/share$';
  const page=path=>new URL('https://fixture.example.test'+path);
  assert.equal(researchRobotsAllows(robots,page('/public')),true);
  assert.equal(researchRobotsAllows(robots,page('/private')),false);
  assert.equal(researchRobotsAllows(robots,page('/private/share')),true);
  assert.equal(researchRobotsAllows(robots,page('/private/share?x=1')),false);
  assert.equal(researchRobotsAllows(robots,page('/public'),'OtherBot'),false);
});

test('public research indexes use GET, do not follow leads or robots exclusions, and keep leads outside vacancies',async()=>{
  const site='https://fixture.example.test', urls=[];
  const source=(family,path)=>({family,url:site+path,name:family,allowPublicRead:true,terms:['infrastructure'],headingLeads:true});
  const sources=[source('targets','/targets'),source('specialists','/private'),source('triggers','/news'),{...source('ecosystem','/ecosystem'),allowPublicRead:false}];
  const response=(url,status,body)=>({url,status,ok:status===200,text:async()=>body,headers:{get:()=> 'text/html'}});
  const {attempts,researchLeads}=await runPublicResearchDiscovery(sources,{fetchPage:async(url,options)=>{
    urls.push(url);assert.equal(options.method,'GET');assert.equal(options.redirect,'error');assert.equal(options.body,undefined);
    if(url.endsWith('/robots.txt'))return response(url,200,'User-agent: *\nDisallow: /private');
    return response(url,200,`<main><h2>Infrastructure investment announced</h2>
      <a href="/detail">Infrastructure operations for Europe</a>
      <a href="mailto:contact@example.com">Infrastructure email</a>
      <p>${'Public research page content. '.repeat(5)}</p></main>`);
  }});
  assert.deepEqual(urls,[site+'/robots.txt',site+'/targets',site+'/news']);
  assert.deepEqual(attempts.map(row=>row.status),['ok','access_restricted','ok','not_configured']);
  assert.ok(researchLeads.length>0&&researchLeads.every(row=>row.kind==='RESEARCH_LEAD'&&!row.applicationUrl));
});

test('a configured delegated careers link is retained only as a research signal',async()=>{
  const index='https://publisher.example.test/careers',url='https://ats.example.test/42/job.html';
  const title='Head of IT Governance and Operations';
  const calls=[];
  const {researchLeads}=await runPublicResearchDiscovery([{
    family:'triggers',url:index,name:'Official career research',allowPublicRead:true,
    delegatedLinkOrigin:'https://ats.example.test/',accessibleLinkLabels:true,terms:[title]
  }],{fetchPage:async(target,options)=>{
    calls.push(target);
    assert.equal(options.method,'GET');
    return {url:target,status:200,ok:true,headers:new Headers({'content-type':'text/html'}),text:async()=>target===index
      ? `<main><p>${'Official listing research. '.repeat(5)}</p>
        <a href="${url}" aria-label="${title} (opens in a new tab)"><img src="arrow.svg"></a>
        <a href="https://mirror.example.test/42" aria-label="${title}"><img src="arrow.svg"></a>
        <a href="https://ats.example.test/43?access_token=test" aria-label="${title}"><img src="arrow.svg"></a>
        </main>`:'User-agent: *\nAllow: /'};
  }});
  assert.deepEqual(calls,['https://publisher.example.test/robots.txt',index]);
  assert.deepEqual(researchLeads.map(row=>[row.title,row.url,row.kind,row.applicationUrl]),[[title,url,'RESEARCH_LEAD',undefined]]);
});
