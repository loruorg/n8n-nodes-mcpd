import { createHmac, timingSafeEqual } from 'crypto';

const TOLERANCE_SECONDS = 300;

/**
 * Checks `mcpd-signature: t=<unix seconds>,v1=<hex>`, where the hex is the HMAC-SHA256 of
 * `<unix seconds>.<raw body>`. The time is part of what is signed, so an old request cannot be
 * sent again.
 */
export function isSignatureValid(
	rawBody: Buffer,
	header: string,
	secret: string,
	now: number = Date.now(),
): boolean {
	const parts = header.split(',').map((part) => part.trim());
	const time = parts.find((part) => part.startsWith('t='))?.slice(2) ?? '';
	if (!secret || !/^\d{1,12}$/.test(time)) return false;
	if (Math.abs(now / 1000 - Number(time)) > TOLERANCE_SECONDS) return false;

	const expected = createHmac('sha256', secret).update(`${time}.`).update(rawBody).digest();
	return parts.some(
		(part) =>
			/^v1=[\da-f]{64}$/i.test(part) &&
			timingSafeEqual(Buffer.from(part.slice(3), 'hex'), expected),
	);
}
