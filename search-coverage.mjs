export const VACANCY_SEARCH_FAMILIES=Object.freeze({
  boards:'Job boards and BA listings',
  employers:'Employer careers and ATS',
  targets:'Target companies and hidden champions',
  ecosystem:'Company ecosystem relationships',
  triggers:'Company news and business triggers',
  directories:'Industry associations and directories',
  specialists:'Public specialist and technology signals',
  networks:'Permitted networks, recruiters and inbound leads',
  existing:'Existing candidates and saved targets'
});

export function sourceDiscoveryFamily(source){
  if(Object.hasOwn(VACANCY_SEARCH_FAMILIES,source.searchFamily))return source.searchFamily;
  const kind=String(source.kind||source.type||'').replace(/-/g,' ');
  if(/employer|career site|\bats\b/i.test(kind))return 'employers';
  if(/recruit|staffing|professional network/i.test(kind))return 'networks';
  if(/job board|job aggregator|job platform/i.test(kind))return 'boards';
  return null;
}

const successful=new Set(['ok','no_matches','not_verified']);
const unavailable=new Set(['unavailable','access_restricted','timeout','rate_limited']);
export function summarizeSearchCoverage({attempts=[],excluded={},verification,query,location,track}={}){
  const families=Object.entries(VACANCY_SEARCH_FAMILIES).map(([id,label])=>{
    const sources=attempts.filter(attempt=>attempt.family===id);
    const completed=sources.filter(attempt=>successful.has(attempt.status)).length;
    const failed=sources.filter(attempt=>unavailable.has(attempt.status)).length;
    const notAttempted=sources.length-completed-failed;
    const status=!sources.length?'NOT_RUN':completed===sources.length?'ATTEMPTED':completed||failed?'PARTIAL':'NOT_RUN';
    const reasons=[];
    if(!sources.length)reasons.push(excluded[id]||'no-safe-adapter-configured');
    if(sources.some(source=>source.status==='needs_key'))reasons.push('credential-not-configured');
    if(failed)reasons.push('source-unavailable-or-access-restricted');
    for(const reason of new Set(sources.map(source=>source.reason).filter(Boolean)))reasons.push(reason);
    if(notAttempted>0&&!reasons.length)reasons.push('source-not-run');
    return {id,label,status,configured:sources.length,completed,failed,notAttempted,reasons};
  });
  const unclassified=attempts.filter(attempt=>!Object.hasOwn(VACANCY_SEARCH_FAMILIES,attempt.family)).length;
  const verificationIncomplete=!verification||verification.notConfigured>0||verification.budgetExcluded>0||
    ['ACCESS_BLOCKED','SOURCE_ERROR','UNVERIFIED'].some(state=>(verification.counts?.[state]||0)>0);
  return {track,query,location,status:families.some(family=>family.status!=='ATTEMPTED')||unclassified||verificationIncomplete?'PARTIAL':'COMPLETE',
    families,unclassified,verificationIncomplete};
}
