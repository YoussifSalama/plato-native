// Brings a backup back as a second database next to the live one, which it never touches.
//   node dist/modules/backup/restore.js day-02
import { ConfigService } from '@nestjs/config';
import { writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StorageService } from '../documents/storage.service';
import { mongoTool } from './mongo-tools';

async function main() {
  const name = process.argv[2] ?? '';
  if (!/^(day|month)-\d\d$/.test(name))
    throw new Error('Name a backup: day-01 to day-31, or month-01 to month-12');
  const env = process.env;
  const storage = new StorageService(
    new ConfigService({
      env: {
        r2BucketName: env.CLOUDFLARE_BUCKET_NAME,
        r2Endpoint: env.CLOUDFLARE_S3_CLIENT_API,
        r2AccessKeyId: env.CLOUDFLARE_ACCESS_KEY_ID,
        r2SecretAccessKey: env.CLOUDFLARE_SECRET_ACCESS_KEY,
      },
    }),
  );
  const uri = new URL(env.DB_URI ?? '');
  const from = uri.pathname.slice(1);
  const to = `${from}-restored-${Date.now()}`;
  uri.pathname = '/'; // a database in the address would overrule --nsTo
  if (!uri.searchParams.has('authSource') && uri.username)
    uri.searchParams.set('authSource', 'admin');
  const dir = await mkdtemp(join(tmpdir(), 'restore-'));
  try {
    const file = join(dir, 'db.gz');
    await writeFile(
      file,
      await storage.getObjectBuffer(`db-backups/${name}.gz`),
    );
    await mongoTool('mongorestore', dir, uri.toString(), [
      '--gzip',
      `--archive=${file}`,
      `--nsFrom=${from}.*`,
      `--nsTo=${to}.*`,
      '--stopOnError',
    ]);
    console.log(
      `${name} is back as the database "${to}". The live one is as it was.`,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

main().catch((e: Error) => {
  console.error(e.message);
  process.exit(1);
});
