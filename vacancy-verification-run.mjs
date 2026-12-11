import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { publicUrl, safePublicFetch } from './safe-public-fetch.mjs';
import { classifyVacancyObservation, selectActionableVacancies } from './vacancy-verification.mjs';
import { inspectSmartRecruitersPublic } from './smartrecruiters-public.mjs';

const READ_ONLY={method:'GET',timeoutMs:4000};
const APPROVED_PUBLISHERS=new Set(['employer','ats','exclusive-recruiter','ba']);
const tracking=/^(?:utm_.+|gclid|fbclid|ijt|rru)$/i;
const closed=/\b(?:this (?:job|position) (?:is no longer available|has been filled|is closed)|no longer accepting applications|job not found|diese stelle ist nicht mehr verfügbar|diese stelle wurde (?:bereits )?besetzt|bewerbungsfrist (?:ist )?abgelaufen)\b/i;
const challenge=/\b(?:sign in to (?:continue|view this job)|log in to view this job|verify you are human|checking your browser)\b/i;
const normalized=text=>String(text||'').normalize('NFKC').replace(/&amp;/gi,'&').replace(/[^\p{L}\p{N}]+/gu,' ').trim().toLowerCase();
const visible=html=>html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,' ').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ');
const berlinOffset=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Berlin',timeZoneName:'shortOffset'});

function deadlineInstant(value){
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return value;
  const end=new Date(value+'T00:00:00Z');
  if(!Number.isFinite(end.getTime())||end.toISOString().slice(0,10)!==value)return value;
  end.setUTCDate(end.getUTCDate()+1);
  const zone=berlinOffset.formatToParts(end).find(part=>part.type==='timeZoneName')?.value;
  const match=zone?.match(/^GMT([+-])(\d{1,2})(?::(\d{2}))?$/);
  if(!match)return value;
  const offset=(Number(match[2])*60+Number(match[3]||0))*(match[1]==='-'?-1:1);
  return new Date(end.getTime()-offset*60_000).toISOString();
}

export async function readVacancyPublishers(workspace,track){
  try{
    const config=JSON.parse(await readFile(join(workspace,'Config','vacancy-verification.json'),'utf8'));
    return Array.isArray(config[track])?config[track].filter(item=>item&&APPROVED_PUBLISHERS.has(item.authority)&&exactUrl(item.url)):[];
  }catch(error){if(error.code==='ENOENT')return [];throw error;}
}

export function previouslyHandledVacancy(job){
  return Boolean(job.applicationStatus&&!['Not recorded','Preparing'].includes(job.applicationStatus));
}

function exactUrl(value,base){
  try{
    const url=publicUrl(base?new URL(value,base):value);
    if(url.protocol!=='https:')return null;
    if([...url.searchParams.keys()].some(key=>/token|secret|password|session|signature|authorization/i.test(key)))return null;
    url.hash='';
    for(const key of [...url.searchParams.keys()])if(tracking.test(key))url.searchParams.delete(key);
    url.searchParams.sort();
    url.pathname=url.pathname.replace(/\/$/,'')||'/';
    return url;
  }catch{return null;}
}

function publisherFor(page,publishers){
  return publishers.find(p=>{
    const scope=exactUrl(p.url);
    return scope&&APPROVED_PUBLISHERS.has(p.authority)&&page.origin===scope.origin&&
      (scope.pathname==='/'||page.pathname===scope.pathname||page.pathname.startsWith(scope.pathname+'/'));
  });
}

