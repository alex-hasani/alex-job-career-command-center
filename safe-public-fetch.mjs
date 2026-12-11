import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import http from 'node:http';
import https from 'node:https';
import { gunzipSync, inflateSync, brotliDecompressSync } from 'node:zlib';

const MAX_BYTES = 2_000_000;
export function publicAddress(value) {
  const address=String(value).toLowerCase();
  if(isIP(address)===4){
    const [a,b,c]=address.split('.').map(Number);
    return !(a===0||a===10||a===127||a>=224||(a===100&&b>=64&&b<=127)||(a===169&&b===254)||(a===172&&b>=16&&b<=31)||(a===192&&(b===168||b===0||(b===88&&c===99)))||(a===198&&(b===18||b===19||(b===51&&c===100)))||(a===203&&b===0&&c===113));
  }
  // Expand the first two words so non-canonical zero padding cannot bypass exclusions.
  if(isIP(address)!==6||address.includes('%'))return false;
  const halves=address.split('::'),left=halves[0]?halves[0].split(':'):[],right=halves[1]?halves[1].split(':'):[];
  const words=halves.length===2?[...left,...Array(8-left.length-right.length).fill('0'),...right]:left;
  const first=parseInt(words[0],16),second=parseInt(words[1],16);
  return first>=0x2000&&first<=0x3fff&&first!==0x2002&&first!==0x3ffe&&first!==0x3fff
    &&!(first===0x2001&&(second<=0x01ff||second===0x0db8));
}

export function publicUrl(value) {
  const url=new URL(String(value));
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password||(url.port&&!['80','443'].includes(url.port)))throw Error('Only public HTTP or HTTPS websites on standard ports are allowed.');
  const host=url.hostname.replace(/^\[|\]$/g,'').toLowerCase();
  if(host==='localhost'||host.endsWith('.localhost')||host.endsWith('.local')||(isIP(host)&&!publicAddress(host)))throw Error('Private network URLs cannot be retrieved.');
  return url;
}

export async function safeTarget(value, resolveHost=lookup, timeoutMs=5000) {
  const url=publicUrl(value),host=url.hostname.replace(/^\[|\]$/g,'');
  let timer;
  try{
    const addresses=isIP(host)?[{address:host,family:isIP(host)}]:await Promise.race([
      resolveHost(host,{all:true,verbatim:true}),
      new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Website DNS lookup timed out.')),timeoutMs);timer.unref?.();})
    ]);
    if(!addresses.length||addresses.some(item=>!publicAddress(item.address)))throw Error('Private network URLs cannot be retrieved.');
    return {url,address:addresses[0]};
  }finally{clearTimeout(timer);}
}

export async function safePublicFetch(value, options={}) {
  let method=String(options.method||'GET').toUpperCase(),body=options.body;
  if(!['GET','HEAD','POST'].includes(method))throw Error('Unsupported public website request method.');
  if(body!==undefined&&typeof body!=='string'&&!Buffer.isBuffer(body))throw Error('Website request body must be bounded text.');
  if(body!==undefined&&Buffer.byteLength(body)>262144)throw Error('Website request body is too large.');
  let headers={...options.headers};
  const expires=Date.now()+Math.min(30000,Math.max(1,options.timeoutMs||12000));
  let current=publicUrl(value);
  for(let redirect=0;redirect<=5;redirect++){
    options.signal?.throwIfAborted();
    const remaining=expires-Date.now();if(remaining<=0)throw Error('Website request timed out.');
    const {url,address}=await safeTarget(current,lookup,Math.min(5000,remaining));
    options.signal?.throwIfAborted();
    const response=await new Promise((resolve,reject)=>{
      const req=(url.protocol==='https:'?https:http).request(url,{
        method,signal:options.signal,maxHeaderSize:16384,
        headers:{...headers,'accept-encoding':'identity'},
        lookup:(_host,settings,callback)=>settings.all?callback(null,[address]):callback(null,address.address,address.family),
      },res=>{
        const chunks=[];let total=0;
        res.on('data',chunk=>{total+=chunk.length;if(total>MAX_BYTES){res.destroy(Error('Website response is too large.'));return;}chunks.push(chunk);});
        res.on('error',reject);
        res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}));
      });
      const deadline=setTimeout(()=>req.destroy(Error('Website request timed out.')),Math.max(1,expires-Date.now()));
      deadline.unref?.();req.on('close',()=>clearTimeout(deadline));
      req.setTimeout(Math.max(1,expires-Date.now()),()=>req.destroy(Error('Website request timed out.')));
      req.on('error',reject);req.end(body);
    });
    if([301,302,303,307,308].includes(response.status)&&response.headers.location){
      if(options.redirect==='error')throw Error('Website redirected outside the approved request URL.');
      const next=publicUrl(new URL(response.headers.location,url));
      if(options.allowRedirect&&!options.allowRedirect(next,url))throw Error('Website redirected outside the approved request URL.');
      current=next;
      if(current.origin!==url.origin)headers=Object.fromEntries(Object.entries(headers).filter(([name])=>!['authorization','cookie','proxy-authorization','x-api-key'].includes(name.toLowerCase())));
      if(response.status===303||(method==='POST'&&[301,302].includes(response.status))){method='GET';body=undefined;headers=Object.fromEntries(Object.entries(headers).filter(([name])=>!['content-type','content-length'].includes(name.toLowerCase())));}
      continue;
    }
    let responseBody=response.body;
    const encoding=String(response.headers['content-encoding']||'identity').trim().toLowerCase();
    const decompress={gzip:gunzipSync,deflate:inflateSync,br:brotliDecompressSync}[encoding];
    if(decompress)responseBody=decompress(responseBody,{maxOutputLength:MAX_BYTES});
    else if(encoding!=='identity')throw Error('Unsupported website content encoding.');
    return {ok:response.status>=200&&response.status<300,status:response.status,url:String(url),
      headers:{get:name=>response.headers[String(name).toLowerCase()]||null},
      text:async()=>responseBody.toString('utf8'),json:async()=>JSON.parse(responseBody.toString('utf8'))};
  }
  throw Error('Too many website redirects.');
}
