const technical=/\b(?:infrastructure|infrastruktur|windows server|linux|azure infrastructure|rechenzentrum|data\s*cent(?:er|re)|datacenter|vmware|virtuali[sz]ation|virtualisierung|it operations|it[- ]betrieb|systemadministration|systemadministrator|sysadmin|system engineer|systems engineer|hybrid cloud|microsoft 365|modern workplace)\b/i;
const executive=/\b(?:cio|cto|chief (?:information|technology) officer|vp of (?:it|technology)|vice president|it director|it[- ]direktor)\b/i;
const lead=/\b(?:head of it|it[- ]leitung|leitung (?:der )?it|leiter(?:in)? (?:der )?it|it[- ]bereichsleitung|team[- ]?lead|teamleitung|technical lead|infrastructure manager|it operations manager|it service operations lead|infrastructure architect|hybrid cloud architect)\b/i;
const managementWeight=/\b(?:p\s*&\s*l|profit and loss|budgetverantwortung|budget (?:ownership|accountability|responsibility)|(?:own|manage|approve) (?:the )?(?:department(?:al)?|enterprise[- ]wide|annual) (?:it )?budget|financial ownership|fiscal responsibility|(?:[5-9]|\d{2,})\+?\s*(?:years|jahre).{0,35}\b(?:management|führungs)|enterprise[- ]wide governance)\b/i;
const specialist=/\b(?:data strategist|data architect|datenarchitekt|sap consultant|sap berater|erp consultant|devsecops|network engineer|netzwerkingenieur)\b/i;
const junior=/\b(?:junior|entry[- ]level|erste berufserfahrung|berufseinsteiger)\b/i;
const handsOn=/\b(?:hands[- ]on|operativ(?:e|en)?|administ(?:er|ration|rieren)|troubleshoot(?:ing)?|betreuung|betreiben|konfigur(?:ieren|ation))\b/i;

export function assessItVacancyScope(job={}){
  const title=String(job.title||''),duties=String(job.jdSnapshot||job.description||'').slice(0,20000);
  if(executive.test(title))return {classification:'out_of_scope',reason:'executive-role'};
  if(lead.test(title)){
    if(managementWeight.test(duties))return {classification:'out_of_scope',reason:'management-or-budget-requirement'};
    if(technical.test(title+' '+duties)&&handsOn.test(duties))return {classification:'stretch',reason:'hands-on-leadership-or-architecture'};
    return {classification:'manual_review',reason:'leadership-scope-not-confirmed'};
  }
  if(specialist.test(title))return {classification:'manual_review',reason:'specialist-duties-need-evidence-review'};
  if(junior.test(title))return {classification:'manual_review',reason:'junior-seniority-review'};
  if(technical.test(title+' '+duties))return {classification:'core',reason:'technical-role-family'};
  return {classification:'manual_review',reason:'technical-duty-scope-not-confirmed'};
}
