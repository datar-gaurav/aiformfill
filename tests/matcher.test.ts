import { describe, expect, it } from 'vitest';
import { buildFillPlan } from '../src/background/matcher';
import type { Attribute, FieldDescriptor, Settings } from '../src/shared/types';
import { DEFAULT_SETTINGS } from '../src/shared/constants';

const ollamaDisabled: Settings['ollama'] = { ...DEFAULT_SETTINGS.ollama, enabled: false };

function attribute(key: string, value: string, sensitive = false): Attribute {
  return { id: key, category: 'custom', key, label: key, value, sensitive, updatedAt: 0 };
}

describe('buildFillPlan (heuristic tier)', () => {
  it('matches fields by autocomplete token', async () => {
    const fields: FieldDescriptor[] = [
      { fieldId: 'f1', kind: 'email', autocomplete: 'email' },
      { fieldId: 'f2', kind: 'text', autocomplete: 'given-name' },
    ];
    const attributes = [attribute('email', 'a@b.com'), attribute('firstName', 'Ada')];
    const plan = await buildFillPlan(fields, attributes, ollamaDisabled);
    expect(plan.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ fieldId: 'f1', attributeKey: 'email', value: 'a@b.com' }),
        expect.objectContaining({ fieldId: 'f2', attributeKey: 'firstName', value: 'Ada' }),
      ]),
    );
  });

  it('falls back to keyword matching on labels when autocomplete is absent', async () => {
    const fields: FieldDescriptor[] = [{ fieldId: 'f1', kind: 'text', labelText: 'ZIP / Postal code' }];
    const attributes = [attribute('address.postalCode', '94107')];
    const plan = await buildFillPlan(fields, attributes, ollamaDisabled);
    expect(plan.items[0]).toMatchObject({ fieldId: 'f1', attributeKey: 'address.postalCode', value: '94107' });
  });

  it('never matches password fields', async () => {
    const fields: FieldDescriptor[] = [{ fieldId: 'f1', kind: 'password', autocomplete: 'current-password' }];
    const attributes = [attribute('password', 'hunter2')];
    const plan = await buildFillPlan(fields, attributes, ollamaDisabled);
    expect(plan.items).toHaveLength(0);
    expect(plan.unmatched).toContain('f1');
  });

  it('skips fields with no corresponding attribute value', async () => {
    const fields: FieldDescriptor[] = [{ fieldId: 'f1', kind: 'email', autocomplete: 'email' }];
    const plan = await buildFillPlan(fields, [attribute('email', '')], ollamaDisabled);
    expect(plan.items).toHaveLength(0);
    expect(plan.unmatched).toContain('f1');
  });

  it('marks sensitive attributes as sensitive in the plan', async () => {
    const fields: FieldDescriptor[] = [{ fieldId: 'f1', kind: 'date', autocomplete: 'bday' }];
    const plan = await buildFillPlan(fields, [attribute('dateOfBirth', '2000-01-01', true)], ollamaDisabled);
    expect(plan.items[0]).toMatchObject({ sensitive: true });
  });
});
