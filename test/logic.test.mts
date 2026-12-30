import assert from 'node:assert/strict';
import test from 'node:test';

import { keyFor, keyForUrl, scopeOf } from '../credentials/McpdApi.credentials.ts';
import { period, toSpans, toToolCalls, type Recording } from '../nodes/Mcpd/record.ts';
import { render, textOf } from '../nodes/Mcpd/render.ts';
import { instant } from '../nodes/Mcpd/time.ts';

test('each request names the scope that mcpd asks for', () => {
	assert.equal(scopeOf('GET', '/v1/api/traces'), 'read');
	assert.equal(scopeOf('GET', '/v1/api/runs/run_1'), 'read');
	assert.equal(scopeOf('POST', '/v1/api/traces/query'), 'read');
	assert.equal(scopeOf('POST', '/v1/ingest'), 'ingest');
	assert.equal(scopeOf('POST', '/v1/api/scores'), 'write');
	assert.equal(scopeOf('POST', '/v1/api/monitors/m/ack'), 'write');
	assert.equal(scopeOf('POST', '/v1/api/runs'), 'execute');
	assert.equal(scopeOf('POST', '/v1/api/runs/run_1/signal'), 'execute');
});

test('a scope without a key takes the key that a daemon falls back to', () => {
	const two = { readKey: 'r', ingestKey: ' i ' };
	assert.equal(keyFor('read', two), 'r');
	assert.equal(keyFor('write', two), 'i');
	assert.equal(keyFor('execute', two), 'i');
	assert.equal(keyFor('execute', { ...two, writeKey: 'w' }), 'w');
	assert.equal(keyFor('execute', { ...two, writeKey: 'w', executeKey: 'e' }), 'e');
	assert.equal(keyFor('ingest', { readKey: 'r' }), '');
});

test('a key goes only to the mcpd server of the credential', () => {
	const saved = { url: 'https://ai.example.com/mcpd/ ', readKey: 'r', executeKey: 'e' };
	const get = (url: string) => keyForUrl('GET', url, saved);
	assert.equal(get('https://ai.example.com/mcpd/v1/api/traces?q=x'), 'r');
	assert.equal(keyForUrl('POST', 'https://ai.example.com/mcpd/v1/api/runs', saved), 'e');
	assert.equal(get('https://ai.example.com/other/v1/api/traces'), '');
	assert.equal(get('https://ai.example.com.evil.net/mcpd/v1/api/traces'), '');
	assert.equal(get('http://ai.example.com/mcpd/v1/api/traces'), '');
});

const base: Recording = {
	traceId: 't',
	spanId: (part) => `id ${part}`,
	correlation: { project: 'p' },
	name: 'support',
	input: 'Where is it?',
	output: 'On its way.',
	usage: {},
	toolCalls: [],
	start: new Date('2026-12-30T10:00:00Z'),
	end: new Date('2026-12-30T10:00:02Z'),
	tags: [],
};

test('a run has a root, a model step with the tokens and a step for each tool', () => {
	const [root, model, tool, timed] = toSpans({
		...base,
		system: 'Be short.',
		model: 'gpt-4o-mini',
		finishReason: 'stop',
		usage: { input: 10, output: 5, cached: 4, reasoning: 2 },
		toolCalls: [
			{ name: 'look_up', input: { id: 1 }, error: 'timed out' },
			{ name: 'search', durationMs: 300 },
		],
		prompt: { name: 'answer', version: 3 },
	});
	assert.equal(root.kind, 'agent_run');
	assert.equal('parent_span_id' in root, false);
	// The tokens are on the model step only. On both, mcpd would count them twice.
	assert.equal('usage' in root, false);
	assert.equal(model.parent_span_id, root.span_id);
	assert.deepEqual(model.usage, {
		input_tokens: 10,
		output_tokens: 5,
		input_details: { cache_read: 4 },
		output_details: { reasoning: 2 },
	});
	assert.deepEqual(model.input, [
		{ role: 'system', content: 'Be short.' },
		{ role: 'user', content: 'Where is it?' },
	]);
	assert.deepEqual(model.attributes, {
		'gen_ai.response.finish_reasons': ['stop'],
		'mcpd.prompt.name': 'answer',
		'mcpd.prompt.version': 3,
	});
	assert.equal(tool.status, 'error');
	assert.deepEqual(tool.error, { message: 'timed out' });
	// n8n does not say how long a tool took, so its step has no length of its own.
	assert.equal(tool.end_time, tool.start_time);
	assert.equal(timed.end_time, '2026-12-30T10:00:00.300Z');
	assert.equal(root.status, 'ok');
	assert.equal(root.start_time, '2026-12-30T10:00:00.000Z');
});

