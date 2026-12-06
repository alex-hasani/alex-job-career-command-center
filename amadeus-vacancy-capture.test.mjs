import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { chromium } from 'playwright';
import { createWebsiteApplyAgent } from './website-apply-agent.mjs';
import { isCompleteJobDescription } from './cover-letter-generator.mjs';
const executablePath=process.env.ALEX_JOB_TEST_CHROMIUM||chromium.executablePath();

test('Amadeus Fire recovers from form-first failure and opens only the same reference on the same tab',
  {skip:!existsSync(executablePath),timeout:30000},async t=>{
    const browser=await chromium.launch({executablePath,headless:true});
    t.after(()=>browser.close());
    const page=await browser.newPage(),host='https://www.amadeus-fire.de';
    const advert=host+'/jobs/fixture-it-administrator-12345',form=host+'/jobsuche/bewerbung?id=12345';
    const wrong=host+'/jobsuche/bewerbung?id=99999';
    await page.route('https://www.amadeus-fire.de/**',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:route.request().url().includes('/jobsuche/')?
      '<form><label>Vorname <input name="vorname"></label><label>Nachname <input name="nachname"></label><label>E-Mail <input type="email" name="email"></label><input type="file" name="lebenslauf"><button type="submit">Bewerbung abschicken</button></form>':
      `<title>Fixture IT Administrator</title><h1>Fixture IT Administrator</h1>
      <script type="application/ld+json">${JSON.stringify({'@type':'JobPosting',title:'Fixture IT Administrator',url:advert,description:'Short introductory context.',hiringOrganization:{name:'Fixture recruiter'}})}</script>
      <a href="${wrong}">Jetzt bewerben</a>
      <div id="af-pdl-job-content-info-placeholder" data-reference-number="12345">
        <div class="af-pdl-job-content-info"><h2>Ihre Aufgaben</h2><p>${'Sie betreuen die Server und den sicheren Betrieb der Infrastruktur und dokumentieren die Umsetzung. '.repeat(8)}</p></div>
        <div class="af-pdl-job-content-info"><h2>Ihr Profil</h2><p>${'Sie bringen Erfahrung in der Systemadministration sowie im technischen Support mit. '.repeat(7)}</p></div>
        <div class="af-pdl-job-content-info"><a href="${form}">Jetzt bewerben</a></div>
      </div>`}));
    const navigations=[];
    const chrome={start:async()=>{},pages:async()=>[{id:123,url:page.url()}],
      evaluate:(_,code)=>page.evaluate(`(${code})()`),
      tool:async (action,{pageId,url})=>{
        assert.equal(action,'navigate_page');
        assert.equal(pageId,123);
        navigations.push(url);
        await page.goto(url);
      }};
    const agent=createWebsiteApplyAgent({chromeClient:chrome,profile:{applicationForm:{firstName:'Fixture'}}});
    const bind=(expectedUrl,id,prepare)=>agent.queueOnPage(123,{expectedUrl,resolveJob:()=>({id,url:expectedUrl}),prepare});
    await page.goto(form);
    bind(form,'form',job=>agent.posting(job.id,{currentAdvert:true}));
    await expectState('form','failed');
    await page.goto(wrong);
    bind(wrong,'wrong',()=>assert.fail('Unrelated form rebind'));
    await expectState('form','failed');
    await page.goto(advert);
    const ready=bind(advert.replace('www.','')+'?utm_source=fixture','advert',async job=>{
      const observed=await agent.posting(job.id,{currentAdvert:true});
      assert.ok(isCompleteJobDescription(observed.text));
      await agent.prepareVisibleForm(job.id);
    });
    assert.equal(ready.jobId,'advert');
    await expectState('advert','preparing_files');
    assert.equal(page.url(),form);
    assert.deepEqual(navigations,[form]);
    assert.equal(await page.locator('[name=vorname]').inputValue(),'Fixture');
    await page.goto(advert);
    await expectQueuedFinished();
    agent.fail('advert',new Error('Fixture pause after form navigation'));
    let restored=0;
    await agent.retryPage(123,{restartPreparation:async(job,observed)=>{assert.equal(job.id,'advert');assert.equal(observed.url,advert);restored++;}});
    assert.equal(restored,1);
    await page.goto(wrong);
    await assert.rejects(agent.retryPage(123,{restartPreparation:()=>assert.fail('Wrong reference accepted')}),/no longer on the original application/);
    async function expectQueuedFinished(){await new Promise(setImmediate);}
    async function expectState(id,state){
      for(let i=0;i<100;i++){
        if(agent.status(id)?.status===state){await expectQueuedFinished();return;}
        await new Promise(resolve=>setTimeout(resolve,30));
      }
      assert.fail(JSON.stringify(agent.status(id)));
    }
  });

