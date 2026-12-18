import { error } from '@sveltejs/kit';
import { AuditAction } from '@prisma/client';
import type { RequestHandler } from './$types';
import { auditLog } from '$lib/server/audit';
import {
	getDailyCollection,
	parseCollectionFilters
} from '$lib/server/financial/daily-collection-service';
import { generateDailyCollectionPdf } from '$lib/server/financial/daily-collection-pdf';

export const GET: RequestHandler = async ({ locals, url }) => {
	if (!locals.user) throw error(401, 'Iniciá sesión para descargar el reporte');
	const filters = parseCollectionFilters(url);
	const report = await getDailyCollection(locals.user, filters);
	const pdf = await generateDailyCollectionPdf(report);
	await auditLog({
		action: AuditAction.EXPORT,
		entityType: 'DailyCollectionPDF',
		description: 'Exportación de recaudación diaria',
		userId: locals.user.id,
		metadata: filters
	});
	return new Response(new Uint8Array(pdf), {
		headers: {
			'Content-Type': 'application/pdf',
			'Content-Disposition':
				(url.searchParams.get('print') === '1' ? 'inline' : 'attachment') +
				'; filename="recaudacion-' +
				filters.day +
				'.pdf"',
			'Cache-Control': 'private, no-store'
		}
	});
};
