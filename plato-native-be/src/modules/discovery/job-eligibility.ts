import { excludesCountry, regionRestrictions } from '../apply/eligibility';
import { countryName, countryPattern, resolveCountry } from './countries';

// What the job card says about whether THIS seeker can take the job.
export interface JobEligibility {
  // open: stated region includes you. restricted: stated region leaves you out.
  // relocation: on-site in another country. unknown: nothing stated.
  status: 'open' | 'restricted' | 'relocation' | 'unknown';
  note: string;
}

interface JobText {
  title: string;
  description: string | null;
  location: string | null;
  remote_type: string;
  // Job-index rows: where the job is, and where a remote one hires from (empty = not stated).
  country_codes?: string[] | null;
  remote_locations?: string[] | null;
  location_requirements?: string[] | null;
}

const short = (places: string[]) =>
  places.slice(0, 2).join(' or ') + (places.length > 2 ? ' and more' : '');

// `countries`: lowercase names of where the seeker lives or can work.
export function jobEligibility(
  job: JobText,
  countries: string[],
): JobEligibility {
  // A job-index row states where a remote job hires from as fields: read them before the text.
  const stated = [
    ...(job.remote_locations ?? []),
    ...(job.location_requirements ?? []),
  ].filter(Boolean);
  const codes = countries
    .map((c) => resolveCountry(c))
    .filter((c): c is string => !!c);
  if (job.remote_type === 'REMOTE' && stated.length && codes.length) {
    const rx = new RegExp(countryPattern(codes), 'i');
    return stated.some((p) => rx.test(p))
      ? { status: 'open', note: `Open to applicants in ${short(stated)}` }
      : {
          status: 'restricted',
          note: `Only takes applicants based in ${short(stated)}`,
        };
  }
  const regions = regionRestrictions(`${job.title}\n${job.description ?? ''}`);
  if (regions.length) {
    const names = regions.map((r) => r.name).join(' or ');
    return excludesCountry(job, countries)
      ? {
          status: 'restricted',
          note: `Only takes applicants based in ${names}`,
        }
      : { status: 'open', note: `Open to applicants in ${names}` };
  }
  // An on-site or hybrid job in another country is not remote-eligible: say so. An index row lists every
  // country it is in; one the seeker can work in is enough.
  if (
    job.remote_type !== 'REMOTE' &&
    job.country_codes?.length &&
    codes.some((c) => job.country_codes!.includes(c))
  )
    return { status: 'unknown', note: 'No location restriction stated' };
  const where = job.country_codes?.length
    ? job.country_codes[0]
    : job.location
      ? resolveCountry(job.location)
      : null;
  if (
    where &&
    job.remote_type !== 'REMOTE' &&
    countries.length &&
    !countries.includes(countryName(where).toLowerCase())
  )
    return {
      status: 'relocation',
      note: `${job.remote_type === 'HYBRID' ? 'Hybrid' : 'On-site'} in ${countryName(where)}: you would need to relocate`,
    };
  return { status: 'unknown', note: 'No location restriction stated' };
}
