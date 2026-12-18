import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { getCollectionArchive } from '$lib/server/financial/collection-archive-service';

export const load: PageServerLoad = async ({ locals, url }) => {
	if (!locals.user) throw error(401, 'Iniciá sesión');
	return getCollectionArchive(locals.user, url.searchParams.get('location') || '');
};
