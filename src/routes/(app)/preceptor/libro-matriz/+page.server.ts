import { AuditAction, Prisma } from '@prisma/client';
import { error, fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';

import { listMatrixBookStudents } from '$lib/server/academic/matrix-book-service';
import { requireRole } from '$lib/server/auth/authorization';
import { requirePermission } from '$lib/server/auth/permissions-granular';
import {
	getMatrixBookScope,
	requireMatrixBookStudentAccess
} from '$lib/server/auth/matrix-book-access';
import {
	resolveMatrixStudentYears,
	changeMatrixStudentYear,
	validMatrixYear
} from '$lib/academic/matrix-book-student-years';
import { prisma } from '$lib/server/db/prisma';

export const load: PageServerLoad = async ({ locals, url }) => {
	const user = locals.user;
	if (!user || user.activeRole !== 'SECRETARIA')
		throw error(403, 'No tenés permiso para acceder al Libro Matriz');
	requireRole(user, ['SECRETARIA']);
	await requirePermission(user, 'STUDENT', 'read');
	const scope = await getMatrixBookScope(user);
	const locations = await prisma.location.findMany({
		where: { id: { in: scope.locationIds }, active: true },
		select: { id: true, name: true },
		orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }]
	});
	const locationId = url.searchParams.get('locationId')?.trim() ?? '';
	if (locationId && !locations.some((location) => location.id === locationId))
		throw error(403, 'Sede no autorizada');
	const locationIds = locationId ? [locationId] : locations.map((location) => location.id);
	const search = (url.searchParams.get('q') ?? '').trim().slice(0, 100);
	const careerId = url.searchParams.get('careerId')?.trim() ?? '';
	const scopedStudents = { locationId: { in: locationIds } };
	const rawCareers = await prisma.career.findMany({
		where: {
			OR: [
				{ active: true, locations: { some: { locationId: { in: locationIds } } } },
				// No perder acceso a legajos históricos que ya estaban en el listado anterior.
				{ students: { some: scopedStudents } }
			]
		},
		select: {
			id: true,
			name: true,
			active: true,
			durationYears: true,
			locations: { where: { locationId: { in: locationIds } }, select: { locationId: true } },
			_count: { select: { students: { where: scopedStudents } } }
		},
		orderBy: [{ name: 'asc' }, { id: 'asc' }]
	});
	const careers = rawCareers.map((career) => ({
		id: career.id,
		name: career.name,
		durationYears: career.durationYears,
		enabled: career.active && career.locations.length > 0,
		enabledLocationIds: career.active ? career.locations.map((entry) => entry.locationId) : [],
		studentCount: career._count.students
	}));
	const selectedCareer = careers.find((career) => career.id === careerId) ?? null;
	if (careerId && !selectedCareer) throw error(404, 'Carrera no disponible en tus sedes');
	const duration = selectedCareer?.durationYears ?? 0;
	const rawYear = url.searchParams.get('year') ?? '1';
	const parsedYear = /^\d+$/.test(rawYear) ? Number(rawYear) : 1;
	const year = parsedYear === 0 || validMatrixYear(parsedYear, duration) ? parsedYear : 1;
	const [rawStudents, studyPlans] = await Promise.all([
		selectedCareer
			? listMatrixBookStudents({ search, careerId, locationIds })
			: Promise.resolve([]),
		selectedCareer
			? prisma.studyPlan.findMany({
					where: { active: true, careerId },
					select: { id: true, code: true, careerId: true, name: true },
					orderBy: [{ name: 'asc' }, { id: 'asc' }]
				})
			: Promise.resolve([])
	]);
	const students = rawStudents.map(({ matrixBookStudentYears, ...student }) => ({
		...student,
		years: resolveMatrixStudentYears(
			student.currentYear,
			matrixBookStudentYears[0]?.yearLevels,
			duration
		),
		yearVersion: matrixBookStudentYears[0]?.version ?? 0,
		canManageYears: Boolean(
			student.locationId && selectedCareer?.enabledLocationIds.includes(student.locationId)
		)
	}));
	const yearCounts = Array.from({ length: duration }, (_, i) => ({
		year: i + 1,
		count: students.filter((student) => student.years.includes(i + 1)).length
	}));
	const unassignedCount = students.filter((student) => student.years.length === 0).length;
	return {
		locations,
		careers,
		selectedCareer,
		studyPlans,
		yearCounts,
		unassignedCount,
		students: students.filter((student) =>
			year === 0 ? student.years.length === 0 : student.years.includes(year)
		),
		filters: { search, careerId, locationId, year }
	};
};

