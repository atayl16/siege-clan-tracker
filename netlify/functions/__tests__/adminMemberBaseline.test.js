import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);

// The function checks these at load. Never dialled: createClient does not
// connect when constructed, and these tests call no handler.
process.env.SUPABASE_URL ||= 'http://127.0.0.1:54321';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test-service-key';

const { parseWomId } = require('../admin-member-baseline.cjs');

describe('parseWomId', () => {
  it('reads a positive whole number, trimmed', () => {
    expect(parseWomId('1234')).toBe(1234);
    expect(parseWomId(' 1234 ')).toBe(1234);
  });

  it('refuses anything else', () => {
    for (const value of [undefined, null, '', '0', '-5', '12.5', '1e3', 'abc', '12 34', '1234567890123']) {
      expect(parseWomId(value), String(value)).toBeNull();
    }
  });
});
