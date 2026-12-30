// Tests the installed package in a running n8n against a real mcpd daemon. `run.sh` starts them.

import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { receiveMail } from './mail.mjs';
import { connect, until } from './n8n.mjs';

const { MCPD_URL, MODEL_URL, N8N_URL } = process.env;
const SECRET = 'a-signing-secret-for-tests';
const n8n = await connect(N8N_URL);

/** Calls mcpd without the node, to prepare and to check. */
async function mcpd(method, path, body) {
	const isDestination = path.startsWith('/v1/api/destinations');
	const key = method === 'GET' ? 'read-test' : isDestination ? 'admin-test' : 'write-test';
	const response = await fetch(`${MCPD_URL}${path}`, {
		method,
		headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
		body: body && JSON.stringify(body),
	});
	const text = await response.text();
	assert.ok(response.ok, `${method} ${path}: ${response.status} ${text}`);
	return JSON.parse(text);
}

const keys = {
	readKey: 'read-test',
	writeKey: 'write-test',
	ingestKey: 'ingest-test',
	executeKey: 'execute-test',
};
const api = { url: `${MCPD_URL}/`, project: 'default', ...keys };
const save = async (type, data) => ({ id: (await n8n.credential(type, data)).id, name: type });
const credentials = {
	mcpdApi: await save('mcpdApi', api),
	mcpdWebhookApi: await save('mcpdWebhookApi', { signingSecret: SECRET }),
	openAiApi: await save('openAiApi', { apiKey: 'none', url: `${MODEL_URL}/v1`, header: false }),
};
const using = (type, saved = credentials[type]) => ({ credentials: { [type]: saved } });

const mcpdNode = (resource, operation, parameters = {}, more = {}) => ({
	name: `${resource} ${operation}`,
	type: 'n8n-nodes-mcpd.mcpd',
	typeVersion: 1,
	parameters: { resource, operation, ...parameters },
	...using('mcpdApi'),
	...more,
});

/** Starts nodes in a row for the given items, in a workflow that a webhook starts. */
async function start(nodes, items = [{}]) {
	const path = randomUUID();
	const webhook = {
		name: 'Webhook',
		type: 'n8n-nodes-base.webhook',
		typeVersion: 2,
		webhookId: path,
		parameters: {
			path,
			httpMethod: 'POST',
			responseMode: 'lastNode',
			responseData: 'allEntries',
		},
	};
	const split = {
		name: 'Split',
		type: 'n8n-nodes-base.splitOut',
		typeVersion: 1,
		parameters: { fieldToSplitOut: 'body.items', options: {} },
	};
	const id = await n8n.activate(`Test ${path}`, [webhook, split, ...nodes]);
	const response = await until('the webhook', async () => {
		const answer = await fetch(`${N8N_URL}/webhook/${path}`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ items }),
		});
		return answer.status !== 404 && answer;
	});
	return { id, response };
}

/** Runs one node, and returns its output or `{ failed }`. */
async function run(node, items) {
	const { id, response } = await start([node], items);
	const output = await response.json();
	if (response.ok) return output;
	const [execution] = await n8n.executions(id, node.name);
	return { failed: execution.error };
}

const one = async (...args) => {
	const output = await run(mcpdNode(...args));
	assert.ok(Array.isArray(output), JSON.stringify(output.failed));
	assert.equal(output.length, 1);
	return output[0];
};
const refusal = async (...args) => (await run(mcpdNode(...args))).failed;

async function testCredentials() {
	const check = async (expected, data) => {
		const { id } = credentials.mcpdApi;
		const result = await n8n.testCredential(id, 'mcpdApi', { ...api, ...data });
		assert.equal(result.status, expected, `${JSON.stringify(data)} ${result.message}`);
	};
	await check('OK', {});
	await check('Error', { readKey: 'wrong' });
	await check('Error', { readKey: '', writeKey: '', ingestKey: '', executeKey: '' });
	await check('OK', { readKey: '' });
	await check('Error', { url: 'http://127.0.0.1:9' });
	const secret = async (signingSecret) => {
		const { id } = credentials.mcpdWebhookApi;
		return (await n8n.testCredential(id, 'mcpdWebhookApi', { signingSecret })).status;
	};
	assert.equal(await secret(SECRET), 'OK');
	assert.equal(await secret('short'), 'Error');
}

const steps = [
	{ action: { tool: 'look_up_order', toolInput: { id: 1042 } }, observation: { eta: 'Thursday' } },
];

