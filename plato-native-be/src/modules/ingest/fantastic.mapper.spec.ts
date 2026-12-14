import { Prisma } from '@prisma/client';
import { htmlToText, mapFantasticJob } from './fantastic.mapper';
import { FantasticAtsJob, FantasticJbJob } from './fantastic.types';
import atsOnsite from './fixtures/ats-onsite.json';
import atsRemote from './fixtures/ats-remote-no-location.json';
import jbLinkedin from './fixtures/jb-linkedin.json';

// Real rows from Fantastic's public sample files (13 Dec 2026), minus the beta classification_* fields.
const ats = atsOnsite as unknown as FantasticAtsJob;
const remote = atsRemote as unknown as FantasticAtsJob;
const jb = jbLinkedin as unknown as FantasticJbJob;

describe('mapFantasticJob', () => {
  it('maps an ATS job with organization details', () => {
    const job = mapFantasticJob(ats, 'ATS')!;
    // The same payload must fit the update side of an upsert.
    const asUpdate: Prisma.JobUncheckedUpdateInput = job;
    expect(asUpdate).toBe(job);

    expect(job).toMatchObject({
      source: 'FANTASTIC_JOBS',
      external_id: '2516091385',
      feed: 'ATS',
      ats_source: 'greenhouse',
      company: 'OOS Management Corp.',
      url: 'https://job-boards.greenhouse.io/oosmanagementcorp/jobs/4549476009',
      apply_url:
        'https://job-boards.greenhouse.io/oosmanagementcorp/jobs/4549476009',
      easy_apply: false,
      location: 'Salt Lake City, Utah, United States',
      country_codes: ['US'],
      cities: ['Salt Lake City'],
      remote_type: 'ONSITE',
      work_arrangement: 'On-site',
      remote_locations: [],
      experience_level: '0-2',
      employment_types: ['FULL_TIME', 'PART_TIME'],
      job_type: 'FULL_TIME',
      // discovery's rule: the title ("Part-Time or Full-Time") is read with the type.
      employment: 'part_time',
      visa_sponsorship: false,
      job_language: 'English',
      taxonomies: ['Healthcare', 'Social Services', 'Education'],
      education: ['high school'],
      salary_min: 22,
      salary_max: 25,
      salary_currency: 'USD',
      salary_unit: 'HOUR',
      org_slug: 'lbaps',
      org_industry: 'Mental Health Care',
      org_size: '201-500 employees',
      org_headcount: 43,
      org_domain: 'lbaps.com',
      seniority: null,
      source_modified_at: null,
    });
    expect(job.org_logo).toMatch(/^https:\/\//);
    expect((job.key_skills as string[]).length).toBeGreaterThan(0);
    expect(job.dedupe_key).toMatch(/^oosmanagement\|.+\|US$/);
    // Their timestamps carry no zone: read as UTC, whatever the server's zone.
    expect((job.posted_at as Date).toISOString()).toBe(
      '2026-12-12T12:26:17.000Z',
    );
    expect((job.source_created_at as Date).toISOString()).toBe(
      '2026-12-12T12:34:48.460Z',
    );
  });

  it('a placeholder "Company" gets a name from the employer domain', () => {
    const job = mapFantasticJob(
      { ...ats, organization: 'Company', domain_derived: 'future-group.com' },
      'ATS',
    )!;
    expect(job.company).toBe('Future Group');
    expect(job.org_domain).toBe('future-group.com');
  });

  it('keeps the HTML, and stores plain text with one line per block', () => {
    const job = mapFantasticJob(ats, 'ATS')!;
    expect(job.description_html).toBe(ats.description_html);
    const lines = (job.description as string).split('\n');
    expect(lines[0]).toBe('Behavior Technician (RBT / BT) with ABA Achievers');
    expect(lines).toContain('- Pay $22-$25/hr, W-2');
    expect(lines).toContain('- Cases close to home');
    expect(job.description).not.toMatch(/<[a-z/]/i);
  });

  it('never stores the description inside raw', () => {
    for (const job of [
      mapFantasticJob(ats, 'ATS')!,
      mapFantasticJob(jb, 'JB')!,
    ]) {
      const raw = job.raw as Record<string, unknown>;
      expect(raw.description_html).toBeUndefined();
      expect(raw.description_text).toBeUndefined();
      expect(raw.id).toBeDefined();
      expect(raw.ai_keywords).toBeDefined();
    }
    // The fixture itself is left alone.
    expect(ats.description_html).toBeTruthy();
  });

  it('maps a remote ATS job with no location', () => {
    const job = mapFantasticJob(remote, 'ATS')!;
    expect(job).toMatchObject({
      location: null,
      country_codes: [],
      cities: [],
      remote_type: 'REMOTE',
      work_arrangement: 'Remote Solely',
      remote_locations: ['United States'],
      location_requirements: [],
      salary_min: null,
      salary_max: null,
      salary_currency: null,
      salary_unit: null,
      education: [],
      company_url: 'http://www.cofertility.com',
    });
    expect(job.dedupe_key).toMatch(/\|remote$/);
    // &nbsp; and friends are decoded, tags are gone.
    expect(job.description).not.toMatch(/&nbsp;|&amp;|<span|<li/);
  });

  it('maps a LinkedIn job', () => {
    const job = mapFantasticJob(jb, 'JB')!;
    expect(job).toMatchObject({
      source: 'LINKEDIN',
      external_id: '2516679349',
      feed: 'JB',
      ats_source: 'linkedin',
      title: 'MarTech Program Manager',
      company: 'BayOne Solutions',
      company_url: 'https://www.linkedin.com/company/bayone-solutions',
      url: 'https://www.linkedin.com/jobs/view/martech-program-manager-at-bayone-solutions-4500599341',
      apply_url: null,
      easy_apply: true,
      location: 'California, United States',
      country_codes: ['US'],
      cities: [],
      remote_type: 'REMOTE',
      work_arrangement: 'Remote OK',
      location_requirements: ['California, United States'],
      seniority: 'Mid-Senior level',
      employment_types: ['CONTRACTOR'],
      employment: 'contract',
      org_domain: 'bayone.com',
      source_modified_at: null,
    });
    expect(job.org_logo).toContain('media.licdn.com');
    // The sample file has text only; with description_format=html the HTML wins.
    expect(job.description_html).toBeNull();
    expect(job.description).toBe((jb.description_text as string).trim());
    const withHtml = mapFantasticJob(
      {
        ...jb,
        description_text: null,
        description_html: '<p>Hi&nbsp;there</p>',
      },
      'JB',
    )!;
    expect(withHtml.description).toBe('Hi there');
  });

  it('reads schema.org objects in list fields (seen live, 14 Dec 2026)', () => {
    const row = {
      id: 8,
      title: 'Engineer',
      url: 'https://x.test/j/8',
      location_requirements: [
        { '@type': 'Country', name: ['Albania', 'Algeria'] },
        'Egypt',
      ],
    } as unknown as FantasticAtsJob;
    expect(mapFantasticJob(row, 'ATS')?.location_requirements).toEqual([
      'Albania',
      'Algeria',
      'Egypt',
    ]);
  });

  it('tolerates a bare row and rejects unusable ones', () => {
    const bare = {
      id: 7,
      title: 'Engineer',
      url: 'https://x.test/j/7',
      source: 'workable',
      source_type: 'ats',
      date_created: 'not a date',
    } as FantasticAtsJob;
    expect(mapFantasticJob(bare, 'ATS')).toMatchObject({
      external_id: '7',
      company: 'Unknown',
      description: null,
      description_html: null,
      location: null,
      country_codes: [],
      remote_type: 'UNKNOWN',
      work_arrangement: null,
      visa_sponsorship: null,
      org_headcount: null,
      posted_at: null,
      source_created_at: null,
      profession: 'engineering',
    });
    expect(mapFantasticJob({ ...bare, id: 0 }, 'ATS')).toBeNull();
    expect(mapFantasticJob({ ...bare, title: ' ' }, 'ATS')).toBeNull();
    expect(mapFantasticJob({ ...bare, url: '' }, 'ATS')).toBeNull();
  });
});

describe('htmlToText', () => {
  it('breaks lines on blocks and list items and decodes entities', () => {
    expect(
      htmlToText(
        '<div><h3>About&nbsp;us</h3>\n<p>R&amp;D &mdash; it&#39;s <b>fun</b><br/>really &lt;3 &#x41;</p><ul>\n<li><span>One</span></li><li>Two</li></ul><script>x()</script></div>',
      ),
    ).toBe("About us\nR&D — it's fun\nreally <3 A\n- One\n- Two");
  });
});
