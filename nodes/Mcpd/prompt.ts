import { NodeOperationError, type IDataObject, type INodeProperties } from 'n8n-workflow';

import { request, serverOf } from './api';
import { on, required, text, type Operation } from './operation';
import { render, textOf, type Message } from './render';

export const promptFields: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['prompt'] } },
		options: [
			{
				name: 'Get',
				value: 'get',
				action: 'Get prompt',
				description:
					'Get the version of a prompt that a label points at, with its variables filled in',
			},
		],
		default: 'get',
	},
	{
		displayName: 'Prompt',
		name: 'prompt',
		type: 'resourceLocator',
		default: { mode: 'list', value: '' },
		required: true,
		displayOptions: on('prompt', ['get']),
		modes: [
			{
				displayName: 'From List',
				name: 'list',
				type: 'list',
				typeOptions: { searchListMethod: 'getPrompts', searchable: true },
			},
			{
				displayName: 'By Name',
				name: 'id',
				type: 'string',
				placeholder: 'e.g. support/answer',
			},
		],
	},
	{
		displayName: 'Version By',
		name: 'versionBy',
		type: 'options',
		options: [
			{ name: 'Label', value: 'label', description: 'The version that a label points at' },
			{ name: 'Latest', value: 'latest', description: 'The newest version' },
			{ name: 'Number', value: 'number', description: 'One fixed version' },
		],
		default: 'label',
		displayOptions: on('prompt', ['get']),
	},
	{
		displayName: 'Label',
		name: 'label',
		type: 'string',
		default: 'production',
		required: true,
		displayOptions: on('prompt', ['get'], { versionBy: ['label'] }),
	},
	{
		displayName: 'Version',
		name: 'version',
		type: 'number',
		typeOptions: { minValue: 1 },
		default: 1,
		required: true,
		displayOptions: on('prompt', ['get'], { versionBy: ['number'] }),
	},
	{
		displayName: 'Fill In Variables',
		name: 'fillIn',
		type: 'boolean',
		default: true,
		description:
			'Whether to put values in the place of the variables. A variable without a value is an error.',
		displayOptions: on('prompt', ['get']),
	},
	{
		displayName: 'Variables',
		name: 'variables',
		type: 'fixedCollection',
		typeOptions: { multipleValues: true },
		placeholder: 'Add Variable',
		default: {},
		displayOptions: on('prompt', ['get'], { fillIn: [true] }),
		options: [
			{
				displayName: 'Variable',
				name: 'variable',
				values: [
					{ displayName: 'Name', name: 'name', type: 'string', default: '' },
					{ displayName: 'Value', name: 'value', type: 'string', default: '' },
				],
			},
		],
	},
];

interface Prompt {
	name: string;
	version: number;
	kind: string;
	template?: string;
	messages?: Message[];
	config?: IDataObject;
	variables: string[];
	labels: string[];
}

export const promptOperations: Record<string, Operation> = {
	async get(context, item) {
		const { project } = await serverOf(context);
		const name = required(context, 'prompt', 'Prompt', item);
		const by = text(context, 'versionBy', item);
		const qs: IDataObject = { project };
		if (by === 'label') qs.label = required(context, 'label', 'Label', item);
		if (by === 'number') qs.version = context.getNodeParameter('version', item) as number;
		const path = `/v1/api/prompts/${encodeURIComponent(name)}`;
		const stored = await request<Prompt>(context, 'GET', path, { qs });

		let body: { template?: string; messages?: Message[] } = stored;
		if (context.getNodeParameter('fillIn', item)) {
			const { variable = [] } = context.getNodeParameter('variables', item, {}) as {
				variable?: Array<{ name: string; value: unknown }>;
			};
			const values = variable.map((entry) => [entry.name.trim(), entry.value]);
			const { missing, ...filledIn } = render(stored, Object.fromEntries(values));
			if (missing.length > 0) {
				throw new NodeOperationError(
					context.getNode(),
					`The prompt has variables without a value: ${missing.join(', ')}`,
					{
						itemIndex: item,
						description: "Add them under 'Variables', or turn off 'Fill In Variables'.",
					},
				);
			}
			body = filledIn;
		}
		const { messages } = body;
		return {
			name: stored.name,
			version: stored.version,
			labels: stored.labels,
			kind: stored.kind,
			...(messages
				? {
						messages: messages as IDataObject[],
						system: textOf(messages, 'system'),
						user: textOf(messages, 'user'),
					}
				: { text: body.template }),
			config: stored.config ?? {},
			variables: stored.variables,
		};
	},
};
