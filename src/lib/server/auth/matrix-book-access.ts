import { error } from '@sveltejs/kit';
import { prisma } from '$lib/server/db/prisma';
import { getUserAllowedLocationIds } from './authorization';

/** Exclusivo del rol activo Secretaria, sin heredar alcance global de otros roles. */
export async function getMatrixBookScope(user: App.SessionUser) {
	if (user.activeRole !== 'SECRETARIA' || !user.roles.includes('SECRETARIA')) {
		throw error(403, 'No tenés permiso para acceder al Libro Matriz');
	}
	return { locationIds: await getUserAllowedLocationIds(user, { globalAccessRoles: [] }) };
}

export async function requireMatrixBookStudentAccess(user: App.SessionUser, studentId: string) {
	const { locationIds } = await getMatrixBookScope(user);
	const student = await prisma.student.findFirst({
		where: { id: studentId, locationId: { in: locationIds } },
		select: { id: true }
	});
	if (!student) throw error(403, 'No tenés acceso a este alumno');
}
