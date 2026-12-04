import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Nest token of the deployed version, read once at startup (AppModule).
export const DEPLOYED_VERSION = Symbol('DEPLOYED_VERSION');

// The build part of a release without .deploy-info: local runs, e2e and releases before the file.
export const DEV_VERSION = 'dev';

const SHA_LINE = /^SHA=(.*)$/m;
const SHA_VALUE = /^[0-9a-f]{7,40}$/;
// MAJOR.MINOR.PATCH with an optional pre-release, as `npm version` writes it.
const PACKAGE_VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

// The deployed version as `<package version>+<build>` (semver build metadata), e.g.
// `1.0.0+79acd8a…`: the version from `<dir>/package.json` (prepare-mydevil.mjs copies it into the
// release) and the commit SHA from `<dir>/.deploy-info` (written by deploy.sh; the release
// directory is the working directory under forever), or `dev` without one. Only the SHA= line is
// read: the file also holds BACKUP=<dump path>, which must never reach the public /health. Without
// a readable package version only the build part is given.
export function readDeployedVersion(dir: string = process.cwd()): string {
  const build = readBuild(dir);
  const version = readPackageVersion(dir);
  return version === null ? build : `${version}+${build}`;
}

function readBuild(dir: string): string {
  let text: string;
  try {
    text = readFileSync(join(dir, '.deploy-info'), 'utf8');
  } catch {
    return DEV_VERSION;
  }
  const value = SHA_LINE.exec(text)?.[1]?.trim();
  return value !== undefined && SHA_VALUE.test(value) ? value : DEV_VERSION;
}

function readPackageVersion(dir: string): string | null {
  try {
    const parsed: unknown = JSON.parse(
      readFileSync(join(dir, 'package.json'), 'utf8'),
    );
    const version =
      typeof parsed === 'object' && parsed !== null && 'version' in parsed
        ? parsed.version
        : undefined;
    return typeof version === 'string' && PACKAGE_VERSION.test(version)
      ? version
      : null;
  } catch {
    return null;
  }
}
