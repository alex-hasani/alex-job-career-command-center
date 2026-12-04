// Portfolio example: no private candidate dates, preferences, or coaching data.
export function operationalApplicationEmail(role,lang,sender){
  if(lang==='de')return {subject:`Bewerbung als ${role}`,body:[
    'Guten Tag,',
    `ich bewerbe mich als ${role}. Meinen Lebenslauf und mein Anschreiben finden Sie im Anhang.`,
    'Für ein Telefonat oder ein Gespräch stehe ich gerne zur Verfügung. Weitere Unterlagen sende ich Ihnen bei Bedarf.',
    'Freundliche Grüße\n'+sender
  ].join('\n\n')};
  return {subject:`Application for ${role}`,body:[
    'Hello,',`I am applying for the ${role} position. My CV and cover letter are attached.`,
    'I would be happy to speak by phone or in an interview and can provide further documents if needed.',
    'Kind regards,\n'+sender
  ].join('\n\n')};
}
