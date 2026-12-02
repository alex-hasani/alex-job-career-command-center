import { PDFDocument } from 'pdf-lib';

export async function assertEmployerPdfLayout(bytes,kind){
  if(kind!=='cv'&&kind!=='coverLetter')throw TypeError('Unknown application document type.');
  const expected=kind==='cv'?2:1;
  const label=kind==='cv'?'CV':'Cover letter';
  const reject=message=>Object.assign(new Error(message),{code:'APPLICATION_PDF_LAYOUT',status:409});
  let doc;
  try {doc=await PDFDocument.load(bytes);}
  catch {throw reject(label+' PDF cannot be read. Regenerate it before attaching it.');}
  const pages=doc.getPages();
  if(pages.length!==expected||pages.some(page=>Math.abs(page.getWidth()-595.28)>1||Math.abs(page.getHeight()-841.89)>1))
    throw reject(label+' must be '+expected+' A4 '+(expected===1?'page':'pages')+'. Edit it in the application studio and regenerate the PDF.');
}
