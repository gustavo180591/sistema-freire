import { describe, expect, it } from 'vitest';
import { groupCollectionArchive } from './collection-archive';

describe('Historial de recaudación', () => {
	it('agrupa por mes y ordena días sin perder centavos', () => {
		const months = groupCollectionArchive([
			{ day: '2026-11-30', count: 1, total: '10.10' },
			{ day: '2026-12-01', count: 2, total: '20.20' },
			{ day: '2026-12-18', count: 3, total: '30.30' }
		]);

		expect(months.map((m) => m.month)).toEqual(['2026-12', '2026-11']);
		expect(months[0].total).toBe('50.50');
		expect(months[0].count).toBe(5);
		expect(months[0].days.map((d) => d.day)).toEqual(['2026-12-18', '2026-12-01']);
	});

	it('acepta un historial vacío', () => {
		expect(groupCollectionArchive([])).toEqual([]);
	});
});
