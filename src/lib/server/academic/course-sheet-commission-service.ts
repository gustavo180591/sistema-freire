import { Prisma } from '@prisma/client';
import { error } from '@sveltejs/kit';
import { prisma } from '$lib/server/db/prisma';
import { auditLog } from '$lib/server/audit';

type Scope = { userId: string; allowedLocationIds: string[]; careerId: string; subjectId: string };
type Choice = Scope & { locationId: string; planId: string; termId: string; maxCapacity: number };

async function readOptions(db: Prisma.TransactionClient, input: Scope) {
	const career = await db.career.findFirst({
		where: { id: input.careerId, active: true },
		select: { id: true, name: true, code: true }
	});
	const subject = await db.subject.findFirst({
		where: { id: input.subjectId, active: true },
		select: { id: true, name: true, code: true, yearLevel: true }
	});
	if (!career || !subject) throw error(404, 'Carrera o materia activa no encontrada');
	const locations = await db.location.findMany({
		where: {
			id: { in: input.allowedLocationIds },
			active: true,
			careers: { some: { careerId: career.id } },
			userPermissions: { some: { userId: input.userId } }
		},
		select: { id: true, name: true, code: true },
		orderBy: { name: 'asc' }
	});
	if (!locations.length) throw error(403, 'La carrera no está habilitada en tus sedes autorizadas');
	const plans = await db.studyPlan.findMany({
		where: { careerId: career.id, active: true, subjects: { some: { subjectId: subject.id } } },
		select: { id: true, name: true, version: true, durationYears: true },
		orderBy: [{ isDefault: 'desc' }, { version: 'desc' }]
	});
	if (!plans.length)
		throw error(
			409,
			'La materia no pertenece a un plan activo. Revisá la configuración curricular.'
		);
	const curricular = await db.careerSubject.findUnique({
		where: { careerId_subjectId: { careerId: career.id, subjectId: subject.id } },
		select: { yearLevel: true }
	});
	const year = curricular?.yearLevel ?? subject.yearLevel;
	const terms = await db.academicTerm.findMany({
		where: {
			active: true,
			OR: [{ locationId: null }, { locationId: { in: locations.map((l) => l.id) } }]
		},
		select: { id: true, name: true, year: true, locationId: true },
		orderBy: [{ year: 'desc' }, { name: 'asc' }]
	});
	const commissions = await db.subjectCommission.findMany({
		where: {
			careerId: career.id,
			subjectId: subject.id,
			locationId: { in: locations.map((l) => l.id) },
			academicTermId: { in: terms.map((t) => t.id) }
		},
		select: { id: true, locationId: true, academicTermId: true, studyPlanId: true, active: true }
	});
	const options = locations.flatMap((location) =>
		terms
			.filter((t) => t.locationId === null || t.locationId === location.id)
			.flatMap((term) =>
				plans
					.filter((p) => year >= 1 && year <= p.durationYears)
					.map((plan) => {
						const matches = commissions.filter(
							(c) => c.locationId === location.id && c.academicTermId === term.id
						);
						const existing =
							matches.length === 1 &&
							matches[0].active &&
							(matches[0].studyPlanId === plan.id ||
								(matches[0].studyPlanId === null && plans.length === 1))
								? matches[0].id
								: null;
						return {
							locationId: location.id,
							locationName: location.name,
							locationCode: location.code,
							planId: plan.id,
							planName: plan.name,
							planVersion: plan.version,
							termId: term.id,
							termName: term.name,
							academicYear: term.year,
							existingCommissionId: existing,
							blocked: matches.length > 0 && !existing
						};
					})
			)
	);
	return { career, subject, year, options };
}
export async function loadCourseSheetCommissionOptions(input: Scope) {
	return prisma.$transaction((tx) => readOptions(tx, input), {
		isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead
	});
}
function normalizeCode(value: string) {
	return value
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.toUpperCase()
		.replace(/[^A-Z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '');
}
export async function regularizeCourseSheetCommission(input: Choice) {
	if (!Number.isInteger(input.maxCapacity) || input.maxCapacity < 1 || input.maxCapacity > 500)
		throw error(400, 'Cupo inválido (1 a 500)');
	try {
		return await prisma.$transaction(
			async (tx) => {
				// Verificar nuevamente las relaciones y la oferta vigente dentro de la transacción.
				const { career, subject, year, options } = await readOptions(tx, input);
				const option = options.find(
					(o) =>
						o.locationId === input.locationId &&
						o.planId === input.planId &&
						o.termId === input.termId
				);
				if (!option) throw error(403, 'La sede, plan o ciclo no está autorizado o no está vigente');
				if (option.existingCommissionId)
					return { commissionId: option.existingCommissionId, created: false };
				if (option.blocked)
					throw error(
						409,
						'Hay comisiones existentes incompatibles o inactivas. Revisalas antes de regularizar.'
					);
				// No crear una planilla aparentemente vacía si ya hay inscripciones sin comisión.
				const unlinked = await tx.subjectEnrollment.count({
					where: {
						subjectId: subject.id,
						commissionId: null,
						status: { in: ['ACTIVE', 'PENDING'] },
						student: { careerId: career.id, locationId: option.locationId },
						OR: [
							{ academicTermId: option.termId },
							{ academicTermId: null, academicYear: option.academicYear }
						]
					}
				});
				if (unlinked)
					throw error(
						409,
						`Hay ${unlinked} inscripciones activas o pendientes sin comisión. Requieren revisión antes de habilitar la planilla.`
					);
				const code = normalizeCode(
					`${career.code}-${year}-A-${subject.code}-${option.locationCode}-${option.academicYear}-${option.termName}`
				);
				const collision = await tx.subjectCommission.findUnique({
					where: { code },
					select: { id: true }
				});
				if (collision)
					throw error(
						409,
						'El código institucional ya existe con otra configuración. Revisá las comisiones.'
					);
				const created = await tx.subjectCommission.create({
					data: {
						code,
						careerId: career.id,
						subjectId: subject.id,
						locationId: option.locationId,
						academicTermId: option.termId,
						studyPlanId: option.planId,
						active: true,
						maxCapacity: input.maxCapacity,
						currentEnrolled: 0,
						observations:
							'Comisión A regularizada desde Planillas de cursada; docente e inscripciones pendientes de asignación.'
					},
					select: { id: true }
				});
				await auditLog(
					{
						action: 'CREATE',
						entityType: 'SUBJECT_COMMISSION',
						entityId: created.id,
						userId: input.userId,
						description: 'Regularización de comisión desde Preceptoría',
						metadata: {
							careerId: career.id,
							subjectId: subject.id,
							locationId: option.locationId,
							studyPlanId: option.planId,
							academicTermId: option.termId,
							yearLevel: year,
							maxCapacity: input.maxCapacity,
							code,
							source: 'PRECEPTOR_COURSE_SHEET'
						}
					},
					tx
				);
				return { commissionId: created.id, created: true };
			},
			{ isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
		);
	} catch (cause) {
		if (
			cause instanceof Prisma.PrismaClientKnownRequestError &&
			['P2002', 'P2034'].includes(cause.code)
		)
			throw error(
				409,
				'Otra operación modificó las comisiones. Volvé a consultar antes de confirmar.'
			);
		throw cause;
	}
}
