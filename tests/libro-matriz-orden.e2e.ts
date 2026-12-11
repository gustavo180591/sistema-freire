import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { PrismaClient } from '@prisma/client';

const TEST_URL = 'postgresql://freire_test:freire_test@127.0.0.1:55441/freire_planillas_test';
const enabled =
	process.env.FREIRE_MATRIX_ORDER_E2E === '1' && process.env.DATABASE_URL === TEST_URL;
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
			data: { code: `MAT-${tag}`, name: 'Carrera de prueba', durationYears: 2 }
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
			career,
			plan,
			subjects,
			accreditation,
			token
		};
	});
}

async function expectOrder(page: Page, ids: string[]) {
	const inputs = page.getByRole('table').first().locator('input[name^="grade:"]');
	await expect
		.poll(() => inputs.evaluateAll((els) => els.map((el) => el.getAttribute('name'))))
		.toEqual(ids.map((id) => `grade:${id}`));
}

test.describe('Libro Matriz: orden manual', () => {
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
			await tx.user.deleteMany({ where: { id: { in: [d.actor.id, d.user.id, d.otherUser.id] } } });
			await tx.location.deleteMany({ where: { id: { in: [d.location.id, d.otherLocation.id] } } });
		});
		fixture = undefined;
	});
	test.afterAll(async () => {
		await prisma.$disconnect();
	});

	test('Libro Matriz: solo Secretaría activa, incluso ante acceso directo y acciones POST', async ({
		browser
	}) => {
		const d = fixture!;
		const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		try {
			await context.addCookies([
				{ name: 'session', value: d.token, url: origin, httpOnly: true, sameSite: 'Lax' }
			]);
			const page = await context.newPage();
			const list = `${origin}/preceptor/libro-matriz`;
			const detail = `${list}/${d.student.id}`;
			const other = `${list}/${d.otherStudent.id}`;
			const link = page.getByTestId('desktop-sidebar').locator('a[href="/preceptor/libro-matriz"]');
			expect((await page.goto(list))?.status()).toBe(200);
			await expect(link).toHaveCount(1);
			expect((await page.request.get(detail)).status()).toBe(200);
			expect((await page.request.get(other)).status()).toBe(403);
			const before = await prisma.student.findUniqueOrThrow({ where: { id: d.student.id } });
			const roles = [
				'PRECEPTOR',
				'SUPERADMIN',
				'DIRECTOR',
				'APODERADO',
				'DOCENTE',
				'ALUMNO',
				'FINANZAS',
				'LIQUIDADOR',
				'SIN_TIPO'
			] as const;
			for (const code of roles) {
				const role = await prisma.role.upsert({
					where: { code },
					create: { code, name: code },
					update: {}
				});
				await prisma.userRole.create({ data: { userId: d.actor.id, roleId: role.id } });
				await prisma.session.updateMany({
					where: { tokenHash: d.token },
					data: { activeRole: code }
				});
				// Conserva SECRETARIA asignada: solo el contexto activo debe autorizar.
				for (const url of [list, detail]) {
					const response = await page.request.get(url, { maxRedirects: 0 });
					expect(response.status(), `${code}: GET ${url}`).toBe(303);
					expect(response.headers()['location']).toBe('/');
				}
				for (const url of [
					`${list}?/assignPlan`,
					`${list}?/updateYearMembership`,
					`${detail}?/saveHeader`,
					`${detail}?/saveOrder`,
					`${detail}?/saveGrades`
				]) {
					const form = {
						studentId: d.student.id,
						planText: 'No debe guardarse'
					};

					const response = await page.request.post(url, {
						maxRedirects: 0,
						headers: {
							origin,
							accept: 'text/html'
						},
						form
					});

					expect(response.status(), `${code}: POST HTML ${url}`).toBe(303);

					expect(response.headers()['location']).toBe('/');

					const jsonResponse = await page.request.post(url, {
						maxRedirects: 0,
						headers: {
							origin,
							accept: 'application/json'
						},
						form
					});

					expect(jsonResponse.status()).toBe(200);

					expect(await jsonResponse.json()).toMatchObject({
						type: 'redirect',
						status: 303,
						location: '/'
					});
				}
				if (code === 'PRECEPTOR') {
					expect((await page.goto(`${origin}/preceptor`))?.status()).toBe(200);
					await expect(link).toHaveCount(0);
					await expect(
						page
							.getByTestId('desktop-sidebar')
							.locator('a[href="/preceptor/planillas-calificaciones"]')
					).toHaveCount(1);
				}
			}
			expect(await prisma.student.findUniqueOrThrow({ where: { id: d.student.id } })).toEqual(
				before
			);
			expect(
				await prisma.subjectAccreditation.findUniqueOrThrow({ where: { id: d.accreditation.id } })
			).toEqual(d.accreditation);
			expect(await prisma.matrixBookYearOrder.count({ where: { studentId: d.student.id } })).toBe(
				0
			);
			expect(
				await prisma.matrixBookStudentYears.count({ where: { studentId: d.student.id } })
			).toBe(0);
			await prisma.session.updateMany({
				where: { tokenHash: d.token },
				data: { activeRole: 'SECRETARIA' }
			});
			expect((await page.goto(detail))?.status()).toBe(200);
		} finally {
			await context.close();
		}
	});

	for (const viewport of [
		{ name: 'desktop', width: 1440, height: 900 },
		{ name: 'tablet', width: 820, height: 1180 },
		{ name: 'mobile', width: 390, height: 844 }
	]) {
		test(`${viewport.name}: cancela, reordena y guarda sin modificar acreditaciones`, async ({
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
				const url = `${origin}/preceptor/libro-matriz/${d.student.id}`;
				await page.goto(url);
				const ids = d.subjects.slice(0, 3).map((s) => s.id);
				const button = page.getByRole('button', { name: 'Ordenar materias', exact: true }).first();
				const grade = page.getByRole('textbox', { name: 'Nota de Materia prueba 1', exact: true });
				await expectOrder(page, ids);
				await expect(grade).toHaveValue('7,25');
				await grade.fill('9,50');
				await button.click();
				await page.getByRole('button', { name: 'Bajar Materia prueba 1', exact: true }).click();
				await expectOrder(page, [ids[1], ids[0], ids[2]]);
				await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
				await expectOrder(page, ids);
				await expect(grade).toHaveValue('9,50');
				expect(await prisma.matrixBookYearOrder.count({ where: { studentId: d.student.id } })).toBe(
					0
				);
				let stale: Page | undefined;
				if (viewport.name === 'desktop') {
					stale = await context.newPage();
					await stale.goto(url);
					await stale
						.getByRole('button', { name: 'Ordenar materias', exact: true })
						.first()
						.click();
					await stale.getByRole('button', { name: 'Bajar Materia prueba 1', exact: true }).click();
					await page.bringToFront();
				}
				await button.click();
				if (viewport.name === 'desktop') {
					const handle = page.getByRole('button', {
						name: 'Arrastrar Materia prueba 3',
						exact: true
					});
					const target = page.getByRole('row').filter({ has: grade }).getByRole('cell').first();
					await handle.dragTo(target);
				} else {
					await page.getByRole('button', { name: 'Subir Materia prueba 3', exact: true }).click();
					await page.getByRole('button', { name: 'Subir Materia prueba 3', exact: true }).click();
				}
				const newOrder = [ids[2], ids[0], ids[1]];
				await expectOrder(page, newOrder);
				await expect(grade).toHaveValue('9,50');
				await page.screenshot({ path: testInfo.outputPath('orden-edicion.png'), fullPage: true });
				await page.getByRole('button', { name: 'Guardar orden', exact: true }).click();
				await expect(
					page.getByText('Orden de materias guardado correctamente.', { exact: true })
				).toBeVisible();
				await expectOrder(page, newOrder);
				await expect(grade).toHaveValue('9,50');
				const saved = await prisma.matrixBookYearOrder.findFirstOrThrow({
					where: { studentId: d.student.id }
				});
				expect(saved.subjectIds).toEqual(newOrder);
				expect(saved.version).toBe(1);
				const accreditation = await prisma.subjectAccreditation.findUniqueOrThrow({
					where: { id: d.accreditation.id }
				});
				expect(Number(accreditation.grade)).toBe(7.25);
				expect(accreditation.folio).toBe('42');
				expect(accreditation.accreditedAt).toEqual(d.accreditation.accreditedAt);
				expect(accreditation.updatedAt).toEqual(d.accreditation.updatedAt);
				expect(
					await prisma.subjectAccreditation.count({ where: { studentId: d.student.id } })
				).toBe(1);
				expect(
					await prisma.matrixBookYearOrder.count({ where: { studentId: d.otherStudent.id } })
				).toBe(0);
				expect(
					(
						await prisma.planSubject.findMany({
							where: { planId: d.plan.id },
							orderBy: { sortOrder: 'asc' }
						})
					).map((r) => r.subjectId)
				).toEqual(d.subjects.map((s) => s.id));
				if (stale) {
					await stale.getByRole('button', { name: 'Guardar orden', exact: true }).click();
					await expect(stale.getByText(/Otra persona cambió el orden/)).toBeVisible();
					await stale.close();
					const invalid = await page.request.post(`${url}?/saveOrder`, {
						headers: {
							origin,
							accept: 'application/json',
							'x-sveltekit-action': 'true'
						},
						form: {
							orderYear: '1',
							orderVersion: '1',
							orderPlanId: d.plan.id,
							orderSubjectIds: JSON.stringify([ids[0], ids[1], d.subjects[3].id])
						}
					});
					const invalidResult = await invalid.json();

					expect(invalidResult).toMatchObject({
						type: 'failure',
						status: 400
					});

					expect(invalidResult.data).toContain(
						'El orden debe contener todas y solo las materias del año'
					);
					const forbidden = await page.request.post(
						`${origin}/preceptor/libro-matriz/${d.otherStudent.id}?/saveOrder`,
						{
							headers: {
								origin,
								accept: 'application/json',
								'x-sveltekit-action': 'true'
							},
							form: {
								orderYear: '1',
								orderVersion: '0',
								orderPlanId: d.plan.id,
								orderSubjectIds: JSON.stringify(newOrder)
							}
						}
					);
					expect(forbidden.status()).toBe(403);

					expect(await forbidden.json()).toMatchObject({
						type: 'error'
					});

					expect(
						await prisma.matrixBookYearOrder.count({
							where: { studentId: d.otherStudent.id }
						})
					).toBe(0);

					expect(
						await prisma.matrixBookYearOrder.findFirstOrThrow({
							where: { studentId: d.student.id }
						})
					).toMatchObject({
						version: 1,
						subjectIds: newOrder
					});
					expect(
						(
							await prisma.matrixBookYearOrder.findFirstOrThrow({
								where: { studentId: d.student.id }
							})
						).subjectIds
					).toEqual(newOrder);
				}
				await page.reload();
				await expectOrder(page, newOrder);
				await expect(grade).toHaveValue('7,25');
				await page.screenshot({ path: testInfo.outputPath('orden-guardado.png'), fullPage: true });
			} finally {
				await context.close();
			}
		});
	}
});
