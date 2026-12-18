import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const testUrl = 'postgresql://freire_test:freire_test@127.0.0.1:55441/freire_report_test';
const enabled = process.env.FREIRE_COLLECTOR_E2E === '1' && process.env.DATABASE_URL === testUrl;

test.describe('Cobro de cuota y responsable', () => {
	test.skip(!enabled, 'Requiere PostgreSQL aislado');

	test.afterAll(async () => {
		await prisma.$disconnect();
	});

	test('registra al cobrador y lo muestra en recibo y reporte', async ({ page, context }) => {
		test.setTimeout(60000);

		const db = await prisma.$queryRaw<Array<{ name: string }>>`
      SELECT current_database() AS name
    `;
		expect(db[0].name).toBe('freire_report_test');

		const tag = randomUUID().slice(0, 12);

		const fixture = await prisma.$transaction(async (tx) => {
			const location = await tx.location.create({
				data: { code: tag, name: 'Sede E2E ' + tag }
			});
			await tx.receiptLocationConfig.create({
				data: { locationId: location.id }
			});

			const career = await tx.career.create({
				data: { code: tag, name: 'Carrera E2E ' + tag }
			});

			const collector = await tx.user.create({
				data: {
					email: 'caja-' + tag + '@example.test',
					firstName: 'Celia',
					lastName: 'Caja',
					passwordHash: 'test'
				}
			});

			const role = await tx.role.upsert({
				where: { code: 'SUPERADMIN' },
				create: { code: 'SUPERADMIN', name: 'Superadmin prueba' },
				update: {}
			});

			await tx.userRole.create({
				data: { userId: collector.id, roleId: role.id }
			});

			const token = randomUUID();

			await tx.session.create({
				data: {
					userId: collector.id,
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

			const term = await tx.academicTerm.create({
				data: {
					code: tag,
					name: 'Ciclo E2E ' + tag,
					year: 2026,
					termType: 'ANUAL',
					startDate: new Date('2026-03-01T00:00:00Z'),
					endDate: new Date('2026-12-31T23:59:59Z')
				}
			});

			const concept = await tx.chargeConcept.upsert({
				where: { code: 'CUOTA_MENSUAL' },
				create: { code: 'CUOTA_MENSUAL', name: 'Cuota mensual' },
				update: {}
			});

			await tx.studentCharge.create({
				data: {
					studentId: student.id,
					conceptId: concept.id,
					academicTermId: term.id,
					periodLabel: '2026-12',
					amount: '1000.00',
					finalAmount: '1000.00'
				}
			});

			return { location, collector, student, token };
		});

		const origin = 'http://localhost:4173';

		await context.addCookies([{ name: 'session', value: fixture.token, url: origin }]);

		await page.goto(origin + '/finanzas/pagos/nuevo?studentId=' + fixture.student.id);
		await expect(page.getByText('Cuota mensual', { exact: true })).toBeVisible();
		await expect(page.getByRole('checkbox').first()).toBeChecked();

		await page.getByLabel('Importe', { exact: true }).fill('1000');
		await page.getByRole('button', { name: 'Registrar pago' }).click();

		await expect(page).toHaveURL(/\/recibos\/[^/]+$/);
		await expect(page.locator('.receipt-signature-section').getByText('Celia Caja')).toBeVisible();

		const payment = await prisma.payment.findFirstOrThrow({
			where: { studentId: fixture.student.id, isCancelled: false }
		});

		expect(payment.userId).toBe(fixture.collector.id);
		expect(payment.receiptId).toBeTruthy();

		const day = new Intl.DateTimeFormat('sv-SE', {
			timeZone: 'America/Argentina/Cordoba',
			year: 'numeric',
			month: '2-digit',
			day: '2-digit'
		}).format(payment.paidAt);

		const query = new URLSearchParams({
			date: day,
			location: fixture.location.id
		});

		await page.goto(origin + '/reportes/recaudacion-diaria?' + query);
		await expect(page.getByRole('cell', { name: 'Celia Caja' })).toBeVisible();
	});
});
