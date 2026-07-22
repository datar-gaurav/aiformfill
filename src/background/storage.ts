// Encrypted storage abstraction: profile + settings in chrome.storage.local (small,
// single-blob), captured records in IndexedDB (one encrypted envelope per record so they
// can be added/removed independently). See design.md §5, §6.3.

import type { CapturedRecord, Envelope, Profile, Settings, SiteSetting } from '@shared/types';
import { DEFAULT_SETTINGS, STORAGE_KEYS } from '@shared/constants';
import { decryptJson, encryptJson } from './crypto';
import { requireUnlockedKey } from './session';

// ---- chrome.storage.local (unencrypted: salt, vault check, settings, site settings) ----

export async function getSalt(): Promise<Uint8Array | null> {
  const res = await chrome.storage.local.get(STORAGE_KEYS.salt);
  const b64 = res[STORAGE_KEYS.salt] as string | undefined;
  if (!b64) return null;
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

export async function setSalt(salt: Uint8Array): Promise<void> {
  let binary = '';
  for (const b of salt) binary += String.fromCharCode(b);
  await chrome.storage.local.set({ [STORAGE_KEYS.salt]: btoa(binary) });
}

export async function getVaultCheck(): Promise<Envelope | null> {
  const res = await chrome.storage.local.get(STORAGE_KEYS.vaultCheck);
  return (res[STORAGE_KEYS.vaultCheck] as Envelope | undefined) ?? null;
}

export async function setVaultCheck(envelope: Envelope): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEYS.vaultCheck]: envelope });
}

export async function getSettings(): Promise<Settings> {
  const res = await chrome.storage.local.get(STORAGE_KEYS.settings);
  return (res[STORAGE_KEYS.settings] as Settings | undefined) ?? DEFAULT_SETTINGS;
}

export async function saveSettings(settings: Settings): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEYS.settings]: settings });
}

export async function getSiteSettings(): Promise<Record<string, SiteSetting>> {
  const res = await chrome.storage.local.get(STORAGE_KEYS.siteSettings);
  return (res[STORAGE_KEYS.siteSettings] as Record<string, SiteSetting> | undefined) ?? {};
}

export async function saveSiteSetting(setting: SiteSetting): Promise<void> {
  const all = await getSiteSettings();
  all[setting.origin] = setting;
  await chrome.storage.local.set({ [STORAGE_KEYS.siteSettings]: all });
}

// ---- Encrypted profile (chrome.storage.local, single blob) ----

const EMPTY_PROFILE: Profile = { version: 1, attributes: [] };

export async function getProfile(): Promise<Profile> {
  const key = requireUnlockedKey();
  const res = await chrome.storage.local.get(STORAGE_KEYS.profileEnvelope);
  const envelope = res[STORAGE_KEYS.profileEnvelope] as Envelope | undefined;
  if (!envelope) return EMPTY_PROFILE;
  return decryptJson<Profile>(key, envelope);
}

export async function saveProfile(profile: Profile): Promise<void> {
  const key = requireUnlockedKey();
  const envelope = await encryptJson(key, profile);
  await chrome.storage.local.set({ [STORAGE_KEYS.profileEnvelope]: envelope });
}

// ---- Encrypted captured records (IndexedDB, one envelope per record) ----

const DB_NAME = 'aiformfill';
const DB_VERSION = 1;
const RECORDS_STORE = 'records';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(RECORDS_STORE)) {
        db.createObjectStore(RECORDS_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

interface StoredRecordRow {
  id: string;
  origin: string;
  createdAt: number;
  envelope: Envelope;
}

export async function listRecords(): Promise<CapturedRecord[]> {
  const key = requireUnlockedKey();
  const db = await openDb();
  const rows = await new Promise<StoredRecordRow[]>((resolve, reject) => {
    const tx = db.transaction(RECORDS_STORE, 'readonly');
    const req = tx.objectStore(RECORDS_STORE).getAll();
    req.onsuccess = () => resolve(req.result as StoredRecordRow[]);
    req.onerror = () => reject(req.error);
  });
  const records = await Promise.all(rows.map((row) => decryptJson<CapturedRecord>(key, row.envelope)));
  return records.sort((a, b) => b.createdAt - a.createdAt);
}

export async function saveRecord(record: CapturedRecord): Promise<void> {
  const key = requireUnlockedKey();
  const envelope = await encryptJson(key, record);
  const row: StoredRecordRow = { id: record.id, origin: record.origin, createdAt: record.createdAt, envelope };
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(RECORDS_STORE, 'readwrite');
    tx.objectStore(RECORDS_STORE).put(row);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteRecord(id: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(RECORDS_STORE, 'readwrite');
    tx.objectStore(RECORDS_STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function wipeAllData(): Promise<void> {
  await chrome.storage.local.clear();
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(RECORDS_STORE, 'readwrite');
    tx.objectStore(RECORDS_STORE).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
