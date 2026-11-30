import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CorrelativeType, CourseStatus, AcademicStatus } from '@prisma/client';
import { prisma } from '$lib/server/db/prisma';
import { getAvailableSubjects } from './plan-logic';
import { enrollStudentInSubject } from './student-subject-enrollment-service';

const TEST_DATABASE_URL =
	'postgresql://freire_test:freire_test@127.0.0.1:55439/freire_trayectoria_test';
const enabled = process.env.FREIRE_PG_INTEGRATION === '1';

interface Fixture {
	careerId: string;
	planIds: string[];
	termId: string;
	studentIds: string[];
	userIds: string[];
	subjectIds: string[];
	commissions: Record<string, string>;
	allowedId: string;
	blockedId: string;
	offPlanId: string;
	fullId: string;
	expiredId: string;
	auditRollbackId: string;
	raceId: string;
}

let fixture: Fixture | null = null;
function f() {
	if (!fixture) throw new Error('Fixture de inscripción no disponible');
	return fixture;
}
function registration(studentId: string, subjectId: string, commissionId: string, userId: string) {
	return {
		studentId,
		subjectId,
		commissionId,
		userId,
		academicTermId: f().termId
	};
}

describe.skipIf(!enabled)('Inscripción real: plan, correlativas, cupos y atomicidad', () => {
	beforeAll(async () => {
		if (process.env.DATABASE_URL !== TEST_DATABASE_URL) {
			throw new Error('BLOQUEADO: solo se permite el PostgreSQL temporal en 127.0.0.1:55439');
		}

		const tag = randomUUID().slice(0, 8);
		const [user, competitor] = await Promise.all([
			prisma.user.create({
				data: {
					email: `enrollment-${tag}@example.test`,
					firstName: 'Alumno',
					lastName: 'Principal',
					passwordHash: 'sin-acceso'
				}
			}),
			prisma.user.create({
				data: {
					email: `enrollment-comp-${tag}@example.test`,
					firstName: 'Alumno',
					lastName: 'Competidor',
					passwordHash: 'sin-acceso'
				}
			})
		]);

		const career = await prisma.career.create({
			data: { code: `ENR-${tag}`, name: 'Carrera temporal de inscripciones' }
		});
		const currentPlan = await prisma.studyPlan.create({
			data: {
				careerId: career.id,
				name: 'Plan del alumno',
				version: `CURRENT-${tag}`,
				isDefault: true
			}
		});
		const otherPlan = await prisma.studyPlan.create({
			data: {
				careerId: career.id,
				name: 'Plan histórico',
				version: `OTHER-${tag}`
			}
		});
		const term = await prisma.academicTerm.create({
			data: {
				code: `ENR-TERM-${tag}`,
				name: 'Período de prueba',
				year: 2026,
				termType: 'ANUAL',
				startDate: new Date('2026-03-01T00:00:00Z'),
				endDate: new Date('2026-12-31T23:59:59Z'),
				active: true
			}
		});

		async function subject(suffix: string, yearLevel: number) {
			return prisma.subject.create({
				data: {
					code: `ENR-${tag}-${suffix}`,
					name: `Materia de prueba ${suffix}`,
					subjectType: 'CAREER_SPECIFIC',
					trainingField: 'ESPECIFICA',
					yearLevel
				}
			});
		}

		const [
			first,
			secondRegular,
			secondExpired,
			allowed,
			blocked,
			offPlan,
			full,
			expired,
			auditRollback,
			race
		] = await Promise.all([
			subject('FIRST', 1),
			subject('REGULAR', 2),
			subject('EXPIRED2', 2),
			subject('ALLOWED3', 3),
			subject('BLOCKED3', 3),
			subject('OLD3', 3),
			subject('FULL3', 3),
			subject('EXPIRED3', 3),
			subject('ROLLBACK3', 3),
			subject('RACE3', 3)
		]);
		const allSubjects = [
			first,
			secondRegular,
			secondExpired,
			allowed,
			blocked,
			offPlan,
			full,
			expired,
			auditRollback,
			race
		];

		await prisma.careerSubject.createMany({
			data: allSubjects.map((item) => ({
				careerId: career.id,
				subjectId: item.id,
				yearLevel: item.yearLevel
			}))
		});
		await prisma.planSubject.createMany({
			data: allSubjects
				.filter((item) => item.id !== offPlan.id)
				.map((item, i) => ({
					planId: currentPlan.id,
					subjectId: item.id,
					sortOrder: i
				}))
		});
		await prisma.planSubject.create({
			data: { planId: otherPlan.id, subjectId: offPlan.id, sortOrder: 0 }
		});

		const [student, student2] = await Promise.all([
			prisma.student.create({
				data: {
					userId: user.id,
					dni: `E1-${tag}`,
					firstName: 'Alumno',
					lastName: 'Principal',
					careerId: career.id,
					studyPlanId: currentPlan.id,
					currentYear: 2
				}
			}),
			prisma.student.create({
				data: {
					userId: competitor.id,
					dni: `E2-${tag}`,
					firstName: 'Alumno',
					lastName: 'Competidor',
					careerId: career.id,
					studyPlanId: currentPlan.id,
					currentYear: 2
				}
			})
		]);

		await prisma.studentSubjectStatus.create({
			data: {
				studentId: student.id,
				subjectId: secondRegular.id,
				regularityStatus: 'REGULAR',
				courseStatus: CourseStatus.PASSED_COURSE,
				academicStatus: AcademicStatus.REGULAR
			}
		});

		await prisma.subjectCorrelative.createMany({
			data: [
				{
					careerId: career.id,
					subjectId: allowed.id,
					requiredSubjectId: secondRegular.id,
					correlativeType: CorrelativeType.REGULAR
				},
				{
					careerId: career.id,
					subjectId: allowed.id,
					requiredSubjectId: first.id,
					correlativeType: CorrelativeType.APROBADO_APROBAR
				},
				{
					careerId: career.id,
					subjectId: blocked.id,
					requiredSubjectId: first.id,
					correlativeType: CorrelativeType.APROBADO
				},
				{
					careerId: career.id,
					subjectId: expired.id,
					requiredSubjectId: secondExpired.id,
					correlativeType: CorrelativeType.REGULAR
				}
			]
		});

		const historical = await prisma.subjectEnrollment.create({
			data: {
				studentId: student.id,
				subjectId: secondExpired.id,
				careerId: career.id,
				studyPlanId: currentPlan.id,
				academicYear: 2024,
				courseResult: {
					create: {
						courseStatus: CourseStatus.PASSED_COURSE,
						academicStatus: AcademicStatus.REGULAR,
						regularityExpiresAt: new Date('2025-12-31T23:59:59Z')
					}
				}
			}
		});
		void historical;

		const commissions: Record<string, string> = {};
		for (const item of [allowed, blocked, offPlan, full, expired, auditRollback, race]) {
			const c = await prisma.subjectCommission.create({
				data: {
					code: `ENR-${tag}-C-${item.code.split('-').at(-1)}`,
					subjectId: item.id,
					careerId: career.id,
					studyPlanId: item.id === offPlan.id ? otherPlan.id : currentPlan.id,
					academicTermId: term.id,
					maxCapacity: item.id === full.id ? 0 : 1
				}
			});
			commissions[item.id] = c.id;
		}

		fixture = {
			careerId: career.id,
			planIds: [currentPlan.id, otherPlan.id],
			termId: term.id,
			studentIds: [student.id, student2.id],
			userIds: [user.id, competitor.id],
			subjectIds: allSubjects.map((item) => item.id),
			commissions,
			allowedId: allowed.id,
			blockedId: blocked.id,
			offPlanId: offPlan.id,
			fullId: full.id,
			expiredId: expired.id,
			auditRollbackId: auditRollback.id,
			raceId: race.id
		};
	}, 30000);

	afterAll(async () => {
		if (!fixture || process.env.DATABASE_URL !== TEST_DATABASE_URL) {
			await prisma.$disconnect();
			return;
		}

		const data = f();
		await prisma.$transaction(async (tx) => {
			await tx.auditLog.deleteMany({ where: { userId: { in: data.userIds } } });
			await tx.subjectAccreditation.deleteMany({
				where: { studentId: { in: data.studentIds } }
			});
			await tx.studentSubjectStatus.deleteMany({
				where: { studentId: { in: data.studentIds } }
			});
			await tx.courseResult.deleteMany({
				where: { subjectEnrollment: { studentId: { in: data.studentIds } } }
			});
			await tx.subjectEnrollment.deleteMany({
				where: { studentId: { in: data.studentIds } }
			});
			await tx.student.deleteMany({ where: { id: { in: data.studentIds } } });
			await tx.user.deleteMany({ where: { id: { in: data.userIds } } });
			await tx.subjectCorrelative.deleteMany({
				where: { subjectId: { in: data.subjectIds } }
			});
			await tx.planSubject.deleteMany({
				where: { planId: { in: data.planIds } }
			});
			await tx.subjectCommission.deleteMany({
				where: { subjectId: { in: data.subjectIds } }
			});
			await tx.careerSubject.deleteMany({ where: { careerId: data.careerId } });
			await tx.studyPlan.deleteMany({ where: { id: { in: data.planIds } } });
			await tx.subject.deleteMany({ where: { id: { in: data.subjectIds } } });
			await tx.academicTerm.delete({ where: { id: data.termId } });
			await tx.career.delete({ where: { id: data.careerId } });
		});
		await prisma.$disconnect();
	}, 30000);

	it('solo ofrece materias del plan asignado cuyas correlativas permiten cursar', async () => {
		const d = f();
		const result = await getAvailableSubjects(d.studentIds[0], d.careerId);
		const ids = result.map((item) => item.subject.id);
		expect(ids).toContain(d.allowedId);
		expect(ids).not.toContain(d.blockedId);
		expect(ids).not.toContain(d.offPlanId);
		expect(ids).not.toContain(d.expiredId);
	});

	it('rechaza correlativas pendientes y materias fuera de plan sin ocupar cupos', async () => {
		const d = f();
		for (const subjectId of [d.blockedId, d.offPlanId, d.expiredId]) {
			await expect(
				enrollStudentInSubject(
					registration(d.studentIds[0], subjectId, d.commissions[subjectId], d.userIds[0])
				)
			).rejects.toMatchObject({ status: 409 });
			expect(
				await prisma.subjectEnrollment.count({
					where: { studentId: d.studentIds[0], subjectId }
				})
			).toBe(0);
			expect(
				(
					await prisma.subjectCommission.findUnique({
						where: { id: d.commissions[subjectId] }
					})
				)?.currentEnrolled
			).toBe(0);
		}
	});

	it('rechaza comisión sin cupos y comisión de otra materia', async () => {
		const d = f();
		await expect(
			enrollStudentInSubject(
				registration(d.studentIds[0], d.fullId, d.commissions[d.fullId], d.userIds[0])
			)
		).rejects.toMatchObject({ status: 409 });
		await expect(
			enrollStudentInSubject(
				registration(d.studentIds[0], d.allowedId, d.commissions[d.blockedId], d.userIds[0])
			)
		).rejects.toMatchObject({ status: 409 });

		expect(
			await prisma.subjectEnrollment.count({
				where: { studentId: d.studentIds[0], subjectId: d.allowedId }
			})
		).toBe(0);
	});

	it('revierte cupo, inscripción y estado si falla la auditoría', async () => {
		const d = f();
		await expect(
			enrollStudentInSubject(
				registration(
					d.studentIds[0],
					d.auditRollbackId,
					d.commissions[d.auditRollbackId],
					randomUUID()
				)
			)
		).rejects.toThrow();

		expect(
			await prisma.subjectEnrollment.count({
				where: { studentId: d.studentIds[0], subjectId: d.auditRollbackId }
			})
		).toBe(0);
		expect(
			await prisma.studentSubjectStatus.findUnique({
				where: {
					studentId_subjectId: {
						studentId: d.studentIds[0],
						subjectId: d.auditRollbackId
					}
				}
			})
		).toBeNull();
		expect(
			(
				await prisma.subjectCommission.findUnique({
					where: { id: d.commissions[d.auditRollbackId] }
				})
			)?.currentEnrolled
		).toBe(0);
	});

	it('inscribe tercero de forma real sin modificar año, y bloquea el duplicado', async () => {
		const d = f();
		const input = registration(
			d.studentIds[0],
			d.allowedId,
			d.commissions[d.allowedId],
			d.userIds[0]
		);

		const result = await enrollStudentInSubject(input);
		const enrollment = await prisma.subjectEnrollment.findUnique({
			where: { id: result.enrollmentId }
		});

		expect(enrollment).toMatchObject({
			studentId: d.studentIds[0],
			subjectId: d.allowedId,
			studyPlanId: d.planIds[0],
			academicTermId: d.termId,
			commissionId: d.commissions[d.allowedId],
			status: 'ACTIVE'
		});
		expect(
			(
				await prisma.student.findUnique({
					where: { id: d.studentIds[0] }
				})
			)?.currentYear
		).toBe(2);
		expect(
			(
				await prisma.studentSubjectStatus.findUnique({
					where: {
						studentId_subjectId: { studentId: d.studentIds[0], subjectId: d.allowedId }
					}
				})
			)?.approved
		).toBe(false);
		expect(
			(
				await prisma.subjectCommission.findUnique({
					where: { id: d.commissions[d.allowedId] }
				})
			)?.currentEnrolled
		).toBe(1);
		expect(
			await prisma.auditLog.count({
				where: { entityType: 'SubjectEnrollment', entityId: result.enrollmentId }
			})
		).toBe(1);

		await expect(enrollStudentInSubject(input)).rejects.toMatchObject({ status: 409 });
		expect(
			await prisma.subjectEnrollment.count({
				where: { studentId: d.studentIds[0], subjectId: d.allowedId }
			})
		).toBe(1);
		expect(
			(
				await prisma.subjectCommission.findUnique({
					where: { id: d.commissions[d.allowedId] }
				})
			)?.currentEnrolled
		).toBe(1);
	});

	it('dos alumnos que compiten por un último cupo nunca generan sobrecupo', async () => {
		const d = f();
		const requests = [
			registration(d.studentIds[0], d.raceId, d.commissions[d.raceId], d.userIds[0]),
			registration(d.studentIds[1], d.raceId, d.commissions[d.raceId], d.userIds[1])
		];
		const outcomes = await Promise.allSettled(requests.map(enrollStudentInSubject));
		expect(outcomes.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
		expect(
			(
				await prisma.subjectCommission.findUnique({
					where: { id: d.commissions[d.raceId] }
				})
			)?.currentEnrolled
		).toBe(1);
		expect(
			await prisma.subjectEnrollment.count({
				where: { subjectId: d.raceId }
			})
		).toBe(1);
	}, 15000);
});
