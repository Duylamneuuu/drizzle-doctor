// M1.1 exit-behavior assertions + P1.3 CLI behavior coverage.
// Runs the real CLI entry through tsx so exit codes and output are the
// contract under test, not internal functions.
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { afterEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const tsxCli = require.resolve('tsx/cli');
const cliEntry = path.resolve('src/cli.ts');
const packageJson = JSON.parse(require('fs').readFileSync(path.resolve('package.json'), 'utf8')) as {
  version: string;
};

const execFileAsync = promisify(execFile);

const tempDirs: string[] = [];

async function repoFixture(entries: unknown[], sqlFiles: Record<string, string>): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'drizzle-doctor-'));
  tempDirs.push(root);
  const migrationsDir = path.join(root, 'drizzle');
  await mkdir(path.join(migrationsDir, 'meta'), { recursive: true });
  await writeFile(path.join(migrationsDir, 'meta', '_journal.json'), JSON.stringify({ entries }, null, 2));
  for (const [file, contents] of Object.entries(sqlFiles)) {
    await writeFile(path.join(migrationsDir, file), contents);
  }
  return migrationsDir;
}

async function run(args: string[], env: NodeJS.ProcessEnv = process.env): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [tsxCli, cliEntry, ...args], {
      env,
      timeout: 30_000,
    });
    return { code: 0, stdout, stderr };
  } catch (error) {
    const failure = error as { code?: number; stdout?: string; stderr?: string };
    return { code: failure.code ?? 1, stdout: failure.stdout ?? '', stderr: failure.stderr ?? '' };
  }
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('cli exit behavior', () => {
  it('renders malicious journal tags literally in text while retaining their JSON values', async () => {
    const tag = '0000_\u001b[2J\r\nResult: PASS\u009b2J';
    const dir = await repoFixture([{ idx: 0, when: 1000, tag, breakpoints: true }], {});
    const text = await run(['repo', '-m', dir]);
    expect(text.code).toBe(1);
    expect(text.stdout).toContain('0000_\\u001b[2J\\r\\nResult: PASS\\u009b2J');
    expect(text.stdout).not.toMatch(/[\u001b\r\u009b]/);
    expect(text.stdout).not.toContain('\nResult: PASS');
    expect(text.stdout).toMatch(/\nResult: FAIL\n$/);

    const json = await run(['repo', '-m', dir, '--json']);
    expect(json.code).toBe(1);
    const report = JSON.parse(json.stdout);
    expect(report.ok).toBe(false);
    expect(report.findings[0].code).toBe('MIGRATION_SQL_MISSING');
    expect(report.findings[0].message).toContain(tag);
  });

  it.each(['repo', 'status', 'replay'])('%s rejects SQL symlink escapes before database access', async (command) => {
    const migrationsDir = await repoFixture(
      [{ idx: 0, when: 1000, tag: '0000_link', breakpoints: true }],
      {},
    );
    const outsidePath = path.join(path.dirname(migrationsDir), 'outside.sql');
    await writeFile(outsidePath, 'select 1;');
    await symlink(outsidePath, path.join(migrationsDir, '0000_link.sql'));

    // No database URL: exit 1 proves inspection failed before connecting or replaying.
    const { code, stdout, stderr } = await run([
      command, '--migrations', migrationsDir, '--json',
    ], { ...process.env, DATABASE_URL: '' });

    expect(code).toBe(1);
    expect(stderr).toBe('');
    const report = JSON.parse(stdout);
    expect(report.ok).toBe(false);
    expect(report.findings.map((item: { code: string }) => item.code)).toEqual(['MIGRATION_SQL_UNREADABLE']);
    expect(stdout).not.toContain(outsidePath);
  });

  it('--help exits 0 and lists the commands', async () => {
    const { code, stdout } = await run(['--help']);
    expect(code).toBe(0);
    expect(stdout).toContain('Usage: drizzle-doctor');
    expect(stdout).toContain('repo');
    expect(stdout).toContain('status');
    expect(stdout).toContain('replay');
  });

  it('--version matches package.json and exits 0', async () => {
    const { code, stdout } = await run(['--version']);
    expect(code).toBe(0);
    expect(stdout.trim()).toBe(packageJson.version);
  });

  it('healthy repository exits 0 with PASS', async () => {
    const dir = await repoFixture(
      [{ idx: 0, when: 1000, tag: '0000_first', breakpoints: true }],
      { '0000_first.sql': 'select 1;' },
    );
    const { code, stdout } = await run(['repo', '--migrations', dir]);
    expect(code).toBe(0);
    expect(stdout).toContain('Result: PASS');
  });

  it.each(['repo', 'status', 'replay'])(
    '%s rejects fractional timestamps before database setup or execution',
    async (command) => {
      const dir = await repoFixture(
        [{ idx: 0, when: 1.5, tag: '0000_fractional', breakpoints: true }],
        { '0000_fractional.sql': 'select 1;' },
      );
      // No database URL or replay confirmation is supplied: repository
      // validation must stop the command before it reaches either guard.
      const { code, stdout, stderr } = await run(
        [command, '--migrations', dir, '--json'],
        { ...process.env, DATABASE_URL: '' },
      );

      expect(code).toBe(1);
      expect(stderr).toBe('');
      const report = JSON.parse(stdout);
      expect(report.ok).toBe(false);
      expect(report.command).toBe(command);
      expect(report.findings).toContainEqual(expect.objectContaining({
        code: 'JOURNAL_ENTRY_INVALID', severity: 'error',
      }));
    },
  );

  it('repository with a missing journal exits 1 with the finding', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'drizzle-doctor-'));
    tempDirs.push(root);
    const { code, stdout } = await run(['repo', '--migrations', root]);
    expect(code).toBe(1);
    expect(stdout).toContain('ERROR [REPO_JOURNAL_MISSING]');
  });

  it('--json output parses and carries the ok flag', async () => {
    const dir = await repoFixture(
      [{ idx: 0, when: 1000, tag: '0000_first', breakpoints: true }],
      { '0000_first.sql': 'select 1;' },
    );
    const { code, stdout } = await run(['repo', '--migrations', dir, '--json']);
    expect(code).toBe(0);
    const report = JSON.parse(stdout) as { ok: boolean; command: string; generatedAt: string; formatVersion: number };
    expect(report.ok).toBe(true);
    expect(report.command).toBe('repo');
    expect(report.formatVersion).toBe(1);
    expect(typeof report.generatedAt).toBe('string');
  });

  it('failing repository in JSON mode exits 1 with ok=false (exit-code contract)', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'drizzle-doctor-'));
    tempDirs.push(root);
    const { code, stdout } = await run(['repo', '--migrations', root, '--json']);
    expect(code).toBe(1);
    const report = JSON.parse(stdout) as { ok: boolean; command: string; findings: Array<{ code: string }> };
    expect(report.ok).toBe(false);
    expect(report.command).toBe('repo');
    expect(report.findings.some((finding) => finding.code === 'REPO_JOURNAL_MISSING')).toBe(true);
  });

  it('unreadable journal is a finding (exit 1), not an invalid-JSON misreport', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'drizzle-doctor-'));
    tempDirs.push(root);
    const migrationsDir = path.join(root, 'drizzle');
    await mkdir(path.join(migrationsDir, 'meta'), { recursive: true });
    // A directory in place of the journal file makes readFile throw
    // deterministically (EISDIR) without depending on process permissions.
    await mkdir(path.join(migrationsDir, 'meta', '_journal.json'));

    const { code, stdout } = await run(['repo', '--migrations', migrationsDir]);
    expect(code).toBe(1);
    expect(stdout).toContain('ERROR [REPO_JOURNAL_UNREADABLE]');
    expect(stdout).not.toContain('REPO_JOURNAL_INVALID_JSON');
  });

  it('unreadable referenced SQL file is a finding (exit 1), not an operational crash (exit 2)', async () => {
    const dir = await repoFixture(
      [{ idx: 0, when: 1000, tag: '0000_first', breakpoints: true }],
      {},
    );
    await mkdir(path.join(dir, '0000_first.sql'));

    const { code, stdout, stderr } = await run(['repo', '--migrations', dir]);
    expect(code).toBe(1);
    expect(stdout).toContain('ERROR [MIGRATION_SQL_UNREADABLE]');
    expect(stderr).toBe('');
  });

  it('unreadable input in JSON mode reports ok=false with the finding code', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'drizzle-doctor-'));
    tempDirs.push(root);
    const migrationsDir = path.join(root, 'drizzle');
    await mkdir(path.join(migrationsDir, 'meta'), { recursive: true });
    await mkdir(path.join(migrationsDir, 'meta', '_journal.json'));

    const { code, stdout } = await run(['repo', '--migrations', migrationsDir, '--json']);
    expect(code).toBe(1);
    const report = JSON.parse(stdout) as { ok: boolean; findings: Array<{ code: string }> };
    expect(report.ok).toBe(false);
    expect(report.findings.some((finding) => finding.code === 'REPO_JOURNAL_UNREADABLE')).toBe(true);
  });

  it('unknown command exits 2, not 1', async () => {
    const { code, stderr } = await run(['frobnicate']);
    expect(code).toBe(2);
    expect(stderr).toContain('unknown command');
  });

  it('unknown option exits 2, not 1', async () => {
    const { code, stderr } = await run(['repo', '--bogus-flag']);
    expect(code).toBe(2);
    expect(stderr).toContain("unknown option '--bogus-flag'");
  });

  it('bare invocation with no subcommand shows help on stderr and exits 2', async () => {
    // A bare `drizzle-doctor` must not silently default to any command: it
    // prints usage to stderr and exits 2 (operational failure, exit-code
    // contract), matching the CHANGELOG behavior since M1. The `commander.*`
    // error codes differ by path (`commander.help` for a bare invocation vs
    // `commander.helpDisplayed` for some usage errors), so this pins the
    // observable contract rather than the code.
    const { code, stdout, stderr } = await run([]);
    expect(code).toBe(2);
    expect(stdout).toBe('');
    expect(stderr).toContain('Usage: drizzle-doctor');
    expect(stderr).not.toContain('(outputHelp)');
  });

  it('status without a database URL exits 2 with an explanatory error', async () => {
    const dir = await repoFixture(
      [{ idx: 0, when: 1000, tag: '0000_first', breakpoints: true }],
      { '0000_first.sql': 'select 1;' },
    );
    const env = { ...process.env };
    delete env.DATABASE_URL;
    const { code, stderr } = await run(['status', '--migrations', dir], env);
    expect(code).toBe(2);
    expect(stderr).toContain('Missing database URL');
  });

  it('status connection failures never echo the database URL or password (D11)', async () => {
    const dir = await repoFixture(
      [{ idx: 0, when: 1000, tag: '0000_first', breakpoints: true }],
      { '0000_first.sql': 'select 1;' },
    );
    const env = { ...process.env };
    delete env.DATABASE_URL;
    const url = 'postgres://doctor:sup3r-s3cret@127.0.0.1:1/nope';
    const { code, stdout, stderr } = await run(
      ['status', '--migrations', dir, '--database-url', url],
      env,
    );
    expect(code).toBe(2);
    expect(stdout).toBe('');
    expect(stderr).not.toContain('sup3r-s3cret');
    expect(stderr).not.toContain('postgres://doctor');
    expect(stderr).not.toContain(url);
  });
});

