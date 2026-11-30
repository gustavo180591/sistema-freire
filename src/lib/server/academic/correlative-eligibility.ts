import { CorrelativeType, type Prisma } from '@prisma/client';
import { prisma } from '$lib/server/db/prisma';
import type { SubjectCorrelativeEligibility } from '$lib/types/academic-trajectory';

type CorrelativeDb = Pick<
	Prisma.TransactionClient,
	'subjectCorrelative' | 'studentSubjectStatus' | 'subjectAccreditation' | 'subjectEnrollment'
>;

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
	regularityExpiresAt?: Date | null;
}

/**
 * La elegibilidad indica únicamente si cumple las correlativas registradas.
 * Inscripción efectiva, cupos, sede, período y bloqueos se validan por separado.
 */
export function evaluateCorrelativeEligibility(
	subjectIds: readonly string[],
	correlatives: readonly CorrelativeRequirement[],
	statusBySubject: ReadonlyMap<string, RequiredSubjectStatus>,
	accreditedSubjectIds: ReadonlySet<string>,
	now: Date = new Date()
): Map<string, SubjectCorrelativeEligibility> {
	const result = new Map<string, SubjectCorrelativeEligibility>();

	for (const subjectId of subjectIds) {
		result.set(subjectId, {
			canEnroll: true,
			canApprove: true,
			configured: false,
			pending: { regular: [], approved: [], final: [] }
		});
	}

	for (const correlative of correlatives) {
		const eligibility = result.get(correlative.subjectId);

		if (!eligibility) continue;

		eligibility.configured = true;

		const status = statusBySubject.get(correlative.requiredSubjectId);
		const approved =
			Boolean(status?.approved) || accreditedSubjectIds.has(correlative.requiredSubjectId);
		const regular =
			approved ||
			(status?.regularityStatus === 'REGULAR' &&
				(status.regularityExpiresAt === undefined ||
					status.regularityExpiresAt === null ||
					status.regularityExpiresAt.getTime() >= now.getTime()));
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
			case CorrelativeType.APROBADO_APROBAR:
				// Permite cursar, pero exige aprobación definitiva para acreditar.
				if (!approved && !eligibility.pending.final.includes(label)) {
					eligibility.pending.final.push(label);
				}
				break;
			case CorrelativeType.LIBRE:
				// La regla LIBRE no impide cursar en el comportamiento actual.
				break;
		}

		eligibility.canEnroll =
			eligibility.pending.regular.length === 0 && eligibility.pending.approved.length === 0;
		eligibility.canApprove = eligibility.canEnroll && eligibility.pending.final.length === 0;
	}

	return result;
}

export async function getCorrelativeEligibilityForSubjects(
	studentId: string,
	careerId: string | undefined,
	subjectIds: readonly string[],
	db: CorrelativeDb = prisma
): Promise<Map<string, SubjectCorrelativeEligibility>> {
	const ids = [...new Set(subjectIds.filter(Boolean))];

	if (ids.length === 0) return new Map();

	const correlatives = await db.subjectCorrelative.findMany({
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

	const [statuses, accreditations, enrollmentsWithResult] = await Promise.all([
		db.studentSubjectStatus.findMany({
			where: { studentId, subjectId: { in: requiredIds } },
			select: { subjectId: true, approved: true, regularityStatus: true }
		}),
		db.subjectAccreditation.findMany({
			where: { studentId, subjectId: { in: requiredIds } },
			select: { subjectId: true }
		}),
		db.subjectEnrollment.findMany({
			where: {
				studentId,
				subjectId: { in: requiredIds },
				courseResult: { isNot: null }
			},
			select: {
				subjectId: true,
				academicYear: true,
				enrolledAt: true,
				academicTerm: { select: { year: true } },
				courseResult: {
					select: {
						courseStatus: true,
						academicStatus: true,
						regularityExpiresAt: true
					}
				}
			}
		})
	]);

	const statusBySubject = new Map<string, RequiredSubjectStatus>(
		statuses.map((status) => [status.subjectId, status])
	);

	// La cursada más reciente con resultado tiene precedencia sobre el estado legacy.
	// Orden equivalente al utilizado para la trayectoria del estudiante.
	const sortedEnrollments = [...enrollmentsWithResult].sort((a, b) => {
		const yearA = a.academicYear ?? a.academicTerm?.year ?? a.enrolledAt.getFullYear();
		const yearB = b.academicYear ?? b.academicTerm?.year ?? b.enrolledAt.getFullYear();
		return yearB - yearA || b.enrolledAt.getTime() - a.enrolledAt.getTime();
	});

	const processedSubjects = new Set<string>();

	for (const enrollment of sortedEnrollments) {
		if (processedSubjects.has(enrollment.subjectId) || !enrollment.courseResult) continue;
		processedSubjects.add(enrollment.subjectId);

		const course = enrollment.courseResult;
		const legacy = statusBySubject.get(enrollment.subjectId) ?? {
			approved: false,
			regularityStatus: 'LIBRE'
		};

		const regularityStatus =
			course.courseStatus === 'PASSED_COURSE' || course.academicStatus === 'REGULAR'
				? 'REGULAR'
				: course.courseStatus === 'FAILED_COURSE' || course.academicStatus === 'LIBRE'
					? 'LIBRE'
					: legacy.regularityStatus;

		statusBySubject.set(enrollment.subjectId, {
			...legacy,
			regularityStatus,
			regularityExpiresAt: course.regularityExpiresAt
		});
	}

	return evaluateCorrelativeEligibility(
		ids,
		correlatives,
		statusBySubject,
		new Set(accreditations.map((accreditation) => accreditation.subjectId))
	);
}