export const actions: Actions = {
	updateYearMembership: async ({ request, locals }) => {
		const user = locals.user;
		if (!user || user.activeRole !== 'SECRETARIA')
			throw error(403, 'No tenés permiso para modificar el Libro Matriz');
		requireRole(user, ['SECRETARIA']);
		await requirePermission(user, 'STUDENT', 'update');
		const scope = await getMatrixBookScope(user);
		const form = await request.formData();
		const studentId = String(form.get('studentId') ?? '').trim();
		const careerId = String(form.get('careerId') ?? '').trim();
		const operation = form.get('operation');
		const yearText = String(form.get('yearLevel') ?? '');
		const versionText = String(form.get('yearVersion') ?? '');
		const currentYearText = String(form.get('currentYear') ?? '');
		const yearLevel = Number(yearText);
		const version = Number(versionText);
		const baseYear = Number(currentYearText);
		if (
			!studentId ||
			studentId.length > 200 ||
			!careerId ||
			careerId.length > 200 ||
			(operation !== 'add' && operation !== 'remove') ||
			!/^\d+$/.test(yearText) ||
			!/^\d+$/.test(versionText) ||
			!/^-?\d+$/.test(currentYearText) ||
			!Number.isSafeInteger(yearLevel) ||
			!Number.isSafeInteger(version) ||
			version < 0 ||
			version >= 2147483647 ||
			!Number.isSafeInteger(baseYear)
		) {
			return fail(400, { yearError: 'Solicitud de año no válida.' });
		}
		try {
			return await prisma.$transaction(
				async (tx) => {
					const student = await tx.student.findFirst({
						where: { id: studentId, locationId: { in: scope.locationIds } },
						select: {
							id: true,
							careerId: true,
							locationId: true,
							currentYear: true,
							career: {
								select: {
									active: true,
									durationYears: true,
									locations: { select: { locationId: true } }
								}
							}
						}
					});
					if (!student) throw error(403, 'No tenés acceso a este alumno');
					if (
						student.careerId !== careerId ||
						!student.career.active ||
						!student.career.locations.some((entry) => entry.locationId === student.locationId)
					) {
						return fail(409, {
							yearError: 'La carrera no está habilitada para la sede del alumno o cambió.'
						});
					}
					const duration = student.career.durationYears;
					if (!validMatrixYear(yearLevel, duration))
						return fail(400, { yearError: 'El año no pertenece a la carrera.' });
					const key = { studentId, careerId };
					const saved = await tx.matrixBookStudentYears.findUnique({
						where: { studentId_careerId: key }
					});
					if ((saved?.version ?? 0) !== version || student.currentYear !== baseYear) {
						return fail(409, {
							yearError: 'El listado cambió. Recargá la página antes de continuar.'
						});
					}
					const previous = resolveMatrixStudentYears(
						student.currentYear,
						saved?.yearLevels,
						duration
					);
					const current = changeMatrixStudentYear(previous, yearLevel, operation, duration);
					if (
						previous.length === current.length &&
						previous.every((value, index) => value === current[index])
					) {
						return { yearSuccess: true, message: 'El alumno ya tiene esa configuración.' };
					}
					await tx.matrixBookStudentYears.upsert({
						where: { studentId_careerId: key },
						create: { ...key, yearLevels: current },
						update: { yearLevels: current, version: { increment: 1 } }
					});
					await tx.auditLog.create({
						data: {
							action: AuditAction.UPDATE,
							entityType: 'MatrixBookStudentYears',
							entityId: studentId,
							userId: user.id,
							description:
								operation === 'add'
									? 'Agregó alumno al listado del Libro Matriz'
									: 'Quitó alumno del listado del Libro Matriz',
							metadata: { careerId, locationId: student.locationId, yearLevel, previous, current }
						}
					});
					return {
						yearSuccess: true,
						message:
							operation === 'add'
								? `Alumno anotado en el listado de ${yearLevel}° año.`
								: `Alumno quitado del listado de ${yearLevel}° año.`
					};
				},
				{ isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
			);
		} catch (cause) {
			if (
				cause instanceof Prisma.PrismaClientKnownRequestError &&
				['P2034', 'P2002'].includes(cause.code)
			) {
				return fail(409, { yearError: 'Otra persona modificó el listado. Recargá la página.' });
			}
			throw cause;
		}
	},
	assignPlan: async ({ request, locals }) => {
		const user = locals.user;

		if (!user || user.activeRole !== 'SECRETARIA') {
			throw error(403, 'No tenés permiso para modificar el Libro Matriz');
		}

		requireRole(user, ['SECRETARIA']);
		await requirePermission(user, 'STUDENT', 'update');

		const formData = await request.formData();

		const studentId = String(formData.get('studentId') ?? '').trim();
		const planText = String(formData.get('planText') ?? '').trim();

		if (!studentId) {
			return fail(400, {
				planError: 'Alumno inválido'
			});
		}

		if (!planText) {
			return fail(400, {
				planError: 'Escribí el plan de estudios',
				planStudentId: studentId
			});
		}

		if (planText.length > 50) {
			return fail(400, {
				planError: 'El plan no puede superar los 50 caracteres',
				planStudentId: studentId
			});
		}

		await requireMatrixBookStudentAccess(user, studentId);

		const student = await prisma.student.findUnique({
			where: {
				id: studentId
			},
			select: {
				id: true,
				firstName: true,
				lastName: true,
				careerId: true,
				studyPlanId: true,
				career: {
					select: {
						durationYears: true
					}
				}
			}
		});

		if (!student) {
			return fail(404, {
				planError: 'Alumno no encontrado',
				planStudentId: studentId
			});
		}

		const existingPlan = await prisma.studyPlan.findFirst({
			where: {
				careerId: student.careerId,
				OR: [
					{
						name: {
							equals: planText,
							mode: 'insensitive'
						}
					},
					{
						version: {
							equals: planText,
							mode: 'insensitive'
						}
					}
				]
			},
			select: {
				id: true,
				name: true,
				active: true
			}
		});

		if (existingPlan && !existingPlan.active) {
			return fail(400, {
				planError:
					'Este plan existe pero está inactivo. Un administrador debe habilitarlo nuevamente.',
				planStudentId: studentId
			});
		}

		if (existingPlan && student.studyPlanId === existingPlan.id) {
			return {
				planSuccess: true,
				planStudentId: studentId,
				message: `El alumno ya tiene asignado el plan ${existingPlan.name}`
			};
		}

		const result = await prisma.$transaction(async (tx) => {
			let plan = existingPlan;

			if (!plan) {
				plan = await tx.studyPlan.create({
					data: {
						careerId: student.careerId,
						name: planText,
						version: planText,
						durationYears: student.career.durationYears,
						isDefault: false,
						active: true
					},
					select: {
						id: true,
						name: true,
						active: true
					}
				});
			}

			await tx.student.update({
				where: {
					id: student.id
				},
				data: {
					studyPlanId: plan.id
				}
			});

			await tx.auditLog.create({
				data: {
					action: AuditAction.UPDATE,
					entityType: 'MatrixBook',
					entityId: student.id,
					description: 'Asignó un plan de estudios al Libro Matriz',
					userId: user.id,
					metadata: {
						studentId: student.id,
						studentName: `${student.lastName}, ${student.firstName}`,
						previousStudyPlanId: student.studyPlanId,
						studyPlanId: plan.id,
						studyPlan: plan.name,
						createdFromMatrixBook: !existingPlan
					}
				}
			});

			return plan;
		});

		return {
			planSuccess: true,
			planStudentId: studentId,
			message: `Plan ${result.name} asignado correctamente`
		};
	}
};