async function testRecord() {
	const session = randomUUID();
	const recorded = await one('run', 'record', {
		name: 'Order support',
		input: 'Where is order 1042?',
		output: 'It arrives on Thursday.',
		model: 'gpt-4o-mini',
		inputTokens: 412,
		outputTokens: 38,
		additionalFields: {
			provider: 'openai',
			system: 'You answer questions about orders.',
			cachedTokens: 128,
			reasoningTokens: 12,
			finishReason: 'stop',
			durationMs: 1500,
			sessionId: session,
			tags: 'n8n, support',
			environment: 'test',
			metadata: '{"tier":"gold"}',
			toolCalls: JSON.stringify(steps),
		},
	});
	assert.match(recorded.trace_id, /^[\da-f]{32}$/);
	assert.match(recorded.url, new RegExp(`^${MCPD_URL}/app\\?.*trace=${recorded.trace_id}`));

	const { trace, spans } = await mcpd('GET', `/v1/api/traces/${recorded.trace_id}`);
	assert.equal(trace.usage.input_tokens, 412);
	assert.equal(trace.usage.output_tokens, 38);
	assert.ok(trace.cost.total_cost > 0);
	assert.deepEqual(trace.tags, ['n8n', 'support']);
	assert.equal(trace.correlation.session_id, session);
	assert.equal(trace.duration_ns, 1.5e9);
	assert.deepEqual(spans.map(({ kind }) => kind).sort(), [
		'agent_run',
		'model_generation',
		'tool_call',
	]);
	const model = spans.find(({ kind }) => kind === 'model_generation');
	assert.equal(model.usage.input_details.cache_read, 128);
	assert.equal(model.usage.output_details.reasoning, 12);
	assert.equal(model.finish_reason, 'stop');
	assert.equal(model.input[0].role, 'system');

	const filters = { session_id: session, filter: '{"field":"metadata.tier","value":"gold"}' };
	const found = await one('run', 'getAll', { startedIn: '-1h', limit: 5, filters });
	assert.equal(found.trace_id, recorded.trace_id);
	assert.equal(found.input, 'Where is order 1042?');
	assert.equal(found.input_tokens, 412);

	const read = await one('run', 'get', { traceId: recorded.trace_id });
	assert.equal(read.output, 'It arrives on Thursday.');
	const tool = read.steps.find(({ kind }) => kind === 'tool_call');
	assert.deepEqual([tool.name, tool.parent], ['look_up_order', 'Order support']);
	assert.deepEqual(tool.output, { eta: 'Thursday' });
	const bare = await one('run', 'get', { traceId: recorded.trace_id, includeContent: false });
	assert.equal(JSON.stringify(bare.steps).includes('Thursday'), false);
	const raw = await one('run', 'get', { traceId: recorded.trace_id, simplify: false });
	assert.equal(raw.spans.length, 3);
}

async function testRecordLess() {
	const { trace_id: silent } = await one('run', 'record', {
		name: 'No content',
		model: 'gpt-4o-mini',
		inputTokens: 5,
		additionalFields: { error: 'The model did not answer' },
	});
	const { trace, spans } = await mcpd('GET', `/v1/api/traces/${silent}`);
	assert.equal(trace.outcome, 'failed');
	assert.ok(spans.every((span) => span.input === undefined && span.output === undefined));
	assert.equal(spans[0].error.message, 'The model did not answer');

	const items = await run(mcpdNode('run', 'record', { name: '={{ $json.name }}' }), [
		{ name: 'x' },
		{ name: 'y' },
	]);
	assert.equal(new Set(items.map(({ trace_id }) => trace_id)).size, 2);
}

