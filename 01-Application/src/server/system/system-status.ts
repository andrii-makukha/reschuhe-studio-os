import 'server-only';

import { getDataSettings } from '../config/data-settings';
import { checkStorageHealth } from '../storage/storage-service';
import { checkDatabaseHealth } from '../database/database-health';

export interface SystemStatus {
  readonly application: true;
  readonly storage: boolean;
  readonly database: boolean;
}

/** Serializable public status only; no path, SQL, exception or configuration leakage. */
export function getSystemStatus(): SystemStatus {
  try {
    const settings = getDataSettings();
    const storage = checkStorageHealth(settings);
    return { application: true, storage, database: storage && checkDatabaseHealth(settings) };
  } catch {
    return { application: true, storage: false, database: false };
  }
}
