import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { chromium } from 'playwright';
import { createWebsiteApplyAgent } from './website-apply-agent.mjs';
import { isCompleteJobDescription } from './cover-letter-generator.mjs';

const systemChrome='C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const executablePath=process.env.ALEX_JOB_TEST_CHROMIUM||
  (existsSync(chromium.executablePath())?chromium.executablePath():systemChrome);

test('Chrome reads the exact current vacancy, not suggested jobs or a different page opened during review',
  {skip:!existsSync(executablePath),timeout:30000},async t=>{
    const browser=await chromium.launch({executablePath,headless:true});
    t.after(()=>browser.close());
    const page=await browser.newPage();
    const url='https://www.xing.com/jobs/fixture-systems-engineer-12345?ijt=fixture';
    const next='https://www.xing.com/jobs/other-systems-engineer-67890';
    await page.route('https://www.xing.com/jobs/**',route=>route.fulfill({contentType:'text/html',body:`
      <title>Fixture Systems Engineer (m/w/d) bei Fixture GmbH | XING</title>
      <main>
        <aside><h2>Similar jobs</h2><h2>Unrelated Company Systems Engineer</h2><a href="/pages/wrong-employer">Wrong Employer</a></aside>
        <header><h2>Fixture Systems Engineer (m/w/d)</h2><a href="/pages/fixture">Fixture GmbH</a><p itemprop="jobLocation">Stuttgart</p></header>
        <section><h2>About this job</h2>
        <p>As part of our infrastructure team you will keep business-critical services running and improve how our systems are maintained.</p>
        <h3>Aufgaben</h3><p>${'Sie betreuen die Server und den sicheren Betrieb der Infrastruktur. Sie koordinieren die Fehleranalyse mit den Fachabteilungen und dokumentieren die Umsetzung. '.repeat(5)}</p>
        <h3>Profil</h3><p>${'Sie bringen Erfahrung in der Systemadministration, der Virtualisierung und im technischen Support mit. Kenntnisse in der Netzwerktechnik und im Betrieb von Windows-Servern sind erwünscht. '.repeat(4)}</p>
        </section><button type="submit">Jetzt bewerben</button>
      </main>`}));
    await page.goto(url);
    const chrome={start:async()=>{},pages:async()=>[{id:123,url:page.url()}],
      evaluate:(_,code)=>page.evaluate(`(${String(code)})()`),
      tool:async action=>assert.fail(`Unexpected browser action: ${action}`)};
    const agent=createWebsiteApplyAgent({chromeClient:chrome,profile:{}});
    await agent.startOnPage({id:'current',url},123);
    const result=await agent.posting('current',{currentAdvert:true});
    assert.deepEqual([result.title,result.company,result.location],['Fixture Systems Engineer (m/w/d)','Fixture GmbH','Stuttgart']);
    assert.ok(isCompleteJobDescription(result.text));
    assert.doesNotMatch(result.text,/Unrelated Company|Wrong Employer|Jetzt bewerben/);
    await page.goto(next);
    await assert.rejects(agent.prepareVisibleForm('current'),/tab moved to an unrelated page/);
  });

test('IT browser retry acknowledges before Chrome responds, deduplicates clicks and checks the exact tab before preparing',async()=>{
  const url='https://careers.example.test/jobs/fixture';
  let release,finish,pages=0,preparations=0,selectedUrl=url;
  const chrome={pages:async()=>{
    pages++;
    await new Promise(resolve=>{release=resolve;});
    return [{id:123,url:selectedUrl}];
  }};
  const agent=createWebsiteApplyAgent({chromeClient:chrome,profile:{}});
  const options={expectedUrl:url,resolveJob:()=>({id:'fixture',url}),
    prepare:async()=>{
      preparations++;
      await new Promise(resolve=>{finish=resolve;});
      agent.fail('fixture',new Error('No approved package'));
    }};
  const queued=agent.queueOnPage(123,options);
  assert.equal(queued.status,'opening');
  assert.equal(agent.queueOnPage(123,options).id,queued.id);
  assert.equal(pages,0);
  await new Promise(setImmediate);
  assert.equal(pages,1);
  assert.equal(preparations,0);
  release();
  await new Promise(setImmediate);
  assert.equal(preparations,1);
  assert.match(agent.status('fixture').message,/Step 1 of 3/);
  assert.match(agent.showDocumentReview('fixture').message,/Step 2 of 3/);
  assert.match(agent.showDocumentReview('fixture',{approved:true}).message,/Step 3 of 3/);
  assert.equal(agent.queueOnPage(123,options).id,queued.id);
  finish();
  await new Promise(setImmediate);
  assert.equal(agent.status('fixture').status,'failed');
  selectedUrl='https://careers.example.test/jobs/not-this-job';
  assert.equal(agent.queueOnPage(123,options).status,'retrying');
  await new Promise(setImmediate);
  release();
  await new Promise(setImmediate);
  assert.match(agent.status('fixture').message,/tab changed/);
  assert.equal(preparations,1);
});

