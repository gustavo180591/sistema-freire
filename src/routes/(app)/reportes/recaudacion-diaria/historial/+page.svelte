<script lang="ts">
	import type { PageData } from './$types';
	import { formatCollectionMoney } from '$lib/financial/daily-collection';

	let { data }: { data: PageData } = $props();

	function dayUrl(day: string, print = false) {
		const params = new URLSearchParams({ date: day });
		if (data.locationId) params.set('location', data.locationId);

		if (print) {
			params.set('print', '1');
			return '/reportes/recaudacion-diaria/export.pdf?' + params.toString();
		}

		return '/reportes/recaudacion-diaria?' + params.toString();
	}
</script>

<svelte:head>
	<title>Historial de recaudación | Freire</title>
</svelte:head>

<div class="space-y-6">
	<section class="rounded-3xl border border-slate-800 bg-slate-900/70 p-6">
		<a href="/reportes/recaudacion-diaria" class="text-sm text-indigo-400">
			Volver a recaudación diaria
		</a>

		<h1 class="mt-3 text-3xl font-bold">Historial de recaudación</h1>
		<p class="mt-2 text-slate-400">
			Consultá los cobros por mes y día e imprimí el reporte para el contador.
		</p>

		<form method="GET" class="mt-5 flex flex-wrap items-end gap-3">
			<label class="text-sm">
				Sede
				<select
					name="location"
					value={data.locationId}
					class="mt-1 block rounded-xl border border-slate-700 bg-slate-950 px-3 py-2"
				>
					<option value="">Todas las autorizadas</option>
					{#each data.locations as location}
						<option value={location.id}>{location.name}</option>
					{/each}
				</select>
			</label>

			<button class="rounded-xl bg-white px-5 py-2 font-semibold text-slate-950">
				Consultar
			</button>
		</form>
	</section>

	{#each data.months as month, index}
		<details open={index === 0} class="rounded-3xl border border-slate-800 bg-slate-900/70 p-5">
			<summary class="cursor-pointer text-lg font-bold capitalize">
				{month.label}
				<span class="ml-2 text-sm font-normal text-emerald-300">
					{formatCollectionMoney(month.total)}
				</span>
			</summary>

			<p class="my-3 text-sm text-slate-400">
				{month.count} cobros · {month.days.length} días con actividad
			</p>

			<div class="overflow-x-auto">
				<table class="w-full text-left text-sm">
					<thead class="border-b border-slate-700 text-slate-400">
						<tr>
							<th class="p-3">Fecha</th>
							<th class="p-3">Cobros</th>
							<th class="p-3">Total</th>
							<th class="p-3">Acción</th>
						</tr>
					</thead>
					<tbody>
						{#each month.days as day}
							<tr class="border-b border-slate-800">
								<td class="p-3">{day.day.split('-').reverse().join('/')}</td>
								<td class="p-3">{day.count}</td>
								<td class="p-3 font-semibold text-emerald-300">
									{formatCollectionMoney(day.total)}
								</td>
								<td class="p-3">
									<div class="flex items-center gap-3">
										<a href={dayUrl(day.day)} class="text-indigo-400"> Ver cobros </a>
										<a
											href={dayUrl(day.day, true)}
											target="_blank"
											rel="noopener noreferrer"
											data-sveltekit-reload
											aria-label={'Imprimir recaudación del ' + day.day}
											title="Imprimir reporte del día"
											class="rounded-lg border border-slate-600 p-2 hover:bg-slate-800"
										>
											<svg
												xmlns="http://www.w3.org/2000/svg"
												width="20"
												height="20"
												viewBox="0 0 24 24"
												fill="none"
												stroke="currentColor"
												stroke-width="2"
												stroke-linecap="round"
												stroke-linejoin="round"
												aria-hidden="true"
											>
												<path d="M6 9V3h12v6M6 18H4V9h16v9h-2" />
												<path d="M6 14h12v7H6zM16 11h1" />
											</svg>
										</a>
									</div>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</details>
	{:else}
		<p class="rounded-2xl border border-slate-800 p-6 text-slate-400">
			No hay cobros disponibles para esta sede.
		</p>
	{/each}
</div>
