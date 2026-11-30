import { AuditAction, EnrollmentStatus, Prisma, StudentStatus } from '@prisma/client';
import { prisma } from '$lib/server/db/prisma';
import { auditLog } from '$lib/server/audit';
import { getCorrelativeEligibilityForSubjects } from './correlative-eligibility';
import { getStudentEnrollmentCurriculum } from './student-enrollment-curriculum';

export class StudentSubjectEnrollmentError extends Error {
	constructor(
		readonly status: number,
		message: string
	) {
		super(message);
		this.name = 'StudentSubjectEnrollmentError';
	}
}

interface EnrollStudentInput {
	studentId: string;
	subjectId: string;
	commissionId: string;
	academicTermId: string;
	userId: string;
}

/**
 * La inscripción efectiva no se obtiene cambiando el estado manual a TAKING.
 * Debe crear SubjectEnrollment y reservar cupo de forma atómica.
 *
 * Una transacción SERIALIZABLE más el incremento condicional evita sobrecupos
 * y escrituras parciales; la restricción única evita duplicados por período.
 */
export async function enrollStudentInSubject(input: EnrollStudentInput) {
	if (
		!input.studentId ||
		!input.subjectId ||
		!input.commissionId ||
		!input.academicTermId ||
		!input.userId
	) {
		throw new StudentSubjectEnrollmentError(400, 'Faltan datos para realizar la inscripción');
	}

	try {
		return await prisma.$transaction(
			async (tx) => {
				const curriculum = await getStudentEnrollmentCurriculum(input.studentId, tx);

				if (!curriculum) {
					throw new StudentSubjectEnrollmentError(
						409,
						'No se encontró un plan de estudios aplicable al alumno'
					);
				}

				const { student, studyPlanId } = curriculum;

				if (student.status !== StudentStatus.ACTIVE) {
					throw new StudentSubjectEnrollmentError(403, 'El alumno no está activo');
				}

				const subject = curriculum.subjects.find(
					(item) => item.subject.id === input.subjectId && item.subject.active
				);

				if (!subject) {
					throw new StudentSubjectEnrollmentError(
						409,
						'La materia no está habilitada en el plan de estudios asignado'
					);
				}

				const term = await tx.academicTerm.findUnique({
					where: { id: input.academicTermId },
					select: { id: true, active: true, locationId: true }
				});

				if (!term?.active) {
					throw new StudentSubjectEnrollmentError(409, 'El período lectivo no está activo');
				}

				if (term.locationId && term.locationId !== student.locationId) {
					throw new StudentSubjectEnrollmentError(
						409,
						'El período lectivo no corresponde a la sede del alumno'
					);
				}

				const eligibility = (
					await getCorrelativeEligibilityForSubjects(
						student.id,
						student.careerId,
						[input.subjectId],
						tx
					)
				).get(input.subjectId);

				if (!eligibility?.canEnroll) {
					const pending = eligibility
						? [...eligibility.pending.regular, ...eligibility.pending.approved].join('; ')
						: 'No fue posible comprobar las correlatividades';
					throw new StudentSubjectEnrollmentError(
						409,
						`No cumple las correlatividades para cursar. ${pending}`
					);
				}

				const [existingEnrollment, existingStatus, accreditation, commission] = await Promise.all([
					tx.subjectEnrollment.findFirst({
						where: {
							studentId: student.id,
							subjectId: input.subjectId,
							academicTermId: term.id
						},
						select: { id: true }
					}),
					tx.studentSubjectStatus.findUnique({
						where: {
							studentId_subjectId: {
								studentId: student.id,
								subjectId: input.subjectId
							}
						},
						select: { approved: true, promoted: true }
					}),
					tx.subjectAccreditation.findUnique({
						where: {
							studentId_subjectId: {
								studentId: student.id,
								subjectId: input.subjectId
							}
						},
						select: { id: true }
					}),
					tx.subjectCommission.findUnique({
						where: { id: input.commissionId },
						select: {
							id: true,
							active: true,
							subjectId: true,
							careerId: true,
							studyPlanId: true,
							locationId: true,
							academicTermId: true,
							currentEnrolled: true,
							maxCapacity: true
						}
					})
				]);

				if (existingEnrollment) {
					throw new StudentSubjectEnrollmentError(
						409,
						'Ya existe una inscripción a esta materia en el período'
					);
				}

				if (existingStatus?.approved || existingStatus?.promoted || accreditation) {
					throw new StudentSubjectEnrollmentError(409, 'La materia ya está acreditada');
				}

				if (
					!commission?.active ||
					commission.subjectId !== input.subjectId ||
					(commission.careerId !== null && commission.careerId !== student.careerId) ||
					commission.academicTermId !== term.id ||
					(commission.studyPlanId !== null && commission.studyPlanId !== studyPlanId) ||
					(commission.locationId !== null && commission.locationId !== student.locationId)
				) {
					throw new StudentSubjectEnrollmentError(
						409,
						'La comisión seleccionada no corresponde a la materia, plan, sede y período del alumno'
					);
				}

				// Se vuelve a comprobar dentro del UPDATE; nunca confiar solamente en
				// una lectura previa de currentEnrolled.
				const capacity = await tx.subjectCommission.updateMany({
					where: {
						id: commission.id,
						active: true,
						currentEnrolled: { lt: commission.maxCapacity }
					},
					data: { currentEnrolled: { increment: 1 } }
				});

				if (capacity.count !== 1) {
					throw new StudentSubjectEnrollmentError(409, 'La comisión ya no tiene cupos disponibles');
				}

				const enrollment = await tx.subjectEnrollment.create({
					data: {
						studentId: student.id,
						subjectId: input.subjectId,
						commissionId: commission.id,
						careerId: student.careerId,
						studyPlanId,
						academicTermId: term.id,
						status: EnrollmentStatus.ACTIVE,
						confirmedAt: new Date(),
						enrolledBy: input.userId
					}
				});

				if (!existingStatus) {
					await tx.studentSubjectStatus.create({
						data: {
							studentId: student.id,
							subjectId: input.subjectId
						}
					});
				}

				await auditLog(
					{
						userId: input.userId,
						action: AuditAction.CREATE,
						entityType: 'SubjectEnrollment',
						entityId: enrollment.id,
						description: `Inscripción del alumno ${student.id} a la materia ${input.subjectId}`,
						metadata: {
							academicTermId: term.id,
							studyPlanId,
							commissionId: commission.id,
							subjectYearLevel: subject.yearLevel,
							administrativeYear: student.currentYear
						}
					},
					tx
				);

				return { enrollmentId: enrollment.id };
			},
			{ isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 10000 }
		);
	} catch (cause) {
		if (cause instanceof Prisma.PrismaClientKnownRequestError) {
			if (cause.code === 'P2002') {
				throw new StudentSubjectEnrollmentError(409, 'Ya existe una inscripción a la materia');
			}
			if (cause.code === 'P2034') {
				throw new StudentSubjectEnrollmentError(
					409,
					'La inscripción se modificó simultáneamente. Volvé a intentarlo.'
				);
			}
		}

		throw cause;
	}
}
