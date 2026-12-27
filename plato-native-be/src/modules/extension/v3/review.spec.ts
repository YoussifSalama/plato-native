import { buildReview, payQuestions, placeholderQuestions, reformatted, checkField, dateKeys, foundIn, hardPlaceholder, looseSame, parseFieldList, parseStep, polarity, profileEntries, saidEntries, sensitivity, suspectFills, trackPlaceholders, type ClaimedField, type ReviewContext } from './review';
import { parseAsk, parseOutcome } from './v3-contract';

const CV = `Youssif Salama
youssif@example.com | +20 100 123 4567 | Cairo, Egypt
Senior Software Engineer, Acme Corp, 03/2019 - Present
Designed cloud solutions for enterprise clients on AWS and Kubernetes. Led a team of 6 engineers.
Software Engineer, Globex, March 2016 - February 2019
B.Sc. Computer Engineering, Cairo University, 2015
Expected salary 3,000 USD`;

const PROFILE = `Name: Youssif Salama
Location: Cairo, Egypt
Expected salary: 3000-4000 USD per month
Work authorization: Egypt
Needs visa sponsorship: yes
Willing to relocate: no
Seeker's answer for forms: "What is your notice period?": 1 month`;

const ctx = (over: Partial<ReviewContext> = {}): ReviewContext => ({
  cv: CV,
  answers: [
    { key: 'How did you hear about us?', value: 'LinkedIn' },
    { key: 'Are you legally authorized to work in Egypt?', value: 'Yes' },
    { key: 'هل لديك تصريح عمل في الإمارات؟', value: 'لا' },
    { key: 'Expected salary', value: '3500' },
  ],
  profile: profileEntries(PROFILE),
  job: 'Backend Engineer\nInitech\nDubai, United Arab Emirates\nWe build payment systems in Dubai.',
  today: '2026-11-26',
  coverLetter: true,
  resumeUploaded: true,
  ...over,
});
const f = (label: string, value: string, source: ClaimedField['source'], evidence?: string): ClaimedField => ({ label, value, source, ...(evidence && { evidence }) });
const check = (label: string, value: string, source: ClaimedField['source'], over?: Partial<ReviewContext>) => checkField(f(label, value, source), ctx(over));

describe('parseFieldList', () => {
  const block = '```json\n{"fields":[{"label":"Email","value":"youssif@example.com","source":"cv"}]}\n```';

  it('reads the fenced block after SUBMIT_READY', () => {
    expect(parseFieldList(`All set.\nSUBMIT_READY Name, email, resume.\n${block}`)).toEqual([{ label: 'Email', value: 'youssif@example.com', source: 'cv' }]);
  });
  it('reads a bare object too', () => {
    expect(parseFieldList('SUBMIT_READY done {"fields":[{"label":"Phone","value":"+20 100 123 4567","source":"cv"}]}')).toHaveLength(1);
  });
  it('a missing, broken or wrong-shaped list is null', () => {
    expect(parseFieldList('SUBMIT_READY everything is filled')).toBeNull();
    expect(parseFieldList('SUBMIT_READY x\n```json\n{"fields":[{"label":"Email",}]}\n```')).toBeNull();
    expect(parseFieldList('SUBMIT_READY x\n```json\n{"items":[]}\n```')).toBeNull();
    expect(parseFieldList('SUBMIT_READY x\n```json\n{"fields":[{"value":"no label","source":"cv"}]}\n```')).toBeNull();
  });
  it('coerces numbers, booleans and lists to text; an unknown source is a guess', () => {
    const list = parseFieldList('SUBMIT_READY x\n```json\n{"fields":[{"label":"Years","value":9,"source":"CV"},{"label":"Relocate","value":false,"source":"answer"},{"label":"Skills","value":["Go","AWS"],"source":"resume"}]}\n```');
    expect(list).toEqual([
      { label: 'Years', value: '9', source: 'cv' },
      { label: 'Relocate', value: 'false', source: 'answer' },
      { label: 'Skills', value: 'Go, AWS', source: 'guess' },
    ]);
  });
  it('uses the block after the LAST SUBMIT_READY', () => {
    const t = 'SUBMIT_READY first\n```json\n{"fields":[]}\n```\nFixed it.\nSUBMIT_READY second\n```json\n{"fields":[{"label":"City","value":"Cairo","source":"cv"}]}\n```';
    expect(parseFieldList(t)).toEqual([{ label: 'City', value: 'Cairo', source: 'cv' }]);
  });
  it('parseOutcome keeps the summary and leaves the block out of it', () => {
    expect(parseOutcome(`Done.\nSUBMIT_READY — Name, email, resume.\n${block}`)).toEqual({ kind: 'submit_ready', summary: 'Name, email, resume.' });
  });
});

