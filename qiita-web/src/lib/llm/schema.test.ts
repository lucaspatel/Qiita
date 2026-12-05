import { describe, expect, it } from 'vitest';
import { validate, type JsonSchema } from './schema';

const S: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['items'],
  properties: {
    items: {
      type: 'array',
      maxItems: 2,
      items: {
        type: 'object',
        required: ['v', 'c'],
        properties: { v: { type: 'string', maxLength: 3 }, c: { type: 'number', minimum: 0, maximum: 1 }, t: { type: ['string', 'null'], enum: ['a'] } }
      }
    }
  }
};

describe('validate', () => {
  it('passes what fits, nulls where allowed included', () => {
    expect(validate(S, { items: [{ v: 'x', c: 1 }, { v: 'y', c: 0.5, t: null }] })).toEqual([]);
  });

  it('names each violation by its path', () => {
    expect(validate(S, { items: [{ v: 'long', c: 2, t: 'b' }], extra: 1 })).toEqual([
      '$.items[0].v: longer than 3',
      '$.items[0].c: above 1',
      '$.items[0].t: not one of a',
      '$.extra: not allowed'
    ]);
    expect(validate(S, { items: [{}, {}, {}] })).toContain('$.items: more than 2 items');
    expect(validate(S, { items: 'x' })).toEqual(['$.items: expected array, got string']);
    expect(validate(S, null)).toEqual(['$: expected object, got null']);
  });

  it('takes an integer as a number, not a string as one', () => {
    expect(validate({ type: 'number' }, 3)).toEqual([]);
    expect(validate({ type: 'integer' }, 3.5)).toHaveLength(1);
    expect(validate({ type: 'number' }, '3')).toHaveLength(1);
  });

  it('throws on a keyword it does not support, rather than ignoring it', () => {
    expect(() => validate({ type: 'string', pattern: 'x' } as unknown as JsonSchema, 'x')).toThrow(/pattern/);
  });
});
