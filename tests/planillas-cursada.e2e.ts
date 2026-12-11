import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { PrismaClient } from '@prisma/client';

const TEST_URL = 'postgresql://freire_test:freire_test@127.0.0.1:55441/freire_planillas_test';
const enabled = process.env.FREIRE_PLANILLAS_E2E === '1' && process.env.DATABASE_URL === TEST_URL;
const origin = 'http://localhost:4173';
const prisma = new PrismaClient();
const slots = ['practical1', 'partial1', 'recovery1', 'practical2', 'partial2', 'recovery2'];

async function createFixture() {
	if (!enabled || process.env.DATABASE_URL !== TEST_URL)
		throw new Error('BLOQUEADO: base no aislada');
	const db = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_database() AS name`;
	if (db[0]?.name !== 'freire_planillas_test') throw new Error('BLOQUEADO: base incorrecta');
	const tag = randomUUID().slice(0, 12);
	return prisma.$transaction(async (tx) => {
		const role = await tx.role.upsert({
			where: { code: 'PRECEPTOR' },
			create: { code: 'PRECEPTOR', name: 'Preceptor de prueba' },
			update: {}
		});
		await tx.permission.upsert({
			where: { roleCode_entity: { roleCode: 'PRECEPTOR', entity: 'GRADE' } },
			create: {
				roleCode: 'PRECEPTOR',
				entity: 'GRADE',
				canRead: true,
				canCreate: true,
				canUpdate: true,
				canDelete: false
			},
			update: { canRead: true, canCreate: true, canUpdate: true, canDelete: false }
		});
		const location = await tx.location.create({
			data: { code: `E2E-${tag}`, name: `Sede ficticia ${tag}` }
		});
		const career = await tx.career.create({
			data: { code: `E2E-${tag}`, name: 'Carrera ficticia' }
		});
		const subject = await tx.subject.create({
			data: {
				code: `E2E-${tag}`,
				name: 'Materia ficticia de planilla',
				yearLevel: 2,
				subjectType: 'CAREER_SPECIFIC',
				trainingField: 'ESPECIFICA'
			}
		});
		await tx.careerLocation.create({ data: { careerId: career.id, locationId: location.id } });
		const uncommissionedSubject = await tx.subject.create({
			data: {
				code: `E2E-${tag}-NO-COMMISSION`,
				name: 'Materia de primero sin comisión',
				yearLevel: 1,
				subjectType: 'CAREER_SPECIFIC',
				trainingField: 'ESPECIFICA'
			}
		});
		const plan = await tx.studyPlan.create({
			data: { careerId: career.id, name: 'Plan curricular ficticio', version: '1', isDefault: true }
		});
		await tx.planSubject.createMany({
			data: [
				{ planId: plan.id, subjectId: uncommissionedSubject.id, sortOrder: 1 },
				{ planId: plan.id, subjectId: subject.id, sortOrder: 2 }
			]
		});
		const term = await tx.academicTerm.create({
			data: {
				code: `E2E-${tag}`,
				name: 'Ciclo ficticio',
				year: 2026,
				termType: 'ANUAL',
				startDate: new Date('2026-03-01T00:00:00Z'),
				endDate: new Date('2026-12-31T23:59:59Z')
			}
		});
		const actor = await tx.user.create({
			data: {
				email: `preceptor-e2e-${tag}@example.test`,
				firstName: 'Preceptor',
				lastName: 'Ficticio',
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
				activeRole: 'PRECEPTOR',
				expiresAt: new Date(Date.now() + 3600000)
			}
		});
		const user = await tx.user.create({
			data: {
				email: `alumno-e2e-${tag}@example.test`,
				firstName: 'Alumno',
				lastName: 'Ficticio',
				passwordHash: 'sin-login'
			}
		});
		const student = await tx.student.create({
			data: {
				userId: user.id,
				dni: `E2E-${tag}`,
				firstName: 'Alumno',
				lastName: 'Ficticio',
				careerId: career.id,
				locationId: location.id,
				currentYear: 2
			}
		});
		const commission = await tx.subjectCommission.create({
			data: {
				code: `E2E-${tag}`,
				subjectId: subject.id,
				careerId: career.id,
				academicTermId: term.id,
				locationId: location.id,
				active: true
			}
		});
		const enrollment = await tx.subjectEnrollment.create({
			data: {
				studentId: student.id,
				subjectId: subject.id,
				careerId: career.id,
				commissionId: commission.id,
				academicTermId: term.id,
				academicYear: 2026,
				status: 'ACTIVE',
				courseResult: { create: {} }
			}
		});
		const evaluation = await tx.evaluation.create({
			data: {
				title: 'Trabajo práctico 1',
				type: 'TRABAJO_PRACTICO',
				subjectId: subject.id,
				commissionId: commission.id,
				careerId: career.id,
				locationId: location.id,
				createdByUserId: actor.id,
				evaluationDate: new Date('2026-05-10T12:00:00Z'),
				gradingMode: 'NUMERIC',
				maxScore: 10
			}
		});
		return {
			actor,
			user,
			student,
			commission,
			enrollment,
			evaluation,
			location,
			career,
			subject,
			uncommissionedSubject,
			plan,
			term,
			token
		};
	});
}

test.describe('Planillas de cursada: navegación y guardado', () => {
	test.skip(!enabled, 'Solo PostgreSQL aislado autorizado');
	let fixture: Awaited<ReturnType<typeof createFixture>> | undefined;
	test.beforeEach(async () => {
		fixture = await createFixture();
	});
	test.afterEach(async () => {
		if (!fixture || !enabled || process.env.DATABASE_URL !== TEST_URL) return;
		const d = fixture;
		await prisma.$transaction(async (tx) => {
			await tx.auditLog.deleteMany({ where: { userId: { in: [d.actor.id, d.user.id] } } });
			await tx.session.deleteMany({ where: { userId: d.actor.id } });
			await tx.courseSheetCell.deleteMany({ where: { subjectEnrollmentId: d.enrollment.id } });
			await tx.grade.deleteMany({ where: { studentId: d.student.id } });
			await tx.courseResult.deleteMany({ where: { subjectEnrollmentId: d.enrollment.id } });
			await tx.subjectEnrollment.delete({ where: { id: d.enrollment.id } });
			await tx.evaluation.delete({ where: { id: d.evaluation.id } });
			await tx.student.delete({ where: { id: d.student.id } });
			await tx.subjectCommission.delete({ where: { id: d.commission.id } });
			await tx.subjectCommission.deleteMany({
				where: { subjectId: d.uncommissionedSubject.id, careerId: d.career.id }
			});
			await tx.planSubject.deleteMany({ where: { planId: d.plan.id } });
			await tx.studyPlan.delete({ where: { id: d.plan.id } });
			await tx.careerLocation.deleteMany({
				where: { careerId: d.career.id, locationId: d.location.id }
			});
			await tx.subject.delete({ where: { id: d.uncommissionedSubject.id } });
			await tx.subject.delete({ where: { id: d.subject.id } });
			await tx.academicTerm.delete({ where: { id: d.term.id } });
			await tx.career.delete({ where: { id: d.career.id } });
			await tx.user.deleteMany({ where: { id: { in: [d.actor.id, d.user.id] } } });
			await tx.location.delete({ where: { id: d.location.id } });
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
		test(`${viewport.name}: regulariza una materia sin comisión dentro de su sede`, async ({
			browser
		}, testInfo) => {
			const d = fixture!;
			const entities = ['SUBJECT_ENROLLMENT', 'SUBJECT_COMMISSION'];
			const previous = await prisma.permission.findMany({
				where: { roleCode: 'PRECEPTOR', entity: { in: entities } }
			});
			const context = await browser.newContext({
				viewport: { width: viewport.width, height: viewport.height }
			});
			try {
				for (const entity of entities)
					await prisma.permission.upsert({
						where: { roleCode_entity: { roleCode: 'PRECEPTOR', entity } },
						create: {
							roleCode: 'PRECEPTOR',
							entity,
							canRead: true,
							canCreate: false,
							canUpdate: false,
							canDelete: false
						},
						update: { canRead: true, canCreate: false }
					});
				await context.addCookies([
					{ name: 'session', value: d.token, url: origin, httpOnly: true, sameSite: 'Lax' }
				]);
				const page = await context.newPage();
				const endpoint = `${origin}/preceptor/planillas-calificaciones/regularizar-comision`;
				const input = {
					careerId: d.career.id,
					subjectId: d.uncommissionedSubject.id,
					locationId: d.location.id,
					planId: d.plan.id,
					termId: d.term.id,
					maxCapacity: 40
				};
				const send = (data = input) => page.request.post(endpoint, { headers: { origin }, data });
				await page.goto(
					`${origin}/preceptor/planillas-calificaciones?${new URLSearchParams({ career: `career:${d.career.id}`, year: '1' })}`
				);
				const button = page.getByTestId(`course-catalog-regularize-${d.uncommissionedSubject.id}`);
				await button.click();
				const modal = page.getByRole('dialog', { name: 'Regularizar comisión' });
				await expect(modal.getByRole('alert')).toContainText('No tenés permiso');
				expect((await send()).status()).toBe(403);
				await prisma.permission.update({
					where: { roleCode_entity: { roleCode: 'PRECEPTOR', entity: 'SUBJECT_ENROLLMENT' } },
					data: { canCreate: true }
				});
				await modal.getByRole('button', { name: 'Cerrar', exact: true }).click();
				await button.click();
				const preview = await page.request.get(
					`${endpoint}?${new URLSearchParams({ careerId: input.careerId, subjectId: input.subjectId })}`
				);
				expect(preview.ok()).toBe(true);
				const { options } = await preview.json();
				const index = options.findIndex(
					(o: { locationId: string; planId: string; termId: string }) =>
						o.locationId === d.location.id && o.planId === d.plan.id && o.termId === d.term.id
				);
				expect(index).toBeGreaterThanOrEqual(0);
				const choice = modal.getByLabel('Sede, plan y ciclo lectivo');
				await choice.selectOption(String(index));
				expect((await send({ ...input, locationId: 'sede-no-autorizada' })).status()).toBe(403);
				expect((await send({ ...input, planId: 'plan-no-autorizado' })).status()).toBe(403);
				expect(
					(
						await page.request.post(endpoint, {
							headers: { origin: 'https://example.invalid' },
							data: input
						})
					).status()
				).toBe(403);
				await modal.getByLabel('Confirmo la sede, plan y ciclo seleccionados.').check();
				await page.screenshot({ path: testInfo.outputPath('regularizar.png'), fullPage: true });
				await modal.getByRole('button', { name: 'Confirmar y abrir planilla' }).click();
				await expect(
					page.getByRole('button', { name: 'Gestionar alumnos', exact: true })
				).toBeVisible();
				const commissions = await prisma.subjectCommission.findMany({
					where: {
						subjectId: input.subjectId,
						careerId: input.careerId,
						locationId: input.locationId,
						academicTermId: input.termId
					}
				});
				expect(commissions).toHaveLength(1);
				const commission = commissions[0];
				expect(commission).toMatchObject({
					studyPlanId: d.plan.id,
					teacherId: null,
					currentEnrolled: 0,
					maxCapacity: 40,
					active: true
				});
				await expect(page).toHaveURL(new RegExp(`commissionId=${commission.id}`));
				expect(
					await prisma.subjectEnrollment.count({ where: { commissionId: commission.id } })
				).toBe(0);
				const repeated = await send();
				expect(repeated.ok()).toBe(true);
				expect(await repeated.json()).toEqual({ commissionId: commission.id, created: false });
				expect(
					await prisma.auditLog.count({
						where: { entityId: commission.id, action: 'CREATE', userId: d.actor.id }
					})
				).toBe(1);
				await prisma.subjectCommission.update({
					where: { id: commission.id },
					data: { active: false }
				});
				expect((await send()).status()).toBe(409);
				expect(
					await prisma.subjectCommission.count({
						where: { subjectId: input.subjectId, careerId: input.careerId }
					})
				).toBe(1);
			} finally {
				await context.close();
				for (const entity of entities) {
					const old = previous.find((p) => p.entity === entity);
					if (old)
						await prisma.permission.update({
							where: { roleCode_entity: { roleCode: 'PRECEPTOR', entity } },
							data: {
								canRead: old.canRead,
								canCreate: old.canCreate,
								canUpdate: old.canUpdate,
								canDelete: old.canDelete
							}
						});
					else await prisma.permission.deleteMany({ where: { roleCode: 'PRECEPTOR', entity } });
				}
			}
		});

		test(`${viewport.name}: carga, cancela, guarda y recupera las seis notas`, async ({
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
				const url = `${origin}/preceptor/planillas-calificaciones?commissionId=${encodeURIComponent(d.commission.id)}`;
				await page.goto(`${origin}/preceptor/planillas-calificaciones`);
				const careerLink = page.getByTestId(`course-catalog-career:${d.career.id}`);
				await expect(careerLink).toBeVisible();
				await careerLink.click();
				await expect(page.getByTestId('course-catalog-year-1')).toHaveAttribute(
					'aria-current',
					'page'
				);
				await expect(page.getByTestId('course-catalog-year-1')).toContainText('1 materia');
				await expect(page.getByTestId('course-catalog-year-1')).toContainText('0 con planilla');
				await expect(
					page.getByRole('heading', {
						name: 'Materia de primero sin comisión',
						level: 4,
						exact: true
					})
				).toBeVisible();
				await expect(
					page.getByTestId(`course-catalog-unavailable-${d.uncommissionedSubject.id}`)
				).toBeVisible();
				await expect(page.getByTestId('course-catalog-year-2')).toContainText('1 con planilla');
				await expect(page.getByTestId('course-catalog-year-4')).toBeVisible();
				await page.getByTestId('course-catalog-year-2').click();
				await expect(page.getByTestId('course-catalog-year-2')).toHaveAttribute(
					'aria-current',
					'page'
				);
				const commissionLink = page.getByTestId(`course-catalog-commission-${d.commission.id}`);
				await expect
					.poll(() => commissionLink.evaluate((el) => (el as HTMLAnchorElement).href))
					.toBe(url);
				await commissionLink.click();
				await expect(page).toHaveURL(url);
				await expect(page.getByRole('button', { name: 'Cargar notas', exact: true })).toBeVisible();
				await page.getByTestId('course-catalog-back').click();
				await expect(page.getByTestId('course-catalog-year-2')).toHaveAttribute(
					'aria-current',
					'page'
				);
				await expect(commissionLink).toBeVisible();
				await page.reload();
				await expect(page.getByTestId('course-catalog-year-2')).toHaveAttribute(
					'aria-current',
					'page'
				);
				await expect(commissionLink).toBeVisible();
				await page.goto(url);
				// El estilo de la planilla puede usar mayúsculas en los nombres.
				const studentRow = page.getByRole('row').filter({ hasText: /ficticio, alumno/i });
				const cells = studentRow.getByRole('cell');
				const inputs = studentRow.getByRole('textbox', { name: /^Nota / });
				const load = page.getByRole('button', { name: 'Cargar notas', exact: true });
				const save = page.getByRole('button', { name: 'Guardar calificaciones', exact: true });
				await expect(studentRow).toHaveCount(1);
				await expect(inputs).toHaveCount(0);
				await expect(cells.nth(8)).toHaveText('—');
				await load.click();
				await expect(inputs).toHaveCount(6);
				await expect(save).toBeDisabled();
				for (const input of await inputs.all()) await expect(input).toBeEditable();
				await inputs.nth(0).fill('1,25');
				await expect(studentRow.getByText('(uno/25)', { exact: true })).toBeVisible();
				await expect(cells.nth(8)).toHaveText('1,25');
				await expect(save).toBeEnabled();
				await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
				await expect(inputs).toHaveCount(0);
				expect(await prisma.grade.count({ where: { studentId: d.student.id } })).toBe(0);
				await load.click();
				await inputs.nth(0).fill('1,25');
				await inputs.nth(1).fill('5,50');
				await expect(cells.nth(8)).toHaveText('3,38');
				await save.click();
				await expect(page.getByText(/2 calificaciones guardadas correctamente/)).toBeVisible();
				await page.reload();
				await expect(cells.nth(8)).toHaveText('3,38');
				await load.click();
				expect(Number((await inputs.nth(0).inputValue()).replace(',', '.'))).toBe(1.25);
				expect(Number((await inputs.nth(1).inputValue()).replace(',', '.'))).toBe(5.5);
				const values = ['1,25', '5,50', '6', '8', '9', '10'];
				for (let i = 2; i < values.length; i++) await inputs.nth(i).fill(values[i]);
				await expect(cells.nth(8)).toHaveText('6,63');
				await expect(save).toBeEnabled();
				await page.screenshot({ path: testInfo.outputPath('edicion.png'), fullPage: true });
				await save.click();
				await expect(page.getByText(/4 calificaciones guardadas correctamente/)).toBeVisible();
				await page.reload();
				await expect(cells.nth(8)).toHaveText('6,63');
				await expect(cells.nth(10)).toHaveText('Pendiente');
				await load.click();
				const conditionSelect = studentRow.getByRole('combobox', { name: /^Condición de / });
				await expect(conditionSelect.locator('option')).toHaveCount(6);
				await conditionSelect.selectOption('RECURSA');
				await expect(save).toBeEnabled();
				await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
				await expect(cells.nth(10)).toHaveText('Pendiente');
				await load.click();
				await conditionSelect.selectOption('ABANDONO');
				await expect(save).toBeEnabled();
				await save.click();
				await expect(page.getByText(/1 condiciones guardadas/)).toBeVisible();
				await page.reload();
				await expect(cells.nth(10)).toHaveText('Abandono / Deserción');
				await load.click();
				const attendanceInput = studentRow.getByRole('textbox', { name: /^Asistencia de / });
				await attendanceInput.fill('85,50');
				await expect(save).toBeEnabled();
				await save.click();
				await expect(page.getByText(/1 porcentajes de asistencia guardados/)).toBeVisible();
				await page.reload();
				await expect(cells.nth(9)).toContainText('85,50 %');
				await expect(cells.nth(9)).toContainText('Manual');
				if (viewport.name === 'desktop') {
					const rail = page.getByTestId('desktop-sidebar');
					await page.mouse.move(viewport.width - 5, viewport.height - 5);
					await expect
						.poll(async () => Math.round((await rail.boundingBox())?.width ?? 0))
						.toBe(64);
					await rail.hover({ position: { x: 20, y: 20 } });
					await expect
						.poll(async () => Math.round((await rail.boundingBox())?.width ?? 0))
						.toBe(256);
					await page.mouse.move(viewport.width - 5, viewport.height - 5);
					await expect
						.poll(async () => Math.round((await rail.boundingBox())?.width ?? 0))
						.toBe(64);
				} else {
					await page.getByRole('button', { name: 'Abrir menú lateral' }).click();
					await expect(
						page.getByRole('button', { name: 'Cerrar menú', exact: true })
					).toBeVisible();
					await page
						.getByRole('button', { name: 'Cerrar menú', exact: true })
						.click({ position: { x: viewport.width - 10, y: viewport.height - 10 } });
				}

				expect(
					await prisma.subjectEnrollment.findUnique({ where: { id: d.enrollment.id } })
				).toMatchObject({ status: 'ACTIVE', sheetCondition: 'ABANDONO' });
				await page.screenshot({ path: testInfo.outputPath('guardado.png'), fullPage: true });
				await load.click();
				for (let i = 0; i < values.length; i++)
					expect(Number((await inputs.nth(i).inputValue()).replace(',', '.'))).toBe(
						Number(values[i].replace(',', '.'))
					);
				const grade = await prisma.grade.findFirstOrThrow({
					where: { studentId: d.student.id, evaluationId: d.evaluation.id }
				});
				expect(Number(grade.value)).toBe(1.25);
				const stored = await prisma.courseSheetCell.findMany({
					where: { subjectEnrollmentId: d.enrollment.id }
				});
				expect(stored).toHaveLength(5);
				for (let i = 1; i < slots.length; i++)
					expect(Number(stored.find((cell) => cell.slot === slots[i])?.value)).toBe(
						Number(values[i].replace(',', '.'))
					);
				expect(
					await prisma.courseResult.findUnique({ where: { subjectEnrollmentId: d.enrollment.id } })
				).toMatchObject({
					confirmedAt: null,
					courseAverage: null,
					approved: false,
					promoted: false
				});
			} finally {
				await context.close();
			}
		});
	}
});
