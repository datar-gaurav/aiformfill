// Typed message contract for chrome.runtime.sendMessage / chrome.tabs.sendMessage.
// See design.md §9.

import type {
  CapturedRecord,
  FieldDescriptor,
  FillPlan,
  OverlayPayload,
  Profile,
  Settings,
  SiteSetting,
} from './types';

export type Msg =
  // content -> background
  | { type: 'SCAN_RESULT'; tabId: number; fields: FieldDescriptor[] }
  | { type: 'REQUEST_FILL_PLAN'; fields: FieldDescriptor[]; origin: string }
  | { type: 'CAPTURE_SUBMIT'; record: Omit<CapturedRecord, 'id' | 'createdAt' | 'reviewed'> }
  | { type: 'CONFIRM_APPLY_FILL'; plan: FillPlan }
  // background -> content (request/response, content replies with fields)
  | { type: 'DO_SCAN' }
  | { type: 'APPLY_FILL'; plan: FillPlan }
  | { type: 'SHOW_OVERLAY'; payload: OverlayPayload }
  // popup/options -> background
  | { type: 'UNLOCK'; passphrase: string }
  | { type: 'SETUP_VAULT'; passphrase: string }
  | { type: 'LOCK' }
  | { type: 'GET_LOCK_STATE' }
  | { type: 'GET_PROFILE' }
  | { type: 'SAVE_PROFILE'; profile: Profile }
  | { type: 'LIST_RECORDS' }
  | { type: 'SAVE_RECORD'; record: CapturedRecord }
  | { type: 'DELETE_RECORD'; id: string }
  | { type: 'PROMOTE_RECORD'; id: string }
  | { type: 'GET_SETTINGS' }
  | { type: 'SAVE_SETTINGS'; settings: Settings }
  | { type: 'GET_SITE_SETTING'; origin: string }
  | { type: 'LIST_SITE_SETTINGS' }
  | { type: 'SAVE_SITE_SETTING'; setting: SiteSetting }
  | { type: 'TEST_OLLAMA' }
  | { type: 'LIST_MODELS' }
  | { type: 'TRIGGER_FILL'; tabId: number }
  | { type: 'CHANGE_PASSPHRASE'; oldPassphrase: string; newPassphrase: string }
  | { type: 'WIPE_ALL' }
  | { type: 'EXPORT_VAULT'; exportPassphrase: string }
  | { type: 'IMPORT_VAULT'; exportPassphrase: string; blob: string };

export type MsgType = Msg['type'];

export type Resp<T = unknown> = { ok: true; data: T } | { ok: false; error: string; code?: string };

export function ok<T>(data: T): Resp<T> {
  return { ok: true, data };
}

export function err(error: string, code?: string): Resp<never> {
  return { ok: false, error, code };
}

const CONNECTION_RETRY_DELAYS_MS = [100, 300, 600];

/**
 * chrome.runtime.sendMessage rejects with "Could not establish connection. Receiving end
 * does not exist." when the MV3 service worker hasn't woken up yet (a common race right
 * after an extension page opens). Retry briefly before surfacing an error.
 */
export async function sendMessage<T = unknown>(msg: Msg): Promise<Resp<T>> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= CONNECTION_RETRY_DELAYS_MS.length; attempt++) {
    try {
      return (await chrome.runtime.sendMessage(msg)) as Resp<T>;
    } catch (e) {
      lastError = e;
      const delay = CONNECTION_RETRY_DELAYS_MS[attempt];
      if (delay === undefined) break;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  return err(lastError instanceof Error ? lastError.message : String(lastError), 'NO_CONNECTION');
}

export function sendToTab<T = unknown>(tabId: number, msg: Msg): Promise<Resp<T>> {
  return chrome.tabs.sendMessage(tabId, msg) as Promise<Resp<T>>;
}
