import { NodeOperationError, type IDataObject, type INodeProperties } from 'n8n-workflow';

import { request, serverOf } from './api';
import {
	collection,
	filled,
	json,
	on,
	required,
	stableId,
	text,
	type Operation,
} from './operation';

const target = (resource: string): INodeProperties[] => [
	{
		displayName: 'Trace ID',
		name: 'traceId',
		type: 'string',
		default: '',
		required: true,
		placeholder: 'e.g. 4bf92f3577b34da6a3ce929d0e0e4736',
		description: 'The ID of the run: the trace_id of a Run operation',
		displayOptions: on(resource, ['create']),
	},
];

const spanField: INodeProperties = {
	displayName: 'Span ID',
	name: 'span_id',
	type: 'string',
	default: '',
	description: 'One step of the run, when it is not about the whole run',
};

const metadataField: INodeProperties = {
	displayName: 'Metadata (JSON)',
	name: 'metadata',
	type: 'json',
	default: '{}',
};

export const scoreFields: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['score'] } },
		options: [
			{
				name: 'Create',
				value: 'create',
				action: 'Create score',
				description: 'Add the number that a check gave to a run',
			},
		],
		default: 'create',
	},
	...target('score'),
	{
		displayName: 'Scorer',
		name: 'scorerId',
		type: 'string',
		default: '',
		required: true,
		placeholder: 'e.g. has_order_number',
		description: 'The name of your check. mcpd groups scores and watches them by this name.',
		displayOptions: on('score', ['create']),
	},
	{
		displayName: 'Value',
		name: 'value',
		type: 'number',
		typeOptions: { numberPrecision: 4 },
		default: 1,
		required: true,
		displayOptions: on('score', ['create']),
	},
	{
		displayName: 'Min',
		name: 'min',
		type: 'number',
		typeOptions: { numberPrecision: 4 },
		default: 0,
		required: true,
		description: 'The lowest value of the scale',
		displayOptions: on('score', ['create']),
	},
	{
		displayName: 'Max',
		name: 'max',
		type: 'number',
		typeOptions: { numberPrecision: 4 },
		default: 1,
		required: true,
		description: 'The highest value of the scale',
		displayOptions: on('score', ['create']),
	},
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: on('score', ['create']),
		options: [
			{
				displayName: 'Label',
				name: 'label',
				type: 'string',
				default: '',
				description: 'A category next to the number, such as pass',
			},
			metadataField,
			{
				displayName: 'Reason',
				name: 'reason',
				type: 'string',
				typeOptions: { rows: 2 },
				default: '',
				description: 'Why the check gave this value',
			},
			{
				displayName: 'Scorer Version',
				name: 'scorer_version',
				type: 'string',
				default: '',
			},
			spanField,
		],
	},
];

export const scoreOperations: Record<string, Operation> = {
	async create(context, item) {
		const { project } = await serverOf(context);
		const { metadata, ...more } = collection(context, 'additionalFields', item);
		const number = (field: string, label: string) => {
			const value = Number(context.getNodeParameter(field, item));
			if (Number.isFinite(value)) return value;
			throw new NodeOperationError(context.getNode(), `'${label}' must be a number`, {
				itemIndex: item,
			});
		};
		return await request(context, 'POST', '/v1/api/scores', {
			body: filled({
				score_id: stableId(context, item, 'score'),
				trace_id: required(context, 'traceId', 'Trace ID', item),
				scorer_id: required(context, 'scorerId', 'Scorer', item),
				source: 'live',
				value: number('value', 'Value'),
				min: number('min', 'Min'),
				max: number('max', 'Max'),
				timestamp: new Date().toISOString(),
				correlation: { project },
				...more,
				metadata: json(context, metadata, 'Metadata (JSON)', item) as IDataObject | undefined,
			}),
		});
	},
};

export const feedbackFields: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['feedback'] } },
		options: [
			{
				name: 'Create',
				value: 'create',
				action: 'Create feedback',
				description: 'Add what a person said about a run',
			},
		],
		default: 'create',
	},
	...target('feedback'),
	{
		displayName: 'Kind',
		name: 'kind',
		type: 'options',
		options: [
			{ name: 'Comment', value: 'comment' },
			{ name: 'Correction', value: 'correction', description: 'The answer that was right' },
			{ name: 'Rating', value: 'rating', description: 'A number' },
			{ name: 'Tag', value: 'tag', description: 'A label' },
			{ name: 'Thumbs', value: 'thumbs', description: 'Up or down' },
		],
		default: 'thumbs',
		displayOptions: on('feedback', ['create']),
	},
	{
		displayName: 'Thumbs',
		name: 'thumbs',
		type: 'options',
		options: [
			{ name: 'Down', value: 'down' },
			{ name: 'Up', value: 'up' },
		],
		default: 'up',
		displayOptions: on('feedback', ['create'], { kind: ['thumbs'] }),
	},
	{
		displayName: 'Rating',
		name: 'rating',
		type: 'number',
		default: 5,
		displayOptions: on('feedback', ['create'], { kind: ['rating'] }),
	},
	{
		displayName: 'Text',
		name: 'text',
		type: 'string',
		typeOptions: { rows: 2 },
		default: '',
		required: true,
		displayOptions: on('feedback', ['create'], { kind: ['comment', 'correction', 'tag'] }),
	},
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: on('feedback', ['create']),
		options: [
			{
				displayName: 'Author ID',
				name: 'author_id',
				type: 'string',
				default: '',
				description: 'Who gave the feedback. mcpd stores a hash of it.',
			},
			{
				displayName: 'Author Kind',
				name: 'author_kind',
				type: 'string',
				default: '',
				placeholder: 'e.g. end_user',
				description: 'Such as end_user, reviewer or operator',
			},
			{
				displayName: 'Comment',
				name: 'comment',
				type: 'string',
				default: '',
				description: 'What the person wrote next to it',
			},
			metadataField,
			spanField,
		],
	},
];

export const feedbackOperations: Record<string, Operation> = {
	async create(context, item) {
		const { project } = await serverOf(context);
		const { metadata, ...more } = collection(context, 'additionalFields', item);
		const kind = text(context, 'kind', item);
		const value = () => {
			if (kind === 'thumbs') return text(context, 'thumbs', item);
			if (kind === 'rating') return Number(context.getNodeParameter('rating', item));
			return required(context, 'text', 'Text', item);
		};
		return await request(context, 'POST', '/v1/api/feedback', {
			body: filled({
				feedback_id: stableId(context, item, 'feedback'),
				trace_id: required(context, 'traceId', 'Trace ID', item),
				kind,
				value: value(),
				timestamp: new Date().toISOString(),
				correlation: { project },
				...more,
				metadata: json(context, metadata, 'Metadata (JSON)', item) as IDataObject | undefined,
			}),
		});
	},
};
