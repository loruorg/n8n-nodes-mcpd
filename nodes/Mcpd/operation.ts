import { createHash, randomBytes } from 'crypto';
import {
	NodeOperationError,
	type IDataObject,
	type IExecuteFunctions,
	type INodeProperties,
} from 'n8n-workflow';

/** Runs one operation for one input item. An array becomes one output item for each entry. */
export type Operation = (
	context: IExecuteFunctions,
	item: number,
) => Promise<IDataObject | IDataObject[]>;

/** Shows a field only for these operations of a resource. */
export const on = (
	resource: string,
	operation: string[],
	more: Record<string, Array<string | boolean>> = {},
): INodeProperties['displayOptions'] => ({
	show: { resource: [resource], operation, ...more },
});

export const simplifyField = (resource: string, operation: string[]): INodeProperties => ({
	displayName: 'Simplify',
	name: 'simplify',
	type: 'boolean',
	default: true,
	description: 'Whether to return a simplified version of the response instead of the raw data',
	displayOptions: on(resource, operation),
});

export const limitFields = (resource: string, operation: string): INodeProperties[] => [
	{
		displayName: 'Return All',
		name: 'returnAll',
		type: 'boolean',
		default: false,
		description: 'Whether to return all results or only up to a given limit',
		displayOptions: on(resource, [operation]),
	},
	{
		displayName: 'Limit',
		name: 'limit',
		type: 'number',
		typeOptions: { minValue: 1 },
		default: 50,
		description: 'Max number of results to return',
		displayOptions: on(resource, [operation], { returnAll: [false] }),
	},
];

/** The limit of a list operation, or no limit. */
export function limitOf(context: IExecuteFunctions, item: number): number {
	const all = context.getNodeParameter('returnAll', item) as boolean;
	return all ? Infinity : (context.getNodeParameter('limit', item) as number);
}

/** The text of a field, without spaces around it. */
export function text(context: IExecuteFunctions, field: string, item: number): string {
	return String(context.getNodeParameter(field, item, '', { extractValue: true }) ?? '').trim();
}

export function required(
	context: IExecuteFunctions,
	field: string,
	label: string,
	item: number,
): string {
	const value = text(context, field, item);
	if (value === '') {
		throw new NodeOperationError(context.getNode(), `'${label}' is empty`, {
			itemIndex: item,
			description: 'Enter a value, or check the expression of the field.',
		});
	}
	return value;
}

export function collection(context: IExecuteFunctions, field: string, item: number): IDataObject {
	return context.getNodeParameter(field, item, {}) as IDataObject;
}

/** The value of a JSON field, which can be text or the result of an expression. */
export function json(
	context: IExecuteFunctions,
	value: unknown,
	label: string,
	item: number,
): unknown {
	if (typeof value !== 'string') return value ?? undefined;
	if (value.trim() === '') return undefined;
	try {
		return JSON.parse(value) as unknown;
	} catch (error) {
		throw new NodeOperationError(context.getNode(), `'${label}' is not valid JSON`, {
			itemIndex: item,
			description: (error as Error).message,
		});
	}
}

/** The entries of a list that a person typed with commas, or that an expression gave. */
export function words(value: unknown): string[] {
	const list = Array.isArray(value) ? value : String(value ?? '').split(',');
	return list.map((entry) => String(entry).trim()).filter((entry) => entry !== '');
}

/** The fields that have a value. */
export function filled(fields: IDataObject): IDataObject {
	return Object.fromEntries(
		Object.entries(fields).filter(
			([, value]) => value !== undefined && value !== null && value !== '',
		),
	);
}

/**
 * An id that is the same when n8n tries the node again for the same item, so that a retry replaces
 * what the first try wrote.
 */
export function stableId(
	context: IExecuteFunctions,
	item: number,
	part: string,
	bytes = 16,
): string {
	const execution = context.getExecutionId();
	if (!execution) return randomBytes(bytes).toString('hex');
	const { id: node } = context.getNode();
	const place = [context.getInstanceId(), context.getWorkflow().id, execution, node];
	const run = [context.getWorkflowDataProxy(item).$runIndex, item, part];
	return createHash('sha256')
		.update(JSON.stringify([...place, ...run]))
		.digest('hex')
		.slice(0, bytes * 2);
}
