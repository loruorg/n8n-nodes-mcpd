/** Builds the spans of a run that a workflow records by itself. No n8n in here. */

type Json = unknown;

export interface ToolCall {
	name: string;
	input?: Json;
	output?: Json;
	error?: string;
	/** Absent when nobody measured it. The step then has no length. */
	durationMs?: number;
}

export interface Recording {
	traceId: string;
	/** Makes the id of a span from the name of its part. */
	spanId: (part: string) => string;
	correlation: Record<string, Json>;
	name: string;
	system?: string;
	input?: Json;
	output?: Json;
	error?: string;
	model?: string;
	provider?: string;
	finishReason?: string;
	usage: {
		input?: number;
		output?: number;
		cached?: number;
		reasoning?: number;
	};
	toolCalls: ToolCall[];
	prompt?: { name: string; version?: number };
	start: Date;
	end: Date;
	tags: string[];
	metadata?: Json;
}

export type Span = Record<string, Json>;

const without = (span: Span): Span =>
	Object.fromEntries(Object.entries(span).filter(([, value]) => value !== undefined));

/** The run as a root span, with one step for the model and one for each tool. */
export function toSpans(run: Recording): Span[] {
	const at = { start_time: run.start.toISOString(), end_time: run.end.toISOString() };
	const step = (part: string, span: Span): Span =>
		without({
			trace_id: run.traceId,
			span_id: run.spanId(part),
			parent_span_id: part === 'run' ? undefined : run.spanId('run'),
			is_root: part === 'run',
			is_event: false,
			received_at: run.end.toISOString(),
			status: 'ok',
			correlation: run.correlation,
			...at,
			...span,
		});

	const failed = run.error ? { status: 'error', error: { message: run.error } } : {};
	const spans = [
		step('run', {
			name: run.name,
			kind: 'agent_run',
			entity_kind: 'agent',
			entity_name: run.name,
			input: run.input,
			output: run.output,
			tags: run.tags.length > 0 ? run.tags : undefined,
			metadata: run.metadata,
			...failed,
		}),
	];
	const { input, output, cached, reasoning } = run.usage;
	if (run.model || input !== undefined || output !== undefined) {
		const attributes = without({
			'gen_ai.response.finish_reasons': run.finishReason ? [run.finishReason] : undefined,
			'mcpd.prompt.name': run.prompt?.name,
			'mcpd.prompt.version': run.prompt?.version,
		});
		const messages = [
			{ role: 'system', content: run.system },
			{ role: 'user', content: run.input },
		];
		spans.push(
			step('model', {
				name: run.model ? `chat ${run.model}` : 'chat',
				kind: 'model_generation',
				model: run.model,
				provider: run.provider,
				input: run.system ? messages : run.input,
				output: run.output,
				attributes: Object.keys(attributes).length > 0 ? attributes : undefined,
				usage: without({
					input_tokens: input,
					output_tokens: output,
					input_details: cached === undefined ? undefined : { cache_read: cached },
					output_details: reasoning === undefined ? undefined : { reasoning },
				}),
				...failed,
			}),
		);
	}
	run.toolCalls.forEach((call, index) =>
		spans.push(
			step(`tool ${index}`, {
				name: call.name,
				kind: 'tool_call',
				entity_kind: 'tool',
				entity_name: call.name,
				input: call.input,
				output: call.output,
				end_time: after(run.start, call.durationMs ?? 0).toISOString(),
				...(call.error && { status: 'error', error: { message: call.error } }),
			}),
		),
	);
	return spans;
}

/**
 * Reads tool calls in two shapes: `{ name, input, output, error, duration_ms }`, and the `intermediateSteps`
 * that the AI Agent node returns. Null for anything else.
 */
export function toToolCalls(value: Json): ToolCall[] | null {
	if (value === undefined || value === null) return [];
	if (!Array.isArray(value)) return null;
	const calls: ToolCall[] = [];
	for (const entry of value as Array<Record<string, Json> | null>) {
		const action = entry?.action as { tool?: Json; toolInput?: Json } | undefined;
		const name = action?.tool ?? entry?.name;
		if (typeof name !== 'string' || name === '') return null;
		calls.push(
			action
				? { name, input: action.toolInput, output: entry?.observation }
				: {
						name,
						input: entry?.input,
						output: entry?.output,
						error: entry?.error ? String(entry.error) : undefined,
						durationMs: Number(entry?.duration_ms) > 0 ? Number(entry?.duration_ms) : undefined,
					},
		);
	}
	return calls;
}

/** The start and the end of a run, from what is known about it. */
export function period(
	{ start, end, durationMs }: { start?: Date; end?: Date; durationMs?: number },
	now: Date,
): { start: Date; end: Date } {
	if (start && end) return { start, end };
	if (start) return { start, end: durationMs === undefined ? now : after(start, durationMs) };
	const last = end ?? now;
	return { start: after(last, -(durationMs ?? 0)), end: last };
}

const after = (time: Date, ms: number) => new Date(time.getTime() + ms);
