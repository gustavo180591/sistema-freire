import { error } from '@sveltejs/kit';
import type { Prisma } from '@prisma/client';
import { prisma } from '$lib/server/db/prisma';
import { getUserAllowedLocationIds } from '$lib/server/auth/authorization';
import { requirePermission } from '$lib/server/auth/permissions-granular';
import {
	COLLECTION_METHODS,
	COLLECTION_CONCEPTS,
	collectionDate,
	collectionDayBounds,
	selectCollectionAllocations,
	summarizeCollection,
	type CollectionConceptFilter,
	type CollectionConcept,
	type CollectionMethod,
	type CollectionRow
} from '$lib/financial/daily-collection';

export function parseCollectionFilters(url: URL) {
	const day = url.searchParams.get('date') || collectionDate();
	if (!collectionDayBounds(day)) throw error(400, 'Fecha inválida');
	const locationId = url.searchParams.get('location') || '';
	const method = url.searchParams.get('method') || '';
	const concept = url.searchParams.get('concept') || 'all';
	const responsibleId = url.searchParams.get('responsible') || '';
	if (
		locationId.length > 200 ||
		responsibleId.length > 200 ||
		(method && !Object.hasOwn(COLLECTION_METHODS, method)) ||
		(concept !== 'all' && !Object.hasOwn(COLLECTION_CONCEPTS, concept))
	)
		throw error(400, 'Filtros inválidos');
	return {
		day,
		locationId,
		method: method as CollectionMethod | '',
		concept: concept as CollectionConceptFilter,
		responsibleId
	};
}

export type CollectionFilters = ReturnType<typeof parseCollectionFilters>;

const paymentSelect = {
	id: true,
	amount: true,
	method: true,
	paidAt: true,
	isCancelled: true,
	cancelledAt: true,
	userId: true,
	student: { select: { firstName: true, lastName: true, locationId: true } },
	user: { select: { firstName: true, lastName: true } },
	receipt: {
		select: {
			receiptNumber: true,
			receiptYear: true,
			pointOfSale: true,
			locationId: true,
			locationName: true,
			status: true,
			issuedBy: true,
			issuedByName: true
		}
	},
	allocations: {
		select: {
			amount: true,
			charge: { select: { periodLabel: true, concept: { select: { code: true, name: true } } } },
			installment: {
				select: {
					installmentNumber: true,
					agreement: { select: { agreementNumber: true, agreementYear: true } }
				}
			}
		}
	}
} satisfies Prisma.PaymentSelect;

