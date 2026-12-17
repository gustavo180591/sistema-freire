import { AuditAction, Prisma } from '@prisma/client';
import { error } from '@sveltejs/kit';
import { prisma } from '$lib/server/db/prisma';
import { auditLog } from '$lib/server/audit';
import { getStudentEnrollmentCurriculum } from './student-enrollment-curriculum';
import { getCorrelativeEligibilityForSubjects } from './correlative-eligibility';
import {
	getFinancialBlockingConfig,
	shouldBlockStudent
} from '$lib/server/financial/student-blocking-service';

// El caller debe comprobar rol activo y permiso granular SUBJECT_ENROLLMENT.
// El servicio vuelve a comprobar la sede del alumno y la comisión en cada operación.
const studentSelect = {
	id: true,
	firstName: true,
	lastName: true,
	dni: true,
	currentYear: true,
	careerId: true,
	locationId: true,
	status: true
} satisfies Prisma.StudentSelect;
const enrollmentSelect = {
	id: true,
	studentId: true,
	status: true,
	commissionId: true,
	studyPlanId: true,
	careerId: true,
	academicTermId: true,
	updatedAt: true,
	cancellationReason: true,
	cancelledAt: true,
	cancelledBy: true,
	courseResult: { select: { confirmedAt: true, approved: true, promoted: true } }
} satisfies Prisma.SubjectEnrollmentSelect;

type Student = Prisma.StudentGetPayload<{ select: typeof studentSelect }>;
type Enrollment = Prisma.SubjectEnrollmentGetPayload<{ select: typeof enrollmentSelect }>;
type Db = Prisma.TransactionClient;

type Scope = { commissionId: string; allowedLocationIds: string[] };
type Operation = 'add' | 'remove' | 'restore';
export type RosterChange = { studentId: string; expectedUpdatedAt: string | null };

async function getContext(db: Db, input: Scope) {
	const commission = await db.subjectCommission.findFirst({
		where: { id: input.commissionId, locationId: { in: input.allowedLocationIds } },
		select: {
			id: true,
			active: true,
			locationId: true,
			careerId: true,
			subjectId: true,
			studyPlanId: true,
			academicTermId: true,
			maxCapacity: true,
			currentEnrolled: true,
			academicTerm: { select: { id: true, active: true, year: true, locationId: true } },
			subject: { select: { name: true, active: true } }
		}
	});
	if (!commission) throw error(403, 'Comisión no autorizada');
	const term = commission.academicTerm;
	if (
		!commission.active ||
		!commission.subject.active ||
		!term?.active ||
		!commission.locationId ||
		!commission.careerId ||
		(term.locationId && term.locationId !== commission.locationId)
	) {
		throw error(409, 'La comisión no tiene sede, carrera y período activos compatibles');
	}
	const occupied = await db.subjectEnrollment.count({
		where: { commissionId: commission.id, status: { in: ['ACTIVE', 'PENDING'] } }
	});
	return {
		commission,
		term,
		occupied,
		capacityConsistent: occupied === commission.currentEnrolled
	};
}
type Context = Awaited<ReturnType<typeof getContext>>;

async function findEnrollment(db: Db, ctx: Context, studentId: string) {
	// Incluye registros legacy sin academicTermId que pertenecen a la misma comisión.
	const matches = await db.subjectEnrollment.findMany({
		where: {
			studentId,
			subjectId: ctx.commission.subjectId,
			OR: [{ academicTermId: ctx.term.id }, { commissionId: ctx.commission.id }]
		},
		select: enrollmentSelect,
		take: 2
	});
	if (matches.length > 1)
		throw error(409, 'Hay inscripciones incompatibles que requieren revisión');
	return matches[0] ?? null;
}

