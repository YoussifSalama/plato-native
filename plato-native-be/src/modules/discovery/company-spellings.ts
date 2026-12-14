import { PrismaService } from '../prisma/prisma.service';
import { normalizeCompany } from './company';

/**
 * Every spelling the jobs collection holds for these employers ("Blackstone", "BlackStone Inc."), by the same key
 * company follows match on (normalizeCompany). Lets a database filter say `company: { in: spellings }` where the key
 * itself is not stored. The given names are always included.
 */
export async function companySpellings(
  prisma: PrismaService,
  names: string[],
): Promise<string[]> {
  const out = new Set<string>();
  await Promise.all(
    [...new Set(names.map((n) => n.trim()).filter(Boolean))].map(
      async (name) => {
        out.add(name);
        const key = normalizeCompany(name).key;
        if (!key) return;
        const rows = await prisma.job.findMany({
          where: {
            company: {
              startsWith: name.split(/\s+/)[0] ?? name,
              mode: 'insensitive',
            },
          },
          distinct: ['company'],
          select: { company: true },
          take: 200,
        });
        for (const r of rows)
          if (normalizeCompany(r.company).key === key) out.add(r.company);
      },
    ),
  );
  return [...out];
}
