import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const testUrl = 'postgresql://freire_test:freire_test@127.0.0.1:55441/freire_report_test';
const enabled =
	process.env.FREIRE_DAILY_COLLECTION_E2E === '1' && process.env.DATABASE_URL === testUrl;
const origin = 'http://localhost:4173';

test.describe('Recaudación diaria', () => {
	test.skip(!enabled, 'Requiere la base aislada de recaudación');
	test.afterAll(async () => {
		await prisma.$disconnect();
	});

	test('consulta cobros, filtra y descarga el PDF', async ({ page, context }) => {
		test.setTimeout(60000);
		page.setDefaultTimeout(8000);
		const db = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_database() AS name`;
		if (db[0]?.name !== 'freire_report_test') throw new Error('Base no autorizada');
		const tag = randomUUID().slice(0, 12);
		const fixture = await prisma.$transaction(async (tx) => {
			const location = await tx.location.create({ data: { code: tag, name: 'Sede ' + tag } });
			const career = await tx.career.create({ data: { code: tag, name: 'Carrera ' + tag } });
			const actor = await tx.user.create({
				data: {
					email: 'fin-' + tag + '@example.test',
					firstName: 'Yesi',
					lastName: 'Prueba',
					passwordHash: 'test'
				}
			});
			const role = await tx.role.upsert({
				where: { code: 'SUPERADMIN' },
				create: { code: 'SUPERADMIN', name: 'Superadmin prueba' },
				update: {}
			});
			await tx.userRole.create({ data: { userId: actor.id, roleId: role.id } });
			const token = randomUUID();
			await tx.session.create({
				data: {
					userId: actor.id,
					tokenHash: token,
					activeRole: 'SUPERADMIN',
					expiresAt: new Date(Date.now() + 3600000)
				}
			});
			const studentUser = await tx.user.create({
				data: {
					email: 'alumna-' + tag + '@example.test',
					firstName: 'Ana',
					lastName: 'Acosta',
					passwordHash: 'test'
				}
			});
			const student = await tx.student.create({
				data: {
					userId: studentUser.id,
					dni: tag,
					firstName: 'Ana',
					lastName: 'Acosta',
					careerId: career.id,
					locationId: location.id
				}
			});
			const concept = await tx.chargeConcept.upsert({
				where: { code: 'CUOTA_MENSUAL' },
				create: { code: 'CUOTA_MENSUAL', name: 'Cuota mensual' },
				update: {}
			});
			const term = await tx.academicTerm.create({
				data: {
					code: tag,
					name: 'Ciclo ' + tag,
					year: 2026,
					termType: 'ANUAL',
					startDate: new Date('2026-03-01T00:00:00Z'),
					endDate: new Date('2026-12-31T23:59:59Z')
				}
			});
			const charge = await tx.studentCharge.create({
				data: {
					studentId: student.id,
					academicTermId: term.id,
					conceptId: concept.id,
					periodLabel: '2026-12',
					amount: '1200.50',
					finalAmount: '1200.50'
				}
			});
			for (const [amount, method] of [
				['1000.00', 'CASH'],
				['200.50', 'BANK_TRANSFER']
			] as const) {
				const payment = await tx.payment.create({
					data: {
						studentId: student.id,
						amount,
						method,
						userId: actor.id,
						paidAt: new Date('2026-12-18T15:00:00Z')
					}
				});
				await tx.paymentAllocation.create({
					data: { paymentId: payment.id, chargeId: charge.id, amount }
				});
			}
			return { location, career, actor, studentUser, student, token, term };
		});
		try {
			await context.addCookies([{ name: 'session', value: fixture.token, url: origin }]);
			await page.goto(origin + '/reportes');
			await page.getByRole('link', { name: /Recaudación diaria/ }).click();
			await expect(page.getByRole('heading', { name: 'Recaudación diaria' })).toBeVisible();
			await page.getByLabel('Fecha').fill('2026-12-18');
			await page
				.getByRole('combobox', { name: 'Sede', exact: true })
				.selectOption(fixture.location.id);
			await page.getByRole('combobox', { name: 'Medio de pago' }).selectOption('CASH');
			await page.getByRole('button', { name: 'Consultar' }).click();
			await expect(page).toHaveURL(/method=CASH/);
			await expect(page.getByText('$ 1.000,00').first()).toBeVisible();
			await expect(page.getByText('Acosta, Ana')).toBeVisible();
			const [download] = await Promise.all([
				page.waitForEvent('download'),
				page.getByRole('link', { name: 'Descargar PDF' }).click()
			]);
			expect(download.suggestedFilename()).toBe('recaudacion-2026-12-18.pdf');
			const path = await download.path();
			expect(path).toBeTruthy();
			expect((await readFile(path!)).subarray(0, 4).toString()).toBe('%PDF');

			await page.getByRole('link', { name: 'Historial por mes' }).click();
			await expect(page.getByRole('heading', { name: 'Historial de recaudación' })).toBeVisible();

			await page.getByRole('combobox', { name: 'Sede' }).selectOption(fixture.location.id);
			await page.getByRole('button', { name: 'Consultar' }).click();

			const row = page.getByRole('row').filter({ hasText: '18/12/2026' });
			await expect(row).toBeVisible();
			await expect(row).toContainText('$ 1.200,50');

			const print = row.getByRole('link', { name: /Imprimir recaudación/ });
			const href = await print.getAttribute('href');
			const response = await page.request.get(new URL(href!, page.url()).toString());

			expect(response.ok()).toBe(true);
			expect(response.headers()['content-disposition']).toContain('inline');
			expect((await response.body()).subarray(0, 4).toString()).toBe('%PDF');
		} finally {
			await prisma.$transaction(async (tx) => {
				await tx.auditLog.deleteMany({ where: { userId: fixture.actor.id } });
				await tx.paymentAllocation.deleteMany({
					where: { payment: { studentId: fixture.student.id } }
				});
				await tx.payment.deleteMany({ where: { studentId: fixture.student.id } });
				await tx.studentCharge.deleteMany({ where: { studentId: fixture.student.id } });
				await tx.student.delete({ where: { id: fixture.student.id } });
				await tx.user.deleteMany({
					where: { id: { in: [fixture.actor.id, fixture.studentUser.id] } }
				});
				await tx.career.delete({ where: { id: fixture.career.id } });
				await tx.academicTerm.delete({ where: { id: fixture.term.id } });
				await tx.location.delete({ where: { id: fixture.location.id } });
			});
		}
	});
});
