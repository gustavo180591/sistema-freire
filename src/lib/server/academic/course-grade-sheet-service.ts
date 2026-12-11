import {
	COURSE_SHEET_CONDITION_LABELS,
	type SheetCondition
} from '$lib/academic/course-sheet-condition';
import { Prisma } from '@prisma/client';
import { formatCourseSheetGradeInput } from './course-grade-sheet-input';
import { error } from '@sveltejs/kit';
import { prisma } from '$lib/server/db/prisma';
import { calculateCourseAverage } from './grade-calculation';
import {
	formatCourseSheetGrade,
	resolveCourseSheetColumns,
	sortCourseSheetStudents,
	type CourseSheetEvaluation,
	type CourseSheetGrade
} from './course-grade-sheet';

/**
 * Consulta de planillas por comisión.
 * Solo lectura: no modifica notas, asistencias ni estados académicos.
 */
export async function loadPreceptorCourseSheet(
	allowedLocationIds: string[],
	commissionId: string | null
) {
	const commissions = await prisma.subjectCommission.findMany({
		where: {
			locationId: { in: allowedLocationIds }
		},
		select: {
			id: true,
			code: true,
			subject: { select: { id: true, name: true, yearLevel: true } },
			career: { select: { id: true, name: true, durationYears: true } },
			studyPlan: { select: { name: true } },
			active: true,
			location: { select: { id: true, name: true } },
			academicTerm: {
				select: { name: true, year: true }
			},
			teacher: {
				select: { firstName: true, lastName: true }
			}
		},
		orderBy: [{ subject: { name: 'asc' } }, { code: 'asc' }]
	});

	// Carreras habilitadas en las sedes del preceptor. Conservar tambien
	// carreras activas con comisiones autorizadas (datos historicos/legados).
	const authorizedCareers = await prisma.career.findMany({
		where: {
			active: true,
			OR: [
				{ locations: { some: { locationId: { in: allowedLocationIds } } } },
				{ id: { in: commissions.flatMap((c) => (c.career ? [c.career.id] : [])) } }
			]
		},
		select: {
			id: true,
			name: true,
			durationYears: true,
			careerSubjects: {
				select: { yearLevel: true, subject: { select: { id: true, name: true } } }
			},
			studyPlans: {
				where: { active: true },
				select: {
					durationYears: true,
					subjects: {
						select: { subject: { select: { id: true, name: true, yearLevel: true } } }
					}
				}
			}
		}
	});
	const curricula = authorizedCareers.map((career) => {
		// Misma prioridad de ano curricular que el servicio de inscripciones.
		const careerYears = new Map(
			career.careerSubjects.map((item) => [item.subject.id, item.yearLevel])
		);
		const configured = career.studyPlans.flatMap((plan) =>
			plan.subjects.map((item) => ({
				subjectId: item.subject.id,
				subjectName: item.subject.name,
				yearLevel: careerYears.get(item.subject.id) ?? item.subject.yearLevel
			}))
		);
		// Unir los planes activos y eliminar duplicados. Si no hay materias
		// configuradas en planes activos, recurrir al catalogo legado.
		const source =
			configured.length > 0
				? configured
				: career.careerSubjects.map((item) => ({
						subjectId: item.subject.id,
						subjectName: item.subject.name,
						yearLevel: item.yearLevel
					}));
		return {
			careerId: career.id,
			careerName: career.name,
			durationYears: Math.max(
				career.durationYears,
				...career.studyPlans.map((plan) => plan.durationYears)
			),
			subjects: [...new Map(source.map((item) => [item.subjectId, item])).values()]
		};
	});
	const curricularYears = new Map(
		curricula.map((career) => [
			career.careerId,
			new Map(career.subjects.map((subject) => [subject.subjectId, subject.yearLevel]))
		])
	);
	const yearForCommission = (commission: (typeof commissions)[number]) =>
		(commission.career
			? curricularYears.get(commission.career.id)?.get(commission.subject.id)
			: undefined) ?? commission.subject.yearLevel;

	const options = commissions.map((commission) => ({
		id: commission.id,
		code: commission.code,
		careerId: commission.career?.id ?? null,
		careerName: commission.career?.name ?? 'Sin carrera',
		durationYears: commission.career?.durationYears ?? 0,
		subjectId: commission.subject.id,
		subjectName: commission.subject.name,
		yearLevel: yearForCommission(commission),
		locationName: commission.location?.name ?? 'Sin sede',
		academicYear: commission.academicTerm?.year ?? null,
		academicTermName: commission.academicTerm?.name ?? 'Sin período',
		studyPlanName: commission.studyPlan?.name ?? null,
		active: commission.active,
		label: [
			commission.subject.name,
			commission.code,
			commission.academicTerm?.year ?? 'Sin ciclo',
			commission.location?.name ?? 'Sin sede'
		].join(' · ')
	}));

	if (!commissionId) {
		return { commissions: options, curricula, sheet: null };
	}

	// Nunca consultar una comisión fuera de las asignaciones autorizadas.
	const commission = commissions.find((item) => item.id === commissionId);

	if (!commission) {
		throw error(404, 'Comisión no encontrada o no autorizada');
	}

	// Las relaciones de materia son globales; nunca asumir que un docente
	// asignado a la materia está asignado también a esta comisión.
	let teacherLabel = 'Sin docente asignado';
	const teacherName = (teacher: { firstName: string; lastName: string }) =>
		`${teacher.lastName}, ${teacher.firstName}`;

	if (commission.teacher) {
		teacherLabel = teacherName(commission.teacher);
	} else if (commission.location) {
		const locationId = commission.location.id;
		const schedules = await prisma.classSchedule.findMany({
			where: {
				commissionId,
				subjectId: commission.subject.id,
				locationId,
				active: true,
				teacher: { status: 'ACTIVE', user: { status: 'ACTIVE' } }
			},
			select: { teacher: { select: { id: true, firstName: true, lastName: true } } }
		});
		const scheduleTeachers = new Map<string, string>();
		for (const { teacher } of schedules) {
			if (teacher) scheduleTeachers.set(teacher.id, teacherName(teacher));
		}
		if (scheduleTeachers.size > 0) {
			teacherLabel = [...scheduleTeachers.values()]
				.sort((a, b) => a.localeCompare(b, 'es'))
				.join(' · ');
		} else {
			const assignments = await prisma.subjectTeacher.findMany({
				where: {
					subjectId: commission.subject.id,
					teacher: {
						status: 'ACTIVE',
						user: { status: 'ACTIVE', locationPermissions: { some: { locationId } } }
					}
				},
				select: {
					assignmentType: true,
					teacher: { select: { firstName: true, lastName: true } }
				}
			});
			if (assignments.length > 0) {
				teacherLabel =
					assignments
						.map(
							({ teacher, assignmentType }) =>
								`${teacherName(teacher)} (${assignmentType === 'TITULAR' ? 'Titular' : 'Suplente'})`
						)
						.sort((a, b) => a.localeCompare(b, 'es'))
						.join(' · ') + ' — asignación a materia';
			}
		}
	}

	const [enrollments, evaluations] = await Promise.all([
		prisma.subjectEnrollment.findMany({
			where: {
				commissionId,
				status: 'ACTIVE',
				student: {
					locationId: { in: allowedLocationIds }
				}
			},
			select: {
				id: true,
				studentId: true,
				sheetCondition: true,
				sheetAttendancePercent: true,
				updatedAt: true,
				student: {
					select: {
						firstName: true,
						lastName: true,
						dni: true
					}
				},
				courseResult: {
					select: {
						confirmedAt: true,
						academicStatus: true
					}
				}
			}
		}),
		prisma.evaluation.findMany({
			where: {
				commissionId,
				type: {
					notIn: ['EXAMEN_FINAL', 'MESA_EXAMEN']
				}
			},
			select: {
				id: true,
				title: true,
				type: true,
				evaluationDate: true,
				parentEvaluationId: true,
				gradingMode: true,
				participatesInAverage: true,
				maxScore: true,
				isClosed: true
			},
			orderBy: { evaluationDate: 'asc' }
		})
	]);

	const studentIds = enrollments.map((item) => item.studentId);
	const enrollmentIds = enrollments.map((item) => item.id);
	const evaluationIds = evaluations.map((item) => item.id);

	let courseSheetStorageReady = true;
	const sheetCells = await prisma.courseSheetCell
		.findMany({
			where: { subjectEnrollmentId: { in: enrollmentIds } },
			select: {
				subjectEnrollmentId: true,
				slot: true,
				status: true,
				value: true,
				updatedAt: true
			}
		})
		.catch((caught: unknown) => {
			if (
				caught instanceof Prisma.PrismaClientKnownRequestError &&
				caught.code === 'P2021' &&
				String(caught.meta?.table ?? '').includes('course_sheet_cells')
			) {
				courseSheetStorageReady = false;
				return [];
			}

			throw caught;
		});
	const sheetCellsByKey = new Map(
		sheetCells.map((cell) => [`${cell.subjectEnrollmentId}:${cell.slot}`, cell])
	);

	const [grades, attendanceEntries] = await Promise.all([
		prisma.grade.findMany({
			where: {
				evaluationId: { in: evaluationIds },
				OR: [
					{ subjectEnrollmentId: { in: enrollmentIds } },
					{
						subjectEnrollmentId: null,
						studentId: { in: studentIds }
					}
				]
			},
			select: {
				studentId: true,
				evaluationId: true,
				status: true,
				value: true,
				qualitativeValue: true,
				updatedAt: true
			}
		}),
		prisma.attendanceEntry.findMany({
			where: {
				studentId: { in: studentIds },
				attendance: { commissionId }
			},
			select: {
				studentId: true,
				status: true,
				present: true
			}
		})
	]);

	const gradesByStudent = new Map<string, Map<string, CourseSheetGrade & { updatedAt: string }>>();

	for (const grade of grades) {
		let studentGrades = gradesByStudent.get(grade.studentId);

		if (!studentGrades) {
			studentGrades = new Map();
			gradesByStudent.set(grade.studentId, studentGrades);
		}

		studentGrades.set(grade.evaluationId, {
			status: grade.status,
			value: grade.value === null ? null : Number(grade.value),
			qualitativeValue: grade.qualitativeValue,
			updatedAt: grade.updatedAt.toISOString()
		});
	}

	const attendanceByStudent = new Map<string, { attended: number; computable: number }>();

	for (const entry of attendanceEntries) {
		const current = attendanceByStudent.get(entry.studentId) ?? {
			attended: 0,
			computable: 0
		};

		const status = entry.status ?? (entry.present ? 'PRESENT' : 'ABSENT');

		if (status !== 'JUSTIFIED') {
			current.computable++;

			if (status === 'PRESENT' || status === 'LATE') {
				current.attended++;
			}
		}

		attendanceByStudent.set(entry.studentId, current);
	}

	const { columns, unmapped } = resolveCourseSheetColumns(evaluations);

	const rows = sortCourseSheetStudents(
		enrollments.map((enrollment) => ({
			...enrollment.student,
			enrollmentId: enrollment.id,
			studentId: enrollment.studentId,
			courseResult: enrollment.courseResult,
			sheetCondition: enrollment.sheetCondition,
			manualAttendancePercent:
				enrollment.sheetAttendancePercent === null
					? null
					: Number(enrollment.sheetAttendancePercent),
			conditionVersion: enrollment.updatedAt.toISOString()
		}))
	).map((student, index) => {
		const studentGrades = gradesByStudent.get(student.studentId);

		const displayGrade = (evaluation: CourseSheetEvaluation | null) =>
			formatCourseSheetGrade(evaluation ? (studentGrades?.get(evaluation.id) ?? null) : null);

		const displaySlot = (slot: keyof typeof columns) => {
			const evaluation = columns[slot];
			const cell = sheetCellsByKey.get(`${student.enrollmentId}:${slot}`);
			if (!cell) return displayGrade(evaluation);
			const auxiliaryText = formatCourseSheetGrade({
				status: cell.status,
				value: cell.value === null ? null : Number(cell.value),
				qualitativeValue: null
			});
			const grade = evaluation ? studentGrades?.get(evaluation.id) : undefined;
			if (grade) return `Evaluación: ${displayGrade(evaluation)} · Planilla: ${auxiliaryText}`;
			return auxiliaryText;
		};

		const average = calculateCourseAverage(
			evaluations.flatMap((evaluation) => {
				const grade = studentGrades?.get(evaluation.id);

				return grade ? [{ ...grade, evaluation }] : [];
			})
		).average;

		const attendance = attendanceByStudent.get(student.studentId);

		const attendancePercent = !attendance
			? null
			: attendance.computable === 0
				? 100
				: Math.round((attendance.attended / attendance.computable) * 10000) / 100;

		// Un cálculo automático no equivale a una condición confirmada.
		const confirmedStatus = student.courseResult?.confirmedAt
			? student.courseResult.academicStatus
			: null;

		const officialCondition: SheetCondition =
			confirmedStatus === 'PROMOCIONADO'
				? 'PROMOCION'
				: confirmedStatus === 'REGULAR'
					? 'REGULAR'
					: confirmedStatus === 'LIBRE'
						? 'LIBRE'
						: 'PENDIENTE';
		const conditionValue = student.sheetCondition ?? officialCondition;
		const condition = COURSE_SHEET_CONDITION_LABELS[conditionValue];

		return {
			number: index + 1,
			enrollmentId: student.enrollmentId,
			fullName: `${student.lastName}, ${student.firstName}`,
			dni: student.dni,
			grades: {
				practical1: displaySlot('practical1'),
				partial1: displaySlot('partial1'),
				recovery1: displaySlot('recovery1'),
				practical2: displaySlot('practical2'),
				partial2: displaySlot('partial2'),
				recovery2: displaySlot('recovery2')
			},
			editable: Object.fromEntries(
				Object.entries(columns).map(([slot, evaluation]) => {
					const sheetCell = sheetCellsByKey.get(`${student.enrollmentId}:${slot}`);
					const grade = evaluation ? studentGrades?.get(evaluation.id) : undefined;
					const conflict = Boolean(evaluation && sheetCell && grade);
					const auxiliary = sheetCell
						? {
								status: sheetCell.status,
								value: sheetCell.value === null ? null : Number(sheetCell.value)
							}
						: null;
					return [
						slot,
						{
							evaluationId: evaluation?.id ?? null,
							gradingMode: evaluation?.gradingMode ?? ('NUMERIC' as const),
							isClosed: evaluation?.isClosed ?? false,
							maxScore: evaluation ? Number(evaluation.maxScore) : 10,
							value: formatCourseSheetGradeInput(grade ?? auxiliary),
							updatedAt: grade?.updatedAt ?? sheetCell?.updatedAt.toISOString() ?? null,
							conflict,
							needsReconciliation: Boolean(evaluation && sheetCell && !grade)
						}
					];
				})
			),
			average,
			attendancePercent: student.manualAttendancePercent ?? attendancePercent,
			automaticAttendancePercent: attendancePercent,
			manualAttendancePercent: student.manualAttendancePercent,
			condition,
			conditionValue,
			conditionVersion: student.conditionVersion,
			conditionIsManual: student.sheetCondition !== null,
			officialConditionLabel: COURSE_SHEET_CONDITION_LABELS[officialCondition]
		};
	});

	return {
		commissions: options,
		curricula,
		sheet: {
			storageReady: courseSheetStorageReady,
			commissionId,
			commissionCode: commission.code,
			subject: commission.subject.name,
			yearLevel: yearForCommission(commission),
			career: commission.career?.name ?? 'Sin carrera',
			location: commission.location?.name ?? 'Sin sede',
			academicYear: commission.academicTerm?.year ?? null,
			academicTerm: commission.academicTerm?.name ?? 'Sin período',
			teacher: teacherLabel,
			columns: Object.fromEntries(
				Object.entries(columns).map(([key, evaluation]) => [key, evaluation?.title ?? null])
			),
			unmapped: unmapped.map((evaluation) => ({
				id: evaluation.id,
				title: evaluation.title,
				type: evaluation.type
			})),
			rows
		}
	};
}
