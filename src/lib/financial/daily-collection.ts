export const COLLECTION_TIME_ZONE = 'America/Argentina/Cordoba';

export const COLLECTION_METHODS = {
	CASH: 'Efectivo',
	BANK_TRANSFER: 'Transferencia',
	DEBIT_CARD: 'Tarjeta de débito',
	CREDIT_CARD: 'Tarjeta de crédito',
	QR: 'QR'
} as const;

export type CollectionMethod = keyof typeof COLLECTION_METHODS;

export const COLLECTION_CONCEPTS = {
	monthly: 'Cuotas mensuales',
	enrollment: 'Inscripciones',
	agreement: 'Cuotas de convenio',
	other: 'Otros conceptos'
} as const;
export type CollectionConcept = keyof typeof COLLECTION_CONCEPTS;
export type CollectionConceptFilter = CollectionConcept | 'all';

export function selectCollectionAllocations(
	paymentAmount: string,
	allocations: { amount: string; category: CollectionConcept; label: string }[],
	concept: CollectionConceptFilter
): { amount: string; concepts: string[] } | null {
	const selected =
		concept === 'all' ? allocations : allocations.filter((a) => a.category === concept);
	if (concept !== 'all' && !selected.length) return null;
	return {
		amount:
			concept === 'all'
				? paymentAmount
				: centsMoney(selected.reduce((sum, a) => sum + moneyCents(a.amount), BigInt(0))),
		concepts: [...new Set(selected.map((a) => a.label))]
	};
}

const dateParts = new Intl.DateTimeFormat('en-CA', {
	timeZone: COLLECTION_TIME_ZONE,
	year: 'numeric',
	month: '2-digit',
	day: '2-digit',
	hour: '2-digit',
	minute: '2-digit',
	second: '2-digit',
	hourCycle: 'h23'
});

function parts(date: Date) {
	return Object.fromEntries(dateParts.formatToParts(date).map((part) => [part.type, part.value]));
}

export function collectionDate(date = new Date()): string {
	const p = parts(date);
	return p.year + '-' + p.month + '-' + p.day;
}

function midnightInCollectionZone(day: string): Date {
	const target = Date.parse(day + 'T00:00:00Z');
	let guess = target;
	for (let i = 0; i < 4; i++) {
		const p = parts(new Date(guess));
		const wall = Date.parse(
			p.year + '-' + p.month + '-' + p.day + 'T' + p.hour + ':' + p.minute + ':' + p.second + 'Z'
		);
		const correction = target - wall;
		guess += correction;
		if (correction === 0) break;
	}
	return new Date(guess);
}

export function collectionDayBounds(day: string): { start: Date; end: Date } | null {
	if (
		!/^\d{4}-\d{2}-\d{2}$/.test(day) ||
		Number(day.slice(0, 4)) < 1900 ||
		Number(day.slice(0, 4)) > 9998
	)
		return null;
	const utc = new Date(day + 'T00:00:00Z');
	if (!Number.isFinite(utc.getTime()) || utc.toISOString().slice(0, 10) !== day) return null;
	const next = new Date(utc.getTime() + 86400000).toISOString().slice(0, 10);
	return { start: midnightInCollectionZone(day), end: midnightInCollectionZone(next) };
}

export function moneyCents(value: string): bigint {
	const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(value);
	if (!match) throw new Error('Importe inválido');
	const cents = BigInt(match[2]) * BigInt(100) + BigInt((match[3] ?? '').padEnd(2, '0'));
	return match[1] ? -cents : cents;
}

export function centsMoney(cents: bigint): string {
	const sign = cents < BigInt(0) ? '-' : '';
	const absolute = cents < BigInt(0) ? -cents : cents;
	return (
		sign +
		(absolute / BigInt(100)).toString() +
		'.' +
		(absolute % BigInt(100)).toString().padStart(2, '0')
	);
}

const integerFormat = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 });

export function formatCollectionMoney(value: string): string {
	const cents = moneyCents(value);
	const absolute = cents < BigInt(0) ? -cents : cents;
	return (
		(cents < BigInt(0) ? '-$ ' : '$ ') +
		integerFormat.format(absolute / BigInt(100)) +
		',' +
		(absolute % BigInt(100)).toString().padStart(2, '0')
	);
}

export type CollectionRow = {
	id: string;
	student: string;
	locationId: string;
	locationName: string;
	locationFromRecord: boolean;
	receipt: string | null;
	receiptCancelled: boolean;
	responsibleId: string | null;
	responsible: string;
	method: CollectionMethod;
	amount: string;
	concepts: string[];
	paidAt: string;
	cancelledAt: string | null;
};

export function summarizeCollection(rows: CollectionRow[]) {
	const totals = new Map<CollectionMethod, { count: number; cents: bigint }>();
	let total = BigInt(0);
	for (const row of rows) {
		const cents = moneyCents(row.amount);
		const entry = totals.get(row.method) ?? { count: 0, cents: BigInt(0) };
		entry.count++;
		entry.cents += cents;
		totals.set(row.method, entry);
		total += cents;
	}
	return {
		count: rows.length,
		total: centsMoney(total),
		methods: (Object.keys(COLLECTION_METHODS) as CollectionMethod[]).map((method) => ({
			method,
			count: totals.get(method)?.count ?? 0,
			amount: centsMoney(totals.get(method)?.cents ?? BigInt(0))
		}))
	};
}

const timestampFormat = new Intl.DateTimeFormat('es-AR', {
	timeZone: COLLECTION_TIME_ZONE,
	day: '2-digit',
	month: '2-digit',
	year: 'numeric',
	hour: '2-digit',
	minute: '2-digit',
	hourCycle: 'h23'
});

export function formatCollectionTimestamp(value: string | null): string {
	return value ? timestampFormat.format(new Date(value)) : 'Sin fecha registrada';
}
