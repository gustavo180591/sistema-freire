<script lang="ts">
	import { resolve } from '$app/paths';
	import { formatDni } from '$lib/utils/dni';
	import type { ActionData, PageData } from './$types';
	let { data, form }: { data: PageData; form: ActionData | null } = $props();
	const base = resolve('/preceptor/libro-matriz');
	function paramsFor(
		careerId = data.filters.careerId,
		year = data.filters.year,
		locationId = data.filters.locationId,
		search = data.filters.search
	) {
		const params = new URLSearchParams();
		if (locationId) params.set('locationId', locationId);
		if (careerId) {
			params.set('careerId', careerId);
			params.set('year', String(year));
		}
		if (search && careerId) params.set('q', search);
		return params.toString();
	}
	function listUrl(
		careerId = data.filters.careerId,
		year = data.filters.year,
		locationId = data.filters.locationId,
		search = data.filters.search
	) {
		const query = paramsFor(careerId, year, locationId, search);
		return query ? `${base}?${query}` : base;
	}
	function actionUrl(action: string) {
		return `?/${action}&${paramsFor()}`;
	}
	function plansForCareer(careerId: string) {
		return data.studyPlans.filter((plan) => plan.careerId === careerId);
	}
	function yearLabel(year: number) {
		return year === 0 ? 'Sin año en el listado' : `${year}° año`;
	}
</script>

