/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/require-await */
jest.mock('@nestjs/jwt', () => ({ JwtService: class {}, JwtModule: class {} })); // ESM build; not used here
import { ConflictException } from '@nestjs/common';
import { ExtensionApiController } from './extension.controllers';

// "Skip this job" in the panel sends queue/drop with the item id. A job the runner already claimed is no longer
// PENDING, so the queue drop alone left it applying on the server (and on the web, even after a refresh).
describe('queue/drop by item id', () => {
  const make = (dropped: number, release: jest.Mock) => {
    const ctl = Object.create(ExtensionApiController.prototype);
    ctl.queueSvc = { drop: jest.fn(async () => ({ dropped, companies: [] })) };
    ctl.batches = { release };
    return ctl as ExtensionApiController;
  };
  const req: any = { extension: { jobSeekerId: 's1' } };

  it('releases a named job that was claimed meanwhile, so the server no longer lists it', async () => {
    const release = jest.fn(async () => ({ released: true }));
    const out = await make(0, release).dropFromQueue(req, {
      itemIds: ['a'.repeat(24)],
    });
    expect(release).toHaveBeenCalledWith('s1', 'a'.repeat(24));
    expect(out.dropped).toBe(1);
  });

  it('leaves armed, sent or already cancelled jobs as they are', async () => {
    const release = jest.fn(async () => {
      throw new ConflictException('Item is CANCELLED');
    });
    const out = await make(1, release).dropFromQueue(req, {
      itemIds: ['b'.repeat(24)],
    });
    expect(out.dropped).toBe(1);
  });

  it('a drop by match % or company never releases started jobs', async () => {
    const release = jest.fn();
    await make(2, release).dropFromQueue(req, { minMatch: 50 });
    expect(release).not.toHaveBeenCalled();
  });
});
