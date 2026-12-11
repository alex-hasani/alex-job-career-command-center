import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {publicUrl,safePublicFetch} from './safe-public-fetch.mjs';

const families=new Set(['targets','ecosystem','triggers','directories','specialists']);
const agent='AlexJobDiscovery';
const publicGet={method:'GET',timeoutMs:4000,redirect:'error',headers:{'user-agent':agent,accept:'text/html,text/plain'}};
const scrub=text=>String(text).replace(/<(?:script|style|template|noscript)\b[^>]*>[\s\S]*?<\/(?:script|style|template|noscript)>/gi,' ')
  .replace(/<!--[^]*?-->/g,' ').replace(/<[^>]*>/g,' ').replace(/&nbsp;/gi,' ').replace(/&amp;/gi,'&').replace(/\s+/g,' ').trim();

function urlFor(value,base){
  try{
    const url=publicUrl(base?new URL(value,base):value);
    if(url.protocol!=='https:'||[...url.searchParams.keys()].some(key=>/token|secret|password|session|signature|authorization/i.test(key)))return null;
    url.hash='';
    return url;
  }catch{return null;}
}

export async function readResearchDiscoverySources(workspace,track){
  try{
    const config=JSON.parse(await readFile(join(workspace,'Config','vacancy-verification.json'),'utf8'));
    return Array.isArray(config.research?.[track])?config.research[track]:[];
  }catch(error){if(error.code==='ENOENT')return [];throw error;}
}

// Scope crawl decisions to our own product token, falling back to "*" only
// when no exact group exists. Longest path wins; Allow wins equal lengths.
export function researchRobotsAllows(robots,url,userAgent=agent){
  const groups=[];
  let group=null;
  for(const raw of String(robots).split(/\r?\n/)){
    const match=raw.replace(/#.*$/,'').match(/^\s*([a-z-]+)\s*:\s*(.*?)\s*$/i);
    if(!match)continue;
    const key=match[1].toLowerCase(), value=match[2];
    if(key==='user-agent'){
      if(!group||group.hasRules){group={agents:[],rules:[],hasRules:false};groups.push(group);}
      if(value)group.agents.push(value.toLowerCase());
    }else if(group&&['allow','disallow'].includes(key)){
      group.hasRules=true;
      if(value.startsWith('/')&&value.length<=512)group.rules.push({allow:key==='allow',value});
    }
  }
  const named=groups.filter(g=>g.agents.includes(userAgent.toLowerCase()));
  const applicable=named.length?named:groups.filter(g=>g.agents.includes('*'));
  const target=url.pathname+url.search;
  const rules=applicable.flatMap(g=>g.rules).filter(({value})=>{
    const end=value.endsWith('$'), core=end?value.slice(0,-1):value;
    const pattern=core.split('*').map(part=>part.replace(/[|\\{}()[\]^$+?.]/g,'\\$&')).join('.*');
    return new RegExp('^'+pattern+(end?'$':'')).test(target);
  }).sort((a,b)=>b.value.length-a.value.length||Number(b.allow)-Number(a.allow));
  return rules[0]?.allow??true;
}

function leadRows(html,source,sourceUrl,checkedAt){
  const terms=Array.isArray(source.terms)?source.terms.filter(term=>typeof term==='string'&&term.trim()).map(term=>term.toLowerCase()):[];
  // The declared page is public research, not a job board page. Do not copy
  // prose or contact data out of it; record matching title-and-link leads.
  const main=html.replace(/<(nav|header|footer|script|style|template)\b[^>]*>[\s\S]*?<\/\1>/gi,' ');
  const found=new Map();
  const delegatedOrigin=urlFor(source.delegatedLinkOrigin)?.origin;
  for(const [anchor,value,label] of main.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)){
    const accessibleLabel=source.accessibleLinkLabels===true
      ?anchor.match(/^[^>]*\saria-label=["']([^"']+)["']/i)?.[1]?.replace(/\s*\(opens in a new tab\)\s*$/i,''):'';
    const link=urlFor(value.replace(/&amp;/gi,'&'),sourceUrl), title=(scrub(label)||scrub(accessibleLabel||'')).slice(0,200);
    if(!link||link.href===sourceUrl.href||title.length<8||
      !terms.some(term=>title.toLowerCase().includes(term))||found.has(link.href))continue;
    if(link.origin!==sourceUrl.origin&&
      !(source.family==='triggers'&&delegatedOrigin===link.origin)&&
      !['targets','ecosystem','directories'].includes(source.family))continue;
    found.set(link.href,{kind:'RESEARCH_LEAD',family:source.family,title,url:link.href,evidenceUrl:sourceUrl.href,checkedAt});
    if(found.size===8)break;
  }
  if(source.headingLeads===true&&found.size<8){
    for(const [,label] of main.matchAll(/<h[1-4]\b[^>]*>([\s\S]*?)<\/h[1-4]>/gi)){
      const title=scrub(label).slice(0,200);
      if(title.length<8||!terms.some(term=>title.toLowerCase().includes(term))||[...found.values()].some(row=>row.title===title))continue;
      found.set('heading:'+title,{kind:'RESEARCH_LEAD',family:source.family,title,url:sourceUrl.href,evidenceUrl:sourceUrl.href,checkedAt});
      if(found.size===8)break;
    }
  }
  return [...found.values()];
}

