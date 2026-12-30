/** A time from a field or an expression. One without an offset is in the time zone of the workflow. */
export function instant(value: unknown, zone: string): Date | undefined {
	if (value === undefined || value === null || value === '') return undefined;
	const written = value instanceof Date ? value.toISOString() : String(value);
	const hasOffset = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(written);
	const time = hasOffset ? new Date(written) : inZone(written, zone);
	return Number.isNaN(time.getTime()) ? undefined : time;
}

function inZone(written: string, zone: string): Date {
	const asUtc = new Date(`${written.trim().replace(' ', 'T')}Z`).getTime();
	if (Number.isNaN(asUtc)) return new Date(NaN);
	// The second pass is for a time near a change of the offset.
	const first = asUtc - offsetAt(asUtc, zone);
	return new Date(asUtc - offsetAt(first, zone));
}

function offsetAt(time: number, timeZone: string): number {
	const parts = new Intl.DateTimeFormat('en-US', {
		timeZone,
		hourCycle: 'h23',
		year: 'numeric',
		month: 'numeric',
		day: 'numeric',
		hour: 'numeric',
		minute: 'numeric',
		second: 'numeric',
	}).formatToParts(time);
	const part = (type: string) => Number(parts.find((entry) => entry.type === type)?.value);
	const local = Date.UTC(
		part('year'),
		part('month') - 1,
		part('day'),
		part('hour'),
		part('minute'),
		part('second'),
	);
	return local - Math.floor(time / 1000) * 1000;
}
