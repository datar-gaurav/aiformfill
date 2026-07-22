import { useEffect, useState } from 'preact/hooks';
import { sendMessage } from '@shared/messages';
import type { AutofillMode, Settings, SiteSetting } from '@shared/types';
import { DEFAULT_SETTINGS } from '@shared/constants';

export function SettingsView() {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [models, setModels] = useState<string[]>([]);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [siteSettings, setSiteSettings] = useState<Record<string, SiteSetting>>({});

  useEffect(() => {
    sendMessage<Settings>({ type: 'GET_SETTINGS' }).then((r) => r.ok && setSettings(r.data));
    sendMessage<Record<string, SiteSetting>>({ type: 'LIST_SITE_SETTINGS' }).then((r) => r.ok && setSiteSettings(r.data));
  }, []);

  async function persist(next: Settings) {
    setSettings(next);
    await sendMessage({ type: 'SAVE_SETTINGS', settings: next });
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  }

  async function handleTestConnection() {
    setTestResult('Testing…');
    const resp = await sendMessage<{ ok: boolean; models: { name: string }[]; error?: string }>({ type: 'TEST_OLLAMA' });
    if (!resp.ok || !resp.data.ok) {
      setTestResult(`Could not reach Ollama: ${resp.ok ? resp.data.error : resp.error}`);
      setModels([]);
      return;
    }
    setModels(resp.data.models.map((m) => m.name));
    setTestResult(`Connected. ${resp.data.models.length} model(s) available.`);
  }

  async function updateSiteSetting(origin: string, patch: Partial<SiteSetting>) {
    const base: SiteSetting = siteSettings[origin] ?? { origin, autofill: 'ask', captureEnabled: false };
    const next: SiteSetting = { ...base, ...patch };
    setSiteSettings((prev) => ({ ...prev, [origin]: next }));
    await sendMessage({ type: 'SAVE_SITE_SETTING', setting: next });
  }

  return (
    <div>
      <h2>Settings</h2>
      {saved && <div class="banner success">Saved</div>}

      <div class="category-heading">Ollama</div>
      <div class="card">
        <div class="form-grid">
          <label>Enabled</label>
          <input
            type="checkbox"
            checked={settings.ollama.enabled}
            onChange={(e) => persist({ ...settings, ollama: { ...settings.ollama, enabled: (e.target as HTMLInputElement).checked } })}
          />
          <label>Endpoint</label>
          <input
            value={settings.ollama.endpoint}
            onChange={(e) => persist({ ...settings, ollama: { ...settings.ollama, endpoint: (e.target as HTMLInputElement).value } })}
          />
          <label>Model</label>
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              style={{ flex: 1 }}
              placeholder="e.g. llama3.1:8b"
              value={settings.ollama.model}
              onChange={(e) => persist({ ...settings, ollama: { ...settings.ollama, model: (e.target as HTMLInputElement).value } })}
              list="aiff-model-list"
            />
            <datalist id="aiff-model-list">
              {models.map((m) => (
                <option value={m} key={m} />
              ))}
            </datalist>
          </div>
          <label>Timeout (ms)</label>
          <input
            type="number"
            value={settings.ollama.timeoutMs}
            onChange={(e) =>
              persist({ ...settings, ollama: { ...settings.ollama, timeoutMs: Number((e.target as HTMLInputElement).value) } })
            }
          />
        </div>
        <button class="subtle" onClick={handleTestConnection}>Test connection</button>
        {testResult && <p class="muted">{testResult}</p>}
        <p class="muted">
          If the connection fails with a CORS error, start Ollama with{' '}
          <code>OLLAMA_ORIGINS="chrome-extension://*"</code> set.
        </p>
      </div>

      <div class="category-heading">Security</div>
      <div class="card">
        <div class="form-grid">
          <label>Auto-lock after</label>
          <input
            type="number"
            value={settings.security.autoLockMinutes}
            onChange={(e) =>
              persist({ ...settings, security: { ...settings.security, autoLockMinutes: Number((e.target as HTMLInputElement).value) } })
            }
          />
          <label>Confirm sensitive fields</label>
          <input
            type="checkbox"
            checked={settings.security.requireConfirmSensitive}
            onChange={(e) =>
              persist({ ...settings, security: { ...settings.security, requireConfirmSensitive: (e.target as HTMLInputElement).checked } })
            }
          />
        </div>
        <p class="muted">Minutes of inactivity before the vault auto-locks. 0 disables auto-lock (not recommended).</p>
      </div>

      <div class="category-heading">Defaults for new sites</div>
      <div class="card">
        <div class="form-grid">
          <label>Autofill</label>
          <select
            value={settings.defaults.autofill}
            onChange={(e) => persist({ ...settings, defaults: { ...settings.defaults, autofill: (e.target as HTMLSelectElement).value as AutofillMode } })}
          >
            <option value="ask">Ask</option>
            <option value="auto">Auto</option>
            <option value="never">Never</option>
          </select>
          <label>Capture</label>
          <input
            type="checkbox"
            checked={settings.defaults.captureEnabled}
            onChange={(e) => persist({ ...settings, defaults: { ...settings.defaults, captureEnabled: (e.target as HTMLInputElement).checked } })}
          />
        </div>
      </div>

      <div class="category-heading">Per-site settings</div>
      <div class="card">
        {Object.keys(siteSettings).length === 0 && <p class="muted">No site-specific settings yet.</p>}
        {Object.values(siteSettings).map((setting) => (
          <div class="field-row" key={setting.origin}>
            <div class="field-main field-label">{setting.origin}</div>
            <select
              value={setting.autofill}
              onChange={(e) => updateSiteSetting(setting.origin, { autofill: (e.target as HTMLSelectElement).value as AutofillMode })}
            >
              <option value="ask">Ask</option>
              <option value="auto">Auto</option>
              <option value="never">Never</option>
            </select>
            <label class="muted" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              Capture
              <input
                type="checkbox"
                checked={setting.captureEnabled}
                onChange={(e) => updateSiteSetting(setting.origin, { captureEnabled: (e.target as HTMLInputElement).checked })}
              />
            </label>
          </div>
        ))}
      </div>
    </div>
  );
}
