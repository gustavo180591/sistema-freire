import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { PrismaClient } from '@prisma/client';

const TEST_DATABASE_URL =
	'postgresql://freire_test:freire_test@127.0.0.1:55439/freire_trayectoria_test';

const isolated =
	process.env.FREIRE_E2E_ISOLATED === '1' && process.env.DATABASE_URL === TEST_DATABASE_URL;

const prisma = new PrismaClient();

const viewports = [
	{ name: 'desktop', width: 1440, height: 900 },
	{ name: 'tablet', width: 820, height: 1180 },
	{ name: 'mobile', width: 390, height: 844 }
];

type Fixture = {
	studentId: string;
	userId: string;
	subjectId: string;
	subjectName: string;
	commissionId: string;
	commissionCode: string;
	sessionToken: string;
};

test.describe('Inscripción efectiva de materias superiores', () => {
	test.skip(!isolated, 'Solo se ejecuta contra PostgreSQL temporal autorizado');

	const fixtures: Fixture[] = [];
	let careerId: string | undefined;
	let planId: string | undefined;
	let termId: string | undefined;

	test.beforeAll(async () => {
		const tag = randomUUID().slice(0, 8);

		const role = await prisma.role.upsert({
			where: { code: 'ALUMNO' },
			create: { code: 'ALUMNO', name: 'Alumno' },
			update: {}
		});

		await prisma.permission.upsert({
			where: {
				roleCode_entity: {
					roleCode: 'ALUMNO',
					entity: 'SUBJECT_ENROLLMENT'
				}
			},
			create: {
				roleCode: 'ALUMNO',
				entity: 'SUBJECT_ENROLLMENT',
				canCreate: true,
				canRead: true
			},
			update: {
				canCreate: true,
				canRead: true
			}
		});

		const career = await prisma.career.create({
			data: {
				code: `E2E-${tag}`,
				name: 'Carrera de prueba E2E'
			}
		});
		careerId = career.id;

		const plan = await prisma.studyPlan.create({
			data: {
				careerId: career.id,
				name: 'Plan de prueba',
				version: `E2E-${tag}`,
				isDefault: true
			}
		});
		planId = plan.id;

		const term = await prisma.academicTerm.create({
			data: {
				code: `E2E-TERM-${tag}`,
				name: 'Período de inscripción E2E',
				year: 2026,
				termType: 'ANUAL',
				startDate: new Date('2026-03-01T00:00:00Z'),
				endDate: new Date('2026-12-31T23:59:59Z'),
				active: true
			}
		});
		termId = term.id;

		for (const [index, viewport] of viewports.entries()) {
			const subjectName = `Materia superior ${viewport.name} ${tag}`;
			const commissionCode = `E2E-${tag}-${index}`;

			const user = await prisma.user.create({
				data: {
					email: `alumno-e2e-${tag}-${index}@example.test`,
					firstName: 'Alumno',
					lastName: viewport.name,
					passwordHash: 'cuenta-aislada-sin-login'
				}
			});

			await prisma.userRole.create({
				data: { userId: user.id, roleId: role.id }
			});

			const student = await prisma.student.create({
				data: {
					userId: user.id,
					dni: `E2E-${tag}-${index}`,
					firstName: 'Alumno',
					lastName: viewport.name,
					careerId: career.id,
					studyPlanId: plan.id,
					currentYear: 2
				}
			});

			const subject = await prisma.subject.create({
				data: {
					code: `E2E-SUB-${tag}-${index}`,
					name: subjectName,
					yearLevel: 3,
					subjectType: 'CAREER_SPECIFIC',
					trainingField: 'ESPECIFICA'
				}
			});

			await prisma.careerSubject.create({
				data: {
					careerId: career.id,
					subjectId: subject.id,
					yearLevel: 3
				}
			});

			await prisma.planSubject.create({
				data: {
					planId: plan.id,
					subjectId: subject.id,
					sortOrder: index
				}
			});

			const commission = await prisma.subjectCommission.create({
				data: {
					code: commissionCode,
					subjectId: subject.id,
					careerId: career.id,
					studyPlanId: plan.id,
					academicTermId: term.id,
					maxCapacity: 1
				}
			});

			const sessionToken = randomUUID();

			await prisma.session.create({
				data: {
					userId: user.id,
					tokenHash: sessionToken,
					activeRole: 'ALUMNO',
					expiresAt: new Date(Date.now() + 3_600_000)
				}
			});

			fixtures.push({
				studentId: student.id,
				userId: user.id,
				subjectId: subject.id,
				subjectName,
				commissionId: commission.id,
				commissionCode,
				sessionToken
			});
		}
	});

	test.afterAll(async () => {
		try {
			if (!isolated) return;

			const studentIds = fixtures.map((item) => item.studentId);
			const userIds = fixtures.map((item) => item.userId);
			const subjectIds = fixtures.map((item) => item.subjectId);

			if (userIds.length) {
				await prisma.auditLog.deleteMany({
					where: { userId: { in: userIds } }
				});
				await prisma.session.deleteMany({
					where: { userId: { in: userIds } }
				});
			}

			if (studentIds.length) {
				await prisma.studentSubjectStatus.deleteMany({
					where: { studentId: { in: studentIds } }
				});
				await prisma.subjectEnrollment.deleteMany({
					where: { studentId: { in: studentIds } }
				});
				await prisma.student.deleteMany({
					where: { id: { in: studentIds } }
				});
			}

			if (userIds.length) {
				await prisma.user.deleteMany({
					where: { id: { in: userIds } }
				});
			}

			if (subjectIds.length) {
				await prisma.subjectCommission.deleteMany({
					where: { subjectId: { in: subjectIds } }
				});
			}

			if (planId) {
				await prisma.planSubject.deleteMany({
					where: { planId }
				});
			}

			if (careerId) {
				await prisma.careerSubject.deleteMany({
					where: { careerId }
				});
			}

			if (subjectIds.length) {
				await prisma.subject.deleteMany({
					where: { id: { in: subjectIds } }
				});
			}

			if (planId) {
				await prisma.studyPlan.delete({ where: { id: planId } });
			}

			if (termId) {
				await prisma.academicTerm.delete({ where: { id: termId } });
			}

			if (careerId) {
				await prisma.career.delete({ where: { id: careerId } });
			}
		} finally {
			await prisma.$disconnect();
		}
	});

	for (const [index, viewport] of viewports.entries()) {
		test(`${viewport.name}: rechaza una comisión inválida sin reservar cupo`, async ({
			browser
		}) => {
			const fixture = fixtures[index];
			expect(fixture).toBeDefined();

			const context = await browser.newContext({
				viewport: {
					width: viewport.width,
					height: viewport.height
				}
			});

			try {
				await context.addCookies([
					{
						name: 'session',
						value: fixture.sessionToken,
						url: 'http://localhost:4173',
						httpOnly: true,
						sameSite: 'Lax'
					}
				]);

				const page = await context.newPage();

				await page.goto('http://localhost:4173/alumno/inscripciones/materias');

				const materia = page.getByRole('heading', {
					name: fixture.subjectName
				});

				await expect(materia).toBeVisible();

				await materia.locator('xpath=../..').getByRole('checkbox').check();

				await page
					.getByRole('button', {
						name: new RegExp(fixture.commissionCode)
					})
					.click();

				await page.getByRole('button', { name: 'Confirmar Inscripción' }).click();

				await expect(page.getByRole('heading', { name: 'Confirmar Inscripción' })).toBeVisible();

				// Simular manipulación del formulario por parte del cliente.
				// El backend debe rechazar el ID sin modificar la base.
				await page
					.locator('#subject-enrollment-form input[name="commissionIds"]')
					.evaluate((element) => {
						if (!(element instanceof HTMLInputElement)) {
							throw new Error('No se encontró el campo de comisión');
						}
						element.value = 'comision-inexistente';
					});

				await page.getByRole('button', { name: 'Confirmar', exact: true }).click();

				await expect(page.getByText('No se completó la inscripción')).toBeVisible();

				await expect(page.getByText(/La comisión seleccionada no corresponde/)).toBeVisible();

				const inscripciones = await prisma.subjectEnrollment.count({
					where: {
						studentId: fixture.studentId,
						subjectId: fixture.subjectId
					}
				});

				expect(inscripciones).toBe(0);

				const comision = await prisma.subjectCommission.findUniqueOrThrow({
					where: { id: fixture.commissionId }
				});

				expect(comision.currentEnrolled).toBe(0);

				const estudiante = await prisma.student.findUniqueOrThrow({
					where: { id: fixture.studentId }
				});

				expect(estudiante.currentYear).toBe(2);
			} finally {
				await context.close();
			}
		});

		test(`${viewport.name}: registra inscripción de tercero sin cambiar segundo`, async ({
			browser
		}) => {
			const fixture = fixtures[index];
			expect(fixture).toBeDefined();

			const context = await browser.newContext({
				viewport: {
					width: viewport.width,
					height: viewport.height
				}
			});

			try {
				await context.addCookies([
					{
						name: 'session',
						value: fixture.sessionToken,
						url: 'http://localhost:4173',
						httpOnly: true,
						sameSite: 'Lax'
					}
				]);

				const page = await context.newPage();

				await page.goto('http://localhost:4173/alumno/inscripciones/materias');

				await expect(page.getByRole('heading', { name: 'Inscripción a Materias' })).toBeVisible();

				await expect(page.getByRole('heading', { name: fixture.subjectName })).toBeVisible();

				await page
					.getByRole('heading', { name: fixture.subjectName })
					.locator('xpath=../..')
					.getByRole('checkbox')
					.check();

				await page
					.getByRole('button', {
						name: new RegExp(fixture.commissionCode)
					})
					.click();

				await page.getByRole('button', { name: 'Confirmar Inscripción' }).click();

				await page
					.getByRole('button', {
						name: 'Confirmar',
						exact: true
					})
					.click();

				await expect(page.getByText('Inscripción registrada')).toBeVisible();

				const enrollment = await prisma.subjectEnrollment.findFirst({
					where: {
						studentId: fixture.studentId,
						subjectId: fixture.subjectId
					}
				});

				expect(enrollment).toMatchObject({
					status: 'ACTIVE',
					commissionId: fixture.commissionId,
					studyPlanId: planId,
					academicTermId: termId
				});

				const student = await prisma.student.findUniqueOrThrow({
					where: { id: fixture.studentId }
				});

				expect(student.currentYear).toBe(2);

				const commission = await prisma.subjectCommission.findUniqueOrThrow({
					where: { id: fixture.commissionId }
				});

				expect(commission.currentEnrolled).toBe(1);

				const auditCount = await prisma.auditLog.count({
					where: {
						entityType: 'SubjectEnrollment',
						entityId: enrollment!.id
					}
				});

				expect(auditCount).toBe(1);
			} finally {
				await context.close();
			}
		});
	}
});
