/**
 * Organización de evaluaciones para la planilla institucional de cursada.
 *
 * No modifica calificaciones ni determina automáticamente
 * la condición académica de un alumno.
 */

export type SheetEvaluationType =
	| 'TRABAJO_PRACTICO'
	| 'PARCIAL'
	| 'RECUPERATORIO'
	| 'INTEGRADOR'
	| 'EXAMEN_FINAL'
	| 'MESA_EXAMEN'
	| 'OTRO';

export const COURSE_SHEET_SLOTS = [
	'practical1',
	'partial1',
	'recovery1',
	'practical2',
	'partial2',
	'recovery2'
] as const;

export type CourseSheetSlot = (typeof COURSE_SHEET_SLOTS)[number];

export interface CourseSheetEvaluation {
	id: string;
	title: string;
	type: SheetEvaluationType;
	evaluationDate: Date;
	parentEvaluationId: string | null;
}

export interface CourseSheetStudent {
	firstName: string;
	lastName: string;
	dni: string;
}

export interface CourseSheetGrade {
	status: 'PENDING' | 'PRESENT' | 'ABSENT' | 'EXCUSED';
	value: number | null;
	qualitativeValue: 'APPROVED' | 'FAILED' | null;
}

export function sortCourseSheetStudents<T extends CourseSheetStudent>(students: readonly T[]): T[] {
	return [...students].sort((a, b) => {
		const bySurname = a.lastName.localeCompare(b.lastName, 'es', {
			sensitivity: 'base'
		});

		if (bySurname !== 0) return bySurname;

		const byName = a.firstName.localeCompare(b.firstName, 'es', {
			sensitivity: 'base'
		});

		if (byName !== 0) return byName;

		return a.dni.localeCompare(b.dni, 'es');
	});
}

export function resolveCourseSheetColumns<T extends CourseSheetEvaluation>(
	evaluations: readonly T[]
) {
	const ordered = [...evaluations].sort(
		(a, b) => a.evaluationDate.getTime() - b.evaluationDate.getTime() || a.id.localeCompare(b.id)
	);

	const practicals = ordered.filter((evaluation) => evaluation.type === 'TRABAJO_PRACTICO');

	const partials = ordered.filter((evaluation) => evaluation.type === 'PARCIAL');

	const recoveries = ordered.filter((evaluation) => evaluation.type === 'RECUPERATORIO');

	function latestRecovery(parentId: string | undefined) {
		if (!parentId) return null;

		return (
			[...recoveries].reverse().find((evaluation) => evaluation.parentEvaluationId === parentId) ??
			null
		);
	}

	const columns = {
		practical1: practicals[0] ?? null,
		partial1: partials[0] ?? null,
		recovery1: latestRecovery(partials[0]?.id),
		practical2: practicals[1] ?? null,
		partial2: partials[1] ?? null,
		recovery2: latestRecovery(partials[1]?.id)
	};

	const mappedIds = new Set(
		Object.values(columns)
			.filter((evaluation) => evaluation !== null)
			.map((evaluation) => evaluation.id)
	);

	return {
		columns,
		unmapped: ordered.filter((evaluation) => !mappedIds.has(evaluation.id))
	};
}

export function formatCourseSheetGrade(grade: CourseSheetGrade | null): string {
	if (!grade) return '—';

	switch (grade.status) {
		case 'PENDING':
			return 'Pend.';
		case 'ABSENT':
			return 'Aus.';
		case 'EXCUSED':
			return 'Just.';
		case 'PRESENT':
			if (grade.value !== null) {
				return grade.value.toLocaleString('es-AR', {
					maximumFractionDigits: 2
				});
			}

			if (grade.qualitativeValue === 'APPROVED') return 'Aprob.';
			if (grade.qualitativeValue === 'FAILED') return 'Desap.';

			return '—';
	}
}
