<script lang="ts">
	import { onMount } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	type Operation = 'add' | 'remove' | 'restore';
	type RosterRow = {
		id: string;
		firstName: string;
		lastName: string;
		dni: string;
		currentYear: number;
		operation: Operation;
		eligible: boolean;
		reason: string | null;
		expectedUpdatedAt: string | null;
		cancellationReason: string | null;
	};
	type RosterData = {
		rows: RosterRow[];
		total: number;
		page: number;
		pageSize: number;
		occupied: number;
		maxCapacity: number;
		capacityConsistent: boolean;
		canCreate: boolean;
		canUpdate: boolean;
	};
	let {
		commissionId,
		subject,
		onClose
	}: { commissionId: string; subject: string; onClose: () => void } = $props();
	let dialog: HTMLDialogElement;
	let operation = $state<Operation>('remove');
	let search = $state('');
	let year = $state('');
	let pageNumber = $state(1);
	let result = $state<RosterData | null>(null);
	let selected = $state<string[]>([]);
	let reason = $state('');
	let confirmed = $state(false);
	let loading = $state(false);
	let saving = $state(false);
	let errorMessage = $state('');
	let successMessage = $state('');
	let refreshRequired = $state(false);
	let controller: AbortController | undefined;
	let sequence = 0;
	const tabs = [
		{ id: 'remove', label: 'Inscritos' },
		{ id: 'add', label: 'Disponibles' },
		{ id: 'restore', label: 'Retirados' }
	] as const;
	const canWrite = $derived(
		Boolean(result && (operation === 'add' ? result.canCreate : result.canUpdate))
	);
	const eligibleRows = $derived(
		(result?.rows ?? []).filter((r) => r.eligible && r.operation === operation)
	);
	const actionLabel = $derived(
		operation === 'add' ? 'Agregar' : operation === 'remove' ? 'Quitar' : 'Reincorporar'
	);
	const endpoint = resolve('/preceptor/planillas-calificaciones/gestion-alumnos');

	onMount(() => {
		dialog.showModal();
		void load();
		return () => controller?.abort();
	});
	function resetSelection() {
		selected = [];
		reason = '';
		confirmed = false;
	}
	function close() {
		if (!saving) dialog.close();
	}
	async function load() {
		controller?.abort();
		const current = ++sequence;
		const abort = new AbortController();
		controller = abort;
		resetSelection();
		loading = true;
		result = null;
		errorMessage = '';
		try {
			const params = new URLSearchParams({
				commissionId,
				operation,
				search,
				page: String(pageNumber)
			});
			if (year) params.set('year', year);
			const response = await fetch(`${endpoint}?${params}`, {
				signal: abort.signal,
				headers: { accept: 'application/json' },
				cache: 'no-store'
			});
			const body = await response.json();
			if (!response.ok) throw new Error(body.message ?? 'No se pudo consultar la lista');
			if (current === sequence) result = body as RosterData;
		} catch (cause) {
			if (!abort.signal.aborted && current === sequence)
				errorMessage = cause instanceof Error ? cause.message : 'No se pudo consultar la lista';
		} finally {
			if (current === sequence) loading = false;
		}
	}
	function changeTab(next: Operation) {
		operation = next;
		pageNumber = 1;
		successMessage = '';
		void load();
	}
	function filter(event: SubmitEvent) {
		event.preventDefault();
		pageNumber = 1;
		successMessage = '';
		void load();
	}
	function toggle(id: string, checked: boolean) {
		selected = checked ? [...new Set([...selected, id])] : selected.filter((item) => item !== id);
		confirmed = false;
	}
	async function save(event: SubmitEvent) {
		event.preventDefault();
		if (
			loading ||
			saving ||
			!result ||
			!canWrite ||
			!selected.length ||
			!confirmed ||
			refreshRequired ||
			(operation === 'remove' && !reason.trim())
		)
			return;
		const changes = eligibleRows
			.filter((r) => selected.includes(r.id))
			.map((r) => ({ studentId: r.id, expectedUpdatedAt: r.expectedUpdatedAt }));
		if (changes.length !== selected.length) return;
		saving = true;
		successMessage = '';
		errorMessage = '';
		let committed = false;
		try {
			const response = await fetch(endpoint, {
				method: 'POST',
				headers: { 'content-type': 'application/json', accept: 'application/json' },
				body: JSON.stringify({ commissionId, operation, changes, reason: reason.trim() })
			});
			const body = await response.json();
			if (!response.ok) throw new Error(body.message ?? 'No se pudo guardar');
			committed = true;
			successMessage = `${body.changed} inscripción(es) actualizada(s).`;
			resetSelection();
			await invalidateAll();
			pageNumber = 1;
			await load();
		} catch (cause) {
			// No reintentar a ciegas: el servidor puede haber confirmado la operación.
			refreshRequired = true;
			errorMessage = committed
				? 'Los cambios se guardaron, pero no se pudo actualizar la planilla. Recargá la página.'
				: `${cause instanceof Error ? cause.message : 'No se pudo confirmar el resultado'}. Actualizá la lista antes de reintentar.`;
		} finally {
			saving = false;
		}
	}
