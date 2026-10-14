import 'server-only';

import path from 'node:path';
import { StorageError } from '../storage/storage-error';

export const DATABASE_FILENAME = 'reschuhe-studio.sqlite';

export interface DataSettings {
  readonly applicationRoot: string;
  readonly dataRoot: string;
  readonly databasePath: string;
}

export function isWithin(parent: string, candidate: string): boolean {
  const relative = path.relative(parent, candidate);
  return relative === '' || (!relative.startsWith(`..${path.sep}`)
    && relative !== '..' && !path.isAbsolute(relative));
}

/** Call from 01-Application, as enforced by the npm launch commands. */
export function getDataSettings(
  applicationRoot = process.cwd(),
  environment: Readonly<Record<string, string | undefined>> = process.env,
): DataSettings {
  if (!path.isAbsolute(applicationRoot) || applicationRoot.includes('\0')) {
    throw new StorageError('STORAGE_INVALID_CONFIGURATION');
  }
  const configuredRoot = environment.RS_DATA_ROOT === '' ? undefined : environment.RS_DATA_ROOT;
  if (configuredRoot !== undefined && (!path.isAbsolute(configuredRoot)
    || configuredRoot.includes('\0'))) {
    throw new StorageError('STORAGE_INVALID_CONFIGURATION');
  }
  // Storage paths are resolved at runtime and must not enter the build trace.
  const application = path.resolve(/* turbopackIgnore: true */ applicationRoot);
  const dataRoot = path.resolve(/* turbopackIgnore: true */ configuredRoot
    ?? path.join(application, '..', '02-Studio-Data'));
  // Reject both the application tree and ancestors that contain its source code.
  if (dataRoot === path.parse(dataRoot).root || isWithin(application, dataRoot)
    || isWithin(dataRoot, application)) {
    throw new StorageError('STORAGE_UNSAFE_PATH');
  }
  return Object.freeze({
    applicationRoot: application,
    dataRoot,
    databasePath: path.join(dataRoot, 'Database', DATABASE_FILENAME),
  });
}
