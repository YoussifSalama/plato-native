import {
  employmentTypes,
  experienceBands,
  indexFilter,
  roleWordPattern,
  titlePattern,
} from './local-index.adapter';

describe('titlePattern', () => {
  it('matches spacing/hyphen variants of the stem', () => {
    const re = new RegExp(titlePattern('Full Stack Developer'), 'i');
    expect(re.test('Senior Full-Stack Engineer')).toBe(true);
    expect(re.test('Fullstack Developer (React)')).toBe(true);
    expect(re.test('Backend Engineer')).toBe(false);
  });

  it('short words (HR, IT, UI/UX) match whole words only, next to punctuation and in any script', () => {
    const re = (t: string) => new RegExp(titlePattern(t), 'iu');
    expect(re('HR').test('Chrome Extension Engineer')).toBe(false);
    expect(re('HR').test('Three Rivers Analyst')).toBe(false);
    expect(re('HR').test('Associate ($150-175/hr)')).toBe(false);
    for (const t of ['HR/Admin Officer', 'Specialist (HR)', 'HR-Generalist'])
      expect(re('HR').test(t)).toBe(true);
    expect(re('IT Support').test('Italian Support')).toBe(false);
    expect(re('IT Support').test('IT-Support Techniker')).toBe(true);
    expect(re('UI/UX Designer').test('Senior UI-UX Designer')).toBe(true);
    expect(re('محاسب').test('المحاسب العام')).toBe(true);
  });

  it('keeps single-word titles intact', () => {
    expect(
      new RegExp(titlePattern('Backend Engineer'), 'i').test(
        'Backend Developer',
      ),
    ).toBe(true);
  });
});

describe('roleWordPattern: the title role word must be in the job title', () => {
  const ok = (t: string, job: string) => {
    const p = roleWordPattern(t);
    return !p || new RegExp(p, 'iu').test(job);
  };
  it('"Product Designer" no longer finds Product Managers; builders are one family', () => {
    expect(ok('Product Designer', 'Senior Product Designer')).toBe(true);
    expect(ok('Product Designer', 'Product Manager')).toBe(false);
    expect(ok('Software Engineer', 'Software Developer')).toBe(true);
    expect(ok('Frontend Developer', 'Front-end Engineer')).toBe(true);
    expect(ok('Data Analyst', 'Data Engineer')).toBe(false);
  });
  it('a role takes its close variants; designer, manager and analyst stay apart', () => {
    expect(
      ok('Customer Service Representative', 'Customer Service Agent'),
    ).toBe(true);
    expect(ok('Customer Service Agent', 'Customer Service Rep - WFH')).toBe(
      true,
    );
    expect(ok('Sales Representative', 'Sales Reporting Lead')).toBe(false);
    expect(ok('HR Specialist', 'HR Officer')).toBe(true);
    expect(ok('Marketing Specialist', 'Marketing Executive')).toBe(true);
    expect(ok('Product Designer', 'Product Manager')).toBe(false);
    expect(ok('Data Analyst', 'Data Specialist')).toBe(false);
  });
  it('titles with no role word keep the stem rule alone', () => {
    expect(roleWordPattern('Sales')).toBeNull();
    expect(roleWordPattern('Accountant')).toBeNull();
    expect(roleWordPattern('محاسب')).toBeNull();
  });
  it('indexFilter asks for both the stem and the role word', () => {
    const f = JSON.stringify(
      indexFilter({
        titles: ['Product Designer', 'Sales'],
        locations: [],
        remoteTypes: ['any'],
        willingToRelocate: true,
      }),
    );
    expect(f).toContain(
      JSON.stringify({
        $and: [
          { title: { $regex: 'Product', $options: 'i' } },
          {
            title: {
              $regex: roleWordPattern('Product Designer'),
              $options: 'i',
            },
          },
        ],
      }),
    );
    expect(f).toContain('{"title":{"$regex":"Sales","$options":"i"}}');
  });
});

describe('indexFilter: the job index (2026-12-14)', () => {
  const base = {
    titles: ['Software Engineer'],
    locations: ['Cairo, Egypt'],
    countries: ['EG'],
    remoteTypes: ['onsite' as const],
    willingToRelocate: false,
  };
  const text = (f: unknown) => JSON.stringify(f);

  it('reads open index rows of any age, Fantastic rows included', () => {
    const f = indexFilter(base);
    expect(f.feed).toEqual({ $in: ['ATS', 'JB'] });
    expect(f.expired_at).toBeNull();
    expect(text(f)).not.toContain('updated_at');
    expect(text(f)).not.toContain('FANTASTIC_JOBS');
  });

  it('on-site in Egypt: country_codes and the arrangement, no remote branch', () => {
    const t = text(indexFilter(base));
    expect(t).toContain('"country_codes":{"$in":["EG"]}');
    expect(t).toContain('"work_arrangement":{"$in":["On-site"]}');
    expect(t).not.toContain('Remote Solely');
  });

  it('remote: Remote OK / Remote Solely, open to Egypt or to anyone', () => {
    const t = text(
      indexFilter({ ...base, remoteTypes: ['remote'], homeCountry: 'EG' }),
    );
    expect(t).toContain('Remote OK');
    expect(t).toContain('remote_locations');
    expect(t).toContain('location_requirements');
    expect(t).toContain('Egypt');
    expect(t).toContain('مصر');
    expect(t).not.toContain('On-site');
  });

  it('any work setup and no place: no place rule at all', () => {
    const t = text(
      indexFilter({
        ...base,
        countries: [],
        locations: [],
        remoteTypes: ['any'],
      }),
    );
    expect(t).not.toContain('country_codes');
    expect(t).not.toContain('work_arrangement');
  });

  it('job types, levels and words left out become query rules', () => {
    const t = text(
      indexFilter({
        ...base,
        jobTypes: ['full_time', 'contract'],
        seniorityLevels: ['senior'],
        excludeKeywords: ['sales'],
        excludeCompanies: ['Acme'],
      }),
    );
    expect(t).toContain(
      '"employment_types":{"$in":["FULL_TIME","CONTRACTOR","TEMPORARY"]}',
    );
    expect(t).toContain('"experience_level":{"$in":["5-10","10+"]}');
    expect(t).toContain('$nor');
    expect(t).toContain('sales');
    expect(t).toContain('acme');
  });

  it('New search level wins over saved levels; every level or kind = no rule', () => {
    expect(
      experienceBands({ level: 'entry', seniorityLevels: ['senior'] }),
    ).toEqual(['0-2', '2-5']);
    expect(
      experienceBands({ seniorityLevels: ['entry', 'senior'] }),
    ).toBeNull();
    expect(employmentTypes([])).toBeNull();
    expect(
      employmentTypes([
        'full_time',
        'part_time',
        'contract',
        'internship',
        'temporary',
        'volunteer',
      ]),
    ).toBeNull();
  });

  it('visa needed: on-site abroad only when the posting sponsors', () => {
    const t = text(
      indexFilter({
        ...base,
        countries: ['EG', 'AE'],
        homeCountry: 'EG',
        visaSponsorshipRequired: true,
      }),
    );
    expect(t).toContain('"country_codes":{"$in":["EG"]}');
    expect(t).toContain(
      '"country_codes":{"$in":["AE"]},"visa_sponsorship":true',
    );
  });

  it('skills pass: a key skill equal to the stem, title hits left to the first pass', () => {
    const t = text(indexFilter(base, 'skills'));
    expect(t).toContain('"key_skills":{"$regex":"^(Software)$"');
    expect(t).toContain('$nor');
  });
});
