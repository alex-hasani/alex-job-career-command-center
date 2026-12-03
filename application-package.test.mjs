import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applicationDocumentMetadata, applicationDocumentsRoot, buildApplicationRemarks, buildCoverLetter, buildResume, compactDocumentFileName, createCoverLetterService } from './cover-letter-generator.mjs';
import { createApplicationWritingReviewer } from './application-writing-review.mjs';
import { CURRENT_CHROME_ADVERT, UNSOLICITED_FORM, UNSOLICITED_TITLE, UNSOLICITED_CONTEXT } from './application-posting-sources.mjs';
import { migrateApplicationDocuments } from './migrate-application-documents.mjs';

const job = { company:'Test Employer', title:'Senior Hybrid Infrastructure Engineer', location:'Stuttgart' };
const posting = {
  text:'Responsibilities include Windows Server, Active Directory, VMware vSphere, Azure hybrid infrastructure, Linux operations, Ansible automation, incident management, backup and recovery. Requirements include enterprise infrastructure experience, English communication, Terraform and Kubernetes as desirable skills.'
};

test('infrastructure projects retain verified relocation, incident and recovery evidence under their roles',()=>{
  const advert={text:'Projektierung und Leitung von Projekten im Infrastrukturumfeld. Rechenzentrumsbetrieb, VMware, Datensicherung und IT Helpdesk.'};
  for(const language of ['de','en']){
    const cv=buildResume(job,advert,language);
    assert.equal(cv.requiredRoleLines.length,3);
    for(const {heading,line} of cv.requiredRoleLines)assert.ok(cv.body.includes(heading+'\n'+line));
  }
  assert.match(buildCoverLetter(job,advert,'de').body,/den Helpdesk bei Störungen und technischen Rückfragen unterstützen/);
});

test('agency helpdesk drafting uses fictional support evidence and no personal mobility assumptions',()=>{
  const advert={text:'Wir suchen für unseren Mandanten. Active Directory, Netzwerkinfrastruktur, VPN und IT Helpdesk. Bereitschaft zu Reisen erwünscht.'};
  for(const language of ['de','en']){
    const cv=buildResume(job,advert,language);
    assert.match(cv.body,/Senior [^\n]+Active Directory[^\n]+VMware/);
    assert.equal(cv.requiredRoleLines.length,3);
    const letter=buildCoverLetter(job,advert,language);
    assert.match(letter.paragraphs[0],language==='de'?/bei Ihrem Kunden/:/with your client/);
    assert.ok(letter.subject.endsWith(job.title));
    const remarks=buildApplicationRemarks(job,advert,language);
    assert.match(remarks.body,language==='de'?/lokalen Profil bestätigt/:/confirmed in the local profile/);
    assert.doesNotMatch(remarks.body,/\d+\s*%/);
  }
});

test('fixture unsolicited applications and exact Chrome vacancies become ready only after independent review',async t=>{
  const workspace=await mkdtemp(join(tmpdir(),'example-application-'));
  t.after(()=>rm(workspace,{recursive:true,force:true}));
  const approvedEvidencePath=join(workspace,'evidence.json');
  await writeFile(approvedEvidencePath,JSON.stringify({evidence_blocks:['ev.current.infrastructure','ev.global.operations','ev.cloud.hybrid','ev.support.m365','ev.reference.current'].map(id=>({id}))}));
  let reviewCount=0;
  const writingReviewer=createApplicationWritingReviewer({workspace,agent:async({outputSchema})=>{
    assert.ok(!outputSchema.properties.documents,'a verified starting draft goes straight to review');
    reviewCount++;
    return {approved:true,findings:[]};
  }});
  const service=createCoverLetterService({workspace,approvedEvidencePath,writingReviewer});
  const general={id:'fixture-general',title:UNSOLICITED_TITLE,company:'Example Recruiting',url:'https://recruiting.example.test/applicationForm.php?sid=0'};
  const noJd={kind:'unsolicited',source:UNSOLICITED_FORM,text:UNSOLICITED_CONTEXT,title:general.title,company:general.company,url:general.url,complete:false};
  await assert.rejects(service.prepare(general,'',{posting:{...noJd,url:noJd.url.replace('sid=0','sid=1')},reviewCheckpoint:{}}),/description could not be retrieved/);
  const prepared=await service.prepare(general,'',{posting:noJd,reviewCheckpoint:{}});
  assert.equal(prepared.quality.jdComplete,false);
  assert.equal(prepared.quality.applicationReady,true);
  assert.equal(prepared.posting.kind,'unsolicited');
  assert.match(prepared.documents.coverLetter.de.body,/bewerbe mich initiativ/);
  const exact={...job,id:'fixture-exact',url:'https://recruiting.example.test/jobs/one'};
  const advert={url:exact.url,source:CURRENT_CHROME_ADVERT,complete:true,text:('Responsibilities: Active Directory, network infrastructure and helpdesk support. Requirements: Windows Server, troubleshooting, VLAN and VPN. ').repeat(12)};
  const browserPackage=await service.prepare(exact,'',{posting:advert,reviewCheckpoint:{}});
  assert.equal(browserPackage.quality.applicationReady,true);
  assert.equal(browserPackage.quality.jdComplete,true);
  assert.equal(reviewCount,2);
});

