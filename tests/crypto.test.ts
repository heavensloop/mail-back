import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { WrongPassphraseError, createKey, open, seal, unlockKey } from '../src/store/crypto.ts';
import { TEST_KDF_COST } from './fake-server.ts';

describe('crypto', () => {
    it('seals and opens a message', async () => {
        const { key } = await createKey('correct horse battery', TEST_KDF_COST);
        const plain = Buffer.from('Subject: hi\r\n\r\nhello');
        const sealed = seal(key, plain);

        assert.ok(!sealed.includes(plain));
        assert.deepEqual(open(key, sealed), plain);
    });

    it('uses a fresh IV for every file', async () => {
        const { key } = await createKey('correct horse battery', TEST_KDF_COST);

        assert.notDeepEqual(seal(key, Buffer.from('same')), seal(key, Buffer.from('same')));
    });

    it('unlocks the key with the right passphrase', async () => {
        const { key, info } = await createKey('correct horse battery', TEST_KDF_COST);

        assert.deepEqual(await unlockKey('correct horse battery', info), key);
    });

    it('rejects a wrong passphrase', async () => {
        const { info } = await createKey('correct horse battery', TEST_KDF_COST);

        await assert.rejects(unlockKey('wrong horse battery', info), WrongPassphraseError);
    });

    it('detects a changed file', async () => {
        const { key } = await createKey('correct horse battery', TEST_KDF_COST);
        const sealed = seal(key, Buffer.from('hello'));

        sealed[sealed.length - 1]! ^= 1;

        assert.throws(() => open(key, sealed), WrongPassphraseError);
    });

    it('rejects a file that was never encrypted', async () => {
        const { key } = await createKey('correct horse battery', TEST_KDF_COST);

        assert.throws(() => open(key, Buffer.from('Subject: plain')), /Not an encrypted backup file/);
    });
});
