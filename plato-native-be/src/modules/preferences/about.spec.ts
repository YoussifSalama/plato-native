import { aboutSchema, parsePlace, showLink, writeAbout } from './about';

describe('Profile → About you', () => {
  it('reads "Cairo, Egypt" as city and country', () => {
    expect(parsePlace('Cairo, Egypt', null)).toEqual({
      city: 'Cairo',
      country: 'Egypt',
    });
    expect(parsePlace('New Cairo, Cairo, Egypt', null)).toEqual({
      city: 'New Cairo, Cairo',
      country: 'Egypt',
    });
  });

  it('keeps the saved country when only a city is typed', () => {
    expect(parsePlace('Giza', { city: 'Cairo', country: 'Egypt' })).toEqual({
      city: 'Giza',
      country: 'Egypt',
    });
    expect(parsePlace('Egypt', { city: 'Cairo', country: 'Egypt' })).toEqual({
      city: '',
      country: 'Egypt',
    });
    expect(parsePlace('  ', null)).toBeNull();
  });

  it('shows links as typed and saves them as web links', () => {
    expect(showLink('https://www.linkedin.com/in/raefsamir/')).toBe(
      'linkedin.com/in/raefsamir',
    );
    const input = aboutSchema.parse({
      headline: '',
      city: '',
      linkedin: 'linkedin.com/in/raef',
      website: '',
      contact_email: '',
      whatsapp: '',
    });
    const out = writeAbout(input, null);
    expect(out.prefs).toEqual({
      linkedin_url: 'https://linkedin.com/in/raef',
      portfolio_url: null,
    });
    expect(out.seeker).toEqual({
      headline: null,
      contact_email: null,
      location: null,
    });
  });

  it('refuses a link that is not one', () => {
    const input = aboutSchema.parse({
      headline: '',
      city: '',
      linkedin: 'not a link',
      website: '',
      contact_email: '',
      whatsapp: '',
    });
    expect(() => writeAbout(input, null)).toThrow('LinkedIn');
  });
});
