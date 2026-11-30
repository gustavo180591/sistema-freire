import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	AcademicStatus,
	CorrelativeType,
	CourseStatus,
	SubjectType,
	TrainingField
} from '@prisma/client';
import { prisma } from '$lib/server/db/prisma';
import { getStudentAcademicTrajectory } from './academic-trajectory-service';
import { getCorrelativeEligibilityForSubjects } from './correlative-eligibility';
import { saveManualAcademicYearStatuses } from './academic-accreditation-service';
import { saveManualTrajectoryStates } from './manual-trajectory-state-service';

// Este test se saltea en la suite normal. Solo se habilita con un contenedor
// PostgreSQL desechable y un DATABASE_URL que coincida EXACTAMENTE.
const TEST_DATABASE_URL =
	'postgresql://freire_test:freire_test@127.0.0.1:55439/freire_trayectoria_test';
const enabled = process.env.FREIRE_PG_INTEGRATION === '1';

interface Fixture {
	studentId: string;
	userId: string;
	careerId: string;
	planId: string;
	otherPlanId: string;
	subjectIds: string[];
	firstRequiredId: string;
	secondRegularId: string;
	secondExpiredId: string;
	thirdAllowedId: string;
	thirdBlockedId: string;
	thirdExpiredId: string;
	oldYearTwoId: string;
	oldYearThreeId: string;
}

let fixture: Fixture | null = null;

function getFixture(): Fixture {
	if (!fixture) throw new Error('La base de pruebas no fue inicializada');
	return fixture;
}

