import { useEffect, useState } from 'preact/hooks';
import { sendMessage } from '@shared/messages';
import type { CapturedField, CapturedRecord } from '@shared/types';

function RecordCard({
  record,
  onSave,
  onDelete,
  onPromote,
}: {
  record: CapturedRecord;
  onSave: (r: CapturedRecord) => void;
  onDelete: () => void;
  onPromote: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [fields, setFields] = useState<CapturedField[]>(record.fields);

  function updateField(index: number, patch: Partial<CapturedField>) {
    const next = fields.map((f, i) => (i === index ? { ...f, ...patch } : f));
    setFields(next);
    onSave({ ...record, fields: next });
  }

  return (
    <div class="card">
      <div class="field-row" style={{ borderBottom: expanded ? undefined : 'none' }}>
        <div class="field-main">
          <div class="field-label">{record.title || record.origin}</div>
          <div class="field-value">
            {record.origin} · {new Date(record.createdAt).toLocaleString()} · {record.fields.length} fields
            {!record.reviewed && ' · unreviewed'}
          </div>
        </div>
        <button class="subtle" onClick={() => setExpanded((e) => !e)}>{expanded ? 'Collapse' : 'Review'}</button>
        <button class="subtle" onClick={onPromote}>Promote to profile</button>
        <button class="subtle" onClick={onDelete}>Delete</button>
      </div>
      {expanded && (
        <div style={{ marginTop: 8 }}>
          {fields.map((field, i) => (
            <div class="field-row" key={field.descriptorHash}>
              <div class="field-main">
                <div class="muted">{field.label}</div>
                <input
                  style={{ width: '100%' }}
                  value={field.value}
                  onInput={(e) => updateField(i, { value: (e.target as HTMLInputElement).value })}
                />
              </div>
              <input
                placeholder="profile key (e.g. email)"
                style={{ width: 140 }}
                value={field.mappedAttributeKey ?? ''}
                onInput={(e) => updateField(i, { mappedAttributeKey: (e.target as HTMLInputElement).value || undefined })}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function RecordsView() {
  const [records, setRecords] = useState<CapturedRecord[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    sendMessage<CapturedRecord[]>({ type: 'LIST_RECORDS' }).then((r) => r.ok && setRecords(r.data));
  }, []);

  async function handleSave(record: CapturedRecord) {
    await sendMessage({ type: 'SAVE_RECORD', record });
  }

  async function handleDelete(id: string) {
    await sendMessage({ type: 'DELETE_RECORD', id });
    setRecords((prev) => prev?.filter((r) => r.id !== id) ?? null);
  }

  async function handlePromote(id: string) {
    const resp = await sendMessage({ type: 'PROMOTE_RECORD', id });
    setMessage(resp.ok ? 'Promoted fields with a mapped key into your profile.' : resp.error);
  }

  if (!records) return <p>Loading…</p>;

  return (
    <div>
      <h2>Captured records</h2>
      <p class="muted">
        Data you've typed into forms on sites where capture is enabled. Nothing here is used to fill forms until you
        review it and promote fields into your profile.
      </p>
      {message && <div class="banner success">{message}</div>}
      {records.length === 0 && <p class="muted">No captured records yet.</p>}
      {records.map((record) => (
        <RecordCard
          key={record.id}
          record={record}
          onSave={handleSave}
          onDelete={() => handleDelete(record.id)}
          onPromote={() => handlePromote(record.id)}
        />
      ))}
    </div>
  );
}
