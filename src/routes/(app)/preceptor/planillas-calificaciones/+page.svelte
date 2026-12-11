<script lang="ts">
	import {
		COURSE_SHEET_CONDITIONS,
		COURSE_SHEET_CONDITION_LABELS,
		isSheetCondition
	} from '$lib/academic/course-sheet-condition';
	import { formatGradeInWords } from '$lib/utils/grade-in-words';
	import { computeCourseSheetSixAverage } from '$lib/academic/course-sheet-six-average';
	import type { ActionData, PageData } from './$types';
	import RosterDialog from './RosterDialog.svelte';
	import CourseSheetCatalog from './CourseSheetCatalog.svelte';
	import { printCourseSheet } from '$lib/client/course-sheet-print';
	import { resolve as resolvePrintPath } from '$app/paths';

	let {
		data,
		form
	}: {
		data: PageData;
		form: ActionData | null;
	} = $props();

	const columnSlots = [
		{ key: 'practical1', label: 'Trabajo práctico 1' },
		{ key: 'partial1', label: 'Primer parcial' },
		{ key: 'recovery1', label: 'Recuperatorio del primer parcial' },
		{ key: 'practical2', label: 'Trabajo práctico 2' },
		{ key: 'partial2', label: 'Segundo parcial' },
		{ key: 'recovery2', label: 'Recuperatorio del segundo parcial' }
	] as const;

	let drafts = $state<Record<string, string>>({});
	let editing = $state(false);
	let rosterOpen = $state(false);
	let printingSheet = $state(false);

	const pendingConditionChanges = $derived.by(() => {
		return (data.sheet?.rows ?? []).flatMap((student) => {
			const condition = drafts[`${student.enrollmentId}:condition`];
			const rawAttendance = drafts[`${student.enrollmentId}:attendance`];
			const conditionChanged = isSheetCondition(condition) && condition !== student.conditionValue;
			const attendanceChanged =
				rawAttendance !== undefined &&
				rawAttendance.trim() !==
					(student.manualAttendancePercent === null
						? ''
						: String(student.manualAttendancePercent).replace('.', ','));
			if (!conditionChanged && !attendanceChanged) return [];
			return [
				{
					enrollmentId: student.enrollmentId,
					expectedUpdatedAt: student.conditionVersion,
					...(conditionChanged ? { condition } : {}),
					...(attendanceChanged ? { rawAttendance } : {})
				}
			];
		});
	});
	const pendingChanges = $derived.by(() => {
		const changes: Array<{
			enrollmentId: string;
			slot: (typeof columnSlots)[number]['key'];
			rawValue: string;
			expectedUpdatedAt: string | null;
			expectedEvaluationId: string | null;
		}> = [];
		for (const student of data.sheet?.rows ?? []) {
			for (const slot of columnSlots) {
				const cell = student.editable[slot.key];
				if (!cell || cell.isClosed || cell.conflict || cell.gradingMode !== 'NUMERIC') continue;
				const key = `${student.enrollmentId}:${slot.key}`;
				const rawValue = drafts[key];
				if (
					rawValue === undefined ||
					(!cell.needsReconciliation && rawValue.trim() === cell.value.trim())
				)
					continue;
				changes.push({
					enrollmentId: student.enrollmentId,
					slot: slot.key,
					rawValue,
					expectedUpdatedAt: cell.updatedAt,
					expectedEvaluationId: cell.evaluationId
				});
			}
		}
		return changes;
	});

	function formatSheetGradeWords(value: string): string | null {
		const raw = value.trim().replace(',', '.');
		if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) return null;
		const score = Number(raw);
		if (!Number.isFinite(score) || score < 0 || score > 10) return null;
		const words = formatGradeInWords(score);
		return words ? `(${words.toLowerCase()})` : null;
	}

	function formatSheetFinalAverage(student: NonNullable<PageData['sheet']>['rows'][number]) {
		if (columnSlots.some((slot) => student.editable[slot.key]?.conflict)) return '—';
		const values = columnSlots.map((slot) => {
			const key = `${student.enrollmentId}:${slot.key}`;
			return drafts[key] ?? student.editable[slot.key]?.value ?? '';
		});
		const average = computeCourseSheetSixAverage(values);
		return average === null
			? '—'
			: average.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
	}

	function formatNumber(value: number | null): string {
		if (value === null) return '—';

		return value.toLocaleString('es-AR', {
			minimumFractionDigits: 2,
			maximumFractionDigits: 2
		});
	}

	async function printSavedSheet() {
		const sheet = data.sheet;
		if (
			!sheet ||
			printingSheet ||
			pendingChanges.length ||
			pendingConditionChanges.length ||
			rosterOpen
		)
			return;
		printingSheet = true;
		try {
			await printCourseSheet({
				letterheadUrl: resolvePrintPath('/api/institution/letterhead'),
				career: sheet.career,
				metadata: [
					['Materia', sheet.subject],
					['Curso', `${sheet.yearLevel}.º año`],
					['Comisión', sheet.commissionCode],
					['Ciclo', String(sheet.academicYear ?? 'Sin definir')],
					['Docente', sheet.teacher],
					['Sede', sheet.location],
					['Período', sheet.academicTerm],
					['Alumnos', String(sheet.rows.length)]
				],
				rows: sheet.rows.map((student) => {
					const average = columnSlots.some((slot) => student.editable[slot.key]?.conflict)
						? null
						: computeCourseSheetSixAverage(
								columnSlots.map((slot) => student.editable[slot.key]?.value ?? '')
							);
					const notes = columnSlots.map((slot) => {
						const cell = student.editable[slot.key];
						return [
							student.grades[slot.key],
							!cell?.conflict ? formatSheetGradeWords(cell?.value ?? '') : null,
							cell?.needsReconciliation ? 'Por vincular' : null
						]
							.filter(Boolean)
							.join('\n');
					});
					return [
						`${student.number}. ${student.fullName}`,
						String(student.dni ?? '—'),
						...notes,
						formatNumber(average),
						student.attendancePercent === null
							? 'Sin registros'
							: `${formatNumber(student.attendancePercent)} %${student.manualAttendancePercent !== null ? '\nManual' : ''}`,
						`${student.condition}${student.conditionIsManual ? '\nManual' : ''}`
					];
				}),
				unmapped: sheet.unmapped.map((evaluation) => `${evaluation.title} (${evaluation.type})`)
			});
		} finally {
			printingSheet = false;
		}
	}