function postings(html){
  const found=[];
  for(const [,raw] of html.matchAll(/<script\b(?=[^>]*\btype\s*=\s*["']application\/ld\+json["'])[^>]*>([\s\S]*?)<\/script>/gi)){
    let data;
    try{data=JSON.parse(raw);}catch{continue;}
    const queue=[data];
    for(let i=0;i<queue.length&&i<500;i++){
      const item=queue[i];
      if(Array.isArray(item))queue.push(...item.slice(0,500));
      else if(item&&typeof item==='object'){
        if(Array.isArray(item['@graph']))queue.push(...item['@graph'].slice(0,500));
        if([item['@type']].flat().some(type=>/(^|\/)JobPosting$/.test(String(type))))found.push(item);
      }
    }
  }
  return found;
}

function canonicalFor(html,page){
  for(const [tag] of html.matchAll(/<link\b[^>]*>/gi)){
    if(!/\brel=["']canonical["']/i.test(tag))continue;
    const href=tag.match(/\bhref=["']([^"']+)["']/i)?.[1];
    if(href)return exactUrl(href,page);
  }
  return null;
}

// Personio's canonical links may add the default language to a bare detail
// URL. Ignore only that one known display parameter, never another selector.
function samePersonioPage(left,right){
  if(!left||!right||left.origin!==right.origin||left.pathname!==right.pathname)return false;
  const displayOnly=url=>{
    const keys=[...url.searchParams.keys()];
    return keys.length===0||(keys.length===1&&keys[0]==='language'&&/^(en|de)$/.test(url.searchParams.get('language')));
  };
  return displayOnly(left)&&displayOnly(right)&&
    (!left.search||!right.search||left.search===right.search);
}

// Inline ATS posts its application form inline, without a separate Apply URL.
// The generic schema identifier is shared across jobs; instead bind the
// exact detail pathname to both og:url and the publisher's visible job ID.
function inlineAtsInlineReference(html,page,publisher){
  if(publisher.adapter!=='inlineAts-inline'||page.origin!=='https://inline-ats.example.test')return null;
  const ref=page.pathname.match(/^\/job-finden\/job\/(\d{4,12})$/)?.[1];
  if(!ref)return null;
  const urls=[...html.matchAll(/<meta\b[^>]*\bproperty=["']og:url["'][^>]*>/gi)]
    .map(([tag])=>exactUrl(tag.match(/\bcontent=["']([^"']+)["']/i)?.[1],page)?.href);
  const refs=[...html.matchAll(/<p\b[^>]*\bclass=["']jobId["'][^>]*>([\s\S]*?)<\/p>/gi)]
    .map(([,label])=>normalized(visible(label).replace(/&nbsp;|&#160;/gi,' ')));
  return urls.length===1&&urls[0]===page.href&&refs.length===1&&refs[0]==='job id '+ref?ref:null;
}

function inlineAtsInlineForm(html){
  const candidates=[...html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)].filter(([,attrs])=>
    /\bmethod=["']post["']/i.test(attrs)&&/\bid=["']form["']/i.test(attrs)&&
    /\baction=["']#form["']/i.test(attrs)&&/\benctype=["']multipart\/form-data["']/i.test(attrs));
  if(candidates.length!==1)return false;
  const inputs=[...candidates[0][2].matchAll(/<input\b[^>]*>/gi)].map(([tag])=>tag);
  return inputs.some(tag=>/\btype=["']email["']/i.test(tag)&&/\bname=["']email["']/i.test(tag))&&
    inputs.some(tag=>/\btype=["']file["']/i.test(tag)&&/\bname=["']files\[\]["']/i.test(tag));
}

export async function inspectAuthoritativeVacancy(job,{publishers=[],fetchPage=safePublicFetch,runId,now=()=>new Date(),signal}={}){
  const page=exactUrl(job.url),publisher=page&&publisherFor(page,publishers);
  const base={canonicalId:job.id,runId,sourceUrl:page?.href,authority:publisher?.authority,checkedAt:now().toISOString()};
  if(!publisher)return {...base,reason:'authority-not-configured'};
  try{
    signal?.throwIfAborted();
    if(publisher.adapter==='smartrecruiters-public'){
      const result=await inspectSmartRecruitersPublic(job,publisher.tenant,{fetchPage,signal});
      return {...base,...result,checkedAt:now().toISOString()};
    }
    const response=await fetchPage(page.href,{...READ_ONLY,signal});
    const final=exactUrl(response.url||page.href);
    const observation={...base,httpStatus:response.status,checkedAt:now().toISOString()};
    if(!final||final.href!==page.href)return {...observation,reason:'redirected-away-from-exact-posting'};
    if([404,410].includes(response.status))return {...observation,identityMatch:'exact',pageState:'closed'};
    if(!response.ok)return observation;
    const html=await response.text(),text=visible(html);
    if(challenge.test(text))return {...observation,pageState:'login'};
    // A closure banner on the exact requested URL is evidence; text from
    // recommendations or a missing canonical identity isn't sufficient.
    const rexxId=publisher.adapter==='rexx-job-page'?page.pathname.match(/-j(\d+)\.html$/i)?.[1]:null;
    const personioId=publisher.adapter==='personio-job-page'?page.pathname.match(/^\/job\/(\d{4,20})$/)?.[1]:null;
    const exactRexx=!!rexxId&&canonicalFor(html,page)?.href===page.href;
    const exactPersonio=!!personioId&&samePersonioPage(canonicalFor(html,page),page);
    const inlineAtsRef=inlineAtsInlineReference(html,page,publisher);
    if(publisher.adapter==='inlineAts-inline'&&!inlineAtsRef)return {...observation,reason:'inline-reference-mismatch'};
    const exactEmployer=organization=>{
      const actual=normalized(organization),expected=normalized(job.company);
      return actual===expected||(inlineAtsRef&&actual==='inline ats systems gmbh'&&expected==='inline ats');
    };
    const items=postings(html).filter(item=>(personioId
      ?exactPersonio&&(!item.url||samePersonioPage(exactUrl(item.url,page),page))
      :exactUrl(item.url,page)?.href===page.href||(!item.url&&(exactRexx||inlineAtsRef)))&&
      (!personioId||String(item.identifier?.value||'').split('-')[0]===personioId)&&
      normalized(item.title)===normalized(job.title)&&exactEmployer(item.hiringOrganization?.name)&&
      normalized(item.title)&&normalized(item.hiringOrganization?.name));
    if(items.length!==1)return {...observation,reason:'exact-posting-identity-not-established'};
    const entry=items[0],exact={...observation,identityMatch:'exact'};
    const localities=[entry.jobLocation].flat().map(item=>normalized(item?.address?.addressLocality)).filter(Boolean);
    const city=normalized(String(job.location||'').split(',')[0]);
    if(localities.length&&city&&!localities.includes(city))
      return {...observation,reason:'exact-posting-location-conflicts'};
    const verifiedLocality=localities.length?city||localities.sort().join('|'):'';
    if(closed.test(visible(entry.description||''))||[...html.matchAll(/<(?:title|h1)\b[^>]*>([\s\S]*?)<\/(?:title|h1)>/gi)].some(([,heading])=>closed.test(visible(heading))))
      return {...exact,pageState:'closed'};
    if(!normalized(visible(entry.description||'')))return {...exact,reason:'job-details-not-found'};
    if(entry.validThrough){
      // The publisher can specify an instant. For explicitly configured
      // German date-only publishers, use the end of their Berlin calendar day.
      exact.deadlineAt=publisher.dateOnlyTimeZone==='Europe/Berlin'?deadlineInstant(entry.validThrough):entry.validThrough;
      if(classifyVacancyObservation(exact)==='EXPIRED')return {...exact,pageState:'expired'};
    }
    const identifier=String(inlineAtsRef||personioId||entry.identifier?.value||rexxId||'').trim();
    if(job.requisition&&String(job.requisition).trim()!==identifier)
      return {...exact,reason:'explicit-requisition-conflicts'};
    const fingerprint=createHash('sha256').update(JSON.stringify([entry.title,job.company,job.location,normalized(visible(entry.description))])).digest('hex');
    if(inlineAtsRef)return {...exact,pageState:'active-exact',requisition:identifier,verifiedLocality,fingerprint,
      route:{kind:'form',roleSpecific:true,checked:inlineAtsInlineForm(html)}};
    const links=new Map();
    const applicationEmails=new Set();
    for(const [,href,label] of html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)){
      const purpose=/\b(?:apply|bewerben|bewerbung)\b/i.test(visible(label));
      const email=href.match(/^mailto:([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})(?:\?[^#]*)?$/i)?.[1];
      if(email&&purpose){applicationEmails.add(email.toLowerCase());continue;}
      const link=exactUrl(href.replace(/&amp;/gi,'&'),page);
      if(!identifier||!link||link.href===page.href||!publisherFor(link,publishers)||
        !purpose)continue;
      const matchesPublication=exactRexx
        ? link.origin===page.origin&&link.pathname===page.pathname.replace(/-j(\d+)\.html$/i,'-f$1.html')
        : exactPersonio
          ? samePersonioPage(link,new URL(page.pathname+'/apply'+page.search,page.origin))
          : [...link.searchParams.values()].includes(identifier)||
            link.pathname.split('/').some(part=>part===identifier||part.endsWith('-'+identifier));
      if(matchesPublication)links.set(link.href,link);
    }
    const route=links.size===1?[...links.values()][0]:null;
    if(!links.size&&applicationEmails.size===1&&identifier){
      // The exact official advert explicitly lists this application channel.
      // Never probe the mailbox or send to it to test acceptance.
      return {...exact,pageState:'active-exact',requisition:identifier,fingerprint,verifiedLocality,applicationRecipient:[...applicationEmails][0],
        route:{kind:'email',roleSpecific:true,checked:true},reason:'application-email-published-on-exact-advert'};
    }
    if(!route)return {...exact,reason:'role-specific-application-route-not-established'};
    const application=await fetchPage(route.href,{...READ_ONLY,signal});
    const applicationUrl=exactUrl(application.url||route.href);
    const rendered=application.ok&&applicationUrl?.href===route.href?await application.text():'';
    if([401,403,429].includes(application.status))return {...exact,httpStatus:application.status,reason:'application-route-denied'};
    const form=/<form\b/i.test(rendered)&&/<input\b/i.test(rendered)&&!challenge.test(visible(rendered))&&!closed.test(visible(rendered));
    return {...exact,checkedAt:now().toISOString(),pageState:'active-exact',
      requisition:identifier,verifiedLocality,
      fingerprint,
      route:{kind:'form',roleSpecific:true,checked:form}};
  }catch(error){
    if(signal?.aborted)throw error;
    return {...base,checkedAt:now().toISOString(),transportError:'request-failed'};
  }
}

export async function runVacancyVerification(jobs,{runId,runStartedAt,publishers=[],fetchPage,now=()=>new Date(),signal,
  candidateLimit=30,previouslyHandled=()=>false,eligible=()=>true}={}){
  const byId=new Map();
  for(const job of jobs)if(job?.id&&!byId.has(job.id))byId.set(job.id,job);
  const candidates=[...byId.values()].filter(job=>eligible(job)&&!previouslyHandled(job));
  const supported=candidates.filter(job=>{
    const url=exactUrl(job.url);
    return url&&publisherFor(url,publishers);
  });
  const cap=Number.isInteger(candidateLimit)?Math.min(60,Math.max(0,candidateLimit)):30;
  const checked=[];
  for(let offset=0;offset<Math.min(cap,supported.length);offset+=4){
    signal?.throwIfAborted();
    checked.push(...await Promise.all(supported.slice(offset,Math.min(cap,offset+4)).map(job=>
      inspectAuthoritativeVacancy(job,{publishers,fetchPage,runId,now,signal}))));
  }
  const observations=checked.map(({applicationRecipient,...o})=>({...o,status:classifyVacancyObservation(o)}));
  const counts=Object.groupBy(observations,o=>o.status);
  const byCandidate=new Map(observations.map(o=>[o.canonicalId,o]));
  const jobsById=new Map(candidates.map(job=>[job.id,job]));
  const actionable=selectActionableVacancies(
    candidates.map(job=>({id:job.id,eligible:true,newApplicationEligible:true,observations:[byCandidate.get(job.id)].filter(Boolean)})),
    {runId,runStartedAt,now:now()}
  );
  const seenRequisitions=new Set();
  const distinct=actionable.filter(row=>{
    const observed=row.observations.find(o=>o.status==='OPEN_VERIFIED');
    const job=jobsById.get(row.id);
    if(!observed?.requisition||!job?.company||!job.location)return true;
    const key=JSON.stringify([new URL(observed.sourceUrl).origin,normalized(job.company),
      observed.requisition,observed.verifiedLocality]);
    if(seenRequisitions.has(key))return false;
    seenRequisitions.add(key);return true;
  });
  return {runId,runStartedAt,checkedAt:now().toISOString(),candidateCount:candidates.length,
    duplicateRows:jobs.length-byId.size,notConfigured:candidates.length-supported.length,
    duplicateVerifiedRequisitions:actionable.length-distinct.length,
    budgetExcluded:supported.length-checked.length,
    counts:Object.fromEntries(Object.entries(counts).map(([key,value])=>[key,value.length])),
    status:'PARTIAL', // Other discovery families aren't wired into this pilot.
    actionableIds:distinct.map(job=>job.id),observations};
}

// Saved listings get an availability check, not permission to apply. An
// unsupported source can establish closure only from its exact structured
// listing. A missing page, login wall or redirect alone is inconclusive.
export async function inspectSavedVacancy(job,{publishers=[],fetchPage=safePublicFetch,now=()=>new Date(),signal}={}){
  const page=exactUrl(job.url);
  const result=(status,reason)=>({status,reason,checkedAt:now().toISOString()});
  if(!page)return result('UNKNOWN','no-public-posting');
  if(publisherFor(page,publishers)){
    const observed=await inspectAuthoritativeVacancy(job,{publishers,fetchPage,now,signal});
    const status=classifyVacancyObservation(observed);
    if(observed.httpStatus!==404&&['CLOSED_CONFIRMED','EXPIRED'].includes(status))
      return result('CLOSED',status==='EXPIRED'?'publisher-deadline-passed':'publisher-confirmed-closed');
    if(status==='OPEN_VERIFIED')return result('OPEN','publisher-confirmed-open');
    return result('UNKNOWN',observed.reason||'availability-inconclusive');
  }
  try{
    const response=await fetchPage(page.href,{...READ_ONLY,signal,redirect:'error'});
    if(!response.ok||exactUrl(response.url||page.href)?.href!==page.href)return result('UNKNOWN','posting-not-readable');
    const html=await response.text();
    if(challenge.test(visible(html)))return result('UNKNOWN','access-restricted');
    const entries=postings(html).filter(item=>exactUrl(item.url,page)?.href===page.href&&
      normalized(item.title)&&normalized(item.title)===normalized(job.title)&&
      normalized(item.hiringOrganization?.name)&&normalized(item.hiringOrganization.name)===normalized(job.company)&&
      (!job.requisition||String(item.identifier?.value||'')===String(job.requisition)));
    if(entries.length!==1)return result('UNKNOWN','exact-posting-identity-not-established');
    const entry=entries[0],localities=[entry.jobLocation].flat().map(item=>normalized(item?.address?.addressLocality)).filter(Boolean);
    const city=normalized(String(job.location||'').split(',')[0]);
    if(localities.length&&city&&!localities.includes(city))return result('UNKNOWN','exact-posting-location-conflicts');
    const deadline=typeof entry.validThrough==='string'&&/(?:Z|[+-]\d{2}:\d{2})$/i.test(entry.validThrough)?Date.parse(entry.validThrough):NaN;
    if(closed.test(visible(entry.description||'')))return result('CLOSED','exact-listing-explicitly-closed');
    if(deadline<=now().getTime())return result('CLOSED','exact-listing-deadline-passed');
    if(deadline>now().getTime())return result('OPEN','exact-listing-deadline-still-open');
    return result('UNKNOWN','no-explicit-availability');
  }catch(error){
    if(signal?.aborted)throw error;
    return result('UNKNOWN','posting-not-readable');
  }
}

export async function recheckSavedVacancies(jobs,{limit=24,inspect=inspectSavedVacancy,record=()=>{},...options}={}){
  const candidates=jobs.filter(job=>job.url&&job.lifecycleStatus!=='archived'&&
    ['Not recorded','Preparing','Stashed'].includes(job.applicationStatus||'Not recorded'))
    .sort((a,b)=>String(a.savedVacancyCheck?.checkedAt||'').localeCompare(String(b.savedVacancyCheck?.checkedAt||''))||
      String(a.firstSeenAt||'').localeCompare(String(b.firstSeenAt||''))||String(a.id).localeCompare(String(b.id)));
  const selected=candidates.slice(0,limit),summary={checked:0,open:0,closed:0,unknown:0,remaining:candidates.length-selected.length};
  for(let offset=0;offset<selected.length;offset+=6){
    options.signal?.throwIfAborted();
    const batch=selected.slice(offset,offset+6);
    const outcomes=await Promise.all(batch.map(job=>inspect(job,options)));
    for(let i=0;i<batch.length;i++){
      const state=outcomes[i];
      summary.checked++;
      summary[state.status.toLowerCase()]++;
      if(state.status==='CLOSED'&&record(batch[i],state)!==true){summary.closed--;summary.unknown++;}
      else if(state.status!=='CLOSED')record(batch[i],state);
    }
  }
  return summary;
}

export async function assertOpenVacancyBeforeSubmission(job,{workspace,track,publishers,fetchPage,now,channel,recipient,message}={}){
  if(!job?.id)throw Object.assign(new Error('The saved application could not be matched to an exact vacancy. Nothing was submitted.'),{status:409,code:'OPEN_VACANCY_REQUIRED'});
  const observation=await inspectAuthoritativeVacancy(job,{publishers:publishers??await readVacancyPublishers(workspace,track),fetchPage,now});
  const decision=classifyVacancyObservation(observation);
  if(decision!=='OPEN_VERIFIED')throw Object.assign(new Error('A fresh read-only check did not confirm the exact vacancy and its application route. Nothing was submitted.'),{status:409,code:'OPEN_VACANCY_REQUIRED',decision});
  if((channel==='portal'&&observation.route.kind!=='form')||
    (channel==='email'&&(observation.route.kind!=='email'||observation.applicationRecipient!==String(recipient||'').trim().toLowerCase())))
    throw Object.assign(new Error('The approved destination does not match the application channel published for this vacancy. Nothing was submitted.'),{status:409,code:'APPLICATION_ROUTE_MISMATCH'});
  const mentioned=[...String(message||'').matchAll(/\b(?:referenz(?:nummer)?|kennziffer|job[ -]?id|ref(?:erence)?\.?)\s*[:#.]?\s*([A-Z]*\d[\dA-Z]*(?:-[\dA-Z]+)*)\b/gi)]
    .map(([,value])=>value.toUpperCase());
  if(mentioned.some(value=>value!==String(observation.requisition||'').toUpperCase()))
    throw Object.assign(new Error('The application message contains a different requisition number. Nothing was submitted.'),{status:409,code:'APPLICATION_REFERENCE_MISMATCH'});
  return observation;
}

export function vacancyVerificationFeed(jobs,run,{now=new Date(),previouslyHandled=()=>false}={}){
  if(!run)return {actionableJobs:[],vacancyVerification:null};
  const allowed=new Set(run.actionableIds);
  const byId=new Map(run.observations.map(o=>[o.canonicalId,o]));
  const current=new Set(selectActionableVacancies(
    jobs.filter(job=>allowed.has(job.id)&&!previouslyHandled(job)).map(job=>({
      id:job.id,eligible:true,newApplicationEligible:true,observations:[byId.get(job.id)].filter(Boolean)
    })),{runId:run.runId,runStartedAt:run.runStartedAt,now}
  ).map(row=>row.id));
  return {actionableJobs:jobs.filter(job=>current.has(job.id)).map(job=>({...job,vacancyObservation:byId.get(job.id)})),
    vacancyVerification:{...run,activeCount:current.size}};
}
