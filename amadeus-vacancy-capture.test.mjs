import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { chromium } from 'playwright';
import { createWebsiteApplyAgent } from './website-apply-agent.mjs';
import { isCompleteJobDescription } from './cover-letter-generator.mjs';
const executablePath=process.env.ALEX_JOB_TEST_CHROMIUM||chromium.executablePath();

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
