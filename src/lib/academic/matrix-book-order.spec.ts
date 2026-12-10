import { describe, expect, it } from 'vitest';
import { isCompleteMatrixOrder, moveMatrixSubject, orderMatrixRows } from './matrix-book-order';

const rows = [
	{ subjectId: 'a', grade: 4, folio: '1', date: '2026-11-10' },
	{ subjectId: 'b', grade: 8, folio: '2', date: '2026-11-11' },
	{ subjectId: 'c', grade: 9, folio: '3', date: '2026-11-12' }
];

describe('orden de Libro Matriz', () => {
	it('mueve una materia hacia arriba y abajo sin modificar el original', () => {
		const ids = ['a', 'b', 'c'];
		expect(moveMatrixSubject(ids, 'c', 'a')).toEqual(['c', 'a', 'b']);
		expect(moveMatrixSubject(ids, 'a', 'c')).toEqual(['b', 'c', 'a']);
		expect(ids).toEqual(['a', 'b', 'c']);
	});
	it('conserva el orden ante un movimiento inexistente o sobre si mismo', () => {
		expect(moveMatrixSubject(['a', 'b'], 'x', 'a')).toEqual(['a', 'b']);
		expect(moveMatrixSubject(['a', 'b'], 'a', 'a')).toEqual(['a', 'b']);
		expect(moveMatrixSubject(['a', 'b'], 'a', 'x')).toEqual(['a', 'b']);
	});
	it('mueve filas completas conservando notas, folio y fecha', () => {
		expect(orderMatrixRows(rows, ['c', 'a', 'b'])).toEqual([rows[2], rows[0], rows[1]]);
		expect(rows.map((row) => row.subjectId)).toEqual(['a', 'b', 'c']);
	});
	it('omite referencias antiguas y agrega nuevas materias sin duplicar', () => {
		expect(orderMatrixRows(rows, ['b', 'eliminada', 'b']).map((row) => row.subjectId)).toEqual([
			'b',
			'a',
			'c'
		]);
		expect(orderMatrixRows(rows, [])).toEqual(rows);
	});
	it('exige exactamente las materias autorizadas del año', () => {
		expect(isCompleteMatrixOrder(['c', 'b', 'a'], ['a', 'b', 'c'])).toBe(true);
		expect(isCompleteMatrixOrder(['a', 'a', 'c'], ['a', 'b', 'c'])).toBe(false);
		expect(isCompleteMatrixOrder(['a', 'c'], ['a', 'b', 'c'])).toBe(false);
		expect(isCompleteMatrixOrder(['a', 'b', 'otra'], ['a', 'b', 'c'])).toBe(false);
		expect(isCompleteMatrixOrder(['a', 'b', 'c', 'd'], ['a', 'b', 'c'])).toBe(false);
	});
});
