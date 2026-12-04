import { describe, expect, it } from 'vitest';

import {
	formatCourseSheetGradeInput,
	parseCourseSheetGradeInput
} from './course-grade-sheet-input';

describe('Ingreso de calificaciones en planilla', () => {
	it('acepta notas con punto y coma decimal', () => {
		expect(parseCourseSheetGradeInput('8,5', 10)).toEqual({
			status: 'PRESENT',
			value: 8.5,
			qualitativeValue: null
		});

		expect(parseCourseSheetGradeInput('10', 10).value).toBe(10);
		expect(parseCourseSheetGradeInput('0', 10).value).toBe(0);
	});

	it('interpreta ausencias, justificaciones y pendientes', () => {
		expect(parseCourseSheetGradeInput('AUS', 10).status).toBe('ABSENT');
		expect(parseCourseSheetGradeInput('JUS', 10).status).toBe('EXCUSED');
		expect(parseCourseSheetGradeInput('', 10).status).toBe('PENDING');
	});

	it('rechaza notas inválidas', () => {
		expect(() => parseCourseSheetGradeInput('-1', 10)).toThrow();
		expect(() => parseCourseSheetGradeInput('11', 10)).toThrow();
		expect(() => parseCourseSheetGradeInput('8abc', 10)).toThrow();
		expect(() => parseCourseSheetGradeInput('8,555', 10)).toThrow();
		expect(() => parseCourseSheetGradeInput('8', 0)).toThrow();
	});

	it('recupera el valor editable de una nota existente', () => {
		expect(
			formatCourseSheetGradeInput({
				status: 'PRESENT',
				value: 7.5
			})
		).toBe('7,5');

		expect(
			formatCourseSheetGradeInput({
				status: 'ABSENT',
				value: null
			})
		).toBe('AUS');

		expect(formatCourseSheetGradeInput(null)).toBe('');
	});
});
