import { useEffect, useState } from 'preact/hooks';
import { sendMessage } from '@shared/messages';
import type { LockState } from '@shared/types';
import { ProfileView } from './views/Profile';
import { RecordsView } from './views/Records';
import { SettingsView } from './views/Settings';
import { SecurityView } from './views/Security';
import './options.css';

type Tab = 'profile' | 'records' | 'settings' | 'security';

function UnlockGate({ lockState, onUnlocked }: { lockState: LockState; onUnlocked: () => void }) {
  const [passphrase, setPassphrase] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: Event) {
    e.preventDefault();
    setError(null);
    if (lockState === 'uninitialized') {
      if (passphrase.length < 8) return setError('Use at least 8 characters');
      if (passphrase !== confirmPassphrase) return setError('Passphrases do not match');
      const resp = await sendMessage({ type: 'SETUP_VAULT', passphrase });
      if (!resp.ok) return setError(resp.error);
      onUnlocked();
    } else {
      const resp = await sendMessage({ type: 'UNLOCK', passphrase });
      if (!resp.ok) return setError(resp.error);
      onUnlocked();
    }
  }

  return (
    <div class="content" style={{ maxWidth: 360, margin: '80px auto' }}>
      <h2>{lockState === 'uninitialized' ? 'Set up AI Form Fill' : 'Unlock AI Form Fill'}</h2>
      {lockState === 'uninitialized' && (
        <p class="muted">
          Your master passphrase encrypts everything stored locally. It is never sent anywhere and cannot be
          recovered if forgotten.
        </p>
      )}
      <form onSubmit={handleSubmit}>
        <input
          type="password"
          placeholder="Passphrase"
          value={passphrase}
          onInput={(e) => setPassphrase((e.target as HTMLInputElement).value)}
          style={{ width: '100%', marginBottom: 8 }}
          autoFocus
        />
        {lockState === 'uninitialized' && (
          <input
            type="password"
            placeholder="Confirm passphrase"
            value={confirmPassphrase}
            onInput={(e) => setConfirmPassphrase((e.target as HTMLInputElement).value)}
            style={{ width: '100%', marginBottom: 8 }}
          />
        )}
        {error && <div class="banner error">{error}</div>}
        <button class="primary" type="submit">{lockState === 'uninitialized' ? 'Create vault' : 'Unlock'}</button>
      </form>
    </div>
  );
}

export function Options() {
  const [tab, setTab] = useState<Tab>('profile');
  const [lockState, setLockState] = useState<LockState | 'loading'>('loading');
  const [connectionError, setConnectionError] = useState<string | null>(null);

  useEffect(() => {
    sendMessage<LockState>({ type: 'GET_LOCK_STATE' }).then((r) => {
      if (r.ok) setLockState(r.data);
      else setConnectionError(r.error);
    });
  }, []);

  if (lockState === 'loading') {
    return (
      <div class="content" style={{ maxWidth: 360, margin: '80px auto' }}>
        {connectionError ? <div class="banner error">{connectionError}</div> : <p class="muted">Loading…</p>}
      </div>
    );
  }

  if (lockState !== 'unlocked') {
    return <UnlockGate lockState={lockState} onUnlocked={() => setLockState('unlocked')} />;
  }

  return (
    <div class="shell">
      <nav class="nav">
        <h1>AI Form Fill</h1>
        {(
          [
            ['profile', 'Profile'],
            ['records', 'Records'],
            ['settings', 'Settings'],
            ['security', 'Security'],
          ] as [Tab, string][]
        ).map(([id, label]) => (
          <button class={tab === id ? 'active' : ''} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </nav>
      <main class="content">
        {tab === 'profile' && <ProfileView />}
        {tab === 'records' && <RecordsView />}
        {tab === 'settings' && <SettingsView />}
        {tab === 'security' && <SecurityView onLocked={() => setLockState('locked')} />}
      </main>
    </div>
  );
}
