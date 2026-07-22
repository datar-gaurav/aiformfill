// Service worker entry point: message router, lock lifecycle, fill orchestration.
// See design.md §2, §9, §14 (Phase 1-2).

import contentScriptPath from '../content/content-script?script';
import type { Msg, Resp } from '@shared/messages';
import { err, ok } from '@shared/messages';
import type { CapturedRecord, FillPlan, Profile, SiteSetting } from '@shared/types';
import { AUTO_LOCK_ALARM_NAME } from '@shared/constants';
import { decryptJson, deriveKey, encryptJson, generateSalt, makeVaultCheck, verifyVaultCheck } from './crypto';
import {
  deleteRecord,
  getProfile,
  getSalt,
  getSettings,
  getSiteSettings,
  getVaultCheck,
  listRecords,
  saveProfile,
  saveRecord,
  saveSettings,
  saveSiteSetting,
  setSalt,
  setVaultCheck,
  wipeAllData,
} from './storage';
import { getLockState, lock, scheduleAutoLock, setUnlockedKey, setVaultInitialized, LockedError } from './session';
import { buildFillPlan } from './matcher';
import { testConnection, listModels } from './ollama';

async function initLockState(): Promise<void> {
  const check = await getVaultCheck();
  setVaultInitialized(check !== null);
}
void initLockState();

function originFromUrl(url: string | undefined): string {
  if (!url) return '';
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}

async function siteSettingFor(origin: string): Promise<SiteSetting> {
  const all = await getSiteSettings();
  if (all[origin]) return all[origin];
  const settings = await getSettings();
  return { origin, autofill: settings.defaults.autofill, captureEnabled: settings.defaults.captureEnabled };
}

/** Opt-in per-site capture: requests a scoped host permission and registers a persistent
 * content script for that origin only. Disabling reverses both. See design.md §12. */
async function setCaptureForOrigin(origin: string, enabled: boolean): Promise<void> {
  const scriptId = `aiff-capture-${origin}`;
  const originPattern = `${origin}/*`;

  if (enabled) {
    const granted = await chrome.permissions.request({ origins: [originPattern] });
    if (!granted) throw new Error('Permission was not granted for this site');
    try {
      await chrome.scripting.registerContentScripts([
        { id: scriptId, matches: [originPattern], js: [contentScriptPath], runAt: 'document_idle' },
      ]);
    } catch {
      await chrome.scripting.updateContentScripts([
        { id: scriptId, matches: [originPattern], js: [contentScriptPath], runAt: 'document_idle' },
      ]);
    }
  } else {
    await chrome.scripting.unregisterContentScripts({ ids: [scriptId] }).catch(() => {});
    await chrome.permissions.remove({ origins: [originPattern] }).catch(() => {});
  }
}

async function handleTriggerFill(tabId: number): Promise<Resp> {
  const tab = await chrome.tabs.get(tabId);
  const origin = originFromUrl(tab.url);
  if (!origin) return err('Cannot fill this page', 'INVALID_ORIGIN');

  const siteSetting = await siteSettingFor(origin);
  if (siteSetting.autofill === 'never') {
    return err('Autofill is disabled for this site', 'AUTOFILL_DISABLED');
  }

  await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: [contentScriptPath] });

  const scanResp = (await chrome.tabs.sendMessage(tabId, { type: 'DO_SCAN' } satisfies Msg)) as Resp<{
    fields: import('@shared/types').FieldDescriptor[];
  }>;
  if (!scanResp.ok) return scanResp;

  const profile = await getProfile();
  const settings = await getSettings();
  const plan = await buildFillPlan(scanResp.data.fields, profile.attributes, settings.ollama);

  if (plan.items.length === 0) {
    return err('No matching fields found to fill', 'NO_MATCHES');
  }

  const sensitiveItems = plan.items.filter((i) => i.sensitive);
  const safeItems = plan.items.filter((i) => !i.sensitive);

  const needsConfirm = siteSetting.autofill === 'ask';
  const needsSensitiveConfirm = settings.security.requireConfirmSensitive && sensitiveItems.length > 0;

  if (needsConfirm) {
    await chrome.tabs.sendMessage(tabId, {
      type: 'SHOW_OVERLAY',
      payload: { kind: 'fill-confirm', plan },
    } satisfies Msg);
    return ok({ awaitingConfirmation: true });
  }

  if (safeItems.length > 0) {
    await chrome.tabs.sendMessage(tabId, { type: 'APPLY_FILL', plan: { items: safeItems, unmatched: plan.unmatched } } satisfies Msg);
  }
  if (needsSensitiveConfirm) {
    await chrome.tabs.sendMessage(tabId, {
      type: 'SHOW_OVERLAY',
      payload: { kind: 'sensitive-confirm', plan: { items: sensitiveItems, unmatched: [] } },
    } satisfies Msg);
  } else if (sensitiveItems.length > 0) {
    await chrome.tabs.sendMessage(tabId, { type: 'APPLY_FILL', plan: { items: sensitiveItems, unmatched: [] } } satisfies Msg);
  }

  return ok({ awaitingConfirmation: needsSensitiveConfirm });
}