</script>

<svelte:head>
	<title>Planillas de cursada | Sistema Freire</title>
</svelte:head>

<div class="mx-auto max-w-[1600px] space-y-6 p-4 text-white sm:p-6">
	<header>
		<p class="text-sm font-semibold tracking-widest text-indigo-300 uppercase">
			Preceptoría · Calificaciones
		</p>
		<h1 class="mt-2 text-3xl font-bold">Planillas de calificaciones de cursada</h1>
		<p class="mt-2 text-sm text-slate-400">
			Consultá las evaluaciones y los alumnos de cada comisión. Los resultados de esta vista son
			preliminares.
		</p>
	</header>

	<CourseSheetCatalog
		commissions={data.commissions}
		curricula={data.curricula}
		selectedCommissionId={data.sheet?.commissionId ?? null}
		blocked={editing || rosterOpen || printingSheet}
	/>

	{#if data.sheet}
		<section class="space-y-5 rounded-2xl border border-slate-800 bg-slate-900 p-4 sm:p-6">
			<div class="space-y-3 border-b border-slate-700 pb-5 text-center">
				<p class="text-sm font-semibold tracking-wider uppercase">
					Instituto Superior de Formación Docente
				</p>
				<h2 class="text-2xl font-bold">Paulo Freire N.º 1117</h2>
				<h3 class="text-lg font-semibold uppercase">Planilla de calificaciones</h3>
				<p class="text-sm text-slate-300">
					{data.sheet.career}
				</p>
			</div>

			<div class="grid gap-3 text-sm sm:grid-cols-2 xl:grid-cols-4">
				<p><strong>Materia:</strong> {data.sheet.subject}</p>
				<p><strong>Curso:</strong> {data.sheet.yearLevel}.º año</p>
				<p><strong>Comisión:</strong> {data.sheet.commissionCode}</p>
				<p><strong>Ciclo:</strong> {data.sheet.academicYear ?? 'Sin definir'}</p>
				<p><strong>Docente:</strong> {data.sheet.teacher}</p>
				<p><strong>Sede:</strong> {data.sheet.location}</p>
				<p><strong>Período:</strong> {data.sheet.academicTerm}</p>
				<p><strong>Alumnos:</strong> {data.sheet.rows.length}</p>
			</div>

			{#if form && 'error' in form}
				<p
					role="alert"
					class="rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-200"
				>
					{form.error}
				</p>
			{:else if form && 'success' in form}
				<p
					role="status"
					class="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 text-sm text-emerald-200"
				>
					{form.success}
				</p>
			{/if}

			<form
				method="POST"
				action={`?/saveGrades&commissionId=${encodeURIComponent(data.sheet.commissionId)}`}
				class="space-y-3"
			>
				<input type="hidden" name="commissionId" value={data.sheet.commissionId} />
				<input type="hidden" name="grades" value={JSON.stringify(pendingChanges)} />
				<input type="hidden" name="conditions" value={JSON.stringify(pendingConditionChanges)} />

				<div class="flex flex-wrap items-center justify-between gap-3">
					<p class="text-sm text-slate-400">
						{editing
							? 'Ingresá las notas y guardá los cambios.'
							: 'Activá la edición para cargar o corregir notas.'}
					</p>

					<div class="flex flex-wrap items-center gap-2">
						{#if !editing}
							<button
								type="button"
								onclick={() => {
									drafts = {};
									editing = true;
								}}
								class="rounded-xl border border-violet-800 bg-white px-5 py-3 font-semibold text-violet-800 transition hover:bg-violet-50"
							>
								Cargar notas
							</button>
						{:else}
							<button
								type="button"
								onclick={() => {
									editing = false;
									drafts = {};
								}}
								class="rounded-xl border border-slate-600 px-5 py-3 font-medium text-slate-200 hover:bg-slate-800"
							>
								Cancelar
							</button>
						{/if}
						<button
							type="button"
							disabled={pendingChanges.length > 0 || pendingConditionChanges.length > 0}
							onclick={() => {
								editing = false;
								drafts = {};
								rosterOpen = true;
							}}
							title={pendingChanges.length || pendingConditionChanges.length
								? 'Guardá o cancelá los cambios de notas primero'
								: 'Administrar alumnos de la comisión'}
							class="inline-flex items-center gap-2 rounded-xl border border-violet-800 bg-white px-5 py-3 font-semibold text-violet-800 transition hover:bg-violet-50 disabled:opacity-50"
						>
							<svg
								aria-hidden="true"
								viewBox="0 0 24 24"
								class="size-5"
								fill="none"
								stroke="currentColor"
								stroke-width="2"
								stroke-linecap="round"
								><circle cx="9" cy="7" r="3" /><path
									d="M2 20v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2M17 8a3 3 0 0 1 0 6m1 1a5 5 0 0 1 4 5"
								/></svg
							>Gestionar alumnos
						</button>
						<button
							type="button"
							onclick={printSavedSheet}
							disabled={printingSheet ||
								rosterOpen ||
								pendingChanges.length > 0 ||
								pendingConditionChanges.length > 0}
							title="Imprimir la planilla guardada con membrete institucional"
							class="inline-flex items-center gap-2 rounded-xl border border-violet-800 bg-white px-5 py-3 font-semibold text-violet-800 transition hover:bg-violet-50 disabled:opacity-50"
						>
							<svg
								aria-hidden="true"
								viewBox="0 0 24 24"
								class="size-5"
								fill="none"
								stroke="currentColor"
								stroke-width="2"
								stroke-linecap="round"
								stroke-linejoin="round"
								><path
									d="M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v8H6z"
								/></svg
							>
							{printingSheet ? 'Preparando impresión…' : 'Imprimir'}
						</button>
					</div>
				</div>

				{#if !data.sheet.storageReady}
					<p
						role="alert"
						class="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-200"
					>
						La base de datos todavía no tiene habilitado el almacenamiento de las seis notas. Podés
						consultar la planilla, pero el guardado permanecerá deshabilitado hasta completar la
						migración.
					</p>
				{/if}

				<div class="overflow-x-auto rounded-xl border border-slate-700">
					<table class="w-full min-w-[1350px] border-collapse text-sm">
						<thead class="bg-slate-800 text-xs uppercase">
							<tr>
								<th class="border border-slate-700 p-3 text-left"> Apellidos y nombres </th>
								<th class="border border-slate-700 p-3">DNI</th>
								<th class="border border-slate-700 p-3" title={data.sheet.columns.practical1 ?? ''}
									>TP 1</th
								>
								<th class="border border-slate-700 p-3" title={data.sheet.columns.partial1 ?? ''}
									>1.er parcial</th
								>
								<th class="border border-slate-700 p-3" title={data.sheet.columns.recovery1 ?? ''}
									>Recup. 1</th
								>
								<th class="border border-slate-700 p-3" title={data.sheet.columns.practical2 ?? ''}
									>TP 2</th
								>
								<th class="border border-slate-700 p-3" title={data.sheet.columns.partial2 ?? ''}
									>2.º parcial</th
								>
								<th class="border border-slate-700 p-3" title={data.sheet.columns.recovery2 ?? ''}
									>Recup. 2</th
								>
								<th class="border border-slate-700 p-3">Calificación Final</th>
								<th class="border border-slate-700 p-3">Asistencia (%)</th>
								<th class="border border-slate-700 p-3">Condición</th>
							</tr>
						</thead>

						<tbody>
							{#each data.sheet.rows as student (student.enrollmentId)}
								<tr class="hover:bg-slate-800/60">
									<td class="border border-slate-700 p-3 font-medium">
										{student.number}. {student.fullName}
									</td>
									<td class="border border-slate-700 p-3 text-center">
										{student.dni}
									</td>
									{#each columnSlots as slot (slot.key)}
										{@const cell = student.editable[slot.key]}
										<td class="border border-slate-700 p-2 text-center">
											{#if cell?.conflict}
												<span
													class="text-xs text-amber-300"
													title="Hay una nota de evaluación y otra de planilla. Se requiere revisión."
												>
													{student.grades[slot.key]}
												</span>
											{:else if editing}
												<input
													type="text"
													inputmode="decimal"
													autocomplete="off"
													aria-label={`Nota ${slot.label} de ${student.fullName}`}
													title={cell?.isClosed
														? 'Evaluación cerrada'
														: cell
															? `Escala: 0 a ${cell.maxScore}. Admite AUS y JUS.`
															: 'Columna pendiente de vinculación para guardar'}
													disabled={Boolean(
														cell && (cell.isClosed || cell.gradingMode !== 'NUMERIC')
													)}
													value={drafts[`${student.enrollmentId}:${slot.key}`] ?? cell?.value ?? ''}
													oninput={(event) => {
														drafts = {
															...drafts,
															[`${student.enrollmentId}:${slot.key}`]: event.currentTarget.value
														};
													}}
													class="w-20 rounded-lg border border-slate-600 bg-slate-950 px-2 py-2 text-center text-white transition outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-500/30 disabled:opacity-50"
												/>
												{#if formatSheetGradeWords(drafts[`${student.enrollmentId}:${slot.key}`] ?? cell?.value ?? '')}
													<span class="mt-1 block text-xs text-slate-400"
														>{formatSheetGradeWords(
															drafts[`${student.enrollmentId}:${slot.key}`] ?? cell?.value ?? ''
														)}</span
													>
												{/if}
												{#if cell?.needsReconciliation}
													<span
														class="mt-1 block text-xs text-amber-300"
														title="Al editar y guardar esta nota, se trasladará a la evaluación asociada."
														>Por vincular</span
													>
												{/if}
											{:else}
												<span
													title={cell?.isClosed ? 'Evaluación cerrada' : 'Evaluación no disponible'}
												>
													{student.grades[slot.key]}
												</span>
												{#if formatSheetGradeWords(cell?.value ?? '')}
													<span class="mt-1 block text-xs text-slate-400"
														>{formatSheetGradeWords(cell?.value ?? '')}</span
													>
												{/if}
												{#if cell?.needsReconciliation}
													<span class="mt-1 block text-xs text-amber-300">Por vincular</span>
												{/if}
											{/if}
										</td>
									{/each}

									<td class="border border-slate-700 p-3 text-center font-semibold">
										{formatSheetFinalAverage(student)}
									</td>
									<td class="border border-slate-700 p-3 text-center">
										{#if editing}
											<div class="flex items-center justify-center gap-1">
												<input
													type="text"
													inputmode="decimal"
													autocomplete="off"
													maxlength="6"
													aria-label={`Asistencia de ${student.fullName}`}
													title="Porcentaje manual de 0 a 100. Dejar vacío para usar la asistencia registrada."
													placeholder={student.automaticAttendancePercent === null
														? '—'
														: String(student.automaticAttendancePercent).replace('.', ',')}
													value={drafts[`${student.enrollmentId}:attendance`] ??
														(student.manualAttendancePercent === null
															? ''
															: String(student.manualAttendancePercent).replace('.', ','))}
													oninput={(event) => {
														drafts = {
															...drafts,
															[`${student.enrollmentId}:attendance`]: event.currentTarget.value
														};
													}}
													class="w-20 rounded-lg border border-slate-600 bg-slate-950 px-2 py-2 text-center text-white"
												/>
												<span>%</span>
											</div>
											<span class="mt-1 block text-xs text-slate-400">Vacío: automático</span>
										{:else if student.attendancePercent === null}
											<span class="text-xs text-slate-400">Sin registros</span>
										{:else}
											<span class="font-semibold"
												>{student.attendancePercent.toLocaleString('es-AR', {
													minimumFractionDigits: 2,
													maximumFractionDigits: 2
												})} %</span
											>
											{#if student.manualAttendancePercent !== null}
												<span
													class="mt-1 block text-xs text-amber-300"
													title={student.automaticAttendancePercent === null
														? 'No hay asistencias diarias registradas'
														: `Asistencia registrada: ${student.automaticAttendancePercent} %`}
													>Manual</span
												>
											{/if}
										{/if}
									</td>
									<td class="border border-slate-700 p-3 text-center">
										{#if editing}
											<select
												aria-label={`Condición de ${student.fullName}`}
												class="min-w-40 rounded-lg border border-slate-600 bg-slate-950 px-2 py-2 text-sm text-white"
												value={drafts[`${student.enrollmentId}:condition`] ??
													student.conditionValue}
												onchange={(event) => {
													drafts = {
														...drafts,
														[`${student.enrollmentId}:condition`]: event.currentTarget.value
													};
												}}
											>
												{#each COURSE_SHEET_CONDITIONS as condition}
													<option value={condition}
														>{COURSE_SHEET_CONDITION_LABELS[condition]}</option
													>
												{/each}
											</select>
										{:else}
											<span
												title={student.conditionIsManual
													? `Condición manual de planilla. Condición oficial: ${student.officialConditionLabel}`
													: 'Condición académica existente'}>{student.condition}</span
											>
										{/if}
									</td>
								</tr>
							{:else}
								<tr>
									<td colspan="11" class="p-8 text-center text-slate-400">
										No hay alumnos con inscripción activa en esta comisión.
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
				{#if editing}
					<div class="flex flex-wrap items-center justify-between gap-3">
						<p class="text-sm text-slate-400">
							{pendingChanges.length + pendingConditionChanges.length} celdas modificadas
						</p>
						<button
							type="submit"
							disabled={pendingChanges.length + pendingConditionChanges.length === 0 ||
								!data.sheet.storageReady}
							class="rounded-xl bg-indigo-600 px-6 py-3 font-semibold text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
						>
							Guardar calificaciones
						</button>
					</div>
				{/if}
			</form>

			<p class="text-xs leading-5 text-amber-200">
				* Se muestra el promedio calculado disponible, que puede estar incompleto. No constituye una
				calificación final oficial. La condición académica solo aparece como confirmada cuando
				existe un resultado expresamente confirmado. La asistencia sin registros computables se
				muestra como «—».
			</p>

			{#if data.sheet.unmapped.length > 0}
				<div class="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4">
					<p class="font-semibold text-amber-200">Evaluaciones que requieren revisión</p>
					<p class="mt-1 text-sm text-slate-300">
						Estas evaluaciones no pudieron ubicarse en las seis columnas de la planilla:
					</p>
					<ul class="mt-2 list-disc pl-5 text-sm">
						{#each data.sheet.unmapped as evaluation (evaluation.id)}
							<li>{evaluation.title} ({evaluation.type})</li>
						{/each}
					</ul>
				</div>
			{/if}
		</section>
	{/if}
</div>

{#if rosterOpen && data.sheet}
	<RosterDialog
		commissionId={data.sheet.commissionId}
		subject={data.sheet.subject}
		onClose={() => {
			rosterOpen = false;
		}}
	/>
{/if}
