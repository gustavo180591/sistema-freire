import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RoleCode } from '@prisma/client';
import { prisma } from '$lib/server/db/prisma';
import { getDailyCollection, parseCollectionFilters } from './daily-collection-service';
import { generateDailyCollectionPdf } from './daily-collection-pdf';
import { getCollectionArchive } from './collection-archive-service';

const URL_TEST = 'postgresql://freire_test:freire_test@127.0.0.1:55441/freire_report_test';
const enabled = process.env.FREIRE_DAILY_COLLECTION_INTEGRATION === '1';

function actor(id: string, role: RoleCode): App.SessionUser {
	return {
		id,
		email: 'test@example.test',
		firstName: 'Test',
		lastName: 'Finanzas',
		roles: [role],
		assignedRoles: [role],
		activeRole: role
	};
}

describe.skipIf(!enabled)('Recaudación diaria PostgreSQL aislado', () => {
	let locationA: string;
	let locationB: string;
	let userId: string;
	const day = '2026-12-18';

	beforeAll(async () => {
		if (process.env.DATABASE_URL !== URL_TEST) throw new Error('Solo base de pruebas autorizada');
		const db = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_database() AS name`;
		if (db[0]?.name !== 'freire_report_test') throw new Error('Base no autorizada');
		const tag = randomUUID().slice(0, 8);
		const [a, b] = await Promise.all([
			prisma.location.create({ data: { code: 'A-' + tag, name: 'Alem ' + tag } }),
			prisma.location.create({ data: { code: 'B-' + tag, name: 'Capioví ' + tag } })
		]);
		locationA = a.id;
		locationB = b.id;
		const user = await prisma.user.create({
			data: {
				email: 'fin-' + tag + '@example.test',
				firstName: 'Yesi',
				lastName: 'Prueba',
				passwordHash: 'test'
			}
		});
		userId = user.id;
		await prisma.userLocationPermission.create({ data: { userId, locationId: a.id } });
		await prisma.permission.upsert({
			where: { roleCode_entity: { roleCode: 'SECRETARIA', entity: 'FINANCIAL_REPORT' } },
			create: { roleCode: 'SECRETARIA', entity: 'FINANCIAL_REPORT', canRead: true },
			update: { canRead: true }
		});
		const studentUser = await prisma.user.create({
			data: {
				email: 'student-' + tag + '@example.test',
				firstName: 'Ana',
				lastName: 'Acosta',
				passwordHash: 'test'
			}
		});
		const career = await prisma.career.create({
			data: { code: tag, name: 'Carrera prueba', durationYears: 4 }
		});
		const student = await prisma.student.create({
			data: {
				userId: studentUser.id,
				dni: 'TEST-' + tag,
				firstName: 'Ana',
				lastName: 'Acosta',
				careerId: career.id,
				locationId: a.id
			}
		});
		const term = await prisma.academicTerm.create({
			data: {
				code: tag,
				name: 'Ciclo prueba',
				year: 2026,
				termType: 'ANUAL',
				startDate: new Date('2026-03-01T00:00:00Z'),
				endDate: new Date('2026-12-31T23:59:59Z')
			}
		});
		const monthly = await prisma.chargeConcept.create({
			data: { code: 'CUOTA_MENSUAL', name: 'Cuota mensual' }
		});
		const enrollment = await prisma.chargeConcept.create({
			data: { code: 'INSCRIPCION', name: 'Inscripción' }
		});
		const charge = await prisma.studentCharge.create({
			data: {
				studentId: student.id,
				conceptId: monthly.id,
				academicTermId: term.id,
				periodLabel: '2026-12',
				amount: '100.10',
				finalAmount: '100.10'
			}
		});
		const enrollmentCharge = await prisma.studentCharge.create({
			data: {
				studentId: student.id,
				conceptId: enrollment.id,
				academicTermId: term.id,
				periodLabel: '2026',
				amount: '50.20',
				finalAmount: '50.20'
			}
		});
		const receipt = await prisma.receipt.create({
			data: {
				receiptNumber: 1,
				receiptYear: 2026,
				pointOfSale: '0001',
				locationId: a.id,
				locationName: a.name,
				studentId: student.id,
				studentName: 'Ana Acosta',
				totalAmount: '150.30',
				paymentMethod: 'CASH',
				issuedBy: user.id,
				issuedByName: 'Yesi Prueba'
			}
		});
		const otherReceipt = await prisma.receipt.create({
			data: {
				receiptNumber: 1,
				receiptYear: 2026,
				pointOfSale: '0001',
				locationId: b.id,
				locationName: b.name,
				studentId: student.id,
				studentName: 'Ana Acosta',
				totalAmount: '999.00',
				paymentMethod: 'BANK_TRANSFER',
				issuedBy: user.id,
				issuedByName: 'Yesi Prueba'
			}
		});
		async function payment(
			amount: string,
			paidAt: string,
			method: 'CASH' | 'QR' | 'BANK_TRANSFER' | 'SCHOLARSHIP',
			extra: { receiptId?: string; isCancelled?: boolean; cancelledAt?: Date } = {}
		) {
			return prisma.payment.create({
				data: {
					studentId: student.id,
					amount,
					paidAt: new Date(paidAt),
					method,
					userId: user.id,
					...extra
				}
			});
		}
		const mixed = await payment('150.30', '2026-12-18T03:00:00Z', 'CASH', {
			receiptId: receipt.id
		});
		await prisma.paymentAllocation.createMany({
			data: [
				{ paymentId: mixed.id, chargeId: charge.id, amount: '100.10' },
				{ paymentId: mixed.id, chargeId: enrollmentCharge.id, amount: '50.20' }
			]
		});
		const qr = await payment('20.20', '2026-12-19T02:59:59Z', 'QR');
		await prisma.paymentAllocation.create({
			data: { paymentId: qr.id, chargeId: charge.id, amount: '20.20' }
		});
		const other = await payment('999.00', '2026-12-18T12:00:00Z', 'BANK_TRANSFER', {
			receiptId: otherReceipt.id
		});
		await prisma.paymentAllocation.create({
			data: { paymentId: other.id, chargeId: charge.id, amount: '999.00' }
		});
		for (const time of ['2026-12-18T02:59:59Z', '2026-12-19T03:00:00Z']) {
			const p = await payment('5.00', time, 'CASH');
			await prisma.paymentAllocation.create({
				data: { paymentId: p.id, chargeId: charge.id, amount: '5.00' }
			});
		}
		const cancelled = await payment('10.00', '2026-12-17T12:00:00Z', 'CASH', {
			isCancelled: true,
			cancelledAt: new Date('2026-12-18T15:00:00Z')
		});
		await prisma.paymentAllocation.create({
			data: { paymentId: cancelled.id, chargeId: charge.id, amount: '10.00' }
		});
		const scholarship = await payment('200.00', '2026-12-18T15:00:00Z', 'SCHOLARSHIP');
		await prisma.paymentAllocation.create({
			data: { paymentId: scholarship.id, chargeId: charge.id, amount: '200.00' }
		});
		await prisma.payment.create({
			data: {
				studentId: student.id,
				amount: '25.00',
				method: 'CASH',
				paidAt: new Date('2026-12-20T15:00:00Z'),
				receiptId: receipt.id
			}
		});
	});

	function filters(query = '') {
		return parseCollectionFilters(new URL('http://localhost/report?date=' + day + query));
	}

	it('suma importes imputados, respeta límites de fecha y excluye becas y anulados', async () => {
		const result = await getDailyCollection(
			actor(userId, 'SECRETARIA'),
			filters('&concept=monthly')
		);
		expect(result.summary.total).toBe('120.30');
		expect(result.summary.count).toBe(2);
		expect(result.rows.every((r) => r.locationId === locationA)).toBe(true);
		expect(result.cancellations).toHaveLength(1);
		expect(result.cancellations[0].amount).toBe('10.00');
		expect(result.rows.find((r) => r.method === 'QR')?.locationFromRecord).toBe(false);
	});

	it('incluye todos los conceptos en el total predeterminado sin duplicar pagos mixtos', async () => {
		const result = await getDailyCollection(actor(userId, 'SECRETARIA'), filters());
		expect(result.summary.total).toBe('170.50');
		expect(result.summary.count).toBe(2);
	});

	it('no confunde al emisor del recibo con el cobrador', async () => {
		const result = await getDailyCollection(
			actor(userId, 'SECRETARIA'),
			parseCollectionFilters(new URL('http://localhost/report?date=2026-12-20'))
		);
		expect(result.rows[0].responsible).toBe('Sin responsable registrado');
		expect(result.rows[0].responsibleId).toBeNull();
	});

	it('agrupa el historial y respeta los permisos por sede', async () => {
		const archive = await getCollectionArchive(actor(userId, 'SECRETARIA'), locationA);
		const day = archive.months
			.flatMap((month) => month.days)
			.find((entry) => entry.day === '2026-12-18');

		expect(day).toMatchObject({ count: 2, total: '170.50' });

		await expect(
			getCollectionArchive(actor(userId, 'SECRETARIA'), locationB)
		).rejects.toMatchObject({ status: 403 });
	});

	it('respeta la sede histórica del recibo y rechaza acceso a otra sede', async () => {
		await expect(
			getDailyCollection(actor(userId, 'SECRETARIA'), filters('&location=' + locationB))
		).rejects.toMatchObject({ status: 403 });
		const global = await getDailyCollection(
			actor(userId, 'SUPERADMIN'),
			filters('&location=' + locationB)
		);
		expect(global.summary.total).toBe('999.00');
		expect(global.rows[0].locationId).toBe(locationB);
	});

	it('filtra medios y conceptos y genera un PDF de varias páginas', async () => {
		const result = await getDailyCollection(
			actor(userId, 'SECRETARIA'),
			filters('&concept=all&method=CASH')
		);
		expect(result.summary.total).toBe('150.30');
		const repeated = { ...result, rows: Array.from({ length: 100 }, () => result.rows[0]) };
		const pdf = await generateDailyCollectionPdf(repeated);
		expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
		expect(pdf.toString('latin1')).toContain('/Subtype /Image');
		expect((pdf.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length).toBeGreaterThan(1);
	});

	it('rechaza filtros inválidos y usuarios sin permiso', async () => {
		expect(() => filters('&method=INVALID')).toThrow();
		expect(() => filters('&concept=INVALID')).toThrow();
		await expect(getDailyCollection(actor(userId, 'ALUMNO'), filters())).rejects.toMatchObject({
			status: 403
		});
	});

	afterAll(async () => {
		await prisma.$disconnect();
	});
});