describe('verifying each source', () => {
  it('cv: found in the CV text; not found is unverified', () => {
    expect(check('Full name', 'Youssif Salama', 'cv')).toMatchObject({ verified: true, status: 'ok' });
    expect(check('Email', 'youssif@example.com', 'cv').verified).toBe(true);
    expect(check('Current company', 'ACME corp.', 'cv').verified).toBe(true); // case and punctuation
    expect(check('Current company', 'Initech', 'cv')).toMatchObject({ verified: false, status: 'unverified' });
    expect(check('Have you led a team?', 'Yes', 'cv').verified).toBe(false); // a CV never states a bare Yes
  });
  it('cv: long text matches by strong token overlap only', () => {
    expect(check('Summary', 'Designed cloud solutions for enterprise clients on AWS and Kubernetes', 'cv').verified).toBe(true);
    expect(check('Summary', 'Built mobile games with Unity and C# for console players', 'cv').verified).toBe(false);
  });
  it('cv: the uploaded resume is verified only when an upload ran', () => {
    expect(check('Resume/CV', 'Youssif Salama CV.pdf', 'cv').verified).toBe(true);
    expect(check('Resume/CV', 'Youssif Salama CV.pdf', 'cv', { resumeUploaded: false }).verified).toBe(false);
  });
  it('answer: a saved answer, a fact, or what the seeker said here', () => {
    expect(check('How did you hear about this job?', 'LinkedIn', 'answer').verified).toBe(true);
    expect(check('Where did you find us?', 'Indeed', 'answer').verified).toBe(false);
    const said = saidEntries('Change these fields before submitting: Expected salary: 4200; Notice period: 2 weeks', [{ label: 'Start date', value: '2027-01-15' }]);
    expect(check('Expected salary', '4200', 'answer', { answers: said }).verified).toBe(true);
    expect(check('Notice period', '2 weeks', 'answer', { answers: said }).verified).toBe(true);
    expect(check('Start date', '01/15/2027', 'answer', { answers: said }).verified).toBe(true);
  });
  it('answer / profile: a bare Yes or No only counts from a line about the same question', () => {
    expect(check('Are you authorized to work in Egypt?', 'Yes', 'answer').verified).toBe(true);
    expect(check('Are you authorized to work in Egypt?', 'No', 'answer').verified).toBe(false);
    expect(check('Will you require visa sponsorship?', 'Yes, I will need sponsorship', 'profile').verified).toBe(true);
    expect(check('Will you require visa sponsorship?', 'No', 'profile').verified).toBe(false);
    expect(check('Are you willing to relocate?', 'No', 'profile').verified).toBe(true);
    expect(check('Do you have a driving licence?', 'No', 'profile').verified).toBe(false); // "relocate: no" is another question
  });
  it('profile: found in a PROFILE line', () => {
    expect(check('City', 'Cairo', 'profile').verified).toBe(true);
    expect(check('Notice period', '1 month', 'profile').verified).toBe(true);
    expect(check('City', 'Alexandria', 'profile').verified).toBe(false);
  });
  it('job: found in the job text', () => {
    expect(check('Company', 'Initech', 'job').verified).toBe(true);
    expect(check('Company', 'Hooli', 'job').verified).toBe(false);
  });
  it('rule: only the known rule fills', () => {
    expect(check('Postal code', '11511', 'rule').verified).toBe(true);
    expect(check('ZIP', '00000', 'rule').verified).toBe(true);
    expect(check('Availability date', '11/26/2026', 'rule').verified).toBe(true); // today
    expect(check('Availability date', '12/01/2026', 'rule').verified).toBe(false); // not today
    expect(check('Which location are you applying for?', 'Dubai', 'rule').verified).toBe(true);
    expect(check('Which location are you applying for?', 'London', 'rule').verified).toBe(false);
    expect(check('Cover letter', 'Dear hiring team, …', 'rule').verified).toBe(true);
    expect(check('Cover letter', 'Dear hiring team, …', 'rule', { coverLetter: false }).verified).toBe(false);
    expect(check('Expected salary', '3000', 'rule').verified).toBe(false); // salary is no rule fill
  });
  it('rule: a written answer is short and states only numbers its sources state', () => {
    const letter = 'Dear hiring team, I am a Senior Software Engineer at Acme Corp, where I led a team of 6 engineers on AWS since 2019. I would welcome the chance to help Initech build payment systems.';
    expect(check('Cover letter', letter, 'rule').verified).toBe(true);
    expect(check('Cover letter', letter.replace('6 engineers', '12 engineers'), 'rule').verified).toBe(false); // 12 is in no source
    expect(check('Cover letter', 'Expert. '.repeat(451), 'rule').verified).toBe(false); // over 450 words
    expect(check('Why do you want to join Initech?', 'I built cloud systems for enterprise clients and want to build payment systems.', 'rule').verified).toBe(true);
    expect(check('Message to the hiring team', 'I cut costs by 40% at Acme.', 'rule').verified).toBe(false); // an invented result
    expect(check('Tell us about yourself', 'Engineer with 3,000 USD salary expectations.', 'rule').verified).toBe(true); // 3,000 is in the CV
    expect(check('Cover letter / message', letter, 'rule', { coverLetter: false }).verified).toBe(false); // the setting still rules
  });
  it('guess: never verified, status guess', () => {
    expect(check('Full name', 'Youssif Salama', 'guess')).toMatchObject({ verified: false, status: 'guess' });
  });
  it('evidence is kept, trimmed', () => {
    const [x] = parseFieldList('SUBMIT_READY x {"fields":[{"label":"Email","value":"youssif@example.com","source":"cv","evidence":"  from the CV header "}]}')!;
    expect(checkField(x, ctx()).evidence).toBe('from the CV header');
  });
});