async function handleConfirmApplyFill(tabId: number | undefined, plan: FillPlan): Promise<Resp> {
  if (!tabId) return err('Missing tab', 'NO_TAB');
  await chrome.tabs.sendMessage(tabId, { type: 'APPLY_FILL', plan } satisfies Msg);
  return ok(undefined);
}

async function handleCaptureSubmit(origin: string, record: Omit<CapturedRecord, 'id' | 'createdAt' | 'reviewed'>): Promise<Resp> {
  const siteSetting = await siteSettingFor(origin);
  if (!siteSetting.captureEnabled) return ok(undefined);
  const full: CapturedRecord = {
    ...record,
    id: crypto.randomUUID(),
    createdAt: Date.now(),
    reviewed: false,
  };
  await saveRecord(full);
  return ok(undefined);
}

async function handlePromoteRecord(id: string): Promise<Resp> {
  const records = await listRecords();
  const record = records.find((r) => r.id === id);
  if (!record) return err('Record not found', 'NOT_FOUND');

  const profile = await getProfile();
  const now = Date.now();
  for (const field of record.fields) {
    if (!field.mappedAttributeKey) continue;
    const existing = profile.attributes.find((a) => a.key === field.mappedAttributeKey);
    if (existing) {
      existing.value = field.value;
      existing.updatedAt = now;
    } else {
      profile.attributes.push({
        id: crypto.randomUUID(),
        category: 'custom',
        key: field.mappedAttributeKey,
        label: field.label,
        value: field.value,
        sensitive: false,
        updatedAt: now,
      });
    }
  }
  await saveProfile(profile);
  record.reviewed = true;
  await saveRecord(record);
  return ok(undefined);
}

async function handleChangePassphrase(oldPassphrase: string, newPassphrase: string): Promise<Resp> {
  const salt = await getSalt();
  const check = await getVaultCheck();
  if (!salt || !check) return err('Vault not set up', 'UNINITIALIZED');
  const oldKey = await deriveKey(oldPassphrase, salt);
  if (!(await verifyVaultCheck(oldKey, check))) return err('Incorrect current passphrase', 'WRONG_PASSPHRASE');

  const profile = await getProfile();
  const records = await listRecords();

  const newSalt = generateSalt();
  const newKey = await deriveKey(newPassphrase, newSalt);
  await setSalt(newSalt);
  await setVaultCheck(await makeVaultCheck(newKey));
  setUnlockedKey(newKey);
  await saveProfile(profile);
  for (const record of records) await saveRecord(record);
  return ok(undefined);
}

interface ExportPayload {
  profile: Profile;
  records: CapturedRecord[];
}

async function handleExportVault(exportPassphrase: string): Promise<Resp<string>> {
  const profile = await getProfile();
  const records = await listRecords();
  const salt = generateSalt();
  const key = await deriveKey(exportPassphrase, salt);
  const envelope = await encryptJson(key, { profile, records } satisfies ExportPayload);
  let saltBinary = '';
  for (const b of salt) saltBinary += String.fromCharCode(b);
  return ok(JSON.stringify({ v: 1, salt: btoa(saltBinary), envelope }));
}

async function handleImportVault(exportPassphrase: string, blob: string): Promise<Resp> {
  const parsed = JSON.parse(blob) as { v: 1; salt: string; envelope: import('@shared/types').Envelope };
  const salt = Uint8Array.from(atob(parsed.salt), (c) => c.charCodeAt(0));
  const key = await deriveKey(exportPassphrase, salt);
  let payload: ExportPayload;
  try {
    payload = await decryptJson<ExportPayload>(key, parsed.envelope);
  } catch {
    return err('Incorrect export passphrase or corrupted file', 'BAD_IMPORT');
  }

  const currentProfile = await getProfile();
  const byKey = new Map(currentProfile.attributes.map((a) => [a.key, a]));
  for (const incoming of payload.profile.attributes) {
    const existing = byKey.get(incoming.key);
    if (!existing || incoming.updatedAt > existing.updatedAt) byKey.set(incoming.key, incoming);
  }
  await saveProfile({ version: 1, attributes: Array.from(byKey.values()) });

  const existingRecordIds = new Set((await listRecords()).map((r) => r.id));
  for (const record of payload.records) {
    if (!existingRecordIds.has(record.id)) await saveRecord(record);
  }
  return ok(undefined);
}

