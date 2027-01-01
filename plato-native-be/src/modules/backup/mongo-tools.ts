import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const MAX_MS = 60 * 60_000;

/**
 * Runs mongodump or mongorestore. The address goes in through a file in `dir` (the caller's own temporary folder,
 * deleted after): it holds the password, and arguments show in `ps`.
 */
export async function mongoTool(
  tool: 'mongodump' | 'mongorestore',
  dir: string,
  uri: string,
  args: string[],
) {
  const config = join(dir, 'mongo.yaml');
  await writeFile(config, `uri: ${JSON.stringify(uri)}\n`, { mode: 0o600 });
  return new Promise<void>((yes, no) => {
    const p = spawn(tool, [`--config=${config}`, ...args], {
      stdio: ['ignore', 'ignore', 'pipe'],
      timeout: MAX_MS,
    });
    let log = '';
    p.stderr.on(
      'data',
      (d: Buffer) => (log = (log + d.toString()).slice(-2000)),
    );
    p.on('error', no);
    p.on('close', (code) => {
      if (code === 0) return yes();
      const why =
        log
          .trim()
          .split('\n')
          .find((l) => /Failed|error/i.test(l)) ??
        log.trim().split('\n').pop() ??
        '';
      // that line can quote the address, password and all
      no(
        new Error(
          `${tool} failed (${code}): ${why.replace(/mongodb(\+srv)?:\/\/\S+/g, 'mongodb://…')}`,
        ),
      );
    });
  });
}