describe('evidence', () => {
  const ev = (label: string, value: string, source: ClaimedField['source'], evidence: string, over?: Partial<ReviewContext>) => checkField(f(label, value, source, evidence), ctx(over)).verified;
  it('a quote found in the source backs a Yes/No or a worked-out value on a non-sensitive field', () => {
    expect(ev('Have you led a team?', 'Yes', 'cv', 'Led a team of 6 engineers')).toBe(true);
    expect(ev('Have you used Kubernetes?', 'Yes', 'cv', 'on AWS and Kubernetes')).toBe(true);
    expect(ev('Have you used Terraform?', 'Yes', 'cv', 'Terraform modules for AWS')).toBe(false); // the quote is not in the CV
    expect(ev('Is this role based in Dubai?', 'Yes', 'job', 'Dubai, United Arab Emirates')).toBe(true);
    expect(ev('Willing to travel?', 'No', 'profile', 'Willing to relocate: no')).toBe(true);
    expect(ev('Have you heard of us before?', 'Yes', 'answer', 'How did you hear about us?: LinkedIn')).toBe(true);
  });
  it('a real quote never backs a different answer', () => {
    expect(ev('How did you hear about us?', 'Social media', 'answer', 'How did you hear about us?: LinkedIn')).toBe(false);
    expect(ev('How did you hear about us?', 'LinkedIn', 'answer', 'How did you hear about us?: LinkedIn')).toBe(true);
  });
  it('sensitive fields stay strict: the value itself must check out', () => {
    expect(ev('Are you authorized to work in the UAE?', 'Yes', 'cv', 'Cairo, Egypt')).toBe(false);
    expect(ev('Will you require visa sponsorship?', 'Yes', 'profile', 'Needs visa sponsorship: yes')).toBe(true); // the value checks out too
    expect(ev('Will you require visa sponsorship?', 'No', 'profile', 'Needs visa sponsorship: yes')).toBe(false);
  });
  it('a number counts only when the quote holds it and the quote is in the source', () => {
    expect(ev('Team size you managed', '6', 'cv', 'Led a team of 6 engineers')).toBe(true);
    expect(ev('Years of experience', '5', 'cv', 'Senior Software Engineer, Acme Corp, 03/2019 - Present', { cv: `${CV}\nCertified in 5 clouds` })).toBe(false); // a 5 in the CV, not in the quote
    expect(foundIn('5', `${CV}\nCertified in 5 clouds`)).toBe(true); // without evidence the whole-run match would have taken it
    expect(ev('Team size you managed', '6', 'cv', 'Led a team of 6 people')).toBe(false); // quote not in the CV
    expect(ev('Expected salary (USD)', '3500', 'answer', 'Answered before: "Expected salary": 3500', { profile: profileEntries('Answered before: "Expected salary": 3500') })).toBe(true);
    expect(ev('Expected salary (USD)', '3500', 'answer', 'Answered before: expected salary')).toBe(false); // the quote lacks the number
    expect(ev('Expected salary (USD)', '4000', 'profile', 'Expected salary: 3000-4000 USD per month')).toBe(true); // sensitive: value and quote both check out
  });
});

