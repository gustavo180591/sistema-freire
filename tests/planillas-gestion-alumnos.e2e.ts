import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();
const TEST_URL = 'postgresql://freire_test:freire_test@127.0.0.1:55441/freire_planillas_test';
const enabled = process.env.FREIRE_ROSTER_E2E === '1' && process.env.DATABASE_URL === TEST_URL;
const origin = 'http://localhost:4173';
function guard() {
	if (!enabled) throw new Error('Solo base aislada autorizada');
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
		const role = await tx.role.upsert({
			where: { code: 'PRECEPTOR' },
			create: { code: 'PRECEPTOR', name: 'Preceptor prueba' },
			update: {}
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
			enrollment,
			token
		};
	});
}

async function cleanup(a: Awaited<ReturnType<typeof fixture>>) {
	guard();
	const ids = a.students.map((s) => s.id);
	await prisma.$transaction(async (tx) => {
		await tx.session.deleteMany({ where: { userId: a.actor.id } });
		await tx.auditLog.deleteMany({ where: { userId: a.actor.id } });
		await tx.courseSheetCell.deleteMany({
			where: { subjectEnrollment: { studentId: { in: ids } } }
		});
		await tx.grade.deleteMany({ where: { studentId: { in: ids } } });
		await tx.subjectAccreditation.deleteMany({ where: { studentId: { in: ids } } });
		await tx.courseResult.deleteMany({ where: { subjectEnrollment: { studentId: { in: ids } } } });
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
		await tx.user.deleteMany({ where: { id: { in: [a.actor.id, ...a.users.map((u) => u.id)] } } });
		await tx.location.deleteMany({ where: { id: { in: [a.location.id, a.other.id] } } });
	});
}
test.describe('Gestionar alumnos desde planilla', () => {
	test.skip(!enabled, 'Solo base aislada autorizada');
	test.afterAll(async () => {
		await prisma.$disconnect();
	});
	for (const viewport of [
		{ name: 'desktop', width: 1440, height: 900 },
		{ name: 'tablet', width: 820, height: 1180 },
		{ name: 'mobile', width: 390, height: 844 }
	]) {
		test(`${viewport.name}: alta, baja y reincorporación, con permisos`, async ({
			browser
		}, testInfo) => {
			const d = await fixture();
			const entities = ['GRADE', 'SUBJECT_ENROLLMENT'] as const;
			const previous = await prisma.permission.findMany({
				where: { roleCode: 'PRECEPTOR', entity: { in: [...entities] } }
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
							canCreate: entity === 'GRADE',
							canUpdate: entity === 'GRADE',
							canDelete: false
						},
						update: {
							canRead: true,
							canCreate: entity === 'GRADE',
							canUpdate: entity === 'GRADE',
							canDelete: false
						}
					});
				await context.addCookies([
					{ name: 'session', value: d.token, url: origin, httpOnly: true, sameSite: 'Lax' }
				]);
				const page = await context.newPage();
				const endpoint = `${origin}/preceptor/planillas-calificaciones/gestion-alumnos`;
				const url = `${origin}/preceptor/planillas-calificaciones?commissionId=${d.commission.id}`;
				const candidate = d.students[1];
				const request = () =>
					page.request.post(endpoint, {
						headers: { origin },
						data: {
							commissionId: d.commission.id,
							operation: 'add',
							changes: [{ studentId: candidate.id, expectedUpdatedAt: null }]
						}
					});
				await page.goto(url);
				const manage = page.getByRole('button', { name: 'Gestionar alumnos', exact: true });
				await manage.click();
				const modal = page.getByRole('dialog', { name: 'Gestionar alumnos' });
				await expect(modal.getByText(/Solo consulta/)).toBeVisible();
				await modal.getByRole('button', { name: 'Disponibles', exact: true }).click();
				const row = modal.getByTestId(`roster-student-${candidate.id}`);
				await expect(row.getByRole('checkbox')).toBeDisabled();
				expect((await request()).status()).toBe(403);
				expect(await prisma.subjectEnrollment.count({ where: { studentId: candidate.id } })).toBe(
					0
				);
				await prisma.permission.update({
					where: { roleCode_entity: { roleCode: 'PRECEPTOR', entity: 'SUBJECT_ENROLLMENT' } },
					data: { canCreate: true, canUpdate: true }
				});
				await modal.getByRole('button', { name: 'Cerrar', exact: true }).click();
				await manage.click();
				await modal.getByRole('button', { name: 'Disponibles', exact: true }).click();
				await modal.getByLabel('Año administrativo', { exact: true }).fill('4');
				await modal.getByRole('button', { name: 'Buscar', exact: true }).click();
				await expect(modal.getByTestId(/^roster-student-/)).toHaveCount(1);
				await expect(row.getByRole('checkbox')).toBeEnabled();
				await row.getByRole('checkbox').check();
				await modal.getByLabel(/Confirmo agregar/).check();
				await page.screenshot({ path: testInfo.outputPath('gestion-alumnos.png'), fullPage: true });
				await modal.getByRole('button', { name: 'Agregar seleccionados (1)', exact: true }).click();
				await expect(
					modal.getByText('1 inscripción(es) actualizada(s).', { exact: true })
				).toBeVisible();
				await expect(modal.getByText('Ocupación: 2/3', { exact: true })).toBeVisible();
				const enrolled = await prisma.subjectEnrollment.findFirstOrThrow({
					where: { studentId: candidate.id }
				});
				expect(enrolled.status).toBe('ACTIVE');
				const cell = await prisma.courseSheetCell.create({
					data: {
						subjectEnrollmentId: enrolled.id,
						slot: 'partial1',
						status: 'PRESENT',
						value: 8,
						createdByUserId: d.actor.id
					}
				});
				await modal.getByRole('button', { name: 'Inscritos', exact: true }).click();
				await row.getByRole('checkbox').check();
				await modal.getByLabel('Motivo de la baja').fill('No cursará esta materia');
				await modal.getByLabel(/Confirmo quitar/).check();
				await modal.getByRole('button', { name: 'Quitar seleccionados (1)', exact: true }).click();
				await expect(modal.getByText('Ocupación: 1/3', { exact: true })).toBeVisible();
				expect(
					(await prisma.subjectEnrollment.findUniqueOrThrow({ where: { id: enrolled.id } })).status
				).toBe('CANCELLED');
				await modal.getByRole('button', { name: 'Retirados', exact: true }).click();
				await row.getByRole('checkbox').check();
				await modal.getByLabel(/Confirmo reincorporar/).check();
				await modal
					.getByRole('button', { name: 'Reincorporar seleccionados (1)', exact: true })
					.click();
				await expect(modal.getByText('Ocupación: 2/3', { exact: true })).toBeVisible();
				expect(
					(await prisma.subjectEnrollment.findUniqueOrThrow({ where: { id: enrolled.id } })).status
				).toBe('ACTIVE');
				expect(await prisma.courseSheetCell.findUniqueOrThrow({ where: { id: cell.id } })).toEqual(
					cell
				);
				expect(
					(await prisma.student.findUniqueOrThrow({ where: { id: candidate.id } })).currentYear
				).toBe(4);
				await modal.getByRole('button', { name: 'Cerrar', exact: true }).click();
				await expect(
					page.getByRole('row').filter({ hasText: /ficticio, alumno 1/i })
				).toBeVisible();
				await page.reload();
				await expect(
					page.getByRole('row').filter({ hasText: /ficticio, alumno 1/i })
				).toBeVisible();
				if (viewport.name === 'desktop') {
					await page.getByRole('button', { name: 'Cargar notas', exact: true }).click();
					await page
						.getByRole('row')
						.filter({ hasText: /ficticio, alumno 1/i })
						.getByRole('textbox', { name: /^Nota / })
						.first()
						.fill('7');
					await expect(manage).toBeDisabled();
					await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
					await expect(manage).toBeEnabled();
					const forbidden = await page.request.post(endpoint, {
						headers: { origin },
						data: {
							commissionId: d.commission.id,
							operation: 'add',
							changes: [{ studentId: d.students[2].id, expectedUpdatedAt: null }]
						}
					});
					expect(forbidden.status()).toBe(403);
				}
			} finally {
				await context.close();
				for (const entity of entities) {
					const old = previous.find((r) => r.entity === entity);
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
				await cleanup(d);
			}
		});

		test(`${viewport.name}: carga rápida en disponibles`, async ({ browser }) => {
			test.setTimeout(90000);

			const d = await fixture();
			const entities = ['GRADE', 'SUBJECT_ENROLLMENT'] as const;
			const previous = await prisma.permission.findMany({
				where: { roleCode: 'PRECEPTOR', entity: { in: [...entities] } }
			});
			const context = await browser.newContext({
				viewport: { width: viewport.width, height: viewport.height }
			});

			try {
				for (const entity of entities) {
					await prisma.permission.upsert({
						where: { roleCode_entity: { roleCode: 'PRECEPTOR', entity } },
						create: {
							roleCode: 'PRECEPTOR',
							entity,
							canRead: true,
							canCreate: true,
							canUpdate: true,
							canDelete: false
						},
						update: {
							canRead: true,
							canCreate: true,
							canUpdate: true,
							canDelete: false
						}
					});
				}

				const cases = [
					{ student: d.students[1], state: 'APPROVED' },
					{ student: d.students[3], state: 'PROMOTED' }
				] as const;

				for (const { student, state } of cases) {
					const promoted = state === 'PROMOTED';
					const now = new Date();

					await prisma.studentSubjectStatus.create({
						data: {
							studentId: student.id,
							subjectId: d.subject.id,
							manualTrajectoryState: state,
							manualTrajectoryStateUpdatedAt: now,
							approved: true,
							promoted,
							regularityStatus: 'REGULAR',
							academicStatus: promoted ? 'PROMOCIONADO' : 'APROBADO',
							courseStatus: promoted ? 'PROMOTED' : 'PASSED_COURSE',
							promotionDate: promoted ? now : null,
							finalApprovalDate: promoted ? now : null
						}
					});

					await prisma.subjectAccreditation.create({
						data: {
							studentId: student.id,
							subjectId: d.subject.id,
							type: promoted ? 'PROMOTION' : 'UNSPECIFIED',
							source: 'MANUAL',
							accreditedAt: promoted ? now : null,
							academicYear: promoted ? 2026 : null,
							createdByUserId: d.actor.id
						}
					});
				}

				const snapshots = await Promise.all(
					cases.map(async ({ student }) => {
						const where = {
							studentId_subjectId: {
								studentId: student.id,
								subjectId: d.subject.id
							}
						};
						return {
							where,
							status: await prisma.studentSubjectStatus.findUniqueOrThrow({ where }),
							accreditation: await prisma.subjectAccreditation.findUniqueOrThrow({ where })
						};
					})
				);

				await context.addCookies([
					{ name: 'session', value: d.token, url: origin, httpOnly: true, sameSite: 'Lax' }
				]);

				const page = await context.newPage();
				await page.goto(
					`${origin}/preceptor/planillas-calificaciones?commissionId=${d.commission.id}`
				);
				await page.getByRole('button', { name: 'Gestionar alumnos', exact: true }).click();

				const modal = page.getByRole('dialog', { name: 'Gestionar alumnos' });
				await modal.getByRole('button', { name: 'Disponibles', exact: true }).click();

				for (const { student } of cases) {
					await modal.getByLabel('Buscar alumno').fill(student.firstName);
					await modal.getByRole('button', { name: 'Buscar', exact: true }).click();

					const row = modal.getByTestId(`roster-student-${student.id}`);
					await expect(row.getByRole('checkbox')).toBeEnabled();
					await row.getByRole('checkbox').check();
					await modal.getByLabel(/Confirmo agregar/).check();
					await modal
						.getByRole('button', {
							name: 'Agregar seleccionados (1)',
							exact: true
						})
						.click();

					await expect(
						modal.getByText('1 inscripción(es) actualizada(s).', { exact: true })
					).toBeVisible();
				}

				await modal.getByRole('button', { name: 'Cerrar', exact: true }).click();
				await page.reload();
				await page.getByRole('button', { name: 'Cargar notas', exact: true }).click();

				for (const { student } of cases) {
					const row = page.getByRole('row').filter({
						hasText: `${student.lastName}, ${student.firstName}`
					});
					await expect(row).toBeVisible();
					await row
						.getByRole('textbox', { name: /^Nota / })
						.first()
						.fill('7');
				}

				await page
					.getByRole('button', {
						name: 'Guardar calificaciones',
						exact: true
					})
					.click();

				await expect(page.getByText(/calificaciones guardadas correctamente/)).toBeVisible();

				for (const snapshot of snapshots) {
					expect(
						await prisma.studentSubjectStatus.findUniqueOrThrow({ where: snapshot.where })
					).toEqual(snapshot.status);

					expect(
						await prisma.subjectAccreditation.findUniqueOrThrow({ where: snapshot.where })
					).toEqual(snapshot.accreditation);

					const enrollment = await prisma.subjectEnrollment.findFirstOrThrow({
						where: {
							studentId: snapshot.where.studentId_subjectId.studentId,
							commissionId: d.commission.id,
							status: 'ACTIVE'
						}
					});

					const cell = await prisma.courseSheetCell.findUniqueOrThrow({
						where: {
							subjectEnrollmentId_slot: {
								subjectEnrollmentId: enrollment.id,
								slot: 'practical1'
							}
						}
					});
					expect(Number(cell.value)).toBe(7);
				}
			} finally {
				await context.close();

				for (const entity of entities) {
					const old = previous.find((r) => r.entity === entity);
					if (old) {
						await prisma.permission.update({
							where: { roleCode_entity: { roleCode: 'PRECEPTOR', entity } },
							data: {
								canRead: old.canRead,
								canCreate: old.canCreate,
								canUpdate: old.canUpdate,
								canDelete: old.canDelete
							}
						});
					} else {
						await prisma.permission.deleteMany({ where: { roleCode: 'PRECEPTOR', entity } });
					}
				}

				await cleanup(d);
			}
		});
	}
});