async function testScores() {
	const scorer = `check_${randomUUID().slice(0, 8)}`;
	const session = randomUUID();
	const record = { name: 'Scored', output: 'ok', additionalFields: { sessionId: session } };
	const recorded = await run(mcpdNode('run', 'record', record), [{}, {}]);
	const [first, second] = recorded.map(({ trace_id }) => trace_id);
	const open = { startedIn: 'any', filters: { session_id: session, notScoredBy: scorer } };
	assert.equal((await run(mcpdNode('run', 'getAll', open))).length, 2);

	const score = await one('score', 'create', {
		traceId: first,
		scorerId: scorer,
		value: 0.4,
		additionalFields: { reason: 'No order number', label: 'fail', metadata: '{"a":1}' },
	});
	assert.deepEqual([score.value, score.min, score.max], [0.4, 0, 1]);
	const left = await one('run', 'getAll', open);
	assert.equal(left.trace_id, second);
	const filters = { session_id: session, has_score: scorer, score_below: 0.5 };
	const low = await one('run', 'getAll', { startedIn: 'any', filters });
	assert.equal(low.scores[scorer], 0.4);

	await one('feedback', 'create', { traceId: first, kind: 'thumbs', thumbs: 'down' });
	await one('feedback', 'create', { traceId: first, kind: 'rating', rating: 2 });
	await one('feedback', 'create', {
		traceId: first,
		kind: 'correction',
		text: 'It arrives on Friday.',
		additionalFields: { author_id: 'ann', author_kind: 'reviewer', comment: 'I called them' },
	});
	const read = await one('run', 'get', { traceId: first });
	// The template that scores every new run can be at work on this one too.
	const mine = read.scores.find(({ scorer_id }) => scorer_id === scorer);
	assert.equal(mine.reason, 'No order number');
	assert.deepEqual(read.feedback.map(({ kind }) => kind).sort(), [
		'correction',
		'rating',
		'thumbs',
	]);

	const outside = await refusal('score', 'create', { traceId: first, scorerId: 'x', value: 7 });
	assert.match(outside.message, /outside the scale/);
}

const byName = (value) => ({ __rl: true, mode: 'id', value });

async function testPrompts() {
	const name = `support/${randomUUID().slice(0, 8)}`;
	const template = 'Answer {{customer}} about order {{order.id}}.';
	await mcpd('POST', '/v1/api/prompts', { name, template, config: { model: 'gpt-4o-mini' } });
	await mcpd('POST', '/v1/api/prompts', { name, template: 'New: {{customer}}' });
	const path = `/v1/api/prompts/${encodeURIComponent(name)}/labels/production`;
	await mcpd('PUT', path, { version: 1 });

	const variable = [
		{ name: 'customer', value: 'Ann' },
		{ name: 'order.id', value: '={{ $json.order }}' },
	];
	const parameters = { prompt: byName(name), variables: { variable } };
	const [prompt] = await run(mcpdNode('prompt', 'get', parameters), [{ order: 1042 }]);
	assert.equal(prompt.text, 'Answer Ann about order 1042.');
	assert.deepEqual([prompt.version, prompt.config.model], [1, 'gpt-4o-mini']);
	const latest = { prompt: byName(name), versionBy: 'latest', fillIn: false };
	assert.equal((await one('prompt', 'get', latest)).text, 'New: {{customer}}');
	const fixed = { prompt: byName(name), versionBy: 'number', version: 1, fillIn: false };
	assert.equal((await one('prompt', 'get', fixed)).version, 1);
	const hole = await refusal('prompt', 'get', { prompt: byName(name) });
	assert.match(hole.message, /without a value: customer, order\.id/);
	const unknown = await refusal('prompt', 'get', { prompt: byName('nobody') });
	assert.match(unknown.message, /nobody/);

	const chat = `${name}-chat`;
	const messages = [
		{ role: 'system', content: 'You help {{who}}.' },
		{ role: 'user', content: 'Hello' },
	];
	await mcpd('POST', '/v1/api/prompts', { name: chat, messages });
	const variables = { variable: [{ name: 'who', value: 'Ann' }] };
	const filled = await one('prompt', 'get', {
		prompt: byName(chat),
		versionBy: 'latest',
		variables,
	});
	assert.deepEqual([filled.system, filled.user], ['You help Ann.', 'Hello']);

	const lookup = (kind, methodName) =>
		n8n.call('POST', `/dynamic-node-parameters/${kind}`, {
			path: 'parameters.x',
			nodeTypeAndVersion: { name: 'n8n-nodes-mcpd.mcpd', version: 1 },
			methodName,
			currentNodeParameters: {},
			credentials: { mcpdApi: credentials.mcpdApi },
		});
	const { results } = await lookup('resource-locator-results', 'getPrompts');
	assert.ok(results.some(({ value }) => value === name));
	assert.ok(Array.isArray(await lookup('options', 'getDestinations')));
}

