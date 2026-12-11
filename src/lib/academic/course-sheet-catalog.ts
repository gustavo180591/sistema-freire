export interface CourseSheetOption {
	id: string;
	label: string;
	code: string;
	careerId: string | null;
	careerName: string;
	durationYears: number;
	subjectId: string;
	subjectName: string;
	yearLevel: number;
	locationName: string;
	academicYear: number | null;
	academicTermName: string;
	studyPlanName: string | null;
	active: boolean;
}
export interface CourseSheetCurriculum {
	careerId: string;
	careerName: string;
	durationYears: number;
	subjects: { subjectId: string; subjectName: string; yearLevel: number }[];
}
export interface CatalogSubject {
	id: string;
	name: string;
	commissions: CourseSheetOption[];
}
export interface CatalogYear {
	year: number;
	subjects: CatalogSubject[];
}
export interface CatalogCareer {
	key: string;
	name: string;
	years: CatalogYear[];
}
export function catalogCareerKey(careerId: string | null): string {
	return careerId === null ? 'unassigned' : `career:${careerId}`;
}
const compare = (a: string, b: string) => a.localeCompare(b, 'es', { numeric: true });
/** Group authorized curricula and real commission options returned by the server. */
export function buildCourseSheetCatalog(
	options: readonly CourseSheetOption[],
	curricula: readonly CourseSheetCurriculum[] = []
): CatalogCareer[] {
	const careers = new Map<string, CatalogCareer>();
	// Los planes son la fuente del listado curricular, aun sin comisiones.
	for (const curriculum of curricula) {
		const key = catalogCareerKey(curriculum.careerId);
		let career = careers.get(key);
		if (!career) {
			career = { key, name: curriculum.careerName, years: [] };
			careers.set(key, career);
		}
		const duration = Number.isSafeInteger(curriculum.durationYears)
			? Math.max(0, curriculum.durationYears)
			: 0;
		for (let level = 1; level <= duration; level++) {
			if (!career.years.some((group) => group.year === level)) {
				career.years.push({ year: level, subjects: [] });
			}
		}
		for (const subject of curriculum.subjects) {
			let year = career.years.find((group) => group.year === subject.yearLevel);
			if (!year) {
				year = { year: subject.yearLevel, subjects: [] };
				career.years.push(year);
			}
			if (!year.subjects.some((item) => item.id === subject.subjectId)) {
				year.subjects.push({ id: subject.subjectId, name: subject.subjectName, commissions: [] });
			}
		}
	}
	// Mantener todas las comisiones autorizadas, incluidas las historicas.
	for (const option of options) {
		const key = catalogCareerKey(option.careerId);
		let career = careers.get(key);
		if (!career) {
			career = { key, name: option.careerName, years: [] };
			careers.set(key, career);
		}
		// Keep curricular years even when there is no commission for one of them.
		const duration = Number.isSafeInteger(option.durationYears)
			? Math.max(0, option.durationYears)
			: 0;
		for (let year = 1; year <= duration; year++) {
			if (!career.years.some((group) => group.year === year))
				career.years.push({ year, subjects: [] });
		}
		let year = career.years.find((group) => group.year === option.yearLevel);
		if (!year) {
			year = { year: option.yearLevel, subjects: [] };
			career.years.push(year);
		}
		let subject = year.subjects.find((group) => group.id === option.subjectId);
		if (!subject) {
			subject = { id: option.subjectId, name: option.subjectName, commissions: [] };
			year.subjects.push(subject);
		}
		if (!subject.commissions.some((item) => item.id === option.id))
			subject.commissions.push(option);
	}
	for (const career of careers.values()) {
		career.years.sort((a, b) => a.year - b.year);
		for (const year of career.years) {
			year.subjects.sort((a, b) => compare(a.name, b.name) || compare(a.id, b.id));
			for (const subject of year.subjects)
				subject.commissions.sort(
					(a, b) =>
						Number(b.active) - Number(a.active) ||
						(b.academicYear ?? 0) - (a.academicYear ?? 0) ||
						compare(a.locationName, b.locationName) ||
						compare(a.code, b.code) ||
						compare(a.id, b.id)
				);
		}
	}
	return [...careers.values()].sort(
		(a, b) =>
			Number(a.key === 'unassigned') - Number(b.key === 'unassigned') ||
			compare(a.name, b.name) ||
			compare(a.key, b.key)
	);
}
export function selectCatalogYear(
	career: CatalogCareer | undefined,
	raw: string | null
): CatalogYear | undefined {
	const requested = raw !== null && /^\d+$/.test(raw) ? Number(raw) : null;
	return career?.years.find((item) => item.year === requested) ?? career?.years[0];
}
