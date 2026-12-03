export const CURRENT_CHROME_ADVERT = 'exact vacancy rendered in the current Chrome tab';
export const UNSOLICITED_FORM = 'verified unsolicited application form in the current Chrome tab';
export const UNSOLICITED_TITLE = 'Initiativbewerbung';
export const UNSOLICITED_CONTEXT = 'Verified general IT application form. No vacancy, employer-specific duties, or job description are advertised.';

export function unsolicitedFormEmployer(value) {
  try {
    const url=new URL(value);
    // This portfolio demonstrates the separate path on a fictional host.
    if(url.origin==='https://recruiting.example.test'&&!url.username&&!url.password
      &&url.pathname==='/applicationForm.php'&&url.searchParams.getAll('sid').join(',')==='0')return 'Example Recruiting';
  } catch {}
  return '';
}

export function isVerifiedUnsolicitedPosting(posting) {
  return posting?.kind==='unsolicited' && posting.source===UNSOLICITED_FORM &&
    posting.title===UNSOLICITED_TITLE && posting.text===UNSOLICITED_CONTEXT &&
    Boolean(posting.company && unsolicitedFormEmployer(posting.url)===posting.company);
}
