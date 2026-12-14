import {
  companyDomain,
  companyMark,
  jobCompany,
  nameFromDomain,
  normalizeCompany,
} from './company';

it('one company, one name and key', () => {
  const variants = [
    'Microsoft',
    'Microsoft Corp.',
    'MICROSOFT CORPORATION',
    'microsoft, Inc.',
    'Microsoft (Remote)',
  ];
  for (const v of variants) expect(normalizeCompany(v).key).toBe('microsoft');
  expect(normalizeCompany('MICROSOFT CORPORATION').name).toBe('Microsoft');
  expect(normalizeCompany('Microsoft Corp.').name).toBe('Microsoft');
  // acronyms and brand words stay in the shown name, not in the key
  expect(normalizeCompany('IBM').name).toBe('IBM');
  expect(normalizeCompany('Acme Technologies LLC').name).toBe(
    'Acme Technologies',
  );
  expect(normalizeCompany('Acme Technologies LLC').key).toBe('acme');
  expect(normalizeCompany('Inc').name).toBe('Inc'); // never empties a name
  expect(normalizeCompany(null)).toEqual({ name: '', key: '' });
});

it('only an employer site gives a logo domain', () => {
  expect(companyDomain('https://www.microsoft.com/careers')).toBe(
    'microsoft.com',
  );
  expect(
    companyDomain('https://www.linkedin.com/company/microsoft'),
  ).toBeNull();
  expect(companyDomain('boards.greenhouse.io/acme')).toBeNull();
  expect(companyDomain('not a url')).toBeNull();
  expect(companyDomain(null)).toBeNull();
});

describe('companyMark: the employer logo a source gives, and its own website', () => {
  const { companyMark } =
    jest.requireActual<typeof import('./company')>('./company');
  it('LinkedIn: its CDN logo, and the website it lists when the link is LinkedIn', () => {
    expect(
      companyMark({
        company_url: 'https://www.linkedin.com/company/blackstoneeit',
        raw: {
          companyLogo:
            'https://media.licdn.com/dms/image/v2/x/company-logo_100_100/0?e=1&t=a',
          companyWebsite: 'http://www.blackstoneeit.com',
        },
      }),
    ).toEqual({
      logo: 'https://media.licdn.com/dms/image/v2/x/company-logo_100_100/0?e=1&t=a',
      domain: 'blackstoneeit.com',
    });
  });
  it('never an image from an unknown host, never http', () => {
    expect(
      companyMark({ raw: { companyLogo: 'https://evil.example/x.png' } }).logo,
    ).toBeNull();
    expect(
      companyMark({ raw: { companyLogo: 'http://media.licdn.com/x.png' } })
        .logo,
    ).toBeNull();
  });
  it('a board link is no website', () => {
    expect(
      companyMark({ company_url: 'https://jobs.lever.co/acme' }).domain,
    ).toBeNull();
  });
});

describe('the index placeholder "Company" gets a name from the domain', () => {
  it('nameFromDomain drops www, the TLD and country TLDs', () => {
    expect(nameFromDomain('wind.com')).toBe('Wind');
    expect(nameFromDomain('future-group.com')).toBe('Future Group');
    expect(nameFromDomain('www.wind.com.eg')).toBe('Wind');
    expect(nameFromDomain('https://careers.acme_labs.co.uk/jobs')).toBe(
      'Acme Labs',
    );
    expect(nameFromDomain('boards.greenhouse.io')).toBe('');
    expect(nameFromDomain(null)).toBe('');
  });
  it('jobCompany only replaces the placeholder, never an ATS host', () => {
    expect(
      jobCompany({ company: ' company ', org_domain: 'wind-is.com' }),
    ).toBe('Wind Is');
    expect(jobCompany({ company: 'Vodafone', org_domain: 'wind.com' })).toBe(
      'Vodafone',
    );
    expect(
      jobCompany({
        company: 'Company',
        org_domain: null,
        company_url: 'https://jobs.workable.com/company/x/jobs-at-company',
      }),
    ).toBe('Company');
  });
  it('companyMark gives the placeholder "Company" no logo or domain', () => {
    expect(
      companyMark({
        company: ' Company ',
        org_logo: 'https://x.io/wind.png',
        org_domain: 'wind-is.com',
      }),
    ).toEqual({ logo: null, domain: null });
  });
  it('jobCompany trusts the Workable company page over a wrong org_domain', () => {
    const w = (slug: string) =>
      `https://jobs.workable.com/company/4ip6/jobs-at-${slug}`;
    expect(
      jobCompany({
        company: 'Company',
        org_domain: 'shopzhivago.com',
        company_url: w('talent-360.me'),
      }),
    ).toBe('Talent 360');
    expect(
      jobCompany({
        company: 'Company',
        org_domain: 'shopzhivago.com',
        company_url: w('the-hr-game'),
      }),
    ).toBe('The HR Game');
    expect(
      jobCompany({
        company: 'Company',
        org_domain: 'shopzhivago.com',
        company_url: w('company'),
      }),
    ).toBe('Company');
  });
});