test('Chrome captures the full Amadeus Fire vacancy instead of its structured teaser',
  {skip:!existsSync(executablePath),timeout:30000},async t=>{
    const browser=await chromium.launch({executablePath,headless:true});
    t.after(()=>browser.close());
    const page=await browser.newPage();
    const url='https://www.amadeus-fire.de/jobs/fixture-it-administrator-12345';
    const title='Fixture IT Administrator';
    let ref='12345',structuredUrl=url;
    await page.route(url,route=>route.fulfill({contentType:'text/html; charset=utf-8',body:`
      <title>${title} - Amadeus Fire</title><h1>${title}</h1>
      <script type="application/ld+json">${JSON.stringify({'@type':'JobPosting',title,url:structuredUrl,description:'Short teaser only.',hiringOrganization:{name:'Fixture recruiter'},jobLocation:{address:{addressLocality:'Fixture town'}}})}</script>
      <div id="af-pdl-job-content-info-placeholder" data-reference-number="${ref}">
        <div class="af-pdl-job-content-info"><h2>Ihre Aufgaben</h2><ul><li>${'Sie betreuen die Server und den sicheren Betrieb der Infrastruktur. Sie koordinieren die Fehleranalyse mit den Fachabteilungen und dokumentieren die Umsetzung. '.repeat(5)}</li></ul></div>
        <div class="af-pdl-job-content-info"><h2>Ihr Profil</h2><ul><li>${'Sie bringen Erfahrung in der Systemadministration sowie im technischen Support mit. Kenntnisse in der Netzwerktechnik und im Betrieb von Windows-Servern sind erwünscht. '.repeat(4)}</li></ul></div>
        <div class="af-pdl-job-content-info"><a href="/jobsuche/bewerbung?id=12345">Jetzt bewerben</a></div>
      </div>
      <section><h2>Empfohlene Stellen</h2><p>Unrelated suggested vacancy</p></section>`}));
    await page.goto(url);
    const chrome={start:async()=>{},pages:async()=>[{id:123,url:page.url()}],
      evaluate:(_,code)=>page.evaluate(`(${code})()`),tool:async action=>assert.fail(`Unexpected browser action: ${action}`)};
    const agent=createWebsiteApplyAgent({chromeClient:chrome,profile:{}});
    await agent.startOnPage({id:'amadeus',url},123);
    const read=()=>agent.posting('amadeus',{currentAdvert:true});
    const advert=await read();
    assert.deepEqual([advert.title,advert.company,advert.location],[title,'Fixture recruiter','Fixture town']);
    assert.ok(isCompleteJobDescription(advert.text));
    assert.doesNotMatch(advert.text,/Short teaser|Unrelated suggested vacancy|Jetzt bewerben/);
    ref='99999';
    await page.reload();
    assert.equal(isCompleteJobDescription((await read()).text),false);
    ref='12345';
    structuredUrl=url.replace('12345','99999');
    await page.reload();
    assert.equal(isCompleteJobDescription((await read()).text),false);
  });
