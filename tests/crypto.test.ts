import { describe, expect, it } from 'vitest';
import { deriveKey, encryptJson, decryptJson, generateSalt, makeVaultCheck, verifyVaultCheck } from '../src/background/crypto';

describe('crypto', () => {
  it('round-trips encrypted JSON', async () => {
    const salt = generateSalt();
    const key = await deriveKey('correct horse battery staple', salt);
    const payload = { hello: 'world', n: 42 };
    const envelope = await encryptJson(key, payload);
    const decrypted = await decryptJson<typeof payload>(key, envelope);
    expect(decrypted).toEqual(payload);
  });

  it('produces a different ciphertext each time (random IV)', async () => {
    const salt = generateSalt();
    const key = await deriveKey('passphrase', salt);
    const a = await encryptJson(key, { x: 1 });
    const b = await encryptJson(key, { x: 1 });
    expect(a.ct).not.toEqual(b.ct);
    expect(a.iv).not.toEqual(b.iv);
  });

  it('fails to decrypt with the wrong key', async () => {
    const salt = generateSalt();
    const key1 = await deriveKey('passphrase-one', salt);
    const key2 = await deriveKey('passphrase-two', salt);
    const envelope = await encryptJson(key1, { secret: true });
    await expect(decryptJson(key2, envelope)).rejects.toThrow();
  });

  it('vault check validates the correct passphrase and rejects the wrong one', async () => {
    const salt = generateSalt();
    const correctKey = await deriveKey('my-passphrase', salt);
    const wrongKey = await deriveKey('not-my-passphrase', salt);
    const check = await makeVaultCheck(correctKey);
    expect(await verifyVaultCheck(correctKey, check)).toBe(true);
    expect(await verifyVaultCheck(wrongKey, check)).toBe(false);
  });

  it('derives different keys from different salts for the same passphrase', async () => {
    const saltA = generateSalt();
    const saltB = generateSalt();
    const keyA = await deriveKey('same-passphrase', saltA);
    const envelope = await encryptJson(keyA, { v: 1 });
    const keyB = await deriveKey('same-passphrase', saltB);
    await expect(decryptJson(keyB, envelope)).rejects.toThrow();
  });
});
