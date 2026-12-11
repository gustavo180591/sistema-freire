<script lang="ts">
	import RegularizeCommission from './RegularizeCommission.svelte';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import {
		buildCourseSheetCatalog,
		catalogCareerKey,
		selectCatalogYear,
		type CourseSheetOption,
		type CourseSheetCurriculum
	} from '$lib/academic/course-sheet-catalog';
	let {
		commissions,
		curricula,
		selectedCommissionId,
		blocked = false
	}: {
		commissions: CourseSheetOption[];
		curricula: CourseSheetCurriculum[];
		selectedCommissionId: string | null;
		blocked?: boolean;
	} = $props();
	const base = resolve('/preceptor/planillas-calificaciones');
	const careers = $derived(buildCourseSheetCatalog(commissions, curricula));
	const current = $derived(commissions.find((item) => item.id === selectedCommissionId));
	const career = $derived(careers.find((item) => item.key === page.url.searchParams.get('career')));
	const year = $derived(selectCatalogYear(career, page.url.searchParams.get('year')));
	const activeClass = 'border-violet-800 bg-white text-violet-800 hover:bg-violet-50';
	const inactiveClass =
		'border-slate-700 bg-slate-950 text-slate-200 hover:border-violet-400 hover:bg-slate-800';
	function catalogUrl(key: string, level?: number) {
		const params = new URLSearchParams({ career: key });
		if (level !== undefined) params.set('year', String(level));
		return `${base}?${params}`;
	}
	function sheetUrl(id: string) {
		return `${base}?${new URLSearchParams({ commissionId: id })}`;
	}
</script>

