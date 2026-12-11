import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {runInNewContext} from 'node:vm';

const requestId='d5cecc81-8104-4a5a-a484-b48320a3a1c9';
const request={id:requestId,requestedAt:'2026-12-11T12:00:00Z',prompt:'Fixture request'};
const html=await readFile(new URL('./index.html',import.meta.url),'utf8');
const source=html.slice(html.indexOf('async function submitEmailSyncRequest('),html.indexOf('async function requestEmailSync()'));
const json=(data,status=200)=>Response.json(data,{status});

test('Gmail update accepts a complete acknowledgement or reads back the exact request after a lost response',async()=>{
  const submit=runInNewContext(`(${source})`,{AbortSignal,writeHeaders:()=>({})});
  for(const [first,expected] of [
    [json({request},202),['POST']],
    [new Response('',{status:502}),['POST','GET']],
    [new Response('{"request":',{status:202}),['POST','GET']],
    [new Error('Network unavailable'),['POST','GET']],
  ]){
    const calls=[];
    const result=await submit(requestId,async(path,options)=>{
      calls.push(options.method||'GET');
      if(options.method==='POST'){
        assert.deepEqual(JSON.parse(options.body),{days:7,requestId});
        if(first instanceof Error)throw first;
        return first;
      }
      return json({request});
    });
    assert.deepEqual(result,request);
    assert.deepEqual(calls,expected);
  }
});

test('Gmail update never accepts a different request and gives clear auth and stale-page messages',async()=>{
  let reloaded=0;
  const submit=runInNewContext(`(${source})`,{AbortSignal,writeHeaders:()=>({}),forceAppReload:async()=>{reloaded++;}});
  await assert.rejects(submit(requestId,async(_path,options)=>options.method==='POST'
    ? new Response('',{status:502}) : json({request:{...request,id:'other'}})),/Could not confirm/);
  await assert.rejects(submit(requestId,async()=>new Response('',{status:401})),/sign in again/);
  await assert.rejects(submit(requestId,async()=>json({code:'STALE_CLIENT'},409)),/reloading/);
  assert.equal(reloaded,1);
});
