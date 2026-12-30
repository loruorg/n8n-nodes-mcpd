import type { Icon, ICredentialType, INodeProperties } from 'n8n-workflow';

export class McpdWebhookApi implements ICredentialType {
	name = 'mcpdWebhookApi';

	displayName = 'Mcpd Webhook API';

	icon: Icon = { light: 'file:../icons/mcpd.svg', dark: 'file:../icons/mcpd.dark.svg' };

	documentationUrl = 'https://mcpd.sh/integrations/n8n';

	properties: INodeProperties[] = [
		{
			displayName: 'Signing Secret',
			name: 'signingSecret',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			description:
				'A text of 16 characters or more that you choose. Give the same text to the webhook destination in mcpd.',
		},
	];
}
