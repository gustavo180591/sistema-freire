import { CorrelativeType } from '@prisma/client';
import { prisma } from '$lib/server/db/prisma';
import type { SubjectCorrelativeEligibility } from '$lib/types/academic-trajectory';

interface CorrelativeRequirement {
	subjectId: string;
	requiredSubjectId: string;
	correlativeType: CorrelativeType;
	requiredSubject: {
		code: string;
		name: string;
	};
}

interface RequiredSubjectStatus {
	approved: boolean;
	regularityStatus: string;
}

/**
 * La elegibilidad indica únicamente si cumple las correlativas registradas.
 * Inscripción efectiva, cupos, sede, período y bloqueos se validan por separado.
 */
export function evaluateCorrelativeEligibility(
	subjectIds: readonly string[],
	correlatives: readonly CorrelativeRequirement[],
	statusBySubject: ReadonlyMap<string, RequiredSubjectStatus>,
	accreditedSubjectIds: ReadonlySet<string>
): Map<string, SubjectCorrelativeEligibility> {
	const result = new Map<string, SubjectCorrelativeEligibility>();

	for (const subjectId of subjectIds) {
		result.set(subjectId, {
			canEnroll: true,
			configured: false,
			pending: { regular: [], approved: [], final: [] }
		});
	}

	for (const correlative of correlatives) {
		const eligibility = result.get(correlative.subjectId);

		if (!eligibility) continue;

		eligibility.configured = true;

		const status = statusBySubject.get(correlative.requiredSubjectId);
		const approved = Boolean(status?.approved) ||
			accreditedSubjectIds.has(correlative.requiredSubjectId);
		const regular = approved || status?.regularityStatus === 'REGULAR';
		const label = `${correlative.requiredSubject.code} - ${correlative.requiredSubject.name}`;

		switch (correlative.correlativeType) {
			case CorrelativeType.REGULAR:
				if (!regular && !eligibility.pending.regular.includes(label)) {
					eligibility.pending.regular.push(label);
				}
				break;
			case CorrelativeType.APROBADO:
			case CorrelativeType.EQUIVALENCIA:
				// Conserva el criterio existente: acreditación definitiva de la correlativa.
				if (!approved) {
					const message =
						correlative.correlativeType === CorrelativeType.EQUIVALENCIA
							? `${label} (equivalencia)`
							: label;

					if (!eligibility.pending.approved.includes(message)) {
						eligibility.pending.approved.push(message);
					}
				}
				break;
			case CorrelativeType.LIBRE:
			case CorrelativeType.APROBADO_APROBAR:
				// No bloquean la cursada en la lógica existente. La aprobación
				// definitiva se valida por separado al rendir o acreditar.
				break;
		}

		eligibility.canEnroll =
			eligibility.pending.regular.length === 0 &&
			eligibility.pending.approved.length === 0;
	}

	return result;
}

export async function getCorrelativeEligibilityForSubjects(
	studentId: string,
	careerId: string | undefined,
	subjectIds: readonly string[]
): Promise<Map<string, SubjectCorrelativeEligibility>> {
	const ids = [...new Set(subjectIds.filter(Boolean))];

	if (ids.length === 0) return new Map();

	const correlatives = await prisma.subjectCorrelative.findMany({
		where: {
			subjectId: { in: ids },
			isActive: true,
			OR: careerId ? [{ careerId: null }, { careerId }] : [{ careerId: null }]
		},
		select: {
			subjectId: true,
			requiredSubjectId: true,
			correlativeType: true,
			requiredSubject: { select: { code: true, name: true } }
		}
	});

	const requiredIds = [...new Set(correlatives.map((item) => item.requiredSubjectId))];

	if (requiredIds.length === 0) {
		return evaluateCorrelativeEligibility(ids, correlatives, new Map(), new Set());
	}

	const [statuses, accreditations] = await Promise.all([
		prisma.studentSubjectStatus.findMany({
			where: { studentId, subjectId: { in: requiredIds } },
			select: { subjectId: true, approved: true, regularityStatus: true }
		}),
		prisma.subjectAccreditation.findMany({
			where: { studentId, subjectId: { in: requiredIds } },
			select: { subjectId: true }
		})
	]);

	return evaluateCorrelativeEligibility(
		ids,
		correlatives,
		new Map(statuses.map((status) => [status.subjectId, status])),
		new Set(accreditations.map((accreditation) => accreditation.subjectId))
	);
}
