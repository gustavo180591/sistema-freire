import { describe, expect, it } from 'vitest';
import {
	buildCourseSheetCatalog,
	catalogCareerKey,
	selectCatalogYear,
	type CourseSheetOption
} from './course-sheet-catalog';
const option: CourseSheetOption = {
	id: 'a',
	label: 'Didáctica',
	code: 'C1',
	careerId: 'lengua',
	careerName: 'Lengua',
	durationYears: 4,
	subjectId: 's1',
	subjectName: 'Didáctica General',
	yearLevel: 2,
	locationName: 'Alem',
	academicYear: 2026,
	academicTermName: 'Anual',
	studyPlanName: null,
	active: true
};
describe('Catálogo de planillas por carrera y año', () => {
	it('conserva todos los años curriculares y agrupa por el año de la materia', () => {
		const [career] = buildCourseSheetCatalog([option]);
		expect(career.years.map((y) => y.year)).toEqual([1, 2, 3, 4]);
		expect(career.years[0].subjects).toEqual([]);
		expect(career.years[1].subjects[0].commissions[0].id).toBe('a');
	});
	it('separa comisiones de distintas sedes y ciclos sin duplicar materias', () => {
		const [career] = buildCourseSheetCatalog([
			option,
			{ ...option, id: 'b', code: 'C2', locationName: 'Posadas' },
			{ ...option, id: 'c', academicYear: 2025, active: false },
			option
		]);
		expect(career.years[1].subjects).toHaveLength(1);
		expect(career.years[1].subjects[0].commissions.map((c) => c.id)).toEqual(['a', 'b', 'c']);
	});
	it('distingue carreras y materias homónimas por identidad', () => {
		const catalog = buildCourseSheetCatalog([
			option,
			{ ...option, id: 'b', careerId: 'otra' },
			{ ...option, id: 'c', subjectId: 's2' }
		]);
		expect(catalog).toHaveLength(2);
		expect(
			catalog.find((c) => c.key === catalogCareerKey('lengua'))?.years[1].subjects
		).toHaveLength(2);
	});
	it('conserva comisiones históricas sin carrera y años fuera de la duración actual', () => {
		const catalog = buildCourseSheetCatalog([
			{ ...option, yearLevel: 5 },
			{ ...option, id: 'b', careerId: null, careerName: 'Sin carrera', durationYears: 0 }
		]);
		expect(catalog[0].years.map((y) => y.year)).toEqual([1, 2, 3, 4, 5]);
		expect(catalog[1].key).toBe('unassigned');
		expect(catalog[1].years[0].subjects[0].commissions[0].id).toBe('b');
	});
	it('valida el año de navegación y permite conservar años vacíos', () => {
		const [career] = buildCourseSheetCatalog([option]);
		expect(selectCatalogYear(career, '2')?.year).toBe(2);
		expect(selectCatalogYear(career, '3')?.subjects).toEqual([]);
		expect(selectCatalogYear(career, '999')?.year).toBe(1);
		expect(selectCatalogYear(career, '2x')?.year).toBe(1);
		expect(selectCatalogYear(undefined, '2')).toBeUndefined();
		expect(buildCourseSheetCatalog([])).toEqual([]);
	});
});

describe('Catálogo curricular completo', () => {
	const curriculum = {
		careerId: 'lengua',
		careerName: 'Lengua',
		durationYears: 4,
		subjects: [
			{ subjectId: 'primero', subjectName: 'Materia de primero', yearLevel: 1 },
			{ subjectId: 's1', subjectName: 'Didáctica General', yearLevel: 2 },
			{ subjectId: 'tercero', subjectName: 'Materia de tercero', yearLevel: 3 },
			{ subjectId: 'cuarto', subjectName: 'Materia de cuarto', yearLevel: 4 }
		]
	};
	it('muestra materias de los cuatro años aunque solo segundo tenga comisión', () => {
		const [career] = buildCourseSheetCatalog([option], [curriculum]);
		expect(career.years.map((y) => y.subjects.length)).toEqual([1, 1, 1, 1]);
		expect(career.years.map((y) => y.subjects[0].commissions.length)).toEqual([0, 1, 0, 0]);
		expect(career.years[1].subjects[0].commissions[0].id).toBe('a');
	});
	it('muestra carreras curriculares sin ninguna comisión', () => {
		const [career] = buildCourseSheetCatalog([], [curriculum]);
		expect(career.key).toBe('career:lengua');
		expect(
			career.years.every((y) => y.subjects.length === 1 && y.subjects[0].commissions.length === 0)
		).toBe(true);
	});
	it('no duplica materias de planes ni pierde comisiones históricas', () => {
		const [career] = buildCourseSheetCatalog(
			[option, { ...option, id: 'old', subjectId: 'historica', yearLevel: 5, active: false }],
			[curriculum, curriculum]
		);
		expect(career.years.map((y) => y.subjects.length)).toEqual([1, 1, 1, 1, 1]);
		expect(career.years[4].subjects[0].commissions[0].id).toBe('old');
	});
});
