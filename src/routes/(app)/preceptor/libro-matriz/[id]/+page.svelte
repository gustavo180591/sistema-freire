<script lang="ts">
	import { enhance } from '$app/forms';
	import type { SubmitFunction } from '@sveltejs/kit';
	import { moveMatrixSubject, orderMatrixRows } from '$lib/academic/matrix-book-order';
	import { resolve } from '$app/paths';

	import { formatDni } from '$lib/utils/dni';
	import { formatGradeInWords } from '$lib/utils/grade-in-words';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData | null } = $props();
	const listQuery = $derived(data.listQuery);
	function detailAction(action: string) {
		return `?/${action}${listQuery ? `&${listQuery}` : ''}`;
	}

	function formatDate(value: string | Date | null | undefined): string {
		if (!value) return '';

		return new Intl.DateTimeFormat('es-AR', {
			day: '2-digit',
			month: '2-digit',
			year: '2-digit',
			timeZone: 'UTC'
		}).format(new Date(value));
	}

	function formatGrade(value: number | null | undefined): string {
		if (value === null || value === undefined) return '';

		return value.toFixed(2).replace('.', ',');
	}

	function birthDateParts(value: string | Date | null | undefined) {
		if (!value) {
			return {
				day: '',
				month: '',
				year: ''
			};
		}

		const date = new Date(value);

		return {
			day: String(date.getUTCDate()).padStart(2, '0'),
			month: new Intl.DateTimeFormat('es-AR', {
				month: 'long',
				timeZone: 'UTC'
			})
				.format(date)
				.toUpperCase(),
			year: String(date.getUTCFullYear())
		};
	}

	function yearLabel(yearLevel: number): string {
		const labels: Record<number, string> = {
			1: 'PRIMER AÑO',
			2: 'SEGUNDO AÑO',
			3: 'TERCER AÑO',
			4: 'CUARTO AÑO',
			5: 'QUINTO AÑO',
			6: 'SEXTO AÑO'
		};

		return labels[yearLevel] ?? `${yearLevel}° AÑO`;
	}

	function academicYearLabel(
		rows: Array<{
			accreditation: {
				academicYear: number | null;
			} | null;
		}>
	): string {
		const years = Array.from(
			new Set(
				rows
					.map((row) => row.accreditation?.academicYear)
					.filter((year): year is number => year !== null && year !== undefined)
			)
		).sort((a, b) => a - b);

		return years.join(' / ');
	}

	function createGradeDrafts(): Record<string, string> {
		return Object.fromEntries(
			data.matrix.years.flatMap((year) =>
				year.rows.map((row) => [
					row.subjectId,
					row.accreditation?.grade !== null && row.accreditation?.grade !== undefined
						? formatGrade(row.accreditation.grade)
						: ''
				])
			)
		);
	}

	function isEquivalenceFolio(value: string): boolean {
		return (
			value
				.normalize('NFD')
				.replace(/[\u0300-\u036f]/g, '')
				.trim()
				.toLowerCase() === 'equivalencia'
		);
	}

	function handleFolioInput(subjectId: string): void {
		const value = folioDrafts[subjectId] ?? '';

		if (value.trim().toLowerCase() === 'e') {
			folioDrafts[subjectId] = 'Equivalencia';
		}
	}

	function gradeInWords(value: string): string {
		const normalizedValue = value.trim().replace(',', '.');

		if (!normalizedValue) return '';

		if (!/^(?:10|[0-9])(?:\.\d{0,2})?$/.test(normalizedValue)) {
			return '';
		}

		const grade = Number(normalizedValue);

		if (!Number.isFinite(grade) || grade < 0 || grade > 10) {
			return '';
		}

		return formatGradeInWords(grade) ?? '';
	}

	let gradeDrafts = $state<Record<string, string>>(createGradeDrafts());

	function dateInputValue(value: string | Date | null | undefined): string {
		if (!value) return '';

		const date = new Date(value);

		if (Number.isNaN(date.getTime())) {
			return '';
		}

		return date.toISOString().slice(0, 10);
	}

	function createFolioDrafts(): Record<string, string> {
		return Object.fromEntries(
			data.matrix.years.flatMap((year) =>
				year.rows.map((row) => [row.subjectId, row.accreditation?.folio ?? ''])
			)
		);
	}

	function createDateDrafts(): Record<string, string> {
		return Object.fromEntries(
			data.matrix.years.flatMap((year) =>
				year.rows.map((row) => [row.subjectId, dateInputValue(row.accreditation?.accreditedAt)])
			)
		);
	}

	function createOtherEstablishmentDrafts(): Record<string, string> {
		return Object.fromEntries(
			data.matrix.years.flatMap((year) =>
				year.rows.map((row) => {
					const establishment = row.accreditation?.establishment?.trim();

					return [
						row.subjectId,
						establishment && establishment !== 'ISFD "Paulo Freire" 1117' ? establishment : ''
					];
				})
			)
		);
	}

	let folioDrafts = $state<Record<string, string>>(createFolioDrafts());
	let dateDrafts = $state<Record<string, string>>(createDateDrafts());

	let otherEstablishmentDrafts = $state<Record<string, string>>(createOtherEstablishmentDrafts());

	type MatrixYear = PageData['matrix']['years'][number];
	let orderDraft = $state<{
		yearLevel: number;
		planId: string;
		version: number;
		ids: string[];
	} | null>(null);
	let draggedSubject = $state<string | null>(null);
	let dropTarget = $state<string | null>(null);
	let savingOrder = $state(false);
	let orderFeedback = $state('');
	let orderNetworkError = $state('');

	async function printMatrixYear(year: MatrixYear) {
		if (orderDraft || savingOrder) return;

		const savedGrades = createGradeDrafts();
		const savedFolios = createFolioDrafts();
		const savedDates = createDateDrafts();
		const savedEstablishments = createOtherEstablishmentDrafts();

		const hasUnsavedChanges = year.rows.some(
			({ subjectId }) =>
				(gradeDrafts[subjectId] ?? '') !== (savedGrades[subjectId] ?? '') ||
				(folioDrafts[subjectId] ?? '') !== (savedFolios[subjectId] ?? '') ||
				(dateDrafts[subjectId] ?? '') !== (savedDates[subjectId] ?? '') ||
				(otherEstablishmentDrafts[subjectId] ?? '') !== (savedEstablishments[subjectId] ?? '')
		);

		if (
			hasUnsavedChanges &&
			!window.confirm(
				'Hay cambios sin guardar. Se imprimirán únicamente los datos guardados. ¿Continuar?'
			)
		) {
			return;
		}

		const preview = window.open('', '_blank', 'width=1200,height=850');

		if (!preview) {
			window.alert('Permití las ventanas emergentes para imprimir el Libro Matriz.');
			return;
		}

		preview.opener = null;

		const doc = preview.document;
		const student = data.matrix.student;

		doc.documentElement.lang = 'es-AR';
		doc.title = `Libro Matriz - ${student.lastName} - ${yearLabel(year.yearLevel)}`;

		const style = doc.createElement('style');

		style.textContent = `
        @page {
            size: A4 landscape;
            margin: 8mm;
        }

        * {
            box-sizing: border-box;
        }

        body {
            margin: 0;
            padding: 12px;
            color: #000;
            background: #fff;
            font-family: "Times New Roman", serif;
            font-size: 10pt;
        }

        .matrix-print-sheet {
            display: flow-root;
            width: 280mm;
            margin: 0 auto;
        }

        .institutional-letterhead {
            display: block;
            width: 100%;
            max-height: 29mm;
            object-fit: contain;
            margin: 0 auto 2mm;
        }

        h1, h2, h3 {
            text-align: center;
            margin: 1mm 0;
        }

        h1 { font-size: 13pt; }
        h2 { font-size: 12pt; }
        h3 {
            font-size: 11pt;
            letter-spacing: 1.5px;
        }

        .student-data {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 1mm 5mm;
            margin: 2mm 0;
            font-size: 9pt;
            line-height: 1.2;
        }

        .student-data p {
            margin: 0;
            border-bottom: 0.5pt solid #555;
            padding: 0.7mm 0;
            overflow-wrap: anywhere;
        }

        .academic-year {
            text-align: right;
            margin: 1mm 0;
            font-weight: bold;
            font-size: 9pt;
        }

        table {
            width: 100%;
            table-layout: fixed;
            border-collapse: collapse;
            font-size: 9pt;
            line-height: 1.15;
        }

        th, td {
            border: 0.6pt solid #222;
            padding: 1.15mm 1mm;
            vertical-align: middle;
            overflow-wrap: anywhere;
        }

        th {
            text-align: center;
            font-weight: bold;
        }

        tbody td {
            text-align: center;
        }

        tbody td:first-child {
            text-align: left;
            font-weight: bold;
        }

        tbody td:last-child {
            text-align: left;
        }

        tbody tr {
            height: 5.5mm;
            break-inside: avoid;
            page-break-inside: avoid;
        }

        thead {
            display: table-header-group;
        }

        .toolbar {
            display: flex;
            justify-content: flex-end;
            gap: 10px;
            margin-bottom: 20px;
        }

        .toolbar button {
            padding: 9px 18px;
            border: 1px solid #5b21b6;
            border-radius: 8px;
            background: white;
            color: #5b21b6;
            font-weight: bold;
            cursor: pointer;
        }

        .toolbar button:disabled {
            opacity: 0.5;
            cursor: not-allowed;
        }

        .notice {
            text-align: center;
            font-size: 9pt;
            font-weight: bold;
            margin: 1mm 0;
        }

        @media print {
            html, body {
                margin: 0 !important;
                padding: 0 !important;
                background: white;
            }

            .toolbar {
                display: none !important;
            }

            .matrix-print-sheet {
                margin: 0 auto;
            }
        }
`;

		doc.head.appendChild(style);
		doc.body.replaceChildren();

		function append<K extends keyof HTMLElementTagNameMap>(
			parent: HTMLElement,
			tag: K,
			value?: string
		): HTMLElementTagNameMap[K] {
			const element = doc.createElement(tag);

			if (value !== undefined) {
				element.textContent = value;
			}

			parent.appendChild(element);

			return element;
		}

		const toolbar = append(doc.body, 'div');
		toolbar.className = 'toolbar';

		const printButton = append(toolbar, 'button', 'Imprimir / Guardar PDF');
		printButton.disabled = true;
		printButton.onclick = () => preview.print();

		const closeButton = append(toolbar, 'button', 'Cerrar');
		closeButton.onclick = () => preview.close();

		const letterhead = append(doc.body, 'img');

		letterhead.className = 'institutional-letterhead';
		letterhead.alt = 'Membrete institucional Paulo Freire';

		letterhead.src = new URL(resolve('/api/institution/letterhead'), window.location.origin).href;
		append(doc.body, 'h2', 'LIBRO MATRIZ');

		const header = append(doc.body, 'div');
		header.className = 'student-data';

		append(
			header,
			'p',
			`Alumno: ${student.lastName.toUpperCase()}, ${student.firstName.toUpperCase()}`
		);
		append(header, 'p', `DNI: ${formatDni(student.dni)}`);
		append(header, 'p', `Lugar de nacimiento: ${student.birthPlace ?? ''}`);

		const birth = birthDateParts(student.birthDate);

		append(
			header,
			'p',
			`Fecha de nacimiento: ${birth.day ? `${birth.day} de ${birth.month} de ${birth.year}` : ''}`
		);

		append(header, 'p', `Ingresó con certificado de: ${student.entryCertificateTitle ?? ''}`);
		append(header, 'p', `Expedido por: ${student.entryCertificateIssuer ?? ''}`);
		append(header, 'p', `Carrera: ${student.career.name}`);
		append(header, 'p', `Plan: ${student.studyPlan?.code ?? ''}`);
		append(header, 'p', `Sede: ${student.location?.name ?? ''}`);

		if (data.matrix.curriculumSource === 'CAREER_REFERENCE') {
			const notice = append(doc.body, 'p', 'Referencia curricular — sin plan de estudios asignado');
			notice.className = 'notice';
		}

		append(doc.body, 'h3', yearLabel(year.yearLevel));

		const academicYear = append(doc.body, 'div', `AÑO: ${academicYearLabel(year.rows)}`);

		academicYear.className = 'academic-year';

		const table = append(doc.body, 'table');
		const colgroup = append(table, 'colgroup');

		for (const width of [33, 9, 12, 8, 15, 23]) {
			append(colgroup, 'col').style.width = `${width}%`;
		}

		const thead = append(table, 'thead');
		const firstHeader = append(thead, 'tr');

		append(firstHeader, 'th', 'Asignaturas').rowSpan = 2;
		append(firstHeader, 'th', 'Calificaciones').colSpan = 4;
		append(firstHeader, 'th', 'Establecimiento').rowSpan = 2;

		const secondHeader = append(thead, 'tr');

		for (const label of ['En Núm.', 'En Letras', 'Folio', 'Fecha']) {
			append(secondHeader, 'th', label);
		}

		const tbody = append(table, 'tbody');

		for (const row of year.rows) {
			const tr = append(tbody, 'tr');
			const accreditation = row.accreditation;

			const date = dateInputValue(accreditation?.accreditedAt).split('-').reverse().join('/');

			const establishment =
				accreditation?.establishment ??
				(accreditation && !isEquivalenceFolio(accreditation.folio ?? '')
					? 'ISFD "Paulo Freire" 1117'
					: '');

			const values = [
				row.name.toUpperCase(),
				formatGrade(accreditation?.grade),
				accreditation?.gradeInWords ?? '',
				accreditation?.folio ?? '',
				date,
				[establishment, accreditation?.officialReference].filter(Boolean).join(' — ')
			];

			for (const value of values) {
				append(tr, 'td', value);
			}
		}

		for (let i = year.rows.length; i < 12; i++) {
			const tr = append(tbody, 'tr');

			for (let j = 0; j < 6; j++) {
				append(tr, 'td', '');
			}
		}

		try {
			await letterhead.decode();
		} catch {
			preview.close();

			window.alert('No se pudo cargar el membrete institucional. Volvé a intentar la impresión.');

			return;
		}

		if (preview.closed) return;

		// Agrupar todo el documento, excepto los controles.
		const sheet = append(doc.body, 'div');
		sheet.className = 'matrix-print-sheet';

		for (const child of Array.from(doc.body.children)) {
			if (child !== toolbar && child !== sheet) {
				sheet.appendChild(child);
			}
		}

		await doc.fonts.ready;

		if (preview.closed) return;

		// A4 horizontal: 297 x 210 mm.
		// Margenes de 8 mm: area disponible 281 x 194 mm.
		// Reservamos un pequeño margen de seguridad.
		const mmToPx = 96 / 25.4;
		const maxWidth = 280 * mmToPx;
		const maxHeight = 192 * mmToPx;

		const bounds = sheet.getBoundingClientRect();

		const scale = Math.min(1, maxWidth / bounds.width, maxHeight / bounds.height);

		if (scale < 0.999) {
			if (!CSS.supports('zoom', String(scale))) {
				window.alert('El navegador no admite el ajuste automatico. Utiliza Chrome o Chromium.');
				return;
			}

			sheet.style.setProperty('zoom', String(Math.floor(scale * 1000) / 1000));
		}

		// Verificar el tamaño efectivo después del ajuste.
		const fitted = sheet.getBoundingClientRect();

		if (fitted.height > maxHeight + 1 || fitted.width > maxWidth + 1) {
			window.alert('No fue posible ajustar el documento a una sola hoja A4.');
			return;
		}

		if (
			scale < 0.75 &&
			!window.confirm(
				'Para imprimir todas las materias en una sola hoja se reducira el tamaño del texto. ¿Continuar?'
			)
		) {
			preview.close();
			return;
		}

		printButton.disabled = false;

		preview.focus();
		preview.print();
	}

	function startOrdering(year: MatrixYear) {
		const planId = data.matrix.student.studyPlanId;
		if (!planId || savingOrder || orderDraft) return;
		orderDraft = {
			yearLevel: year.yearLevel,
			planId,
			version: year.orderVersion,
			ids: year.rows.map((row) => row.subjectId)
		};
		orderFeedback = '';
		orderNetworkError = '';
	}

	function finishOrdering() {
		orderDraft = null;
		draggedSubject = null;
		dropTarget = null;
		orderFeedback = '';
		orderNetworkError = '';
	}

	function visibleRows(year: MatrixYear) {
		return orderDraft?.yearLevel === year.yearLevel
			? orderMatrixRows(year.rows, orderDraft.ids)
			: year.rows;
	}

	function moveSubject(source: string, target: string) {
		if (!orderDraft || savingOrder) return;
		orderDraft.ids = moveMatrixSubject(orderDraft.ids, source, target);
		orderFeedback = `Materia movida a la posición ${orderDraft.ids.indexOf(source) + 1}.`;
	}

	function startDrag(event: DragEvent, yearLevel: number, subjectId: string) {
		if (savingOrder || orderDraft?.yearLevel !== yearLevel || !event.dataTransfer) {
			event.preventDefault();
			return;
		}
		draggedSubject = subjectId;
		event.dataTransfer.setData('text/plain', subjectId);
		event.dataTransfer.effectAllowed = 'move';
		const row = (event.currentTarget as HTMLElement).closest('tr');
		if (row) event.dataTransfer.setDragImage(row, 20, 20);
	}

	function dragOver(event: DragEvent, yearLevel: number, target: string) {
		if (savingOrder || orderDraft?.yearLevel !== yearLevel || !draggedSubject) return;
		event.preventDefault();
		if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
		dropTarget = target;
	}

	function endDrag() {
		draggedSubject = null;
		dropTarget = null;
	}

	function dropSubject(event: DragEvent, yearLevel: number, target: string) {
		if (savingOrder || orderDraft?.yearLevel !== yearLevel || !draggedSubject) return;
		event.preventDefault();
		moveSubject(draggedSubject, target);
		endDrag();
	}

	const enhanceOrder: SubmitFunction = ({ cancel }) => {
		if (savingOrder || !orderDraft) {
			cancel();
			return;
		}
		savingOrder = true;
		orderNetworkError = '';
		return async ({ result, update }) => {
			try {
				if (result.type === 'error') {
					orderNetworkError =
						'No se pudo confirmar el guardado. Verificá el orden antes de reintentar.';
					return;
				}
				await update({ reset: false, invalidateAll: result.type === 'success' });
				if (result.type === 'success') finishOrdering();
			} finally {
				savingOrder = false;
			}
		};
	};

	const birthDate = $derived(birthDateParts(data.matrix.student.birthDate));
