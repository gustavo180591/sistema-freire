export const COURSE_SHEET_CONDITIONS = [
	'PENDIENTE',
	'LIBRE',
	'REGULAR',
	'PROMOCION',
	'RECURSA',
	'ABANDONO'
] as const;
export type SheetCondition = (typeof COURSE_SHEET_CONDITIONS)[number];
export const COURSE_SHEET_CONDITION_LABELS: Record<SheetCondition, string> = {
	PENDIENTE: 'Pendiente',
	LIBRE: 'Libre',
	REGULAR: 'Regular',
	PROMOCION: 'Promoción',
	RECURSA: 'Recursa',
	ABANDONO: 'Abandono / Deserción'
};
export function isSheetCondition(value: unknown): value is SheetCondition {
	return COURSE_SHEET_CONDITIONS.some((item) => item === value);
}
