import { describe, expect, it } from 'vitest';
import { resolveMatrixStudentYears, changeMatrixStudentYear } from './matrix-book-student-years';

describe('Listados operativos de Libro Matriz', () => {
	it('usa el año administrativo solo cuando no hay configuración manual', () => {
		expect(resolveMatrixStudentYears(2, undefined, 4)).toEqual([2]);
		expect(resolveMatrixStudentYears(2, [], 4)).toEqual([]);
		expect(resolveMatrixStudentYears(2, [1, 3], 4)).toEqual([1, 3]);
	});
	it('omite años fuera de la duración y elimina duplicados', () => {
		expect(resolveMatrixStudentYears(5, undefined, 4)).toEqual([]);
		expect(resolveMatrixStudentYears(2, [3, 1, 3, 0, 8], 4)).toEqual([1, 3]);
	});
	it('agrega y quita años sin mutar el arreglo original', () => {
		const initial = [1, 3];
		expect(changeMatrixStudentYear(initial, 2, 'add', 4)).toEqual([1, 2, 3]);
		expect(changeMatrixStudentYear(initial, 1, 'remove', 4)).toEqual([3]);
		expect(changeMatrixStudentYear([1], 1, 'remove', 4)).toEqual([]);
		expect(initial).toEqual([1, 3]);
	});
	it('rechaza años inexistentes y evita duplicados', () => {
		expect(changeMatrixStudentYear([1], 1, 'add', 4)).toEqual([1]);
		expect(() => changeMatrixStudentYear([1], 5, 'add', 4)).toThrow(RangeError);
		expect(() => changeMatrixStudentYear([1], 1.5, 'add', 4)).toThrow(RangeError);
	});
});