async function route(msg: Msg, sender: chrome.runtime.MessageSender): Promise<Resp> {
  switch (msg.type) {
    case 'SETUP_VAULT': {
      const salt = generateSalt();
      await setSalt(salt);
      const key = await deriveKey(msg.passphrase, salt);
      const check = await makeVaultCheck(key);
      await setVaultCheck(check);
      setVaultInitialized(true);
      setUnlockedKey(key);
      await saveProfile({ version: 1, attributes: [] });
      const settings = await getSettings();
      scheduleAutoLock(settings.security.autoLockMinutes);
      return ok(undefined);
    }
    case 'UNLOCK': {
      const salt = await getSalt();
      const check = await getVaultCheck();
      if (!salt || !check) return err('Vault not set up', 'UNINITIALIZED');
      const key = await deriveKey(msg.passphrase, salt);
      const valid = await verifyVaultCheck(key, check);
      if (!valid) return err('Incorrect passphrase', 'WRONG_PASSPHRASE');
      setUnlockedKey(key);
      const settings = await getSettings();
      scheduleAutoLock(settings.security.autoLockMinutes);
      return ok(undefined);
    }
    case 'LOCK': {
      lock();
      return ok(undefined);
    }
    case 'GET_LOCK_STATE':
      return ok(getLockState());
    case 'GET_PROFILE':
      return ok(await getProfile());
    case 'SAVE_PROFILE':
      await saveProfile(msg.profile as Profile);
      return ok(undefined);
    case 'LIST_RECORDS':
      return ok(await listRecords());
    case 'SAVE_RECORD':
      await saveRecord(msg.record);
      return ok(undefined);
    case 'DELETE_RECORD':
      await deleteRecord(msg.id);
      return ok(undefined);
    case 'PROMOTE_RECORD':
      return handlePromoteRecord(msg.id);
    case 'GET_SETTINGS':
      return ok(await getSettings());
    case 'SAVE_SETTINGS':
      await saveSettings(msg.settings);
      scheduleAutoLock(msg.settings.security.autoLockMinutes);
      return ok(undefined);
    case 'GET_SITE_SETTING':
      return ok(await siteSettingFor(msg.origin));
    case 'LIST_SITE_SETTINGS':
      return ok(await getSiteSettings());
    case 'SAVE_SITE_SETTING': {
      const previous = (await getSiteSettings())[msg.setting.origin];
      if (previous?.captureEnabled !== msg.setting.captureEnabled) {
        await setCaptureForOrigin(msg.setting.origin, msg.setting.captureEnabled);
      }
      await saveSiteSetting(msg.setting);
      return ok(undefined);
    }
    case 'TEST_OLLAMA': {
      const settings = await getSettings();
      return ok(await testConnection(settings.ollama));
    }
    case 'LIST_MODELS': {
      const settings = await getSettings();
      return ok(await listModels(settings.ollama));
    }
    case 'TRIGGER_FILL':
      return handleTriggerFill(msg.tabId);
    case 'CONFIRM_APPLY_FILL':
      return handleConfirmApplyFill(sender.tab?.id, msg.plan);
    case 'CAPTURE_SUBMIT':
      return handleCaptureSubmit(originFromUrl(sender.tab?.url), msg.record);
    case 'SCAN_RESULT':
      // Reserved for future proactive capture-matching use; no-op for now.
      return ok(undefined);
    case 'CHANGE_PASSPHRASE':
      return handleChangePassphrase(msg.oldPassphrase, msg.newPassphrase);
    case 'WIPE_ALL':
      await wipeAllData();
      lock();
      setVaultInitialized(false);
      return ok(undefined);
    case 'EXPORT_VAULT':
      return handleExportVault(msg.exportPassphrase);
    case 'IMPORT_VAULT':
      return handleImportVault(msg.exportPassphrase, msg.blob);
    default:
      return err(`Unhandled message type: ${(msg as Msg).type}`, 'UNHANDLED');
  }
}

chrome.runtime.onMessage.addListener((msg: Msg, sender, sendResponse) => {
  route(msg, sender)
    .catch((e) => (e instanceof LockedError ? err(e.message, e.code) : err(e instanceof Error ? e.message : String(e))))
    .then(sendResponse);
  return true; // keep the message channel open for the async response
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === AUTO_LOCK_ALARM_NAME) lock();
});
