import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { PDFDocument } from 'pdf-lib';
import { runInNewContext } from 'node:vm';
import { createChromeHelperClient } from './chrome-helper-client.mjs';
import { createApplicationWritingReviewer, portalSalaryFindings } from './application-writing-review.mjs';
import { isVerifiedUnsolicitedPosting, unsolicitedFormEmployer } from './application-posting-sources.mjs';
import { createWebsiteApplyAgent } from './website-apply-agent.mjs';

const executablePath=process.env.ALEX_JOB_TEST_CHROMIUM||chromium.executablePath();
for(const directory of ['chrome-helper-extension','teaching-chrome-helper-extension']){
  test(`${directory} transfers the exact PDF in Chromium and stops at final review`,
    {skip:!existsSync(executablePath),timeout:90_000},async t=>{
      const folder=await mkdtemp(join(tmpdir(),'alex-job-extension-'));
      const extension=join(folder,'extension');
      await cp(new URL(`./${directory}/`,import.meta.url),extension,{recursive:true});
      const pending=[], inflight=new Map();
      let context, submitRequests=0, statusChecks=0, retryRequests=0, fixtureRetry,fixtureStatus;
      const server=createServer(async (req,res)=>{
        const reply=(status,body,type='text/html; charset=utf-8')=>res.writeHead(status,{'content-type':type}).end(body);
        if(req.url==='/api/browser-helper/status'&&req.method==='GET'){
          return reply(200,JSON.stringify({connected:++statusChecks>1}),'application/json');
        }
        if(req.url==='/api/browser-helper/retry-current'&&req.method==='POST'){
          retryRequests++;
          if(fixtureRetry){
            const chunks=[];for await(const chunk of req)chunks.push(chunk);
            return reply(202,JSON.stringify({session:await fixtureRetry(JSON.parse(Buffer.concat(chunks).toString()))}),'application/json');
          }
          return reply(statusChecks>1?202:503,JSON.stringify({session:{status:'scanning_advert'}}),'application/json');
        }
        if(req.url?.startsWith('/api/browser-helper/retry-status?')&&fixtureStatus)
          return reply(200,JSON.stringify({session:fixtureStatus(new URL(req.url,'http://fixture').searchParams.get('id'))}),'application/json');
        if(req.url==='/api/browser-helper/next'&&req.method==='GET'){
          const teaching=req.headers['x-alex-job-track']==='teaching';
          if(teaching!==directory.startsWith('teaching'))return reply(403,'Wrong track');
          if(pending.length)return reply(200,JSON.stringify(pending.shift()),'application/json');
          return setTimeout(()=>reply(204),50);
        }
        if(req.url==='/api/browser-helper/result'&&req.method==='POST'){
          const chunks=[];
          for await(const chunk of req)chunks.push(chunk);
          const {id,result,error}=JSON.parse(Buffer.concat(chunks).toString());
          inflight.get(id)?.(result,error);
          return reply(200,'{}','application/json');
        }
        if(req.url==='/advert')return reply(200,`<title>Fixture Infrastructure Engineer</title>
          <aside><h2>Similar jobs</h2><p>Unrelated advert</p></aside>
          <div><h1>Fixture Infrastructure Engineer</h1><p itemprop="hiringOrganization">Fixture Employer</p></div>
          <section><h2>About this job</h2><p>Keep infrastructure running.</p><h3>Requirements</h3><p>Experience with Windows Server.</p></section>
          <iframe src="/entry"></iframe>`);
        if(req.url==='/entry')return reply(200,'<a href="/form">Auf diese Stelle bewerben</a>');
        if(req.url==='/form')return reply(200,`<input type="file" aria-label="alex-fixture-cv" accept="application/pdf">
          <button type="button" onclick="document.querySelector('input').hidden=true; this.hidden=true; document.querySelector('form').hidden=false">Weiter</button>
          <form action="/submitted" method="post" hidden><button>Auf diese Stelle bewerben – Bewerbung absenden</button></form>`);
        if(req.url==='/submitted'){submitRequests++;return reply(200,'Fictional submission received');}
        return reply(404,'Not found');
      });
      t.after(async()=>{
        await context?.close();
        server.closeAllConnections();
        await new Promise(resolve=>server.close(resolve));
        await rm(folder,{recursive:true,force:true});
      });
      await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
      const origin=`http://127.0.0.1:${server.address().port}`;
      await writeFile(join(extension,'profile-config.js'),`export const helperConfig=${JSON.stringify({serverOrigin:origin})};`);
      // The public helper is deliberately localhost-only. Point the disposable
      // copy at the fixture port, never the running dashboard's port.
      const offscreenPath=join(extension,'offscreen.js');
      const offscreen=await readFile(offscreenPath,'utf8');
      assert.match(offscreen,/const base='http:\/\/127\.0\.0\.1:8787'/);
      await writeFile(offscreenPath,offscreen.replace("const base='http://127.0.0.1:8787'",`const base=${JSON.stringify(origin)}`));
      const workerPath=join(extension,'service-worker.js');
      const workerSource=await readFile(workerPath,'utf8');
      await writeFile(workerPath,workerSource.replaceAll('http://127.0.0.1:8787',origin));
      context=await chromium.launchPersistentContext(join(folder,'browser'),{executablePath,channel:'chromium',headless:true,
        args:[`--disable-extensions-except=${extension}`,`--load-extension=${extension}`]});
      const run=(type,payload={},deadline=8000)=>new Promise((resolve,reject)=>{
        const id=randomUUID();
        const timer=setTimeout(()=>{inflight.delete(id);reject(Error(`Chrome helper did not complete ${type} in time`));},deadline);
        inflight.set(id,(result,error)=>{
          clearTimeout(timer);inflight.delete(id);
          if(error||result?.__error)reject(Error(error||result.__error));else resolve(result);
        });
        pending.push({id,type,payload});
      });
      assert.deepEqual(await run('ping'),{ok:true,version:directory.startsWith('teaching')?'1.2.3':'1.2.8'});
      const fixture=await context.newPage();await fixture.goto(origin+'/advert');
      const {id:tabId}=(await run('tabs')).tabs.find(t=>t.url===origin+'/advert');
      if(!directory.startsWith('teaching')){
        const advertUrl=origin+'/advert';
        const agent=createWebsiteApplyAgent({profile:{},chromeClient:{
          start:()=>run('ping'),
          pages:async()=> (await run('tabs')).tabs,
          evaluate:(id,code)=>run('evaluate',{tabId:id,code:String(code)})
        }});
        await agent.startOnPage({id:'fixture',url:advertUrl},tabId);
        const advert=await agent.posting('fixture',{currentAdvert:true});
        assert.deepEqual([advert.url,advert.title,advert.company],[advertUrl,'Fixture Infrastructure Engineer','Fixture Employer']);
        assert.match(advert.text,/Keep infrastructure running.*Experience with Windows Server/);
        assert.doesNotMatch(advert.text,/Unrelated advert/);
        const worker=context.serviceWorkers()[0];
        const popup=await context.newPage();
        await popup.goto(new URL('/popup.html',worker.url()).href);
        const result=await popup.evaluate(payload=>chrome.runtime.sendMessage({type:'alex-job-retry-current',payload}),{tabId,url:origin+'/advert'});
        assert.equal(result.ok,true,result.error);
        assert.equal(statusChecks,2);
        assert.equal(retryRequests,1);
        await popup.close();
      }
      const opened=await run('clickApplication',{tabId});
      assert.ok(opened.ok&&opened.frameId>0);
      const pdf=await PDFDocument.create();
      pdf.addPage().drawText('Fictional helper attachment');
      const bytes=Buffer.from(await pdf.save());
      const name='Fixture CV.pdf';
      const fixturePath=join(folder,name);
      await writeFile(fixturePath,bytes);
      const upload=await run('upload',{tabId,label:'alex-fixture-cv',kinds:['cv'],filePaths:[fixturePath]});
      assert.equal(upload.ok,true);
      const observed=await run('evaluateFrames',{tabId,code:`async()=>{
        const file=document.querySelector('input[type=file]')?.files?.[0];
        return file?Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer()))):null;
      }`});
      assert.equal(Buffer.from(observed.frames.find(entry=>entry.result)?.result||[]).toString('hex'),createHash('sha256').update(bytes).digest('hex'));
      assert.equal((await run('clickAdvance',{tabId})).ok,true);
      assert.deepEqual(await run('clickAdvance',{tabId}),{ok:false});
      assert.deepEqual(await run('clickApplication',{tabId}),{ok:false});
      assert.equal(submitRequests,0);
      if(!directory.startsWith('teaching')){
        const advertUrl='https://www.xing.com/jobs/fixture-123';
        const appPath='/jobs/custom-apply/fixture-123';
        let wrongClicks=0,xingSubmissions=0,advertReads=0,tabReads=0,dropReads=2,activeReview=0;
        const edits=[];
        await context.route('https://www.xing.com/**',r=>{
          const path=new URL(r.request().url()).pathname;
          if(path==='/wrong')wrongClicks++;
          if(path==='/submitted')xingSubmissions++;
          return r.fulfill({contentType:'text/html; charset=utf-8',body:path===appPath?
            `<form action="/submitted" method="post"><label>First name <input name="firstName"></label><label for="salary">Gehaltsvorstellung</label><input id="salary" type="number" required><label for="salute">Anrede</label><select id="salute" name="salutation"><option value="0">Bitte auswählen</option><option value="mrs">Mrs.</option><option value="mr">Mr.</option></select><fieldset><legend>Form of address</legend><label><input type="radio" name="courtesy" value="f">Frau</label><label><input type="radio" name="courtesy" value="m">Herr</label></fieldset><label>CV <input type="file" name="cv" accept="application/pdf"></label><button>Bewerbung abschicken</button></form>`:
            `<title>Fixture Engineer</title><div data-testid="job-details-header">
              <div class="SimilarJobs"><button onclick="location.href='/wrong'">Easy apply</button></div>
              <div data-testid="job-details-title"><h1>Fixture Engineer</h1></div><p itemprop="hiringOrganization">Fixture Employer</p>
              <div class="main-actions__ActionsContainer-fixture"><button type="button" onclick="location.href='${appPath}'">Easy apply</button></div>
              </div><section><h2>About this job</h2><p>Maintain fixture Windows infrastructure.</p><h3>Requirements</h3><p>Support experience.</p></section>`});
        });
        const xing=await context.newPage(); await xing.goto(advertUrl);
        const xingId=(await run('tabs')).tabs.find(t=>t.url===advertUrl).id;
        const client=createChromeHelperClient('fixture',(type,payload,limit)=>{
          if(type==='evaluate'&&payload.code==='()=>({url:location.href})'){
            tabReads++;
            if(dropReads>0){dropReads--;return Promise.reject(new Error('Chrome helper did not complete evaluate in time'));}
          }
          if(payload?.code?.startsWith('function visibleBrowserAdvert'))advertReads++;
          return run(type,payload,Math.min(limit,8000));
        });
        const preparedPath=join(folder,'Fixture CV.pdf');await writeFile(preparedPath,bytes);
        const xingAgent=createWebsiteApplyAgent({chromeClient:client,profile:{identity:{email:'fixture@example.com',workAuthorisation:{}},applicationForm:{firstName:'Fixture',salutation:{de:'Herr',en:'Mr'}}}});
        t.after(()=>xingAgent.close());
        xingAgent.attach=(id,job)=>xingAgent.attachFiles(id,job,{cv:preparedPath});
        const reviewer=createApplicationWritingReviewer({agent:async({prompt,outputSchema})=>{
          const input=JSON.parse(prompt.split('\nINPUT\n')[1]);
          if(outputSchema.properties.documents){edits.push(input.editableDocumentIds);return {documents:input.currentDocuments};}
          return ++activeReview<3?{approved:false,findings:['cv.de: Clarify the fixture responsibility.']}:{approved:true,findings:[]};
        }});
        let approved;
        const source=await readFile(new URL('./server.mjs',import.meta.url),'utf8');
        const start=source.indexOf('function xingApplicationId(');
        const retry=runInNewContext(source.slice(start,source.indexOf('async function updateApplicationLink(',start))+'\nretryCurrentBrowserPage',{
          URL,createHash,validatedApplicationUrl:url=>url,TERMINAL_APPLICATION_STATUSES:new Set(),isCompleteJobDescription:s=>s.includes('Requirements'),
          jobDb:{getJob:()=>null,findJobByApplicationPage:()=>null},withOperationLease:(_kind,_id,fn)=>fn(),logActivity:()=>{},
          isVerifiedUnsolicitedPosting,unsolicitedFormEmployer,portalSalaryFindings,
          coverLetters:{readPackage:async()=>approved,prepare:async(job,_text,{posting,reviewCheckpoint,portalSalaryOnly,automaticRepair})=>{
            assert.equal(portalSalaryOnly,true);
            assert.equal(automaticRepair,true);
            await reviewer({job,posting,reviewCheckpoint,portalSalaryOnly,automaticRepair,evidence:{facts:['fixture responsibility']},documents:{
              cv:{de:{body:'Fixture candidate\nFixture engineer\nFixture city\nFixture email\nSupported Windows systems.'},en:{body:'Fixture candidate\nFixture engineer\nFixture city\nFixture email\nMaintained Windows systems.'}}
            }});
            return approved={quality:{applicationReady:true}};
          }}
        });
        fixtureRetry=input=>retry(input,{agent:xingAgent,account:{usesCanonicalApplicationEvidence:true}});
        fixtureStatus=id=>xingAgent.privateReviewStatus(id);
        const popup=await context.newPage();await popup.goto(new URL('/popup.html',context.serviceWorkers()[0].url()).href);
        const click=()=>popup.evaluate(payload=>chrome.runtime.sendMessage({type:'alex-job-retry-current',payload}),{tabId:xingId,url:advertUrl});
        const outcome=async (id,includeSalary=false)=>{for(let i=0;i<120;i++){
          const status=fixtureStatus(id);if(['failed','ready_for_final_confirmation'].includes(status?.status)||(includeSalary&&status?.status==='needs_review'&&status.message.includes('Gehaltsvorstellung')))return status;
          await new Promise(resolve=>setTimeout(resolve,100));
        }throw Error(JSON.stringify(fixtureStatus(id)));};
        const disconnected=await click();assert.equal(disconnected.ok,true,disconnected.error);
        assert.match((await outcome(disconnected.state.jobId)).message,/did not complete evaluate in time/);
        assert.equal(tabReads,2);assert.equal(advertReads,0);assert.equal(activeReview,0);
        dropReads=1;
        const resumed=await click();assert.equal(resumed.ok,true,resumed.error);
        assert.match((await outcome(resumed.state.jobId,true)).message,/Gehaltsvorstellung/);
        assert.doesNotMatch(fixtureStatus(resumed.state.jobId).message,/Clarify the fixture responsibility/);
        assert.equal(activeReview,3);
        assert.equal(await xing.locator('#salary').inputValue(),'');
        await xing.locator('#salary').fill('61000');
        await xingAgent.drive(resumed.state.jobId);
        const result=await outcome(resumed.state.jobId);
        assert.equal(result.status,'ready_for_final_confirmation',result.message);
        assert.deepEqual(edits,[['cv.de','cv.en'],['cv.de'],['cv.de']]);assert.equal(advertReads,1);
        assert.equal(new URL(xing.url()).pathname,appPath);
        assert.equal(await xing.locator('[name=firstName]').inputValue(),'Fixture');
        assert.equal(await xing.locator('#salute').inputValue(),'mr');
        assert.equal(await xing.locator('[name=courtesy]:checked').inputValue(),'m');
        assert.equal(await xing.locator('[name=cv]').evaluate(async el=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await el.files[0].arrayBuffer())))).then(x=>Buffer.from(x).toString('hex')),createHash('sha256').update(bytes).digest('hex'));
        assert.equal(wrongClicks,0);assert.equal(xingSubmissions,0);
      }
    });
}
