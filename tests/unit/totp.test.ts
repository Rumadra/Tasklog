import { describe, it } from 'bun:test';
import assert from 'node:assert/strict';
import { base32Decode, base32Encode, hotp, matchTotp, otpauthUri, totpCounter } from '../../server/totp.ts';

const RFC_SEED = new Uint8Array(new TextEncoder().encode('12345678901234567890'));

describe('TOTP', () => {
  it('matches the RFC 6238 Appendix B SHA-1 test vectors', async () => {
    const vectors: [number, string][] = [
      [59, '94287082'],
      [1111111109, '07081804'],
      [1111111111, '14050471'],
      [1234567890, '89005924'],
      [2000000000, '69279037'],
      [20000000000, '65353130'],
    ];
    for (const [seconds, expected] of vectors) {
      assert.equal(await hotp(RFC_SEED, totpCounter(seconds * 1000), 8), expected, `T=${seconds}`);
    }
  });

  it('accepts the previous, current and next step once each, and nothing further away', async () => {
    const secret = base32Encode(RFC_SEED);
    const now = 1234567890 * 1000;
    const step = totpCounter(now);
    const codeAt = (counter: number) => hotp(RFC_SEED, counter);

    assert.equal(await matchTotp(secret, await codeAt(step), now), step);
    assert.equal(await matchTotp(secret, await codeAt(step - 1), now), step - 1);
    assert.equal(await matchTotp(secret, await codeAt(step + 1), now), step + 1);
    assert.equal(await matchTotp(secret, await codeAt(step - 2), now), null);
    assert.equal(await matchTotp(secret, await codeAt(step + 2), now), null);
    assert.equal(await matchTotp(secret, await codeAt(step), now, step), null);
    assert.equal(await matchTotp(secret, await codeAt(step + 1), now, step), step + 1);
    assert.equal(await matchTotp(secret, 'abcdef', now), null);
    assert.equal(await matchTotp('not base32!', await codeAt(step), now), null);
  });

  it('round-trips base32 for every length and decodes the RFC 4648 vectors', () => {
    for (let length = 0; length <= 40; length++) {
      const bytes = crypto.getRandomValues(new Uint8Array(length));
      assert.deepEqual(base32Decode(base32Encode(bytes)), bytes);
    }
    const rfc4648: [string, string][] = [
      ['f', 'MY'],
      ['fo', 'MZXQ'],
      ['foo', 'MZXW6'],
      ['foob', 'MZXW6YQ'],
      ['fooba', 'MZXW6YTB'],
      ['foobar', 'MZXW6YTBOI'],
    ];
    for (const [plain, encoded] of rfc4648) {
      assert.equal(base32Encode(new TextEncoder().encode(plain)), encoded);
      assert.equal(new TextDecoder().decode(base32Decode(`${encoded.toLowerCase()}======`)!), plain);
    }
    assert.equal(base32Decode('MZ1W6'), null);
  });

  it('builds the otpauth URI authenticator apps read', () => {
    assert.equal(
      otpauthUri({ secret: 'JBSWY3DPEHPK3PXP', account: 'sato@tasklog.example', issuer: 'Tasklog' }),
      'otpauth://totp/Tasklog:sato%40tasklog.example?secret=JBSWY3DPEHPK3PXP&issuer=Tasklog&algorithm=SHA1&digits=6&period=30'
    );
  });
});
