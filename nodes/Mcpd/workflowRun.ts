import type { IDataObject, IExecuteFunctions, INodeProperties } from 'n8n-workflow';

import { list, request, serverOf } from './api';
import {
	collection,
	filled,
	json,
	limitFields,
	limitOf,
	on,
	required,
	simplifyField,
	stableId,
	text,
	type Operation,
} from './operation';
import { simpleWait, simpleWorkflowRun } from './shapes';

const RESOURCE = 'workflowRun';

export const workflowRunFields: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: [RESOURCE] } },
		options: [
			{
				name: 'Get',
				value: 'get',
				action: 'Get workflow run',
				description: 'Get one durable workflow run with its steps and open waits',
			},
			{
				name: 'Get Many Waiting',
				value: 'getWaiting',
				action: 'Get many waiting workflow runs',
				description: 'Get the runs that wait for an answer, with the question of each',
			},
			{
				name: 'Send Signal',
				value: 'signal',
				action: 'Send signal to workflow run',
				description: 'Answer a run that waits for an event, for example with an approval',
			},
			{
				name: 'Start',
				value: 'start',
				action: 'Start workflow run',
				description: 'Start a durable workflow whose steps run in your own worker',
			},
		],
		default: 'start',
	},
	{
		displayName: 'Definition',
		name: 'definition',
		type: 'resourceLocator',
		default: { mode: 'list', value: '' },
		required: true,
		description: 'The workflow definition to run',
		displayOptions: on(RESOURCE, ['start']),
		modes: [
			{
				displayName: 'From List',
				name: 'list',
				type: 'list',
				typeOptions: { searchListMethod: 'getDefinitions', searchable: true },
			},
			{ displayName: 'By ID', name: 'id', type: 'string', placeholder: 'e.g. support_ticket' },
		],
	},
	{
		displayName: 'Input (JSON)',
		name: 'input',
		type: 'json',
		default: '{}',
		displayOptions: on(RESOURCE, ['start']),
	},
	{
		displayName: 'When the Run Ends',
		name: 'onEnd',
		type: 'options',
		options: [
			{ name: 'Tell a Saved Destination', value: 'destination' },
			{
				name: 'Tell a URL',
				value: 'url',
				description: 'Such as the resume URL of a Wait node',
			},
			{ name: 'Tell Nobody', value: 'nobody' },
		],
		default: 'nobody',
		displayOptions: on(RESOURCE, ['start']),
	},
	{
		displayName: 'Destination Name or ID',
		name: 'destinationId',
		type: 'options',
		typeOptions: { loadOptionsMethod: 'getDestinations' },
		default: '',
		required: true,
		description:
			'A destination from the Monitors screen of mcpd. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
		displayOptions: on(RESOURCE, ['start'], { onEnd: ['destination'] }),
	},
	{
		displayName: 'URL',
		name: 'endUrl',
		type: 'string',
		default: '',
		required: true,
		placeholder: 'e.g. {{ $execution.resumeUrl }}',
		description:
			'Where to send the notice, without a signature. For an mcpd Trigger node, which needs a signature, use a saved destination.',
		displayOptions: on(RESOURCE, ['start'], { onEnd: ['url'] }),
	},
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: on(RESOURCE, ['start']),
		options: [
			{
				displayName: 'Idempotency Key',
				name: 'idempotency_key',
				type: 'string',
				default: '',
				description:
					'A second start with this key within 24 hours returns the first run. The default is one key for each execution and item.',
			},
			{
				displayName: 'Priority',
				name: 'priority',
				type: 'number',
				typeOptions: { minValue: -100, maxValue: 100 },
				default: 0,
				description: 'Workers get the steps of the higher priority first',
			},
			{ displayName: 'Session ID', name: 'session_id', type: 'string', default: '' },
			{ displayName: 'User ID', name: 'user_id', type: 'string', default: '' },
			{
				displayName: 'Version',
				name: 'version',
				type: 'number',
				typeOptions: { minValue: 1 },
				default: 1,
				description: 'The default is the newest version',
			},
		],
	},
	{
		displayName: 'Run ID',
		name: 'runId',
		type: 'string',
		default: '',
		required: true,
		placeholder: 'e.g. run_1c4f9b02e7d3a856',
		displayOptions: on(RESOURCE, ['get', 'signal']),
	},
	{
		displayName: 'Event',
		name: 'event',
		type: 'string',
		default: '',
		required: true,
		placeholder: 'e.g. approved',
		description: 'The name of the event that the run waits for',
		displayOptions: on(RESOURCE, ['signal']),
	},
	{
		displayName: 'Payload (JSON)',
		name: 'payload',
		type: 'json',
		default: '{}',
		description: 'The answer. It becomes the output of the waiting step.',
		displayOptions: on(RESOURCE, ['signal']),
	},
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: on(RESOURCE, ['signal']),
		options: [
			{
				displayName: 'Event ID',
				name: 'event_id',
				type: 'string',
				default: '',
				description:
					'A second signal with the same ID is ignored. The default is one ID for each execution and item.',
			},
			{
				displayName: 'Step Key',
				name: 'step_key',
				type: 'string',
				default: '',
				description: 'Which step, when more than one waits for the event',
			},
		],
	},
	...limitFields(RESOURCE, 'getWaiting'),
	{
		displayName: 'Filters',
		name: 'filters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: on(RESOURCE, ['getWaiting']),
		options: [
			{
				displayName: 'Event',
				name: 'event',
				type: 'string',
				default: '',
				description: 'Only runs that wait for this event',
			},
		],
	},
	simplifyField(RESOURCE, ['get', 'getWaiting']),
];

