// Also serialized into the browser's form-filling code.
export function matchesSalutation(label, wanted) {
  const key=value=>String(value||'').trim().toLowerCase().replace(/\.$/,'');
  const expected=key(wanted),option=key(label);
  if(!expected||!option)return false;
  if(option===expected)return true;
  if(!['herr','mr'].includes(expected))return false;
  return /^(?:herr|mr\.?)\s*(?:[\/(]\s*(?:herr|mr\.?)\s*\)?)?$/.test(option);
}
