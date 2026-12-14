import { z } from 'zod';
import { webUrl } from './preferences.schema';

// Profile → About you (design board 4c). Name and phone are the account's (PATCH /auth/me); the rest is
// here: the headline, where they live, their links, the email employers see and WhatsApp. Each goes
// where search, apply and the extension already read it.

export const aboutSchema = z.object({
  headline: z.string().trim().max(160),
  // "Cairo, Egypt": the last part is the country.
  city: z.string().trim().max(160),
  linkedin: z.string().trim().max(300),
  website: z.string().trim().max(300),
  contact_email: z.union([
    z.literal(''),
    z
      .string()
      .trim()
      .toLowerCase()
      .email('Enter a valid email employers can write to'),
  ]),
  whatsapp: z.string().trim().max(40),
});
export type AboutInput = z.infer<typeof aboutSchema>;

export class AboutError extends Error {}

type Location = { city?: string; country?: string } | null;

export const placeLine = (l: Location) =>
  [l?.city, l?.country].filter(Boolean).join(', ');

// "Cairo, Egypt" -> { city: Cairo, country: Egypt }. One part only: the city, keeping the country
// saved before (or, when it names the saved country, the country alone).
export function parsePlace(raw: string, current: Location) {
  const parts = raw
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (!parts.length) return null;
  if (parts.length === 1) {
    const one = parts[0];
    if (current?.country && one.toLowerCase() === current.country.toLowerCase())
      return { city: '', country: current.country };
    return { city: one, country: current?.country ?? '' };
  }
  return {
    city: parts.slice(0, -1).join(', '),
    country: parts[parts.length - 1],
  };
}

const link = (v: string, what: string) => {
  const r = webUrl.safeParse(v);
  if (!r.success)
    throw new AboutError(
      `${what}: enter a web link, like https://linkedin.com/in/you`,
    );
  return r.data;
};
// Shown as typed: "linkedin.com/in/raefsamir", not "https://www.linkedin.com/in/raefsamir/".
export const showLink = (u: string | null | undefined) =>
  (u ?? '')
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/\/$/, '');

export function writeAbout(input: AboutInput, current: Location) {
  return {
    seeker: {
      headline: input.headline || null,
      contact_email: input.contact_email || null,
      location: parsePlace(input.city, current),
    },
    prefs: {
      linkedin_url: link(input.linkedin, 'LinkedIn'),
      portfolio_url: link(input.website, 'Portfolio or website'),
    },
    whatsapp: input.whatsapp || null,
  };
}
