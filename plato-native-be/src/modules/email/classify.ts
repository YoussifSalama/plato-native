import type { EmailKind } from './email.types';
import { fold } from './mail-text';

// What an employer's email says, by rules only: private mail is never sent to an AI model.

// "If selected we will invite you", "only shortlisted candidates": what could happen, not what did.
const MAYBE =
  /\b(if|should|once|when) (you|your|we|selected|shortlisted|there|the)\b.{0,60}\b(select|shortlist|match|suitable|suit|fit|qualif|successful|meet|consider|interested|align|progress)|\bif (selected|shortlisted|successful|suitable|qualified)|\b(only|suitable|shortlisted|successful|qualified|selected|those) (shortlisted |successful |selected |suitable |qualified )?(candidates|applicants)\b|(اذا|في حال|في حاله|حال|لو)( |$).{0,60}(اختيار|قبول|ترشيح|مناسب|مطابق|توافق|تاهل|اجتياز)|(المرشحين|المتقدمين) (المناسبين|المقبولين|المؤهلين|المختارين)/;

const REJECTION =
  /regret to (inform|advise|let)|unsuccessful|not (been |be )?(selected|successful|shortlisted)|(not|won't|unable to) (be )?(mov(e|ing)|proceed(ing)?|progress(ing)?|tak(e|ing)|continu(e|ing))\b.{0,40}(forward|further|application|candidacy|with you|next)|(no longer|not) (be )?(under consideration|considering|considered)|(position|role|vacancy|job) (has|have) (now )?(been|already been) (filled|closed|cancel)|(pursue|proceed with|move forward with|moving forward with|selected|chosen|chose|going with|go with) (an)?other (candidate|applicant)|(decided|chosen) not to|(cannot|can't|unable to|not able to) offer|unfortunately.{0,120}\b(not|unable|other (candidate|applicant)|filled|declin|reject)|application.{0,30}(rejected|declined)|نعتذر|ناسف|للاسف|يوسفنا|لم يتم (اختيار|قبول|ترشيح)|لم (تكن|يكن).{0,20}(ناجح|موفق)|تم شغل الوظيفه|مرشح(ين)? اخر|عدم قبول|عدم اختيار|رفض طلب/;
const RESCHEDULE = /re-?schedul|اعاده (جدوله|تحديد)|تغيير موعد/;
const OFFER =
  /(pleased|happy|delighted|excited|glad|like) to (offer you|extend).{0,40}(position|role|job|offer|employment)|offer you (the|a) (position|role|job)|offer letter|offer of employment|employment offer|(your|formal|official) (job )?offer\b|(خطاب|عرض) (ال)?(عمل|وظيفي|وظيفه|تعيين|توظيف)|يسعدنا.{0,30}(انضمامك|تعيينك)/;
const MEETING =
  '(interview|(phone|video|zoom|teams|introductory|intro|screening) (call|screen|chat|meeting)|phone screen)';
const INTERVIEW = new RegExp(
  `(invit(e|ing) you|you (are|have been) invited|you're invited|invitation).{0,80}${MEETING}|${MEETING} (invitation|invite|confirmation|confirmed|scheduled|details|schedule|with)\\b|${MEETING}.{0,30}(is|has been) (scheduled|confirmed|booked)|(schedul|arrang|set up|book|reschedul)[a-z]*.{0,40}${MEETING}|(like|love|want) to (interview|meet|speak with|talk to|speak to|have a call with) you|(ندعوك|دعوتك|دعوه|مدعو).{0,60}(مقابل|انترفيو)|(موعد|تحديد|جدوله|حجز).{0,25}(مقابل|انترفيو)|(نود|نرغب|يسعدنا).{0,40}(مقابل|انترفيو)`,
);
const CANCELLED =
  /interview.{0,40}(cancel|called off)|cancel[a-z]*.{0,20}interview|(الغاء|الغيت).{0,20}مقابل/;
const RECEIVED =
  /(thank you|thanks) for (applying|your (application|interest|submission)|submitting)|(received|receipt of) your (application|cv|resume)|application (has been |was |is )?(successfully )?(received|submitted)|(شكرا|نشكرك).{0,40}(تقديم|تقدم|اهتمام|طلب)|(تم|لقد) (استلام|تلقي|استقبال).{0,25}(طلب|سيرت)|(استلمنا|تلقينا|وصلنا).{0,20}(طلب|سيرت)/;

// The sender's own words: what they quote below a reply is not new.
const withoutQuote = (body: string) =>
  body
    .split(
      /\n\s*(?:On .{5,120} wrote:|-{3,} ?Original Message|From: .+\nSent: )/i,
    )[0]
    .split('\n')
    .filter((l) => !/^\s*>/.test(l))
    .join('\n');

export function classify(subject: string, body: string): EmailKind {
  const sentences = fold(`${subject}\n\n${withoutQuote(body)}`)
    // a wrapped line goes on; an empty line, a full stop or a list item ends the sentence
    .replace(/([^\n])\n(?!\n|- )/g, '$1 ')
    .split(/[.!?؟\n]+/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const real = sentences.filter((s) => !MAYBE.test(s));
  const says = (re: RegExp) => real.some((s) => re.test(s));
  if (real.some((s) => REJECTION.test(s) && !RESCHEDULE.test(s)))
    return 'rejection';
  if (says(OFFER)) return 'offer';
  if (says(CANCELLED)) return 'follow_up';
  if (says(INTERVIEW)) return 'interview';
  return sentences.some((s) => RECEIVED.test(s)) ? 'received' : 'follow_up';
}

const MEETING_HOST =
  /^(meet\.google\.com|([\w-]+\.)*zoom\.us|teams\.(microsoft|live)\.com|([\w-]+\.)*calendly\.com|([\w-]+\.)*webex\.com|cal\.com|whereby\.com|calendar\.app\.google|outlook\.office(365)?\.com)$/;

/** The link to join or book the interview, when the email has one. */
export function meetingUrl(links: string[]): string | null {
  return (
    links.find((l) => {
      try {
        const u = new URL(l);
        return (
          u.protocol === 'https:' &&
          !u.username &&
          u.pathname.length > 1 &&
          MEETING_HOST.test(u.hostname) &&
          (!u.hostname.startsWith('outlook.') || /\/book/i.test(u.pathname))
        );
      } catch {
        return false;
      }
    }) ?? null
  );
}
