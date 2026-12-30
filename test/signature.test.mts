import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';

import { isSignatureValid } from '../nodes/McpdTrigger/signature.ts';
import { isNew, type SavedHistory } from '../nodes/McpdTrigger/history.ts';

const secret = 'whsec_test';
const at = 1_700_000_000;
const now = at * 1000;
const body = Buffer.from('{"a":1}');
// The vector that mcpd tests its own signatures with.
const known = '38877139021993b830af32feea6e18a8da83eb2f6e49ee50bd9e4cf4ca4d3789';

test('accepts the signature that mcpd makes', () => {
	assert.equal(isSignatureValid(body, `t=${at},v1=${known}`, secret, now), true);
	assert.equal(isSignatureValid(body, ` t=${at} , v1=${known.toUpperCase()}`, secret, now), true);
	assert.equal(
		isSignatureValid(body, `t=${at},v1=${'0'.repeat(64)},v1=${known}`, secret, now),
		true,
	);
});

test('refuses everything else', () => {
	const header = `t=${at},v1=${known}`;
	const other = createHmac('sha256', 'other').update(`${at}.`).update(body).digest('hex');
	assert.equal(isSignatureValid(Buffer.from('{"a":2}'), header, secret, now), false);
	assert.equal(isSignatureValid(body, `t=${at},v1=${other}`, secret, now), false);
	assert.equal(isSignatureValid(body, `t=${at + 1},v1=${known}`, secret, now), false);
	assert.equal(isSignatureValid(body, header, '', now), false);
	for (const broken of ['', `v1=${known}`, `t=${at}`, `t=x,v1=${known}`, `t=${at},v1=abc`]) {
		assert.equal(isSignatureValid(body, broken, secret, now), false, broken);
	}
});

test('refuses a request that is more than five minutes old or early', () => {
	const header = `t=${at},v1=${known}`;
	assert.equal(isSignatureValid(body, header, secret, now + 300_000), true);
	assert.equal(isSignatureValid(body, header, secret, now + 301_000), false);
	assert.equal(isSignatureValid(body, header, secret, now - 301_000), false);
});

test('starts one time for each notification', () => {
	const saved: SavedHistory = {};
	assert.equal(isNew('a', saved, '1'), true);
	assert.equal(isNew('a', saved, '1'), false);
	// n8n can hand out static data that it read before the last delivery was saved.
	assert.equal(isNew('a', {}, '1'), false);
	assert.equal(isNew('b', {}, '1'), true);
	for (let id = 0; id < 600; id++) isNew('c', saved, `n${id}`);
	assert.equal(saved.ids?.length, 500);
});
