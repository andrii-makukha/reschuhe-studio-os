export interface StorageHealth {
  state: 'available' | 'unavailable';
  checkedAt: number;
}

export interface BackupHealth {
  state: 'verified' | 'due' | 'unknown' | 'attention';
  /** Time recorded after the isolated restore of a local snapshot. */
  lastVerifiedAt: number | null;
  /** Time a current problem was observed, distinct from the unknown time it began. */
  detectedAt: number | null;
  issue: 'unreadable' | 'missing' | 'changed' | 'unverified' | null;
  reviewIntervalDays: number;
}
