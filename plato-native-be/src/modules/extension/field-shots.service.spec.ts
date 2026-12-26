import { NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import {
  FieldShotsService,
  shotKey,
  shotKeysOf,
  shotSchema,
} from './field-shots.service';

// The picture of a form field can hold the seeker's own data: kept under the seeker's own folder, served only to them.
const JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
]).toString('base64');
const A = 'a'.repeat(24);
const B = 'b'.repeat(24);

function store() {
  const files = new Map<string, Buffer>();
  return {
    files,
    putBuffer: jest.fn((k: string, b: Buffer) =>
      Promise.resolve((files.set(k, b), k)),
    ),
    getObjectBuffer: jest.fn((k: string) => {
      const f = files.get(k);
      return f ? Promise.resolve(f) : Promise.reject(new Error('NoSuchKey'));
    }),
    delete: jest.fn((k: string) => Promise.resolve(void files.delete(k))),
  };
}

describe('FieldShotsService', () => {
  it('stores under the seeker’s own folder and serves it to that seeker only', async () => {
    const s = store();
    const svc = new FieldShotsService(s);
    const key = shotKey();
    await svc.save(A, key, JPEG);
    expect([...s.files.keys()]).toEqual([`field-shots/${A}/${key}.jpg`]);
    expect((await svc.get(A, key))[0]).toBe(0xff);
    await expect(svc.get(B, key)).rejects.toBeInstanceOf(NotFoundException); // another seeker with the same key: nothing
  });

  it('refuses a key or a seeker id that could walk out of the folder', async () => {
    const svc = new FieldShotsService(store());
    for (const [seeker, key] of [
      [A, '../../proofs/x'],
      ['../x', shotKey()],
      [A, ''],
    ])
      await expect(svc.get(seeker, key)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    expect(shotSchema.safeParse({ key: '../x', image: JPEG }).success).toBe(
      false,
    );
  });

  it('refuses a picture over 400 KB and anything that is not an image', async () => {
    const svc = new FieldShotsService(store());
    const big = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff]),
      Buffer.alloc(401 * 1024),
    ]).toString('base64');
    await expect(svc.save(A, shotKey(), big)).rejects.toBeInstanceOf(
      PayloadTooLargeException,
    );
    await expect(
      svc.save(
        A,
        shotKey(),
        Buffer.from('<svg/> hello there').toString('base64'),
      ),
    ).rejects.toThrow();
  });

  it('drops the pictures named, never throws', async () => {
    const s = store();
    const svc = new FieldShotsService(s);
    const [k1, k2] = [shotKey(), shotKey()];
    await svc.save(A, k1, JPEG);
    await svc.save(A, k2, JPEG);
    s.delete.mockImplementationOnce(() => Promise.reject(new Error('network')));
    await expect(
      svc.drop(A, [k1, undefined, 'junk', k2]),
    ).resolves.toBeUndefined();
    expect(s.files.has(`field-shots/${A}/${k2}.jpg`)).toBe(false);
  });

  it('finds the keys an item’s questions and its session point to', () => {
    const [k1, k2] = [shotKey(), shotKey()];
    expect(
      shotKeysOf(
        { kind: 'ask', questions: [{ id: 'f', shot: k1 }, { id: 'g' }] },
        { shotKeys: [k1, k2, 'x'] },
      ),
    ).toEqual([k1, k2]);
  });
});
