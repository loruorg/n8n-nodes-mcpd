import type { INodeProperties } from 'n8n-workflow';

import { request, serverOf } from './api';
import { filled, on, required, text, type Operation } from './operation';

export const alertFields: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['alert'] } },
		options: [
			{
				name: 'Acknowledge',
				value: 'acknowledge',
				action: 'Acknowledge alert',
				description: 'Mark an alert as seen. It clears by itself when the number recovers.',
			},
		],
		default: 'acknowledge',
	},
	{
		displayName: 'Alert Of',
		name: 'alertOf',
		type: 'options',
		options: [
			{ name: 'Monitor', value: 'monitors' },
			{ name: 'Objective', value: 'slos', description: 'A service level objective' },
		],
		default: 'monitors',
		displayOptions: on('alert', ['acknowledge']),
	},
	{
		displayName: 'ID',
		name: 'alertId',
		type: 'string',
		default: '={{ $json.monitor_id }}',
		required: true,
		description: 'The monitor_id or slo_id that the mcpd Trigger node returns',
		displayOptions: on('alert', ['acknowledge']),
	},
	{
		displayName: 'Group',
		name: 'group',
		type: 'string',
		default: '={{ $json.group }}',
		description: 'For a monitor with groups, the group of the alert',
		displayOptions: on('alert', ['acknowledge'], { alertOf: ['monitors'] }),
	},
];

export const alertOperations: Record<string, Operation> = {
	async acknowledge(context, item) {
		const { project } = await serverOf(context);
		const id = encodeURIComponent(required(context, 'alertId', 'ID', item));
		const kind = text(context, 'alertOf', item);
		const qs = kind === 'slos' ? { project } : filled({ group: text(context, 'group', item) });
		return await request(context, 'POST', `/v1/api/${kind}/${id}/ack`, { qs });
	},
};