<svelte:head><title>Libro Matriz | Sistema Freire</title></svelte:head>
<div class="min-h-screen bg-slate-950 text-white">
	<div class="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
		<header>
			<p class="text-sm font-semibold tracking-[0.2em] text-indigo-300 uppercase">Preceptoría</p>
			<h1 class="mt-2 text-3xl font-bold">Libro Matriz</h1>
			<p class="mt-2 text-slate-400">
				Seleccioná una carrera y un año para administrar los registros de sus alumnos.
			</p>
		</header>
		{#if form && 'planError' in form && form.planError}
			<div role="alert" class="rounded-xl border border-red-700 bg-white p-4 text-red-700">
				{form.planError}
			</div>
		{/if}
		{#if form && 'yearError' in form && form.yearError}
			<div role="alert" class="rounded-xl border border-red-700 bg-white p-4 text-red-700">
				{form.yearError}
			</div>
		{/if}
		{#if form && (('planSuccess' in form && form.planSuccess) || ('yearSuccess' in form && form.yearSuccess)) && 'message' in form}
			<div role="status" class="rounded-xl border border-emerald-700 bg-white p-4 text-emerald-800">
				{form.message}
			</div>
		{/if}
		<section class="rounded-2xl border border-slate-800 bg-slate-900/80 p-4 sm:p-6">
			<div class="mb-4 flex flex-wrap items-center justify-between gap-3">
				<h2 class="text-lg font-semibold">Carreras habilitadas</h2>
				<form method="GET" action={base} class="flex flex-wrap items-center gap-2">
					<label for="locationId" class="text-sm text-slate-300">Sede</label>
					<select
						id="locationId"
						name="locationId"
						value={data.filters.locationId}
						class="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
					>
						<option value="">Todas mis sedes</option>
						{#each data.locations as location (location.id)}<option value={location.id}
								>{location.name}</option
							>{/each}
					</select>
					<button
						type="submit"
						class="rounded-lg border border-violet-800 bg-white px-3 py-2 text-sm font-semibold text-violet-800 hover:bg-violet-50"
						>Filtrar sede</button
					>
				</form>
			</div>
			{#if !data.careers.some((career) => career.enabled)}
				<p class="text-sm text-slate-400">
					No hay carreras habilitadas en las sedes seleccionadas.
				</p>
			{/if}
			<nav aria-label="Carreras habilitadas" class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
				{#each data.careers.filter((career) => career.enabled) as career (career.id)}
					<a
						href={listUrl(career.id, 1, data.filters.locationId, '')}
						data-testid={`matrix-career-${career.id}`}
						aria-current={data.filters.careerId === career.id ? 'page' : undefined}
						class={`rounded-xl border p-4 transition ${data.filters.careerId === career.id ? 'border-violet-500 bg-white text-violet-900' : 'border-slate-700 bg-slate-950 text-slate-200 hover:border-violet-400'}`}
					>
						<span class="block font-semibold">{career.name}</span>
						<span class="mt-1 block text-xs opacity-75"
							>{career.durationYears} años · {career.studentCount} alumnos</span
						>
					</a>
				{/each}
			</nav>
			{#if data.careers.some((career) => !career.enabled)}
				<details class="mt-4">
					<summary class="cursor-pointer text-sm text-amber-300"
						>Otros legajos: carreras históricas o no habilitadas</summary
					>
					<p class="my-2 text-xs text-slate-400">
						Se conserva el acceso a registros existentes. No se pueden cambiar sus agrupaciones
						mientras la carrera no esté habilitada.
					</p>
					<div class="grid gap-2 sm:grid-cols-2">
						{#each data.careers.filter((career) => !career.enabled) as career (career.id)}
							<a
								href={listUrl(career.id, 1, data.filters.locationId, '')}
								class="rounded-lg border border-slate-700 p-3 text-sm hover:border-amber-400"
								>{career.name} · {career.studentCount} alumnos</a
							>
						{/each}
					</div>
				</details>
			{/if}
		</section>
		{#if data.selectedCareer}
			<section class="rounded-2xl border border-slate-800 bg-slate-900/80 p-4 sm:p-6">
				<h2 class="text-lg font-semibold">{data.selectedCareer.name}</h2>
				<p class="mt-1 text-sm text-slate-400">
					Listados de trabajo del Libro Matriz. Un alumno puede aparecer en más de un año.
				</p>
				<form method="GET" action={base} class="my-4 flex flex-wrap items-end gap-2">
					<input type="hidden" name="careerId" value={data.filters.careerId} />
					<input type="hidden" name="year" value={data.filters.year} />
					<input type="hidden" name="locationId" value={data.filters.locationId} />
					<div class="min-w-0 flex-1">
						<label for="q" class="mb-1 block text-sm text-slate-300">Buscar alumno</label>
						<input
							id="q"
							name="q"
							type="search"
							maxlength="100"
							value={data.filters.search}
							placeholder="Apellido, nombre o DNI"
							class="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-2"
						/>
					</div>
					<button
						type="submit"
						class="rounded-xl border border-violet-800 bg-white px-4 py-2 font-semibold text-violet-800 hover:bg-violet-50"
						>Buscar</button
					>
					{#if data.filters.search}<a
							href={listUrl(data.filters.careerId, data.filters.year, data.filters.locationId, '')}
							class="rounded-xl border border-slate-700 px-4 py-2 text-sm">Limpiar</a
						>{/if}
				</form>
				<nav aria-label="Años de la carrera" class="flex flex-wrap gap-2">
					{#each [...data.yearCounts, { year: 0, count: data.unassignedCount }] as group (group.year)}
						<a
							href={listUrl(data.filters.careerId, group.year)}
							data-testid={`matrix-year-${group.year}`}
							aria-current={data.filters.year === group.year ? 'page' : undefined}
							class={`rounded-xl border px-4 py-3 text-sm font-semibold ${data.filters.year === group.year ? 'border-violet-500 bg-white text-violet-900' : 'border-slate-700 bg-slate-950 text-slate-200 hover:border-violet-400'}`}
						>
							{yearLabel(group.year)} <span class="ml-1 text-xs opacity-75">({group.count})</span>
						</a>
					{/each}
				</nav>
				{#if data.filters.search}<p class="mt-3 text-xs text-slate-400">
						Los contadores corresponden a la búsqueda actual.
					</p>{/if}
			</section>
			<section class="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/80">
				<header class="border-b border-slate-800 p-5">
					<h2 class="text-lg font-semibold">Alumnos · {yearLabel(data.filters.year)}</h2>
					<p class="mt-1 text-sm text-slate-400">{data.students.length} registros encontrados</p>
				</header>
				{#if data.students.length === 0}
					<p class="p-10 text-center text-slate-400">No hay alumnos en este listado.</p>
				{:else}
					<div class="overflow-x-auto">
						<table class="w-full min-w-[850px] text-sm">
							<thead class="bg-slate-950/70"
								><tr class="text-left text-xs tracking-wider text-slate-400 uppercase">
									<th scope="col" class="px-4 py-4">Alumno</th>
									<th scope="col" class="px-4 py-4">DNI / Sede</th>
									<th scope="col" class="px-4 py-4">Plan</th>
									<th scope="col" class="px-4 py-4">Años en listado</th>
									<th scope="col" class="px-4 py-4 text-right">Acciones</th>
								</tr></thead
							>
							<tbody class="divide-y divide-slate-800">
								{#each data.students as student (student.id)}
									<tr
										data-testid={`matrix-student-${student.id}`}
										class="align-top hover:bg-slate-800/40"
									>
										<td class="px-4 py-4 font-semibold"
											>{student.lastName.toUpperCase()}, {student.firstName.toUpperCase()}<span
												class="mt-1 block text-xs font-normal text-slate-400"
												>{student.status === 'ACTIVE'
													? 'Activo'
													: student.status === 'GRADUATED'
														? 'Egresado'
														: student.status === 'SUSPENDED'
															? 'Suspendido'
															: 'Inactivo'}</span
											></td
										>
										<td class="px-4 py-4 text-slate-300"
											>{formatDni(student.dni)}<span class="mt-1 block text-xs text-slate-400"
												>{student.location?.name ?? 'Sin sede'}</span
											></td
										>
										<td class="px-4 py-4"
											>{student.studyPlan
												? (student.studyPlan.code ?? 'Sin código')
												: 'Sin plan asignado'}</td
										>
										<td class="px-4 py-4"
											><span data-testid="matrix-memberships"
												>{student.years.length
													? student.years.map(yearLabel).join(' · ')
													: 'Sin año'}</span
											><span class="mt-1 block text-xs text-slate-400"
												>Administrativo: {student.currentYear}° año</span
											></td
										>
										<td class="px-4 py-4">
											<div class="flex flex-col items-end gap-3">
												<a
													href={`${resolve(`/preceptor/libro-matriz/${student.id}`)}?${paramsFor(data.filters.careerId, data.filters.year, data.filters.locationId, data.filters.search)}`}
													class="rounded-xl border border-violet-800 bg-white px-4 py-2 font-semibold text-violet-800 hover:bg-violet-50"
													>Abrir Libro Matriz</a
												>
												{#if student.canManageYears}
													<details class="w-full max-w-xs">
														<summary class="cursor-pointer text-right font-semibold text-indigo-300"
															>Anotar / quitar año</summary
														>
														<div
															class="mt-2 space-y-3 rounded-xl border border-slate-700 bg-slate-950 p-3 text-left"
														>
															<p class="text-xs text-slate-400">
																Solo modifica este listado. No inscribe ni elimina materias, notas o
																legajos.
															</p>
															{#if data.yearCounts.some((group) => !student.years.includes(group.year))}
																<form
																	method="POST"
																	action={actionUrl('updateYearMembership')}
																	class="space-y-2"
																>
																	<input type="hidden" name="studentId" value={student.id} />
																	<input type="hidden" name="careerId" value={student.career.id} />
																	<input
																		type="hidden"
																		name="yearVersion"
																		value={student.yearVersion}
																	/>
																	<input
																		type="hidden"
																		name="currentYear"
																		value={student.currentYear}
																	/>
																	<input type="hidden" name="operation" value="add" />
																	<label
																		for={`add-year-${student.id}`}
																		class="block text-xs text-slate-300">Anotar en otro año</label
																	>
																	<select
																		id={`add-year-${student.id}`}
																		name="yearLevel"
																		required
																		class="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2"
																	>
																		{#each data.yearCounts.filter((group) => !student.years.includes(group.year)) as group (group.year)}<option
																				value={group.year}>{yearLabel(group.year)}</option
																			>{/each}
																	</select>
																	<button
																		type="submit"
																		class="w-full rounded-lg border border-violet-800 bg-white px-3 py-2 font-semibold text-violet-800 hover:bg-violet-50"
																		>Anotar</button
																	>
																</form>
															{:else}<p class="text-xs text-slate-400">
																	Ya figura en todos los años.
																</p>{/if}
															{#if data.filters.year > 0}
																<form
																	method="POST"
																	action={actionUrl('updateYearMembership')}
																	class="space-y-2 border-t border-slate-700 pt-3"
																>
																	<input type="hidden" name="studentId" value={student.id} />
																	<input type="hidden" name="careerId" value={student.career.id} />
																	<input
																		type="hidden"
																		name="yearVersion"
																		value={student.yearVersion}
																	/>
																	<input
																		type="hidden"
																		name="currentYear"
																		value={student.currentYear}
																	/>
																	<input type="hidden" name="operation" value="remove" />
																	<input type="hidden" name="yearLevel" value={data.filters.year} />
																	<label class="flex items-start gap-2 text-xs text-slate-300"
																		><input type="checkbox" required class="mt-0.5" />Confirmo
																		quitar al alumno de este listado.</label
																	>
																	<button
																		type="submit"
																		class="w-full rounded-lg border border-red-700 bg-white px-3 py-2 font-semibold text-red-800 hover:bg-red-50"
																		>Quitar de {yearLabel(data.filters.year)}</button
																	>
																</form>
															{/if}
														</div>
													</details>
												{:else}<span class="text-xs text-amber-300"
														>Agrupación no editable en esta sede.</span
													>{/if}
												<details class="w-full max-w-xs">
													<summary
														class="cursor-pointer list-none text-right text-sm font-semibold text-sky-300 hover:text-sky-200"
													>
														{student.studyPlan ? 'Cambiar plan' : 'Asignar plan'}
													</summary>

													<div
														class="mt-3 rounded-2xl border border-slate-700 bg-slate-950 p-4 text-left"
													>
														<form method="POST" action={actionUrl('assignPlan')} class="space-y-3">
															<input type="hidden" name="studentId" value={student.id} />

															<div>
																<label
																	for={`plan-${student.id}`}
																	class="mb-2 block text-xs font-medium tracking-wide text-slate-400 uppercase"
																>
																	Plan de estudio
																</label>

																<input
																	id={`plan-${student.id}`}
																	name="planText"
																	type="text"
																	list={`plans-${student.id}`}
																	value={student.studyPlan?.code ?? ''}
																	placeholder="Ej: 661/13"
																	maxlength="50"
																	required
																	class="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white outline-none focus:border-sky-400"
																/>

																<datalist id={`plans-${student.id}`}>
																	{#each plansForCareer(student.career.id) as plan (plan.id)}
																		<option value={plan.code ?? ''}></option>
																	{/each}
																</datalist>

																<p class="mt-2 text-xs text-slate-500">
																	Podés escribir un plan nuevo o elegir uno ya existente.
																</p>
															</div>

															<button
																type="submit"
																class="w-full rounded-xl bg-white px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-slate-100"
															>
																Guardar plan
															</button>
														</form>
													</div>
												</details>
											</div>
										</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
				{/if}
			</section>
		{:else}
			<div
				class="rounded-2xl border border-dashed border-slate-700 p-10 text-center text-slate-400"
			>
				Elegí una carrera para ver sus años y alumnos.
			</div>
		{/if}
	</div>
</div>
