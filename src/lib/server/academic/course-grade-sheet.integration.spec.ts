import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '$lib/server/db/prisma';
import { computeCourseSheetSixAverage } from '$lib/academic/course-sheet-six-average';
import { COURSE_SHEET_SLOTS, type CourseSheetSlot } from './course-grade-sheet';
import {
	savePreceptorCourseSheetGrades,
	type CourseSheetGradeChange
} from './course-grade-sheet-save-service';
import { loadPreceptorCourseSheet } from './course-grade-sheet-service';

// Suite opt-in: no se ejecuta contra la base habitual ni en la suite normal.
const TEST_URL = 'postgresql://freire_test:freire_test@127.0.0.1:55441/freire_planillas_test';
const enabled = process.env.FREIRE_PLANILLAS_INTEGRATION === '1';

function assertIsolated() {
	if (process.env.DATABASE_URL !== TEST_URL) {
		throw new Error('BLOQUEADO: solo se permite freire_planillas_test en 127.0.0.1:55441');
	}
}

async function createFixture() {
	assertIsolated();
	const databases = await prisma.$queryRaw<
		Array<{ name: string }>
	>`SELECT current_database() AS name`;
	if (databases[0]?.name !== 'freire_planillas_test') {
		throw new Error('BLOQUEADO: la base conectada no es la de pruebas');
	}
	const tag = randomUUID().slice(0, 12);
	return prisma.$transaction(async (tx) => {
		const location = await tx.location.create({
			data: { code: `PLAN-${tag}`, name: `Sede ficticia ${tag}` }
		});
		const otherLocation = await tx.location.create({
			data: { code: `OTHER-${tag}`, name: `Otra sede ficticia ${tag}` }
		});
		const career = await tx.career.create({
			data: { code: `PLAN-${tag}`, name: 'Carrera ficticia' }
		});
		const subject = await tx.subject.create({
			data: {
				code: `PLAN-${tag}`,
				name: 'Materia ficticia',
				subjectType: 'CAREER_SPECIFIC',
				trainingField: 'ESPECIFICA',
				yearLevel: 2
			}
		});
		const term = await tx.academicTerm.create({
			data: {
				code: `PLAN-${tag}`,
				name: 'Período ficticio',
				year: 2026,
				termType: 'ANUAL',
				startDate: new Date('2026-03-01T00:00:00Z'),
				endDate: new Date('2026-12-31T23:59:59Z')
			}
		});
		const actor = await tx.user.create({
			data: {
				email: `preceptor-${tag}@example.test`,
				firstName: 'Preceptor',
				lastName: 'Ficticio',
				passwordHash: 'sin-login'
			}
		});
		const user = await tx.user.create({
			data: {
				email: `alumno-${tag}@example.test`,
				firstName: 'Alumno',
				lastName: 'Ficticio',
				passwordHash: 'sin-login'
			}
		});
		const student = await tx.student.create({
			data: {
				userId: user.id,
				dni: `TEST-${tag}`,
				firstName: 'Alumno',
				lastName: 'Ficticio',
				careerId: career.id,
				locationId: location.id,
				currentYear: 2
			}
		});
		const commission = await tx.subjectCommission.create({
			data: {
				code: `PLAN-${tag}`,
				subjectId: subject.id,
				academicTermId: term.id,
				careerId: career.id,
				locationId: location.id,
				active: true
			}
		});
		const enrollment = await tx.subjectEnrollment.create({
			data: {
				studentId: student.id,
				subjectId: subject.id,
				commissionId: commission.id,
				careerId: career.id,
				academicTermId: term.id,
				academicYear: 2026,
				status: 'ACTIVE',
				courseResult: { create: {} }
			}
		});
		const evaluation = await tx.evaluation.create({
			data: {
				subjectId: subject.id,
				commissionId: commission.id,
				locationId: location.id,
				careerId: career.id,
				createdByUserId: actor.id,
				title: 'Trabajo práctico 1',
				type: 'TRABAJO_PRACTICO',
				evaluationDate: new Date('2026-05-10T12:00:00Z'),
				gradingMode: 'NUMERIC',
				maxScore: 10
			}
		});
		return {
			location,
			otherLocation,
			career,
			subject,
			term,
			actor,
			user,
			student,
			commission,
			enrollment,
			evaluation
		};
	});
}

