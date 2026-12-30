import { NodeOperationError, type IDataObject, type INodeProperties } from 'n8n-workflow';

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
	words,
	type Operation,
} from './operation';
import { period, toSpans, toToolCalls } from './record';
import { runUrl, simpleDetail, simpleRun } from './shapes';
import { instant } from './time';

export const runFields: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['run'] } },
		options: [
			{
				name: 'Get',
				value: 'get',
				action: 'Get run',
				description: 'Get one run with its steps, prompts, answers, scores and feedback',
			},
			{
				name: 'Get Many',
				value: 'getAll',
				action: 'Get many runs',
				description: 'Find runs of AI agents by text, status, model, user, cost or score',
			},
			{
				name: 'Record',
				value: 'record',
				action: 'Record run',
				description:
					'Record an AI step of this workflow as a run, with its prompt, answer, tokens and tool calls',
			},
		],
		default: 'getAll',
	},
	{
		displayName: 'Trace ID',
		name: 'traceId',
		type: 'string',
		default: '',
		required: true,
		placeholder: 'e.g. 4bf92f3577b34da6a3ce929d0e0e4736',
		description: 'The ID of the run: the trace_id of Get Many or Record',
		displayOptions: on('run', ['get']),
	},
	{
		displayName: 'Include Content',
		name: 'includeContent',
		type: 'boolean',
		default: true,
		description: 'Whether to return the input and output of the run and of each step',
		displayOptions: on('run', ['get'], { simplify: [true] }),
	},
	{
		displayName: 'Started In',
		name: 'startedIn',
		type: 'options',
		options: [
			{ name: 'Any Time', value: 'any' },
			{ name: 'Last 24 Hours', value: '-24h' },
			{ name: 'Last 30 Days', value: '-30d' },
			{ name: 'Last 7 Days', value: '-7d' },
			{ name: 'Last Hour', value: '-1h' },
			{ name: 'Period', value: 'period' },
		],
		default: '-24h',
		description: 'When the runs started',
		displayOptions: on('run', ['getAll']),
	},
	{
		displayName: 'From',
		name: 'from',
		type: 'dateTime',
		default: '',
		displayOptions: on('run', ['getAll'], { startedIn: ['period'] }),
	},
	{
		displayName: 'To',
		name: 'to',
		type: 'dateTime',
		default: '',
		displayOptions: on('run', ['getAll'], { startedIn: ['period'] }),
	},
	...limitFields('run', 'getAll'),
	{
		displayName: 'Filters',
		name: 'filters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: on('run', ['getAll']),
		options: [
			{ displayName: 'Environment', name: 'environment', type: 'string', default: '' },
			{
				displayName: 'Filter (JSON)',
				name: 'filter',
				type: 'json',
				default: '',
				description:
					'A filter with and, or and not over every field of a run, as in <a href="https://mcpd.sh/docs/queries">the mcpd docs</a>',
			},
			{
				displayName: 'Min Cost (USD)',
				name: 'min_cost',
				type: 'number',
				typeOptions: { minValue: 0, numberPrecision: 6 },
				default: 0,
			},
			{
				displayName: 'Min Duration (Ms)',
				name: 'min_duration_ms',
				type: 'number',
				typeOptions: { minValue: 0 },
				default: 0,
			},
			{
				displayName: 'Model',
				name: 'model',
				type: 'string',
				default: '',
				placeholder: 'e.g. gpt-4o-mini',
			},
			{
				displayName: 'Name',
				name: 'name',
				type: 'string',
				default: '',
				description: 'The exact name of the run',
			},
			{
				displayName: 'Not Scored By',
				name: 'notScoredBy',
				type: 'string',
				default: '',
				placeholder: 'e.g. has_order_number',
				description: 'Only runs that have no score from this scorer yet',
			},
			{
				displayName: 'Outcome',
				name: 'outcome',
				type: 'options',
				options: [
					{ name: 'Blocked', value: 'blocked', description: 'A guardrail stopped the run' },
					{ name: 'Cancelled', value: 'cancelled' },
					{ name: 'Failed', value: 'failed', description: 'One step or more failed' },
					{ name: 'Running', value: 'running' },
					{ name: 'Succeeded', value: 'succeeded' },
				],
				default: 'failed',
			},
			{
				displayName: 'Score Above',
				name: 'score_above',
				type: 'number',
				typeOptions: { numberPrecision: 4 },
				default: 0,
				description: "Needs 'Scored By'",
			},
			{
				displayName: 'Score Below',
				name: 'score_below',
				type: 'number',
				typeOptions: { numberPrecision: 4 },
				default: 0.5,
				description: "Needs 'Scored By'",
			},
			{
				displayName: 'Scored By',
				name: 'has_score',
				type: 'string',
				default: '',
				placeholder: 'e.g. answer_relevance',
				description: 'Only runs with a score from this scorer',
			},
			{ displayName: 'Session ID', name: 'session_id', type: 'string', default: '' },
			{
				displayName: 'Tags',
				name: 'tags',
				type: 'string',
				default: '',
				description: 'Only runs with all of these tags, separated by commas',
			},
			{
				displayName: 'Text',
				name: 'q',
				type: 'string',
				default: '',
				description: 'Words in the names, prompts or answers of the run',
			},
			{ displayName: 'User ID', name: 'user_id', type: 'string', default: '' },
		],
	},
	{
		displayName: 'Sort By',
		name: 'sort',
		type: 'options',
		options: [
			{ name: 'Cost', value: 'cost' },
			{ name: 'Duration', value: 'duration' },
			{ name: 'Start Time', value: 'start_time' },
			{ name: 'Tokens', value: 'tokens' },
		],
		default: 'start_time',
		description: 'The highest or newest runs come first',
		displayOptions: on('run', ['getAll']),
	},
	{
		displayName: 'Name',
		name: 'name',
		type: 'string',
		default: '={{ $workflow.name }}',
		required: true,
		description: 'What the run is called in mcpd. Use one name for each agent or AI step.',
		displayOptions: on('run', ['record']),
	},
	{
		displayName: 'Input',
		name: 'input',
		type: 'string',
		typeOptions: { rows: 3 },
		default: '',
		description:
			'The prompt or the question. Leave Input and Output empty to keep the content out of mcpd.',
		displayOptions: on('run', ['record']),
	},
	{
		displayName: 'Output',
		name: 'output',
		type: 'string',
		typeOptions: { rows: 3 },
		default: '',
		description: 'The answer',
		displayOptions: on('run', ['record']),
	},
	{
		displayName: 'Model',
		name: 'model',
		type: 'string',
		default: '',
		placeholder: 'e.g. gpt-4o-mini',
		description: 'The model that answered. mcpd computes the cost from it and the tokens.',
		displayOptions: on('run', ['record']),
	},
	{
		displayName: 'Input Tokens',
		name: 'inputTokens',
		type: 'number',
		typeOptions: { minValue: 0 },
		default: 0,
		description: 'All input tokens, also the cached ones. 0 means unknown.',
		displayOptions: on('run', ['record']),
	},
	{
		displayName: 'Output Tokens',
		name: 'outputTokens',
		type: 'number',
		typeOptions: { minValue: 0 },
		default: 0,
		description: 'All output tokens, also the reasoning ones. 0 means unknown.',
		displayOptions: on('run', ['record']),
	},
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: on('run', ['record']),
		options: [
			{
				displayName: 'Cached Input Tokens',
				name: 'cachedTokens',
				type: 'number',
				typeOptions: { minValue: 0 },
				default: 0,
				description: 'The part of the input tokens that the provider read from its cache',
			},
			{
				displayName: 'Duration (Ms)',
				name: 'durationMs',
				type: 'number',
				typeOptions: { minValue: 0 },
				default: 0,
				description: 'How long the step took, when you do not know both times',
			},
			{
				displayName: 'Ended At',
				name: 'endedAt',
				type: 'dateTime',
				default: '',
				description: 'When the step ended. The default is now.',
			},
			{
				displayName: 'Environment',
				name: 'environment',
				type: 'string',
				default: '',
				placeholder: 'e.g. production',
			},
			{
				displayName: 'Error',
				name: 'error',
				type: 'string',
				default: '',
				description: 'The error message of a step that failed. It marks the run as failed.',
			},
			{
				displayName: 'Finish Reason',
				name: 'finishReason',
				type: 'string',
				default: '',
				placeholder: 'e.g. stop',
			},
			{
				displayName: 'Metadata (JSON)',
				name: 'metadata',
				type: 'json',
				default: '{}',
				description: 'Your own fields, which you can filter runs by',
			},
			{
				displayName: 'Prompt Name',
				name: 'promptName',
				type: 'string',
				default: '',
				description: 'The mcpd prompt that the step used, so that mcpd links the two',
			},
			{
				displayName: 'Prompt Version',
				name: 'promptVersion',
				type: 'number',
				typeOptions: { minValue: 1 },
				default: 1,
			},
			{
				displayName: 'Provider',
				name: 'provider',
				type: 'string',
				default: '',
				placeholder: 'e.g. openai',
			},
			{
				displayName: 'Reasoning Tokens',
				name: 'reasoningTokens',
				type: 'number',
				typeOptions: { minValue: 0 },
				default: 0,
				description: 'The part of the output tokens that the model spent on reasoning',
			},
			{
				displayName: 'Session ID',
				name: 'sessionId',
				type: 'string',
				default: '',
				description: 'Runs with one session ID are shown as one conversation',
			},
			{
				displayName: 'Started At',
				name: 'startedAt',
				type: 'dateTime',
				default: '',
				description: 'When the step started',
			},
			{
				displayName: 'System Message',
				name: 'system',
				type: 'string',
				typeOptions: { rows: 3 },
				default: '',
			},
			{
				displayName: 'Tags',
				name: 'tags',
				type: 'string',
				default: '',
				description: 'Labels, separated by commas',
			},
			{
				displayName: 'Tool Calls (JSON)',
				name: 'toolCalls',
				type: 'json',
				default: '[]',
				description:
					'The intermediateSteps of an AI Agent node (turn on Return Intermediate Steps in its options), or a list of objects with name, input, output, error and duration_ms',
			},
			{
				displayName: 'User ID',
				name: 'userId',
				type: 'string',
				default: '',
				description: 'The person that the run was for. mcpd stores a hash of it.',
			},
		],
	},
	simplifyField('run', ['get', 'getAll']),
];