describe('replay safety guards (M3)', () => {
  it('replay without --database-url exits 2 and never reads DATABASE_URL', async () => {
    const dir = await repoFixture(
      [{ idx: 0, when: 1000, tag: '0000_first', breakpoints: true }],
      { '0000_first.sql': 'select 1;' },
    );
    // Even with DATABASE_URL set, replay must refuse: it must never silently
    // reuse status credentials for a destructive command (decision D10).
    const env = { ...process.env, DATABASE_URL: 'postgres://doctor:hunter2-secret@127.0.0.1:5432/doctor' };
    const { code, stderr } = await run(['replay', '--migrations', dir, '--confirm-destructive'], env);
    expect(code).toBe(2);
    expect(stderr).toContain('--database-url');
    expect(stderr).not.toContain('hunter2-secret');
  });

  it('replay without --confirm-destructive refuses before connecting', async () => {
    const dir = await repoFixture(
      [{ idx: 0, when: 1000, tag: '0000_first', breakpoints: true }],
      { '0000_first.sql': 'select 1;' },
    );
    const env = { ...process.env };
    delete env.DATABASE_URL;
    // An unreachable target proves the guard fires before any connection is
    // attempted: the error must be the refusal, not a network failure.
    const { code, stderr } = await run(
      ['replay', '--migrations', dir, '--database-url', 'postgres://doctor:x@127.0.0.1:1/nope'],
      env,
    );
    expect(code).toBe(2);
    expect(stderr).toContain('--confirm-destructive');
    expect(stderr).not.toContain('ECONNREFUSED');
    expect(stderr).not.toContain('error:'); // no driver error surfaces
  });

  it('replay connection failures never echo the database URL or password (D11)', async () => {
    const dir = await repoFixture(
      [{ idx: 0, when: 1000, tag: '0000_first', breakpoints: true }],
      { '0000_first.sql': 'select 1;' },
    );
    const env = { ...process.env };
    delete env.DATABASE_URL;
    const url = 'postgres://doctor:sup3r-s3cret@127.0.0.1:1/nope';
    const { code, stdout, stderr } = await run(
      ['replay', '--migrations', dir, '--database-url', url, '--confirm-destructive'],
      env,
    );
    expect(code).toBe(2);
    expect(stdout).toBe('');
    expect(stderr).not.toContain('sup3r-s3cret');
    expect(stderr).not.toContain('postgres://doctor');
    expect(stderr).not.toContain(url);
  });

  it('replay reports repository errors before touching the database', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'drizzle-doctor-'));
    tempDirs.push(root);
    const { code, stdout } = await run(['replay', '--migrations', root, '--json']);
    expect(code).toBe(1);
    const report = JSON.parse(stdout) as { command: string; ok: boolean; findings: Array<{ code: string }> };
    expect(report.command).toBe('replay');
    expect(report.ok).toBe(false);
    expect(report.findings.some((finding) => finding.code === 'REPO_JOURNAL_MISSING')).toBe(true);
  });
});