</script>

<dialog
	bind:this={dialog}
	aria-labelledby="roster-title"
	onclose={onClose}
	oncancel={(event) => {
		if (saving) event.preventDefault();
	}}
	class="m-auto max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-3xl overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-4 text-white shadow-2xl backdrop:bg-black/70 sm:p-6"
>
	<div class="space-y-4">
		<header class="flex items-start justify-between gap-3">
			<div>
				<h2 id="roster-title" class="text-xl font-bold">Gestionar alumnos</h2>
				<p class="text-sm text-slate-300">{subject} · Comisión seleccionada</p>
			</div>
			<button
				type="button"
				onclick={close}
				disabled={saving}
				class="rounded-lg border border-slate-600 px-3 py-2 text-sm disabled:opacity-50"
				>Cerrar</button
			>
		</header>
		<div class="grid grid-cols-3 gap-2" aria-label="Listados de alumnos">
			{#each tabs as tab}
				<button
					type="button"
					aria-pressed={operation === tab.id}
					disabled={saving}
					onclick={() => changeTab(tab.id)}
					class={`rounded-lg border px-2 py-3 text-sm font-semibold ${operation === tab.id ? 'border-violet-800 bg-white text-violet-800' : 'border-slate-600 bg-slate-950 text-slate-200'} disabled:opacity-50`}
					>{tab.label}</button
				>
			{/each}
		</div>
		<form onsubmit={filter} class="flex flex-wrap items-end gap-2">
			<label class="min-w-0 flex-1 text-sm"
				>Buscar alumno<input
					bind:value={search}
					maxlength="120"
					disabled={saving}
					placeholder="Apellido, nombre o DNI"
					class="mt-1 block w-full rounded-lg border border-slate-600 bg-slate-950 px-3 py-2"
				/></label
			>
			<label class="text-sm"
				>Año administrativo<input
					bind:value={year}
					type="text"
					inputmode="numeric"
					pattern="([1-9]|[12][0-9]|30)?"
					maxlength="2"
					disabled={saving}
					placeholder="Todos"
					class="mt-1 block w-28 rounded-lg border border-slate-600 bg-slate-950 px-3 py-2"
				/></label
			>
			<button
				type="submit"
				disabled={saving}
				class="rounded-lg border border-violet-800 bg-white px-4 py-2 text-sm font-semibold text-violet-800 disabled:opacity-50"
				>Buscar</button
			>
		</form>
		{#if successMessage}<p
				role="status"
				class="rounded-lg border border-emerald-700 p-3 text-sm text-emerald-200"
			>
				{successMessage}
			</p>{/if}
		{#if errorMessage}<p
				role="alert"
				class="rounded-lg border border-red-700 p-3 text-sm text-red-200"
			>
				{errorMessage}
			</p>{/if}
		{#if refreshRequired}<button
				type="button"
				onclick={() => window.location.reload()}
				class="rounded-lg border border-slate-500 px-4 py-2">Actualizar planilla</button
			>{/if}
		{#if loading}<p role="status" class="py-4 text-sm text-slate-300">
				Consultando alumnos y requisitos académicos…
			</p>{:else if result}
			<div class="flex flex-wrap justify-between gap-2 text-sm text-slate-300">
				<span>Ocupación: {result.occupied}/{result.maxCapacity}</span><span
					>{result.total} resultados</span
				>
			</div>
			{#if !canWrite}<p class="rounded-lg border border-amber-700 p-3 text-sm text-amber-200">
					Solo consulta. No tenés permiso para {actionLabel.toLowerCase()} inscripciones.
				</p>{/if}
			{#if !result.capacityConsistent}<p role="alert" class="text-sm text-amber-200">
					El contador de cupos requiere revisión.
				</p>{/if}
			<form onsubmit={save} class="space-y-3">
				<label class="flex items-center gap-2 text-sm"
					><input
						type="checkbox"
						checked={eligibleRows.length > 0 && eligibleRows.every((r) => selected.includes(r.id))}
						disabled={!canWrite || saving || refreshRequired || !eligibleRows.length}
						onchange={(event) => {
							selected = event.currentTarget.checked ? eligibleRows.map((r) => r.id) : [];
							confirmed = false;
						}}
					/> Seleccionar habilitados de esta página</label
				>
				<div class="space-y-2">
					{#each result.rows as row (row.id)}
						<label
							data-testid={`roster-student-${row.id}`}
							class="flex items-start gap-3 rounded-xl border border-slate-700 bg-slate-950 p-3 text-sm"
						>
							<input
								type="checkbox"
								class="mt-1"
								aria-label={`Seleccionar ${row.lastName}, ${row.firstName}`}
								checked={selected.includes(row.id)}
								disabled={!canWrite ||
									saving ||
									refreshRequired ||
									!row.eligible ||
									row.operation !== operation}
								onchange={(event) => toggle(row.id, event.currentTarget.checked)}
							/>
							<span class="min-w-0 flex-1"
								><strong class="block">{row.lastName}, {row.firstName}</strong><span
									class="block text-slate-400"
									>DNI {row.dni} · {row.currentYear}° año administrativo</span
								><span
									class={`block ${row.eligible && row.operation === operation ? 'text-emerald-300' : 'text-amber-200'}`}
									>{row.reason ??
										(row.operation === operation
											? 'Operación habilitada'
											: 'Requiere revisión')}</span
								>{#if row.cancellationReason}<span class="block text-slate-300"
										>Baja: {row.cancellationReason}</span
									>{/if}</span
							>
						</label>
					{:else}<p class="rounded-lg border border-slate-700 p-5 text-center text-slate-400">
							No hay alumnos para estos filtros.
						</p>{/each}
				</div>
				<div class="flex items-center justify-between gap-2 text-sm">
					<button
						type="button"
						disabled={saving || result.page <= 1}
						onclick={() => {
							pageNumber--;
							void load();
						}}
						class="rounded-lg border border-slate-600 px-3 py-2 disabled:opacity-40"
						>Anterior</button
					><span
						>Página {result.page} de {Math.max(1, Math.ceil(result.total / result.pageSize))}</span
					><button
						type="button"
						disabled={saving || result.page * result.pageSize >= result.total}
						onclick={() => {
							pageNumber++;
							void load();
						}}
						class="rounded-lg border border-slate-600 px-3 py-2 disabled:opacity-40"
						>Siguiente</button
					>
				</div>
				{#if selected.length}
					{#if operation === 'remove'}<label class="block text-sm"
							>Motivo de la baja<textarea
								bind:value={reason}
								maxlength="500"
								required
								disabled={saving}
								rows="2"
								class="mt-1 block w-full rounded-lg border border-slate-600 bg-slate-950 p-3"
								placeholder="El alumno informó que no cursará la materia"
							></textarea></label
						>{/if}
					<label class="flex items-start gap-2 text-sm"
						><input type="checkbox" bind:checked={confirmed} disabled={saving} class="mt-1" />
						Confirmo {actionLabel.toLowerCase()}
						{selected.length} alumno(s) en esta comisión. Las notas y asistencias existentes se conservan.</label
					>
				{/if}
				<button
					type="submit"
					disabled={saving ||
						!canWrite ||
						refreshRequired ||
						!selected.length ||
						!confirmed ||
						(operation === 'remove' && !reason.trim())}
					class="w-full rounded-xl border border-violet-800 bg-white px-4 py-3 font-semibold text-violet-800 hover:bg-violet-50 disabled:opacity-50"
					>{saving
						? 'Guardando inscripciones…'
						: `${actionLabel} seleccionados (${selected.length})`}</button
				>
				<p class="text-xs text-slate-400">
					La selección se limita a esta página. Cambiar filtros o pestañas limpia la selección.
				</p>
			</form>
		{/if}
	</div>
</dialog>
