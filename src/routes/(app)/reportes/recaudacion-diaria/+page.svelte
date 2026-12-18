<script lang="ts">
	import {
		COLLECTION_METHODS,
		COLLECTION_CONCEPTS,
		formatCollectionMoney,
		formatCollectionTimestamp
	} from '$lib/financial/daily-collection';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const pdfHref = $derived.by(() => {
		const params = new URLSearchParams({ date: data.filters.day });
		if (data.filters.locationId) params.set('location', data.filters.locationId);
		if (data.filters.method) params.set('method', data.filters.method);
		params.set('concept', data.filters.concept);
		if (data.filters.responsibleId) params.set('responsible', data.filters.responsibleId);
		return '/reportes/recaudacion-diaria/export.pdf?' + params.toString();
	});
</script>

<svelte:head>
	<title>Recaudación diaria | Instituto ISFD Paulo Freire 1117</title>
</svelte:head>

<div class="space-y-6">
	<section class="rounded-3xl border border-slate-800 bg-slate-900/70 p-6 md:p-8">
		<p class="text-sm tracking-[0.2em] text-slate-400 uppercase">Reportes · Finanzas</p>
		<h1 class="mt-2 text-3xl font-bold">Recaudación diaria</h1>
		<p class="mt-2 text-sm text-slate-400">
			Cobros de alumnos por fecha y sede, con detalle para el contador.
		</p>
		<a
			href="/reportes/recaudacion-diaria/historial"
			class="mt-4 inline-block rounded-xl border border-indigo-600 px-4 py-2 font-semibold text-indigo-300"
		>
			Historial por mes
		</a>
		<form method="GET" class="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
			<label class="text-sm font-medium">
				Fecha
				<input
					type="date"
					name="date"
					value={data.filters.day}
					required
					class="mt-1 block w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2"
				/>
			</label>
			<label class="text-sm font-medium">
				Sede
				<select
					name="location"
					value={data.filters.locationId}
					class="mt-1 block w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2"
				>
					<option value="">Todas las autorizadas</option>
					{#each data.locations as location}
						<option value={location.id}>{location.name}</option>
					{/each}
				</select>
			</label>
			<label class="text-sm font-medium">
				Concepto
				<select
					name="concept"
					value={data.filters.concept}
					class="mt-1 block w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2"
				>
					<option value="all">Todos los conceptos</option>
					{#each Object.entries(COLLECTION_CONCEPTS) as [key, label]}
						<option value={key}>{label}</option>
					{/each}
				</select>
			</label>
			<label class="text-sm font-medium">
				Medio de pago
				<select
					name="method"
					value={data.filters.method}
					class="mt-1 block w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2"
				>
					<option value="">Todos los medios</option>
					{#each Object.entries(COLLECTION_METHODS) as [key, label]}
						<option value={key}>{label}</option>
					{/each}
				</select>
			</label>
			<label class="text-sm font-medium">
				Responsable
				<select
					name="responsible"
					value={data.filters.responsibleId}
					class="mt-1 block w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2"
				>
					<option value="">Todos los responsables</option>
					{#if data.filters.responsibleId && !data.responsibles.some((r) => r.id === data.filters.responsibleId)}
						<option value={data.filters.responsibleId}>Sin movimientos para el filtro</option>
					{/if}
					{#each data.responsibles as responsible}
						<option value={responsible.id}>{responsible.name}</option>
					{/each}
				</select>
			</label>
			<div class="flex flex-wrap gap-3 sm:col-span-2 xl:col-span-3">
				<button type="submit" class="rounded-xl bg-white px-5 py-2 font-semibold text-slate-950">
					Consultar
				</button>
				<a
					href={pdfHref}
					download
					data-sveltekit-reload
					class="rounded-xl border border-slate-600 px-5 py-2 font-semibold"
				>
					Descargar PDF
				</a>
			</div>
		</form>
		<p class="mt-3 text-sm text-slate-400">
			Al filtrar por concepto se suma solo el importe imputado a ese concepto. Las cuotas de
			convenio se muestran por separado.
		</p>
	</section>

	<section class="grid gap-4 md:grid-cols-2">
		<div class="rounded-3xl border border-emerald-800 bg-slate-900/70 p-6">
			<p class="text-sm text-slate-400">Total vigente del día</p>
			<p class="mt-2 text-3xl font-bold text-emerald-300">
				{formatCollectionMoney(data.summary.total)}
			</p>
		</div>
		<div class="rounded-3xl border border-slate-800 bg-slate-900/70 p-6">
			<p class="text-sm text-slate-400">Cobros vigentes</p>
			<p class="mt-2 text-3xl font-bold">{data.summary.count}</p>
		</div>
	</section>

	<section class="rounded-3xl border border-slate-800 bg-slate-900/70 p-6">
		<h2 class="text-xl font-semibold">Resumen por medio de pago</h2>
		<div class="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
			{#each data.summary.methods as method}
				<div class="rounded-xl border border-slate-700 p-4">
					<p class="text-sm text-slate-400">{COLLECTION_METHODS[method.method]}</p>
					<p class="mt-1 text-lg font-semibold">{formatCollectionMoney(method.amount)}</p>
					<p class="text-xs text-slate-400">{method.count} cobro(s)</p>
				</div>
			{/each}
		</div>
	</section>

	<section class="rounded-3xl border border-slate-800 bg-slate-900/70 p-6">
		<h2 class="text-xl font-semibold">Detalle de cobros vigentes</h2>
		{#if !data.rows.length}
			<p class="mt-4 text-sm text-slate-400">No hay cobros para los filtros seleccionados.</p>
		{:else}
			<div class="mt-4 overflow-x-auto">
				<table class="w-full text-left text-sm">
					<thead class="text-slate-400">
						<tr>
							<th class="p-3">Alumno</th><th class="p-3">Recibo</th>
							<th class="p-3">Sede</th><th class="p-3">Concepto</th>
							<th class="p-3">Medio</th><th class="p-3">Responsable</th>
							<th class="p-3 text-right">Importe</th>
						</tr>
					</thead>
					<tbody>
						{#each data.rows as row (row.id)}
							<tr class="border-t border-slate-800 align-top">
								<td class="p-3 font-medium">{row.student}</td>
								<td class="p-3">
									{row.receipt ?? 'Sin recibo'}
									{#if row.receiptCancelled}<p class="text-xs text-amber-300">
											Recibo anulado
										</p>{/if}
								</td>
								<td class="p-3">
									{row.locationName}
									{#if !row.locationFromRecord}<p class="text-xs text-slate-400">
											Según legajo
										</p>{/if}
								</td>
								<td class="p-3">{row.concepts.join(' / ') || 'Sin detalle'}</td>
								<td class="p-3">{COLLECTION_METHODS[row.method]}</td>
								<td class="p-3">{row.responsible}</td>
								<td class="p-3 text-right whitespace-nowrap">{formatCollectionMoney(row.amount)}</td
								>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</section>

	<section class="rounded-3xl border border-slate-800 bg-slate-900/70 p-6">
		<h2 class="text-xl font-semibold">Anulaciones del día</h2>
		<p class="mt-2 text-sm text-slate-400">
			Se muestran por fecha de anulación y quedan fuera del total vigente. Si falta esa fecha, se
			usan los pagos del día. Una anulación no confirma una devolución.
		</p>
		{#if data.cancellations.length}
			<div class="mt-4 overflow-x-auto">
				<table class="w-full text-left text-sm">
					<thead class="text-slate-400">
						<tr
							><th class="p-3">Alumno</th><th class="p-3">Recibo</th><th class="p-3">Sede</th>
							<th class="p-3">Anulado el</th><th class="p-3 text-right">Importe</th></tr
						>
					</thead>
					<tbody>
						{#each data.cancellations as row (row.id)}
							<tr class="border-t border-slate-800">
								<td class="p-3">{row.student}</td><td class="p-3">{row.receipt ?? 'Sin recibo'}</td>
								<td class="p-3">{row.locationName}</td>
								<td class="p-3">{formatCollectionTimestamp(row.cancelledAt)}</td>
								<td class="p-3 text-right">{formatCollectionMoney(row.amount)}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{:else}
			<p class="mt-3 text-sm text-slate-400">Sin anulaciones registradas para el filtro.</p>
		{/if}
	</section>
</div>