/** Activates a trigger, and returns its URL and what it started with. */
async function trigger(events) {
	const webhookId = randomUUID();
	const node = {
		name: 'mcpd Trigger',
		type: 'n8n-nodes-mcpd.mcpdTrigger',
		typeVersion: 1,
		webhookId,
		parameters: { events },
		...using('mcpdWebhookApi'),
	};
	const next = { name: 'Next', type: 'n8n-nodes-base.noOp', typeVersion: 1 };
	const id = await n8n.activate(`Trigger ${webhookId}`, [node, next]);
	const url = `${N8N_URL}/webhook/${webhookId}/mcpd`;
	// n8n 2 answers the activation before it registers the webhook.
	await until('the webhook', async () => (await fetch(url, { method: 'POST' })).status === 401);
	const items = async () => {
		const executions = await n8n.executions(id, 'mcpd Trigger');
		assert.ok(executions.every(({ status }) => status === 'success'));
		return executions.flatMap(({ output }) => output);
	};
	return { url, items };
}

const destination = (name, url) =>
	mcpd('POST', '/v1/api/destinations', { name, channel: 'webhook', url, secret: SECRET });

async function testDeliveries() {
	const target = await trigger(['run.failed', 'test']);
	const send = async (body, { secret = SECRET, age = 0 } = {}) => {
		const text = typeof body === 'string' ? body : JSON.stringify(body);
		const time = Math.floor(Date.now() / 1000) - age;
		const mac = createHmac('sha256', secret).update(`${time}.${text}`).digest('hex');
		const headers = {
			'content-type': 'application/json',
			'mcpd-signature': `t=${time},v1=${mac}`,
		};
		return (await fetch(target.url, { method: 'POST', headers, body: text })).status;
	};
	const failed = { id: 'run:1', type: 'run.failed', run_id: 'run_1' };
	assert.equal(await send(failed, { secret: 'another-secret-here' }), 401);
	assert.equal(await send(failed, { age: 400 }), 401);
	assert.equal(await send('[]'), 400);
	// n8n itself refuses a body that is not JSON.
	assert.ok((await send('no json')) >= 400);
	assert.equal(await send(failed), 200);
	assert.equal(await send(failed), 200);
	assert.equal(await send({ id: 'run:2', type: 'run.succeeded' }), 200);

	const { id } = await destination(`Test ${randomUUID()}`, target.url);
	const [delivery] = await mcpd('POST', `/v1/api/destinations/${id}/test`);
	assert.equal(delivery.state, 'delivered', delivery.last_error);
	await until('two executions', async () => (await target.items()).length >= 2);
	const items = await target.items();
	assert.deepEqual(items.map(({ type }) => type).sort(), ['run.failed', 'test']);
}

async function testAlert() {
	const target = await trigger(['monitor.tripped']);
	const { id } = await destination(`Alerts ${randomUUID()}`, target.url);
	const service = randomUUID();
	const environment = `alert-${service.slice(0, 8)}`;
	const { monitor } = await mcpd('POST', '/v1/api/monitors', {
		name: 'Failed runs',
		watch: 'error_rate',
		compare: 'above',
		threshold: 0.1,
		min_samples: 1,
		filter: { field: 'environment', value: environment },
		destinations: [id],
	});
	const additionalFields = { error: 'broken', environment };
	await one('run', 'record', { name: 'Broken', additionalFields });
	const [alert] = await until(
		'the alert',
		async () => {
			const items = await target.items();
			return items.length > 0 && items;
		},
		120,
	);
	assert.deepEqual([alert.type, alert.monitor_id], ['monitor.tripped', monitor.id]);
	assert.equal(alert.value, 1);
	const seen = await one('alert', 'acknowledge', { alertId: alert.monitor_id, group: '' });
	assert.equal(seen.condition, 'acknowledged');
}