</script>

<svelte:head>
	<title>
		Libro Matriz · {data.matrix.student.lastName}, {data.matrix.student.firstName} | Sistema Freire
	</title>
</svelte:head>

<div class="min-h-screen bg-slate-950 text-white">
	<div class="mx-auto max-w-[1600px] px-4 py-8 sm:px-6 lg:px-8">
		<div class="mb-6 flex flex-wrap items-center justify-between gap-4">
			<div>
				<a
					href={`${resolve('/preceptor/libro-matriz')}${listQuery ? `?${listQuery}` : ''}`}
					class="text-sm font-semibold text-indigo-300 transition hover:text-indigo-200"
				>
					← Volver al Libro Matriz
				</a>

				<h1 class="mt-4 text-2xl font-bold sm:text-3xl">Libro Matriz</h1>

				<p class="mt-1 text-sm text-slate-400">
					{data.matrix.student.lastName.toUpperCase()},
					{data.matrix.student.firstName.toUpperCase()}
				</p>
			</div>

			<details class="w-full sm:w-auto">
				<summary
					class="cursor-pointer list-none rounded-xl border border-slate-600 bg-slate-900 px-4 py-2 text-sm font-semibold text-slate-200 transition hover:border-indigo-400"
				>
					Editar datos de cabecera
				</summary>

				<div class="mt-3 w-full rounded-2xl border border-slate-700 bg-slate-900 p-5 sm:w-[520px]">
					<form
						method="POST"
						action={detailAction('saveHeader')}
						class="space-y-4"
						onsubmit={(event) => {
							if (orderDraft) event.preventDefault();
						}}
					>
						<input type="hidden" name="studyPlanId" value={data.matrix.student.studyPlanId ?? ''} />

						<div>
							<label for="birthPlace" class="mb-2 block text-sm font-medium text-slate-300">
								Lugar de nacimiento
							</label>

							<input
								id="birthPlace"
								name="birthPlace"
								value={data.matrix.student.birthPlace ?? ''}
								class="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 outline-none focus:border-indigo-400"
							/>
						</div>

						<div>
							<label
								for="entryCertificateTitle"
								class="mb-2 block text-sm font-medium text-slate-300"
							>
								Ingresó con certificado de
							</label>

							<input
								id="entryCertificateTitle"
								name="entryCertificateTitle"
								value={data.matrix.student.entryCertificateTitle ?? ''}
								placeholder="Ej: Bachiller en Humanidades y Ciencias Sociales"
								class="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 outline-none focus:border-indigo-400"
							/>
						</div>

						<div>
							<label
								for="entryCertificateIssuer"
								class="mb-2 block text-sm font-medium text-slate-300"
							>
								Expedido por
							</label>

							<input
								id="entryCertificateIssuer"
								name="entryCertificateIssuer"
								value={data.matrix.student.entryCertificateIssuer ?? ''}
								placeholder="Institución que expidió el certificado"
								class="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 outline-none focus:border-indigo-400"
							/>
						</div>

						<button
							type="submit"
							disabled={!!orderDraft}
							class="w-full rounded-xl bg-white px-4 py-3 font-semibold text-slate-950 transition hover:bg-slate-100 disabled:opacity-50"
						>
							Guardar datos
						</button>
					</form>
				</div>
			</details>
		</div>

		{#if data.matrix.curriculumSource === 'CAREER_REFERENCE'}
			<div class="mb-6 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-amber-100">
				<p class="font-semibold">Este alumno todavía no tiene un plan de estudios asignado.</p>
				<p class="mt-1 text-sm text-amber-100/80">
					Asigná el plan correspondiente desde el listado de Libro Matriz antes de considerar este
					registro como oficial.
				</p>
			</div>
		{/if}

		{#if form && 'headerError' in form && form.headerError}
			<div class="mb-6 rounded-2xl border border-red-500/40 bg-red-500/10 p-4 text-red-200">
				{form.headerError}
			</div>
		{/if}

		{#if form && 'headerSuccess' in form && form.headerSuccess}
			<div
				class="mb-6 rounded-2xl border border-emerald-800 bg-white p-4 font-medium text-emerald-800 shadow-sm"
			>
				{form.message}
			</div>
		{/if}

		{#if form && 'gradeError' in form && form.gradeError}
			<div class="mb-6 rounded-2xl border border-red-500/40 bg-red-500/10 p-4 text-red-200">
				{form.gradeError}
			</div>
		{/if}

		{#if form && 'gradeSuccess' in form && form.gradeSuccess}
			<div
				class="mb-6 rounded-2xl border border-emerald-800 bg-white p-4 font-medium text-emerald-800 shadow-sm"
			>
				{form.message}
			</div>
		{/if}

		{#if orderNetworkError}
			<div role="alert" class="mb-6 rounded-xl border border-red-500 bg-red-950 p-4 text-red-100">
				{orderNetworkError}
			</div>
		{/if}
		{#if orderDraft && form && 'orderError' in form && form.orderError}
			<div role="alert" class="mb-6 rounded-xl border border-red-500 bg-red-950 p-4 text-red-100">
				{form.orderError}
			</div>
		{/if}
		{#if !orderDraft && form && 'orderSuccess' in form && form.orderSuccess}
			<div
				role="status"
				class="mb-6 rounded-xl border border-emerald-800 bg-white p-4 text-emerald-800"
			>
				{form.message}
			</div>
		{/if}
		<div class="overflow-x-auto rounded-2xl shadow-2xl">
			<div class="min-w-[1120px] bg-white p-8 text-slate-950 lg:p-12">
				<div class="mx-auto max-w-[1380px] font-serif">
					<!-- CABECERA DEL LIBRO MATRIZ -->
					<section class="space-y-5 text-[15px] leading-relaxed">
						<div class="grid grid-cols-[1.45fr_1fr] gap-x-10">
							<div class="flex items-end gap-2">
								<span class="shrink-0 text-slate-700">Señor</span>

								<span
									class="min-h-7 flex-1 border-b border-slate-700 px-2 text-lg font-semibold tracking-wide"
								>
									{data.matrix.student.lastName.toUpperCase()},
									{data.matrix.student.firstName.toUpperCase()}
								</span>
							</div>

							<div class="flex items-end gap-2">
								<span class="shrink-0 text-slate-700">nacido en</span>

								<span class="min-h-7 flex-1 border-b border-slate-700 px-2 font-semibold uppercase">
									{data.matrix.student.birthPlace ?? ''}
								</span>
							</div>
						</div>

						<div class="grid grid-cols-[1.3fr_1fr] gap-x-10">
							<div class="flex items-end gap-2">
								<span class="shrink-0 text-slate-700">el</span>

								<span class="min-w-12 border-b border-slate-700 px-2 text-center font-semibold">
									{birthDate.day}
								</span>

								<span class="text-slate-700">de</span>

								<span class="min-w-40 border-b border-slate-700 px-2 text-center font-semibold">
									{birthDate.month}
								</span>

								<span class="text-slate-700">del</span>

								<span class="min-w-20 border-b border-slate-700 px-2 text-center font-semibold">
									{birthDate.year}
								</span>
							</div>

							<div class="flex items-end gap-2">
								<span class="shrink-0 font-semibold text-slate-700">L.E./L.C./DNI</span>

								<span
									class="min-h-7 flex-1 border-b border-slate-700 px-2 text-lg font-semibold tracking-wide"
								>
									{formatDni(data.matrix.student.dni)}
								</span>
							</div>
						</div>

						<div class="grid grid-cols-[1.45fr_1fr] gap-x-10">
							<div class="flex items-end gap-2">
								<span class="shrink-0 font-semibold text-slate-700 uppercase">
									Ingresó con certificado de:
								</span>

								<span class="min-h-7 flex-1 border-b border-slate-700 px-2 font-semibold uppercase">
									{data.matrix.student.entryCertificateTitle ?? ''}
								</span>
							</div>

							<div class="flex items-end gap-2">
								<span class="shrink-0 font-semibold text-slate-700 uppercase"> Expedido por: </span>

								<span class="min-h-7 flex-1 border-b border-slate-700 px-2 font-semibold uppercase">
									{data.matrix.student.entryCertificateIssuer ?? ''}
								</span>
							</div>
						</div>

						<div class="grid grid-cols-[1fr_260px] gap-x-10">
							<div class="flex items-end gap-2">
								<span class="shrink-0 font-bold text-slate-800 uppercase"> Carrera: </span>

								<span
									class="min-h-7 flex-1 border-b border-slate-700 px-2 text-base font-semibold uppercase"
								>
									{data.matrix.student.career.name}
								</span>
							</div>

							<div class="flex items-end gap-2">
								<span class="shrink-0 font-bold text-slate-800 uppercase"> Plan: </span>

								<span
									class="min-h-7 flex-1 border-b border-slate-700 px-2 text-center text-xl font-bold"
								>
									{data.matrix.student.studyPlan?.code ?? ''}
								</span>
							</div>
						</div>
					</section>

					<!-- AÑOS DEL PLAN -->
					{#if data.matrix.years.length === 0}
						<div class="mt-12 border border-slate-400 p-8 text-center text-slate-500">
							No hay asignaturas configuradas para este plan.
						</div>
					{:else}
						{#each data.matrix.years as year (year.yearLevel)}
							<section class="mt-12">
								<div class="mb-4 grid grid-cols-[1fr_auto] items-end">
									<h2 class="text-center text-xl font-bold tracking-[0.18em]">
										{yearLabel(year.yearLevel)}
									</h2>

									<div class="flex items-end gap-2 text-lg">
										<span class="font-semibold">AÑO</span>

										<span
											class="min-w-28 border-b border-slate-700 px-3 text-center text-xl font-semibold"
										>
											{academicYearLabel(year.rows)}
										</span>
									</div>
								</div>

								{#if orderDraft?.yearLevel === year.yearLevel}
									<form
										method="POST"
										action={detailAction('saveOrder')}
										id={`matrix-order-${year.yearLevel}`}
										use:enhance={enhanceOrder}
									>
										<input type="hidden" name="orderYear" value={orderDraft.yearLevel} />
										<input type="hidden" name="orderPlanId" value={orderDraft.planId} />
										<input type="hidden" name="orderVersion" value={orderDraft.version} />
										<input
											type="hidden"
											name="orderSubjectIds"
											value={JSON.stringify(orderDraft.ids)}
										/>
									</form>
								{/if}
								<form
									method="POST"
									action={detailAction('saveGrades')}
									onsubmit={(event) => {
										if (orderDraft) event.preventDefault();
									}}
								>
									<div class="mb-3 flex flex-wrap items-center justify-end gap-2 font-sans">
										{#if orderDraft?.yearLevel === year.yearLevel}
											<button
												type="submit"
												form={`matrix-order-${year.yearLevel}`}
												disabled={savingOrder}
												class="rounded-lg border border-violet-800 bg-white px-4 py-2 text-sm font-semibold text-violet-800 transition hover:bg-violet-50 disabled:opacity-50"
											>
												{savingOrder ? 'Guardando orden…' : 'Guardar orden'}
											</button>
											<button
												type="button"
												disabled={savingOrder}
												onclick={finishOrdering}
												class="rounded-lg border border-slate-400 px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50"
												>Cancelar</button
											>
										{:else}
											<button
												type="button"
												disabled={!!orderDraft ||
													!data.matrix.student.studyPlanId ||
													year.rows.length < 2}
												onclick={() => startOrdering(year)}
												class="flex items-center gap-2 rounded-lg border border-indigo-400 bg-indigo-50 px-4 py-2 text-sm font-semibold text-indigo-800 hover:bg-indigo-100 disabled:opacity-50"
											>
												<span aria-hidden="true">↕</span> Ordenar materias
											</button>
										{/if}

										<button
											type="submit"
											disabled={!!orderDraft}
											class="rounded-lg border border-slate-400 bg-slate-100 px-4 py-2 text-sm font-semibold text-slate-800 transition hover:bg-slate-200 disabled:opacity-50"
										>
											Guardar notas
										</button>

										<button
											type="button"
											disabled={!!orderDraft || savingOrder}
											onclick={() => printMatrixYear(year)}
											title="Imprimir las notas guardadas de este año"
											class="inline-flex items-center gap-2 rounded-lg border border-violet-800 bg-white px-4 py-2 text-sm font-semibold text-violet-800 transition hover:bg-violet-50 disabled:opacity-50"
										>
											<svg
												xmlns="http://www.w3.org/2000/svg"
												viewBox="0 0 24 24"
												fill="none"
												stroke="currentColor"
												stroke-width="2"
												stroke-linecap="round"
												stroke-linejoin="round"
												class="size-4"
												aria-hidden="true"
											>
												<path d="M6 9V2h12v7" />
												<path
													d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"
												/>
												<path d="M6 14h12v8H6z" />
											</svg>

											Imprimir
										</button>
									</div>
									{#if orderDraft?.yearLevel === year.yearLevel}
										<p class="mb-3 rounded-lg bg-indigo-50 p-3 font-sans text-sm text-indigo-900">
											Arrastrá las materias desde el icono de agarre o usá las flechas. Los datos de
											cada materia se conservan. Guardá o cancelá el orden antes de guardar notas.
										</p>
										<p class="sr-only" aria-live="polite">{orderFeedback}</p>
									{/if}
									<table class="w-full table-fixed border-collapse text-[14px]">
										<colgroup>
											<col class="w-[33%]" />
											<col class="w-[9%]" />
											<col class="w-[12%]" />
											<col class="w-[7%]" />
											<col class="w-[16%]" />
											<col class="w-[23%]" />
										</colgroup>

										<thead>
											<tr>
												<th
													rowspan="2"
													class="border border-slate-800 px-3 py-3 text-center font-bold tracking-wide uppercase"
												>
													Asignaturas
												</th>

												<th
													colspan="4"
													class="border border-slate-800 px-3 py-2 text-center font-bold tracking-wide uppercase"
												>
													Calificaciones
												</th>

												<th
													rowspan="2"
													class="border border-slate-800 px-3 py-3 text-center font-bold tracking-wide uppercase"
												>
													Establecimiento
												</th>
											</tr>

											<tr>
												<th class="border border-slate-800 px-2 py-2 text-center font-semibold">
													En Núm.
												</th>

												<th class="border border-slate-800 px-2 py-2 text-center font-semibold">
													En Letras
												</th>

												<th class="border border-slate-800 px-2 py-2 text-center font-semibold">
													Folio
												</th>

												<th class="border border-slate-800 px-2 py-2 text-center font-semibold">
													Fecha
												</th>
											</tr>
										</thead>

										<tbody>
											{#each visibleRows(year) as row, index (row.subjectId)}
												<tr
													class="h-12"
													class:bg-indigo-100={dropTarget === row.subjectId &&
														orderDraft?.yearLevel === year.yearLevel}
													class:opacity-50={draggedSubject === row.subjectId}
													ondragover={(event) => dragOver(event, year.yearLevel, row.subjectId)}
													ondrop={(event) => dropSubject(event, year.yearLevel, row.subjectId)}
												>
													<td class="border border-slate-800 px-3 py-2 font-semibold uppercase">
														<div class="flex items-center gap-2">
															{#if orderDraft?.yearLevel === year.yearLevel}
																<div class="flex shrink-0 items-center gap-1 font-sans">
																	<button
																		type="button"
																		draggable="true"
																		disabled={savingOrder}
																		aria-label={`Arrastrar ${row.name}`}
																		title="Arrastrar materia"
																		ondragstart={(event) =>
																			startDrag(event, year.yearLevel, row.subjectId)}
																		ondragend={endDrag}
																		class="cursor-grab rounded p-1 text-indigo-700 hover:bg-indigo-100 active:cursor-grabbing disabled:opacity-50"
																	>
																		<svg
																			aria-hidden="true"
																			viewBox="0 0 24 24"
																			class="size-5"
																			fill="currentColor"
																		>
																			<circle cx="9" cy="5" r="1.7" /><circle
																				cx="15"
																				cy="5"
																				r="1.7"
																			/>
																			<circle cx="9" cy="12" r="1.7" /><circle
																				cx="15"
																				cy="12"
																				r="1.7"
																			/>
																			<circle cx="9" cy="19" r="1.7" /><circle
																				cx="15"
																				cy="19"
																				r="1.7"
																			/>
																		</svg>
																	</button>
																	<div class="flex flex-col">
																		<button
																			type="button"
																			aria-label={`Subir ${row.name}`}
																			disabled={savingOrder || index === 0}
																			onclick={() =>
																				moveSubject(
																					row.subjectId,
																					orderDraft?.ids[index - 1] ?? ''
																				)}
																			class="rounded px-2 text-sm leading-6 text-indigo-800 hover:bg-indigo-100 disabled:opacity-30"
																			>↑</button
																		>
																		<button
																			type="button"
																			aria-label={`Bajar ${row.name}`}
																			disabled={savingOrder || index === year.rows.length - 1}
																			onclick={() =>
																				moveSubject(
																					row.subjectId,
																					orderDraft?.ids[index + 1] ?? ''
																				)}
																			class="rounded px-2 text-sm leading-6 text-indigo-800 hover:bg-indigo-100 disabled:opacity-30"
																			>↓</button
																		>
																	</div>
																</div>
															{/if}
															<span class="min-w-0">{row.name}</span>
														</div>
													</td>

													<td
														class="border border-slate-800 px-2 py-1 text-center text-base font-semibold"
													>
														<input
															name={`grade:${row.subjectId}`}
															type="text"
															inputmode="decimal"
															autocomplete="off"
															maxlength="5"
															placeholder="0,00"
															aria-label={`Nota de ${row.name}`}
															bind:value={gradeDrafts[row.subjectId]}
															class="w-full bg-transparent px-1 py-2 text-center font-semibold transition outline-none focus:bg-amber-50"
														/>
													</td>

													<td class="border border-slate-800 px-2 py-2 text-center font-medium">
														{gradeInWords(gradeDrafts[row.subjectId] ?? '')}
													</td>

													<td class="border border-slate-800 px-1 py-1 text-center">
														<input
															name={`folio:${row.subjectId}`}
															type="text"
															autocomplete="off"
															maxlength="100"
															placeholder="Folio / Equivalencia"
															aria-label={`Folio de ${row.name}`}
															bind:value={folioDrafts[row.subjectId]}
															oninput={() => handleFolioInput(row.subjectId)}
															class="w-full bg-transparent px-1 py-2 text-center transition outline-none focus:bg-amber-50"
														/>
													</td>

													<td class="border border-slate-800 px-1 py-1 text-center">
														<input
															name={`accreditedAt:${row.subjectId}`}
															type="date"
															aria-label={`Fecha de ${row.name}`}
															title={formatDate(row.accreditation?.accreditedAt)}
															bind:value={dateDrafts[row.subjectId]}
															class="w-full min-w-0 bg-transparent px-1 py-2 text-left font-sans text-[13px] tabular-nums scheme-light transition outline-none focus:bg-amber-50"
														/>
													</td>

													<td class="border border-slate-800 px-2 py-2">
														{#if isEquivalenceFolio(folioDrafts[row.subjectId] ?? '')}
															<input
																name={`establishmentOther:${row.subjectId}`}
																type="text"
																autocomplete="off"
																maxlength="200"
																placeholder="Nombre del establecimiento"
																aria-label={`Establecimiento de equivalencia de ${row.name}`}
																bind:value={otherEstablishmentDrafts[row.subjectId]}
																class="w-full bg-transparent px-1 py-2 text-sm transition outline-none focus:bg-amber-50"
															/>
														{:else}
															<div class="px-1 py-2 text-sm font-medium">
																ISFD "Paulo Freire" 1117
															</div>
														{/if}

														{#if row.accreditation?.officialReference}
															<div class="mt-1 text-xs text-slate-600 italic">
																{row.accreditation.officialReference}
															</div>
														{/if}
													</td>
												</tr>
											{/each}

											{#each Array.from({ length: Math.max(0, 12 - year.rows.length) }, (_, index) => index) as index (`empty-${year.yearLevel}-${index}`)}
												<tr class="h-12">
													<td class="border border-slate-800"></td>
													<td class="border border-slate-800"></td>
													<td class="border border-slate-800"></td>
													<td class="border border-slate-800"></td>
													<td class="border border-slate-800"></td>
													<td class="border border-slate-800"></td>
												</tr>
											{/each}
										</tbody>
									</table>
								</form>
							</section>
						{/each}
					{/if}
				</div>
			</div>
		</div>
	</div>
</div>
