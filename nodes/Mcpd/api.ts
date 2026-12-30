import {
	NodeApiError,
	NodeOperationError,
	type IDataObject,
	type IExecuteFunctions,
	type IHttpRequestMethods,
	type ILoadOptionsFunctions,
	type JsonObject,
} from 'n8n-workflow';

import { scopeOf, type Scope } from '../../credentials/McpdApi.credentials';

export type Context = IExecuteFunctions | ILoadOptionsFunctions;

const TIMEOUT_MS = 20_000;
const PAGE_SIZE = 100;

export interface Server {
	url: string;
	project: string;
}

export async function serverOf(context: Context): Promise<Server> {
	const { url, project } = await context.getCredentials<Server>('mcpdApi');
	return { url: url.trim().replace(/\/+$/, ''), project: project.trim() };
}

export async function request<T = IDataObject>(
	context: Context,
	method: IHttpRequestMethods,
	path: string,
	{ body, qs }: { body?: IDataObject; qs?: IDataObject } = {},
): Promise<T> {
	const { url } = await serverOf(context);
	let answer: unknown;
	try {
		answer = await context.helpers.httpRequestWithAuthentication.call(context, 'mcpdApi', {
			method,
			url: `${url}${path}`,
			json: true,
			body,
			qs,
			timeout: TIMEOUT_MS,
			disableFollowRedirect: true,
		});
	} catch (error) {
		const failure = new NodeApiError(context.getNode(), error as JsonObject);
		const { message, description } = explain(error, url, scopeOf(method, path));
		// Set here, because n8n ignores the options for an error that it wrapped before.
		failure.message = message;
		failure.description = description;
		throw failure;
	}
	if (typeof answer !== 'object' || answer === null) {
		throw new NodeOperationError(context.getNode(), `There is no mcpd daemon at ${url}`, {
			description: "Check 'URL' in the credential.",
		});
	}
	return answer as T;
}

/** Reads pages until `limit` entries pass `keep`. */
export async function list(
	context: Context,
	path: string,
	key: string,
	qs: IDataObject,
	limit: number,
	keep: (entry: IDataObject) => boolean = () => true,
): Promise<IDataObject[]> {
	const found: IDataObject[] = [];
	let cursor: string | undefined;
	do {
		const page = await request(context, 'GET', path, {
			qs: { ...qs, limit: PAGE_SIZE, ...(cursor && { cursor }) },
		});
		found.push(...(page[key] as IDataObject[]).filter(keep));
		cursor = (page.page as { next_cursor?: string } | undefined)?.next_cursor;
	} while (cursor && found.length < limit);
	return found.slice(0, limit);
}

const KEY_LABELS: Record<Scope, string> = {
	read: 'Read Key',
	write: 'Write Key',
	ingest: 'Ingest Key',
	execute: 'Execute Key',
};

function explain(
	error: unknown,
	url: string,
	scope: Scope,
): { message: string; description: string } {
	const { response, context, httpCode, message } = error as {
		response?: { status?: number; data?: unknown };
		context?: { data?: unknown };
		httpCode?: string | null;
		message?: string;
	};
	const status = response?.status ?? Number(httpCode);
	if (!(status >= 300)) {
		return {
			message: `mcpd does not answer at ${url}`,
			description: `Check 'URL' in the credential, and that the daemon runs and n8n can reach it. ${message ?? ''}`,
		};
	}
	if (status < 400) {
		return {
			message: `${url} redirects to a different address`,
			description: "Set 'URL' in the credential to the final address, with https://.",
		};
	}
	const data = response?.data ?? context?.data;
	const { error: code, message: reason } = (typeof data === 'object' ? (data ?? {}) : {}) as {
		error?: string;
		message?: string;
	};
	// A body that mcpd cannot decode is refused in plain text.
	const said = reason ?? (typeof data === 'string' && data ? data.slice(0, 300) : undefined);
	if (status === 401 || status === 403) {
		return {
			message: `mcpd refused the key: ${said ?? `status ${status}`}`,
			description: `This operation needs a key with the scope '${scope}'. Check '${KEY_LABELS[scope]}' and 'Project' in the credential.`,
		};
	}
	return {
		message: said ?? `mcpd answered with status ${status}`,
		description: code ? `mcpd code: ${code}` : `Status ${status}`,
	};
}
