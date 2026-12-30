// A mail server that keeps what it gets, for the template that asks a person by mail.

import { createServer } from 'node:net';

/** Undoes quoted-printable, so that a link is in one piece. */
const decode = (text) =>
	text
		.replace(/=\r?\n/g, '')
		.replace(/=([\dA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));

export async function receiveMail() {
	const received = [];
	const server = createServer((socket) => {
		let text = '';
		let isLetter = false;
		socket.write('220 test\r\n');
		socket.on('error', () => {});
		socket.on('data', (chunk) => {
			text += chunk;
			if (isLetter) {
				if (!text.endsWith('\r\n.\r\n')) return;
				received.push(decode(text));
				isLetter = false;
				socket.write('250 ok\r\n');
			} else {
				if (!text.endsWith('\r\n')) return;
				isLetter = /^DATA/im.test(text);
				socket.write(isLetter ? '354 go\r\n' : /^QUIT/im.test(text) ? '221 bye\r\n' : '250 ok\r\n');
			}
			text = '';
		});
	});
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	return { received, port: server.address().port, close: () => server.close() };
}