describe('numbers and dates match exactly', () => {
  it('numbers', () => {
    expect(foundIn('3000', CV)).toBe(true); // "3,000" in the CV
    expect(foundIn('30000', CV)).toBe(false);
    expect(foundIn('300', CV)).toBe(false);
    expect(foundIn('3000 USD per month', CV)).toBe(true); // the number is the fact, the rest its unit
    expect(foundIn('+201001234567', CV)).toBe(true); // a phone without its spaces
    expect(foundIn('+20 100 123 4567', CV)).toBe(true);
    expect(foundIn('+20 100 123 4568', CV)).toBe(false);
    expect(foundIn('٣٠٠٠', CV)).toBe(true); // Arabic-Indic digits
    expect(foundIn('7', CV)).toBe(false);
  });
  it('dates, in any common format', () => {
    expect(foundIn('2019-03', CV)).toBe(true);
    expect(foundIn('March 2019', CV)).toBe(true);
    expect(foundIn('03/2016', CV)).toBe(true); // "March 2016"
    expect(foundIn('04/2019', CV)).toBe(false);
    expect(foundIn('2016', CV)).toBe(true); // a year is a number
    expect([...dateKeys('26/11/2026')]).toEqual(['2026-11', '2026-11-26']);
    expect(dateKeys('03/04/2026').has('2026-03-04') && dateKeys('03/04/2026').has('2026-04-03')).toBe(true); // ambiguous: both
    expect(dateKeys('Nov 26th, 2026').has('2026-11-26')).toBe(true);
    expect(dateKeys('26 November 2026').has('2026-11-26')).toBe(true);
  });
});

describe('Arabic and English labels', () => {
  it('Arabic values and labels are normalised (diacritics, alef forms)', () => {
    const c = { cv: 'المهندس يوسف سلامة، القاهرة', answers: [{ key: 'هل أنت مستعد للانتقال؟', value: 'نعم' }] };
    expect(check('الاسم', 'يوسف سلامه', 'cv', c).verified).toBe(true); // ة / ه
    expect(check('المدينة', 'القاهره', 'cv', c).verified).toBe(true);
    expect(check('هل انت مستعد للانتقال؟', 'نعم', 'answer', c).verified).toBe(true);
    expect(check('هل لديك تصريح عمل في الإمارات؟', 'لا', 'answer').verified).toBe(true);
    expect(check('هل لديك تصريح عمل في الإمارات؟', 'نعم', 'answer').verified).toBe(false);
  });
  it('polarity reads the leading word in both languages', () => {
    expect(polarity('Yes, I am authorized')).toBe(true);
    expect(polarity('No')).toBe(false);
    expect(polarity('نعم')).toBe(true);
    expect(polarity('لا أحتاج')).toBe(false);
    expect(polarity('Cairo')).toBeUndefined();
  });
});

describe('sensitive categories come from the label', () => {
  it.each([
    ['Expected salary (USD)', 'pay'],
    ['Desired compensation', 'pay'],
    ['Hourly rate', 'pay'],
    ['الراتب المتوقع', 'pay'],
    ['ما هو الأجر المتوقع؟', 'pay'],
    ['Are you legally authorized to work in the United States?', 'work_auth'],
    ['Do you have the right to work in the UK?', 'work_auth'],
    ['Work permit', 'work_auth'],
    ['هل لديك تصريح عمل؟', 'work_auth'],
    ['Will you now or in the future require visa sponsorship?', 'sponsorship'],
    ['هل تحتاج إلى تأشيرة؟', 'sponsorship'],
    ['Have you ever been convicted of a criminal offence?', 'legal'],
    ['Do you consent to a background check?', 'legal'],
    ['Are you bound by a non-compete agreement?', 'legal'],
    ['هل لديك سوابق جنائية؟', 'legal'],
    ['Gender', 'demographic'],
    ['Race / Ethnicity', 'demographic'],
    ['Do you have a disability?', 'demographic'],
    ['Veteran status', 'demographic'],
    ['الجنس', 'demographic'],
    ['Last name', 'identity'],
    ['First Name *', 'identity'],
    ['Full name', 'identity'],
    ['Surname', 'identity'],
    ['اسم العائلة', 'identity'],
  ])('%s -> %s', (label, cat) => {
    expect(sensitivity(label)).toBe(cat);
    expect(checkField(f(label, 'x', 'guess'), ctx())).toMatchObject({ sensitive: true, category: cat });
  });
  it.each(['Company name', 'Rate your English (1-5)', 'Do you authorize us to contact your references?', 'Upload your portfolio', 'الإجراءات التي اتبعتها', 'Email'])('%s is not sensitive', (label) => {
    expect(sensitivity(label)).toBeUndefined();
    expect(checkField(f(label, 'x', 'guess'), ctx())).toMatchObject({ sensitive: false });
    expect(checkField(f(label, 'x', 'guess'), ctx()).category).toBeUndefined();
  });
});

