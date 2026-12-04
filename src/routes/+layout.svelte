<script lang="ts">
	import './layout.css';
	import favicon from '$lib/assets/favicon.svg';
	import Navbar from '$lib/components/Navbar.svelte';
	import Sidebar from '$lib/components/Sidebar.svelte';
	import { page } from '$app/state';

	let { children, data } = $props();
	let sidebarOpen = $state(false);

	// Solo mostrar sidebar en rutas de la app (no en login, etc.)
	const showSidebar = $derived(
		data?.user &&
			data.user.activeRole &&
			!page.url.pathname.startsWith('/login') &&
			!page.url.pathname.startsWith('/seleccionar-vista')
	);
</script>

<svelte:head><link rel="icon" href={favicon} /></svelte:head>

<Navbar
	user={data?.user}
	{sidebarOpen}
	onToggleSidebar={showSidebar ? () => (sidebarOpen = !sidebarOpen) : undefined}
/>

<div class="flex">
	{#if showSidebar}
		<Sidebar user={data?.user} bind:isOpen={sidebarOpen} />
	{/if}
	<main class="min-w-0 flex-1">
		{@render children()}
	</main>
</div>
