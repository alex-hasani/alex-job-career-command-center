import assert from 'node:assert/strict';
import test from 'node:test';
import { matchesSalutation } from './application-salutation.mjs';
import { fieldKindForHint as itField } from './website-apply-agent.mjs';
import { fieldKindForHint as teachingField } from './teaching-tools/website-apply-agent.mjs';

test('IT and Teaching recognize salutations, not job or academic titles',()=>{
  for(const field of [itField,teachingField]){
    for(const text of ['Anrede*','Persönliche Anrede','Salutation','Honorific','Form of address','Title* title'])
      assert.equal(field(text),'salutation',text);
    for(const text of ['Job title','Academic title','Document title'])
      assert.notEqual(field(text),'salutation',text);
  }
});

test('Herr, Mr and Mr. are exact aliases without matching Mrs',()=>{
  for(const label of ['Herr','Mr','Mr.','Herr (Mr.)','Mr / Herr'])assert.equal(matchesSalutation(label,'Herr'),true,label);
  for(const label of ['Mrs.','Frau','Dr.','Herr oder Frau','Please select',''])assert.equal(matchesSalutation(label,'Mr'),false,label);
  assert.equal(matchesSalutation('Ms.','Ms'),true);
});
