import {
  platformOff,
  platformsOff,
  setPlatformsOff,
} from '../discovery/platform-switches';
import { PLATFORMS } from './catalog';

afterEach(() => {
  setPlatformsOff(null);
});

it('lists the 8 free platforms a search can call', () => {
  expect(PLATFORMS).toHaveLength(8);
  expect(new Set(PLATFORMS.map((p) => p.key)).size).toBe(8);
});

it('switches: DISABLED_BOARDS until the table loads, then the table only', () => {
  process.env.DISABLED_BOARDS = 'REMOTIVE,LEVER:EG';
  setPlatformsOff(null); // not loaded
  expect(platformOff('REMOTIVE')).toBe(true);
  expect(platformOff('LEVER', 'EG')).toBe(true);
  expect(platformOff('LEVER', 'AE')).toBe(false);
  setPlatformsOff(['ASHBY']);
  expect([...platformsOff()]).toEqual(['ASHBY']);
  expect(platformOff('REMOTIVE')).toBe(false);
  delete process.env.DISABLED_BOARDS;
});
