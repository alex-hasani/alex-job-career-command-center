import assert from 'node:assert/strict';
import test from 'node:test';
import {inspectSmartRecruitersPublic,searchSmartRecruitersPublic} from './smartrecruiters-public.mjs';
import {classifyVacancyObservation} from './vacancy-verification.mjs';

const tenant='ExampleCompany',id='123456789';
const ad=`https://jobs.smartrecruiters.com/${tenant}/${id}`;
const applyUrl=ad+'-fixture?oga=true',jobAdId='7c3843f6-da29-479e-a2cd-a06282493cd7';
const details={id,name:'Infrastructure Engineer',company:{identifier:tenant,name:'Example Company'},
  location:{city:'Berlin',country:'de'},active:true,visibility:'PUBLIC',uuid:jobAdId,jobAdId:'3950e4b7-acb3-405c-a14c-0fed2d57c777',postingUrl:ad,applyUrl,
  jobAd:{sections:{jobDescription:{text:'Declared public job duties'}}}};
const approved={url:ad,title:details.name,company:details.company.name,location:'Berlin'};
const response=(url,status,value)=>({url,status,ok:status===200,json:async()=>value,text:async()=>String(value??'')});

test('documented public ATS uses the configured tenant and never includes other-country or internal results',async()=>{
  const jobs=await searchSmartRecruitersPublic(tenant,{terms:['Linux'],fetchPage:async(url,options)=>{
    assert.equal(options.method,'GET');assert.equal(options.body,undefined);
    assert.equal(new URL(url).searchParams.get('destination'),'PUBLIC');
    return response(url,200,{content:[details,{...details,id:'123456780',visibility:'INTERNAL'},
      {...details,id:'123456781',location:{city:'Paris',country:'fr'}}]});
  }});
  assert.deepEqual(jobs.map(job=>job.url),[ad]);
});

test('public ATS differentiates active route, blocked route and closed requisition',async()=>{
  for(const [active,routeStatus,expected] of [[true,200,'OPEN_VERIFIED'],[true,403,'ACCESS_BLOCKED'],[false,200,'CLOSED_CONFIRMED']]){
    const calls=[];
    const result=await inspectSmartRecruitersPublic(approved,tenant,{fetchPage:async(url,options)=>{
      assert.equal(options.method,'GET');assert.equal(options.body,undefined);calls.push(url);
      return url.startsWith('https://api.')?response(url,200,{...details,active}):
        response(`https://jobs.smartrecruiters.com/oneclick-ui/company/${tenant}/publication/${jobAdId}`,routeStatus,'<div>Application</div>');
    }});
    assert.equal(classifyVacancyObservation({...result,authority:'ats',sourceUrl:ad,checkedAt:'2026-12-10T09:30:00Z'}),expected);
    assert.equal(calls.length,active?2:1);
  }
});
