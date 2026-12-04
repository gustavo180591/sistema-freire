export type CourseSheetGradeInput = {
	status: 'PENDING' | 'PRESENT' | 'ABSENT' | 'EXCUSED';
	value: number | null;
	qualitativeValue: null;
};

export function parseCourseSheetGradeInput(raw: string, maxScore: number): CourseSheetGradeInput {
	if (!Number.isFinite(maxScore) || maxScore <= 0) {
		throw new Error('La escala de calificación no es válida');
	}

	const value = raw.trim().toUpperCase();

	if (value === '') {
		return {
			status: 'PENDING',
			value: null,
			qualitativeValue: null
		};
	}

	if (['A', 'AUS', 'AUSENTE'].includes(value)) {
		return {
			status: 'ABSENT',
			value: null,
			qualitativeValue: null
		};
	}

	if (['J', 'JUS', 'JUSTIFICADO'].includes(value)) {
		return {
			status: 'EXCUSED',
			value: null,
			qualitativeValue: null
		};
	}

	if (!/^\d+(?:[.,]\d{1,2})?$/.test(value)) {
		throw new Error('Ingresá una nota numérica, AUS, JUS o dejá la celda vacía');
	}

	const numericValue = Number(value.replace(',', '.'));

	if (numericValue > maxScore) {
		throw new Error(`La nota debe estar entre 0 y ${maxScore}`);
	}

	return {
		status: 'PRESENT',
		value: numericValue,
		qualitativeValue: null
	};
}

export function formatCourseSheetGradeInput(
	grade: {
		status: CourseSheetGradeInput['status'];
		value: number | null;
	} | null
): string {
	if (!grade) return '';

	switch (grade.status) {
		case 'PENDING':
			return '';
		case 'ABSENT':
			return 'AUS';
		case 'EXCUSED':
			return 'JUS';
		case 'PRESENT':
			return grade.value === null ? '' : String(grade.value).replace('.', ',');
	}
}