const TIME_FIELDS = ['from', 'to'] as const;

export const runOperations: Record<string, Operation> = {
	async get(context, item) {
		const id = required(context, 'traceId', 'Trace ID', item);
		const detail = await request(context, 'GET', `/v1/api/traces/${encodeURIComponent(id)}`, {
			qs: { include: 'scores,feedback' },
		});
		if (!context.getNodeParameter('simplify', item)) return detail;
		const { url } = await serverOf(context);
		const withContent = context.getNodeParameter('includeContent', item) as boolean;
		return simpleDetail(detail, url, withContent) as IDataObject;
	},

	async getAll(context, item) {
		const { url, project } = await serverOf(context);
		const { notScoredBy, tags, filter, ...filters } = collection(context, 'filters', item);
		const startedIn = text(context, 'startedIn', item);
		const qs: IDataObject = filled({
			project,
			preview: true,
			sort: text(context, 'sort', item),
			...filters,
			tags: words(tags).join(','),
			from: startedIn.startsWith('-') ? startedIn : undefined,
		});
		const condition = json(context, filter, 'Filter (JSON)', item);
		if (condition !== undefined) qs.filter = JSON.stringify(condition);
		if (startedIn === 'period') {
			for (const field of TIME_FIELDS) {
				const time = instant(context.getNodeParameter(field, item), context.getTimezone());
				if (time) qs[field] = time.toISOString();
			}
		}
		const scorer = String(notScoredBy ?? '').trim();
		const isWanted = (trace: IDataObject) =>
			scorer === '' || !(scorer in ((trace.score_summary ?? {}) as IDataObject));
		const limit = limitOf(context, item);
		const traces = await list(context, '/v1/api/traces', 'traces', qs, limit, isWanted);
		if (!context.getNodeParameter('simplify', item)) return traces;
		return traces.map((trace) => simpleRun(trace, url) as IDataObject);
	},

	async record(context, item) {
		const { url, project } = await serverOf(context);
		const more = collection(context, 'additionalFields', item);
		const known = (value: unknown) => (Number(value) > 0 ? Number(value) : undefined);
		const value = (field: string) => String(more[field] ?? '').trim() || undefined;
		const given = (field: string) => {
			const content = context.getNodeParameter(field, item, '') as unknown;
			return content === '' || content === null ? undefined : content;
		};
		const toolCalls = toToolCalls(json(context, more.toolCalls, 'Tool Calls (JSON)', item));
		if (!toolCalls) {
			throw new NodeOperationError(context.getNode(), "'Tool Calls (JSON)' has the wrong form", {
				itemIndex: item,
				description:
					'Use the intermediateSteps of an AI Agent node, or a list such as [{"name": "search", "input": {}, "output": {}}].',
			});
		}
		const zone = context.getTimezone();
		const times = {
			start: instant(more.startedAt, zone),
			end: instant(more.endedAt, zone),
			durationMs: known(more.durationMs),
		};
		const promptName = value('promptName');
		const traceId = stableId(context, item, 'trace');
		const spans = toSpans({
			traceId,
			spanId: (part) => stableId(context, item, part, 8),
			correlation: filled({
				project,
				service_name: 'n8n',
				environment: value('environment'),
				session_id: value('sessionId'),
				user_id: value('userId'),
			}),
			name: required(context, 'name', 'Name', item),
			system: value('system'),
			input: given('input'),
			output: given('output'),
			error: value('error'),
			model: text(context, 'model', item) || undefined,
			provider: value('provider'),
			finishReason: value('finishReason'),
			usage: {
				input: known(context.getNodeParameter('inputTokens', item, 0)),
				output: known(context.getNodeParameter('outputTokens', item, 0)),
				cached: known(more.cachedTokens),
				reasoning: known(more.reasoningTokens),
			},
			toolCalls,
			prompt: promptName ? { name: promptName, version: known(more.promptVersion) } : undefined,
			...period(times, new Date()),
			tags: words(more.tags),
			metadata: json(context, more.metadata, 'Metadata (JSON)', item),
		});
		const result = await request<{ rejected: number; errors?: Array<{ message: string }> }>(
			context,
			'POST',
			'/v1/ingest',
			{ body: { spans } as IDataObject },
		);
		if (result.rejected > 0) {
			throw new NodeOperationError(context.getNode(), 'mcpd did not store the run', {
				itemIndex: item,
				description: result.errors?.map(({ message }) => message).join(' '),
			});
		}
		return { trace_id: traceId, url: runUrl(url, project, traceId) };
	},
};
