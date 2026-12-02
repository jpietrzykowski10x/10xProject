// The shared frame of banned-password:add and banned-password:remove. Like the role scripts it does
// not boot Nest, so .env is loaded when present (locally); on the server the variables are
// exported. Any error ends with exit code 1; a run that changes nothing is not an error. The
// password is never printed, nor is any message that could quote it.
import { existsSync } from 'node:fs';
import { DataSource } from 'typeorm';
import {
  addBannedPassword,
  bannedPasswordFailureText,
  type BanResult,
  passwordArgument,
  removeBannedPassword,
  type UnbanResult,
} from '../auth/banned-password-list.js';
import { BannedPassword } from '../auth/entities/banned-password.entity.js';
import { validateEnv } from '../config/env.js';
import { buildDatabaseOptions } from '../database/database.options.js';

export type BannedPasswordAction = 'add' | 'remove';

const ACTIONS = {
  add: addBannedPassword,
  remove: removeBannedPassword,
} as const;

// What the console says, by what the script did.
const DONE: Record<BanResult | UnbanResult, string> = {
  banned: 'Password added to the banned list',
  already_banned: 'Password was already on the banned list',
  unbanned: 'Password removed from the banned list',
  not_banned: 'Password was not on the banned list',
};

async function main(
  action: BannedPasswordAction,
  script: string,
): Promise<void> {
  const password = passwordArgument(process.argv.slice(2), script);

  if (existsSync('.env')) {
    process.loadEnvFile('.env');
  }

  const dataSource = new DataSource({
    ...buildDatabaseOptions(validateEnv(process.env), 'app'),
    // This script must never change the schema, whatever the environment says.
    synchronize: false,
    entities: [BannedPassword],
  });
  await dataSource.initialize();
  try {
    console.log(DONE[await ACTIONS[action](dataSource, password)]);
  } finally {
    await dataSource.destroy();
  }
}

// `script` is the npm script name, shown in the usage line.
export async function runBannedPasswordScript(
  action: BannedPasswordAction,
  script: string,
): Promise<void> {
  try {
    await main(action, script);
  } catch (error) {
    console.error(bannedPasswordFailureText(error));
    process.exitCode = 1;
  }
}
