// In-page confirmation UI, rendered in a closed shadow DOM to avoid page CSS/JS
// interference. See design.md §7.4.

import type { FillPlan, OverlayPayload } from '@shared/types';

const HOST_ID = 'aiformfill-overlay-host';

const STYLES = `
  :host { all: initial; }
  .panel {
    position: fixed;
    top: 16px;
    right: 16px;
    z-index: 2147483647;
    width: 320px;
    max-height: 70vh;
    overflow-y: auto;
    background: #fff;
    color: #111;
    border-radius: 10px;
    box-shadow: 0 8px 30px rgba(0,0,0,0.25);
    font: 13px/1.4 -apple-system, system-ui, sans-serif;
    padding: 14px;
  }
  @media (prefers-color-scheme: dark) {
    .panel { background: #1e1e22; color: #eee; }
  }
  h3 { margin: 0 0 8px; font-size: 14px; }
  ul { list-style: none; margin: 0 0 12px; padding: 0; max-height: 220px; overflow-y: auto; }
  li { display: flex; justify-content: space-between; gap: 8px; padding: 4px 0; border-bottom: 1px solid rgba(128,128,128,0.2); }
  li span:first-child { opacity: 0.7; }
  .actions { display: flex; gap: 8px; justify-content: flex-end; }
  button { border: none; border-radius: 6px; padding: 6px 12px; cursor: pointer; font: inherit; }
  .confirm { background: #2563eb; color: #fff; }
  .cancel { background: transparent; color: inherit; opacity: 0.7; }
  .sensitive-badge { color: #dc2626; font-weight: 600; margin-right: 4px; }
`;

function removeExisting(): void {
  document.getElementById(HOST_ID)?.remove();
}

function fieldLabel(fieldId: string): string {
  const el = document.querySelector(`[data-aiff-id="${CSS.escape(fieldId)}"]`) as HTMLElement | null;
  return el?.getAttribute('aria-label') || el?.getAttribute('placeholder') || el?.getAttribute('name') || fieldId;
}

export function showFillOverlay(
  payload: OverlayPayload,
  onConfirm: (plan: FillPlan) => void,
  onDismiss: () => void,
): void {
  removeExisting();
  if (!payload.plan) return;

  const host = document.createElement('div');
  host.id = HOST_ID;
  document.documentElement.appendChild(host);
  const shadow = host.attachShadow({ mode: 'closed' });

  const style = document.createElement('style');
  style.textContent = STYLES;
  shadow.appendChild(style);

  const panel = document.createElement('div');
  panel.className = 'panel';

  const title = document.createElement('h3');
  title.textContent =
    payload.kind === 'sensitive-confirm' ? 'Confirm sensitive fields' : 'Fill this form with your saved info?';
  panel.appendChild(title);

  const list = document.createElement('ul');
  for (const item of payload.plan.items) {
    const li = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = fieldLabel(item.fieldId);
    const value = document.createElement('span');
    if (item.sensitive) {
      const badge = document.createElement('span');
      badge.className = 'sensitive-badge';
      badge.textContent = '⚠';
      value.appendChild(badge);
    }
    value.appendChild(document.createTextNode(item.sensitive ? '•'.repeat(Math.min(item.value.length, 8)) : item.value));
    li.appendChild(label);
    li.appendChild(value);
    list.appendChild(li);
  }
  panel.appendChild(list);

  const actions = document.createElement('div');
  actions.className = 'actions';

  const cancelBtn = document.createElement('button');
  cancelBtn.className = 'cancel';
  cancelBtn.textContent = 'Skip';
  cancelBtn.onclick = () => {
    removeExisting();
    onDismiss();
  };

  const confirmBtn = document.createElement('button');
  confirmBtn.className = 'confirm';
  confirmBtn.textContent = 'Fill';
  confirmBtn.onclick = () => {
    removeExisting();
    onConfirm(payload.plan as FillPlan);
  };

  actions.appendChild(cancelBtn);
  actions.appendChild(confirmBtn);
  panel.appendChild(actions);

  shadow.appendChild(panel);
}

export function showCapturePrompt(onSave: () => void, onDismiss: () => void): void {
  removeExisting();
  const host = document.createElement('div');
  host.id = HOST_ID;
  document.documentElement.appendChild(host);
  const shadow = host.attachShadow({ mode: 'closed' });

  const style = document.createElement('style');
  style.textContent = STYLES;
  shadow.appendChild(style);

  const panel = document.createElement('div');
  panel.className = 'panel';
  panel.style.width = '260px';

  const title = document.createElement('h3');
  title.textContent = 'Save what you entered?';
  panel.appendChild(title);

  const actions = document.createElement('div');
  actions.className = 'actions';
  const cancelBtn = document.createElement('button');
  cancelBtn.className = 'cancel';
  cancelBtn.textContent = 'No thanks';
  cancelBtn.onclick = () => {
    removeExisting();
    onDismiss();
  };
  const saveBtn = document.createElement('button');
  saveBtn.className = 'confirm';
  saveBtn.textContent = 'Save';
  saveBtn.onclick = () => {
    removeExisting();
    onSave();
  };
  actions.appendChild(cancelBtn);
  actions.appendChild(saveBtn);
  panel.appendChild(actions);

  shadow.appendChild(panel);
}