async function officialResultExists(
	db: Db,
	ctx: Context,
	studentId: string,
	existing: Enrollment | null,
	allowQuickManual = false
) {
	if (
		existing?.courseResult?.confirmedAt ||
		existing?.courseResult?.approved ||
		existing?.courseResult?.promoted
	)
		return true;
	const [accreditation, status] = await Promise.all([
		db.subjectAccreditation.findUnique({
			where: { studentId_subjectId: { studentId, subjectId: ctx.commission.subjectId } },
			select: {
				id: true,
				type: true,
				source: true,
				grade: true,
				evaluationId: true,
				subjectEnrollmentId: true
			}
		}),
		db.studentSubjectStatus.findUnique({
			where: { studentId_subjectId: { studentId, subjectId: ctx.commission.subjectId } },
			select: {
				approved: true,
				promoted: true,
				manualTrajectoryState: true,
				manualTrajectoryStateUpdatedAt: true
			}
		})
	]);

	// La carga rápida no debe impedir incorporar al alumno a la planilla.
	const isQuickManual =
		accreditation?.source === 'MANUAL' &&
		accreditation.grade === null &&
		accreditation.evaluationId === null &&
		accreditation.subjectEnrollmentId === null &&
		status?.approved === true &&
		status.manualTrajectoryStateUpdatedAt !== null &&
		((accreditation.type === 'UNSPECIFIED' &&
			status.manualTrajectoryState === 'APPROVED' &&
			!status.promoted) ||
			(accreditation.type === 'PROMOTION' &&
				status.manualTrajectoryState === 'PROMOTED' &&
				status.promoted));

	if (allowQuickManual && isQuickManual) {
		const officialCourseResult = await db.courseResult.findFirst({
			where: {
				subjectEnrollment: {
					studentId,
					subjectId: ctx.commission.subjectId
				},
				OR: [{ confirmedAt: { not: null } }, { approved: true }, { promoted: true }]
			},
			select: { id: true }
		});

		return Boolean(officialCourseResult);
	}

	return Boolean(accreditation || status?.approved || status?.promoted);
}

async function checkCandidate(
	db: Db,
	ctx: Context,
	student: Student,
	existing: Enrollment | null,
	operation: Operation
) {
	const c = ctx.commission;
	if (
		existing &&
		(existing.careerId !== student.careerId ||
			(existing.academicTermId !== null && existing.academicTermId !== ctx.term.id))
	)
		return 'Inscripción con contexto académico incompatible';
	if (student.locationId !== c.locationId || student.careerId !== c.careerId)
		return 'Sede o carrera incompatible';
	if (operation === 'remove') {
		if (!existing || existing.commissionId !== c.id || existing.status !== 'ACTIVE')
			return 'No existe una inscripción activa en esta comisión';
		if (await officialResultExists(db, ctx, student.id, existing, true))
			return 'Existe un resultado oficial: requiere rectificación';
		return null;
	}
	if (student.status !== 'ACTIVE') return 'El alumno no está activo';
	if (operation === 'restore') {
		if (!existing || existing.commissionId !== c.id || existing.status !== 'CANCELLED')
			return 'No existe una baja reincorporable en esta comisión';
	} else if (existing) {
		return existing.commissionId !== c.id
			? 'Ya existe una inscripción a la materia en otra comisión del período'
			: 'Ya existe una inscripción a esta materia';
	}
	if (await officialResultExists(db, ctx, student.id, existing, true))
		return 'La materia ya tiene una acreditación o resultado oficial';
	const curriculum = await getStudentEnrollmentCurriculum(student.id, db);
	if (
		!curriculum ||
		!curriculum.subjects.some((s) => s.subject.id === c.subjectId && s.subject.active)
	)
		return 'Materia no habilitada en el plan del alumno';
	if (
		(c.studyPlanId && c.studyPlanId !== curriculum.studyPlanId) ||
		(existing?.studyPlanId && existing.studyPlanId !== curriculum.studyPlanId)
	)
		return 'Plan de estudios incompatible';
	const eligibility = (
		await getCorrelativeEligibilityForSubjects(student.id, student.careerId, [c.subjectId], db)
	).get(c.subjectId);
	if (!eligibility?.canEnroll)
		return `Correlatividades pendientes: ${eligibility ? [...eligibility.pending.regular, ...eligibility.pending.approved].join('; ') : 'No verificadas'}`;
	if (
		(await getFinancialBlockingConfig()).blockAfterUnpaidCharges > 0 &&
		(await shouldBlockStudent(student.id, true)).isBlocked
	)
		return 'Bloqueo institucional de inscripción vigente';
	return null;
}

