import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '$lib/server/db/prisma';
import { changeCourseSheetRoster, loadCourseSheetRoster } from './course-sheet-roster-service';
import { loadPreceptorCourseSheet } from './course-grade-sheet-service';
import { saveManualTrajectoryStates } from './manual-trajectory-state-service';

const TEST_URL = 'postgresql://freire_test:freire_test@127.0.0.1:55441/freire_planillas_test';
const enabled = process.env.FREIRE_ROSTER_INTEGRATION === '1';
function guard() {
	if (!enabled || process.env.DATABASE_URL !== TEST_URL)
		throw new Error('Solo base aislada autorizada');
}
async function fixture() {
	guard();
	const db = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_database() AS name`;
	if (db[0]?.name !== 'freire_planillas_test') throw new Error('Base no autorizada');
	const tag = randomUUID().slice(0, 12);
	return prisma.$transaction(async (tx) => {
		const location = await tx.location.create({
			data: { code: `ROST-${tag}`, name: `Sede ficticia ${tag}` }
		});
		const other = await tx.location.create({
			data: { code: `ROST-O-${tag}`, name: `Sede externa ficticia ${tag}` }
		});
		const career = await tx.career.create({
			data: { code: `ROST-${tag}`, name: 'Carrera ficticia', durationYears: 4 }
		});
		const plan = await tx.studyPlan.create({
			data: { careerId: career.id, name: 'Plan ficticio', version: tag, durationYears: 4 }
		});
		const subject = await tx.subject.create({
			data: {
				code: `ROST-${tag}`,
				name: 'Materia ficticia',
				yearLevel: 2,
				subjectType: 'CAREER_SPECIFIC',
				trainingField: 'ESPECIFICA'
			}
		});
		await tx.planSubject.create({ data: { planId: plan.id, subjectId: subject.id, sortOrder: 1 } });
		const prerequisite = await tx.subject.create({
			data: {
				code: `ROST-P-${tag}`,
				name: 'Correlativa ficticia',
				yearLevel: 1,
				subjectType: 'CAREER_SPECIFIC',
				trainingField: 'ESPECIFICA'
			}
		});
		const term = await tx.academicTerm.create({
			data: {
				code: `ROST-${tag}`,
				name: 'Ciclo ficticio',
				year: 2026,
				termType: 'ANUAL',
				startDate: new Date('2026-03-01T00:00:00Z'),
				endDate: new Date('2026-12-31T23:59:59Z'),
				active: true
			}
		});
		const actor = await tx.user.create({
			data: {
				email: `roster-actor-${tag}@example.test`,
				firstName: 'Actor',
				lastName: 'Ficticio',
				passwordHash: 'sin-login'
			}
		});
		const users = [];
		const students = [];
		for (const [index, year, loc] of [
			[0, 2, location.id],
			[1, 4, location.id],
			[2, 1, other.id],
			[3, 1, location.id]
		] as const) {
			const user = await tx.user.create({
				data: {
					email: `roster-${index}-${tag}@example.test`,
					firstName: `Alumno ${index}`,
					lastName: 'Ficticio',
					passwordHash: 'sin-login'
				}
			});
			users.push(user);
			students.push(
				await tx.student.create({
					data: {
						userId: user.id,
						dni: `ROST-${index}-${tag}`,
						firstName: `Alumno ${index}`,
						lastName: 'Ficticio',
						careerId: career.id,
						locationId: loc,
						studyPlanId: plan.id,
						currentYear: year
					}
				})
			);
		}
		const commission = await tx.subjectCommission.create({
			data: {
				code: `ROST-${tag}`,
				subjectId: subject.id,
				careerId: career.id,
				studyPlanId: plan.id,
				locationId: location.id,
				academicTermId: term.id,
				maxCapacity: 3,
				currentEnrolled: 1,
				active: true
			}
		});
		const enrollment = await tx.subjectEnrollment.create({
			data: {
				studentId: students[0].id,
				subjectId: subject.id,
				careerId: career.id,
				studyPlanId: plan.id,
				commissionId: commission.id,
				academicTermId: term.id,
				academicYear: 2026,
				status: 'ACTIVE'
			}
		});
		return {
			location,
			other,
			career,
			plan,
			subject,
			prerequisite,
			term,
			actor,
			users,
			students,
			commission,
			enrollment
		};
	});
}
let d: Awaited<ReturnType<typeof fixture>> | undefined;
function f() {
	if (!d) throw new Error('Fixture no disponible');
	return d;
}
function scope() {
	return { commissionId: f().commission.id, allowedLocationIds: [f().location.id] };
}
function change(
	operation: 'add' | 'remove' | 'restore',
	studentId: string,
	expectedUpdatedAt: string | null = null
) {
	guard();
	return changeCourseSheetRoster({
		...scope(),
		userId: f().actor.id,
		operation,
		changes: [{ studentId, expectedUpdatedAt }],
		reason: operation === 'remove' ? 'No cursará esta materia' : ''
	});
}
async function count() {
	return (await prisma.subjectCommission.findUniqueOrThrow({ where: { id: f().commission.id } }))
		.currentEnrolled;
}

describe.skipIf(!enabled)('Gestión de alumnos de planilla: PostgreSQL aislado', () => {
	beforeEach(async () => {
		d = await fixture();
	}, 30000);
	afterEach(async () => {
		if (!d) return;
		guard();
		const a = d;
		const ids = a.students.map((s) => s.id);
		await prisma.$transaction(async (tx) => {
			await tx.auditLog.deleteMany({ where: { userId: a.actor.id } });
			await tx.courseSheetCell.deleteMany({
				where: { subjectEnrollment: { studentId: { in: ids } } }
			});
			await tx.grade.deleteMany({ where: { studentId: { in: ids } } });
			await tx.subjectAccreditation.deleteMany({ where: { studentId: { in: ids } } });
			await tx.courseResult.deleteMany({
				where: { subjectEnrollment: { studentId: { in: ids } } }
			});
			await tx.studentSubjectStatus.deleteMany({ where: { studentId: { in: ids } } });
			await tx.subjectEnrollment.deleteMany({ where: { studentId: { in: ids } } });
			await tx.student.deleteMany({ where: { id: { in: ids } } });
			await tx.subjectCommission.deleteMany({ where: { careerId: a.career.id } });
			await tx.subjectCorrelative.deleteMany({ where: { careerId: a.career.id } });
			await tx.planSubject.deleteMany({ where: { planId: a.plan.id } });
			await tx.studyPlan.delete({ where: { id: a.plan.id } });
			await tx.subject.deleteMany({ where: { id: { in: [a.subject.id, a.prerequisite.id] } } });
			await tx.academicTerm.delete({ where: { id: a.term.id } });
			await tx.career.delete({ where: { id: a.career.id } });
			await tx.user.deleteMany({
				where: { id: { in: [a.actor.id, ...a.users.map((u) => u.id)] } }
			});
			await tx.location.deleteMany({ where: { id: { in: [a.location.id, a.other.id] } } });
		});
		d = undefined;
	}, 30000);
	afterAll(async () => {
		await prisma.$disconnect();
	});

	it('lista candidatos de otros años sin exponer otra sede', async () => {
		const result = await loadCourseSheetRoster(scope());
		expect(result.occupied).toBe(1);
		expect(result.capacityConsistent).toBe(true);
		expect(result.rows.map((r) => r.id)).not.toContain(f().students[2].id);
		expect(result.rows.find((r) => r.id === f().students[1].id)).toMatchObject({
			currentYear: 4,
			operation: 'add',
			eligible: true
		});
		expect((await loadCourseSheetRoster({ ...scope(), year: 4 })).rows).toHaveLength(1);
	});
	it('inscribe a un alumno de cuarto en segundo sin cambiar su año administrativo', async () => {
		const s = f().students[1];
		await expect(change('add', s.id)).resolves.toEqual({ changed: 1, occupied: 2 });
		const enrolled = await prisma.subjectEnrollment.findFirstOrThrow({
			where: { studentId: s.id }
		});
		expect(enrolled).toMatchObject({
			commissionId: f().commission.id,
			academicTermId: f().term.id,
			status: 'ACTIVE'
		});
		expect((await prisma.student.findUniqueOrThrow({ where: { id: s.id } })).currentYear).toBe(4);
		expect(
			(await loadPreceptorCourseSheet(scope().allowedLocationIds, scope().commissionId)).sheet?.rows
		).toHaveLength(2);
		await expect(change('add', s.id)).rejects.toMatchObject({ status: 409 });
		expect(await count()).toBe(2);
	});
	it('quita y reincorpora la misma inscripción conservando notas auxiliares y auditoría', async () => {
		const a = f();
		const cell = await prisma.courseSheetCell.create({
			data: {
				subjectEnrollmentId: a.enrollment.id,
				slot: 'partial1',
				status: 'PRESENT',
				value: 8,
				createdByUserId: a.actor.id
			}
		});
		await expect(
			change('remove', a.students[0].id, a.enrollment.updatedAt.toISOString())
		).resolves.toEqual({ changed: 1, occupied: 0 });
		const removed = await prisma.subjectEnrollment.findUniqueOrThrow({
			where: { id: a.enrollment.id }
		});
		expect(removed).toMatchObject({
			status: 'CANCELLED',
			cancellationReason: 'No cursará esta materia'
		});
		expect(
			(await loadPreceptorCourseSheet(scope().allowedLocationIds, scope().commissionId)).sheet?.rows
		).toHaveLength(0);
		await expect(
			change('remove', a.students[0].id, a.enrollment.updatedAt.toISOString())
		).rejects.toMatchObject({ status: 409 });
		await expect(
			change('restore', a.students[0].id, removed.updatedAt.toISOString())
		).resolves.toEqual({ changed: 1, occupied: 1 });
		expect(await prisma.subjectEnrollment.count({ where: { studentId: a.students[0].id } })).toBe(
			1
		);
		expect(
			await prisma.subjectEnrollment.findUniqueOrThrow({ where: { id: a.enrollment.id } })
		).toMatchObject({ status: 'ACTIVE', cancellationReason: null });
		expect(await prisma.courseSheetCell.findUniqueOrThrow({ where: { id: cell.id } })).toEqual(
			cell
		);
		expect(
			await prisma.auditLog.count({ where: { entityId: a.enrollment.id, userId: a.actor.id } })
		).toBe(2);
	});
	it('rechaza alumnos y comisiones de otra sede sin cambios en cupos', async () => {
		await expect(change('add', f().students[2].id)).rejects.toMatchObject({ status: 403 });
		await expect(
			loadCourseSheetRoster({ ...scope(), allowedLocationIds: [f().other.id] })
		).rejects.toMatchObject({ status: 403 });
		expect(await count()).toBe(1);
	});
	it('revierte todo el lote si un alumno posterior no está autorizado', async () => {
		const a = f();
		await expect(
			changeCourseSheetRoster({
				...scope(),
				userId: a.actor.id,
				operation: 'add',
				changes: [a.students[1], a.students[2]].map((s) => ({
					studentId: s.id,
					expectedUpdatedAt: null
				}))
			})
		).rejects.toMatchObject({ status: 403 });
		expect(await count()).toBe(1);
		expect(await prisma.subjectEnrollment.count({ where: { studentId: a.students[1].id } })).toBe(
			0
		);
		expect(await prisma.auditLog.count({ where: { userId: a.actor.id } })).toBe(0);
	});
	it('bloquea la baja de un resultado confirmado', async () => {
		const a = f();
		await prisma.courseResult.create({
			data: {
				subjectEnrollmentId: a.enrollment.id,
				confirmedAt: new Date(),
				confirmedByUserId: a.actor.id
			}
		});
		await expect(
			change('remove', a.students[0].id, a.enrollment.updatedAt.toISOString())
		).rejects.toMatchObject({ status: 409 });
		expect(await count()).toBe(1);
	});
	it('bloquea sobrecupos y dos altas simultáneas para la última vacante', async () => {
		const a = f();
		await prisma.subjectCommission.update({
			where: { id: a.commission.id },
			data: { maxCapacity: 2 }
		});
		const results = await Promise.allSettled([
			change('add', a.students[1].id),
			change('add', a.students[3].id)
		]);
		expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
		expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
		expect(await count()).toBe(2);
		expect(
			await prisma.subjectEnrollment.count({
				where: { commissionId: a.commission.id, status: 'ACTIVE' }
			})
		).toBe(2);
	}, 30000);
	it('rechaza correlativas pendientes y permite cursar cuando están acreditadas', async () => {
		const a = f();
		const s = a.students[1];
		await prisma.subjectCorrelative.create({
			data: {
				subjectId: a.subject.id,
				requiredSubjectId: a.prerequisite.id,
				careerId: a.career.id,
				correlativeType: 'APROBADO'
			}
		});
		expect((await loadCourseSheetRoster(scope())).rows.find((r) => r.id === s.id)).toMatchObject({
			eligible: false,
			reason: expect.stringContaining('Correlatividades pendientes')
		});
		await expect(change('add', s.id)).rejects.toMatchObject({ status: 409 });
		expect(await count()).toBe(1);
		await prisma.subjectAccreditation.create({
			data: {
				studentId: s.id,
				subjectId: a.prerequisite.id,
				type: 'UNSPECIFIED',
				source: 'MANUAL',
				createdByUserId: a.actor.id
			}
		});
		await expect(change('add', s.id)).resolves.toEqual({ changed: 1, occupied: 2 });
	});

	it.each(['APPROVED', 'PROMOTED'] as const)(
		'permite agregar desde carga rápida: %s sin alterar la trayectoria',
		async (state) => {
			const a = f();
			const student = a.students[1];

			await saveManualTrajectoryStates({
				studentId: student.id,
				yearLevel: a.subject.yearLevel,
				userId: a.actor.id,
				changes: [{ subjectId: a.subject.id, status: state }]
			});

			const where = {
				studentId_subjectId: {
					studentId: student.id,
					subjectId: a.subject.id
				}
			};

			const accreditation = await prisma.subjectAccreditation.findUniqueOrThrow({ where });

			const status = await prisma.studentSubjectStatus.findUniqueOrThrow({ where });

			expect(status.manualTrajectoryState).toBe(state);
			expect(status.approved).toBe(true);

			const roster = await loadCourseSheetRoster({
				...scope(),
				operation: 'add'
			});

			expect(roster.rows.find((row) => row.id === student.id)).toMatchObject({
				eligible: true,
				reason: null
			});

			await expect(change('add', student.id)).resolves.toEqual({ changed: 1, occupied: 2 });

			expect(await prisma.subjectAccreditation.findUniqueOrThrow({ where })).toEqual(accreditation);

			expect(await prisma.studentSubjectStatus.findUniqueOrThrow({ where })).toEqual(status);

			const sheet = await loadPreceptorCourseSheet(
				scope().allowedLocationIds,
				scope().commissionId
			);

			expect(sheet.sheet?.rows).toHaveLength(2);

			const enrollment = await prisma.subjectEnrollment.findFirstOrThrow({
				where: { studentId: student.id, commissionId: a.commission.id }
			});

			await expect(
				change('remove', student.id, enrollment.updatedAt.toISOString())
			).resolves.toEqual({ changed: 1, occupied: 1 });

			const removed = await prisma.subjectEnrollment.findUniqueOrThrow({
				where: { id: enrollment.id }
			});

			await expect(change('restore', student.id, removed.updatedAt.toISOString())).resolves.toEqual(
				{ changed: 1, occupied: 2 }
			);

			expect(await prisma.subjectAccreditation.findUniqueOrThrow({ where })).toEqual(accreditation);
			expect(await prisma.studentSubjectStatus.findUniqueOrThrow({ where })).toEqual(status);

			await expect(change('add', student.id)).rejects.toMatchObject({ status: 409 });

			expect(await count()).toBe(2);
		}
	);

	it('mantiene el bloqueo cuando existe un resultado oficial anterior', async () => {
		const a = f();
		const student = a.students[1];

		await saveManualTrajectoryStates({
			studentId: student.id,
			yearLevel: a.subject.yearLevel,
			userId: a.actor.id,
			changes: [{ subjectId: a.subject.id, status: 'PROMOTED' }]
		});

		await prisma.subjectEnrollment.create({
			data: {
				studentId: student.id,
				subjectId: a.subject.id,
				careerId: a.career.id,
				studyPlanId: a.plan.id,
				academicYear: 2025,
				status: 'ACTIVE',
				courseResult: {
					create: {
						approved: true,
						confirmedAt: new Date(),
						confirmedByUserId: a.actor.id
					}
				}
			}
		});

		await expect(change('add', student.id)).rejects.toMatchObject({ status: 409 });

		expect(await count()).toBe(1);
	});

	it('no inscribe dos veces una materia ya acreditada', async () => {
		const a = f();
		const s = a.students[1];
		await prisma.subjectAccreditation.create({
			data: {
				studentId: s.id,
				subjectId: a.subject.id,
				type: 'UNSPECIFIED',
				source: 'MANUAL',
				createdByUserId: a.actor.id
			}
		});
		await expect(change('add', s.id)).rejects.toMatchObject({ status: 409 });
		expect(await count()).toBe(1);
	});
	it('no altera cupos cuando el contador existente es inconsistente', async () => {
		const a = f();
		await prisma.subjectCommission.update({
			where: { id: a.commission.id },
			data: { currentEnrolled: 0 }
		});
		await expect(change('add', a.students[1].id)).rejects.toMatchObject({ status: 409 });
		expect(await count()).toBe(0);
	});
});
