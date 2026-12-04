import { COURSE_SHEET_CONDITIONS } from '$lib/academic/course-sheet-condition';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { savePreceptorCourseSheetGrades } from '$lib/server/academic/course-grade-sheet-save-service';
import { COURSE_SHEET_SLOTS } from '$lib/server/academic/course-grade-sheet';
import { fail, isHttpError, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';

import { requireRole } from '$lib/server/auth/authorization';
import { requirePermission } from '$lib/server/auth/permissions-granular';
import { getPreceptorScope } from '$lib/server/preceptor/preceptor-scope-service';
import { loadPreceptorCourseSheet } from '$lib/server/academic/course-grade-sheet-service';
export const load: PageServerLoad = async ({ locals, url }) => {
	if (!locals.user) {
		throw redirect(303, '/login');
	}

	requireRole(locals.user, ['PRECEPTOR']);
	await requirePermission(locals.user, 'GRADE', 'read');

	const { locationIds } = await getPreceptorScope(locals.user.id);

	return loadPreceptorCourseSheet(locationIds, url.searchParams.get('commissionId'));
};

export const actions: Actions = {
	saveGrades: async ({ locals, request }) => {
		if (!locals.user) {
			return fail(401, { error: 'Sesión no iniciada' });
		}

		requireRole(locals.user, ['PRECEPTOR']);
		await Promise.all([
			requirePermission(locals.user, 'GRADE', 'create'),
			requirePermission(locals.user, 'GRADE', 'update')
		]);

		const formData = await request.formData();
		const commissionId = String(formData.get('commissionId') ?? '').trim();

		const schema = z
			.array(
				z.object({
					enrollmentId: z.string().min(1).max(128),
					slot: z.enum(COURSE_SHEET_SLOTS),
					rawValue: z.string().max(32),
					expectedUpdatedAt: z.string().datetime().nullable(),
					expectedEvaluationId: z.string().min(1).max(128).nullable()
				})
			)
			.max(600);

		const conditionsSchema = z
			.array(
				z.object({
					enrollmentId: z.string().min(1).max(128),
					condition: z.enum(COURSE_SHEET_CONDITIONS).optional(),
					rawAttendance: z.string().max(16).optional(),
					expectedUpdatedAt: z.string().datetime()
				})
			)
			.max(600);
		let conditionChanges: z.infer<typeof conditionsSchema>;
		let changes: z.infer<typeof schema>;

		try {
			const parsed = schema.safeParse(JSON.parse(String(formData.get('grades') ?? '')));

			const parsedConditions = conditionsSchema.safeParse(
				JSON.parse(String(formData.get('conditions') ?? '[]'))
			);
			if (
				!parsed.success ||
				!parsedConditions.success ||
				!commissionId ||
				(!parsed.data.length && !parsedConditions.data.length)
			) {
				return fail(400, { error: 'Los cambios enviados no son válidos' });
			}

			changes = parsed.data;
			conditionChanges = parsedConditions.data;
		} catch {
			return fail(400, { error: 'No se pudo interpretar la carga de notas' });
		}

		const { locationIds } = await getPreceptorScope(locals.user.id);

		try {
			const result = await savePreceptorCourseSheetGrades({
				commissionId,
				userId: locals.user.id,
				allowedLocationIds: locationIds,
				changes,
				conditionChanges
			});

			return {
				success: `${result.saved} calificaciones guardadas correctamente${result.savedConditions !== undefined ? ` · ${result.savedConditions} condiciones guardadas` : ''}${result.savedAttendance !== undefined ? ` · ${result.savedAttendance} porcentajes de asistencia guardados` : ''}`
			};
		} catch (caught) {
			if (
				caught instanceof Prisma.PrismaClientKnownRequestError &&
				caught.code === 'P2021' &&
				String(caught.meta?.table ?? '').includes('course_sheet_cells')
			) {
				return fail(503, {
					error: 'La planilla todavía necesita la migración de base de datos.'
				});
			}

			if (isHttpError(caught)) {
				return fail(caught.status, { error: caught.body.message });
			}

			if (
				caught instanceof Prisma.PrismaClientKnownRequestError &&
				['P2002', 'P2034'].includes(caught.code)
			) {
				return fail(409, {
					error: 'Hubo un conflicto de edición. Recargá la planilla.'
				});
			}

			if (
				caught instanceof Error &&
				/celda|nota|escala|calificación|Ingresá/i.test(caught.message)
			) {
				return fail(400, { error: caught.message });
			}

			console.error('Error al guardar planilla de cursada:', caught);

			return fail(500, {
				error: 'No se pudieron guardar las calificaciones'
			});
		}
	}
};
