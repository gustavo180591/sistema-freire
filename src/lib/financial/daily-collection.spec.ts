import { describe, expect, it } from 'vitest';
import {
	collectionDate,
	collectionDayBounds,
	formatCollectionMoney,
	selectCollectionAllocations,
	summarizeCollection,
	type CollectionRow
} from './daily-collection';

describe('Recaudación diaria', () => {
	it('usa el día de Argentina con límite final exclusivo', () => {
		const bounds = collectionDayBounds('2026-12-18')!;
		expect(bounds.start.toISOString()).toBe('2026-12-18T03:00:00.000Z');
		expect(bounds.end.toISOString()).toBe('2026-12-19T03:00:00.000Z');
		expect(collectionDate(new Date('2026-12-19T02:59:59Z'))).toBe('2026-12-18');
		expect(collectionDayBounds('2026-02-30')).toBeNull();
		expect(collectionDayBounds('2026-12-18T00:00:00Z')).toBeNull();
		expect(collectionDayBounds('2028-02-29')).not.toBeNull();
	});

	it('imputa solo la parte del concepto elegido en pagos mixtos', () => {
		const allocations = [
			{ amount: '100.10', category: 'monthly' as const, label: 'Cuota diciembre' },
			{ amount: '50.20', category: 'enrollment' as const, label: 'Inscripción' },
			{ amount: '0.20', category: 'monthly' as const, label: 'Cuota noviembre' }
		];
		expect(selectCollectionAllocations('150.50', allocations, 'monthly')).toEqual({
			amount: '100.30',
			concepts: ['Cuota diciembre', 'Cuota noviembre']
		});
		expect(selectCollectionAllocations('150.50', allocations, 'all')?.amount).toBe('150.50');
		expect(selectCollectionAllocations('150.50', allocations, 'agreement')).toBeNull();
		expect(selectCollectionAllocations('25.00', [], 'monthly')).toBeNull();
	});

	it('suma todos los cobros con precisión de centavos', () => {
		const row = {
			id: 'p',
			student: 'Acosta, Ana',
			locationId: 'a',
			locationName: 'Alem',
			locationFromRecord: true,
			receipt: null,
			receiptCancelled: false,
			responsibleId: null,
			responsible: 'Sin identificar',
			method: 'CASH',
			amount: '0.10',
			concepts: [],
			paidAt: '2026-12-18T12:00:00Z',
			cancelledAt: null
		} satisfies CollectionRow;
		const rows: CollectionRow[] = Array.from({ length: 251 }, (_, i) => ({
			...row,
			id: String(i),
			amount: i === 250 ? '0.20' : '0.10',
			method: i === 250 ? 'QR' : 'CASH'
		}));
		const summary = summarizeCollection(rows);
		expect(summary.total).toBe('25.20');
		expect(summary.count).toBe(251);
		expect(summary.methods.find((m) => m.method === 'CASH')).toMatchObject({
			count: 250,
			amount: '25.00'
		});
		expect(summary.methods.find((m) => m.method === 'QR')).toMatchObject({
			count: 1,
			amount: '0.20'
		});
		expect(formatCollectionMoney('1234567.89')).toBe('$ 1.234.567,89');
	});
});
