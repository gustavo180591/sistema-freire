import type { PageServerLoad, Actions } from './$types';
import { prisma } from '$lib/server/db/prisma';
import { redirect, fail, error } from '@sveltejs/kit';
import { getAvailableSubjects } from '$lib/server/academic/plan-logic';
import { getStudentEnrollmentCurriculum } from '$lib/server/academic/student-enrollment-curriculum';
import {
	enrollStudentInSubject,
	StudentSubjectEnrollmentError
} from '$lib/server/academic/student-subject-enrollment-service';
import { assertStudentNotFinanciallyBlocked } from '$lib/server/financial/student-blocking-service';
import { getCurrentStudentForUser } from '$lib/server/students/current-student-service';
import { requirePermission } from '$lib/server/auth/permissions-granular';

export const load: PageServerLoad = async ({ locals }) => {
	const user = locals.user;

	if (!user) throw redirect(303, '/login');
	if (!user.roles.includes('ALUMNO')) throw redirect(303, '/dashboard');

	await requirePermission(user, 'SUBJECT_ENROLLMENT', 'create');

	const student = await getCurrentStudentForUser(user.id);
	const studentWithRelations = await prisma.student.findUnique({
		where: { id: student.id },
		select: {
			id: true,
			firstName: true,
			lastName: true,
			careerId: true,
			currentYear: true,
			locationId: true,
			career: { select: { name: true } }
		}
	});

	if (!studentWithRelations) throw error(404, 'No se encontraron datos del estudiante');

	const [curriculum, activeTerm, availableSubjects] = await Promise.all([
		getStudentEnrollmentCurriculum(student.id),
		prisma.academicTerm.findFirst({
			where: {
				active: true,
				OR: [{ locationId: null }, { locationId: studentWithRelations.locationId }]
			},
			orderBy: { startDate: 'desc' }
		}),
		getAvailableSubjects(student.id, studentWithRelations.careerId)
	]);

	const enrollments = activeTerm
		? await prisma.subjectEnrollment.findMany({
				where: { studentId: student.id, academicTermId: activeTerm.id },
				select: { subjectId: true }
			})
		: [];
	const enrolledSubjectIds = new Set(enrollments.map((item) => item.subjectId));

	const [subjectStatuses, subjectAccreditations] = await Promise.all([
		prisma.studentSubjectStatus.findMany({
			where: { studentId: student.id, approved: true },
			select: { subjectId: true }
		}),
		prisma.subjectAccreditation.findMany({
			where: { studentId: student.id },
			select: { subjectId: true }
		})
	]);
	const approvedSubjectIds = new Set([
		...subjectStatuses.map((status) => status.subjectId),
		...subjectAccreditations.map((accreditation) => accreditation.subjectId)
	]);

	const commissions =
		curriculum && activeTerm && availableSubjects.length > 0
			? await prisma.subjectCommission.findMany({
					where: {
						active: true,
						academicTermId: activeTerm.id,
						subjectId: { in: availableSubjects.map((item) => item.subject.id) },
						AND: [
							{ OR: [{ careerId: null }, { careerId: studentWithRelations.careerId }] },
							{ OR: [{ studyPlanId: null }, { studyPlanId: curriculum.studyPlanId }] },
							{ OR: [{ locationId: null }, { locationId: studentWithRelations.locationId }] }
						]
					},
					select: {
						id: true,
						subjectId: true,
						code: true,
						currentEnrolled: true,
						maxCapacity: true,
						schedule: true,
						teacher: {
							select: {
								firstName: true,
								lastName: true
							}
						}
					}
				})
			: [];

	const commissionsBySubject = new Map<string, typeof commissions>();
	for (const commission of commissions) {
		const list = commissionsBySubject.get(commission.subjectId) ?? [];
		list.push(commission);
		commissionsBySubject.set(commission.subjectId, list);
	}

	return {
		student: {
			id: studentWithRelations.id,
			fullName: `${studentWithRelations.firstName} ${studentWithRelations.lastName}`,
			career: studentWithRelations.career.name,
			careerId: studentWithRelations.careerId,
			currentYear: studentWithRelations.currentYear
		},
		activeTerm: activeTerm ? { id: activeTerm.id, name: activeTerm.name } : null,
		subjects: availableSubjects.map((item) => {
			const subjectCommissions = commissionsBySubject.get(item.subject.id) ?? [];
			return {
				subject: {
					id: item.subject.id,
					code: item.subject.code,
					name: item.subject.name
				},
				yearLevel: item.yearLevel,
				isEnrolled: enrolledSubjectIds.has(item.subject.id),
				isApproved: approvedSubjectIds.has(item.subject.id),
				commissions: subjectCommissions,
				hasCommissions: subjectCommissions.length > 0,
				hasAvailableSeats: subjectCommissions.some(
					(commission) => commission.currentEnrolled < commission.maxCapacity
				)
			};
		}),
		enrolledCount: enrolledSubjectIds.size
	};
};

