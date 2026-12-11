import { error, isHttpError, json } from '@sveltejs/kit';
import { z } from 'zod';
import type { RequestHandler } from './$types';
import { hasPermission } from '$lib/server/auth/permissions-granular';
import { getPreceptorScope } from '$lib/server/preceptor/preceptor-scope-service';
import {
	changeCourseSheetRoster,
	loadCourseSheetRoster
} from '$lib/server/academic/course-sheet-roster-service';

const operation = z.enum(['add', 'remove', 'restore']);
const id = z.string().trim().min(1).max(200);
const querySchema = z.object({
	commissionId: id,
	search: z.string().max(120).default(''),
	year: z.coerce.number().int().min(1).max(30).optional(),
	page: z.coerce.number().int().min(1).max(100000).default(1),
	operation: operation.optional()
});
const writeSchema = z.object({
	commissionId: id,
	operation,
	changes: z
		.array(z.object({ studentId: id, expectedUpdatedAt: z.string().datetime().nullable() }))
		.min(1)
		.max(60),
	reason: z.string().trim().max(500).default('')
});

async function getAccess(user: App.Locals['user']) {
	if (!user) throw error(401, 'Sesión no iniciada');
	if (user.activeRole !== 'PRECEPTOR' || !user.roles.includes('PRECEPTOR'))
		throw error(403, 'Rol no autorizado');
	const [read, gradeRead, canCreate, canUpdate, scope] = await Promise.all([
		hasPermission('PRECEPTOR', 'SUBJECT_ENROLLMENT', 'read'),
		hasPermission('PRECEPTOR', 'GRADE', 'read'),
		hasPermission('PRECEPTOR', 'SUBJECT_ENROLLMENT', 'create'),
		hasPermission('PRECEPTOR', 'SUBJECT_ENROLLMENT', 'update'),
		getPreceptorScope(user.id)
	]);
	if (!read || !gradeRead) throw error(403, 'No tenés permiso para consultar inscripciones');
	return { userId: user.id, allowedLocationIds: scope.locationIds, canCreate, canUpdate };
}
function failure(cause: unknown) {
	if (isHttpError(cause)) return json({ message: cause.body.message }, { status: cause.status });
	console.error('Gestión de alumnos de planilla:', cause);
	return json(
		{ message: 'No se pudo completar la operación. Verificá la planilla antes de reintentar.' },
		{ status: 500 }
	);
}
export const GET: RequestHandler = async ({ locals, url }) => {
	try {
		const access = await getAccess(locals.user);
		const parsed = querySchema.safeParse(Object.fromEntries(url.searchParams));
		if (!parsed.success) throw error(400, 'Filtros inválidos');
		const result = await loadCourseSheetRoster({
			...parsed.data,
			allowedLocationIds: access.allowedLocationIds
		});
		return json(
			{ ...result, canCreate: access.canCreate, canUpdate: access.canUpdate },
			{ headers: { 'Cache-Control': 'private, no-store' } }
		);
	} catch (cause) {
		return failure(cause);
	}
};
export const POST: RequestHandler = async ({ locals, request, url }) => {
	try {
		if (
			request.headers.get('origin') !== url.origin ||
			!request.headers.get('content-type')?.startsWith('application/json')
		)
			throw error(403, 'Origen de solicitud no autorizado');
		const access = await getAccess(locals.user);
		const parsed = writeSchema.safeParse(await request.json().catch(() => null));
		if (!parsed.success) throw error(400, 'Solicitud inválida');
		if (parsed.data.operation === 'add' ? !access.canCreate : !access.canUpdate)
			throw error(403, 'No tenés permiso para realizar esta operación');
		const result = await changeCourseSheetRoster({
			...parsed.data,
			userId: access.userId,
			allowedLocationIds: access.allowedLocationIds
		});
		return json(result, { headers: { 'Cache-Control': 'private, no-store' } });
	} catch (cause) {
		return failure(cause);
	}
};
