// A stub of OpenAI's chat completions. It asks for each tool one time, then gives a fixed answer.
// Usage: model.mjs PORT

import { createServer } from 'node:http';

const ANSWER = 'Order 1042 arrives on Thursday.';
const usage = {
	prompt_tokens: 412,
	completion_tokens: 38,
	total_tokens: 450,
	prompt_tokens_details: { cached_tokens: 128 },
	completion_tokens_details: { reasoning_tokens: 12 },
};

function argumentsFor(schema) {
	const names = Object.keys(schema?.properties ?? {});
	return JSON.stringify(Object.fromEntries(names.map((name) => [name, '1042'])));
}

createServer(async (request, response) => {
	let text = '';
	for await (const chunk of request) text += chunk;
	const { model, messages = [], tools = [], stream } = text ? JSON.parse(text) : {};
	const wantsTools = tools.length > 0 && messages.at(-1)?.role !== 'tool';
	const calls = tools.map(({ function: tool }, index) => ({
		id: `call_${index}`,
		type: 'function',
		function: { name: tool.name, arguments: argumentsFor(tool.parameters) },
	}));
	const message = wantsTools
		? { role: 'assistant', content: null, tool_calls: calls }
		: { role: 'assistant', content: ANSWER };
	const finish_reason = wantsTools ? 'tool_calls' : 'stop';
	const base = { id: 'chatcmpl-1', created: 1, model };
	if (!stream) {
		response.writeHead(200, { 'content-type': 'application/json' });
		const choices = [{ index: 0, message, finish_reason }];
		response.end(JSON.stringify({ ...base, object: 'chat.completion', choices, usage }));
		return;
	}
	response.writeHead(200, { 'content-type': 'text/event-stream' });
	const send = (part) =>
		response.write(
			`data: ${JSON.stringify({ ...base, object: 'chat.completion.chunk', ...part })}\n\n`,
		);
	const delta = wantsTools
		? { ...message, tool_calls: calls.map((call, index) => ({ index, ...call })) }
		: message;
	send({ choices: [{ index: 0, delta, finish_reason: null }] });
	send({ choices: [{ index: 0, delta: {}, finish_reason }] });
	send({ choices: [], usage });
	response.end('data: [DONE]\n\n');
}).listen(Number(process.argv[2]), '127.0.0.1');
