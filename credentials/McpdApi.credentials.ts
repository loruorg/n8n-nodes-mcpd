import type {
	IAuthenticate,
	Icon,
	ICredentialDataDecryptedObject,
	ICredentialTestRequest,
	ICredentialType,
	IHttpRequestOptions,
	INodeProperties,
} from 'n8n-workflow';

export type Scope = 'read' | 'write' | 'ingest' | 'execute';

/** The scope that mcpd asks for on a request of this package. */
export function scopeOf(method: string, path: string): Scope {
	if (method === 'GET' || path === '/v1/api/traces/query') return 'read';
	if (path === '/v1/ingest') return 'ingest';
	return /^\/v1\/api\/(runs|events)(\/|$)/.test(path) ? 'execute' : 'write';
}

/**
 * The keys that open a scope, best first. A daemon without write or execute keys takes the ingest
 * key for both.
 */
const KEYS: Record<Scope, string[]> = {
	read: ['readKey'],
	ingest: ['ingestKey'],
	write: ['writeKey', 'ingestKey'],
	execute: ['executeKey', 'writeKey', 'ingestKey'],
};

export function keyFor(scope: Scope, credentials: ICredentialDataDecryptedObject): string {
	const keys = KEYS[scope].map((name) => String(credentials[name] ?? '').trim());
	return keys.find((key) => key !== '') ?? '';
}

/** The key for a request, or nothing when the request goes to another server. */
export function keyForUrl(
	method: string,
	url: string,
	credentials: ICredentialDataDecryptedObject,
): string {
	const target = new URL(url);
	const server = new URL(String(credentials.url).trim());
	const base = server.pathname.replace(/\/+$/, '');
	if (target.origin !== server.origin || !target.pathname.startsWith(`${base}/`)) return '';
	return keyFor(scopeOf(method, target.pathname.slice(base.length)), credentials);
}

const authenticate: IAuthenticate = async (
	credentials: ICredentialDataDecryptedObject,
	options: IHttpRequestOptions,
): Promise<IHttpRequestOptions> => {
	const { href } = new URL(options.url, options.baseURL);
	const key = keyForUrl(options.method ?? 'GET', href, credentials);
	if (key === '') return options;
	return { ...options, headers: { ...options.headers, authorization: `Bearer ${key}` } };
};

const keyField = (name: string, displayName: string, description: string): INodeProperties => ({
	displayName,
	name,
	type: 'string',
	typeOptions: { password: true },
	default: '',
	description,
});

export class McpdApi implements ICredentialType {
	name = 'mcpdApi';

	displayName = 'Mcpd API';

	icon: Icon = { light: 'file:../icons/mcpd.svg', dark: 'file:../icons/mcpd.dark.svg' };

	documentationUrl = 'https://mcpd.sh/integrations/n8n';

	properties: INodeProperties[] = [
		{
			displayName: 'URL',
			name: 'url',
			type: 'string',
			default: 'http://localhost:4317',
			required: true,
			placeholder: 'e.g. https://api.mcpd.sh',
			description:
				'The address of your mcpd daemon, or https://api.mcpd.sh for the hosted version. From n8n in Docker, localhost is the n8n container.',
		},
		{
			displayName: 'Project',
			name: 'project',
			type: 'string',
			default: 'default',
			required: true,
			description: 'The mcpd project to read and write',
		},
		{
			displayName:
				'A key in mcpd has one scope. Fill in the keys for the operations you use. A daemon that runs without keys needs none.',
			name: 'keysNotice',
			type: 'notice',
			default: '',
		},
		keyField('readKey', 'Read Key', 'To find and read runs, prompts and workflow runs'),
		keyField(
			'writeKey',
			'Write Key',
			'To add scores and feedback, and to acknowledge alerts. When it is empty, the ingest key is sent.',
		),
		keyField('ingestKey', 'Ingest Key', 'To record a run'),
		keyField(
			'executeKey',
			'Execute Key',
			'To start a workflow run and to send a signal. When it is empty, the write key or the ingest key is sent.',
		),
	];

	authenticate = authenticate;

	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{$credentials.url.trim().replace(/\\/+$/, "")}}',
			// Without a read key there may still be other keys, which no request can test unseen.
			url: '={{$credentials.readKey || !($credentials.writeKey || $credentials.ingestKey || $credentials.executeKey) ? "/v1/api/capabilities" : "/healthz"}}',
			disableFollowRedirect: true,
		},
	};
}