export async function loadCourseSheetRoster(
	input: Scope & { search?: string; year?: number; page?: number; operation?: Operation }
) {
	return prisma.$transaction(
		async (tx) => {
			const ctx = await getContext(tx, input);
			const c = ctx.commission;
			const terms = (input.search ?? '').trim().slice(0, 120).split(/\s+/).filter(Boolean);
			const where: Prisma.StudentWhereInput = {
				locationId: c.locationId,
				careerId: c.careerId!,
				OR: [
					{ status: 'ACTIVE' },
					{ enrollments: { some: { commissionId: c.id, status: { in: ['ACTIVE', 'CANCELLED'] } } } }
				],
				...(input.year ? { currentYear: input.year } : {}),
				AND: terms.map((term) => ({
					OR: [
						{ firstName: { contains: term, mode: 'insensitive' } },
						{ lastName: { contains: term, mode: 'insensitive' } },
						{ dni: { contains: term } }
					]
				}))
			};
			const localActive = { commissionId: c.id, status: 'ACTIVE' as const };
			const localCancelled = { commissionId: c.id, status: 'CANCELLED' as const };
			const tabFilter: Prisma.StudentWhereInput | undefined =
				input.operation === 'remove'
					? { enrollments: { some: localActive } }
					: input.operation === 'restore'
						? { enrollments: { some: localCancelled } }
						: input.operation === 'add'
							? {
									enrollments: {
										none: { commissionId: c.id, status: { in: ['ACTIVE', 'CANCELLED'] } }
									}
								}
							: undefined;
			if (tabFilter)
				where.AND = [
					...(Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : []),
					tabFilter
				];
			const page = Math.max(1, Math.min(100000, Math.trunc(input.page ?? 1) || 1));
			const pageSize = 25;
			const [total, students] = await Promise.all([
				tx.student.count({ where }),
				tx.student.findMany({
					where,
					select: studentSelect,
					orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { id: 'asc' }],
					skip: (page - 1) * pageSize,
					take: pageSize
				})
			]);
			const rows = [];
			for (const student of students) {
				try {
					const existing = await findEnrollment(tx, ctx, student.id);
					const operation: Operation =
						existing?.commissionId === c.id && existing.status === 'ACTIVE'
							? 'remove'
							: existing?.commissionId === c.id && existing.status === 'CANCELLED'
								? 'restore'
								: 'add';
					const reason = !ctx.capacityConsistent
						? 'El contador de cupos requiere revisión'
						: operation !== 'remove' && ctx.occupied >= c.maxCapacity
							? 'Comisión sin cupos'
							: await checkCandidate(tx, ctx, student, existing, operation);
					rows.push({
						...student,
						operation,
						eligible: reason === null,
						reason,
						expectedUpdatedAt: existing?.updatedAt.toISOString() ?? null,
						cancellationReason:
							operation === 'restore' ? (existing?.cancellationReason ?? null) : null
					});
				} catch (cause) {
					if (!(cause && typeof cause === 'object' && 'status' in cause && cause.status === 409))
						throw cause;
					rows.push({
						...student,
						operation: 'add' as const,
						eligible: false,
						reason: 'Inscripción inconsistente: requiere revisión',
						expectedUpdatedAt: null,
						cancellationReason: null
					});
				}
			}
			return {
				rows,
				total,
				page,
				pageSize,
				occupied: ctx.occupied,
				maxCapacity: c.maxCapacity,
				capacityConsistent: ctx.capacityConsistent
			};
		},
		{ isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 30000 }
	);
}

