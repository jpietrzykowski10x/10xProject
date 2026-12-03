import { type DataSource, type EntityManager, QueryFailedError } from 'typeorm';
import {
  addBannedPassword,
  bannedPasswordFailureText,
  BannedPasswordInputError,
  isBannedPassword,
  passwordArgument,
  removeBannedPassword,
} from './banned-password-list.js';

const PASSWORD = 'ZażółćGęślą1';
const KEY = 'zażółćgęślą1';

interface Options {
  inserted?: { id: string }[];
  deleted?: number;
  exists?: boolean;
}

function setup({
  inserted = [{ id: '1' }],
  deleted = 1,
  exists = true,
}: Options = {}) {
  const query = vi.fn((_sql: string, _parameters: unknown[]) =>
    Promise.resolve(inserted),
  );
  const remove = vi.fn((_where: { passwordKey: string }) =>
    Promise.resolve({ affected: deleted }),
  );
  const existsBy = vi.fn((_where: { passwordKey: string }) =>
    Promise.resolve(exists),
  );
  const source = {
    query,
    getRepository: () => ({ delete: remove, existsBy }),
  };
  return {
    query,
    remove,
    existsBy,
    dataSource: source as unknown as DataSource,
    manager: source as unknown as EntityManager,
  };
}

describe('addBannedPassword', () => {
  it('inserts the key of the password', async () => {
    const { dataSource, query } = setup();

    expect(await addBannedPassword(dataSource, PASSWORD)).toBe('banned');
    expect(query).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('ON CONFLICT ("password_key") DO NOTHING'),
      [KEY],
    );
  });

  it('does not fail on a password already on the list', async () => {
    const { dataSource } = setup({ inserted: [] });

    expect(await addBannedPassword(dataSource, PASSWORD)).toBe(
      'already_banned',
    );
  });
});

describe('removeBannedPassword', () => {
  it('deletes the key of the password', async () => {
    const { dataSource, remove } = setup();

    expect(await removeBannedPassword(dataSource, PASSWORD)).toBe('unbanned');
    expect(remove).toHaveBeenCalledExactlyOnceWith({ passwordKey: KEY });
  });

  it('does not fail on a password that is not on the list', async () => {
    const { dataSource } = setup({ deleted: 0 });

    expect(await removeBannedPassword(dataSource, PASSWORD)).toBe('not_banned');
  });
});

describe.each([
  ['addBannedPassword', addBannedPassword],
  ['removeBannedPassword', removeBannedPassword],
])('%s with a length outside the limits', (_name, change) => {
  it.each([0, 11, 51])(
    'explains the limits for %i characters and leaves the list alone',
    async (length) => {
      const { dataSource, query, remove } = setup();

      await expect(change(dataSource, 'a'.repeat(length))).rejects.toThrow(
        /^A banned password must have 12-50 characters/,
      );
      expect(query).not.toHaveBeenCalled();
      expect(remove).not.toHaveBeenCalled();
    },
  );
});

describe('isBannedPassword', () => {
  it.each([true, false])('answers %s by the key', async (exists) => {
    const { manager, existsBy } = setup({ exists });

    expect(await isBannedPassword(manager, PASSWORD)).toBe(exists);
    expect(existsBy).toHaveBeenCalledExactlyOnceWith({ passwordKey: KEY });
  });
});

describe('passwordArgument', () => {
  it('gives the only argument', () => {
    expect(passwordArgument([PASSWORD], 'banned-password:add')).toBe(PASSWORD);
  });

  it.each([{ args: [] }, { args: ['ala', 'ma', 'kota'] }])(
    'shows the usage, without the arguments, for $args',
    ({ args }) => {
      expect(() => passwordArgument(args, 'banned-password:add')).toThrow(
        new BannedPasswordInputError(
          "Usage: npm run banned-password:add -- '<password>' (exactly one argument, quoted when it has spaces)",
        ),
      );
    },
  );
});

describe('bannedPasswordFailureText', () => {
  it("passes on the operator's own mistake", () => {
    expect(bannedPasswordFailureText(new BannedPasswordInputError('Why'))).toBe(
      'Why',
    );
  });

  it('reduces a database failure to its code', () => {
    const failure = new QueryFailedError(
      `INSERT '${PASSWORD}'`,
      [PASSWORD],
      Object.assign(new Error(PASSWORD), { code: '22001' }),
    );

    expect(bannedPasswordFailureText(failure)).toBe(
      'The script failed (code: 22001)',
    );
  });

  it('reduces any other failure to its class', () => {
    expect(bannedPasswordFailureText(new TypeError(PASSWORD))).toBe(
      'The script failed (code: TypeError)',
    );
  });
});
