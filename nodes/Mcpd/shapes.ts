/** The simplified output of the node. No n8n in here. */

type Data = Record<string, unknown>;

const ms = (value: unknown) => (typeof value === 'number' ? Math.round(value / 1e6) : undefined);
const drop = (data: Data): Data =>
	Object.fromEntries(
		Object.entries(data).filter(([, value]) => value !== undefined && value !== null),
	);

export const runUrl = (url: string, project: string, traceId: unknown): string =>
	`${url}/app?${new URLSearchParams({ screen: 'runs', project, trace: String(traceId) })}`;

export function simpleRun(trace: Data, url: string): Data {
	const usage = (trace.usage ?? {}) as Data;
	const cost = (trace.cost ?? {}) as Data;
	const from = (trace.correlation ?? {}) as Data;
	return drop({
		trace_id: trace.trace_id,
		name: trace.name,
		status: trace.status,
		outcome: trace.outcome,
		start_time: trace.start_time,
		duration_ms: ms(trace.duration_ns),
		model_count: trace.model_count,
		tool_count: trace.tool_count,
		error_count: trace.error_count,
		input_tokens: usage.input_tokens,
		output_tokens: usage.output_tokens,
		cost_usd: cost.total_cost,
		input: trace.input_preview,
		output: trace.output_preview,
		session_id: from.session_id,
		user_id: from.user_id,
		environment: from.environment,
		tags: trace.tags,
		scores: trace.score_summary,
		feedback: trace.feedback_summary,
		url: runUrl(url, String(from.project), trace.trace_id),
	});
}

/** One run with its steps, small enough for a model to read. */
export function simpleDetail(detail: Data, url: string, withContent: boolean): Data {
	const spans = (detail.spans ?? []) as Data[];
	const names = new Map(spans.map((span) => [span.span_id, span.name]));
	const root = spans.find((span) => span.is_root);
	const content = (span?: Data) =>
		withContent ? { input: span?.input, output: span?.output } : {};
	return drop({
		...simpleRun(detail.trace as Data, url),
		...drop(content(root)),
		steps: spans
			.filter((span) => span !== root && !span.is_event)
			.map((span) => {
				const usage = (span.usage ?? {}) as Data;
				return drop({
					span_id: span.span_id,
					name: span.name,
					parent: names.get(span.parent_span_id),
					kind: span.kind,
					status: span.status,
					duration_ms: ms(span.duration_ns),
					model: span.model,
					input_tokens: usage.input_tokens,
					output_tokens: usage.output_tokens,
					...content(span),
					error: (span.error as Data | undefined)?.message,
				});
			}),
		scores: ((detail.scores ?? []) as Data[]).map((score) =>
			pick(score, ['scorer_id', 'value', 'min', 'max', 'label', 'reason', 'span_id']),
		),
		feedback: ((detail.feedback ?? []) as Data[]).map((entry) =>
			pick(entry, ['kind', 'value', 'comment', 'author_kind', 'span_id']),
		),
	});
}

export function simpleWorkflowRun(detail: Data): Data {
	const run = detail.run as Data;
	return drop({
		...pick(run, [
			'run_id',
			'definition_id',
			'definition_version',
			'status',
			'input',
			'output',
			'error',
			'trace_id',
			'steps_used',
			'cost_usd',
			'created_at',
			'ended_at',
		]),
		steps: ((detail.attempts ?? []) as Data[]).map((attempt) =>
			drop({
				...pick(attempt, ['step_key', 'attempt', 'status', 'output', 'started_at', 'ended_at']),
				error: (attempt.error as Data | undefined)?.message,
			}),
		),
		waits: ((detail.waits ?? []) as Data[]).map(simpleWait),
	});
}

export const simpleWait = (wait: Data): Data =>
	pick(wait, [
		'run_id',
		'definition_id',
		'step_key',
		'event',
		'message',
		'payload_schema',
		'created_at',
		'expires_at',
	]);

export function pick(data: Data, keys: string[]): Data {
	return drop(Object.fromEntries(keys.map((key) => [key, data[key]])));
}