describe('hold', () => {
  const ok = f('Full name', 'Youssif Salama', 'cv');
  const salaryOk = f('Expected salary', '3500', 'answer');
  const salaryGuess = f('Expected salary', '5000', 'guess');
  const salaryWrong = f('Expected salary', '9000', 'answer'); // claimed, not found
  const guessPlain = f('How did you hear about us?', 'Indeed', 'guess');

  it('a complete form goes with no hold when every sensitive field is ok (a plain guess does not hold)', () => {
    const r = buildReview([ok, salaryOk, guessPlain], ctx());
    expect(r).toEqual(expect.objectContaining({ complete: true, hold: false }));
    expect(r.holdReason).toBeUndefined();
    expect(r.fields.map((x) => x.status)).toEqual(['ok', 'ok', 'guess']);
  });
  it('holds only for a guessed or unfound visa / sponsorship, criminal record / background or work authorisation answer', () => {
    expect(buildReview([ok, f('Will you require visa sponsorship?', 'No', 'guess')], ctx())).toMatchObject({ hold: true, holdReason: 'sensitive' });
    expect(buildReview([ok, f('Have you ever been convicted of a crime?', 'No', 'guess')], ctx())).toMatchObject({ hold: true, holdReason: 'sensitive' });
    expect(buildReview([ok, f('Do you consent to a background check?', 'Yes', 'profile')], ctx())).toMatchObject({ hold: true, holdReason: 'sensitive' }); // claimed, not in the profile
    expect(buildReview([ok, f('Are you authorized to work in the UAE?', 'Yes', 'guess')], ctx())).toMatchObject({ hold: true, holdReason: 'sensitive' });
    // the same kinds, found in the seeker's own answers: sent
    expect(buildReview([ok, f('Are you legally authorized to work in Egypt?', 'Yes', 'answer')], ctx())).toMatchObject({ hold: false });
  });
  it('every other answer goes with no stop: a name, gender, pay (salary is asked first, payQuestions), a plain guess', () => {
    for (const x of [f('Last name', 'Doe', 'guess'), f('Gender', 'Male', 'guess'), f('Are you a veteran?', 'No', 'guess'), salaryGuess, salaryWrong, guessPlain])
      expect(buildReview([ok, x], ctx())).toMatchObject({ complete: true, hold: false });
  });
  it('technical holds stay: a CV the page never took, a cover-letter file whose upload never ran', () => {
    expect(buildReview([ok, f('Resume', 'cv.pdf', 'cv')], ctx({ resumeUploaded: false }))).toMatchObject({ hold: true, holdReason: 'upload' });
    expect(buildReview([ok, f('Resume', 'cv.pdf', 'cv')], ctx())).toMatchObject({ hold: false });
    expect(buildReview([ok, f('Cover letter', 'Jane_Cover_Letter.pdf', 'rule')], ctx({ coverLetterUploaded: false }))).toMatchObject({ hold: true, holdReason: 'upload' });
  });
  it('a missing list: nothing is known, so it holds', () => {
    expect(buildReview(null, ctx())).toEqual({ fields: [], complete: false, hold: true, holdReason: 'no_list' });
  });
  it('an empty list is a complete one', () => {
    expect(buildReview([], ctx())).toEqual({ fields: [], complete: true, hold: false });
  });
});

describe('salary is never guessed (payQuestions)', () => {
  it('a pay amount the seeker\'s data does not hold becomes a placeholder with a question for them', () => {
    const [name, pay] = payQuestions([f('Full name', 'Youssif Salama', 'cv'), f('Expected salary (USD)', '5000', 'guess')], ctx());
    expect(name).toMatchObject({ source: 'cv' });
    expect(pay).toMatchObject({ source: 'placeholder', value: '5000', ask: { id: 'salary', type: 'text', fields: ['Expected salary (USD)'] } });
    expect(payQuestions([f('Current salary', '9000', 'profile')], ctx())[0].source).toBe('placeholder'); // claimed from the profile, not there
    expect(payQuestions([f('Desired pay', '3000', 'rule')], ctx())[0].source).toBe('placeholder'); // worked out: never a rule
  });
  it('an amount from the profile\'s expected salary or the seeker\'s own answer goes as it is; other guesses are not touched', () => {
    const profile = profileEntries('Expected salary: 25000-30000 EGP per month');
    expect(payQuestions([f('Expected salary', '25000', 'profile')], ctx({ profile }))[0].source).toBe('profile');
    expect(payQuestions([f('Expected salary', '3500', 'answer')], ctx())[0].source).toBe('answer');
    expect(payQuestions([f('How did you hear about us?', 'Indeed', 'guess')], ctx())[0].source).toBe('guess');
  });
});

describe('profile and conversation entries', () => {
  it('splits PROFILE lines into key and value, quoted questions included', () => {
    expect(profileEntries(PROFILE).at(-1)).toEqual({ key: 'Seeker\'s answer for forms: "What is your notice period?"', value: '1 month' });
    expect(profileEntries('Location: Cairo, Egypt')[0]).toEqual({ key: 'Location', value: 'Cairo, Egypt' });
  });
  it('the seeker\'s structured answers and each part of their text', () => {
    expect(saidEntries('Salary: 4000; I can start next month', [{ label: 'Relocate?', value: 'No' }])).toEqual([
      { key: 'Relocate?', value: 'No' },
      { key: 'Salary', value: '4000' },
      { value: 'I can start next month' },
    ]);
  });
});

