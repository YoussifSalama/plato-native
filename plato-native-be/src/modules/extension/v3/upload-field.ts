// Which document a file field asks for, by its name in the page tree (owner 26 Dec): the resume goes only where a
// resume fits, the cover letter (a PDF from the cover-letter engine) only into a field that is clearly for one, and
// nothing goes into a field for another document (references, portfolio, transcripts, certificates, an ID): that
// field is left for the seeker. Same words as plato-extension src/content/v3-reader.ts (COVER_DOC / RESUME_DOC).

export type UploadKind =
  | 'resume' // names the resume / CV (also a combined "Resume and cover letter")
  | 'cover_letter' // names a cover / motivation letter only
  | 'other' // names another document
  | 'upload' // names no document ("Attach", "Upload", "Choose file", no name): the input behind it decides
  | 'unknown'; // a ref no page read has named

export const RESUME_DOC =
  /resume|résumé|\bcv\b|curriculum|السيره الذاتيه|السيرة الذاتية|سيره ذاتيه|سيرة ذاتية/i;
export const COVER_DOC =
  /cover(ing)?[\s_-]*letter|motivation|\bletter\b|خطاب|رساله|رسالة/i;
const NOT_COVER = /recommend|reference|توصيه|توصية/i; // a "letter of recommendation" is another document
const OTHER_DOC =
  /referen|recommend|portfolio|transcript|certificat|diploma|degree|passport|\bid\b|identity|identification|national|photo|picture|headshot|sample|licen[cs]e|visa|permit|شهاد|جواز|هويه|هوية|صوره|صورة|بطاقه|بطاقة|توصيه|توصية/i;

export function uploadKind(label: string | undefined): UploadKind {
  if (label === undefined) return 'unknown';
  const l = label.trim();
  if (RESUME_DOC.test(l)) return 'resume';
  if (COVER_DOC.test(l) && !NOT_COVER.test(l)) return 'cover_letter';
  return OTHER_DOC.test(l) ? 'other' : 'upload';
}

/** Why a file_upload of `doc` onto a field named `label` is refused, or '' when it may go. */
export function uploadRefusal(
  doc: string,
  label: string | undefined,
  coverLetterOn: boolean,
): string {
  const kind = uploadKind(label);
  const named = label ? `"${label}"` : 'that element';
  const other = `Refused: ${named} asks for another document, not the resume or a cover letter. Never upload the resume or the letter there and never invent a document: leave it, and if it is required, list it as a question for the seeker at the end (ASK).`;
  if (doc === 'resume') {
    if (kind === 'cover_letter')
      return `Refused: ${named} is a cover-letter field. The resume never goes there: use document_ids ["cover_letter"] on it${coverLetterOn ? '' : ' (cover letters are off in the settings: leave it empty)'}.`;
    return kind === 'other' ? other : '';
  }
  if (doc === 'cover_letter') {
    if (!coverLetterOn)
      return "Refused: cover letters are off in the seeker's settings. Leave the cover-letter field empty.";
    if (kind === 'cover_letter' || kind === 'upload') return ''; // an "Attach" button: the extension checks the input is the letter's
    if (kind === 'unknown')
      return 'Refused: read the page first (read_page), then use file_upload with document_ids ["cover_letter"] on the cover-letter file field itself.';
    if (kind === 'resume')
      return `Refused: ${named} is the resume field: use document_ids ["resume"] there. The cover letter goes only into a field for a cover letter.`;
    return other;
  }
  return 'Refused: upload only the staged documents: document_ids ["resume"] on the resume field, ["cover_letter"] on a cover-letter file field.';
}