export async function runPublicResearchDiscovery(sources,{fetchPage=safePublicFetch,signal,now=()=>new Date()}={}){
  const robots=new Map(),attempts=[],researchLeads=[];
  const requested=sources.filter(source=>source&&families.has(source.family));
  async function check(source){
    const url=urlFor(source.url), title=String(source.name||'').slice(0,120), family=source.family;
    const failure=(status,reason)=>({attempt:{source:title,family,status,reason},leads:[]});
    if(!url||source.allowPublicRead!==true)return failure('not_configured','public-read-not-approved');
    signal?.throwIfAborted();
    try{
      if(!robots.has(url.origin))robots.set(url.origin,(async()=>{
        const address=new URL('/robots.txt',url.origin);
        const response=await fetchPage(address.href,{...publicGet,signal});
        if(response.status===404||response.status===410)return '';
        if(!response.ok||urlFor(response.url||address.href)?.href!==address.href)throw Error('robots-unavailable');
        return (await response.text()).slice(0,500000);
      })());
      const policy=await robots.get(url.origin);
      if(!researchRobotsAllows(policy,url))return failure('access_restricted','robots-excluded');
      const response=await fetchPage(url.href,{...publicGet,signal});
      if([401,403,429].includes(response.status))return failure('access_restricted','public-source-denied-or-rate-limited');
      if(!response.ok||urlFor(response.url||url.href)?.href!==url.href)return failure('unavailable','source-not-readable-at-configured-address');
      if(!/^text\/html\b/i.test(response.headers.get('content-type')||''))return failure('unavailable','not-a-supported-public-index');
      const html=await response.text(), text=scrub(html);
      if(text.length<80||/\b(?:checking your browser|verify you are human|sign in to continue)\b/i.test(text))
        return failure('unavailable','index-not-readable-without-browser-or-sign-in');
      const leads=leadRows(html,source,url,now().toISOString());
      return {attempt:{source:title,family,status:leads.length?'ok':'no_matches',leadCount:leads.length},leads};
    }catch(error){
      if(signal?.aborted)throw error;
      return failure('unavailable',error.message==='robots-unavailable'?'robots-unavailable':'public-source-request-failed');
    }
  }
  // Keep different public indexes bounded. Never crawl the discovered links.
  for(let offset=0;offset<Math.min(requested.length,16);offset+=3){
    const batch=await Promise.all(requested.slice(offset,Math.min(offset+3,16)).map(check));
    for(const result of batch){attempts.push(result.attempt);researchLeads.push(...result.leads);}
  }
  for(const source of requested.slice(16))attempts.push({source:String(source.name||'').slice(0,120),family:source.family,status:'not_configured',reason:'research-budget-excluded'});
  return {attempts,researchLeads};
}
