import { isSheetCondition, type SheetCondition } from '$lib/academic/course-sheet-condition';
import { AuditAction, EvaluationType, GradingMode } from '@prisma/client';
import { error } from '@sveltejs/kit';
import { prisma } from '$lib/server/db/prisma';
import { auditLog } from '$lib/server/audit';
import { parseCourseSheetGradeInput } from './course-grade-sheet-input';
import {
	resolveCourseSheetColumns,
	COURSE_SHEET_SLOTS,
	type CourseSheetSlot
} from './course-grade-sheet';

export interface CourseSheetGradeChange {
	enrollmentId: string;
	slot: CourseSheetSlot;
	rawValue: string;
	expectedUpdatedAt: string | null;
	expectedEvaluationId: string | null;
}

export interface CourseSheetConditionChange {
	enrollmentId: string;
	condition?: SheetCondition;
	rawAttendance?: string;
	expectedUpdatedAt: string;
}

export async function savePreceptorCourseSheetGrades(input: {
	commissionId: string;
	userId: string;
	allowedLocationIds: string[];
	changes: CourseSheetGradeChange[];
	conditionChanges?: CourseSheetConditionChange[];
}) {
	const { commissionId, userId, allowedLocationIds, changes, conditionChanges = [] } = input;
	if (!allowedLocationIds.length) throw error(403, 'No tenés sedes asignadas');
	if (
		(!changes.length && !conditionChanges.length) ||
		changes.length > 600 ||
		conditionChanges.length > 600
	)
		throw error(400, 'Cantidad de cambios inválida');
	const unique = new Set(changes.map((c) => `${c.enrollmentId}:${c.slot}`));
	if (unique.size !== changes.length) throw error(400, 'Se recibieron celdas duplicadas');
	if (changes.some((c) => !COURSE_SHEET_SLOTS.includes(c.slot))) {
		throw error(400, 'Columna no autorizada');
	}

	if (
		new Set(conditionChanges.map((c) => c.enrollmentId)).size !== conditionChanges.length ||
		conditionChanges.some(
			(c) =>
				(c.condition === undefined && c.rawAttendance === undefined) ||
				(c.condition !== undefined && !isSheetCondition(c.condition))
		)
	) {
		throw error(400, 'Condiciones inválidas o duplicadas');
	}
	return prisma.$transaction(
		async (tx) => {
			await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${commissionId}))::text AS lock_result`;
			const commission = await tx.subjectCommission.findFirst({
				where: { id: commissionId, active: true, locationId: { in: allowedLocationIds } },
				select: { subjectId: true, academicTermId: true }
			});
			if (!commission) throw error(403, 'Comisión no autorizada o inactiva');

			const enrollmentIds = [
				...new Set([...changes, ...conditionChanges].map((c) => c.enrollmentId))
			];
			const enrollments = await tx.subjectEnrollment.findMany({
				where: {
					id: { in: enrollmentIds },
					commissionId,
					subjectId: commission.subjectId,
					status: 'ACTIVE',
					student: { locationId: { in: allowedLocationIds } }
				},
				select: {
					id: true,
					studentId: true,
					academicTermId: true,
					sheetCondition: true,
					sheetAttendancePercent: true,
					updatedAt: true
				}
			});
			if (enrollments.length !== enrollmentIds.length) {
				throw error(403, 'Hay alumnos o inscripciones fuera de tu sede');
			}
			for (const enrollment of enrollments) {
				if (
					commission.academicTermId &&
					enrollment.academicTermId &&
					enrollment.academicTermId !== commission.academicTermId
				) {
					throw error(409, 'La inscripción pertenece a otro período');
				}
			}
			const enrollmentById = new Map(enrollments.map((e) => [e.id, e]));
			const evaluations = await tx.evaluation.findMany({
				where: {
					commissionId,
					subjectId: commission.subjectId,
					type: {
						in: [
							EvaluationType.TRABAJO_PRACTICO,
							EvaluationType.PARCIAL,
							EvaluationType.RECUPERATORIO
						]
					}
				},
				select: {
					id: true,
					title: true,
					type: true,
					evaluationDate: true,
					parentEvaluationId: true,
					isClosed: true,
					gradingMode: true,
					maxScore: true
				}
			});
			const { columns } = resolveCourseSheetColumns(evaluations);
			const evaluationIds = evaluations.map((e) => e.id);
			const [existingGrades, sheetCells] = await Promise.all([
				tx.grade.findMany({
					where: {
						evaluationId: { in: evaluationIds },
						studentId: { in: enrollments.map((e) => e.studentId) }
					},
					select: {
						id: true,
						evaluationId: true,
						studentId: true,
						subjectEnrollmentId: true,
						status: true,
						value: true,
						updatedAt: true
					}
				}),
				tx.courseSheetCell.findMany({
					where: { subjectEnrollmentId: { in: enrollmentIds } }
				})
			]);
			const gradeByKey = new Map(
				existingGrades.map((g) => [`${g.studentId}:${g.evaluationId}`, g])
			);
			const cellByKey = new Map(sheetCells.map((c) => [`${c.subjectEnrollmentId}:${c.slot}`, c]));
			let saved = 0;
			let unchanged = 0;

			for (const change of changes) {
				const enrollment = enrollmentById.get(change.enrollmentId);
				if (!enrollment) throw error(403, 'Inscripción no autorizada');
				const evaluation = columns[change.slot];
				if ((evaluation?.id ?? null) !== change.expectedEvaluationId) {
					throw error(409, 'La evaluación de la columna cambió. Recargá la planilla.');
				}
				if (evaluation?.isClosed) throw error(409, 'No se puede editar una evaluación cerrada');
				if (evaluation && evaluation.gradingMode !== GradingMode.NUMERIC) {
					throw error(400, 'La evaluación no admite notas numéricas');
				}
				const parsed = parseCourseSheetGradeInput(
					change.rawValue,
					evaluation ? Number(evaluation.maxScore) : 10
				);
				const grade = evaluation
					? gradeByKey.get(`${enrollment.studentId}:${evaluation.id}`)
					: undefined;
				const auxiliary = cellByKey.get(`${enrollment.id}:${change.slot}`);
				if (evaluation && grade && auxiliary) {
					throw error(409, 'Hay dos notas para esta columna. Deben reconciliarse antes de editar.');
				}
				const migrating = Boolean(evaluation && auxiliary && !grade);
				const existing = grade ?? auxiliary;
				if (
					evaluation &&
					existing?.subjectEnrollmentId &&
					existing.subjectEnrollmentId !== enrollment.id
				) {
					throw error(409, 'La calificación pertenece a otra inscripción');
				}
				const version = existing?.updatedAt.toISOString() ?? null;
				if (version !== change.expectedUpdatedAt) {
					throw error(409, 'Otra persona modificó una nota. Recargá la planilla.');
				}
				const before = existing
					? {
							status: existing.status,
							value: existing.value === null ? null : Number(existing.value)
						}
					: null;
				if (!migrating && before?.status === parsed.status && before.value === parsed.value) {
					unchanged++;
					continue;
				}
				if (!existing && parsed.status === 'PENDING') {
					unchanged++;
					continue;
				}

				let entityId: string;
				if (evaluation) {
					if (grade) {
						const outcome = await tx.grade.updateMany({
							where: { id: grade.id, updatedAt: grade.updatedAt },
							data: {
								status: parsed.status,
								value: parsed.value,
								qualitativeValue: null,
								updatedByUserId: userId,
								subjectEnrollmentId: enrollment.id
							}
						});
						if (outcome.count !== 1) throw error(409, 'Conflicto de edición');
						entityId = grade.id;
					} else {
						const created = await tx.grade.create({
							data: {
								studentId: enrollment.studentId,
								evaluationId: evaluation.id,
								subjectEnrollmentId: enrollment.id,
								status: parsed.status,
								value: parsed.value,
								qualitativeValue: null,
								createdByUserId: userId
							},
							select: { id: true }
						});
						entityId = created.id;
					}
				} else {
					if (existing) {
						const outcome = await tx.courseSheetCell.updateMany({
							where: { id: existing.id, updatedAt: existing.updatedAt },
							data: { status: parsed.status, value: parsed.value, updatedByUserId: userId }
						});
						if (outcome.count !== 1) throw error(409, 'Conflicto de edición');
						entityId = existing.id;
					} else {
						const created = await tx.courseSheetCell.create({
							data: {
								subjectEnrollmentId: enrollment.id,
								slot: change.slot,
								status: parsed.status,
								value: parsed.value,
								createdByUserId: userId
							},
							select: { id: true }
						});
						entityId = created.id;
					}
				}
				if (evaluation && auxiliary && migrating) {
					const removed = await tx.courseSheetCell.deleteMany({
						where: { id: auxiliary.id, updatedAt: auxiliary.updatedAt }
					});
					if (removed.count !== 1) throw error(409, 'Conflicto al vincular la nota de planilla');
					await auditLog(
						{
							action: AuditAction.UPDATE,
							entityType: 'CourseSheetCell',
							entityId: auxiliary.id,
							userId,
							description: 'Nota auxiliar trasladada a evaluación académica',
							metadata: {
								commissionId,
								enrollmentId: enrollment.id,
								slot: change.slot,
								evaluationId: evaluation.id,
								gradeId: entityId,
								before
							}
						},
						tx
					);
				}

				await auditLog(
					{
						action: (evaluation ? grade : auxiliary) ? AuditAction.UPDATE : AuditAction.CREATE,
						entityType: evaluation ? 'Grade' : 'CourseSheetCell',
						entityId,
						userId,
						description: 'Carga de nota desde planilla de Preceptoría',
						metadata: {
							commissionId,
							enrollmentId: enrollment.id,
							slot: change.slot,
							evaluationId: evaluation?.id ?? null,
							before,
							after: { status: parsed.status, value: parsed.value }
						}
					},
					tx
				);
				saved++;
			}
			let savedConditions = 0;
			let savedAttendance = 0;
			for (const change of conditionChanges) {
				const enrollment = enrollmentById.get(change.enrollmentId);
				if (!enrollment) throw error(403, 'Inscripción no autorizada');
				if (enrollment.updatedAt.toISOString() !== change.expectedUpdatedAt) {
					throw error(409, 'La inscripción cambió. Recargá la planilla.');
				}
				const beforeAttendance =
					enrollment.sheetAttendancePercent === null
						? null
						: Number(enrollment.sheetAttendancePercent);
				const conditionChanged =
					change.condition !== undefined && enrollment.sheetCondition !== change.condition;
				let nextAttendance = beforeAttendance;
				if (change.rawAttendance !== undefined) {
					const raw = change.rawAttendance.trim().replace(',', '.');
					if (raw === '') nextAttendance = null;
					else {
						if (!/^\d{1,3}(?:\.\d{1,2})?$/.test(raw) || Number(raw) > 100)
							throw error(
								400,
								'Ingresá un porcentaje de asistencia entre 0 y 100, con hasta dos decimales'
							);
						nextAttendance = Number(raw);
					}
				}
				const attendanceChanged = nextAttendance !== beforeAttendance;
				if (!conditionChanged && !attendanceChanged) continue;
				const result = await tx.subjectEnrollment.updateMany({
					where: {
						id: enrollment.id,
						commissionId,
						status: 'ACTIVE',
						updatedAt: enrollment.updatedAt
					},
					data: {
						...(conditionChanged ? { sheetCondition: change.condition } : {}),
						...(attendanceChanged ? { sheetAttendancePercent: nextAttendance } : {})
					}
				});
				if (result.count !== 1) throw error(409, 'Conflicto al guardar la condición');
				if (conditionChanged) {
					await auditLog(
						{
							action: AuditAction.UPDATE,
							entityType: 'CourseSheetCondition',
							entityId: enrollment.id,
							userId,
							description: 'Cambio de condición manual de planilla',
							metadata: { commissionId, before: enrollment.sheetCondition, after: change.condition }
						},
						tx
					);
					savedConditions++;
				}
				if (attendanceChanged) {
					await auditLog(
						{
							action: AuditAction.UPDATE,
							entityType: 'CourseSheetAttendance',
							entityId: enrollment.id,
							userId,
							description: 'Cambio de porcentaje manual de asistencia en planilla',
							metadata: { commissionId, before: beforeAttendance, after: nextAttendance }
						},
						tx
					);
					savedAttendance++;
				}
			}
			return {
				saved,
				unchanged,
				...(conditionChanges.some((c) => c.condition !== undefined) ? { savedConditions } : {}),
				...(conditionChanges.some((c) => c.rawAttendance !== undefined) ? { savedAttendance } : {})
			};
		},
		{ maxWait: 5000, timeout: 20000 }
	);
}
