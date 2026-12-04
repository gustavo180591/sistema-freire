import { describe, expect, it } from 'vitest';

import {
	formatCourseSheetGrade,
	resolveCourseSheetColumns,
	sortCourseSheetStudents,
	type CourseSheetEvaluation
} from './course-grade-sheet';

function evaluation(
	id: string,
	type: CourseSheetEvaluation['type'],
	day: number,
	parentEvaluationId: string | null = null
): CourseSheetEvaluation {
	return {
		id,
		title: id,
		type,
		evaluationDate: new Date(`2026-06-${String(day).padStart(2, '0')}T12:00:00Z`),
		parentEvaluationId
	};
}

describe('Planilla institucional de cursada', () => {
	it('ordena alumnos por apellido, nombre y DNI', () => {
		const students = [
			{ lastName: 'Pérez', firstName: 'Juan', dni: '30' },
			{ lastName: 'Gómez', firstName: 'Pedro', dni: '20' },
			{ lastName: 'Gómez', firstName: 'Ana', dni: '10' }
		];

		const sorted = sortCourseSheetStudents(students);

		expect(sorted.map((student) => student.firstName)).toEqual(['Ana', 'Pedro', 'Juan']);

		expect(students[0].lastName).toBe('Pérez');
	});

	it('asocia cada recuperatorio al parcial correspondiente', () => {
		const result = resolveCourseSheetColumns([
			evaluation('rec2', 'RECUPERATORIO', 20, 'p2'),
			evaluation('tp2', 'TRABAJO_PRACTICO', 12),
			evaluation('p2', 'PARCIAL', 14),
			evaluation('tp1', 'TRABAJO_PRACTICO', 1),
			evaluation('rec1', 'RECUPERATORIO', 10, 'p1'),
			evaluation('p1', 'PARCIAL', 5)
		]);

		expect(result.columns.practical1?.id).toBe('tp1');
		expect(result.columns.partial1?.id).toBe('p1');
		expect(result.columns.recovery1?.id).toBe('rec1');
		expect(result.columns.practical2?.id).toBe('tp2');
		expect(result.columns.partial2?.id).toBe('p2');
		expect(result.columns.recovery2?.id).toBe('rec2');
		expect(result.unmapped).toHaveLength(0);
	});

	it('detecta evaluaciones adicionales y recuperatorios sin vincular', () => {
		const result = resolveCourseSheetColumns([
			evaluation('p1', 'PARCIAL', 1),
			evaluation('p2', 'PARCIAL', 2),
			evaluation('p3', 'PARCIAL', 3),
			evaluation('rec', 'RECUPERATORIO', 4),
			evaluation('integrador', 'INTEGRADOR', 5)
		]);

		expect(result.columns.recovery1).toBeNull();
		expect(result.columns.recovery2).toBeNull();
		expect(result.unmapped.map((item) => item.id)).toEqual(['p3', 'rec', 'integrador']);
	});

	it('muestra correctamente notas y situaciones pendientes', () => {
		expect(
			formatCourseSheetGrade({
				status: 'PRESENT',
				value: 8.5,
				qualitativeValue: null
			})
		).toBe('8,5');

		expect(
			formatCourseSheetGrade({
				status: 'ABSENT',
				value: null,
				qualitativeValue: null
			})
		).toBe('Aus.');

		expect(
			formatCourseSheetGrade({
				status: 'PRESENT',
				value: null,
				qualitativeValue: 'APPROVED'
			})
		).toBe('Aprob.');

		expect(formatCourseSheetGrade(null)).toBe('—');
	});
});
