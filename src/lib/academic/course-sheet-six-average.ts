/** Promedio de las notas numéricas presentes en las seis columnas de cursada. */
export function computeCourseSheetSixAverage(values: readonly string[]): number | null {
	if (values.length !== 6) return null;
	let totalHundredths = 0;
	let count = 0;
	for (const value of values) {
		const raw = value.trim().toUpperCase();
		if (['', '—', 'AUS', 'JUS', 'PEND.', 'AUS.', 'JUST.', 'APROB.', 'DESAP.'].includes(raw))
			continue;
		const normalized = raw.replace(',', '.');
		if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null;
		const score = Number(normalized);
		if (!Number.isFinite(score) || score < 0 || score > 10) return null;
		totalHundredths += Math.round(score * 100);
		count++;
	}
	return count === 0 ? null : Math.round(totalHundredths / count) / 100;
}
