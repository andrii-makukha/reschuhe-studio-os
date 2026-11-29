import type { MailHealth } from './mail-health-contract';
import type { BackupHealth, StorageHealth } from './storage-health-contract';

export interface SystemHealthReport {
  checkedAt: number;
  storage: StorageHealth;
  backup: BackupHealth;
  mail: MailHealth;
}
