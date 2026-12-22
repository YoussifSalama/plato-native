import { countSkillStats, typicalOf } from './skill-stats';

describe('countSkillStats', () => {
  // 25 groups of work, every posting asks for communication; accountants also ask for the ledger.
  const rows = Array.from({ length: 25 }, (_, g) =>
    Array.from({ length: 10 }, (_, i) => ({
      occupation: g === 0 ? '2411.1' : `${String(3000 + g)}.1`,
      key_skills: [
        'Communication skills',
        g === 0 ? 'General Ledger' : `skill ${g}`,
        ...(g === 0 && i < 2 ? ['VAT'] : []),
      ],
    })),
  ).flat();
  const stats = countSkillStats([
    ...rows,
    { occupation: null, key_skills: ['x'] },
  ]);

  it('finds the skills most postings of an occupation ask for', () => {
    // VAT: 2 in 10 postings, under 30% but among its most asked-for (at least 10%).
    expect(typicalOf(stats, ['2411.1'])).toEqual(
      new Set(['communication', 'general ledger', 'vat']),
    );
    // A group code reads its group's postings.
    expect(typicalOf(stats, ['2411']).has('general ledger')).toBe(true);
  });

  it("takes a broad occupation's most asked-for skills when none reach 30%", () => {
    // 20 postings word their skills many ways: 5 ask for procurement, 4 for logistics, 1 for SAP.
    const broad = countSkillStats(
      Array.from({ length: 20 }, (_, i) => ({
        occupation: '1324',
        key_skills: [
          ...(i < 5 ? ['Procurement'] : []),
          ...(i >= 5 && i < 9 ? ['Logistics'] : []),
          ...(i === 9 ? ['SAP'] : []),
          `own ${i}`,
        ],
      })),
    );
    expect(typicalOf(broad, ['1324'])).toEqual(
      new Set(['procurement', 'logistics']),
    );
  });

  it('finds the skills most kinds of work ask for', () => {
    expect([...stats.common]).toEqual(['communication']);
  });
});
