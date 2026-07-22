// Buffers user-entered field values in page memory and, on submit, offers to save them as
// a CapturedRecord. See design.md §11. Never captures password fields.

import type { CapturedField, FieldDescriptor } from '@shared/types';
import { showCapturePrompt } from './overlay';

type FillableElement = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

function stableHash(input: string): string {
  let h = 0;
  for (let i = 0; i < input.length; i++) {
    h = (Math.imul(31, h) + input.charCodeAt(i)) | 0;
  }
  return (h >>> 0).toString(36);
}

export function descriptorHash(origin: string, field: FieldDescriptor): string {
  return stableHash(`${origin}|${field.name ?? ''}|${field.idAttr ?? ''}|${field.labelText ?? ''}`);
}

export interface CaptureController {
  destroy: () => void;
}

export function attachCapture(
  fields: FieldDescriptor[],
  elements: Map<string, FillableElement>,
  origin: string,
  onSave: (fields: CapturedField[], title: string) => void,
): CaptureController {
  const buffer = new Map<string, CapturedField>();
  const listeners: { el: Element; type: string; handler: EventListener }[] = [];

  for (const field of fields) {
    if (field.kind === 'password') continue;
    const el = elements.get(field.fieldId);
    if (!el) continue;

    const handler = () => {
      const value = el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio') ? String(el.checked) : el.value;
      if (!value) {
        buffer.delete(field.fieldId);
        return;
      }
      buffer.set(field.fieldId, {
        descriptorHash: descriptorHash(origin, field),
        label: field.labelText ?? field.name ?? field.fieldId,
        name: field.name,
        value,
      });
    };
    el.addEventListener('change', handler);
    listeners.push({ el, type: 'change', handler });
  }

  const submitHandler = () => {
    if (buffer.size === 0) return;
    const capturedFields = Array.from(buffer.values());
    showCapturePrompt(
      () => onSave(capturedFields, document.title),
      () => {},
    );
  };
  document.addEventListener('submit', submitHandler, true);

  return {
    destroy: () => {
      for (const { el, type, handler } of listeners) el.removeEventListener(type, handler);
      document.removeEventListener('submit', submitHandler, true);
    },
  };
}