test('IT retry restarts failed preparation once and retains the original vacancy after a form transition',async()=>{
  const url='https://careers.example.test/jobs/fixture', form='https://careers.example.test/jobs/fixture/apply';
  let pageUrl=url, prepCalls=0;
  const chrome={start:async()=>{},pages:async()=>[{id:123,url:pageUrl}],
    evaluateFrames:async()=>[{result:{text:'Vacancy description. '.repeat(60),url,title:'Fixture'}}]};
  const agent=createWebsiteApplyAgent({chromeClient:chrome,profile:{}});
  const job={id:'adhoc:fixture',title:'Fixture',url};
  await agent.startOnPage(job,123);
  const posted=await agent.posting(job.id);
  const restartPreparation=(original,posting)=>{
    prepCalls++;
    assert.deepEqual(original,job);
    assert.deepEqual(posting,posted);
  };
  const options={restartPreparation};
  assert.equal((await agent.retryPage(123,options)).status,'scanning_advert');
  assert.equal(prepCalls,0);
  agent.fail(job.id,new Error('Document review unavailable'));
  pageUrl=url+'#application';
  const states=await Promise.all([agent.retryPage(123,options),agent.retryPage(123,options)]);
  assert.ok(states.every(state=>state.status==='scanning_advert'&&state.jobId===job.id));
  assert.equal(prepCalls,1);
  agent.fail(job.id,new Error('Still no approved PDFs'));
  pageUrl=form;
  await assert.rejects(agent.retryPage(123,options),/no longer on the original application/);
  assert.equal(prepCalls,1);
  assert.equal(agent.status(job.id).status,'failed');
});

test('contact fields fill before document review on an inline German application form',
  {skip:!existsSync(executablePath),timeout:30000},async t=>{
    const browser=await chromium.launch({executablePath,headless:true});
    t.after(()=>browser.close());
    const page=await browser.newPage();
    const url='https://careers.example.test/jobs/fixture';
    await page.route(url,route=>route.fulfill({contentType:'text/html',body:`
      <form id="newsletter"><label>Email <input type="email"></label></form>
      <form id="application">
        <label>Vorname <input name="first" value="Already entered"></label>
        <label>Nachname <input name="last"></label>
        <label>Email <input name="email" type="email"></label>
        <label>Telefonnummer <input name="phone" type="tel"></label>
        <label>Verfügbarkeit <input name="availability"></label>
        <label>Gehaltsvorstellungen <input name="salary"></label>
        <input type="file"><input type="file">
        <label><input type="checkbox"> Ich willige ein</label>
        <button type="submit">Jetzt bewerben</button>
      </form>`}));
    await page.goto(url);
    const chrome={
      start:async()=>{},
      pages:async()=>[{id:123,url}],
      evaluate:(_,code)=>page.evaluate(`(${code.toString()})()`),
      tool:async action=>assert.fail(`Unexpected browser action: ${action}`)
    };
    const agent=createWebsiteApplyAgent({chromeClient:chrome,profile:{
      identity:{email:'fixture@example.com',phone:'TEST-PHONE'},
      applicationForm:{firstName:'Fixture',lastName:'Candidate'}
    }});
    const job={id:'fixture',url};
    await agent.startOnPage(job,123);
    await agent.prepareVisibleForm(job.id);
    assert.equal(agent.status(job.id).status,'preparing_files');
    assert.deepEqual(await page.locator('#application input').evaluateAll(inputs=>inputs.map(input=>input.value)),[
      'Already entered','Candidate','fixture@example.com','TEST-PHONE','','','','','on'
    ]);
    assert.equal(await page.locator('#newsletter input').inputValue(),'');
    assert.equal(await page.locator('#application [type=checkbox]').isChecked(),false);
    agent.fail(job.id,new Error('Document review requested changes.'));
    assert.match(agent.status(job.id).message,/Contact fields were filled. No files were attached; nothing was submitted/);
  });
