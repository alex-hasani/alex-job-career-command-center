import {safePublicFetch} from './safe-public-fetch.mjs';

const publicGet={method:'GET',timeoutMs:4000,redirect:'error',headers:{accept:'application/json'}};
const companyPattern=/^[A-Za-z0-9_-]+$/;
const postingIdPattern=/^\d{6,24}$/;
const clean=value=>String(value||'').normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu,' ').trim().toLowerCase();
export function smartRecruitersPageIdentity(value,tenant){
  try{
    const url=new URL(value);
    if(url.origin!=='https://jobs.smartrecruiters.com'||url.username||url.password)return null;
    const parts=url.pathname.split('/').filter(Boolean), id=parts[1]?.split('-')[0];
    if(parts.length!==2||parts[0]?.toLowerCase()!==tenant.toLowerCase()||!postingIdPattern.test(id))return null;
    return id;
  }catch{return null;}
}
const endpoint=tenant=>`https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(tenant)}/postings`;

export async function searchSmartRecruitersPublic(tenant,{terms=[],fetchPage=safePublicFetch,signal,country='de'}={}){
  if(!companyPattern.test(tenant))throw Error('Missing configured public ATS tenant.');
  const rows=new Map();
  for(const term of [...new Set(terms)].slice(0,4)){
    const uri=new URL(endpoint(tenant));
    uri.search=new URLSearchParams({q:String(term).slice(0,100),country,limit:'20',destination:'PUBLIC'}).toString();
    const response=await fetchPage(uri.href,{...publicGet,signal});
    if(!response.ok||response.url&&response.url!==uri.href)throw Error('Public ATS request unavailable.');
    const result=await response.json();
    if(!Array.isArray(result.content))throw Error('Public ATS response did not contain a posting list.');
    for(const entry of result.content){
      const id=String(entry.id||'');
      if(!postingIdPattern.test(id)||entry.visibility&&entry.visibility!=='PUBLIC'||
        entry.company?.identifier?.toLowerCase()!==tenant.toLowerCase()||!entry.company?.name||!entry.name||
        (country&&String(entry.location?.country||'').toLowerCase()!==country))continue;
      rows.set(id,{title:entry.name,company:entry.company.name,location:entry.location.fullLocation||entry.location.city,
        publication_date:entry.releasedDate,url:`https://jobs.smartrecruiters.com/${tenant}/${id}`});
    }
  }
  return [...rows.values()];
}

export async function inspectSmartRecruitersPublic(job,tenant,{fetchPage=safePublicFetch,signal}={}){
  const id=companyPattern.test(tenant)&&smartRecruitersPageIdentity(job.url,tenant);
  if(!id)return {reason:'ats-posting-identity-not-established'};
  const uri=endpoint(tenant)+'/'+id;
  const response=await fetchPage(uri,{...publicGet,signal});
  const httpStatus=response.status;
  if(response.url&&response.url!==uri)return {reason:'ats-redirected'};
  if(!response.ok)return {httpStatus,...([404,410].includes(httpStatus)?{identityMatch:'exact'}:{})};
  const entry=await response.json();
  if(String(entry.id)!==id||smartRecruitersPageIdentity(entry.postingUrl,tenant)!==id||
    entry.company?.identifier?.toLowerCase()!==tenant.toLowerCase()||entry.visibility!=='PUBLIC'||
    !clean(entry.name)||clean(entry.name)!==clean(job.title)||clean(entry.company.name)!==clean(job.company)||
    (entry.location?.city&&clean(String(job.location||'').split(',')[0])!==clean(entry.location.city)))
    return {reason:'ats-posting-identity-conflicts'};
  const exact={httpStatus,identityMatch:'exact',requisition:id,verifiedLocality:clean(entry.location?.city)};
  if(entry.active===false)return {...exact,pageState:'closed'};
  if(entry.active!==true||!entry.jobAd?.sections?.jobDescription?.text||
    smartRecruitersPageIdentity(entry.applyUrl,tenant)!==id)return {...exact,reason:'ats-public-route-unconfirmed'};
  // The documented public API binds an active advert to its role-specific
  // application URL. A blocked application page stays blocked, not open.
  if(!/^[\da-f-]{36}$/i.test(entry.uuid||''))return {...exact,reason:'ats-publication-id-unconfirmed'};
  const expected=`/oneclick-ui/company/${tenant}/publication/${entry.uuid}`.toLowerCase();
  const matchesRoute=url=>url.origin==='https://jobs.smartrecruiters.com'&&url.pathname.toLowerCase()===expected;
  const application=await fetchPage(entry.applyUrl,{method:'GET',timeoutMs:4000,signal,allowRedirect:matchesRoute});
  if([401,403,429].includes(application.status))return {...exact,httpStatus:application.status};
  const landing=new URL(application.url||entry.applyUrl);
  if(!application.ok||!matchesRoute(landing))
    return {...exact,reason:'ats-application-page-unconfirmed'};
  const html=await application.text();
  if(/\b(?:verify you are human|checking your browser|sign in to continue)\b/i.test(html))return {...exact,pageState:'captcha'};
  return {...exact,pageState:'active-exact',route:{kind:'form',roleSpecific:true,checked:true},reason:'public-ats-linked-role-route'};
}