describe('placeholders: the lock clears only on a real replacement (owner 2026-12-23)', () => {
  const ph = [{ step: 'Screening', label: 'Notice period', value: 'Immediately' }];
  const f = (value: string, source: string) => ({ label: 'Notice period', value, source }) as ClaimedField;
  it('the same dummy relabelled (guess, cv, answer) stays locked; "guess" never clears even with a new value', () => {
    for (const src of ['guess', 'cv', 'answer']) expect(trackPlaceholders(ph, [f('Immediately', src)], 'Screening', [])).toEqual(ph);
    expect(trackPlaceholders(ph, [f('1 month', 'guess')], 'Screening', [], () => true)).toEqual(ph);
    expect(trackPlaceholders(ph, [f('1 month', 'answer')], 'Screening', [])).toEqual(ph); // "answer" with nothing answered (E2)
    expect(trackPlaceholders(ph, [f('1 month', 'cv')], 'Screening', [])).toEqual(ph); // not backed by the CV (E2)
    expect(trackPlaceholders(ph, [f('1 month', 'cv')], 'Screening', [], () => true)).toEqual([]);
  });
  it('the same label on another page, or in a SUBMIT_READY list, does not clear it', () => {
    const loc = [{ step: 'Page 2', label: 'Location', value: 'Pending' }];
    expect(trackPlaceholders(loc, [{ label: 'Location', value: 'Cairo', source: 'cv' }], 'Page 4', [])).toEqual(loc);
    expect(trackPlaceholders(loc, [{ label: 'Location', value: 'Cairo', source: 'cv' }], null, [])).toEqual(loc);
  });
  it('the seeker\'s real answer equal to the dummy clears it', () => {
    const asked = [{ id: 'notice', label: 'Notice?', type: 'text' as const, fields: ['Notice period'], answer: 'Immediately' }];
    expect(trackPlaceholders(ph, [f('Immediately', 'answer')], 'Screening', asked)).toEqual([]);
    expect(trackPlaceholders(ph, [f('Immediately', 'guess')], 'Screening', asked)).toEqual(ph);
  });
  it('typed values: the placeholder text, or a labelled field the list never mentions', () => {
    // a field with no name is never asked as "" (26 Dec); with no page context it is called by its ref
    expect(suspectFills([{ ref: 'ref_1', value: 'pending' }], [])).toEqual([{ label: 'unnamed field ref_1', value: 'pending', source: 'placeholder', ref: 'ref_1' }]);
    expect(suspectFills([{ ref: 'ref_1', label: '', value: 'Pending', ctx: { role: 'textbox', name: 'unnamed box after "City"' } }], [])).toMatchObject([{ label: 'unnamed box after "City"' }]);
    expect(suspectFills([{ ref: 'ref_2', label: 'City', value: 'Cai' }], [{ label: 'City', value: 'Cairo', source: 'cv' }])).toEqual([]);
    expect(suspectFills([{ ref: 'ref_3', label: 'Notice', value: '2 weeks' }], [])).toMatchObject([{ label: 'Notice', source: 'placeholder' }]);
  });
  it('an unreadable STEP note is told apart from none', () => {
    expect(parseStep('no note here')).toBeNull();
    expect(parseStep('**STEP 2**\n```json\n{"fields":[{"label":"A"')).toBe('unreadable');
    expect(parseStep('**STEP Work history**\n```json\n{"fields":[]}\n```')).toEqual({ step: 'Work history', fields: [] });
  });
  it('9 questions parse as 9, each with its fields', () => {
    const qs = Array.from({ length: 9 }, (_, i) => ({ id: `q${i}`, label: `Question ${i}?`, type: 'text', fields: [`Field ${i}`] }));
    const ask = parseAsk(`ASK: nine\n\`\`\`json\n${JSON.stringify({ questions: qs })}\n\`\`\``);
    expect(ask.questions).toHaveLength(9);
    expect(ask.questions[8]).toMatchObject({ id: 'q8', fields: ['Field 8'] });
  });
});

describe('never a dummy in these fields (owner 2026-12-23)', () => {
  it('email, phone, declarations, work authorization and visa are hard: only the seeker\'s answer clears them', () => {
    for (const l of ['Email address', 'Mobile phone', 'Signature', 'I certify that the information is true', 'Are you legally authorized to work in the UAE?', 'Will you require visa sponsorship?'])
      expect([l, hardPlaceholder(l)]).toEqual([l, true]);
    expect(hardPlaceholder('Notice period')).toBe(false);
    const ph = [{ step: 'Contact', label: 'Mobile phone', value: 'Pending' }];
    expect(trackPlaceholders(ph, [{ label: 'Mobile phone', value: '+20 100 123 4567', source: 'profile' }], 'Contact', [])).toEqual(ph);
    const asked = [{ id: 'phone', label: 'Your phone?', type: 'text' as const, fields: ['Mobile phone'], answer: '+20 100 123 4567' }];
    expect(trackPlaceholders(ph, [{ label: 'Mobile phone', value: '+20 100 123 4567', source: 'answer' }], 'Contact', asked)).toEqual([]);
  });
});

