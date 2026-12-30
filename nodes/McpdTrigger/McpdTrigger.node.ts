import {
	NodeConnectionTypes,
	type ICredentialsDecrypted,
	type ICredentialTestFunctions,
	type IDataObject,
	type INodeCredentialTestResult,
	type INodeType,
	type INodeTypeDescription,
	type IWebhookFunctions,
	type IWebhookResponseData,
} from 'n8n-workflow';

import { isNew, type SavedHistory } from './history';
import { isSignatureValid } from './signature';

export class McpdTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'mcpd Trigger',
		name: 'mcpdTrigger',
		icon: { light: 'file:../../icons/mcpd.svg', dark: 'file:../../icons/mcpd.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: '={{ $parameter["events"].join(", ") }}',
		description: 'Starts the workflow when an mcpd monitor fires or a workflow run ends',
		defaults: { name: 'mcpd Trigger' },
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'mcpdWebhookApi', required: true, testedBy: 'mcpdSecretTest' }],
		webhooks: [
			{
				name: 'default',
				httpMethod: 'POST',
				responseMode: 'onReceived',
				path: 'mcpd',
				rawBody: true,
			},
		],
		properties: [
			{
				displayName:
					'In mcpd, open <b>Monitors</b>, add a webhook destination with the production URL of this node and the signing secret of the credential, and choose it on your monitors. For the end of a workflow run, give the same URL or destination to the run when you start it.',
				name: 'notice',
				type: 'notice',
				default: '',
			},
			{
				displayName: 'Events',
				name: 'events',
				type: 'multiOptions',
				required: true,
				default: ['monitor.tripped'],
				description: 'What starts the workflow',
				options: [
					{
						name: 'Monitor Recovered',
						value: 'monitor.recovered',
						description: 'The number of a monitor is back inside its threshold',
					},
					{
						name: 'Monitor Tripped',
						value: 'monitor.tripped',
						description: 'The number of a monitor passed its threshold',
					},
					{
						name: 'Objective Recovered',
						value: 'slo.recovered',
						description: 'A service level objective no longer spends its error budget too fast',
					},
					{
						name: 'Objective Tripped',
						value: 'slo.tripped',
						description: 'A service level objective spends its error budget too fast',
					},
					{
						name: 'Test',
						value: 'test',
						description:
							'You clicked Send a Test in mcpd. In the editor, a test always comes through.',
					},
					{ name: 'Workflow Run Cancelled', value: 'run.cancelled' },
					{ name: 'Workflow Run Failed', value: 'run.failed' },
					{ name: 'Workflow Run Succeeded', value: 'run.succeeded' },
					{ name: 'Workflow Run Timed Out', value: 'run.timed_out' },
				],
			},
		],
	};

	methods = {
		credentialTest: {
			async mcpdSecretTest(
				this: ICredentialTestFunctions,
				credential: ICredentialsDecrypted,
			): Promise<INodeCredentialTestResult> {
				// mcpd has no request that tests a signing secret, so only its length is checked.
				const secret = String(credential.data?.signingSecret ?? '').trim();
				return secret.length >= 16
					? { status: 'OK', message: 'The secret is long enough' }
					: { status: 'Error', message: 'A signing secret has 16 characters or more' };
			},
		},
	};

	// A person adds the URL in mcpd, so there is nothing to register or remove here.
	webhookMethods = {
		default: {
			async checkExists(): Promise<boolean> {
				return true;
			},
			async create(): Promise<boolean> {
				return true;
			},
			async delete(): Promise<boolean> {
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const request = this.getRequestObject();
		const answer = (status: number, body: IDataObject): IWebhookResponseData => {
			this.getResponseObject().status(status).json(body);
			return { noWebhookResponse: true };
		};

		const { signingSecret } = await this.getCredentials<{ signingSecret: string }>(
			'mcpdWebhookApi',
		);
		if (!request.rawBody) await request.readRawBody();
		const signature = String(request.headers['mcpd-signature'] ?? '');
		if (!isSignatureValid(request.rawBody, signature, signingSecret.trim())) {
			return answer(401, { ok: false, error: 'The signature is not valid.' });
		}

		const event = parse(request.rawBody);
		if (!event) return answer(400, { ok: false, error: 'The body is not an mcpd notification.' });
		if (!shouldStart(this, event)) return answer(200, { ok: true });
		return { ...answer(200, { ok: true }), workflowData: [this.helpers.returnJsonArray(event)] };
	}
}

type Notification = IDataObject & { id: string; type: string };

function shouldStart(context: IWebhookFunctions, event: Notification): boolean {
	const isEditor = context.getMode() === 'manual';
	if (isEditor && event.type === 'test') return true;
	if (!(context.getNodeParameter('events') as string[]).includes(event.type)) return false;
	if (isEditor) return true;
	const nodeId = `${context.getWorkflow().id}:${context.getNode().id}`;
	return isNew(nodeId, context.getWorkflowStaticData('node') as SavedHistory, event.id);
}

function parse(rawBody: Buffer): Notification | null {
	try {
		const body = JSON.parse(rawBody.toString('utf8')) as Notification | null;
		return typeof body?.id === 'string' && typeof body.type === 'string' ? body : null;
	} catch {
		// The caller answers 400.
		return null;
	}
}
