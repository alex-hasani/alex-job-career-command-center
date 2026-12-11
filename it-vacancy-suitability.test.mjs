import assert from 'node:assert/strict';
import test from 'node:test';
import { assessItVacancyScope } from './it-vacancy-suitability.mjs';

test('IT search distinguishes core roles, credible technical stretch and executive scope',()=>{
  const classify=(title,description)=>assessItVacancyScope({title,description}).classification;
  assert.equal(classify('Senior Linux Systemadministrator'),'core');
  assert.equal(classify('Senior Windows System Engineer','Administer Windows Server and Active Directory.'),'core');
  assert.equal(classify('IT Operations Manager','Hands-on administration of Windows Server and Linux'),'stretch');
  assert.equal(classify('Technical Lead','Administer hybrid cloud and Linux services'),'stretch');
  assert.equal(classify('Head of IT','Own budgetverantwortung, and handle IT infrastructure'),'out_of_scope');
  assert.equal(classify('Leiter IT','Budgetverantwortung für die Abteilung und operativer Betrieb der Linux-Infrastruktur.'),'out_of_scope');
  assert.equal(classify('IT Operations Manager','Manage the annual IT budget and troubleshoot Linux infrastructure.'),'out_of_scope');
  assert.equal(classify('IT Operations Manager','Assist with budget planning and administer Linux infrastructure.'),'stretch');
  assert.equal(classify('Head of IT','Responsibilities to be clarified'),'manual_review');
  assert.equal(classify('CTO','Maintain Linux services'),'out_of_scope');
  assert.equal(classify('Junior IT Support','Provide support for Windows Server'),'manual_review');
  assert.equal(classify('Data Strategist','Build a data strategy with a cloud team'),'manual_review');
  assert.equal(classify('DevSecOps Engineer','Develop deployment pipelines and scan Linux container images.'),'manual_review');
  assert.equal(classify('Head of IT Governance and Operations',
    'Operative Führung der IT. Budgetplanung, Forecasting und Kostensteuerung. Mindestens 5 Jahre Führungs- bzw. Managementerfahrung.'),'out_of_scope');
});
