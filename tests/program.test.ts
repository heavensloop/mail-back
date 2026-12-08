import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { parseArgs } from '../src/cli/program.ts';

describe('parseArgs', () => {
    it('shows the menu without a command', () => {
        assert.deepEqual(parseArgs([]), { command: 'menu', accounts: [], all: false });
    });

    it('reads the backup options', () => {
        assert.deepEqual(parseArgs(['backup', '--account', 'a@x.com', 'b@x.com']), { command: 'backup', accounts: ['a@x.com', 'b@x.com'], all: false });
        assert.deepEqual(parseArgs(['backup', '--all']), { command: 'backup', accounts: [], all: true });
    });

    it('reads the other commands', () => {
        for (const command of ['accounts', 'restore', 'decrypt'] as const) {
            assert.equal(parseArgs([command]).command, command);
        }
    });

    it('rejects an unknown option', () => {
        assert.throws(() => parseArgs(['backup', '--nope']));
    });
});