async function testWorkflowRuns() {
	const definition = `refund_${randomUUID().slice(0, 8)}`;
	const approval = {
		kind: 'wait_event',
		id: 'approval',
		event: 'approved',
		key: '${input.order}',
		timeout_ms: 600_000,
		message: 'Refund ${input.order}?',
		payload_schema: {
			type: 'object',
			properties: { approved: { type: 'boolean' } },
			required: ['approved'],
		},
	};
	const body = { steps: [approval], output: { approved: '${steps.approval.output.approved}' } };
	await mcpd('POST', '/v1/api/definitions', { id: definition, body });
	const target = await trigger(['run.succeeded']);
	const { id: destinationId } = await destination(`Runs ${randomUUID()}`, target.url);

	const start = {
		definition: byName(definition),
		input: '={{ { order: $json.order } }}',
		onEnd: 'destination',
		destinationId,
	};
	const [started] = await run(mcpdNode('workflowRun', 'start', start), [{ order: 'o-1' }]);
	assert.equal(started.status, 'running');
	const again = { ...start, additionalFields: { idempotency_key: started.idempotency_key } };
	const [same] = await run(mcpdNode('workflowRun', 'start', again), [{ order: 'o-1' }]);
	assert.equal(same.run_id, started.run_id);

	const waits = await run(mcpdNode('workflowRun', 'getWaiting', { returnAll: true }));
	const wait = waits.find(({ run_id }) => run_id === started.run_id);
	assert.deepEqual([wait.message, wait.step_key], ['Refund o-1?', 'approval']);

	const runId = started.run_id;
	const wrong = await refusal('workflowRun', 'signal', { runId, event: 'approved' });
	assert.match(wrong.message, /approved/);
	const payload = '{"approved": true}';
	const receipt = await one('workflowRun', 'signal', { runId, event: 'approved', payload });
	assert.equal(receipt.outcome, 'delivered');
	const ended = await one('workflowRun', 'get', { runId });
	assert.deepEqual([ended.status, ended.output], ['succeeded', { approved: true }]);
	const [notice] = await until(
		'the notice',
		async () => {
			const items = await target.items();
			return items.length > 0 && items;
		},
		120,
	);
	assert.deepEqual([notice.type, notice.run_id], ['run.succeeded', runId]);
}

async function testWait() {
	const definition = `pause_${randomUUID().slice(0, 8)}`;
	const steps = [{ kind: 'sleep', id: 'rest', ms: 1500 }];
	await mcpd('POST', '/v1/api/definitions', { id: definition, body: { steps } });
	const first = mcpdNode('workflowRun', 'start', {
		definition: byName(definition),
		onEnd: 'url',
		endUrl: '={{ $execution.resumeUrl }}',
	});
	const wait = {
		name: 'Wait',
		type: 'n8n-nodes-base.wait',
		typeVersion: 1.1,
		webhookId: randomUUID(),
		parameters: { resume: 'webhook', httpMethod: 'POST', options: {} },
	};
	const { id } = await start([first, wait]);
	const [ended] = await until('the end of the wait', async () => {
		const executions = await n8n.executions(id, 'Wait');
		return executions.length > 0 && executions;
	});
	assert.equal(ended.output[0].body.type, 'run.succeeded', JSON.stringify(ended));
}

async function testRefusals() {
	const unknown = { traceId: '0123456789abcdef0123456789abcdef' };
	assert.ok((await refusal('run', 'get', unknown)).message);
	const wrong = await save('mcpdApi', { ...api, readKey: 'wrong' });
	const key = await refusal('run', 'getAll', {}, using('mcpdApi', wrong));
	assert.match(key.message, /refused the key/);
	assert.match(key.description, /scope 'read'.*'Read Key'/);
	const nowhere = await save('mcpdApi', { ...api, url: 'http://127.0.0.1:9' });
	const down = await refusal('run', 'record', { name: 'x' }, using('mcpdApi', nowhere));
	assert.match(down.message, /does not answer at http:\/\/127\.0\.0\.1:9/);
	const broken = { name: 'x', additionalFields: { toolCalls: '{"a":1}' } };
	assert.match((await refusal('run', 'record', broken)).message, /wrong form/);

	// A daemon that is down does not stop a workflow that continues on errors.
	const record = mcpdNode(
		'run',
		'record',
		{ name: 'x' },
		{
			...using('mcpdApi', nowhere),
			onError: 'continueRegularOutput',
		},
	);
	const [passed] = await run(record);
	assert.match(passed.error, /does not answer/);
}

