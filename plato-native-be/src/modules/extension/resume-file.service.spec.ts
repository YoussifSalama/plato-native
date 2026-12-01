import { ConflictException } from '@nestjs/common';
import { ResumeFileService } from './resume-file.service';

const p = { jobSeekerId: 'js1', deviceId: 'd1', scopes: [] } as any;

describe('ResumeFileService', () => {
  it('choose: the answer is kept in its own column (a state transition rewriting `detail` can never drop it)', async () => {
    let saved: any;
    const prisma: any = {
      applyBatchItem: { update: async (a: any) => (saved = a) },
    };
    const batches: any = {
      assertWorking: async () => ({
        id: 'i1',
        detail: { last: { to: 'REVIEW' } },
      }),
    };
    const out = await new ResumeFileService(
      prisma,
      batches,
      {} as any,
      {} as any,
    ).choose(p, 'i1', 'tailored');
    expect(out).toEqual({ resume_choice: 'tailored' });
    expect(saved.data).toEqual({ resume_choice: 'tailored' });
  });

  it('file: nothing chosen yet is a conflict, never a guess', async () => {
    const batches: any = {
      assertWorking: async () => ({ id: 'i1', detail: null }),
    };
    await expect(
      new ResumeFileService({} as any, batches, {} as any, {} as any).file(
        p,
        'i1',
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it("file: tailored with no resume for this job yet: built past the skill gaps, kept as the job's resume, named after it", async () => {
    let opts: any;
    let sent: any;
    const prisma: any = {
      job: {
        findUniqueOrThrow: async () => ({
          title: 'Engineer',
          company: 'Acme, Inc.',
          description: 'd',
          location: 'Cairo, Egypt',
        }),
      },
      careerResume: {
        findFirst: async () => null,
        findUniqueOrThrow: async () => ({
          id: 'cr1',
          storage_key: 'career-resumes/js1/new.pdf',
        }),
      },
      applyBatchItem: {
        update: async (a: any) => ((sent = a.data.resume_sent), a),
      },
    };
    const batches: any = {
      assertWorking: async () => ({
        id: 'i1',
        job_id: 'j1',
        detail: { resume_choice: 'tailored' },
      }),
    };
    const resumes: any = {
      forSeekerJob: async (s: string, j: string, job: any, o: any) => (
        (opts = { s, j, job, o }),
        { status: 'built', id: 'cr1' }
      ),
    };
    const storage: any = {
      getObjectBuffer: async (k: string) => Buffer.from(k),
    };
    const out = await new ResumeFileService(
      prisma,
      batches,
      resumes,
      storage,
    ).file(p, 'i1');
    expect(opts).toMatchObject({
      s: 'js1',
      j: 'j1',
      job: { title: 'Engineer' },
      o: { ignoreGaps: true },
    });
    expect(sent).toEqual({
      kind: 'built',
      storage_key: 'career-resumes/js1/new.pdf',
      career_resume_id: 'cr1',
    });
    expect(out).toEqual({
      name: 'Resume - Acme Inc - Engineer.pdf',
      mime: 'application/pdf',
      data: Buffer.from('career-resumes/js1/new.pdf').toString('base64'),
    });
  });

  it('file: a resume already made for this job (not approved) is reused, never built twice', async () => {
    const prisma: any = {
      job: {
        findUniqueOrThrow: async () => ({
          title: 'Engineer',
          company: 'Acme',
          description: 'd',
          location: null,
        }),
      },
      careerResume: {
        findFirst: async (a: any) =>
          a.where.approved
            ? null
            : { id: 'cr0', storage_key: 'career-resumes/js1/old.pdf' },
      },
      applyBatchItem: { update: async (a: any) => a },
    };
    const batches: any = {
      assertWorking: async () => ({
        id: 'i1',
        job_id: 'j1',
        resume_choice: 'tailored',
      }),
    };
    const resumes: any = { forSeekerJob: jest.fn() };
    const storage: any = {
      getObjectBuffer: async (k: string) => Buffer.from(k),
    };
    const out = await new ResumeFileService(
      prisma,
      batches,
      resumes,
      storage,
    ).file(p, 'i1');
    expect(resumes.forSeekerJob).not.toHaveBeenCalled();
    expect(out.data).toBe(
      Buffer.from('career-resumes/js1/old.pdf').toString('base64'),
    );
  });

  it('file: the build fails: the profile resume goes instead (not a stopped application), and that is recorded', async () => {
    let sent: any;
    const prisma: any = {
      job: {
        findUniqueOrThrow: async () => ({
          title: 'Engineer',
          company: 'Acme',
          description: 'd',
          location: null,
        }),
      },
      careerResume: { findFirst: async () => null },
      applyBatch: { findUnique: async () => ({ search_id: null }) },
      jobSeekerDocument: {
        findFirst: async () => ({
          url: '/u/cv.pdf',
          name: 'CV.pdf',
          storage_key: 'docs/js1/cv.pdf',
        }),
      },
      applyBatchItem: {
        update: async (a: any) => ((sent = a.data.resume_sent), a),
      },
    };
    const batches: any = {
      assertWorking: async () => ({
        id: 'i1',
        batch_id: 'b1',
        job_id: 'j1',
        resume_choice: 'tailored',
      }),
    };
    const resumes: any = {
      forSeekerJob: async () => {
        throw new Error('OpenAI down');
      },
    };
    const storage: any = {
      getObjectBuffer: async (k: string) => Buffer.from(k),
    };
    const out = await new ResumeFileService(
      prisma,
      batches,
      resumes,
      storage,
    ).file(p, 'i1');
    expect(out.name).toBe('CV.pdf');
    expect(sent).toEqual({
      kind: 'profile_fallback',
      storage_key: 'docs/js1/cv.pdf',
      reason: 'OpenAI down',
    });
  });

  it('file: the profile resume comes from object storage by its storage key', async () => {
    const prisma: any = {
      applyBatch: { findUnique: async () => ({ search_id: null }) },
      jobSeekerDocument: {
        findFirst: async () => ({
          url: '/uploads/job-seeker-documents/abc-cv.pdf',
          name: 'Youssif CV.pdf',
          storage_key: 'docs/js1/abc-cv.pdf',
        }),
      },
    };
    const batches: any = {
      assertWorking: async () => ({
        id: 'i1',
        batch_id: 'b1',
        job_id: 'j1',
        detail: { resume_choice: 'profile' },
      }),
    };
    let asked = '';
    const storage: any = {
      getObjectBuffer: async (k: string) => (
        (asked = k),
        Buffer.from('%PDF-1.4 y')
      ),
    };
    const out = await new ResumeFileService(
      prisma,
      batches,
      {} as any,
      storage,
    ).file({ jobSeekerId: 'js1', deviceId: 'd1', scopes: [] } as any, 'i1');
    expect(asked).toBe('docs/js1/abc-cv.pdf');
    expect(out).toEqual({
      name: 'Youssif CV.pdf',
      mime: 'application/pdf',
      data: Buffer.from('%PDF-1.4 y').toString('base64'),
    });
  });

  it("file: a search run with its own CV applies with that CV, not the profile one (and only the seeker's own)", async () => {
    let cvWhere: any;
    const prisma: any = {
      applyBatch: { findUnique: async () => ({ search_id: 'r1' }) },
      discoveryRun: {
        findUnique: async () => ({ query: { titles: ['PM'], cvId: 'cv1' } }),
      },
      searchCv: {
        findFirst: async (a: any) => (
          (cvWhere = a.where),
          {
            id: 'cv1',
            name: 'Product CV.pdf',
            storage_key: 'search-cvs/js1/pm.pdf',
          }
        ),
      },
      jobSeekerDocument: { findFirst: jest.fn() },
    };
    const batches: any = {
      assertWorking: async () => ({
        id: 'i1',
        batch_id: 'b1',
        job_id: 'j1',
        resume_choice: 'profile',
      }),
    };
    let asked = '';
    const storage: any = {
      getObjectBuffer: async (k: string) => (
        (asked = k),
        Buffer.from('%PDF-1.4 z')
      ),
    };
    const out = await new ResumeFileService(
      prisma,
      batches,
      {} as any,
      storage,
    ).file(p, 'i1');
    expect(cvWhere).toEqual({ id: 'cv1', job_seeker_id: 'js1' });
    expect(prisma.jobSeekerDocument.findFirst).not.toHaveBeenCalled();
    expect(asked).toBe('search-cvs/js1/pm.pdf');
    expect(out.name).toBe('Product CV.pdf');
  });

  it('file: tailored and approved on the review screen for this job: that exact file, no new build', async () => {
    const prisma: any = {
      job: {
        findUniqueOrThrow: async () => ({
          title: 'Engineer',
          company: 'Acme',
          description: 'd',
          location: null,
        }),
      },
      careerResume: {
        findFirst: async (a: any) =>
          a.where.job_id === 'j1' && a.where.approved
            ? { id: 'cr9', storage_key: 'career-resumes/js1/r.pdf' }
            : null,
      },
      applyBatchItem: { update: async (a: any) => a },
    };
    const batches: any = {
      assertWorking: async () => ({
        id: 'i1',
        job_id: 'j1',
        resume_choice: 'tailored',
      }),
    };
    const resumes: any = { forSeekerJob: jest.fn() };
    const storage: any = {
      getObjectBuffer: async (k: string) => Buffer.from(k),
    };
    const out = await new ResumeFileService(
      prisma,
      batches,
      resumes,
      storage,
    ).file(p, 'i1');
    expect(resumes.forSeekerJob).not.toHaveBeenCalled();
    expect(out).toEqual({
      name: 'Resume - Acme - Engineer.pdf',
      mime: 'application/pdf',
      data: Buffer.from('career-resumes/js1/r.pdf').toString('base64'),
    });
  });
});
