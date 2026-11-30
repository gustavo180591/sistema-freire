import { CorrelativeType } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { evaluateCorrelativeEligibility } from './correlative-eligibility';

const regular = {
	subjectId: 'tercero',
	requiredSubjectId: 'segundo',
	correlativeType: CorrelativeType.REGULAR,
	requiredSubject: { code: 'MAT-201', name: 'Matemática II' }
};

const approved = {
	subjectId: 'tercero',
	requiredSubjectId: 'primero',
	correlativeType: CorrelativeType.APROBADO,
	requiredSubject: { code: 'MAT-101', name: 'Matemática I' }
};

describe('evaluateCorrelativeEligibility', () => {
	it('permite cursar tercer año con correlativas regulares y aprobadas', () => {
		const statusBySubject = new Map([
			['segundo', { approved: false, regularityStatus: 'REGULAR' }],
			['primero', { approved: true, regularityStatus: 'LIBRE' }]
		]);

		const result = evaluateCorrelativeEligibility(
			['tercero'],
			[regular, approved],
			statusBySubject,
			new Set()
		).get('tercero');

		expect(result?.canEnroll).toBe(true);
		expect(result?.pending).toEqual({ regular: [], approved: [], final: [] });
	});

	it('informa separadamente correlativas regulares y aprobadas pendientes', () => {
		const result = evaluateCorrelativeEligibility(
			['tercero'],
			[regular, approved],
			new Map(),
			new Set()
		).get('tercero');

		expect(result?.canEnroll).toBe(false);
		expect(result?.pending.regular).toEqual(['MAT-201 - Matemática II']);
		expect(result?.pending.approved).toEqual(['MAT-101 - Matemática I']);
	});

	it('reconoce acreditación definitiva aunque el estado heredado no indique aprobación', () => {
		const result = evaluateCorrelativeEligibility(
			['tercero'],
			[approved],
			new Map(),
			new Set(['primero'])
		).get('tercero');

		expect(result?.canEnroll).toBe(true);
	});

	it('no usa correlativas de otra materia y no confunde falta de reglas con aprobación', () => {
		const result = evaluateCorrelativeEligibility(
			['tercero', 'cuarto'],
			[regular],
			new Map(),
			new Set()
		);

		expect(result.get('tercero')?.canEnroll).toBe(false);
		expect(result.get('cuarto')).toMatchObject({ canEnroll: true, configured: false });
	});

	it('no duplica una correlativa pendiente', () => {
		const result = evaluateCorrelativeEligibility(
			['tercero'],
			[regular, regular],
			new Map(),
			new Set()
		).get('tercero');

		expect(result?.pending.regular).toHaveLength(1);
	});

	it('rechaza una regularidad vencida aunque el estado legacy siga como REGULAR', () => {
		const result = evaluateCorrelativeEligibility(
			['tercero'],
			[regular],
			new Map([
				[
					'segundo',
					{
						approved: false,
						regularityStatus: 'REGULAR',
						regularityExpiresAt: new Date('2026-01-31T00:00:00.000Z')
					}
				]
			]),
			new Set(),
			new Date('2026-11-28T12:00:00.000Z')
		).get('tercero');

		expect(result?.canEnroll).toBe(false);
		expect(result?.pending.regular).toEqual(['MAT-201 - Matemática II']);
	});

	it('no aplica vencimientos de regularidad a materias ya aprobadas', () => {
		const result = evaluateCorrelativeEligibility(
			['tercero'],
			[regular],
			new Map([
				[
					'segundo',
					{
						approved: true,
						regularityStatus: 'REGULAR',
						regularityExpiresAt: new Date('2026-01-31T00:00:00.000Z')
					}
				]
			]),
			new Set(),
			new Date('2026-11-28T12:00:00.000Z')
		).get('tercero');

		expect(result?.canEnroll).toBe(true);
	});

	it('permite cursar con APROBADO_APROBAR pendiente pero impide acreditar', () => {
		const finalRequirement = {
			...approved,
			correlativeType: CorrelativeType.APROBADO_APROBAR
		};
		const pending = evaluateCorrelativeEligibility(
			['tercero'],
			[finalRequirement],
			new Map(),
			new Set()
		).get('tercero');

		expect(pending?.canEnroll).toBe(true);
		expect(pending?.canApprove).toBe(false);
		expect(pending?.pending.final).toEqual(['MAT-101 - Matemática I']);

		const completed = evaluateCorrelativeEligibility(
			['tercero'],
			[finalRequirement],
			new Map([['primero', { approved: true, regularityStatus: 'LIBRE' }]]),
			new Set()
		).get('tercero');

		expect(completed?.canEnroll).toBe(true);
		expect(completed?.canApprove).toBe(true);
	});
});