test('generated application files use the central Documents archive', () => {
  assert.equal(
    applicationDocumentsRoot('C:/Career'),
    'C:\\Career\\Documents\\Application_Packs'
  );
});

test('legacy application packages migrate without deleting their originals', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'career-documents-'));
  try {
    const packageFolder = join(workspace, 'Applications', 'example_role');
    const versionFolder = join(packageFolder, 'v1');
    await mkdir(versionFolder, { recursive:true });
    const documents = {
      cv:{ de:{document:{fileName:'CV_DE.docx',path:join(versionFolder,'CV_DE.docx')}}, en:{document:{fileName:'CV_EN.docx',path:join(versionFolder,'CV_EN.docx')}} },
      coverLetter:{ de:{document:{fileName:'CL_DE.docx',path:join(versionFolder,'CL_DE.docx')}}, en:{document:{fileName:'CL_EN.docx',path:join(versionFolder,'CL_EN.docx')}} },
    };
    for (const item of [...Object.values(documents.cv), ...Object.values(documents.coverLetter)]) {
      await writeFile(item.document.path, 'fixture', 'utf8');
    }
    await writeFile(join(packageFolder, 'application-package.json'), JSON.stringify({version:3,versions:[{versionNumber:1,documents}]}), 'utf8');

    const result = await migrateApplicationDocuments(workspace);
    const migratedPath = join(result.archiveRoot, 'example_role', 'application-package.json');
    const migrated = JSON.parse(await readFile(migratedPath, 'utf8'));
    assert.equal(result.legacyPreserved, true);
    assert.equal(result.packagesUpdated, 1);
    assert.match(migrated.versions[0].documents.cv.de.document.path, /Documents[\\/]Application_Packs[\\/]example_role[\\/]v1[\\/]CV_DE\.docx$/);
    assert.equal(await readFile(join(packageFolder, 'v1', 'CV_DE.docx'), 'utf8'), 'fixture');
    assert.equal(await readFile(join(result.archiveRoot, 'example_role', 'v1', 'CV_DE.docx'), 'utf8'), 'fixture');
  } finally {
    await rm(workspace, { recursive:true, force:true });
  }
});

test('application document names stay informative and below portal limits', () => {
  const longJob = { title:'IT System-Administrator (m/w/d) Fieldservice Im Großraum Stuttgart' };
  const names = [
    compactDocumentFileName(longJob,12,'cv','de','pdf'),
    compactDocumentFileName(longJob,12,'coverLetter','de','pdf'),
    compactDocumentFileName(longJob,12,'cv','en','docx')
  ];
  assert.deepEqual(names,[
    'Alex_Hasani_IT_System_Admin_CV_DE_v12.pdf',
    'Alex_Hasani_IT_System_Admin_CL_DE_v12.pdf',
    'Alex_Hasani_IT_System_Admin_CV_EN_v12.docx'
  ]);
  assert.ok(names.every(name => name.length < 50));
});

test('application document names remove posting-age metadata and keep the actual position', () => {
  const noisyJobs = [
    { title:'1 day ago IT System-Administrator (m/w/d) Fieldservice Im Großraum Stuttgart' },
    { title:'Vor 2 Tagen Senior Cloud Platform Engineer' },
    { title:'Neu DevOps Engineer' },
    { title:'1 day ago IT', positionTitle:'IT System Engineer Infrastructure' }
  ];
  const names = noisyJobs.map(job => compactDocumentFileName(job,1,'cv','de','pdf'));
  assert.deepEqual(names,[
    'Alex_Hasani_IT_System_Admin_CV_DE_v1.pdf',
    'Alex_Hasani_Senior_Cloud_Platform_CV_DE_v1.pdf',
    'Alex_Hasani_DevOps_Engineer_CV_DE_v1.pdf',
    'Alex_Hasani_IT_System_Engineer_Infra_CV_DE_v1.pdf'
  ]);
  assert.ok(names.every(name => name.length < 50));
  assert.ok(names.every(name => !/day|ago|tagen|neu/i.test(name)));
});

test('job-specific CV uses one evidence map in German and English', () => {
  const de = buildResume(job,posting,'de');
  const en = buildResume(job,posting,'en');
  assert.match(de.body,/Jordan Example/);
  assert.match(en.body,/Jordan Example/);
  assert.match(de.body,/Arbeitserlaubnis: im lokalen Profil verifizieren/);
  assert.match(en.body,/Work authorisation: verify in the local profile/);
  assert.ok(de.evidenceIds.length > 3);
  assert.deepEqual(de.roles.map(role => role.employer),en.roles.map(role => role.employer));
});

