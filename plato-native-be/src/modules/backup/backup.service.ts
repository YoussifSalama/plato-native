import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StorageService } from '../documents/storage.service';
import { job } from '../health/jobs';
import { BACKUPS, backupDue, backupKeys } from './backup-rules';
import { mongoTool } from './mongo-tools';

const EVERY_MS = 30 * 60_000;

// The main database, every night, to the file storage (R2), which is not on this server.
// Restoring: deploy/CHECKLIST.md. The vector database is not in it: it is rebuilt from this one.
@Injectable()
export class BackupService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Backup');
  private timer?: NodeJS.Timeout;

  constructor(private readonly storage: StorageService) {}

  onModuleInit() {
    // Never from a developer's machine: it would replace the real backup with a test database.
    if (process.env.NODE_ENV !== 'production') return;
    this.timer = setInterval(
      job('backup', EVERY_MS, () => this.run()),
      EVERY_MS,
    );
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async run(now = new Date()) {
    if (!backupDue(await this.storage.newest(`${BACKUPS}day-`), now)) return;
    await this.backUp(backupKeys(now));
  }

  async backUp(keys: string[]) {
    const dir = await mkdtemp(join(tmpdir(), 'backup-'));
    try {
      const file = join(dir, 'db.gz');
      // Written whole before anything is sent: a dump that breaks halfway never replaces a good backup.
      await mongoTool('mongodump', dir, process.env.DB_URI ?? '', [
        '--gzip',
        `--archive=${file}`,
      ]);
      // ponytail: one upload, up to 5 GB; past that, multipart (@aws-sdk/lib-storage)
      for (const key of keys) await this.storage.putFile(key, file);
      const mb = ((await stat(file)).size / 1e6).toFixed(1);
      this.logger.log(`Database backed up: ${keys.join(', ')} (${mb} MB)`);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}
