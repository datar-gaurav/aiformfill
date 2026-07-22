import type { AttributeCategory, Settings } from './types';

export const DEFAULT_SETTINGS: Settings = {
  ollama: {
    endpoint: 'http://localhost:11434',
    model: '',
    enabled: true,
    timeoutMs: 20000,
  },
  security: {
    autoLockMinutes: 15,
    requireConfirmSensitive: true,
  },
  defaults: {
    autofill: 'ask',
    captureEnabled: false,
  },
};

export const PBKDF2_ITERATIONS = 210_000;
export const AUTO_LOCK_ALARM_NAME = 'aiff-auto-lock';

// Seed template offered when the profile is empty. Payment attributes are intentionally
// excluded by default (design.md §5.1, §17.2) — the user can add them manually.
export const SEED_ATTRIBUTES: { key: string; label: string; category: AttributeCategory; sensitive: boolean }[] = [
  { key: 'firstName', label: 'First name', category: 'personal', sensitive: false },
  { key: 'lastName', label: 'Last name', category: 'personal', sensitive: false },
  { key: 'fullName', label: 'Full name', category: 'personal', sensitive: false },
  { key: 'email', label: 'Email', category: 'contact', sensitive: false },
  { key: 'phone', label: 'Phone', category: 'contact', sensitive: false },
  { key: 'address.line1', label: 'Address line 1', category: 'address', sensitive: false },
  { key: 'address.line2', label: 'Address line 2', category: 'address', sensitive: false },
  { key: 'address.city', label: 'City', category: 'address', sensitive: false },
  { key: 'address.state', label: 'State / province', category: 'address', sensitive: false },
  { key: 'address.postalCode', label: 'Postal code', category: 'address', sensitive: false },
  { key: 'address.country', label: 'Country', category: 'address', sensitive: false },
  { key: 'company', label: 'Company', category: 'employment', sensitive: false },
  { key: 'jobTitle', label: 'Job title', category: 'employment', sensitive: false },
  { key: 'website', label: 'Website', category: 'contact', sensitive: false },
  { key: 'dateOfBirth', label: 'Date of birth', category: 'identity', sensitive: true },
];

export const STORAGE_KEYS = {
  salt: 'aiff.vault.salt',
  vaultCheck: 'aiff.vault.check',
  profileEnvelope: 'aiff.vault.profile',
  settings: 'aiff.settings',
  siteSettings: 'aiff.siteSettings',
} as const;
