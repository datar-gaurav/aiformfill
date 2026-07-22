// Core data model. See design.md §5 for rationale.

export type AttributeCategory =
  | 'personal'
  | 'contact'
  | 'address'
  | 'employment'
  | 'identity'
  | 'payment'
  | 'preferences'
  | 'custom';

export interface Attribute {
  id: string;
  category: AttributeCategory;
  key: string;
  label: string;
  value: string;
  sensitive: boolean;
  tags?: string[];
  updatedAt: number;
}

export interface Profile {
  version: 1;
  attributes: Attribute[];
}

export interface CapturedField {
  descriptorHash: string;
  label: string;
  name?: string;
  value: string;
  mappedAttributeKey?: string;
}

export interface CapturedRecord {
  id: string;
  origin: string;
  urlPath: string;
  title: string;
  fields: CapturedField[];
  createdAt: number;
  reviewed: boolean;
}

export type AutofillMode = 'ask' | 'auto' | 'never';

export interface SiteSetting {
  origin: string;
  autofill: AutofillMode;
  captureEnabled: boolean;
}

export interface Settings {
  ollama: {
    endpoint: string;
    model: string;
    enabled: boolean;
    timeoutMs: number;
  };
  security: {
    autoLockMinutes: number;
    requireConfirmSensitive: boolean;
  };
  defaults: {
    autofill: AutofillMode;
    captureEnabled: boolean;
  };
}

// Form detection / filling

export type FieldKind =
  | 'text'
  | 'email'
  | 'tel'
  | 'number'
  | 'date'
  | 'select'
  | 'checkbox'
  | 'radio'
  | 'textarea'
  | 'password';

export interface FieldDescriptor {
  fieldId: string;
  kind: FieldKind;
  labelText?: string;
  name?: string;
  idAttr?: string;
  placeholder?: string;
  autocomplete?: string;
  ariaLabel?: string;
  options?: { value: string; label: string }[];
  required?: boolean;
  surroundingText?: string;
  currentValue?: string;
}

export interface FillPlanItem {
  fieldId: string;
  attributeKey: string;
  value: string;
  sensitive: boolean;
  confidence: number;
  source: 'heuristic' | 'llm';
}

export interface FillPlan {
  items: FillPlanItem[];
  unmatched: string[];
}

export interface OverlayPayload {
  kind: 'fill-confirm' | 'sensitive-confirm' | 'capture-prompt';
  plan?: FillPlan;
}

// Vault / crypto

export interface Envelope {
  v: 1;
  iv: string; // base64, 12 bytes
  ct: string; // base64 ciphertext (includes GCM auth tag)
}

export type LockState = 'locked' | 'unlocked' | 'uninitialized';
