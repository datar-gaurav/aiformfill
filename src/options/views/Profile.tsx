import { useEffect, useState } from 'preact/hooks';
import { sendMessage } from '@shared/messages';
import type { Attribute, AttributeCategory, Profile } from '@shared/types';
import { SEED_ATTRIBUTES } from '@shared/constants';

const CATEGORY_LABELS: Record<AttributeCategory, string> = {
  personal: 'Personal',
  contact: 'Contact',
  address: 'Address',
  employment: 'Employment',
  identity: 'Identity',
  payment: 'Payment',
  preferences: 'Preferences',
  custom: 'Custom',
};

function AttributeRow({
  attribute,
  onChange,
  onDelete,
}: {
  attribute: Attribute;
  onChange: (next: Attribute) => void;
  onDelete: () => void;
}) {
  const [revealed, setRevealed] = useState(!attribute.sensitive);
  const [editing, setEditing] = useState(false);
  const [draftValue, setDraftValue] = useState(attribute.value);

  if (editing) {
    return (
      <div class="field-row">
        <div class="field-main">
          <div class="field-label">{attribute.label}</div>
          <input
            style={{ width: '100%' }}
            value={draftValue}
            onInput={(e) => setDraftValue((e.target as HTMLInputElement).value)}
            autoFocus
          />
        </div>
        <button
          class="primary"
          onClick={() => {
            onChange({ ...attribute, value: draftValue, updatedAt: Date.now() });
            setEditing(false);
          }}
        >
          Save
        </button>
        <button class="subtle" onClick={() => setEditing(false)}>Cancel</button>
      </div>
    );
  }

  return (
    <div class="field-row">
      <div class="field-main">
        <div class="field-label">{attribute.label}</div>
        <div class="field-value">
          {attribute.value ? (revealed ? attribute.value : '•'.repeat(Math.min(attribute.value.length, 10))) : '(empty)'}
        </div>
      </div>
      {attribute.sensitive && (
        <button class="subtle" onClick={() => setRevealed((r) => !r)}>
          {revealed ? 'Hide' : 'Reveal'}
        </button>
      )}
      <button class="subtle" onClick={() => setEditing(true)}>Edit</button>
      <button class="subtle" onClick={onDelete}>Delete</button>
    </div>
  );
}

export function ProfileView() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    sendMessage<Profile>({ type: 'GET_PROFILE' }).then((r) => r.ok && setProfile(r.data));
  }, []);

  async function persist(next: Profile) {
    setProfile(next);
    const resp = await sendMessage({ type: 'SAVE_PROFILE', profile: next });
    setSaveError(resp.ok ? null : resp.error);
  }

  function updateAttribute(next: Attribute) {
    if (!profile) return;
    persist({ ...profile, attributes: profile.attributes.map((a) => (a.id === next.id ? next : a)) });
  }

  function deleteAttribute(id: string) {
    if (!profile) return;
    persist({ ...profile, attributes: profile.attributes.filter((a) => a.id !== id) });
  }

  function addAttribute(key: string, label: string, category: AttributeCategory, sensitive: boolean) {
    if (!profile) return;
    const attribute: Attribute = { id: crypto.randomUUID(), category, key, label, value: '', sensitive, updatedAt: Date.now() };
    persist({ ...profile, attributes: [...profile.attributes, attribute] });
  }

  function applySeedTemplate() {
    if (!profile) return;
    const existingKeys = new Set(profile.attributes.map((a) => a.key));
    const toAdd = SEED_ATTRIBUTES.filter((s) => !existingKeys.has(s.key)).map(
      (s): Attribute => ({ id: crypto.randomUUID(), ...s, value: '', updatedAt: Date.now() }),
    );
    persist({ ...profile, attributes: [...profile.attributes, ...toAdd] });
  }

  if (!profile) return <p>Loading…</p>;

  const grouped = new Map<AttributeCategory, Attribute[]>();
  for (const attribute of profile.attributes) {
    const list = grouped.get(attribute.category) ?? [];
    list.push(attribute);
    grouped.set(attribute.category, list);
  }

  return (
    <div>
      <h2>Profile</h2>
      <p class="muted">This information is stored encrypted, on this device only, and is used to fill forms.</p>
      {saveError && <div class="banner error">{saveError}</div>}

      {profile.attributes.length === 0 && (
        <div class="card">
          <p>Your profile is empty.</p>
          <button class="primary" onClick={applySeedTemplate}>Add starter fields</button>
        </div>
      )}

      {Array.from(grouped.entries()).map(([category, attributes]) => (
        <div key={category}>
          <div class="category-heading">{CATEGORY_LABELS[category]}</div>
          <div class="card">
            {attributes.map((attribute) => (
              <AttributeRow
                key={attribute.id}
                attribute={attribute}
                onChange={updateAttribute}
                onDelete={() => deleteAttribute(attribute.id)}
              />
            ))}
          </div>
        </div>
      ))}

      <button
        class="subtle"
        onClick={() => {
          const label = prompt('Field label (e.g. "Middle name")');
          if (!label) return;
          const key = label.toLowerCase().replace(/[^a-z0-9]+/g, '.');
          addAttribute(key, label, 'custom', false);
        }}
      >
        + Add custom field
      </button>
    </div>
  );
}