test('CV and cover letter share the same four-line header for every role emphasis', () => {
  for (const language of ['de','en']) {
    for (const text of ['Azure Entra hybrid cloud', 'Windows Server Active Directory Microsoft 365', 'VMware vSphere datacenter']) {
      const source={text};
      const resume=buildResume(job,source,language);
      const letter=buildCoverLetter(job,source,language);
      assert.deepEqual(resume.body.split('\n').slice(0,4),letter.headerLines);
      assert.equal(resume.headline,letter.headline);
    }
  }
});

test('excluded Linux and Unix platform names do not appear in generated documents', () => {
  const de = buildResume(job,posting,'de');
  const en = buildResume(job,posting,'en');
  assert.doesNotMatch(`${de.body}\n${en.body}`,/\bSUSE\b|openSUSE|Arch Linux|Solaris/i);
});

test('unverified growth technologies are reported internally and not added to the CV', () => {
  const resume = buildResume(job,posting,'en');
  assert.equal(/Terraform|Kubernetes/.test(resume.body),false);
  assert.deepEqual(resume.customization.gapsNotAdded.map(item => item.term),['terraform','kubernetes']);
});

test('candidate facts remain stable while emphasis changes', () => {
  const azure = buildResume(job,{text:'Azure Entra ID VNet Bastion hybrid cloud infrastructure responsibilities and requirements'},'en');
  const vmware = buildResume(job,{text:'VMware vSphere ESXi datacentre virtualisation responsibilities and requirements'},'en');
  assert.notEqual(azure.headline,vmware.headline);
  assert.equal(azure.roles[0].employer,vmware.roles[0].employer);
  assert.equal(azure.roles[0].officialTitle.en,vmware.roles[0].officialTitle.en);
});

test('data-centre roles retain the role-defining requirement in sanitized tailoring', () => {
  const dataCentreJob = { company:'Example Infrastructure Employer', title:'Systems Engineer - Data Center', location:'Example Region' };
  const dataCentrePosting = { text:'Operate Windows Server infrastructure with Active Directory, DNS and GPO in highly available data center environments using VMware, backup and recovery, troubleshooting, hardening, automation, TCP/IP, VLANs, Microsoft 365 and Azure.' };
  const resume = buildResume(dataCentreJob,dataCentrePosting,'en');
  const letter = buildCoverLetter(dataCentreJob,dataCentrePosting,'en');
  assert.match(resume.body,/Windows Server/);
  assert.match(resume.body,/VMware/);
  assert.ok(letter.requirements.includes('datacentre infrastructure'));
  assert.doesNotMatch(`${resume.body}\n${letter.body}`,/Veeam expert|SQL Server expert|certified CCNA|CCNP certified/i);
});

test('generated application metadata uses the configured owner and excludes AI tooling', () => {
  const metadata = applicationDocumentMetadata('Example application');
  assert.equal(metadata.author,'Jordan Example');
  assert.equal(metadata.creator,'Microsoft Word');
  assert.doesNotMatch(JSON.stringify(metadata),/openai|chatgpt|codex|artificial intelligence|ai[- ]generated|generated by ai|large language model/i);
});

test('languages use one compact ordered line before the driving licence', () => {
  const de = buildResume(job,posting,'de');
  const en = buildResume(job,posting,'en');
  assert.match(de.body,/• Deutsch: B2[^\n]+\| Englisch:[^\n]+\| Weitere Sprache: Muttersprache\n• Führerschein: Klasse B/);
  assert.match(en.body,/• German: B2[^\n]+\| English:[^\n]+\| Additional language: Native\n• Driving licence: Category B/);
  assert.equal(de.body.indexOf('Deutsch:'), de.body.lastIndexOf('Deutsch:'));
  assert.equal(en.body.indexOf('German:'), en.body.lastIndexOf('German:'));
});

test('portal remarks stay concise, job-specific and evidence-grounded', () => {
  const de = buildApplicationRemarks(job,posting,'de');
  const en = buildApplicationRemarks(job,posting,'en');
  assert.match(de.body,/Senior Hybrid Infrastructure Engineer/);
  assert.match(de.body,/verifizierten lokalen Profil/);
  assert.match(en.body,/verified local profile/);
  assert.ok(de.body.length < 700);
  assert.ok(en.body.length < 700);
  assert.equal(/salary|gehalt|start date|eintritt/i.test(`${de.body} ${en.body}`),false);
});

test('every tailored role keeps at least one concise evidence line', () => {
  const dataCentrePosting = { text:'Operate Windows Server, Active Directory, VMware, backup and recovery in data centre environments with 2nd and 3rd level troubleshooting.' };
  const resume = buildResume(job,dataCentrePosting,'en');
  assert.ok(resume.roles.every(role => role.selectedBullets.length >= 1));
  assert.ok(resume.roles.length >= 3);
});

test('application recommendations guide without blocking user choice', async () => {
  const html = await readFile(new URL('./index.html', import.meta.url), 'utf8');
  assert.match(html, /\["Rejected","Withdrawn","Case Closed"\]\.includes\(j\.applicationStatus\) \? " disabled" : ""/);
  assert.doesNotMatch(html, /includes\(j\.applicationStatus\) \|\| j\.documentGenerationGate === "DO NOT GENERATE"/);
});