test('a run without a model or tokens is only the root', () => {
	assert.equal(toSpans(base).length, 1);
	const [root] = toSpans({ ...base, input: undefined, output: undefined, error: 'no answer' });
	assert.equal('input' in root || 'output' in root, false);
	assert.deepEqual([root.status, root.error], ['error', { message: 'no answer' }]);
});

test('tool calls come from an AI Agent node or from a list', () => {
	const steps = [{ action: { tool: 'search', toolInput: { q: 'x' } }, observation: 'found' }];
	assert.deepEqual(toToolCalls(steps), [{ name: 'search', input: { q: 'x' }, output: 'found' }]);
	assert.deepEqual(toToolCalls([{ name: 'a', input: 1, output: 2, error: '' }]), [
		{ name: 'a', input: 1, output: 2, error: undefined, durationMs: undefined },
	]);
	assert.deepEqual(toToolCalls(undefined), []);
	for (const wrong of ['x', {}, [null], [{ tool: 'a' }]]) assert.equal(toToolCalls(wrong), null);
});

test('the period of a run uses what is known', () => {
	const now = new Date('2026-12-30T12:00:00Z');
	const start = new Date('2026-12-30T11:00:00Z');
	const ms = (part: { start: Date; end: Date }) => part.end.getTime() - part.start.getTime();
	assert.deepEqual(period({}, now), { start: now, end: now });
	assert.equal(ms(period({ durationMs: 1500 }, now)), 1500);
	assert.equal(period({ durationMs: 1500 }, now).end, now);
	assert.deepEqual(period({ start }, now), { start, end: now });
	assert.equal(ms(period({ start, durationMs: 20 }, now)), 20);
});

test('a time without an offset is in the time zone of the workflow', () => {
	const iso = (value: unknown, zone: string) => instant(value, zone)?.toISOString();
	assert.equal(iso('2026-07-01T12:00:00', 'Europe/Berlin'), '2026-07-01T10:00:00.000Z');
	assert.equal(iso('2026-12-01 12:00:00', 'Europe/Berlin'), '2026-12-01T11:00:00.000Z');
	assert.equal(iso('2026-12-01T12:00:00+02:00', 'Europe/Berlin'), '2026-12-01T10:00:00.000Z');
	assert.equal(iso('', 'UTC'), undefined);
	assert.equal(iso('soon', 'UTC'), undefined);
});

test('a prompt is filled in one pass, by the rule of mcpd for names', () => {
	const values = { name: 'Ann {{other}}', 'order.id': 7, list: [1] };
	const template = 'Hi {{ name }}, {{order.id}} {{list}} {{ not a name }} {{open';
	const filled = render({ template }, values);
	assert.equal(filled.template, 'Hi Ann {{other}}, 7 [1] {{ not a name }} {{open');
	assert.deepEqual(filled.missing, []);
	assert.deepEqual(render({ template: '{{b}} {{a}} {{b}}' }, {}).missing, ['b', 'a']);
	assert.deepEqual(render({ template: '{{toString}}' }, {}).missing, ['toString']);
});

test('a chat prompt keeps its messages and gives the text of each role', () => {
	const messages = [
		{ role: 'system', content: 'You help {{who}}.' },
		{ role: 'user', content: 'Hello' },
		{ role: 'user', content: [{ type: 'image' }] },
	];
	const filled = render({ messages }, { who: 'Ann' }).messages ?? [];
	assert.equal(textOf(filled, 'system'), 'You help Ann.');
	assert.equal(textOf(filled, 'user'), 'Hello');
	assert.deepEqual(filled[2], messages[2]);
});