export async function getDailyCollection(
	user: NonNullable<App.Locals['user']>,
	filters: CollectionFilters
) {
	await requirePermission(user, 'FINANCIAL_REPORT', 'read');
	const allowedIds = await getUserAllowedLocationIds(user);
	if (filters.locationId && !allowedIds.includes(filters.locationId)) {
		throw error(403, 'No tenés acceso a esa sede');
	}
	const locations = await prisma.location.findMany({
		where: { id: { in: allowedIds } },
		select: { id: true, name: true },
		orderBy: { name: 'asc' }
	});
	const ids = filters.locationId ? [filters.locationId] : locations.map((l) => l.id);
	const names = new Map(locations.map((l) => [l.id, l.name]));
	const bounds = collectionDayBounds(filters.day);
	if (!bounds) throw error(400, 'Fecha inválida');
	const range = { gte: bounds.start, lt: bounds.end };
	// La sede del recibo conserva la asignación al emitirlo. Los registros
	// antiguos sin sede se identifican por la sede actual del legajo.
	const where: Prisma.PaymentWhereInput = {
		method: { not: 'SCHOLARSHIP' },
		AND: [
			{
				OR: [
					{ receipt: { is: { locationId: { in: ids } } } },
					{ receipt: { is: null }, student: { locationId: { in: ids } } },
					{ receipt: { is: { locationId: null } }, student: { locationId: { in: ids } } }
				]
			},
			{
				OR: [
					{ isCancelled: false, paidAt: range },
					{ isCancelled: true, cancelledAt: range },
					{ isCancelled: true, cancelledAt: null, paidAt: range }
				]
			}
		]
	};
	const payments = await prisma.payment.findMany({
		where,
		select: paymentSelect,
		orderBy: [{ paidAt: 'asc' }, { id: 'asc' }]
	});
	const all: Array<CollectionRow & { cancelled: boolean }> = [];
	for (const p of payments) {
		if (!Object.hasOwn(COLLECTION_METHODS, p.method)) continue;
		const locationId = p.receipt?.locationId ?? p.student.locationId;
		if (!locationId || !names.has(locationId)) continue;
		const allocation = selectCollectionAllocations(
			p.amount.toFixed(2),
			p.allocations.flatMap<{
				amount: string;
				category: CollectionConcept;
				label: string;
			}>((a) => {
				if (a.charge) {
					const category =
						a.charge.concept.code === 'CUOTA_MENSUAL'
							? ('monthly' as const)
							: a.charge.concept.code === 'INSCRIPCION'
								? ('enrollment' as const)
								: ('other' as const);
					return [
						{
							amount: a.amount.toFixed(2),
							category,
							label: a.charge.concept.name + ' · ' + a.charge.periodLabel
						}
					];
				}
				if (a.installment)
					return [
						{
							amount: a.amount.toFixed(2),
							category: 'agreement' as const,
							label:
								'Convenio ' +
								a.installment.agreement.agreementNumber +
								'/' +
								a.installment.agreement.agreementYear +
								' · cuota ' +
								a.installment.installmentNumber
						}
					];
				return [];
			}),
			filters.concept
		);
		if (!allocation) continue;
		const responsible =
			p.receipt?.issuedBy === p.userId && p.receipt.issuedByName
				? p.receipt.issuedByName
				: p.user
					? p.user.firstName + ' ' + p.user.lastName
					: p.receipt?.issuedByName
						? p.receipt.issuedByName + ' (emisor del recibo)'
						: 'Sin identificar';
		all.push({
			id: p.id,
			student: p.student.lastName + ', ' + p.student.firstName,
			locationId,
			locationName: (p.receipt?.locationId && p.receipt.locationName) || names.get(locationId)!,
			locationFromRecord: Boolean(p.receipt?.locationId),
			receipt: p.receipt
				? (p.receipt.pointOfSale ? p.receipt.pointOfSale + '-' : '') +
					p.receipt.receiptNumber.toString().padStart(8, '0') +
					'/' +
					p.receipt.receiptYear
				: null,
			receiptCancelled: p.receipt?.status === 'CANCELLED',
			responsibleId: p.userId ?? p.receipt?.issuedBy ?? null,
			responsible,
			method: p.method as CollectionMethod,
			amount: allocation.amount,
			concepts: allocation.concepts,
			paidAt: p.paidAt.toISOString(),
			cancelledAt: p.cancelledAt?.toISOString() ?? null,
			cancelled: p.isCancelled
		});
	}
	const collator = new Intl.Collator('es-AR', { sensitivity: 'base' });
	const responsibles = [
		...new Map(
			all.filter((r) => r.responsibleId).map((r) => [r.responsibleId!, r.responsible])
		).entries()
	]
		.map(([id, name]) => ({ id, name }))
		.sort((a, b) => collator.compare(a.name, b.name));
	const filtered = all.filter(
		(r) =>
			(!filters.method || r.method === filters.method) &&
			(!filters.responsibleId || r.responsibleId === filters.responsibleId)
	);
	filtered.sort((a, b) => collator.compare(a.student, b.student) || a.id.localeCompare(b.id));
	const rows = filtered.filter((r) => !r.cancelled);
	const cancellations = filtered.filter((r) => r.cancelled);
	return {
		filters,
		locations,
		responsibles,
		rows,
		cancellations,
		summary: summarizeCollection(rows)
	};
}

export type DailyCollection = Awaited<ReturnType<typeof getDailyCollection>>;
