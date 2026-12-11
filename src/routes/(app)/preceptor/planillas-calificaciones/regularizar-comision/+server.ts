import { error, isHttpError, json } from '@sveltejs/kit';
import { z } from 'zod';
import type { RequestHandler } from './$types';
import { hasPermission } from '$lib/server/auth/permissions-granular';
import { getPreceptorScope } from '$lib/server/preceptor/preceptor-scope-service';
import {
	loadCourseSheetCommissionOptions,
	regularizeCourseSheetCommission
} from '$lib/server/academic/course-sheet-commission-service';
const id = z.string().trim().min(1).max(200);
const query = z.object({ careerId: id, subjectId: id });
const command = query.extend({
	locationId: id,
	planId: id,
	termId: id,
	maxCapacity: z.number().int().min(1).max(500)
});
async function access(user: App.Locals['user']) {
	if (!user) throw error(401, 'Sesión no iniciada');
	if (user.activeRole !== 'PRECEPTOR' || !user.roles.includes('PRECEPTOR'))
		throw error(403, 'Rol no autorizado');
	// Delegación específica de Preceptoría: no concede SUBJECT_COMMISSION:create global.
	const [gradeRead, commissionRead, enrollmentRead, enrollmentCreate, scope] = await Promise.all([
		hasPermission('PRECEPTOR', 'GRADE', 'read'),
		hasPermission('PRECEPTOR', 'SUBJECT_COMMISSION', 'read'),
		hasPermission('PRECEPTOR', 'SUBJECT_ENROLLMENT', 'read'),
		hasPermission('PRECEPTOR', 'SUBJECT_ENROLLMENT', 'create'),
		getPreceptorScope(user.id)
	]);
	if (!gradeRead || !commissionRead || !enrollmentRead || !enrollmentCreate)
		throw error(
			403,
			'No tenés permiso para regularizar planillas. Solicitá a SUPERADMIN habilitar el alta de inscripciones de Preceptoría.'
		);
	return { userId: user.id, allowedLocationIds: scope.locationIds };
}
const headers = { 'Cache-Control': 'private, no-store' };
function failure(cause: unknown) {
	if (isHttpError(cause))
		return json({ message: cause.body.message }, { status: cause.status, headers });
	console.error('Regularización de comisión:', cause);
	return json(
		{ message: 'No se pudo regularizar. Volvé a consultar antes de reintentar.' },
		{ status: 500, headers }
	);
}
export const GET: RequestHandler = async ({ locals, url }) => {
	try {
		const a = await access(locals.user);
		const p = query.safeParse(Object.fromEntries(url.searchParams));
		if (!p.success) throw error(400, 'Solicitud inválida');
		return json(await loadCourseSheetCommissionOptions({ ...a, ...p.data }), { headers });
	} catch (cause) {
		return failure(cause);
	}
};
export const POST: RequestHandler = async ({ locals, url, request }) => {
	try {
		if (
			request.headers.get('origin') !== url.origin ||
			!request.headers.get('content-type')?.startsWith('application/json')
		)
			throw error(403, 'Origen no autorizado');
		const a = await access(locals.user);
		const p = command.safeParse(await request.json().catch(() => null));
		if (!p.success) throw error(400, 'Solicitud inválida');
		return json(await regularizeCourseSheetCommission({ ...a, ...p.data }), { headers });
	} catch (cause) {
		return failure(cause);
	}
};