export const actions: Actions = {
	enroll: async ({ request, locals }) => {
		const user = locals.user;
		if (!user) return fail(401, { error: 'No autenticado' });
		if (!user.roles.includes('ALUMNO')) {
			return fail(403, { error: 'Solo alumnos pueden inscribirse' });
		}

		await requirePermission(user, 'SUBJECT_ENROLLMENT', 'create');

		const formData = await request.formData();
		const rawSubjects = formData.getAll('subjectIds');
		const rawCommissions = formData.getAll('commissionIds');

		if (
			rawSubjects.length === 0 ||
			rawSubjects.length !== rawCommissions.length ||
			!rawSubjects.every((value) => typeof value === 'string' && value.trim().length > 0) ||
			!rawCommissions.every((value) => typeof value === 'string' && value.trim().length > 0)
		) {
			return fail(400, { error: 'Seleccioná materias y comisiones válidas' });
		}

		const subjectIds = rawSubjects.map(String);
		const commissionIds = rawCommissions.map(String);

		if (new Set(subjectIds).size !== subjectIds.length) {
			return fail(400, { error: 'No se puede seleccionar una materia más de una vez' });
		}

		const student = await getCurrentStudentForUser(user.id);

		try {
			await assertStudentNotFinanciallyBlocked(student.id);
		} catch (cause) {
			return fail(403, {
				error: cause instanceof Error ? cause.message : 'Alumno bloqueado por deuda'
			});
		}

		const activeTerm = await prisma.academicTerm.findFirst({
			where: {
				active: true,
				OR: [{ locationId: null }, { locationId: student.locationId }]
			},
			orderBy: { startDate: 'desc' }
		});

		if (!activeTerm) return fail(409, { error: 'No hay período lectivo activo' });

		const results: Array<{ subjectId: string; enrollmentId: string; status: 'success' }> = [];
		const errors: Array<{ subjectId: string; reason: string }> = [];

		// Cada materia se confirma con su propia transacción. Se preserva el
		// comportamiento de resultados parciales existente, sin escrituras parciales
		// dentro de una misma inscripción.
		for (let i = 0; i < subjectIds.length; i++) {
			const subjectId = subjectIds[i];
			try {
				const { enrollmentId } = await enrollStudentInSubject({
					studentId: student.id,
					subjectId,
					commissionId: commissionIds[i],
					academicTermId: activeTerm.id,
					userId: user.id
				});
				results.push({ subjectId, enrollmentId, status: 'success' });
			} catch (cause) {
				if (!(cause instanceof StudentSubjectEnrollmentError)) {
					console.error('Error inesperado en inscripción a materia:', cause);
				}
				errors.push({
					subjectId,
					reason:
						cause instanceof StudentSubjectEnrollmentError
							? cause.message
							: 'No se pudo completar la inscripción; no se realizaron cambios para esta materia'
				});
			}
		}

		return {
			success: results.length > 0,
			enrolled: results.length,
			errors: errors.length,
			results,
			errorDetails: errors
		};
	}
};
