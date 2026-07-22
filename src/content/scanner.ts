// DOM form/field detection. See design.md §7.1.

import type { FieldDescriptor, FieldKind } from '@shared/types';

const FIELD_ID_ATTR = 'data-aiff-id';
let counter = 0;

type FillableElement = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const SKIP_INPUT_TYPES = new Set(['hidden', 'submit', 'button', 'reset', 'image', 'file']);

function isVisible(el: HTMLElement): boolean {
  if (el.offsetParent === null && el.tagName !== 'SELECT') return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function kindOf(el: FillableElement): FieldKind {
  if (el instanceof HTMLTextAreaElement) return 'textarea';
  if (el instanceof HTMLSelectElement) return 'select';
  const type = (el.getAttribute('type') || 'text').toLowerCase();
  const known: FieldKind[] = ['text', 'email', 'tel', 'number', 'date', 'checkbox', 'radio', 'password'];
  return (known as string[]).includes(type) ? (type as FieldKind) : 'text';
}

function resolveLabel(el: FillableElement): string | undefined {
  const id = el.id;
  if (id) {
    const root = el.getRootNode() as Document | ShadowRoot;
    const labelEl = root.querySelector(`label[for="${CSS.escape(id)}"]`);
    if (labelEl?.textContent?.trim()) return labelEl.textContent.trim();
  }
  const wrapping = el.closest('label');
  if (wrapping?.textContent?.trim()) return wrapping.textContent.trim();

  const ariaLabelledby = el.getAttribute('aria-labelledby');
  if (ariaLabelledby) {
    const root = el.getRootNode() as Document | ShadowRoot;
    const labelled = root.getElementById(ariaLabelledby);
    if (labelled?.textContent?.trim()) return labelled.textContent.trim();
  }

  if (el.getAttribute('placeholder')) return el.getAttribute('placeholder') ?? undefined;

  // Nearest preceding text: walk back through siblings/ancestors for a short text node.
  let node: Node | null = el.previousSibling;
  let hops = 0;
  while (node && hops < 5) {
    if (node.nodeType === Node.TEXT_NODE && node.textContent?.trim()) {
      return node.textContent.trim();
    }
    if (node instanceof HTMLElement && node.textContent?.trim() && node.textContent.trim().length < 80) {
      return node.textContent.trim();
    }
    node = node.previousSibling;
    hops++;
  }
  return undefined;
}

function optionsOf(el: FillableElement): { value: string; label: string }[] | undefined {
  if (el instanceof HTMLSelectElement) {
    return Array.from(el.options).map((o) => ({ value: o.value, label: o.label || o.text }));
  }
  return undefined;
}

function collectRoots(root: ParentNode, acc: ParentNode[]): void {
  acc.push(root);
  const all = root.querySelectorAll('*');
  for (const el of all) {
    if (el.shadowRoot) collectRoots(el.shadowRoot, acc);
  }
}

export function scanPage(): { fields: FieldDescriptor[]; elements: Map<string, FillableElement> } {
  const roots: ParentNode[] = [];
  collectRoots(document, roots);

  const fields: FieldDescriptor[] = [];
  const elements = new Map<string, FillableElement>();

  for (const root of roots) {
    const candidates = root.querySelectorAll<FillableElement>('input, select, textarea');
    for (const el of candidates) {
      if (el instanceof HTMLInputElement) {
        const type = (el.getAttribute('type') || 'text').toLowerCase();
        if (SKIP_INPUT_TYPES.has(type)) continue;
      }
      if (el.disabled || el.hasAttribute('readonly')) continue;
      if (!isVisible(el)) continue;

      let fieldId = el.getAttribute(FIELD_ID_ATTR);
      if (!fieldId) {
        fieldId = `aiff-${++counter}`;
        el.setAttribute(FIELD_ID_ATTR, fieldId);
      }

      const kind = kindOf(el);
      const descriptor: FieldDescriptor = {
        fieldId,
        kind,
        labelText: resolveLabel(el),
        name: el.getAttribute('name') ?? undefined,
        idAttr: el.id || undefined,
        placeholder: el.getAttribute('placeholder') ?? undefined,
        autocomplete: el.getAttribute('autocomplete') ?? undefined,
        ariaLabel: el.getAttribute('aria-label') ?? undefined,
        options: optionsOf(el),
        required: el.hasAttribute('required'),
        currentValue: kind === 'password' ? undefined : (el as HTMLInputElement).value || undefined,
      };
      fields.push(descriptor);
      elements.set(fieldId, el);
    }
  }

  return { fields, elements };
}

export function getElementByFieldId(fieldId: string): FillableElement | null {
  return document.querySelector<FillableElement>(`[${FIELD_ID_ATTR}="${CSS.escape(fieldId)}"]`);
}