export async function changeCourseSheetRoster(
	input: Scope & { userId: string; operation: Operation; changes: RosterChange[]; reason?: string }
) {
	const { operation, changes, userId } = input;
	const reason = input.reason?.trim() ?? '';
	if (
		!['add', 'remove', 'restore'].includes(operation) ||
		!userId ||
		!changes.length ||
		changes.length > 60 ||
		new Set(changes.map((c) => c.studentId)).size !== changes.length ||
		changes.some((c) => !c.studentId || c.studentId.length > 200) ||
		reason.length > 500 ||
		(operation === 'remove' && !reason)
	)
		throw error(400, 'Solicitud de gestión de alumnos inválida');
	try {
		return await prisma.$transaction(
			async (tx) => {
				const ctx = await getContext(tx, input);
				const c = ctx.commission;
				if (!ctx.capacityConsistent)
					throw error(
						409,
						'El contador de cupos no coincide con las inscripciones. Requiere revisión'
					);
				const delta = operation === 'remove' ? -changes.length : changes.length;
				if (ctx.occupied + delta < 0 || (delta > 0 && ctx.occupied + delta > c.maxCapacity))
					throw error(409, 'Cupos insuficientes');
				// Actualización condicional: el lote completo se revierte ante cualquier error.
				const capacity = await tx.subjectCommission.updateMany({
					where: {
						id: c.id,
						active: true,
						currentEnrolled: c.currentEnrolled,
						maxCapacity: c.maxCapacity
					},
					data: { currentEnrolled: { increment: delta } }
				});
				if (capacity.count !== 1) throw error(409, 'Los cupos cambiaron. Recargá la planilla');
				for (const change of changes) {
					const student = await tx.student.findFirst({
						where: { id: change.studentId, locationId: c.locationId, careerId: c.careerId! },
						select: studentSelect
					});
					if (!student) throw error(403, 'Alumno no autorizado en esta comisión');
					const existing = await findEnrollment(tx, ctx, student.id);
					if ((existing?.updatedAt.toISOString() ?? null) !== change.expectedUpdatedAt)
						throw error(409, 'La inscripción cambió. Recargá la lista');
					const blocked = await checkCandidate(tx, ctx, student, existing, operation);
					if (blocked) throw error(409, blocked);
					const now = new Date();
					let enrollmentId: string;
					if (operation === 'remove') {
						const updated = await tx.subjectEnrollment.updateMany({
							where: { id: existing!.id, status: 'ACTIVE', updatedAt: existing!.updatedAt },
							data: {
								status: 'CANCELLED',
								cancelledAt: now,
								cancelledBy: userId,
								cancellationReason: reason
							}
						});
						if (updated.count !== 1) throw error(409, 'La inscripción cambió');
						enrollmentId = existing!.id;
					} else {
						const curriculum = await getStudentEnrollmentCurriculum(student.id, tx);
						if (!curriculum) throw error(409, 'Plan no disponible');
						if (operation === 'restore') {
							const updated = await tx.subjectEnrollment.updateMany({
								where: { id: existing!.id, status: 'CANCELLED', updatedAt: existing!.updatedAt },
								data: {
									status: 'ACTIVE',
									cancelledAt: null,
									cancelledBy: null,
									cancellationReason: null
								}
							});
							if (updated.count !== 1) throw error(409, 'La inscripción cambió');
							enrollmentId = existing!.id;
						} else {
							const created = await tx.subjectEnrollment.create({
								data: {
									studentId: student.id,
									subjectId: c.subjectId,
									careerId: student.careerId,
									studyPlanId: curriculum.studyPlanId,
									commissionId: c.id,
									academicTermId: ctx.term.id,
									academicYear: ctx.term.year,
									status: 'ACTIVE',
									confirmedAt: now,
									confirmedBy: userId,
									enrolledBy: userId
								}
							});
							enrollmentId = created.id;
						}
						await tx.studentSubjectStatus.upsert({
							where: { studentId_subjectId: { studentId: student.id, subjectId: c.subjectId } },
							update: {},
							create: { studentId: student.id, subjectId: c.subjectId }
						});
					}
					await auditLog(
						{
							action: operation === 'add' ? AuditAction.CREATE : AuditAction.UPDATE,
							entityType: 'SubjectEnrollment',
							entityId: enrollmentId,
							userId,
							description: `Gestión de alumnos desde planilla: ${operation === 'add' ? 'alta' : operation === 'remove' ? 'baja' : 'reincorporación'}`,
							metadata: {
								commissionId: c.id,
								studentId: student.id,
								subjectId: c.subjectId,
								academicTermId: ctx.term.id,
								operation,
								previousStatus: existing?.status ?? null,
								newStatus: operation === 'remove' ? 'CANCELLED' : 'ACTIVE',
								previousCancellationReason: existing?.cancellationReason ?? null,
								previousCancelledAt: existing?.cancelledAt?.toISOString() ?? null,
								previousCancelledBy: existing?.cancelledBy ?? null,
								reason: reason || null
							}
						},
						tx
					);
				}
				return { changed: changes.length, occupied: ctx.occupied + delta };
			},
			{ isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30000 }
		);
	} catch (cause) {
		if (
			cause instanceof Prisma.PrismaClientKnownRequestError &&
			['P2034', 'P2002'].includes(cause.code)
		)
			throw error(409, 'Otra operación modificó las inscripciones. Recargá e intentá nuevamente');
		throw cause;
	}
}
