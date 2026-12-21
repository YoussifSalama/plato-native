// What kind of job is this? Every posting gets a profession and an employment type.
// Rules over the title (and the board's own type text); no model.

export type Profession =
  | 'engineering'
  | 'data'
  | 'design'
  | 'product'
  | 'marketing'
  | 'sales'
  | 'finance'
  | 'hr'
  | 'operations'
  | 'customer-support'
  | 'legal'
  | 'healthcare'
  | 'education'
  | 'management'
  | 'other';

const PROFESSION: [Profession, RegExp][] = [
  [
    'data',
    /\b(data (analyst|engineer|scientist)|machine learning|\bml\b|\bai\b|business intelligence|\bbi\b|analytics|statistician)\b/i,
  ],
  [
    'engineering',
    /\b(engineer|developer|programmer|software|devops|\bsre\b|architect|full[\s-]?stack|front[\s-]?end|back[\s-]?end|qa\b|tester|cyber|security (analyst|engineer)|sysadmin|it support)\b/i,
  ],
  [
    'design',
    /\b(designer|ux|ui\b|graphic|illustrator|creative director|art director|animator)\b/i,
  ],
  [
    'product',
    /\b(product (manager|owner|lead)|scrum master|project manager|program manager)\b/i,
  ],
  [
    'marketing',
    /\b(marketing|seo|content (writer|strategist|manager)|copywriter|social media|brand|growth|community manager|pr\b|communications)\b/i,
  ],
  [
    'sales',
    /\b(sales|account (executive|manager)|business development|\bbdr\b|\bsdr\b|customer success|partnerships?)\b/i,
  ],
  [
    'finance',
    /\b(accountant|accounting|finance|financial|auditor|controller|bookkeeper|treasury|tax|payroll|investment|banker|actuary)\b/i,
  ],
  [
    'hr',
    /\b(recruit(er|ment)|talent|human resources|\bhr\b|people (partner|operations))\b/i,
  ],
  [
    'customer-support',
    /\b(customer (support|service|care|experience)|support (agent|specialist|engineer)|help ?desk|call cent(er|re))\b/i,
  ],
  ['legal', /\b(lawyer|attorney|legal|paralegal|counsel|compliance)\b/i],
  [
    'healthcare',
    /\b(doctor|physician|nurse|pharmacist|dentist|clinical|medical|therapist)\b/i,
  ],
  [
    'education',
    /\b(teacher|lecturer|professor|tutor|instructor|trainer|curriculum)\b/i,
  ],
  [
    'operations',
    /\b(operations|logistics|supply chain|procurement|office manager|administrator|coordinator|executive assistant)\b/i,
  ],
  [
    'management',
    /\b(director|head of|vp\b|vice president|chief|general manager|manager)\b/i,
  ],
];

export function professionOf(title: string): Profession {
  return PROFESSION.find(([, re]) => re.test(title))?.[0] ?? 'other';
}

export type EmploymentType =
  | 'full_time'
  | 'part_time'
  | 'contract'
  | 'freelance'
  | 'internship'
  | 'graduate'
  | 'temporary';

// The board's own type text first, then the title.
export function employmentOf(
  title: string,
  jobType?: string | null,
): EmploymentType | null {
  const t = `${jobType ?? ''} ${title}`.toLowerCase();
  if (/intern(ship)?\b|trainee|apprentice/.test(t)) return 'internship';
  if (/graduate|new grad|entry[\s-]?level program|early careers?/.test(t))
    return 'graduate';
  if (/freelance|gig\b/.test(t)) return 'freelance';
  if (/part[\s_-]?time/.test(t)) return 'part_time';
  if (/temporary|temp\b|seasonal/.test(t)) return 'temporary';
  if (/contract|contractor|fixed[\s-]?term/.test(t)) return 'contract';
  if (/full[\s_-]?time|permanent/.test(t)) return 'full_time';
  return null;
}
