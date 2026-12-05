import { PrismaService } from '../prisma/prisma.service';
import { ExecutionContext } from '@nestjs/common';
import { of } from 'rxjs';
import { metered, meteredUser, UsageContextInterceptor } from './usage';

it('metered sums tokens across raw responses and records one row', () => {
  const create = jest.fn().mockReturnValue(Promise.resolve());
  PrismaService.instance = { usageEvent: { create } } as never;
  const result = {
    rawResponses: [
      { usage: { inputTokens: 100, outputTokens: 10 } },
      { usage: { inputTokens: 50, outputTokens: 5 } },
    ],
  };
  expect(metered('t', 'm', result)).toBe(result);
  expect(create).toHaveBeenCalledWith({
    data: expect.objectContaining({
      feature: 't',
      model: 'm',
      input_tokens: 150,
      output_tokens: 15,
      user_id: null,
    }),
  });
});

describe('UsageContextInterceptor', () => {
  // Every cost recorded during a request is metered to its user: the web session's,
  // or (extension, device token) the seeker's user that the extension guard sets.
  const seen = (req: Record<string, unknown>) =>
    new Promise<string | undefined>((resolve) => {
      const ctx = {
        switchToHttp: () => ({ getRequest: () => req }),
      } as unknown as ExecutionContext;
      new UsageContextInterceptor()
        .intercept(ctx, { handle: () => of(meteredUser()) })
        .subscribe((u) => resolve(u as string | undefined));
    });
  it('web session user, else the extension seeker, else nobody', async () => {
    expect(await seen({ userId: 'web' })).toBe('web');
    expect(await seen({ meteredUserId: 'seeker' })).toBe('seeker');
    expect(await seen({})).toBeUndefined();
  });
});