let fixture: Awaited<ReturnType<typeof createFixture>> | undefined;
function f() {
	if (!fixture) throw new Error('Fixture no disponible');
	return fixture;
}
function change(
	slot: CourseSheetSlot,
	rawValue: string,
	expectedUpdatedAt: string | null = null,
	expectedEvaluationId: string | null = slot === 'practical1' ? f().evaluation.id : null
): CourseSheetGradeChange {
	return {
		enrollmentId: f().enrollment.id,
		slot,
		rawValue,
		expectedUpdatedAt,
		expectedEvaluationId
	};
}
function save(changes: CourseSheetGradeChange[], allowedLocationIds = [f().location.id]) {
	assertIsolated();
	return savePreceptorCourseSheetGrades({
		commissionId: f().commission.id,
		userId: f().actor.id,
		allowedLocationIds,
		changes
	});
}
async function readRow() {
	const data = await loadPreceptorCourseSheet([f().location.id], f().commission.id);
	const row = data.sheet?.rows.find((item) => item.enrollmentId === f().enrollment.id);
	if (!row) throw new Error('No se encontró la fila ficticia');
	return row;
}
function average(row: Awaited<ReturnType<typeof readRow>>) {
	return computeCourseSheetSixAverage(
		COURSE_SHEET_SLOTS.map((slot) => row.editable[slot]?.value ?? '')
	);
}
async function counts() {
	return {
		grades: await prisma.grade.count({ where: { studentId: f().student.id } }),
		cells: await prisma.courseSheetCell.count({
			where: { subjectEnrollmentId: f().enrollment.id }
		}),
		audits: await prisma.auditLog.count({
			where: { userId: f().actor.id, entityType: { in: ['Grade', 'CourseSheetCell'] } }
		})
	};
}

