import {vacancyVerificationFeed} from './vacancy-verification-run.mjs';

const invalid=(message,status=400)=>Object.assign(new Error(message),{status,code:'SEARCH_RUN_INPUT'});

// An invocation adapter, not a timer or an enabled recurrence. Scheduled
// callers can only use criteria from their own track's saved-search store.
export function resolveSearchRunInput(input={}, {allowScheduled=false,listSavedSearches=()=>[],defaultLocation='Germany'}={}){
  if(input.trigger&&input.trigger!=='manual'&&input.trigger!=='scheduled')throw invalid('Unknown search trigger.');
  if(input.trigger==='scheduled'){
    if(!allowScheduled)throw invalid('Scheduled search is not enabled on this surface.',409);
    if(typeof input.savedSearchId!=='string'||!input.savedSearchId.trim()||input.savedSearchId.length>200)
      throw invalid('Select a saved search for this track.');
    const saved=listSavedSearches().find(item=>item.id===input.savedSearchId);
    if(!saved)throw invalid('Saved search was not found in this track.',404);
    const {query,location,includeRemoteAnywhere}=saved.criteria||{};
    return {...resolveSearchRunInput({query,location,includeRemoteAnywhere}, {defaultLocation}),trigger:'scheduled',savedSearchId:saved.id};
  }
  const field=(value,size)=>typeof value==='string'?value.trim().slice(0,size):'';
  return {query:field(input.query,200),location:field(input.location,100)||defaultLocation,
    includeRemoteAnywhere:input.includeRemoteAnywhere===true,trigger:'manual'};
}

// Persist imported records as leads/history, never with positive evidence
// taken from an import payload. Only the server verifier can upgrade a run.
export function stageImportedVacancy(record){
  const {vacancyObservation,vacancyVerification,vacancyRun,verificationRunId,verificationStatus,verifiedAt,sourceReportedVerifiedAt,verified,
    ...source}=record;
  return {...source,verified:false,verificationStatus:'UNVERIFIED',
    ...(typeof verifiedAt==='string'?{sourceReportedVerifiedAt:verifiedAt}:{})};
}

// The dashboard status is a read-only projection of the current run.
// No transport is injected or accessible here, including mail or OS pushes.
export function verifiedSearchSurface(jobs,run,{track,now=new Date(),previouslyHandled}={}){
  const feed=vacancyVerificationFeed(jobs,run,{now,previouslyHandled});
  const coverage=feed.vacancyVerification?.coverage?.status||feed.vacancyVerification?.status||'PENDING';
  const count=feed.actionableJobs.length;
  const message=!run?'No current vacancy verification run. Saved applications remain available.':
    `${count} fresh verified ${count===1?'vacancy':'vacancies'} · ${coverage==='COMPLETE'?'configured search completed':'coverage incomplete'}.`;
  return {...feed,searchNotice:{id:run?`${track}:${run.runId}`:`${track}:not-run`,channel:'dashboard',
    trigger:run?.trigger||null,coverage,count,message}};
}

// Project only after the common verification gate. Filtering and pagination
// never change tracker history, the run's coverage, or the all-results notice.
export function projectVerifiedSearch(surface,params){
  if(!params||!['q','sort','page','pageSize'].some(key=>params.has(key)))return surface;
  const search=(params.get('q')||'').trim().slice(0,200).toLowerCase();
  const sort=params.get('sort')||'run';
  if(!['run','title','company'].includes(sort))throw invalid('Unknown verified search sort.');
  function integer(key,fallback,max){
    if(!params.has(key))return fallback;
    const raw=params.get(key);
    if(!/^[1-9]\d{0,8}$/.test(raw)||Number(raw)>max)throw invalid('Invalid verified search '+key+'.');
    return Number(raw);
  }
  const page=integer('page',1,1_000_000);
  const pageSize=integer('pageSize',50,200);
  const rows=surface.actionableJobs.filter(row=>!search||
    [row.title,row.company,row.location].some(value=>String(value??'').toLowerCase().includes(search)));
  if(sort!=='run')rows.sort((a,b)=>String(a[sort]??'').localeCompare(String(b[sort]??''),'de')||
    String(a.id).localeCompare(String(b.id),'en'));
  const total=rows.length;
  return {...surface,actionableJobs:rows.slice((page-1)*pageSize,page*pageSize),
    verifiedPage:{page,pageSize,total,pages:Math.ceil(total/pageSize),sort}};
}

// The export deliberately does not include tracker notes, stored candidate
// data or the observations for records excluded from the fresh feed.
export function verifiedSearchExport(surface){
  const {searchNotice,vacancyVerification,actionableJobs}=surface;
  return {
    notice:searchNotice,runId:vacancyVerification?.runId??null,
    coverage:vacancyVerification?.coverage??null,
    ...(surface.verifiedPage?{verifiedPage:surface.verifiedPage}:{}),
    jobs:actionableJobs.map(job=>{
      const evidence=job.vacancyObservation;
      return {id:job.id,title:job.title,company:job.company,location:job.location,
        relevance:job.vacancySuitability?.classification??null,
        verifiedAt:evidence.checkedAt,sourceUrl:evidence.sourceUrl,
        reference:evidence.requisition??job.reference??null,applyChannel:evidence.route?.kind??null};
    })
  };
}

// Use the UI's exact filtered/sorted IDs, but only return current server-
// verified rows. A stale selection must refresh, not silently lose rows.
export function exportVerifiedSelection(surface,input){
  if(!Array.isArray(input?.ids)||input.ids.length>5000||
    input.ids.some(id=>typeof id!=='string'||!id||id.length>250)||new Set(input.ids).size!==input.ids.length)
    throw invalid('Invalid verified search selection.');
  const runId=surface.vacancyVerification?.runId;
  if(!runId||input.runId!==runId)throw invalid('The verified search changed. Refresh the dashboard and try again.',409);
  const rows=new Map(surface.actionableJobs.map(job=>[job.id,job]));
  if(input.ids.some(id=>!rows.has(id)))throw invalid('Some results are no longer verified. Refresh the dashboard and try again.',409);
  return verifiedSearchExport({...surface,actionableJobs:input.ids.map(id=>rows.get(id))});
}
