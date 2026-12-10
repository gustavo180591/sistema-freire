// Las filas y sus datos permanecen vinculados por subjectId.
export function orderMatrixRows<T extends { subjectId: string }>(
	rows: readonly T[],
	ids: readonly string[]
): T[] {
	const remaining = new Map(rows.map((row) => [row.subjectId, row]));
	const result: T[] = [];
	for (const id of ids) {
		const row = remaining.get(id);
		if (row) {
			result.push(row);
			remaining.delete(id);
		}
	}
	return [...result, ...remaining.values()];
}

export function moveMatrixSubject(
	ids: readonly string[],
	source: string,
	target: string
): string[] {
	const from = ids.indexOf(source);
	const to = ids.indexOf(target);
	if (from < 0 || to < 0 || from === to) return [...ids];
	const next = [...ids];
	next.splice(from, 1);
	next.splice(to, 0, source);
	return next;
}

export function isCompleteMatrixOrder(ids: readonly string[], allowed: readonly string[]): boolean {
	const valid = new Set(allowed);
	return (
		ids.length === allowed.length &&
		valid.size === allowed.length &&
		new Set(ids).size === ids.length &&
		ids.every((id) => valid.has(id))
	);
}
