export const MAX_ACTIVE_VACANCY_AGE_MS=24*60*60*1000;

const authoritative=new Set(['employer','ats','exclusive-recruiter','ba']);
const blocked=new Set(['login','captcha','access-denied']);
const allowedRoutes=new Set(['form','email','official-instructions']);
const parseInstant=value=>typeof value==='string'&&/(?:Z|[+-]\d{2}:\d{2})$/i.test(value)?Date.parse(value):NaN;
function isSourceUrl(value){
  if(typeof value!=='string')return false;
  try{
    const url=new URL(value);
    return ['https:','http:'].includes(url.protocol)&&!url.username&&!url.password;
  }catch{return false;}
}

// Each observation comes from a read-only source adapter. An HTTP success code
// or a mirror can never substitute for exact identity and a verified route.
export function classifyVacancyObservation(observation={}) {
  const {authority,identityMatch,httpStatus,pageState,route,checkedAt,deadlineAt}=observation;
  if([401,403].includes(httpStatus)||blocked.has(pageState))return 'ACCESS_BLOCKED';
  if(observation.transportError||httpStatus===429||httpStatus>=500)return 'SOURCE_ERROR';
  if(!authoritative.has(authority)||identityMatch!=='exact'||!isSourceUrl(observation.sourceUrl)
    ||!Number.isFinite(parseInstant(checkedAt)))return 'UNVERIFIED';
  if(pageState==='superseded')return 'SUPERSEDED';
  if([404,410].includes(httpStatus)||pageState==='closed'||pageState==='soft-404')return 'CLOSED_CONFIRMED';
  if(deadlineAt!=null){
    const deadline=parseInstant(deadlineAt);
    if(!Number.isFinite(deadline))return 'UNVERIFIED';
    if(deadline<=parseInstant(checkedAt))return 'EXPIRED';
  }
  if(pageState==='expired')return 'EXPIRED';
  if(httpStatus<200||httpStatus>=300||!Number.isInteger(httpStatus)||pageState!=='active-exact')return 'UNVERIFIED';
  if(!allowedRoutes.has(route?.kind)||route?.checked!==true||route?.roleSpecific!==true)return 'UNVERIFIED';
  return 'OPEN_VERIFIED';
}

export function selectActionableVacancies(candidates,{
  runId,runStartedAt,now=new Date(),freshnessMs=MAX_ACTIVE_VACANCY_AGE_MS
}={}) {
  const started=parseInstant(runStartedAt), current=now.getTime();
  if(!runId||!Number.isFinite(started)||!Number.isFinite(current)||!Number.isFinite(freshnessMs)||freshnessMs<=0)return [];
  const cutoff=Math.max(started,current-Math.min(freshnessMs,MAX_ACTIVE_VACANCY_AGE_MS));
  const grouped=new Map();
  for(const candidate of candidates){
    if(!candidate.id)continue;
    if(!grouped.has(candidate.id))grouped.set(candidate.id,[]);
    grouped.get(candidate.id).push(candidate);
  }
  const accepted=[];
  for(const records of grouped.values()){
    const candidate=records[0];
    if(records.some(item=>item.eligible!==true||item.newApplicationEligible!==true||item.identityConflict))continue;
    const exact=records.flatMap(item=>item.observations||[]).filter(o=>o.runId===runId&&o.canonicalId===candidate.id
      &&parseInstant(o.checkedAt)>=cutoff&&parseInstant(o.checkedAt)<=current);
    const state=exact.map(observation=>{
      const state=classifyVacancyObservation(observation);
      return state==='OPEN_VERIFIED'&&parseInstant(observation.deadlineAt)<=current?'EXPIRED':state;
    });
    if(state.some(value=>['CLOSED_CONFIRMED','EXPIRED','SUPERSEDED'].includes(value)))continue;
    if(state.includes('OPEN_VERIFIED'))accepted.push({...candidate,observations:exact});
  }
  return accepted;
}
