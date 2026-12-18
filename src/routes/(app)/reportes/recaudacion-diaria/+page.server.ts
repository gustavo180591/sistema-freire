import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import {
	getDailyCollection,
	parseCollectionFilters
} from '$lib/server/financial/daily-collection-service';

export const load: PageServerLoad = async ({ locals, url, setHeaders }) => {
	if (!locals.user) throw error(401, 'Iniciá sesión para consultar el reporte');
	setHeaders({ 'Cache-Control': 'private, no-store' });
	return getDailyCollection(locals.user, parseCollectionFilters(url));
};