{#if current}
	<nav
		aria-label="Navegación de planillas"
		class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900 p-4"
	>
		<div class="min-w-0 flex-1">
			<p class="text-xs font-semibold tracking-wider text-violet-300 uppercase">
				{current.careerName} · {current.yearLevel}.º año
			</p>
			<p class="mt-1 text-sm font-medium break-words text-white">{current.subjectName}</p>
		</div>
		{#if blocked}
			<button
				type="button"
				disabled
				class="rounded-xl border border-slate-600 px-4 py-2 text-sm text-slate-400 opacity-60"
				title="Finalizá la edición o cerrá la ventana para volver">Volver a materias</button
			>
		{:else}
			<a
				data-testid="course-catalog-back"
				data-sveltekit-reload
				href={catalogUrl(catalogCareerKey(current.careerId), current.yearLevel)}
				class="inline-flex items-center gap-2 rounded-xl border border-violet-800 bg-white px-4 py-2 font-semibold text-violet-800 transition hover:bg-violet-50"
			>
				<svg
					aria-hidden="true"
					viewBox="0 0 24 24"
					class="size-5"
					fill="none"
					stroke="currentColor"
					stroke-width="2"><path d="m12 19-7-7 7-7M5 12h14" /></svg
				>Volver a materias
			</a>
		{/if}
	</nav>
{:else}
	<section
		aria-label="Seleccionar carrera, año y materia"
		class="min-w-0 space-y-5 rounded-2xl border border-slate-800 bg-slate-900 p-4 sm:p-6"
	>
		<div>
			<h2 class="text-xl font-semibold">Carreras</h2>
			<p class="mt-1 text-sm text-slate-400">
				Seleccioná una carrera para consultar las materias de cada año.
			</p>
		</div>
		{#if careers.length === 0}
			<p class="rounded-xl border border-dashed border-slate-700 p-5 text-center text-slate-400">
				No hay carreras ni comisiones disponibles en tus sedes autorizadas.
			</p>
		{:else}
			<div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
				{#each careers as item (item.key)}
					<a
						data-testid={`course-catalog-${item.key}`}
						href={catalogUrl(item.key)}
						aria-current={career?.key === item.key ? 'page' : undefined}
						class={`flex min-w-0 items-center gap-3 rounded-xl border p-4 font-semibold transition ${career?.key === item.key ? activeClass : inactiveClass}`}
					>
						<svg
							aria-hidden="true"
							viewBox="0 0 24 24"
							class="size-7 shrink-0"
							fill="none"
							stroke="currentColor"
							stroke-width="1.7"
							><path d="m2 10 10-5 10 5-10 5-10-5Zm4 2v5c4 3 8 3 12 0v-5m4-2v7" /></svg
						>
						<span class="min-w-0 break-words">{item.name}</span>
					</a>
				{/each}
			</div>
		{/if}
		{#if career && year}
			<div class="space-y-3 border-t border-slate-700 pt-5">
				<h3 class="font-semibold">Años de la carrera</h3>
				<div class="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-6">
					{#each career.years as group (group.year)}
						<a
							data-testid={`course-catalog-year-${group.year}`}
							href={catalogUrl(career.key, group.year)}
							aria-current={year.year === group.year ? 'page' : undefined}
							class={`rounded-xl border p-3 text-center transition ${year.year === group.year ? activeClass : inactiveClass}`}
						>
							<span class="block font-semibold">{group.year}.º año</span><span
								class="mt-1 block text-xs opacity-80"
								>{group.subjects.length}
								{group.subjects.length === 1 ? 'materia' : 'materias'}</span
							>
							<span class="mt-1 block text-xs opacity-80"
								>{group.subjects.filter((subject) => subject.commissions.length > 0).length} con planilla</span
							>
						</a>
					{/each}
				</div>
			</div>
			<div class="space-y-3 border-t border-slate-700 pt-5">
				<h3 class="text-lg font-semibold">Materias de {year.year}.º año</h3>
				{#if year.subjects.length === 0}
					<p
						class="rounded-xl border border-dashed border-slate-700 p-5 text-center text-slate-400"
					>
						No hay materias registradas para este año en el catálogo curricular ni en las comisiones
						autorizadas.
					</p>
				{:else}
					<div class="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
						{#each year.subjects as subject (subject.id)}
							<article
								class="min-w-0 space-y-3 rounded-xl border border-slate-700 bg-slate-950 p-4"
							>
								<h4 class="flex items-start gap-2 font-semibold text-white">
									<svg
										aria-hidden="true"
										viewBox="0 0 24 24"
										class="size-5 shrink-0 text-violet-300"
										fill="none"
										stroke="currentColor"
										stroke-width="1.7"
										><path
											d="M12 7v14m0-14C8 4 5 4 3 5v14c3-1 6-1 9 2 3-3 6-3 9-2V5c-2-1-5-1-9 2Z"
										/></svg
									><span class="min-w-0 break-words">{subject.name}</span>
								</h4>
								{#if subject.commissions.length === 0}
									<p
										data-testid={`course-catalog-unavailable-${subject.id}`}
										class="rounded-lg border border-amber-700/60 bg-amber-950/20 p-3 text-sm text-amber-200"
									>
										Sin comisión disponible en tus sedes autorizadas.
									</p>
									{#if career.key.startsWith('career:')}
										<RegularizeCommission
											careerId={career.key.slice(7)}
											subjectId={subject.id}
											subjectName={subject.name}
										/>
									{/if}
								{/if}
								{#each subject.commissions as commission (commission.id)}
									<a
										data-testid={`course-catalog-commission-${commission.id}`}
										data-sveltekit-reload
										href={sheetUrl(commission.id)}
										class="block min-w-0 space-y-1 rounded-lg border border-slate-700 bg-slate-900 p-3 transition hover:border-violet-400 hover:bg-slate-800"
									>
										<span class="block text-sm font-medium break-words text-slate-200"
											>{commission.locationName} · {commission.academicYear ?? 'Sin ciclo'} · {commission.academicTermName}</span
										>
										{#if commission.studyPlanName}<span
												class="block text-xs break-words text-slate-400"
												>{commission.studyPlanName}</span
											>{/if}
										<span class="block text-xs break-all text-slate-400">{commission.code}</span>
										{#if !commission.active}<span class="block text-xs font-medium text-amber-300"
												>Comisión inactiva / histórica</span
											>{/if}
										<span
											class="flex items-center justify-between gap-2 pt-1 text-sm font-semibold text-violet-300"
											>Ver planilla<svg
												aria-hidden="true"
												viewBox="0 0 24 24"
												class="size-4"
												fill="none"
												stroke="currentColor"
												stroke-width="2"><path d="m9 18 6-6-6-6" /></svg
											></span
										>
									</a>
								{/each}
							</article>
						{/each}
					</div>
				{/if}
			</div>
		{/if}
	</section>
{/if}
