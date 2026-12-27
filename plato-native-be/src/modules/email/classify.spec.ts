import { classify, meetingUrl } from './classify';

const cases: [string, string, string][] = [
  [
    'received',
    'Thank you for applying to Acme',
    'We received your application for Nurse. If selected, we will invite you to an interview.',
  ],
  [
    'received',
    'Application received',
    'Our team will review it and schedule an interview with suitable candidates.',
  ],
  [
    'received',
    'شكراً لتقديمك',
    'تم استلام طلبك. في حال اختيارك سوف ندعوك لإجراء مقابلة.',
  ],
  [
    'rejection',
    'Your application',
    'Thank you for taking the time to interview with us. Unfortunately, we will not be moving forward.',
  ],
  [
    'rejection',
    'Update on your application',
    'Thank you for applying. We have decided to move forward with other candidates.',
  ],
  [
    'rejection',
    'بخصوص طلبك',
    'نشكرك على اهتمامك. نأسف لإبلاغك أنه لم يتم اختيارك للوظيفة.',
  ],
  [
    'interview',
    'Next steps',
    'Hi Mona,\nWe would like to invite you to an interview on Tuesday, please let us know if it works.',
  ],
  ['interview', 'Interview invitation: Accountant', 'Pick a time below.'],
  [
    'interview',
    'Chat',
    'Unfortunately our manager is not available on Monday, so we need to reschedule your interview.',
  ],
  ['interview', 'دعوة لمقابلة عمل', 'يسعدنا دعوتك لإجراء مقابلة يوم الأحد.'],
  [
    'offer',
    'Your offer',
    'We are pleased to offer you the position of Site Engineer.',
  ],
  ['offer', 'عرض عمل', 'مرفق عرض العمل.'],
  ['follow_up', 'Your application', 'Could you send us your updated CV?'],
  ['follow_up', 'Interview', 'Your interview has been cancelled.'],
  [
    'follow_up',
    'Re: question',
    'Please send your certificate.\n\nOn Mon, 1 Dec 2026 HR wrote:\n> We invite you to an interview',
  ],
];

describe('what an employer email says', () => {
  it.each(cases)('%s: %s', (kind, subject, body) => {
    expect(classify(subject, body)).toBe(kind);
  });

  it('finds a real https meeting link only', () => {
    expect(
      meetingUrl([
        'http://zoom.us/j/1',
        'https://zoom.us.evil.com/j/1',
        'https://acme.com/x',
        'https://us02web.zoom.us/j/123',
      ]),
    ).toBe('https://us02web.zoom.us/j/123');
    expect(meetingUrl(['https://acme.com'])).toBeNull();
  });
});
