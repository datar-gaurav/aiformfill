import { useEffect, useState } from 'preact/hooks';
import { sendMessage } from '@shared/messages';
import type { AutofillMode, LockState, SiteSetting } from '@shared/types';
import './popup.css';

function useActiveTab() {
  const [tab, setTab] = useState<chrome.tabs.Tab | null>(null);
  useEffect(() => {
    chrome.tabs.query({ active: true, currentWindow: true }).then(([t]) => setTab(t ?? null));
  }, []);
  return tab;
}

function originOf(url: string | undefined): string {
  if (!url) return '';
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}

export function Popup() {
  const tab = useActiveTab();
  const origin = originOf(tab?.url);

  const [lockState, setLockState] = useState<LockState | 'loading'>('loading');
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [passphrase, setPassphrase] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [siteSetting, setSiteSetting] = useState<SiteSetting | null>(null);
  const [ollamaReachable, setOllamaReachable] = useState(true);
  const [fillStatus, setFillStatus] = useState<string | null>(null);

  useEffect(() => {
    sendMessage<LockState>({ type: 'GET_LOCK_STATE' }).then((r) => {
      if (r.ok) setLockState(r.data);
      else setConnectionError(r.error);
    });
    sendMessage({ type: 'TEST_OLLAMA' }).then((r) => {
      if (r.ok) setOllamaReachable((r.data as { ok: boolean }).ok);
    });
  }, []);

  useEffect(() => {
    if (!origin || lockState !== 'unlocked') return;
    sendMessage<SiteSetting>({ type: 'GET_SITE_SETTING', origin }).then((r) => r.ok && setSiteSetting(r.data));
  }, [origin, lockState]);

  async function handleUnlock(e: Event) {
    e.preventDefault();
    setAuthError(null);
    const resp = await sendMessage({ type: 'UNLOCK', passphrase });
    if (!resp.ok) {
      setAuthError(resp.error);
      return;
    }
    setLockState('unlocked');
    setPassphrase('');
  }

  async function handleSetup(e: Event) {
    e.preventDefault();
    setAuthError(null);
    if (passphrase.length < 8) {
      setAuthError('Use at least 8 characters');
      return;
    }
    if (passphrase !== confirmPassphrase) {
      setAuthError('Passphrases do not match');
      return;
    }
    const resp = await sendMessage({ type: 'SETUP_VAULT', passphrase });
    if (!resp.ok) {
      setAuthError(resp.error);
      return;
    }
    setLockState('unlocked');
    setPassphrase('');
    setConfirmPassphrase('');
  }

  async function handleLock() {
    await sendMessage({ type: 'LOCK' });
    setLockState('locked');
  }

  async function handleFill() {
    if (!tab?.id) return;
    setFillStatus('Filling…');
    const resp = await sendMessage({ type: 'TRIGGER_FILL', tabId: tab.id });
    setFillStatus(resp.ok ? 'Done' : resp.error);
    setTimeout(() => setFillStatus(null), 2500);
  }

  async function updateSiteSetting(patch: Partial<SiteSetting>) {
    if (!origin) return;
    const next: SiteSetting = {
      origin,
      autofill: siteSetting?.autofill ?? 'ask',
      captureEnabled: siteSetting?.captureEnabled ?? false,
      ...patch,
    };
    setSiteSetting(next);
    await sendMessage({ type: 'SAVE_SITE_SETTING', setting: next });
  }

  if (lockState === 'loading') {
    return (
      <div class="popup">
        <div class="title">AI Form Fill</div>
        {connectionError ? <div class="banner">{connectionError}</div> : <p class="origin">Loading…</p>}
      </div>
    );
  }

  if (lockState === 'uninitialized') {
    return (
      <div class="popup">
        <div class="title">Set up AI Form Fill</div>
        <p style={{ color: 'var(--muted)', fontSize: 12 }}>
          Choose a master passphrase. It encrypts everything stored locally and is never sent anywhere — if you
          forget it, your data cannot be recovered.
        </p>
        <form onSubmit={handleSetup}>
          <input
            type="password"
            placeholder="New passphrase"
            value={passphrase}
            onInput={(e) => setPassphrase((e.target as HTMLInputElement).value)}
            style={{ width: '100%', marginBottom: 8 }}
          />
          <input
            type="password"
            placeholder="Confirm passphrase"
            value={confirmPassphrase}
            onInput={(e) => setConfirmPassphrase((e.target as HTMLInputElement).value)}
            style={{ width: '100%', marginBottom: 8 }}
          />
          {authError && <div class="banner">{authError}</div>}
          <button class="primary" type="submit">Create vault</button>
        </form>
      </div>
    );
  }

  if (lockState === 'locked') {
    return (
      <div class="popup">
        <div class="row">
          <span class="title">AI Form Fill</span>
          <span class="status-locked">Locked</span>
        </div>
        <form onSubmit={handleUnlock}>
          <input
            type="password"
            placeholder="Passphrase"
            value={passphrase}
            onInput={(e) => setPassphrase((e.target as HTMLInputElement).value)}
            style={{ width: '100%', marginBottom: 8 }}
            autoFocus
          />
          {authError && <div class="banner">{authError}</div>}
          <button class="primary" type="submit">Unlock</button>
        </form>
      </div>
    );
  }

  return (
    <div class="popup">
      <div class="row">
        <span class="title">AI Form Fill</span>
        <span class="status-unlocked">Unlocked</span>
      </div>
      {!ollamaReachable && <div class="banner">Using heuristics only — Ollama not reachable</div>}
      <div class="origin">{origin || 'No active page'}</div>

      <button class="primary" onClick={handleFill} disabled={!origin} style={{ margin: '10px 0' }}>
        {fillStatus ?? 'Fill this page'}
      </button>

      {origin && siteSetting && (
        <>
          <label class="toggle">
            Autofill on this site
            <select
              value={siteSetting.autofill}
              onChange={(e) => updateSiteSetting({ autofill: (e.target as HTMLSelectElement).value as AutofillMode })}
            >
              <option value="ask">Ask</option>
              <option value="auto">Auto</option>
              <option value="never">Never</option>
            </select>
          </label>
          <label class="toggle">
            Capture what I type here
            <input
              type="checkbox"
              checked={siteSetting.captureEnabled}
              onChange={(e) => updateSiteSetting({ captureEnabled: (e.target as HTMLInputElement).checked })}
            />
          </label>
        </>
      )}

      <div class="row" style={{ marginTop: 12 }}>
        <button class="link" onClick={() => chrome.runtime.openOptionsPage()}>Manage profile & settings</button>
        <button class="link" onClick={handleLock}>Lock</button>
      </div>
    </div>
  );
}