describe('review 2: an answered field is never asked again forever; nothing else opens the lock', () => {
  const phone = (answer: string) => [{ id: 'phone', label: 'Your phone?', type: 'text' as const, fields: ['Phone number'], answer }];
  const parked = [{ step: 'final page', label: 'Phone number', value: '' }]; // from the ASK, parked on its page
  it('E1: a parked hard field clears from its real page\'s note, in the site\'s format, in the seeker\'s own words', () => {
    expect(trackPlaceholders(parked, [{ label: 'Phone number', value: '+20 100 123 4567', source: 'answer' }], 'Contact', phone('+20 100 123 4567'))).toEqual([]);
    expect(trackPlaceholders(parked, [{ label: 'Phone number', value: '1001234567', source: 'answer' }], 'Contact', phone('+20 100 123 4567'))).toEqual([]);
    expect(trackPlaceholders(parked, [{ label: 'Phone number', value: '+20 100 123 4567', source: 'answer' }], 'Contact', phone(''))).toEqual([]);
    const yes = [{ step: 'Screening', label: 'Willing to relocate?', value: 'No' }];
    const asked = [{ id: 'r', label: 'Relocate?', type: 'boolean' as const, fields: ['Willing to relocate?'], answer: 'Yes' }];
    expect(trackPlaceholders(yes, [{ label: 'Willing to relocate?', value: 'Yes, I do', source: 'answer' }], 'Screening', asked)).toEqual([]);
    expect(trackPlaceholders(parked, [{ label: 'Phone number', value: '+20 100 999 0000', source: 'answer' }], 'Contact', phone('+20 100 123 4567'))).toEqual(parked);
  });
  it('E2: a value its source does not hold, or "answer" with no answer, keeps the lock', () => {
    const ph = [{ step: 'Screening', label: 'Years of experience', value: '0' }];
    expect(trackPlaceholders(ph, [{ label: 'Years of experience', value: '99', source: 'cv' }], 'Screening', [], () => false)).toEqual(ph);
    expect(trackPlaceholders(ph, [{ label: 'Years of experience', value: '9', source: 'answer' }], 'Screening', [])).toEqual(ph);
  });
  it('E3: a phone typed in the site\'s format is the CV\'s phone, not a dummy', () => {
    expect(suspectFills([{ ref: 'ref_1', label: 'Phone', value: '1001234567' }], [{ label: 'Phone number', value: '+20 100 123 4567', source: 'cv' }])).toEqual([]);
    expect(suspectFills([{ ref: 'ref_1', label: 'Phone', value: '1001234567' }], [], (v) => looseSame(v, '+20 100 123 4567', true))).toEqual([]);
    expect(looseSame('10 years', '2010')).toBe(false);
  });
  it('E4: field names only', () => {
    for (const l of ['Certifications', 'Mobile development experience', 'Signature project', 'Design of consent flows']) expect([l, hardPlaceholder(l)]).toEqual([l, false]);
    for (const l of ['Phone number', 'E-mail', 'Applicant signature', 'I agree and consent to the declaration']) expect([l, hardPlaceholder(l)]).toEqual([l, true]);
  });
});

