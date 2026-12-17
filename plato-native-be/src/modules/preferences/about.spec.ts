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

  it('takes the same links as the Form answers: LinkedIn on linkedin.com, WhatsApp a phone', () => {
    const base = {
      headline: '',
      city: '',
      linkedin: '',
      website: '',
      contact_email: '',
      whatsapp: '',
    };
    const about = (patch: Partial<typeof base>) =>
      writeAbout(aboutSchema.parse({ ...base, ...patch }), null);
    expect(() => about({ linkedin: 'behance.net/raef' })).toThrow(
      'linkedin.com',
    );
    expect(
      about({ linkedin: 'www.linkedin.com/in/raef' }).prefs.linkedin_url,
    ).toBe('https://www.linkedin.com/in/raef');
    expect(() => about({ website: 'not a link' })).toThrow(
      'Portfolio or website',
    );
    expect(() => about({ whatsapp: 'call me' })).toThrow('WhatsApp');
    expect(about({ whatsapp: '+20 100 123 4567' }).whatsapp).toBe(
      '+20 100 123 4567',
    );
  });

  it('leaves the saved place alone when the city is not sent (About you no longer edits it)', () => {
    const { city, ...rest } = aboutSchema.parse({
      headline: '',
      city: 'Cairo, Egypt',
      linkedin: '',
      website: '',
      contact_email: '',
      whatsapp: '',
    });
    expect(city).toBe('Cairo, Egypt');
    expect(
      'location' in
        writeAbout(aboutSchema.parse(rest), { city: 'Giza', country: 'Egypt' })
          .seeker,
    ).toBe(false);
  });
});
