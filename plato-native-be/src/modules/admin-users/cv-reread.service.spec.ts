jest.mock('@openai/agents', () => ({ Agent: class {}, run: jest.fn() }));
jest.mock('@nestjs/config', () => ({ ConfigService: class {} }));
import { CvRereadService } from './cv-reread.service';

describe('CvRereadService', () => {
  it("reads each seeker's last read CV again, counting the ones that fail", async () => {
    const versions = [
      { id: 'v2', job_seeker_id: 'a' }, // a's newest read CV, first (newest first)
      { id: 'v1', job_seeker_id: 'a' },
      { id: 'v3', job_seeker_id: 'b' },
    ];
    const docs: Record<string, unknown[]> = {
      v2: [{ type: 'CV_RESUME', name: 'cv.pdf', extracted_text: 'Accountant' }],
      v3: [{ type: 'OTHER', name: 'id.png', extracted_text: '' }], // no CV: fails
    };
    const prisma = {
      jobSeekerDocumentVersion: {
        findMany: jest.fn().mockResolvedValue(versions),
      },
      jobSeekerDocument: {
        findMany: jest.fn(({ where }) =>
          Promise.resolve(docs[where.document_version_id] ?? []),
        ),
      },
    };
    const analyze = jest.fn().mockResolvedValue({
      extraction: {
        experience: [],
        education: [],
        certifications: [],
        languages: [],
        skills: [],
        location: { city: '', country: '' },
        findings: [],
      },
      evaluation: {},
      findings: [],
    });
    const replaceProfile = jest.fn().mockResolvedValue(undefined);
    const svc = new CvRereadService(
      prisma as never,
      { analyze } as never,
      { replaceProfile } as never,
    );

    const started = await svc.start();
    expect(started).toMatchObject({ running: true, total: 2 });
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));

    expect(svc.status()).toMatchObject({ running: false, done: 1, failed: 1 });
    expect(analyze).toHaveBeenCalledWith('# CV_RESUME: cv.pdf\nAccountant');
    expect(replaceProfile).toHaveBeenCalledWith('a', expect.anything());
  });
});