async function testTool() {
	const { trace_id } = await one('run', 'record', {
		name: 'Found by an agent',
		input: 'Order 1042',
	});
	const path = randomUUID();
	const position = [0, 0];
	const nodes = [
		{
			name: 'Webhook',
			type: 'n8n-nodes-base.webhook',
			typeVersion: 2,
			webhookId: path,
			parameters: { path, httpMethod: 'POST', responseMode: 'lastNode' },
		},
		{
			name: 'Agent',
			type: '@n8n/n8n-nodes-langchain.agent',
			typeVersion: 2,
			parameters: {
				promptType: 'define',
				text: 'What happened to order 1042?',
				options: { returnIntermediateSteps: true },
			},
		},
		{
			name: 'Model',
			type: '@n8n/n8n-nodes-langchain.lmChatOpenAi',
			typeVersion: 1.2,
			parameters: { model: { __rl: true, mode: 'id', value: 'gpt-4o-mini' }, options: {} },
			...using('openAiApi'),
		},
		{
			name: 'Find runs',
			type: 'n8n-nodes-mcpd.mcpdTool',
			typeVersion: 1,
			parameters: {
				resource: 'run',
				operation: 'getAll',
				startedIn: 'any',
				filters: { q: "={{ $fromAI('text', 'Words to look for', 'string') }}" },
			},
			...using('mcpdApi'),
		},
	].map((node) => ({ id: randomUUID(), position, ...node }));
	const to = (type) => ({ [type]: [[{ node: 'Agent', type, index: 0 }]] });
	const connections = {
		Webhook: to('main'),
		Model: to('ai_languageModel'),
		'Find runs': to('ai_tool'),
	};
	await n8n.activateRaw('Agent with mcpd', nodes, connections);
	const answer = await until('the agent', async () => {
		const response = await fetch(`${N8N_URL}/webhook/${path}`, { method: 'POST' });
		return response.status !== 404 && (await response.json());
	});
	assert.equal(answer.output, 'Order 1042 arrives on Thursday.', JSON.stringify(answer));
	assert.ok(JSON.stringify(answer.intermediateSteps[0].observation).includes(trace_id));
}

/** Imports a template, with the credentials of the test, a new URL and changes to some nodes. */
async function useTemplate(file, changes = {}) {
	const text = await readFile(new URL(`../templates/${file}.json`, import.meta.url), 'utf8');
	const { name, nodes, connections } = JSON.parse(text);
	assert.ok(
		nodes.every((node) => !node.credentials),
		`${file} has credentials`,
	);
	const types = {
		'n8n-nodes-mcpd.mcpd': 'mcpdApi',
		'n8n-nodes-mcpd.mcpdTrigger': 'mcpdWebhookApi',
		'n8n-nodes-base.emailSend': 'smtp',
		'@n8n/n8n-nodes-langchain.lmChatOpenAi': 'openAiApi',
	};
	const all = nodes.map((node) => ({
		...node,
		...(types[node.type] && using(types[node.type])),
		...(node.webhookId && { webhookId: randomUUID() }),
		...changes[node.name],
	}));
	const id = await n8n.activateRaw(name, all, connections);
	return { id, find: (wanted) => all.find((node) => node.name === wanted) };
}

const webhookStart = () => {
	const path = randomUUID();
	const parameters = { path, httpMethod: 'POST', responseMode: 'lastNode' };
	const node = { type: 'n8n-nodes-base.webhook', typeVersion: 2, webhookId: path, parameters };
	const start = (body) =>
		until('the webhook', async () => {
			const answer = await fetch(`${N8N_URL}/webhook/${path}`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(body),
			});
			return answer.status !== 404 && (await answer.json());
		});
	return { node, start };
};

async function testAskAPerson() {
	const mail = await receiveMail();
	const smtp = { host: '127.0.0.1', port: mail.port, secure: false, disableStartTls: true };
	credentials.smtp = await save('smtp', { ...smtp, user: '', password: '', hostName: '' });
	const { find } = await useTemplate('ask-a-person-when-a-monitor-fires');
	const url = `${N8N_URL}/webhook/${find('Monitor fired').webhookId}/mcpd`;
	await until('the webhook', async () => (await fetch(url, { method: 'POST' })).status === 401);

	const { id } = await destination(`Mail ${randomUUID()}`, url);
	const environment = `ask-${randomUUID().slice(0, 8)}`;
	const { monitor } = await mcpd('POST', '/v1/api/monitors', {
		name: 'Failed runs, by mail',
		watch: 'error_rate',
		compare: 'above',
		threshold: 0.1,
		min_samples: 1,
		filter: { field: 'environment', value: environment },
		destinations: [id],
	});
	const additionalFields = { error: 'broken', environment };
	const { trace_id } = await one('run', 'record', { name: 'Asked about', additionalFields });
	const letter = await until('the mail', () => mail.received[0], 120);
	assert.match(letter, /Subject: Failed runs, by mail/);
	assert.ok(letter.includes(trace_id), letter);
	const links = [...letter.matchAll(/href="([^"]*approved=true[^"]*)"/g)].map(([, link]) => link);
	const link = new URL(links[0].replaceAll('&amp;', '&'));
	// The mail can come before n8n saved that the execution waits.
	let refused = '';
	const clicked = async () => {
		const answer = await fetch(new URL(`${link.pathname}${link.search}`, N8N_URL), {
			headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Firefox/140.0' },
		});
		if (!answer.ok) refused = `${answer.status} ${(await answer.text()).slice(0, 300)}`;
		return answer.ok;
	};
	await until('the answer', clicked, 40).catch(() => assert.fail(`${link}: ${refused}`));
	await until('the acknowledgement', async () => {
		const states = await mcpd('GET', '/v1/api/monitors');
		const mine = states.find((state) => state.monitor.id === monitor.id);
		return mine.condition === 'acknowledged';
	});
	mail.close();
}

