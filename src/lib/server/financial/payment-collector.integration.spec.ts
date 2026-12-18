import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { prisma } from '$lib/server/db/prisma';
import { createReceiptForPayment } from './receipt-service';
import { getReceiptDocumentContext } from './receipt-document-service';
import { generateFinancialReceiptPdf } from './receipt-pdf-service';
import { getDailyCollection, parseCollectionFilters } from './daily-collection-service';

const testUrl = 'postgresql://freire_test:freire_test@127.0.0.1:55441/freire_report_test';
const enabled = process.env.FREIRE_COLLECTOR_INTEGRATION === '1';

describe.skipIf(!enabled)('Responsable del cobro', () => {
	it('distingue al cobrador del emisor del recibo y del reporte', async () => {
		expect(process.env.DATABASE_URL).toBe(testUrl);

		const db = await prisma.$queryRaw<Array<{ name: string }>>`
      SELECT current_database() AS name
    `;
		expect(db[0].name).toBe('freire_report_test');

		const tag = randomUUID().slice(0, 12);

		const collector = await prisma.user.create({
			data: {
				email: 'cobrador-' + tag + '@example.test',
				firstName: 'Celia',
				lastName: 'Caja',
				passwordHash: 'test'
			}
		});

		const issuer = await prisma.user.create({
			data: {
				email: 'emisor-' + tag + '@example.test',
				firstName: 'Bruno',
				lastName: 'Emisor',
				passwordHash: 'test'
			}
		});

		const location = await prisma.location.create({
			data: { code: tag, name: 'Sede ' + tag }
		});

		await prisma.receiptLocationConfig.create({
			data: { locationId: location.id }
		});

		const career = await prisma.career.create({
			data: { code: tag, name: 'Carrera ' + tag }
		});

		const studentUser = await prisma.user.create({
			data: {
				email: 'alumna-' + tag + '@example.test',
				firstName: 'Ana',
				lastName: 'Acosta',
				passwordHash: 'test'
			}
		});

		const student = await prisma.student.create({
			data: {
				userId: studentUser.id,
				dni: tag,
				firstName: 'Ana',
				lastName: 'Acosta',
				careerId: career.id,
				locationId: location.id
			}
		});

		const payment = await prisma.payment.create({
			data: {
				studentId: student.id,
				userId: collector.id,
				amount: '1000.00',
				method: 'CASH',
				paidAt: new Date('2026-12-18T15:00:00Z')
			}
		});

		const receipt = await createReceiptForPayment(payment.id, issuer.id);

		expect(receipt.issuedBy).toBe(issuer.id);
		expect(receipt.issuedByName).toBe('Bruno Emisor');

		const context = await getReceiptDocumentContext(receipt.id);
		expect(context).not.toBeNull();
		expect(context!.collectors).toEqual({
			names: ['Celia Caja'],
			missing: false
		});

		const pdf = await generateFinancialReceiptPdf(context!);
		expect(pdf.buffer.subarray(0, 4).toString()).toBe('%PDF');

		const actor: App.SessionUser = {
			id: issuer.id,
			email: issuer.email,
			firstName: issuer.firstName,
			lastName: issuer.lastName,
			roles: ['SUPERADMIN'],
			assignedRoles: ['SUPERADMIN'],
			activeRole: 'SUPERADMIN'
		};

		const filters = parseCollectionFilters(
			new URL('http://localhost/report?date=2026-12-18&location=' + location.id)
		);

		const report = await getDailyCollection(actor, filters);
		expect(report.rows).toHaveLength(1);
		expect(report.rows[0].responsibleId).toBe(collector.id);
		expect(report.rows[0].responsible).toBe('Celia Caja');

		const legacy = await prisma.payment.create({
			data: {
				studentId: student.id,
				amount: '50.00',
				method: 'CASH',
				paidAt: new Date('2026-12-18T16:00:00Z')
			}
		});

		const legacyReceipt = await createReceiptForPayment(legacy.id, issuer.id);
		const legacyContext = await getReceiptDocumentContext(legacyReceipt.id);
		expect(legacyContext!.collectors).toEqual({ names: [], missing: true });

		const updated = await getDailyCollection(actor, filters);
		expect(updated.rows.find((r) => r.id === legacy.id)?.responsible).toBe(
			'Sin responsable registrado'
		);

		await prisma.$disconnect();
	}, 30000);
});
