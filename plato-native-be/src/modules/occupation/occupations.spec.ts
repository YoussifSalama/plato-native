import {
  nearWork,
  OCCUPATIONS,
  exactCode,
  mixedGroup,
  occupationNames,
  sameWork,
  titleKey,
} from './occupations';

describe('occupations', () => {
  it('holds the whole list, each with an English and an Arabic name and its group', () => {
    const all = [...OCCUPATIONS.values()];
    const single = all.filter((o) => !o.group);
    expect(single).toHaveLength(3039);
    expect(single.every((o) => o.en && o.ar)).toBe(true);
    expect(single.every((o) => OCCUPATIONS.has(o.code.slice(0, 4)))).toBe(true);
    expect(occupationNames().length).toBeGreaterThan(30_000);
  });

  it('knows an occupation by its own name, in English or Arabic, and nothing wider', () => {
    expect(exactCode('Accountant')).toBe('2411.1');
    expect(exactCode('محاسب')).toBe('2411.1');
    expect(exactCode('محاسبة')).toBe('2411.1');
    expect(exactCode('electricians')).toBe('7411.1');
    // Another name of "hearse driver" only: a driver is not one.
    expect(exactCode('Driver')).toBeUndefined();
  });

  it('same work: the same occupation, or any of a group that was asked for whole', () => {
    expect(sameWork('8322.2', ['8322'])).toBe(true);
    expect(sameWork('8322.2', ['8322.7'])).toBe(false);
    expect(sameWork('8322', ['8322.2'])).toBe(false);
    expect(mixedGroup('2149')).toBe(true);
    expect(sameWork('2149.9', ['2149'])).toBe(false);
  });

  it('near work: the same group, and other groups that share its skills', () => {
    const near = (name: string) => {
      const n = nearWork([exactCode(name)!]);
      return (other: string) => {
        const code = exactCode(other)!;
        return n.codes.includes(code) || n.groups.includes(code.slice(0, 4));
      };
    };
    expect(near('accountant')('bookkeeper')).toBe(true);
    expect(near('chef')('cook')).toBe(true);
    expect(near('customer service representative')('call centre agent')).toBe(
      true,
    );
    expect(near('private chauffeur')('taxi driver')).toBe(true);
    // One name holds the other's whole name: cashier, أمين الصندوق -> bank teller, أمين صندوق البنك.
    expect(near('cashier')('bank teller')).toBe(true);
    expect(near('chef')('electrician')).toBe(false);
    expect(near('civil engineer')('mechanical engineer')).toBe(false);
  });

  it('keeps one key per title, without gender marks', () => {
    expect(titleKey('  Steuerberater (m/w/d)  in  Köln')).toBe(
      'steuerberater in köln',
    );
  });
});
