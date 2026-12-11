<script lang="ts">
	import { resolve } from '$app/paths';
	let {
		careerId,
		subjectId,
		subjectName
	}: { careerId: string; subjectId: string; subjectName: string } = $props();
	type Option = {
		locationId: string;
		locationName: string;
		planId: string;
		planName: string;
		planVersion: string;
		termId: string;
		termName: string;
		academicYear: number;
		existingCommissionId: string | null;
		blocked: boolean;
	};
	const endpoint = resolve('/preceptor/planillas-calificaciones/regularizar-comision');
	let dialog = $state<HTMLDialogElement>();
	let options = $state<Option[]>([]);
	let selected = $state('');
	let capacity = $state<number | undefined>(40);
	let loading = $state(false);
	let saving = $state(false);
	let message = $state('');
	let confirmed = $state(false);
	const choice = $derived(options.find((_, index) => String(index) === selected));
	async function open() {
		if (loading || saving) return;
		message = '';
		options = [];
		selected = '';
		capacity = 40;
		confirmed = false;
		loading = true;
		dialog?.showModal();
		try {
			const response = await fetch(`${endpoint}?${new URLSearchParams({ careerId, subjectId })}`, {
				cache: 'no-store'
			});
			const result = await response.json();
			if (!response.ok) throw new Error(result.message);
			options = result.options;
			if (options.length === 1) selected = '0';
		} catch (cause) {
			message = cause instanceof Error ? cause.message : 'No se pudieron consultar las opciones';
		} finally {
			loading = false;
		}
	}
	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (!choice || choice.blocked || saving || !confirmed) return;
		if (choice.existingCommissionId) {
			window.location.assign(
				`${resolve('/preceptor/planillas-calificaciones')}?${new URLSearchParams({ commissionId: choice.existingCommissionId })}`
			);
			return;
		}
		if (capacity === undefined || !Number.isInteger(capacity) || capacity < 1 || capacity > 500)
			return;
		saving = true;
		message = '';
		try {
			const response = await fetch(endpoint, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					careerId,
					subjectId,
					locationId: choice.locationId,
					planId: choice.planId,
					termId: choice.termId,
					maxCapacity: capacity
				})
			});
			const result = await response.json();
			if (!response.ok) throw new Error(result.message);
			window.location.assign(
				`${resolve('/preceptor/planillas-calificaciones')}?${new URLSearchParams({ commissionId: result.commissionId })}`
			);
		} catch (cause) {
			message = cause instanceof Error ? cause.message : 'No se pudo regularizar';
			confirmed = false;
		} finally {
			saving = false;
		}
	}
</script>

<button
	type="button"
	data-testid={`course-catalog-regularize-${subjectId}`}
	onclick={open}
	class="w-full rounded-xl border border-violet-800 bg-white px-4 py-2 text-sm font-semibold text-violet-800 hover:bg-violet-50"
	>+ Regularizar comisión</button
>
<dialog
	bind:this={dialog}
	aria-label="Regularizar comisión"
	oncancel={(event) => {
		if (saving) event.preventDefault();
	}}
	class="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-xl overflow-y-auto rounded-2xl border border-slate-600 bg-slate-900 p-5 text-white shadow-xl backdrop:bg-black/70"
>
	<div class="mb-4 flex items-start justify-between gap-3">
		<div>
			<h2 class="text-xl font-bold">Regularizar comisión</h2>
			<p class="mt-1 text-sm break-words text-slate-300">{subjectName}</p>
		</div>
		<button
			type="button"
			disabled={saving || loading}
			onclick={() => dialog?.close()}
			class="rounded-lg border border-slate-600 px-3 py-2 text-sm disabled:opacity-50"
			>Cerrar</button
		>
	</div>
	{#if loading}<p role="status" class="text-sm text-slate-300">
			Consultando sedes, planes y ciclos habilitados…
		</p>{:else}
		{#if message}<p
				role="alert"
				class="mb-3 rounded-lg border border-amber-700 p-3 text-sm text-amber-200"
			>
				{message}
			</p>{/if}
		{#if options.length}
			<form onsubmit={submit} class="space-y-4">
				<label class="block text-sm font-medium"
					>Sede, plan y ciclo lectivo<select
						bind:value={selected}
						onchange={() => {
							confirmed = false;
							message = '';
						}}
						required
						disabled={saving}
						class="mt-2 w-full rounded-lg border border-slate-600 bg-slate-950 p-3"
						><option value="">Seleccioná la oferta correspondiente</option
						>{#each options as option, index (`${option.locationId}:${option.planId}:${option.termId}`)}<option
								value={String(index)}
								>{option.locationName} · {option.academicYear} · {option.termName} · {option.planName}
								({option.planVersion})</option
							>{/each}</select
					></label
				>
				{#if choice?.blocked}<p
						class="rounded-lg border border-amber-700 p-3 text-sm text-amber-200"
					>
						Ya existen comisiones inactivas, de otro plan o varios grupos. Revisá las comisiones
						existentes. No se creará otra.
					</p>
				{:else if choice}
					{#if choice.existingCommissionId}<p class="text-sm text-emerald-300">
							Ya existe una comisión compatible. Se abrirá sin modificarla.
						</p>{:else}
						<label class="block text-sm font-medium"
							>Cupo máximo<input
								type="number"
								bind:value={capacity}
								oninput={() => (confirmed = false)}
								min="1"
								max="500"
								required
								disabled={saving}
								class="mt-2 w-full rounded-lg border border-slate-600 bg-slate-950 p-3"
							/></label
						>
						<p class="text-sm text-slate-300">
							Se creará la comisión inicial A, sin docente ni alumnos asignados. Luego podrás
							gestionar los alumnos de la planilla.
						</p>
					{/if}
					<label class="flex items-start gap-2 text-sm"
						><input
							type="checkbox"
							bind:checked={confirmed}
							required
							disabled={saving}
							class="mt-1"
						/>Confirmo la sede, plan y ciclo seleccionados.</label
					>
					<button
						type="submit"
						disabled={!confirmed ||
							saving ||
							(!choice.existingCommissionId &&
								(capacity === undefined || capacity < 1 || capacity > 500))}
						class="w-full rounded-xl border border-violet-800 bg-white px-4 py-3 font-semibold text-violet-800 disabled:opacity-50"
						>{saving
							? 'Regularizando…'
							: choice.existingCommissionId
								? 'Abrir planilla existente'
								: 'Confirmar y abrir planilla'}</button
					>
				{/if}
			</form>
		{:else if !message}<p class="text-sm text-amber-200">
				No hay una combinación vigente de sede, plan y ciclo para esta materia.
			</p>{/if}
	{/if}
</dialog>