function onEnd(context: IExecuteFunctions, item: number): IDataObject | undefined {
	const kind = text(context, 'onEnd', item);
	if (kind === 'destination') {
		return { destination_id: required(context, 'destinationId', 'Destination', item) };
	}
	return kind === 'url' ? { url: required(context, 'endUrl', 'URL', item) } : undefined;
}

const pathOf = (runId: string) => `/v1/api/runs/${encodeURIComponent(runId)}`;

export const workflowRunOperations: Record<string, Operation> = {
	async start(context, item) {
		const { project } = await serverOf(context);
		const { session_id, user_id, ...more } = collection(context, 'additionalFields', item);
		const correlation = filled({ session_id, user_id });
		return await request(context, 'POST', '/v1/api/runs', {
			body: filled({
				project,
				definition_id: required(context, 'definition', 'Definition', item),
				input: json(
					context,
					context.getNodeParameter('input', item),
					'Input (JSON)',
					item,
				) as IDataObject,
				idempotency_key: `n8n:${stableId(context, item, 'start')}`,
				...filled(more),
				correlation: Object.keys(correlation).length > 0 ? { project, ...correlation } : undefined,
				on_end: onEnd(context, item),
			}),
		});
	},

	async get(context, item) {
		const detail = await request(
			context,
			'GET',
			pathOf(required(context, 'runId', 'Run ID', item)),
		);
		if (!context.getNodeParameter('simplify', item)) return detail;
		return simpleWorkflowRun(detail) as IDataObject;
	},

	async getWaiting(context, item) {
		const { project } = await serverOf(context);
		const qs = filled({ project, ...collection(context, 'filters', item) });
		const waits = await list(context, '/v1/api/waits', 'waits', qs, limitOf(context, item));
		if (!context.getNodeParameter('simplify', item)) return waits;
		return waits.map((wait) => simpleWait(wait) as IDataObject);
	},

	async signal(context, item) {
		const runId = required(context, 'runId', 'Run ID', item);
		const receipt = await request(context, 'POST', `${pathOf(runId)}/signal`, {
			body: filled({
				event: required(context, 'event', 'Event', item),
				payload: json(
					context,
					context.getNodeParameter('payload', item),
					'Payload (JSON)',
					item,
				) as IDataObject,
				event_id: `n8n:${stableId(context, item, 'signal')}`,
				...filled(collection(context, 'additionalFields', item)),
			}),
		});
		return { run_id: runId, ...receipt };
	},
};
