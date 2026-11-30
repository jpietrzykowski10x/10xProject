import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  modifiedAt,
  readStateFile,
  writeHeartbeatFile,
  writeStateFile,
} from './watchdog-files.js';

describe('watchdog files', () => {
  let dir: string;
  let stateFile: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'watchdog-files-'));
    stateFile = join(dir, 'state.json');
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  describe('readStateFile', () => {
    it('gives an empty state and ok when there is no file yet', async () => {
      await expect(readStateFile(stateFile)).resolves.toEqual({
        state: {},
        ok: true,
      });
    });

    it('reads back what writeStateFile stored, leaving no temporary file', async () => {
      const state = { api: { failures: 2, alerted: false } };
      await writeStateFile(stateFile, state);

      await expect(readStateFile(stateFile)).resolves.toEqual({
        state,
        ok: true,
      });
      expect(await readdir(dir)).toEqual(['state.json']);
    });

    it('reports a file that is not JSON as damaged', async () => {
      await writeFile(stateFile, '{ "api": ', 'utf8');

      await expect(readStateFile(stateFile)).resolves.toEqual({
        state: {},
        ok: false,
        error: 'damaged',
      });
    });

    it('reports another read error by its code, never the path', async () => {
      // A directory in place of the file: EISDIR on Linux and Windows.
      await mkdir(stateFile);

      const read = await readStateFile(stateFile);

      expect(read).toMatchObject({ state: {}, ok: false });
      expect(read.error).toMatch(/^E[A-Z]+$/);
    });
  });

  describe('writeStateFile', () => {
    it('rejects and cleans up when the target cannot be replaced', async () => {
      await mkdir(stateFile);
      await writeFile(join(stateFile, 'inside'), 'x', 'utf8');

      await expect(writeStateFile(stateFile, {})).rejects.toThrow();
      expect(
        (await readdir(dir)).filter((name) => name.endsWith('.tmp')),
      ).toEqual([]);
    });
  });

  describe('writeHeartbeatFile', () => {
    it('writes the time of the run and refreshes the mtime', async () => {
      const heartbeat = join(dir, 'heartbeat');
      await writeFile(heartbeat, 'old\n', 'utf8');
      const old = new Date('2026-11-01T00:00:00.000Z');
      await utimes(heartbeat, old, old);
      const now = new Date('2026-11-22T10:00:00.000Z');

      await writeHeartbeatFile(heartbeat, now);

      expect(await readFile(heartbeat, 'utf8')).toBe(`${now.toISOString()}\n`);
      expect((await modifiedAt(heartbeat))?.getTime()).toBeGreaterThan(
        old.getTime(),
      );
    });
  });

  describe('modifiedAt', () => {
    it('gives the mtime, or undefined without the file', async () => {
      const marker = join(dir, 'ops-finished');
      await expect(modifiedAt(marker)).resolves.toBeUndefined();

      await writeFile(marker, '', 'utf8');
      const time = new Date('2026-11-22T09:58:00.000Z');
      await utimes(marker, time, time);

      expect((await modifiedAt(marker))?.toISOString()).toBe(
        time.toISOString(),
      );
    });
  });
});