async function testScoreNewRuns() {
	const session = randomUUID();
	const items = [{ output: 'It arrives on 4 May.' }, { output: 'I do not know.' }];
	const parameters = {
		name: 'To score',
		output: '={{ $json.output }}',
		additionalFields: { sessionId: session },
	};
	const recorded = await run(mcpdNode('run', 'record', parameters), items);
	const { node, start } = webhookStart();
	await useTemplate('score-new-runs-with-your-own-check', { 'Every 5 minutes': node });
	await start({});
	const scores = async () => {
		const filters = { session_id: session, has_score: 'has_number' };
		const found = await run(mcpdNode('run', 'getAll', { startedIn: 'any', filters }));
		return Object.fromEntries(found.map((entry) => [entry.trace_id, entry.scores.has_number]));
	};
	const [good, bad] = recorded.map(({ trace_id }) => trace_id);
	assert.deepEqual(await scores(), { [good]: 1, [bad]: 0 });
}

async function testAnswerWithPrompt() {
	await mcpd('POST', '/v1/api/prompts', {
		name: 'support',
		template: 'You answer questions about orders.',
		labels: ['production'],
	});
	const { node, start } = webhookStart();
	const body = { sessionId: randomUUID(), chatInput: 'Where is order 1042?' };
	// The chat trigger gives the two fields at the top, the webhook gives them in `body`.
	const text = await readFile(
		new URL('../templates/answer-with-a-prompt-from-mcpd.json', import.meta.url),
		'utf8',
	);
	const { nodes } = JSON.parse(text);
	const changes = { 'Chat message': node };
	for (const entry of nodes) {
		const changed = JSON.stringify(entry.parameters).replaceAll(
			"$('Chat message').first().json.",
			"$('Chat message').first().json.body.",
		);
		if (entry.name !== 'Chat message') changes[entry.name] = { parameters: JSON.parse(changed) };
	}
	await useTemplate('answer-with-a-prompt-from-mcpd', changes);
	const answer = await start(body);
	assert.equal(answer.output, 'Order 1042 arrives on Thursday.', JSON.stringify(answer));
	const filters = { session_id: body.sessionId };
	const found = await one('run', 'getAll', { startedIn: 'any', filters });
	assert.deepEqual([found.name, found.input], ['Support chat', body.chatInput]);
	const { spans } = await mcpd('GET', `/v1/api/traces/${found.trace_id}`);
	const model = spans.find(({ kind }) => kind === 'model_generation');
	assert.equal(model.attributes['mcpd.prompt.version'], 1);
}

const tests = {
	testCredentials,
	testRecord,
	testRecordLess,
	testScores,
	testPrompts,
	testDeliveries,
	testAlert,
	testWorkflowRuns,
	testWait,
	testRefusals,
	testTool,
	testAskAPerson,
	testScoreNewRuns,
	testAnswerWithPrompt,
};
// ONLY=testRecord,testTool runs a part of the tests.
const only = (process.env.ONLY ?? '').split(',').filter(Boolean);
const names = Object.keys(tests).filter((name) => only.length === 0 || only.includes(name));
const results = await Promise.allSettled(names.map((name) => tests[name]()));
results.forEach(({ status, reason }, i) => {
	console.log(`${status === 'fulfilled' ? 'ok' : 'FAIL'}: ${names[i]}`);
	if (reason) console.error(reason);
});
const passed = results.filter(({ status }) => status === 'fulfilled').length;
console.log(`${passed} of ${names.length} passed`);
process.exit(passed < names.length ? 1 : 0);