describe.skipIf(!enabled)('Trayectoria académica: integración con PostgreSQL aislado', () => {
	beforeAll(async () => {
		if (process.env.DATABASE_URL !== TEST_DATABASE_URL) {
			throw new Error(
				'BLOQUEADO: la prueba solo acepta la base PostgreSQL local temporal en 127.0.0.1:55439'
			);
		}

		const tag = randomUUID().slice(0, 8);
		const user = await prisma.user.create({
			data: {
				email: `trayectoria-${tag}@example.test`,
				firstName: 'Prueba',
				lastName: 'Académica',
				passwordHash: 'sin-acceso-interactivo'
			}
		});
		const career = await prisma.career.create({
			data: { code: `TEST-${tag}`, name: 'Carrera temporal de integración' }
		});
		const plan = await prisma.studyPlan.create({
			data: {
				careerId: career.id,
				name: 'Plan actual de prueba',
				version: `ACT-${tag}`,
				isDefault: true
			}
		});
		const otherPlan = await prisma.studyPlan.create({
			data: {
				careerId: career.id,
				name: 'Plan anterior de prueba',
				version: `ANT-${tag}`
			}
		});

		async function makeSubject(suffix: string, yearLevel: number) {
			return prisma.subject.create({
				data: {
					code: `PRB-${tag}-${suffix}`,
					name: `Materia de prueba ${suffix}`,
					subjectType: SubjectType.CAREER_SPECIFIC,
					trainingField: TrainingField.ESPECIFICA,
					yearLevel
				}
			});
		}

		const [
			firstRequired,
			secondRegular,
			secondExpired,
			thirdAllowed,
			thirdBlocked,
			thirdExpired,
			oldYearTwo,
			oldYearThree
		] = await Promise.all([
			makeSubject('REQ1', 1),
			makeSubject('REG2', 2),
			makeSubject('EXP2', 2),
			makeSubject('PERM3', 3),
			makeSubject('BLOQ3', 3),
			makeSubject('VENC3', 3),
			makeSubject('ANT2', 2),
			makeSubject('ANT3', 3)
		]);

		const allSubjects = [
			firstRequired,
			secondRegular,
			secondExpired,
			thirdAllowed,
			thirdBlocked,
			thirdExpired,
			oldYearTwo,
			oldYearThree
		];

		await prisma.careerSubject.createMany({
			data: allSubjects.map((subject) => ({
				careerId: career.id,
				subjectId: subject.id,
				yearLevel: subject.yearLevel
			}))
		});
		await prisma.planSubject.createMany({
			data: allSubjects.slice(0, 6).map((subject, sortOrder) => ({
				planId: plan.id,
				subjectId: subject.id,
				sortOrder
			}))
		});
		await prisma.planSubject.createMany({
			data: [oldYearTwo, oldYearThree].map((subject, sortOrder) => ({
				planId: otherPlan.id,
				subjectId: subject.id,
				sortOrder
			}))
		});

		const student = await prisma.student.create({
			data: {
				userId: user.id,
				dni: `99${Date.now().toString().slice(-6)}${tag.slice(0, 2)}`,
				firstName: 'Alumno',
				lastName: 'Prueba',
				careerId: career.id,
				studyPlanId: plan.id,
				currentYear: 2
			}
		});

		fixture = {
			studentId: student.id,
			userId: user.id,
			careerId: career.id,
			planId: plan.id,
			otherPlanId: otherPlan.id,
			subjectIds: allSubjects.map((subject) => subject.id),
			firstRequiredId: firstRequired.id,
			secondRegularId: secondRegular.id,
			secondExpiredId: secondExpired.id,
			thirdAllowedId: thirdAllowed.id,
			thirdBlockedId: thirdBlocked.id,
			thirdExpiredId: thirdExpired.id,
			oldYearTwoId: oldYearTwo.id,
			oldYearThreeId: oldYearThree.id
		};

		await prisma.studentSubjectStatus.createMany({
			data: [
				{
					studentId: student.id,
					subjectId: secondRegular.id,
					approved: false,
					regularityStatus: 'REGULAR',
					academicStatus: AcademicStatus.REGULAR,
					courseStatus: CourseStatus.PASSED_COURSE
				},
				{
					studentId: student.id,
					subjectId: oldYearTwo.id,
					approved: true,
					regularityStatus: 'REGULAR',
					academicStatus: AcademicStatus.APROBADO
				},
				{
					studentId: student.id,
					subjectId: oldYearThree.id,
					approved: false,
					regularityStatus: 'REGULAR',
					academicStatus: AcademicStatus.REGULAR,
					courseStatus: CourseStatus.PASSED_COURSE
				}
			]
		});

		await prisma.subjectCorrelative.createMany({
			data: [
				{
					careerId: career.id,
					subjectId: thirdAllowed.id,
					requiredSubjectId: secondRegular.id,
					correlativeType: CorrelativeType.REGULAR
				},
				{
					careerId: career.id,
					subjectId: thirdAllowed.id,
					requiredSubjectId: firstRequired.id,
					correlativeType: CorrelativeType.APROBADO_APROBAR
				},
				{
					careerId: career.id,
					subjectId: thirdBlocked.id,
					requiredSubjectId: firstRequired.id,
					correlativeType: CorrelativeType.APROBADO
				},
				{
					careerId: career.id,
					subjectId: thirdExpired.id,
					requiredSubjectId: secondExpired.id,
					correlativeType: CorrelativeType.REGULAR
				}
			]
		});

		await prisma.subjectEnrollment.create({
			data: {
				studentId: student.id,
				subjectId: secondExpired.id,
				careerId: career.id,
				studyPlanId: plan.id,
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
	}, 30000);

	afterAll(async () => {
		if (!fixture || process.env.DATABASE_URL !== TEST_DATABASE_URL) {
			await prisma.$disconnect();
			return;
		}

		const data = fixture;
		await prisma.$transaction(async (tx) => {
			await tx.auditLog.deleteMany({ where: { entityId: data.studentId } });
			await tx.subjectAccreditation.deleteMany({ where: { studentId: data.studentId } });
			await tx.studentSubjectStatus.deleteMany({ where: { studentId: data.studentId } });
			await tx.courseResult.deleteMany({
				where: { subjectEnrollment: { studentId: data.studentId } }
			});
			await tx.subjectEnrollment.deleteMany({ where: { studentId: data.studentId } });
			await tx.student.delete({ where: { id: data.studentId } });
			await tx.user.delete({ where: { id: data.userId } });
			await tx.subjectCorrelative.deleteMany({
				where: { subjectId: { in: data.subjectIds } }
			});
			await tx.planSubject.deleteMany({
				where: { planId: { in: [data.planId, data.otherPlanId] } }
			});
			await tx.careerSubject.deleteMany({ where: { careerId: data.careerId } });
			await tx.studyPlan.deleteMany({ where: { id: { in: [data.planId, data.otherPlanId] } } });
			await tx.subject.deleteMany({ where: { id: { in: data.subjectIds } } });
			await tx.career.delete({ where: { id: data.careerId } });
		});
		await prisma.$disconnect();
	}, 30000);

	it('carga el plan asignado y preserva antecedentes de otros planes como solo lectura', async () => {
		const data = getFixture();
		const trajectory = await getStudentAcademicTrajectory(data.studentId);

		expect(trajectory?.studyPlan?.id).toBe(data.planId);
		expect(trajectory?.student.currentYear).toBe(2);
		expect(
			trajectory?.subjects.find((s) => s.id === data.thirdAllowedId)?.isCurrentPlanSubject
		).toBe(true);
		expect(
			trajectory?.subjects.find((s) => s.id === data.oldYearThreeId)?.isCurrentPlanSubject
		).toBe(false);
		expect(trajectory?.subjects.find((s) => s.id === data.oldYearTwoId)?.state).toBe('APPROVED');
	});

	it('rechaza una materia con correlativa aprobada pendiente sin persistir nada', async () => {
		const data = getFixture();

		await expect(
			saveManualTrajectoryStates({
				studentId: data.studentId,
				yearLevel: 3,
				userId: data.userId,
				changes: [{ subjectId: data.thirdBlockedId, status: 'TAKING' }]
			})
		).rejects.toMatchObject({ status: 409 });

		expect(
			await prisma.studentSubjectStatus.findUnique({
				where: {
					studentId_subjectId: { studentId: data.studentId, subjectId: data.thirdBlockedId }
				}
			})
		).toBeNull();
	});

	it('rechaza regularidad vencida y evita escrituras parciales en una carga mixta', async () => {
		const data = getFixture();
		const eligibility = await getCorrelativeEligibilityForSubjects(data.studentId, data.careerId, [
			data.thirdExpiredId
		]);
		expect(eligibility.get(data.thirdExpiredId)?.canEnroll).toBe(false);

		await expect(
			saveManualTrajectoryStates({
				studentId: data.studentId,
				yearLevel: 3,
				userId: data.userId,
				changes: [
					{ subjectId: data.thirdAllowedId, status: 'TAKING' },
					{ subjectId: data.thirdExpiredId, status: 'TAKING' }
				]
			})
		).rejects.toMatchObject({ status: 409 });

		expect(
			await prisma.studentSubjectStatus.findUnique({
				where: {
					studentId_subjectId: { studentId: data.studentId, subjectId: data.thirdAllowedId }
				}
			})
		).toBeNull();
	});

	it('protege antecedentes de otro plan en años inferiores y superiores', async () => {
		const data = getFixture();

		await expect(
			saveManualTrajectoryStates({
				studentId: data.studentId,
				yearLevel: 3,
				userId: data.userId,
				changes: [{ subjectId: data.oldYearThreeId, status: 'APPROVED' }]
			})
		).rejects.toMatchObject({ status: 409 });

		await expect(
			saveManualAcademicYearStatuses({
				studentId: data.studentId,
				yearLevel: 2,
				userId: data.userId,
				changes: [{ subjectId: data.oldYearTwoId, status: 'APPROVED' }]
			})
		).rejects.toMatchObject({ status: 400 });

		const prior = await prisma.studentSubjectStatus.findUnique({
			where: { studentId_subjectId: { studentId: data.studentId, subjectId: data.oldYearThreeId } }
		});
		expect(prior?.approved).toBe(false);
	});

	it('permite cursar tercero cumpliendo correlativas sin cambiar el año ni acreditar', async () => {
		const data = getFixture();
		const eligibility = await getCorrelativeEligibilityForSubjects(data.studentId, data.careerId, [
			data.thirdAllowedId
		]);
		expect(eligibility.get(data.thirdAllowedId)?.canEnroll).toBe(true);
		expect(eligibility.get(data.thirdAllowedId)?.canApprove).toBe(false);

		const saved = await saveManualTrajectoryStates({
			studentId: data.studentId,
			yearLevel: 3,
			userId: data.userId,
			changes: [{ subjectId: data.thirdAllowedId, status: 'TAKING' }]
		});
		expect(saved.updated).toBe(1);

		const status = await prisma.studentSubjectStatus.findUnique({
			where: { studentId_subjectId: { studentId: data.studentId, subjectId: data.thirdAllowedId } }
		});
		expect(status?.manualTrajectoryState).toBe('TAKING');
		expect(status?.approved).toBe(false);
		expect((await prisma.student.findUnique({ where: { id: data.studentId } }))?.currentYear).toBe(
			2
		);
		expect(
			await prisma.auditLog.count({
				where: { entityType: 'STUDENT_ACADEMIC_TRAJECTORY', entityId: data.studentId }
			})
		).toBe(1);
	});

	it('rechaza acreditar hasta aprobar la correlativa APROBADO_APROBAR', async () => {
		const data = getFixture();
		await expect(
			saveManualTrajectoryStates({
				studentId: data.studentId,
				yearLevel: 3,
				userId: data.userId,
				changes: [{ subjectId: data.thirdAllowedId, status: 'APPROVED' }]
			})
		).rejects.toMatchObject({ status: 409 });

		expect(
			await prisma.subjectAccreditation.findUnique({
				where: {
					studentId_subjectId: { studentId: data.studentId, subjectId: data.thirdAllowedId }
				}
			})
		).toBeNull();

		await prisma.studentSubjectStatus.create({
			data: {
				studentId: data.studentId,
				subjectId: data.firstRequiredId,
				approved: true,
				regularityStatus: 'REGULAR',
				academicStatus: AcademicStatus.APROBADO
			}
		});

		const saved = await saveManualTrajectoryStates({
			studentId: data.studentId,
			yearLevel: 3,
			userId: data.userId,
			changes: [{ subjectId: data.thirdAllowedId, status: 'APPROVED' }]
		});
		expect(saved.updated).toBe(1);
		expect(
			await prisma.subjectAccreditation.findUnique({
				where: {
					studentId_subjectId: { studentId: data.studentId, subjectId: data.thirdAllowedId }
				}
			})
		).toMatchObject({ type: 'UNSPECIFIED', source: 'MANUAL' });
		expect((await prisma.student.findUnique({ where: { id: data.studentId } }))?.currentYear).toBe(
			2
		);
	});
});
