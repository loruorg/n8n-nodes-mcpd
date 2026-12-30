/** Fills the variables of a prompt, with the rule that mcpd lists them by. No n8n in here. */

const NAME = /^[A-Za-z_][A-Za-z0-9_.]*$/;

/** One pass, so a value that holds `{{x}}` stays as it is. */
export function fill(template: string, variables: Record<string, unknown>, missing: Set<string>) {
	return template.replace(/\{\{([\s\S]*?)\}\}/g, (whole, raw: string) => {
		const name = raw.trim();
		if (!NAME.test(name)) return whole;
		if (!Object.hasOwn(variables, name)) {
			missing.add(name);
			return whole;
		}
		const value = variables[name];
		return typeof value === 'object' ? JSON.stringify(value) : String(value);
	});
}

export interface Message {
	role?: unknown;
	content?: unknown;
}

/** The filled-in prompt, and the variables that got no value, in order of first use. */
export function render(
	prompt: { template?: string; messages?: Message[] },
	variables: Record<string, unknown>,
): { template?: string; messages?: Message[]; missing: string[] } {
	const missing = new Set<string>();
	return {
		template: prompt.template && fill(prompt.template, variables, missing),
		messages: prompt.messages?.map((message) =>
			typeof message.content === 'string'
				? { ...message, content: fill(message.content, variables, missing) }
				: message,
		),
		missing: [...missing],
	};
}

/** The text of the messages with a role, for a node that takes one text. */
export function textOf(messages: Message[], role: string): string {
	return messages
		.filter((message) => message.role === role && typeof message.content === 'string')
		.map((message) => String(message.content))
		.join('\n\n');
}
