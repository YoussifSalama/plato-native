// @nestjs/config and apify-client ship ESM only; these specs need neither.
jest.mock('../discovery/apify.service', () => ({ ApifyService: class {} }));
jest.mock('@nestjs/config', () => ({ ConfigService: class {} }));
jest.mock('apify-client', () => ({ ApifyClient: class {} }));

import {
  affordableResults,
  apifyPrice,
  dearestResult,
  runCeiling,
  setLivePlatforms,
} from '../credits/credit-prices';
import {
  platformOff,
  platformsOff,
  setPlatformsOff,
} from '../discovery/platform-switches';
import { PLATFORMS } from './catalog';
import { listPrice } from './platforms.service';

const ARC = 'parseforge~arc-dev-jobs-scraper';
const NODESK = 'parseforge~nodesk-remote-jobs-scraper';

afterEach(() => {
  setLivePlatforms({}, []);
  setPlatformsOff(null);
});

it('lists the 31 platforms a search can call: 23 on Apify, 8 free', () => {
  expect(PLATFORMS).toHaveLength(31);
  expect(PLATFORMS.filter((p) => p.actorId)).toHaveLength(23);
  expect(new Set(PLATFORMS.map((p) => p.key)).size).toBe(31);
});

it('switched-off platforms leave the estimate: Arc.dev and NoDesk off = career sites are the dearest', () => {
  expect(dearestResult()).toBeCloseTo(0.022917); // all on: Arc.dev
  setLivePlatforms({}, [ARC, NODESK]);
  expect(dearestResult()).toBe(0.012);
  expect(affordableResults(1000, 300)).toBe(79); // (1000 - 50) / 12 tokens
});

it('an approved price replaces the code price for charges and reservations', () => {
  setLivePlatforms(
    { [ARC]: { label: 'Arc.dev', perRun: 0.001, perResult: 0.01 } },
    [],
  );
  expect(apifyPrice(ARC)).toMatchObject({ perResult: 0.01 });
  expect(runCeiling(ARC, 10)).toBe(101); // (0.001 + 10 x 0.01) x 1000
});

it('switches: DISABLED_BOARDS until the table loads, then the table only', () => {
  process.env.DISABLED_BOARDS = 'DICE,GOOGLE_JOBS:EG';
  setPlatformsOff(null); // not loaded
  expect(platformOff('DICE')).toBe(true);
  expect(platformOff('GOOGLE_JOBS', 'EG')).toBe(true);
  expect(platformOff('GOOGLE_JOBS', 'AE')).toBe(false);
  setPlatformsOff(['BAYT']);
  expect([...platformsOff()]).toEqual(['BAYT']);
  expect(platformOff('DICE')).toBe(false);
  delete process.env.DISABLED_BOARDS;
});

it("reads an actor's list price for our tier: start events per run, the rest per job", () => {
  const infos = [
    {
      pricingPerEvent: {
        actorChargeEvents: {
          'apify-actor-start': { eventPriceUsd: 0.005 },
          'job-scraped': {
            eventTieredPricingUsd: {
              FREE: { tieredEventPriceUsd: 0.002 },
              BRONZE: { tieredEventPriceUsd: 0.00187 },
            },
          },
          'search-page': { eventPriceUsd: 0.0085 },
        },
      },
    },
  ];
  expect(listPrice(infos, 'BRONZE')).toEqual({
    perRun: 0.005,
    perResult: 0.00187,
    events: {
      'apify-actor-start': 0.005,
      'job-scraped': 0.00187,
      'search-page': 0.0085,
    },
  });
  expect(listPrice([], 'BRONZE')).toBeNull();
});
