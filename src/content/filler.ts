// Applies a FillPlan to the page's form elements. See design.md §7.3.

import type { FillPlan, FillPlanItem } from '@shared/types';

type FillableElement = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const HIGHLIGHT_STYLE = 'outline: 2px solid #2563eb !important; outline-offset: 1px !important;';

// React (and other frameworks with controlled inputs) track value via a wrapped setter on
// the instance; plain `el.value = x` is invisible to it. Setting through the native
// prototype setter first, then dispatching `input`, works around this. See design.md §16.
function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  descriptor?.set?.call(el, value);
}

function fireEvents(el: Element, types: string[]): void {
  for (const type of types) {
    el.dispatchEvent(new Event(type, { bubbles: true }));
  }
}

function highlight(el: HTMLElement): void {
  const previous = el.getAttribute('style') ?? '';
  el.setAttribute('style', `${previous}; ${HIGHLIGHT_STYLE}`);
  setTimeout(() => el.setAttribute('style', previous), 2500);
}

function fillOne(el: FillableElement, item: FillPlanItem): void {
  if (el instanceof HTMLSelectElement) {
    const match =
      Array.from(el.options).find((o) => o.value === item.value) ??
      Array.from(el.options).find((o) => o.label.toLowerCase() === item.value.toLowerCase()) ??
      Array.from(el.options).find((o) => o.label.toLowerCase().includes(item.value.toLowerCase()));
    if (!match) return;
    el.value = match.value;
    fireEvents(el, ['input', 'change']);
  } else if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
    const shouldCheck = ['true', '1', 'yes', 'on'].includes(item.value.toLowerCase()) || el.value === item.value;
    el.checked = shouldCheck;
    fireEvents(el, ['click', 'input', 'change']);
  } else {
    setNativeValue(el, item.value);
    fireEvents(el, ['input', 'change']);
  }
  highlight(el);
}

export function applyFillPlan(plan: FillPlan, elements: Map<string, FillableElement>): void {
  for (const item of plan.items) {
    const el = elements.get(item.fieldId);
    if (!el) continue;
    fillOne(el, item);
  }
}
