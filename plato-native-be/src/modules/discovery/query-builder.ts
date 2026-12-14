import { onboardingOptions } from '../../common/onboarding-options';
import { DiscoveryQuery } from './adapters/types';
import { JobSeekerSnapshot } from './job-seeker-snapshot';
import { countriesOf, isCountryCode, resolveCountry } from './countries';

const LOCATION_LABELS = new Map(
  onboardingOptions.locations.map((o) => [o.value, o.label]),
);

// Onboarding's "Remote — X" pseudo-locations aren't real places to search
// by — they only ever mean "remote work_setup", which we already read
// separately from preferences.work_setup.
function isRemotePseudoLocation(value: string): boolean {
  return value.startsWith('remote_');
}

function resolveLocationLabel(value: string): string {
  return LOCATION_LABELS.get(value) ?? value;
}

export function buildDiscoveryQuery(
  snapshot: JobSeekerSnapshot,
): DiscoveryQuery {
  const titles = [
    ...new Set(snapshot.roles.map((r) => r.trim()).filter(Boolean)),
  ];

  const locations = [
    ...new Set(
      snapshot.preferredLocations
        .filter((l) => !isRemotePseudoLocation(l))
        .map(resolveLocationLabel),
    ),
  ];

  const remoteTypes = snapshot.workSetup.filter(
    (w): w is 'onsite' | 'hybrid' | 'remote' | 'any' =>
      ['onsite', 'hybrid', 'remote', 'any'].includes(w),
  );

  return {
    titles,
    locations,
    countries: countriesOf(
      locations,
      snapshot.preferredLocations.filter(isRemotePseudoLocation),
    ),
    remoteTypes,
    jobTypes: [...new Set(snapshot.jobTypes)],
    industries: [...new Set(snapshot.preferredIndustries)],
    yearsExperience: snapshot.yearsExperience,
    willingToRelocate: snapshot.willingToRelocate,
    visaSponsorshipRequired: snapshot.visaSponsorshipRequired,
    // "entry, mid" (the snapshot joins the saved levels) → ['entry', 'mid'].
    seniorityLevels: (snapshot.seniority ?? '')
      .split(',')
      .map((l) => l.trim().toLowerCase())
      .filter(Boolean),
    homeCountry: snapshot.residenceCountry,
    // Saved as codes or names ("EG", "Egypt").
    authorizedCountries: [
      ...new Set(
        (snapshot.workAuthorization ?? [])
          .map((w) =>
            w.trim().length === 2 && isCountryCode(w.trim())
              ? w.trim().toUpperCase()
              : resolveCountry(w),
          )
          .filter((c): c is string => !!c),
      ),
    ],
    ...(snapshot.avoidCompanies?.length && {
      excludeCompanies: snapshot.avoidCompanies,
    }),
    ...(snapshot.avoidWords?.length && {
      excludeKeywords: snapshot.avoidWords,
    }),
  };
}
