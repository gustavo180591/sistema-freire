import { AuditAction, EvaluationType, GradingMode } from '@prisma/client';
import { error } from '@sveltejs/kit';

import { prisma } from '$lib/server/db/prisma';
import { auditLog } from '$lib/server/audit';
import { resolveCourseSheetColumns } from './course-grade-sheet';

export const COURSE_SHEET_COLUMN_SLOTS = [
	'practical1',
	'partial1',
	'recovery1',
	'practical2',
	'partial2',
	'recovery2'
] as const;

export type CourseSheetColumnSlot = (typeof COURSE_SHEET_COLUMN_SLOTS)[number];

const COLUMN_DEFINITIONS = {
	practical1: {
		title: 'Trabajo práctico 1',
		type: EvaluationType.TRABAJO_PRACTICO,
		parent: null
	},
	partial1: {
		title: 'Primer parcial',
		type: EvaluationType.PARCIAL,
		parent: null
	},
	recovery1: {
		title: 'Recuperatorio del primer parcial',
		type: EvaluationType.RECUPERATORIO,
		parent: 'partial1'
	},
	practical2: {
		title: 'Trabajo práctico 2',
		type: EvaluationType.TRABAJO_PRACTICO,
		parent: null
	},
	partial2: {
		title: 'Segundo parcial',
		type: EvaluationType.PARCIAL,
		parent: null
	},
	recovery2: {
		title: 'Recuperatorio del segundo parcial',
		type: EvaluationType.RECUPERATORIO,
		parent: 'partial2'
	}
} as const;

export function isCourseSheetColumnSlot(value: string): value is CourseSheetColumnSlot {
	return COURSE_SHEET_COLUMN_SLOTS.some((slot) => slot === value);
}

function parseEvaluationDate(value: string): Date {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
		throw error(400, 'Ingresá una fecha válida');
	}

	const date = new Date(`${value}T12:00:00.000Z`);

	if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
		throw error(400, 'La fecha ingresada no existe');
	}

	return date;
}

export async function createCourseSheetColumn(input: {
	commissionId: string;
	slot: CourseSheetColumnSlot;
	date: string;
	userId: string;
	allowedLocationIds: string[];
}) {
	const { commissionId, slot, date, userId, allowedLocationIds } = input;

	if (allowedLocationIds.length === 0) {
		throw error(403, 'No tenés sedes asignadas');
	}

	const evaluationDate = parseEvaluationDate(date);
	const definition = COLUMN_DEFINITIONS[slot];

	return prisma.$transaction(async (tx) => {
		// Serializa la preparación de columnas de una misma comisión.
		await tx.$queryRaw`
			SELECT pg_advisory_xact_lock(hashtext(${commissionId}))::text AS lock_result
		`;

		const commission = await tx.subjectCommission.findFirst({
			where: {
				id: commissionId,
				active: true,
				locationId: { in: allowedLocationIds }
			},
			select: {
				subjectId: true,
				careerId: true,
				locationId: true,
				academicTerm: {
					select: {
						year: true,
						startDate: true,
						endDate: true
					}
				}
			}
		});

		if (!commission) {
			throw error(403, 'Comisión inexistente o fuera de tu sede');
		}

		if (!commission.academicTerm) {
			throw error(400, 'La comisión necesita un período académico para registrar evaluaciones');
		}

		const dateText = evaluationDate.toISOString().slice(0, 10);
		const start = commission.academicTerm.startDate.toISOString().slice(0, 10);
		const end = commission.academicTerm.endDate.toISOString().slice(0, 10);

		if (dateText < start || dateText > end) {
			throw error(400, 'La fecha debe pertenecer al período académico de la comisión');
		}

		const evaluations = await tx.evaluation.findMany({
			where: {
				commissionId,
				type: {
					in: [
						EvaluationType.TRABAJO_PRACTICO,
						EvaluationType.PARCIAL,
						EvaluationType.RECUPERATORIO,
						EvaluationType.INTEGRADOR,
						EvaluationType.OTRO
					]
				}
			},
			select: {
				id: true,
				title: true,
				type: true,
				evaluationDate: true,
				parentEvaluationId: true
			}
		});

		const { columns } = resolveCourseSheetColumns(evaluations);

		if (columns[slot]) {
			throw error(409, 'Esta columna ya tiene una evaluación asociada. Actualizá la planilla.');
		}

		const parent = definition.parent ? columns[definition.parent] : null;

		if (definition.parent && !parent) {
			throw error(400, 'Primero tenés que registrar el parcial correspondiente');
		}

		if (parent && evaluationDate < parent.evaluationDate) {
			throw error(400, 'El recuperatorio no puede ser anterior al parcial');
		}

		const created = await tx.evaluation.create({
			data: {
				subjectId: commission.subjectId,
				commissionId,
				careerId: commission.careerId,
				locationId: commission.locationId,
				title: definition.title,
				type: definition.type,
				evaluationDate,
				parentEvaluationId: parent?.id ?? null,
				createdByUserId: userId,
				gradingMode: GradingMode.NUMERIC,
				maxScore: 10,
				participatesInAverage: definition.type !== EvaluationType.RECUPERATORIO
			},
			select: {
				id: true,
				title: true
			}
		});

		await auditLog(
			{
				action: AuditAction.CREATE,
				entityType: 'Evaluation',
				entityId: created.id,
				userId,
				description: `Preparó la columna "${created.title}" desde la planilla de cursada`,
				metadata: {
					commissionId,
					slot,
					evaluationDate: dateText,
					parentEvaluationId: parent?.id ?? null
				}
			},
			tx
		);

		return created;
	});
}
