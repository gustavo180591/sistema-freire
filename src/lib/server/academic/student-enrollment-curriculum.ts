import type { Prisma } from '@prisma/client';
import { prisma } from '$lib/server/db/prisma';

type CurriculumDb = Pick<
	Prisma.TransactionClient,
	'student' | 'studyPlan' | 'planSubject' | 'careerSubject'
>;

/**
 * Resuelve el plan que rige al alumno, sin reemplazar un plan asignado por el
 * predeterminado de la carrera. Es la misma prioridad de la trayectoria.
 *
 * Los planes antiguos sin PlanSubject conservan el catálogo de CareerSubject.
 * Si existe un plan configurado, solo sus materias son elegibles.
 */
export async function getStudentEnrollmentCurriculum(studentId: string, db: CurriculumDb = prisma) {
	const student = await db.student.findUnique({
		where: { id: studentId },
		select: {
			id: true,
			careerId: true,
			studyPlanId: true,
			currentYear: true,
			status: true,
			locationId: true
		}
	});

	if (!student) return null;

	const assignedPlan = student.studyPlanId
		? await db.studyPlan.findFirst({
				where: { id: student.studyPlanId, careerId: student.careerId },
				select: { id: true }
			})
		: null;

	const studyPlan =
		assignedPlan ??
		(await db.studyPlan.findFirst({
			where: { careerId: student.careerId, active: true, isDefault: true },
			select: { id: true }
		})) ??
		(await db.studyPlan.findFirst({
			where: { careerId: student.careerId, active: true },
			orderBy: { createdAt: 'desc' },
			select: { id: true }
		}));

	if (!studyPlan) return null;

	const [configuredSubjects, careerSubjects] = await Promise.all([
		db.planSubject.findMany({
			where: { planId: studyPlan.id },
			orderBy: { sortOrder: 'asc' },
			select: { subject: true }
		}),
		db.careerSubject.findMany({
			where: { careerId: student.careerId },
			include: { subject: true }
		})
	]);

	const careerYear = new Map(careerSubjects.map((item) => [item.subjectId, item.yearLevel]));

	const subjects =
		configuredSubjects.length > 0
			? configuredSubjects.map((item) => ({
					subject: item.subject,
					yearLevel: careerYear.get(item.subject.id) ?? item.subject.yearLevel
				}))
			: careerSubjects.map((item) => ({
					subject: item.subject,
					yearLevel: item.yearLevel
				}));

	return {
		student,
		studyPlanId: studyPlan.id,
		subjects
	};
}
