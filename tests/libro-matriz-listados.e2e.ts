import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { PrismaClient } from '@prisma/client';

const TEST_URL = 'postgresql://freire_test:freire_test@127.0.0.1:55441/freire_planillas_test';
const enabled = process.env.FREIRE_MATRIX_LIST_E2E === '1' && process.env.DATABASE_URL === TEST_URL;
const origin = 'http://localhost:4173';
const prisma = new PrismaClient();

async function createFixture() {
	if (!enabled || process.env.DATABASE_URL !== TEST_URL) throw new Error('Base no aislada');
	const db = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_database() AS name`;
	if (db[0]?.name !== 'freire_planillas_test') throw new Error('Base incorrecta');
	const tag = randomUUID().slice(0, 12);
	return prisma.$transaction(async (tx) => {
		const role = await tx.role.upsert({
			where: { code: 'SECRETARIA' },
			create: { code: 'SECRETARIA', name: 'Secretaría prueba' },
			update: {}
		});
		await tx.permission.upsert({
			where: { roleCode_entity: { roleCode: 'SECRETARIA', entity: 'STUDENT' } },
			create: {
				roleCode: 'SECRETARIA',
				entity: 'STUDENT',
				canRead: true,
				canUpdate: true,
				canCreate: false,
				canDelete: false
			},
			update: { canRead: true, canUpdate: true }
		});
		const location = await tx.location.create({
			data: { code: `MAT-${tag}`, name: `Sede prueba ${tag}` }
		});
		const otherLocation = await tx.location.create({
			data: { code: `MAT-O-${tag}`, name: `Otra sede prueba ${tag}` }
		});
		const career = await tx.career.create({
			data: { code: `MAT-${tag}`, name: `Carrera listado ${tag}`, durationYears: 2 }
		});
		await tx.careerLocation.create({ data: { careerId: career.id, locationId: location.id } });
		await tx.careerLocation.create({ data: { careerId: career.id, locationId: otherLocation.id } });
		const onlyOtherCareer = await tx.career.create({
			data: { code: `ONLY-O-${tag}`, name: `Solo otra sede ${tag}`, durationYears: 2 }
		});
		await tx.careerLocation.create({
			data: { careerId: onlyOtherCareer.id, locationId: otherLocation.id }
		});
		const plan = await tx.studyPlan.create({
			data: { careerId: career.id, name: 'Plan de prueba', version: tag, durationYears: 2 }
		});
		const subjects = [];
		for (let i = 0; i < 4; i++) {
			const subject = await tx.subject.create({
				data: {
					code: `MAT-${tag}-${i}`,
					name: `Materia prueba ${i + 1}`,
					yearLevel: i === 3 ? 2 : 1,
					subjectType: 'CAREER_SPECIFIC',
					trainingField: 'ESPECIFICA'
				}
			});
			await tx.planSubject.create({
				data: { planId: plan.id, subjectId: subject.id, sortOrder: i + 1 }
			});
			subjects.push(subject);
		}
		const actor = await tx.user.create({
			data: {
				email: `matrix-actor-${tag}@example.test`,
				firstName: 'Secretaría',
				lastName: 'Prueba',
				passwordHash: 'sin-login'
			}
		});
		await tx.userRole.create({ data: { userId: actor.id, roleId: role.id } });
		await tx.userLocationPermission.create({ data: { userId: actor.id, locationId: location.id } });
		const token = randomUUID();
		await tx.session.create({
			data: {
				userId: actor.id,
				tokenHash: token,
				activeRole: 'SECRETARIA',
				expiresAt: new Date(Date.now() + 3600000)
			}
		});
		const user = await tx.user.create({
			data: {
				email: `matrix-student-${tag}@example.test`,
				firstName: 'Alumno',
				lastName: 'Prueba',
				passwordHash: 'sin-login'
			}
		});
		const otherUser = await tx.user.create({
			data: {
				email: `matrix-other-${tag}@example.test`,
				firstName: 'Otro',
				lastName: 'Prueba',
				passwordHash: 'sin-login'
			}
		});
		const student = await tx.student.create({
			data: {
				userId: user.id,
				dni: `MAT-${tag}`,
				firstName: 'Alumno',
				lastName: 'Prueba',
				careerId: career.id,
				locationId: location.id,
				studyPlanId: plan.id
			}
		});
		const otherStudent = await tx.student.create({
			data: {
				userId: otherUser.id,
				dni: `MAT-O-${tag}`,
				firstName: 'Otro',
				lastName: 'Prueba',
				careerId: career.id,
				locationId: otherLocation.id,
				studyPlanId: plan.id
			}
		});
		const accreditation = await tx.subjectAccreditation.create({
			data: {
				studentId: student.id,
				subjectId: subjects[0].id,
				type: 'UNSPECIFIED',
				source: 'MANUAL',
				grade: 7.25,
				folio: '42',
				accreditedAt: new Date('2026-11-23T00:00:00Z'),
				establishment: 'ISFD "Paulo Freire" 1117',
				createdByUserId: actor.id
			}
		});
		return {
			actor,
			user,
			otherUser,
			student,
			otherStudent,
			location,
			otherLocation,
			onlyOtherCareer,
			career,
			plan,
			subjects,
			accreditation,
			token
		};
	});
}

test.describe('Libro Matriz: carreras y listados por año', () => {
	test.skip(!enabled, 'Solo PostgreSQL aislado autorizado');
	let fixture: Awaited<ReturnType<typeof createFixture>> | undefined;
	test.beforeEach(async () => {
		fixture = await createFixture();
	});
	test.afterEach(async () => {
		if (!fixture || !enabled || process.env.DATABASE_URL !== TEST_URL) return;
		const d = fixture;
		await prisma.$transaction(async (tx) => {
			await tx.auditLog.deleteMany({ where: { userId: d.actor.id } });
			await tx.session.deleteMany({ where: { userId: d.actor.id } });
			await tx.matrixBookYearOrder.deleteMany({
				where: { studentId: { in: [d.student.id, d.otherStudent.id] } }
			});
			await tx.subjectAccreditation.deleteMany({ where: { studentId: d.student.id } });
			await tx.student.deleteMany({ where: { id: { in: [d.student.id, d.otherStudent.id] } } });
			await tx.planSubject.deleteMany({ where: { planId: d.plan.id } });
			await tx.studyPlan.delete({ where: { id: d.plan.id } });
			await tx.subject.deleteMany({ where: { id: { in: d.subjects.map((s) => s.id) } } });
			await tx.career.delete({ where: { id: d.career.id } });
			await tx.career.delete({ where: { id: d.onlyOtherCareer.id } });
			await tx.user.deleteMany({ where: { id: { in: [d.actor.id, d.user.id, d.otherUser.id] } } });
			await tx.location.deleteMany({ where: { id: { in: [d.location.id, d.otherLocation.id] } } });
		});
		fixture = undefined;
	});
	test.afterAll(async () => {
		await prisma.$disconnect();
	});

	for (const viewport of [
		{ name: 'desktop', width: 1440, height: 900 },
		{ name: 'tablet', width: 820, height: 1180 },
		{ name: 'mobile', width: 390, height: 844 }
	]) {
		test(`${viewport.name}: agrupa por carrera y año, agrega y quita sin alterar acreditaciones`, async ({
			browser
		}, testInfo) => {
			const d = fixture!;
			const context = await browser.newContext({
				viewport: { width: viewport.width, height: viewport.height }
			});
			try {
				await context.addCookies([
					{ name: 'session', value: d.token, url: origin, httpOnly: true, sameSite: 'Lax' }
				]);
				const page = await context.newPage();
				const url = `${origin}/preceptor/libro-matriz`;
				await page.goto(url);
				const card = page.getByTestId(`matrix-career-${d.career.id}`);
				const row = page.getByTestId(`matrix-student-${d.student.id}`);
				const otherRow = page.getByTestId(`matrix-student-${d.otherStudent.id}`);
				await expect(card).toBeVisible();
				await expect(page.getByTestId(`matrix-career-${d.onlyOtherCareer.id}`)).toHaveCount(0);
				await expect(row).toHaveCount(0);
				await card.click();
				await expect(row).toBeVisible();
				await expect(otherRow).toHaveCount(0);
				await expect(page.getByTestId('matrix-year-3')).toHaveCount(0);
				await expect(row.getByTestId('matrix-memberships')).toHaveText('1° año');
				await row.getByText('Anotar / quitar año', { exact: true }).click();
				await row.getByLabel('Anotar en otro año').selectOption('2');
				await row.getByRole('button', { name: 'Anotar', exact: true }).click();
				await expect(page.getByRole('status')).toContainText('Alumno anotado');
				await expect(row.getByTestId('matrix-memberships')).toHaveText('1° año · 2° año');
				await page.getByTestId('matrix-year-2').click();

				await expect.poll(() => new URL(page.url()).searchParams.get('year')).toBe('2');

				await expect(page.getByTestId('matrix-year-2')).toHaveAttribute('aria-current', 'page');
				await expect(row).toBeVisible();
				await page.reload();
				await expect(row).toBeVisible();
				await expect.poll(() => new URL(page.url()).searchParams.get('year')).toBe('2');

				await expect(page.getByTestId('matrix-year-2')).toHaveAttribute('aria-current', 'page');

				const openMatrix = row.getByRole('link', {
					name: 'Abrir Libro Matriz'
				});

				await expect(openMatrix).toHaveAttribute('href', /[?&]year=2(?:&|$)/);

				await openMatrix.click();

				await expect.poll(() => new URL(page.url()).searchParams.get('year')).toBe('2');
				await expect(
					page.getByRole('button', { name: 'Ordenar materias', exact: true }).first()
				).toBeVisible();
				const backToMatrix = page.getByRole('link', {
					name: /Volver al Libro Matriz/
				});

				await expect(backToMatrix).toHaveAttribute('href', /[?&]year=2(?:&|$)/);

				await backToMatrix.click();

				await expect.poll(() => new URL(page.url()).searchParams.get('year')).toBe('2');

				await expect.poll(() => new URL(page.url()).searchParams.get('careerId')).toBe(d.career.id);
				await expect(page.getByTestId('matrix-year-2')).toHaveAttribute('aria-current', 'page');
				await row.getByText('Anotar / quitar año', { exact: true }).click();
				await row.getByLabel('Confirmo quitar al alumno de este listado.').check();
				await row.getByRole('button', { name: 'Quitar de 2° año', exact: true }).click();
				await expect(page.getByRole('status')).toContainText('Alumno quitado');
				await expect(row).toHaveCount(0);
				await page.getByTestId('matrix-year-1').click();

				await expect.poll(() => new URL(page.url()).searchParams.get('year')).toBe('1');

				await expect(page.getByTestId('matrix-year-1')).toHaveAttribute('aria-current', 'page');
				await expect(row).toBeVisible();
				await row.getByText('Anotar / quitar año', { exact: true }).click();
				await row.getByLabel('Confirmo quitar al alumno de este listado.').check();
				await row.getByRole('button', { name: 'Quitar de 1° año', exact: true }).click();
				await expect(row).toHaveCount(0);
				await page.getByTestId('matrix-year-0').click();

				await expect.poll(() => new URL(page.url()).searchParams.get('year')).toBe('0');

				await expect(page.getByTestId('matrix-year-0')).toHaveAttribute('aria-current', 'page');
				await expect(row).toBeVisible();
				await page.reload();
				await expect(row.getByTestId('matrix-memberships')).toHaveText('Sin año');
				const saved = await prisma.matrixBookStudentYears.findUniqueOrThrow({
					where: { studentId_careerId: { studentId: d.student.id, careerId: d.career.id } }
				});
				expect(saved.yearLevels).toEqual([]);
				expect(saved.version).toBe(3);
				const student = await prisma.student.findUniqueOrThrow({ where: { id: d.student.id } });
				expect(student.currentYear).toBe(d.student.currentYear);
				expect(student.studyPlanId).toBe(d.student.studyPlanId);
				const accreditation = await prisma.subjectAccreditation.findUniqueOrThrow({
					where: { id: d.accreditation.id }
				});
				expect(accreditation).toEqual(d.accreditation);
				expect(await prisma.subjectEnrollment.count({ where: { studentId: d.student.id } })).toBe(
					0
				);
				if (viewport.name === 'desktop') {
					const action = `${url}?/updateYearMembership&careerId=${d.career.id}&year=0`;
					const headers = { origin, accept: 'application/json', 'x-sveltekit-action': 'true' };
					const payload = {
						studentId: d.student.id,
						careerId: d.career.id,
						yearLevel: '3',
						yearVersion: '3',
						currentYear: '1',
						operation: 'add'
					};
					const invalid = await page.request.post(action, { headers, form: payload });
					expect(await invalid.json()).toMatchObject({ type: 'failure', status: 400 });
					const stale = await page.request.post(action, {
						headers,
						form: { ...payload, yearLevel: '1', yearVersion: '1' }
					});
					expect(await stale.json()).toMatchObject({ type: 'failure', status: 409 });
					const forbidden = await page.request.post(action, {
						headers,
						form: { ...payload, studentId: d.otherStudent.id, yearLevel: '1', yearVersion: '0' }
					});
					expect(forbidden.status()).toBe(403);
					expect(
						await prisma.matrixBookStudentYears.count({ where: { studentId: d.otherStudent.id } })
					).toBe(0);
					expect(
						await prisma.matrixBookStudentYears.findUniqueOrThrow({
							where: { studentId_careerId: { studentId: d.student.id, careerId: d.career.id } }
						})
					).toMatchObject({ yearLevels: [], version: 3 });
				}
				await page.screenshot({
					path: testInfo.outputPath('listado-sin-anio.png'),
					fullPage: true
				});
				await row.getByText('Anotar / quitar año', { exact: true }).click();
				await row.getByLabel('Anotar en otro año').selectOption('1');
				await row.getByRole('button', { name: 'Anotar', exact: true }).click();
				await page.getByTestId('matrix-year-1').click();

				await expect.poll(() => new URL(page.url()).searchParams.get('year')).toBe('1');

				await expect(page.getByTestId('matrix-year-1')).toHaveAttribute('aria-current', 'page');
				await expect(row).toBeVisible();
				expect(
					await prisma.auditLog.count({
						where: {
							userId: d.actor.id,
							entityType: 'MatrixBookStudentYears',
							entityId: d.student.id
						}
					})
				).toBe(4);
			} finally {
				await context.close();
			}
		});
	}
});
