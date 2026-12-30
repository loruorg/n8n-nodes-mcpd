import {
	NodeConnectionTypes,
	NodeOperationError,
	type IDataObject,
	type IExecuteFunctions,
	type ILoadOptionsFunctions,
	type INodeExecutionData,
	type INodeListSearchResult,
	type INodePropertyOptions,
	type INodeType,
	type INodeTypeDescription,
} from 'n8n-workflow';

import { alertFields, alertOperations } from './alert';
import { request, serverOf } from './api';
import { feedbackFields, feedbackOperations, scoreFields, scoreOperations } from './judgement';
import type { Operation } from './operation';
import { promptFields, promptOperations } from './prompt';
import { runFields, runOperations } from './run';
import { workflowRunFields, workflowRunOperations } from './workflowRun';

const OPERATIONS: Record<string, Record<string, Operation>> = {
	alert: alertOperations,
	feedback: feedbackOperations,
	prompt: promptOperations,
	run: runOperations,
	score: scoreOperations,
	workflowRun: workflowRunOperations,
};

export class Mcpd implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'mcpd',
		name: 'mcpd',
		icon: { light: 'file:../../icons/mcpd.svg', dark: 'file:../../icons/mcpd.dark.svg' },
		group: ['transform'],
		version: 1,
		subtitle: '={{ $parameter["operation"] + ": " + $parameter["resource"] }}',
		description: 'Find, record and score the runs of AI agents, and control durable workflows',
		defaults: { name: 'mcpd' },
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		usableAsTool: true,
		credentials: [{ name: 'mcpdApi', required: true }],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Alert', value: 'alert', description: 'An alert of a monitor or an objective' },
					{ name: 'Feedback', value: 'feedback', description: 'What a person said about a run' },
					{ name: 'Prompt', value: 'prompt', description: 'A prompt with versions and labels' },
					{ name: 'Run', value: 'run', description: 'What an AI agent did, step by step' },
					{ name: 'Score', value: 'score', description: 'The number that a check gave a run' },
					{
						name: 'Workflow Run',
						value: 'workflowRun',
						description: 'A durable workflow that runs in your own worker',
					},
				],
				default: 'run',
			},
			...alertFields,
			...feedbackFields,
			...promptFields,
			...runFields,
			...scoreFields,
			...workflowRunFields,
		],
	};

	methods = {
		loadOptions: {
			async getDestinations(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				const { project } = await serverOf(this);
				const found = await request<Array<{ id: string; name: string }>>(
					this,
					'GET',
					'/v1/api/destinations',
					{ qs: { project } },
				);
				return found.map(({ id, name }) => ({ name, value: id }));
			},
		},
		listSearch: {
			async getPrompts(
				this: ILoadOptionsFunctions,
				filter?: string,
			): Promise<INodeListSearchResult> {
				return await search(this, '/v1/api/prompts', 'name', filter);
			},
			async getDefinitions(
				this: ILoadOptionsFunctions,
				filter?: string,
			): Promise<INodeListSearchResult> {
				return await search(this, '/v1/api/definitions', 'id', filter);
			},
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const resource = this.getNodeParameter('resource', 0) as string;
		const operation = this.getNodeParameter('operation', 0) as string;
		const run = OPERATIONS[resource][operation];

		const output: INodeExecutionData[] = [];
		for (let item = 0; item < this.getInputData().length; item++) {
			try {
				const result = this.helpers.returnJsonArray(await run(this, item));
				output.push(...this.helpers.constructExecutionMetaData(result, { itemData: { item } }));
			} catch (error) {
				if (!this.continueOnFail()) {
					throw new NodeOperationError(this.getNode(), error as Error, { itemIndex: item });
				}
				output.push({ json: { error: (error as Error).message }, pairedItem: { item } });
			}
		}
		return [output];
	}
}

/** The different values of `field` in a list, which can have one entry for each version. */
async function search(
	context: ILoadOptionsFunctions,
	path: string,
	field: string,
	filter = '',
): Promise<INodeListSearchResult> {
	const { project } = await serverOf(context);
	const found = await request<IDataObject[]>(context, 'GET', path, { qs: { project } });
	const values = [...new Set(found.map((entry) => String(entry[field])))].sort();
	const wanted = filter.toLowerCase();
	return {
		results: values
			.filter((value) => value.toLowerCase().includes(wanted))
			.map((value) => ({ name: value, value })),
	};
}