describe('placeholders, review 3', () => {
  it('R1: Yes/No only matches a bare Yes/No and its plain restatement; a choice needs its exact option', () => {
    expect(looseSame('Yes, with sponsorship', 'Yes, without sponsorship')).toBe(false);
    expect(looseSame('Yes, now', 'Yes, in the future')).toBe(false);
    expect(looseSame('No', 'No, but I will need it later')).toBe(false);
    expect(looseSame('Yes', 'Yes, I do')).toBe(true);
    expect(looseSame('No, I am not', 'no')).toBe(true);
    const visa = [{ step: 'Screening', label: 'Do you need visa sponsorship?', value: 'No' }];
    const asked = [{ id: 'v', label: 'Visa?', type: 'text' as const, fields: ['Do you need visa sponsorship?'], answer: 'Yes, with sponsorship' }];
    expect(trackPlaceholders(visa, [{ label: 'Do you need visa sponsorship?', value: 'Yes, without sponsorship', source: 'answer' }], 'Screening', asked)).toEqual(visa);
    const pick = [{ step: 'Screening', label: 'Relocate?', value: 'No' }];
    const choice = [{ id: 'r', label: 'Relocate?', type: 'choice' as const, options: ['Yes', 'No'], fields: ['Relocate?'], answer: 'Yes' }];
    expect(trackPlaceholders(pick, [{ label: 'Relocate?', value: 'Yes, I do', source: 'answer' }], 'Screening', choice)).toEqual(pick);
    expect(trackPlaceholders(pick, [{ label: 'Relocate?', value: 'Yes', source: 'answer' }], 'Screening', choice)).toEqual([]);
  });
  it('R2: digits compare loosely only for a phone, by its national number; a salary compares exactly', () => {
    expect(looseSame('500000', '1500000')).toBe(false);
    expect(looseSame('500000', '1500000', true)).toBe(false);
    expect(looseSame('01001234567', '+20 100 123 4567', true)).toBe(true);
    const pay = [{ step: 'Screening', label: 'Expected salary', value: '0' }];
    const asked = [{ id: 'p', label: 'Salary?', type: 'text' as const, fields: ['Expected salary'], answer: '500000' }];
    expect(trackPlaceholders(pay, [{ label: 'Expected salary', value: '1500000', source: 'answer' }], 'Screening', asked)).toEqual(pay);
  });
  it('R5: "Mobile" alone is a phone field', () => {
    for (const l of ['Mobile', 'Mobile *', 'Cell', 'Mobile phone *', 'Cell number']) expect([l, hardPlaceholder(l)]).toEqual([l, true]);
    expect(hardPlaceholder('Mobile app experience')).toBe(false);
  });
});

describe('placeholders, review 4: the answer as the site rewrote it', () => {
  const clears = (label: string, answer: string, shown: string, type: 'text' | 'multi' = 'text') =>
    trackPlaceholders([{ step: 'S', label, value: 'Pending' }], [{ label, value: shown, source: 'answer' }], 'S', [{ id: 'q', label, type, fields: [label], answer }]).length === 0;
  it('U2: a date, a number without its unit, picks in another order, a link without https://www clear', () => {
    expect(clears('Start date', '2027-01-15', '15/01/2027')).toBe(true);
    expect(clears('Expected salary', '25000 EGP', '25000')).toBe(true);
    expect(clears('Notice period', '30 days', '30')).toBe(true);
    expect(clears('Languages', 'A, B', 'B, A', 'multi')).toBe(true);
    expect(clears('LinkedIn', 'linkedin.com/in/x', 'https://www.linkedin.com/in/x/')).toBe(true);
    expect(reformatted('500000', '1500000')).toBe(false);
    expect(clears('Notice period', '1 month', '30')).toBe(false); // a unit change: not the same
  });
  it('U2: still locked after an answer, the seeker confirms the form\'s value instead of the same question again', () => {
    const asked = [{ id: 'notice', label: 'What is your notice period?', type: 'text' as const, fields: ['Notice period'], answer: '1 month' }];
    const [q] = placeholderQuestions(['Notice period'], asked, [{ label: 'Notice period', value: '30', source: 'answer' }]);
    expect(q).toMatchObject({ id: 'notice', suggested: '30', fields: ['Notice period'] });
    expect(q.label).toContain('The form shows "30" for "Notice period" (you answered "1 month")');
  });
});

describe('review 5: a date whose day and month could swap', () => {
  it('Y2: 01/02/2027 for the answer 2027-02-01 is not taken as the same date: the review holds with "check this date"', () => {
    const c = ctx({ answers: [{ key: 'Start date', value: '2027-02-01' }] });
    const r = buildReview([{ label: 'Start date', value: '01/02/2027', source: 'answer' }], c);
    expect(r).toMatchObject({ hold: true, holdReason: 'date', fields: [{ status: 'unverified', evidence: expect.stringContaining('Check this date') }] });
    expect(buildReview([{ label: 'Start date', value: '15/01/2027', source: 'answer' }], ctx({ answers: [{ key: 'Start date', value: '2027-01-15' }] }))).toMatchObject({ hold: false, fields: [{ status: 'ok' }] });
  });
});

describe('review 6: CV dates are not held', () => {
  it('Z1: a CV date written as in the CV passes with no note; one rewritten gets the note but no hold; an answer still holds', () => {
    const c = ctx({ cv: 'Initech, 01/02/2020 - 05/06/2023', answers: [] });
    expect(buildReview([{ label: 'Employment start date', value: '01/02/2020', source: 'cv' }], c)).toMatchObject({ hold: false, fields: [{ status: 'ok' }] });
    expect(buildReview([{ label: 'Employment start date', value: '01/02/2020', source: 'cv' }], c).fields[0].evidence).toBeUndefined();
    const iso = ctx({ cv: 'Initech, 2020-02-01 to 2023-06-05', answers: [] });
    expect(buildReview([{ label: 'Employment start date', value: '01/02/2020', source: 'cv' }], iso)).toMatchObject({ hold: false, fields: [{ evidence: expect.stringContaining('Check this date') }] });
  });
});
