// Field -> attribute matching. Tier 1 (heuristic, no LLM) always runs; Tier 2 (Ollama)
// fills in the rest when enabled. See design.md §7.2.

import type { Attribute, FieldDescriptor, FillPlan, FillPlanItem, Settings } from '@shared/types';
import { matchFieldsWithLlm, validateMappings } from './ollama';

// WHATWG autocomplete tokens -> our canonical attribute keys.
const AUTOCOMPLETE_MAP: Record<string, string> = {
  'given-name': 'firstName',
  'family-name': 'lastName',
  name: 'fullName',
  email: 'email',
  tel: 'phone',
  'tel-national': 'phone',
  'address-line1': 'address.line1',
  'address-line2': 'address.line2',
  'address-level2': 'address.city',
  'address-level1': 'address.state',
  'postal-code': 'address.postalCode',
  country: 'address.country',
  'country-name': 'address.country',
  organization: 'company',
  'organization-title': 'jobTitle',
  url: 'website',
  bday: 'dateOfBirth',
};

// Fallback keyword matching over name/id/label/placeholder, ordered most-specific first.
const KEYWORD_RULES: { pattern: RegExp; attributeKey: string }[] = [
  { pattern: /first[-_ ]?name|given[-_ ]?name/i, attributeKey: 'firstName' },
  { pattern: /last[-_ ]?name|family[-_ ]?name|surname/i, attributeKey: 'lastName' },
  { pattern: /full[-_ ]?name|^name$/i, attributeKey: 'fullName' },
  { pattern: /e[-_]?mail/i, attributeKey: 'email' },
  { pattern: /phone|mobile|tel(ephone)?/i, attributeKey: 'phone' },
  { pattern: /zip|postal/i, attributeKey: 'address.postalCode' },
  { pattern: /city|town/i, attributeKey: 'address.city' },
  { pattern: /state|province|region/i, attributeKey: 'address.state' },
  { pattern: /country/i, attributeKey: 'address.country' },
  { pattern: /address[-_ ]?(line)?\s*1|street/i, attributeKey: 'address.line1' },
  { pattern: /address[-_ ]?(line)?\s*2|apt|suite|unit/i, attributeKey: 'address.line2' },
  { pattern: /company|organi[sz]ation|employer/i, attributeKey: 'company' },
  { pattern: /job[-_ ]?title|position|role/i, attributeKey: 'jobTitle' },
  { pattern: /website|homepage|url/i, attributeKey: 'website' },
  { pattern: /birth|dob/i, attributeKey: 'dateOfBirth' },
];

function fieldText(field: FieldDescriptor): string {
  return [field.labelText, field.name, field.idAttr, field.placeholder, field.ariaLabel]
    .filter(Boolean)
    .join(' ');
}

interface Candidate {
  fieldId: string;
  attributeKey: string;
  confidence: number;
  source: 'heuristic' | 'llm';
}

function heuristicMatch(fields: FieldDescriptor[]): Candidate[] {
  const candidates: Candidate[] = [];
  for (const field of fields) {
    if (field.kind === 'password') continue;

    if (field.autocomplete) {
      const token = field.autocomplete.split(' ').pop() ?? field.autocomplete;
      const mapped = AUTOCOMPLETE_MAP[token.toLowerCase()];
      if (mapped) {
        candidates.push({ fieldId: field.fieldId, attributeKey: mapped, confidence: 0.95, source: 'heuristic' });
        continue;
      }
    }

    const text = fieldText(field);
    const rule = KEYWORD_RULES.find((r) => r.pattern.test(text));
    if (rule) {
      candidates.push({ fieldId: field.fieldId, attributeKey: rule.attributeKey, confidence: 0.7, source: 'heuristic' });
    }
  }
  return candidates;
}

export async function buildFillPlan(
  fields: FieldDescriptor[],
  attributes: Attribute[],
  ollamaSettings: Settings['ollama'],
): Promise<FillPlan> {
  const byKey = new Map(attributes.map((a) => [a.key, a]));
  const heuristics = heuristicMatch(fields);
  const matchedIds = new Set(heuristics.map((c) => c.fieldId));

  let llmCandidates: Candidate[] = [];
  const unmatchedFields = fields.filter((f) => !matchedIds.has(f.fieldId) && f.kind !== 'password');

  if (ollamaSettings.enabled && ollamaSettings.model && unmatchedFields.length > 0) {
    try {
      const attributeChoices = attributes.map((a) => ({ key: a.key, label: a.label }));
      const raw = await matchFieldsWithLlm(
        ollamaSettings,
        unmatchedFields.map((f) => ({
          fieldId: f.fieldId,
          labelText: f.labelText,
          name: f.name,
          placeholder: f.placeholder,
          ariaLabel: f.ariaLabel,
          options: f.options,
        })),
        attributeChoices,
      );
      const validated = validateMappings(raw, new Set(byKey.keys()));
      llmCandidates = validated.map((m) => ({
        fieldId: m.fieldId,
        attributeKey: m.attributeKey,
        confidence: m.confidence,
        source: 'llm' as const,
      }));
    } catch {
      // Ollama unavailable/timeout/invalid output -> degrade to heuristics only.
      llmCandidates = [];
    }
  }

  const all = [...heuristics, ...llmCandidates];
  const items: FillPlanItem[] = [];
  const usedFieldIds = new Set<string>();

  for (const candidate of all) {
    if (usedFieldIds.has(candidate.fieldId)) continue;
    const attribute = byKey.get(candidate.attributeKey);
    if (!attribute || !attribute.value) continue;
    items.push({
      fieldId: candidate.fieldId,
      attributeKey: candidate.attributeKey,
      value: attribute.value,
      sensitive: attribute.sensitive,
      confidence: candidate.confidence,
      source: candidate.source,
    });
    usedFieldIds.add(candidate.fieldId);
  }

  const unmatched = fields.map((f) => f.fieldId).filter((id) => !usedFieldIds.has(id));
  return { items, unmatched };
}
