import { describe, expect, it } from 'vitest';
import { computeCourseSheetSixAverage } from './course-sheet-six-average';

describe('Calificación Final de la planilla', () => {
	it('promedia seis notas', () => {
		expect(computeCourseSheetSixAverage(['8', '7', '6', '9', '8', '7'])).toBe(7.5);
	});
	it('promedia una, dos o tres notas', () => {
		expect(computeCourseSheetSixAverage(['8', '', '', '', '', ''])).toBe(8);
		expect(computeCourseSheetSixAverage(['8', '6', '', '', '', ''])).toBe(7);
		expect(computeCourseSheetSixAverage(['8', '6', '', '10', '', ''])).toBe(8);
	});
	it('acepta decimales y redondea a centésimos', () => {
		expect(computeCourseSheetSixAverage(['1,25', '5,50', '', '', '', ''])).toBe(3.38);
		expect(computeCourseSheetSixAverage(['1,25', '2', '3', '4', '5', '6'])).toBe(3.54);
	});
	it('excluye ausencias, justificaciones y pendientes, sin contar como cero', () => {
		expect(computeCourseSheetSixAverage(['8', 'AUS', 'JUS', '', '—', ''])).toBe(8);
	});
	it('incluye cero como nota válida', () => {
		expect(computeCourseSheetSixAverage(['0', '8', '', '', '', ''])).toBe(4);
		expect(computeCourseSheetSixAverage(['0', '', '', '', '', ''])).toBe(0);
	});
	it('devuelve null si no hay notas numéricas', () => {
		expect(computeCourseSheetSixAverage(['', 'AUS', 'JUS', '—', '', ''])).toBeNull();
	});
	it('rechaza valores inválidos en vez de promediarlos silenciosamente', () => {
		expect(computeCourseSheetSixAverage(['8', '7', '11', '9', '8', '7'])).toBeNull();
		expect(computeCourseSheetSixAverage(['8', '1,234', '', '', '', ''])).toBeNull();
		expect(computeCourseSheetSixAverage(['8', 'abc', '', '', '', ''])).toBeNull();
	});
});
