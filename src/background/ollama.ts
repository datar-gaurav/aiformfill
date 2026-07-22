// Ollama HTTP client. See design.md §8. Runs only in the service worker; only field
// metadata + attribute keys/labels are ever sent, never stored attribute values.

import type { Settings } from '@shared/types';

export interface OllamaModel {
  name: string;
}

export class OllamaError extends Error {}

async function withTimeout<T>(promise: (signal: AbortSignal) => Promise<T>, timeoutMs: number): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await promise(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

export async function testConnection(settings: Settings['ollama']): Promise<{ ok: boolean; models: OllamaModel[]; error?: string }> {
  try {
    const models = await listModels(settings);
    return { ok: true, models };
  } catch (e) {
    return { ok: false, models: [], error: e instanceof Error ? e.message : String(e) };
  }
}

export async function listModels(settings: Settings['ollama']): Promise<OllamaModel[]> {
  const res = await withTimeout(
    (signal) => fetch(`${settings.endpoint}/api/tags`, { signal }),
    settings.timeoutMs,
  );
  if (!res.ok) throw new OllamaError(`Ollama returned ${res.status}`);
  const data = (await res.json()) as { models?: OllamaModel[] };
  return data.models ?? [];
}

interface FieldMappingRequest {
  fieldId: string;
  labelText?: string;
  name?: string;
  placeholder?: string;
  ariaLabel?: string;
  options?: { value: string; label: string }[];
}

interface AttributeChoice {
  key: string;
  label: string;
}

export interface LlmMapping {
  fieldId: string;
  attributeKey: string;
  confidence: number;
}

const SYSTEM_PROMPT =
  'You map web form fields to a user\'s known data keys. Return ONLY JSON matching the schema: ' +
  '{"mappings":[{"fieldId":string,"attributeKey":string,"confidence":number}]}. ' +
  'Never invent attributeKey values not present in the provided list. If unsure, omit the field.';

export async function matchFieldsWithLlm(
  settings: Settings['ollama'],
  fields: FieldMappingRequest[],
  attributeChoices: AttributeChoice[],
): Promise<LlmMapping[]> {
  const userContent = JSON.stringify({ fields, availableAttributes: attributeChoices });

  const call = () =>
    withTimeout(
      (signal) =>
        fetch(`${settings.endpoint}/api/chat`, {
          method: 'POST',
          signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: settings.model,
            stream: false,
            format: 'json',
            options: { temperature: 0 },
            messages: [
              { role: 'system', content: SYSTEM_PROMPT },
              { role: 'user', content: userContent },
            ],
          }),
        }),
      settings.timeoutMs,
    );

  const parseResponse = async (res: Response): Promise<LlmMapping[]> => {
    if (!res.ok) throw new OllamaError(`Ollama returned ${res.status}`);
    const data = (await res.json()) as { message?: { content?: string } };
    const content = data.message?.content ?? '';
    const parsed = JSON.parse(content) as { mappings?: LlmMapping[] };
    return parsed.mappings ?? [];
  };

  try {
    const res = await call();
    return await parseResponse(res);
  } catch {
    // one retry, in case of a transient parse/format failure
    const res = await call();
    return await parseResponse(res);
  }
}

/** Drops any mapping whose attributeKey wasn't in the allowed list — LLM output is untrusted. */
export function validateMappings(mappings: LlmMapping[], allowedKeys: Set<string>): LlmMapping[] {
  return mappings.filter((m) => allowedKeys.has(m.attributeKey) && m.confidence >= 0 && m.confidence <= 1);
}
