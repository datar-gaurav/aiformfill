import { useState } from 'preact/hooks';
import { sendMessage } from '@shared/messages';

export function SecurityView({ onLocked }: { onLocked: () => void }) {
  const [oldPassphrase, setOldPassphrase] = useState('');
  const [newPassphrase, setNewPassphrase] = useState('');
  const [confirmNewPassphrase, setConfirmNewPassphrase] = useState('');
  const [changeError, setChangeError] = useState<string | null>(null);
  const [changeSuccess, setChangeSuccess] = useState(false);

  const [exportPassphrase, setExportPassphrase] = useState('');
  const [exportError, setExportError] = useState<string | null>(null);

  const [importPassphrase, setImportPassphrase] = useState('');
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importMessage, setImportMessage] = useState<string | null>(null);

  const [wipeConfirmText, setWipeConfirmText] = useState('');

  async function handleChangePassphrase(e: Event) {
    e.preventDefault();
    setChangeError(null);
    setChangeSuccess(false);
    if (newPassphrase.length < 8) return setChangeError('New passphrase must be at least 8 characters');
    if (newPassphrase !== confirmNewPassphrase) return setChangeError('New passphrases do not match');
    const resp = await sendMessage({ type: 'CHANGE_PASSPHRASE', oldPassphrase, newPassphrase });
    if (!resp.ok) return setChangeError(resp.error);
    setChangeSuccess(true);
    setOldPassphrase('');
    setNewPassphrase('');
    setConfirmNewPassphrase('');
  }

  async function handleExport() {
    setExportError(null);
    if (!exportPassphrase) return setExportError('Choose a passphrase to protect the export file');
    const resp = await sendMessage<string>({ type: 'EXPORT_VAULT', exportPassphrase });
    if (!resp.ok) return setExportError(resp.error);
    const blob = new Blob([resp.data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aiformfill-export-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setExportPassphrase('');
  }

  async function handleImport() {
    setImportMessage(null);
    if (!importFile || !importPassphrase) return setImportMessage('Choose a file and enter its export passphrase');
    const text = await importFile.text();
    const resp = await sendMessage({ type: 'IMPORT_VAULT', exportPassphrase: importPassphrase, blob: text });
    setImportMessage(resp.ok ? 'Import complete.' : resp.error);
    if (resp.ok) {
      setImportPassphrase('');
      setImportFile(null);
    }
  }

  async function handleWipe() {
    if (wipeConfirmText !== 'DELETE') return;
    await sendMessage({ type: 'WIPE_ALL' });
    onLocked();
  }

  return (
    <div>
      <h2>Security</h2>

      <div class="category-heading">Change passphrase</div>
      <div class="card">
        <form onSubmit={handleChangePassphrase}>
          <div class="form-grid">
            <label>Current</label>
            <input type="password" value={oldPassphrase} onInput={(e) => setOldPassphrase((e.target as HTMLInputElement).value)} />
            <label>New</label>
            <input type="password" value={newPassphrase} onInput={(e) => setNewPassphrase((e.target as HTMLInputElement).value)} />
            <label>Confirm new</label>
            <input
              type="password"
              value={confirmNewPassphrase}
              onInput={(e) => setConfirmNewPassphrase((e.target as HTMLInputElement).value)}
            />
          </div>
          {changeError && <div class="banner error">{changeError}</div>}
          {changeSuccess && <div class="banner success">Passphrase changed.</div>}
          <button class="primary" type="submit">Change passphrase</button>
        </form>
      </div>

      <div class="category-heading">Backup</div>
      <div class="card">
        <p class="muted">
          Export an encrypted copy of your profile and captured records to move to another machine. Nothing is ever
          sent anywhere — this produces a file you save yourself.
        </p>
        <div class="form-grid">
          <label>Export passphrase</label>
          <input type="password" value={exportPassphrase} onInput={(e) => setExportPassphrase((e.target as HTMLInputElement).value)} />
        </div>
        {exportError && <div class="banner error">{exportError}</div>}
        <button class="subtle" onClick={handleExport}>Export…</button>

        <div style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--border)' }}>
          <div class="form-grid">
            <label>Import file</label>
            <input type="file" accept="application/json" onChange={(e) => setImportFile((e.target as HTMLInputElement).files?.[0] ?? null)} />
            <label>Export passphrase</label>
            <input type="password" value={importPassphrase} onInput={(e) => setImportPassphrase((e.target as HTMLInputElement).value)} />
          </div>
          {importMessage && <div class="banner">{importMessage}</div>}
          <button class="subtle" onClick={handleImport}>Import…</button>
        </div>
      </div>

      <div class="category-heading">Danger zone</div>
      <div class="card">
        <p class="muted">
          Permanently deletes your profile, captured records, and settings from this device. This cannot be undone —
          it is also the only way to recover if you forget your passphrase.
        </p>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input placeholder='Type "DELETE" to confirm' value={wipeConfirmText} onInput={(e) => setWipeConfirmText((e.target as HTMLInputElement).value)} />
          <button class="danger" disabled={wipeConfirmText !== 'DELETE'} onClick={handleWipe}>
            Wipe all data
          </button>
        </div>
      </div>
    </div>
  );
}
