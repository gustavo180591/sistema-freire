export function validMatrixYear(year: number, duration: number): boolean {
	return Number.isInteger(year) && year >= 1 && year <= duration;
}

/** Sin configuración manual, mostrar el año administrativo. [] es una quita explícita. */
export function resolveMatrixStudentYears(
	currentYear: number,
	manualYears: readonly number[] | undefined,
	duration: number
): number[] {
	return [...new Set(manualYears ?? [currentYear])]
		.filter((year) => validMatrixYear(year, duration))
		.sort((a, b) => a - b);
}

export function changeMatrixStudentYear(
	years: readonly number[],
	year: number,
	operation: 'add' | 'remove',
	duration: number
): number[] {
	if (!validMatrixYear(year, duration)) throw new RangeError('Año no válido');
	const next = new Set(years);
	if (operation === 'add') next.add(year);
	else next.delete(year);
	return [...next].sort((a, b) => a - b);
}
