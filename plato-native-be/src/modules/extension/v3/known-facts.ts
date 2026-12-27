import type { Candidate } from '../../apply/apply.types';
import {
  countryCodeOfName,
  countryName,
  countryNames,
} from '../../discovery/countries';
import {
  DEMONYM,
  dobFromFact,
  highestDegree,
} from '../../preferences/profile-answers';
import type { CvJson } from './cv-facts';
import { norm } from './review';

// The seeker's facts in the shapes forms ask for (owner 27 Dec: a Raya form asked the seeker for "Country", "Date of
// Birth Day" and "Degree", all saved in the profile). The profile keeps a date of birth as one day, the country inside
// "Location", a nationality as a country name and the degree as a level; a form wants Day / Month / Year drop-downs,
// "Country", "Egyptian", "Bachelor's Degree". These lines go into PROFILE next to the stored record (seeker-profile.ts),
// so the model has each fact in the shape a form wants. Only what the profile or the CV states; nothing is made up. Pure.

export interface KnownFact {
  key: string;
  value: string;
  forms: string[]; // other writings of the same value a form may show
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
// Calling codes of the countries Plato's seekers come from and apply to most; a phone with another code gets no country.
const DIAL: Record<string, string> = {
  EG: '20',
  SA: '966',
  AE: '971',
  JO: '962',
  KW: '965',
  QA: '974',
  BH: '973',
  OM: '968',
  LB: '961',
  SY: '963',
  PS: '970',
  IQ: '964',
  YE: '967',
  SD: '249',
  LY: '218',
  TN: '216',
  DZ: '213',
  MA: '212',
  TR: '90',
  IN: '91',
  PK: '92',
  GB: '44',
  US: '1',
  DE: '49',
  FR: '33',
};
// The same degree level in the words forms use for it.
export const LEVEL_WORDS: Record<string, string[]> = {
  'High school': [
    'High school',
    'Secondary school',
    'High school diploma',
    'Thanaweya Amma',
  ],
  "Bachelor's": [
    'Bachelor',
    "Bachelor's degree",
    'Bachelors',
    'Bachelor degree',
    'BSc',
    'BA',
    'BS',
    'BEng',
    'University degree',
    'University graduate',
    'Undergraduate degree',
    'Licence',
  ],
  "Master's": [
    'Master',
    "Master's degree",
    'Masters',
    'Master degree',
    'MSc',
    'MA',
    'MBA',
    'Postgraduate degree',
  ],
  PhD: ['PhD', 'Doctorate', 'Doctoral degree', 'DPhil'],
};
/** A degree written any way ("B.Sc. Computer Science", "Bachelor's Degree", "University graduate") → its level, or ''. */
export const levelOf = (degree: string) =>
  Object.keys(LEVEL_WORDS).find((l) =>
    LEVEL_WORDS[l].some((w) => norm(w) === norm(degree)),
  ) ||
  highestDegree([degree]) ||
  '';

const cap = (s: string) => s.replace(/(^|\s)\p{L}/gu, (x) => x.toUpperCase());
const demonymOf = (code: string) => {
  const d = Object.entries(DEMONYM).find(([, c]) => c === code)?.[0];
  return d ? cap(d) : '';
};
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const year = (v: unknown) => str(v).match(/\b(19|20)\d{2}\b/)?.[0] ?? '';

/** The phone's calling code and the number without it: "+20 100 123 4567" → EG, 20, 1001234567. */
export function phoneParts(
  phone: string,
  homeCode?: string,
): { code: string; dial: string; national: string } | null {
  const t = phone.trim();
  const digits = t.replace(/\D/g, '');
  if (digits.length < 7) return null;
  if (/^(\+|00)/.test(t)) {
    const all = digits.replace(/^00/, '');
    const hit = Object.entries(DIAL)
      .filter(([, d]) => all.startsWith(d))
      .sort((a, b) => b[1].length - a[1].length)[0];
    return hit
      ? {
          code: hit[0],
          dial: hit[1],
          national: all.slice(hit[1].length).replace(/^0+/, ''),
        }
      : null;
  }
  const dial = homeCode && DIAL[homeCode];
  return dial
    ? { code: homeCode, dial, national: digits.replace(/^0+/, '') }
    : null;
}

export interface Edu {
  degree?: string | null;
  field?: string | null;
  institution?: string | null;
  end?: string | null;
}

/** The seeker's form-ready facts, from the profile first and the CV after it. */
export function knownFacts(
  c: Candidate,
  cv?: CvJson | null,
  today = new Date(),
): KnownFact[] {
  const out: KnownFact[] = [];
  const add = (key: string, value: string, forms: string[] = []) => {
    if (value)
      out.push({ key, value, forms: [...new Set(forms.filter(Boolean))] });
  };
  const facts = c.facts ?? {};

  // Date of birth, and its parts for split Day / Month / Year fields
  const dob = dobFromFact(c.birthDate ?? facts.date_of_birth);
  if (dob) {
    const [y, m, d] = dob.split('-');
    const month = MONTHS[Number(m) - 1];
    const t = today.toISOString().slice(0, 10);
    const age =
      Number(t.slice(0, 4)) - Number(y) - (t.slice(5) < `${m}-${d}` ? 1 : 0);
    add(
      'Date of birth',
      `${dob} (${d}/${m}/${y} day first, ${m}/${d}/${y} month first, ${Number(d)} ${month} ${y}; age ${age})`,
      [
        dob,
        `${d}/${m}/${y}`,
        `${m}/${d}/${y}`,
        `${Number(d)} ${month} ${y}`,
        `${d}-${m}-${y}`,
      ],
    );
    add('Date of birth day', String(Number(d)), [d]);
    add('Date of birth month', `${month} (${m})`, [
      month,
      month.slice(0, 3),
      m,
      String(Number(m)),
    ]);
    add('Date of birth year', y);
  }

  // Where they live: the profile's location, else the CV's contact
  const contact = cv?.contact;
  const countryText = c.country || str(contact?.country);
  const home = countryText ? countryCodeOfName(countryText) : null;
  const country = home ? countryName(home) : countryText;
  if (country)
    add(
      'Country of residence',
      country,
      home ? [...countryNames(home), home] : [],
    );
  const places = (c.location ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
  add(
    'City',
    places.find(
      (p) => norm(p) !== norm(countryText) && countryCodeOfName(p) === null,
    ) || str(contact?.city),
  );
  add('Address', str(facts.address) || str(contact?.address_line));

  // Nationality: saved as country names ("Egypt, Saudi Arabia"); older saves and CVs say "Egyptian"
  const nats = str(facts.nationality)
    .split(/\s*[,;]\s*/)
    .filter(Boolean)
    .map((n) => {
      const code = countryCodeOfName(n) ?? DEMONYM[n.toLowerCase()] ?? null;
      return code
        ? { name: countryName(code), demonym: demonymOf(code), code }
        : { name: n, demonym: '', code: '' };
    });
  if (nats.length)
    add(
      'Nationality',
      nats
        .map((n) => (n.demonym ? `${n.name} (${n.demonym})` : n.name))
        .join(', '),
      nats.flatMap((n) => [
        n.name,
        n.demonym,
        ...(n.code ? [...countryNames(n.code), n.code] : []),
      ]),
    );

  // The phone's country code, for a code picker beside the number
  const phone = c.phone ? phoneParts(c.phone, home ?? undefined) : null;
  if (phone) {
    const name = countryName(phone.code);
    add('Phone country code', `+${phone.dial} (${name})`, [
      `+${phone.dial}`,
      phone.dial,
      `${name} (+${phone.dial})`,
      `${name} +${phone.dial}`,
      `+${phone.dial} ${name}`,
      name,
      phone.code,
      ...countryNames(phone.code),
    ]);
    add('Phone without country code', phone.national, [`0${phone.national}`]);
  }

  // Education: the level (the seeker's own pick, else the highest of the profile's and the CV's degrees) and its row
  const rows: Edu[] = [
    ...(c.educations ?? []),
    ...((cv?.education as Edu[] | undefined) ?? []).filter(
      (e) => !!e && typeof e === 'object',
    ),
  ];
  const saved = str(facts.highest_degree);
  const level =
    (LEVEL_WORDS[saved] ? saved : levelOf(saved)) ||
    highestDegree(rows.map((r) => str(r.degree)));
  const row = level
    ? rows.find((r) => levelOf(str(r.degree)) === level)
    : rows[0];
  if (level)
    add(
      'Highest degree',
      `${level} (the same level as: ${LEVEL_WORDS[level].join(', ')})`,
      [level, ...LEVEL_WORDS[level]],
    );
  if (row) {
    add('Degree title', str(row.degree));
    add('Field of study', str(row.field));
    add('University', str(row.institution));
  }
  add('Graduation year', year(facts.graduation) || year(row?.end));

  // The seeker's own picks in onboarding
  add('Gender', str(facts.gender));
  add('Marital status', str(facts.marital_status));
  add('Military status', str(facts.military_status));
  return out;
}
