// In-memory unlocked key + auto-lock timer. See design.md §6.4.
// The key is never persisted; a service-worker restart or suspend loses it, requiring
// re-unlock. This is intentional.

import type { LockState } from '@shared/types';
import { AUTO_LOCK_ALARM_NAME } from '@shared/constants';

let unlockedKey: CryptoKey | null = null;
let vaultInitialized = false;

export function setVaultInitialized(initialized: boolean): void {
  vaultInitialized = initialized;
}

export function getLockState(): LockState {
  if (!vaultInitialized) return 'uninitialized';
  return unlockedKey ? 'unlocked' : 'locked';
}

export function setUnlockedKey(key: CryptoKey): void {
  unlockedKey = key;
}

export function getUnlockedKey(): CryptoKey | null {
  return unlockedKey;
}

export function lock(): void {
  unlockedKey = null;
  chrome.alarms.clear(AUTO_LOCK_ALARM_NAME);
}

export function scheduleAutoLock(minutes: number): void {
  chrome.alarms.clear(AUTO_LOCK_ALARM_NAME);
  if (minutes <= 0) return;
  chrome.alarms.create(AUTO_LOCK_ALARM_NAME, { delayInMinutes: minutes });
}

export function requireUnlockedKey(): CryptoKey {
  if (!unlockedKey) {
    throw new LockedError();
  }
  return unlockedKey;
}

export class LockedError extends Error {
  code = 'LOCKED';
  constructor() {
    super('Vault is locked');
  }
}