describe.skipIf(!enabled)('Planilla de cursada: PostgreSQL aislado', () => {
	beforeEach(async () => {
		fixture = await createFixture();
	}, 30000);

	afterEach(async () => {
		if (!fixture) return;
		assertIsolated();
		const d = fixture;
		await prisma.$transaction(async (tx) => {
			await tx.auditLog.deleteMany({ where: { userId: d.actor.id } });
			await tx.courseSheetCell.deleteMany({ where: { subjectEnrollmentId: d.enrollment.id } });
			await tx.grade.deleteMany({ where: { studentId: d.student.id } });
			await tx.courseResult.deleteMany({ where: { subjectEnrollmentId: d.enrollment.id } });
			await tx.subjectEnrollment.delete({ where: { id: d.enrollment.id } });
			await tx.evaluation.deleteMany({ where: { commissionId: d.commission.id } });
			await tx.student.delete({ where: { id: d.student.id } });
			await tx.subjectCommission.delete({ where: { id: d.commission.id } });
			await tx.subject.delete({ where: { id: d.subject.id } });
			await tx.academicTerm.delete({ where: { id: d.term.id } });
			await tx.career.delete({ where: { id: d.career.id } });
			await tx.user.deleteMany({ where: { id: { in: [d.actor.id, d.user.id] } } });
			await tx.location.deleteMany({ where: { id: { in: [d.location.id, d.otherLocation.id] } } });
		});
		fixture = undefined;
	}, 30000);

	afterAll(async () => {
		await prisma.$disconnect();
	});

	it('muestra el docente asignado a la materia de la sede y prioriza el de la comisión', async () => {
		const d = f();
		const titular = await prisma.teacher.create({
			data: {
				userId: d.actor.id,
				dni: `DOC-${d.actor.id}`,
				firstName: 'Docente',
				lastName: 'Titular de prueba'
			}
		});
		const externo = await prisma.teacher.create({
			data: {
				userId: d.user.id,
				dni: `DOC-${d.user.id}`,
				firstName: 'Docente',
				lastName: 'Otra sede'
			}
		});
		await prisma.userLocationPermission.createMany({
			data: [
				{ userId: d.actor.id, locationId: d.location.id },
				{ userId: d.user.id, locationId: d.otherLocation.id }
			]
		});
		await prisma.subjectTeacher.createMany({
			data: [
				{ subjectId: d.subject.id, teacherId: titular.id, assignmentType: 'TITULAR' },
				{ subjectId: d.subject.id, teacherId: externo.id, assignmentType: 'SUPLENTE' }
			]
		});
		const read = () => loadPreceptorCourseSheet([d.location.id], d.commission.id);
		expect((await read()).sheet?.teacher).toBe(
			'Titular de prueba, Docente (Titular) — asignación a materia'
		);
		// La asignación directa es la fuente específica de la comisión.
		await prisma.userLocationPermission.create({
			data: { userId: d.user.id, locationId: d.location.id }
		});
		await prisma.subjectCommission.update({
			where: { id: d.commission.id },
			data: { teacherId: externo.id }
		});
		expect((await read()).sheet?.teacher).toBe('Otra sede, Docente');
	});

	it('guarda una nota Grade y cinco CourseSheetCell, recarga y mantiene el resultado oficial', async () => {
		const values = ['8', '7', '6', '9', '8', '7'];
		expect(await save(COURSE_SHEET_SLOTS.map((slot, i) => change(slot, values[i])))).toEqual({
			saved: 6,
			unchanged: 0
		});
		expect(await counts()).toEqual({ grades: 1, cells: 5, audits: 6 });
		const row = await readRow();
		expect(
			COURSE_SHEET_SLOTS.map((slot) => Number(row.editable[slot]?.value.replace(',', '.')))
		).toEqual(values.map(Number));
		expect(average(row)).toBe(7.5);
		expect(row.condition).toBe('Pendiente');
		expect(
			await prisma.courseResult.findUnique({ where: { subjectEnrollmentId: f().enrollment.id } })
		).toMatchObject({
			confirmedAt: null,
			academicStatus: 'EN_COURSE',
			approved: false,
			promoted: false,
			courseAverage: null
		});
	});

	it('guarda notas parciales con coma decimal y promedia únicamente las cargadas', async () => {
		expect(
			await save([
				change('practical1', '1,25'),
				change('partial1', '5,50'),
				change('recovery1', '')
			])
		).toEqual({ saved: 2, unchanged: 1 });
		const row = await readRow();
		expect(Number(row.editable.practical1?.value.replace(',', '.'))).toBe(1.25);
		expect(Number(row.editable.partial1?.value.replace(',', '.'))).toBe(5.5);
		expect(average(row)).toBe(3.38);
		expect(await counts()).toEqual({ grades: 1, cells: 1, audits: 2 });
	});

	it('edita y limpia una nota existente usando su versión', async () => {
		await save([change('partial1', '7')]);
		const row = await readRow();
		const version = row.editable.partial1?.updatedAt;
		expect(version).toBeTruthy();
		await save([change('partial1', '8,25', version ?? null)]);
		const updated = await readRow();
		expect(Number(updated.editable.partial1?.value.replace(',', '.'))).toBe(8.25);
		await save([change('partial1', '', updated.editable.partial1?.updatedAt ?? null)]);
		const stored = await prisma.courseSheetCell.findFirst({
			where: { subjectEnrollmentId: f().enrollment.id, slot: 'partial1' }
		});
		expect(stored).toMatchObject({ status: 'PENDING', value: null });
		expect(await counts()).toEqual({ grades: 0, cells: 1, audits: 3 });
	});

	it('revierte todas las escrituras si una nota posterior es inválida', async () => {
		await expect(
			save([change('practical1', '8'), change('partial1', '7'), change('recovery1', '11')])
		).rejects.toBeDefined();
		expect(await counts()).toEqual({ grades: 0, cells: 0, audits: 0 });
	});

	it('rechaza un preceptor con alcance de otra sede', async () => {
		await expect(
			save([change('practical1', '8'), change('partial1', '7')], [f().otherLocation.id])
		).rejects.toMatchObject({ status: 403 });
		expect(await counts()).toEqual({ grades: 0, cells: 0, audits: 0 });
	});

	it('rechaza la edición de evaluaciones cerradas', async () => {
		await prisma.evaluation.update({ where: { id: f().evaluation.id }, data: { isClosed: true } });
		await expect(save([change('practical1', '8')])).rejects.toMatchObject({ status: 409 });
		expect(await counts()).toEqual({ grades: 0, cells: 0, audits: 0 });
	});

	it('rechaza celdas duplicadas en una misma solicitud', async () => {
		await expect(save([change('partial1', '8'), change('partial1', '9')])).rejects.toMatchObject({
			status: 400
		});
		expect(await counts()).toEqual({ grades: 0, cells: 0, audits: 0 });
	});

	it('no permite que dos escrituras concurrentes iniciales se sobrescriban', async () => {
		const results = await Promise.allSettled([
			save([change('partial1', '8')]),
			save([change('partial1', '9')])
		]);
		expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
		const rejected = results.find((result) => result.status === 'rejected');
		expect(rejected).toMatchObject({ status: 'rejected', reason: { status: 409 } });
		expect(await counts()).toEqual({ grades: 0, cells: 1, audits: 1 });
	}, 30000);
	async function addPartial() {
		const d = f();
		return prisma.evaluation.create({
			data: {
				subjectId: d.subject.id,
				commissionId: d.commission.id,
				locationId: d.location.id,
				careerId: d.career.id,
				createdByUserId: d.actor.id,
				title: 'Primer parcial',
				type: 'PARCIAL',
				evaluationDate: new Date('2026-06-10T12:00:00Z'),
				gradingMode: 'NUMERIC',
				maxScore: 10
			}
		});
	}

	it('preserva una nota auxiliar y la traslada solo al guardarla con la evaluación actual', async () => {
		await save([change('partial1', '7,25')]);
		const before = await readRow();
		const version = before.editable.partial1?.updatedAt ?? null;
		const evaluation = await addPartial();
		await expect(save([change('partial1', '9', version)])).rejects.toMatchObject({ status: 409 });
		const row = await readRow();
		expect(row.editable.partial1?.needsReconciliation).toBe(true);
		expect(Number(row.editable.partial1?.value.replace(',', '.'))).toBe(7.25);
		expect(await counts()).toEqual({ grades: 0, cells: 1, audits: 1 });
		await save([
			change('partial1', '7,25', row.editable.partial1?.updatedAt ?? null, evaluation.id)
		]);
		expect(await counts()).toEqual({ grades: 1, cells: 0, audits: 3 });
		const after = await readRow();
		expect(after.editable.partial1?.needsReconciliation).toBe(false);
		expect(Number(after.editable.partial1?.value.replace(',', '.'))).toBe(7.25);
	});

	it('hace visibles ambas notas y bloquea la escritura si ya hay una nota académica', async () => {
		await save([change('partial1', '7')]);
		const evaluation = await addPartial();
		await prisma.grade.create({
			data: {
				studentId: f().student.id,
				evaluationId: evaluation.id,
				subjectEnrollmentId: f().enrollment.id,
				createdByUserId: f().actor.id,
				status: 'PRESENT',
				value: 9
			}
		});
		const row = await readRow();
		expect(row.editable.partial1?.conflict).toBe(true);
		expect(row.grades.partial1).toContain('Evaluación: 9');
		expect(row.grades.partial1).toContain('Planilla: 7');
		await expect(
			save([change('partial1', '8', row.editable.partial1?.updatedAt ?? null, evaluation.id)])
		).rejects.toMatchObject({ status: 409 });
		expect(await counts()).toEqual({ grades: 1, cells: 1, audits: 1 });
	});

	it('guarda condición sin notas y conserva el resultado oficial', async () => {
		const d = f();
		const row = await readRow();
		const input = {
			commissionId: d.commission.id,
			userId: d.actor.id,
			allowedLocationIds: [d.location.id],
			changes: [],
			conditionChanges: [
				{
					enrollmentId: d.enrollment.id,
					condition: 'ABANDONO' as const,
					expectedUpdatedAt: row.conditionVersion
				}
			]
		};
		await expect(savePreceptorCourseSheetGrades(input)).resolves.toMatchObject({
			saved: 0,
			savedConditions: 1
		});
		expect((await readRow()).condition).toBe('Abandono / Deserción');
		expect(
			await prisma.subjectEnrollment.findUnique({ where: { id: d.enrollment.id } })
		).toMatchObject({ status: 'ACTIVE', sheetCondition: 'ABANDONO' });
		expect(
			await prisma.courseResult.findUnique({ where: { subjectEnrollmentId: d.enrollment.id } })
		).toMatchObject({ academicStatus: 'EN_COURSE', confirmedAt: null });
		expect(
			await prisma.auditLog.count({
				where: { entityType: 'CourseSheetCondition', entityId: d.enrollment.id, userId: d.actor.id }
			})
		).toBe(1);
		await expect(
			savePreceptorCourseSheetGrades({
				...input,
				conditionChanges: [{ ...input.conditionChanges[0], condition: 'REGULAR' }]
			})
		).rejects.toMatchObject({ status: 409 });
	});

	it('revierte notas cuando la condición tiene una versión obsoleta', async () => {
		const d = f();
		await expect(
			savePreceptorCourseSheetGrades({
				commissionId: d.commission.id,
				userId: d.actor.id,
				allowedLocationIds: [d.location.id],
				changes: [change('practical1', '8')],
				conditionChanges: [
					{
						enrollmentId: d.enrollment.id,
						condition: 'RECURSA',
						expectedUpdatedAt: '2000-01-01T00:00:00.000Z'
					}
				]
			})
		).rejects.toMatchObject({ status: 409 });
		expect(await counts()).toEqual({ grades: 0, cells: 0, audits: 0 });
		expect((await readRow()).condition).toBe('Pendiente');
	});
	it('rechaza una condición enviada desde otra sede', async () => {
		const d = f();
		const row = await readRow();
		await expect(
			savePreceptorCourseSheetGrades({
				commissionId: d.commission.id,
				userId: d.actor.id,
				allowedLocationIds: [d.otherLocation.id],
				changes: [],
				conditionChanges: [
					{
						enrollmentId: d.enrollment.id,
						condition: 'LIBRE',
						expectedUpdatedAt: row.conditionVersion
					}
				]
			})
		).rejects.toMatchObject({ status: 403 });
		expect((await readRow()).condition).toBe('Pendiente');
	});

	it('guarda condición y asistencia manual juntas, y permite restaurar automático', async () => {
		const d = f();
		const row = await readRow();
		const input = {
			commissionId: d.commission.id,
			userId: d.actor.id,
			allowedLocationIds: [d.location.id],
			changes: []
		};
		await expect(
			savePreceptorCourseSheetGrades({
				...input,
				conditionChanges: [
					{
						enrollmentId: d.enrollment.id,
						condition: 'REGULAR',
						rawAttendance: '85,50',
						expectedUpdatedAt: row.conditionVersion
					}
				]
			})
		).resolves.toMatchObject({ savedConditions: 1, savedAttendance: 1 });
		const saved = await readRow();
		expect(saved).toMatchObject({
			conditionValue: 'REGULAR',
			attendancePercent: 85.5,
			manualAttendancePercent: 85.5,
			automaticAttendancePercent: null
		});
		expect(
			await prisma.auditLog.count({
				where: {
					entityType: 'CourseSheetAttendance',
					entityId: d.enrollment.id,
					userId: d.actor.id
				}
			})
		).toBe(1);
		await expect(
			savePreceptorCourseSheetGrades({
				...input,
				conditionChanges: [
					{
						enrollmentId: d.enrollment.id,
						rawAttendance: '101',
						expectedUpdatedAt: saved.conditionVersion
					}
				]
			})
		).rejects.toMatchObject({ status: 400 });
		expect((await readRow()).manualAttendancePercent).toBe(85.5);
		await savePreceptorCourseSheetGrades({
			...input,
			conditionChanges: [
				{
					enrollmentId: d.enrollment.id,
					rawAttendance: '0',
					expectedUpdatedAt: saved.conditionVersion
				}
			]
		});
		const zero = await readRow();
		expect(zero.attendancePercent).toBe(0);
		await savePreceptorCourseSheetGrades({
			...input,
			conditionChanges: [
				{
					enrollmentId: d.enrollment.id,
					rawAttendance: '',
					expectedUpdatedAt: zero.conditionVersion
				}
			]
		});
		expect((await readRow()).attendancePercent).toBeNull();
		expect(
			await prisma.courseResult.findUnique({ where: { subjectEnrollmentId: d.enrollment.id } })
		).toMatchObject({ confirmedAt: null, courseAverage: null });
	});
});
