import { error } from '@sveltejs/kit';
import { Prisma } from '@prisma/client';
import { prisma } from '$lib/server/db/prisma';
import { getUserAllowedLocationIds } from '$lib/server/auth/authorization';
import { requirePermission } from '$lib/server/auth/permissions-granular';
import { groupCollectionArchive } from '$lib/financial/collection-archive';

export async function getCollectionArchive(
	user: NonNullable<App.Locals['user']>,
	locationId: string
) {
	await requirePermission(user, 'FINANCIAL_REPORT', 'read');

	if (locationId.length > 200) throw error(400, 'Sede inválida');

	const allowedIds = await getUserAllowedLocationIds(user);

	if (locationId && !allowedIds.includes(locationId)) {
		throw error(403, 'No tenés acceso a esa sede');
	}

	const locations = await prisma.location.findMany({
		where: { id: { in: allowedIds } },
		select: { id: true, name: true },
		orderBy: { name: 'asc' }
	});

	const ids = locationId ? [locationId] : locations.map((l) => l.id);

	if (!ids.length) return { locations, locationId, months: [] };

	const rows = await prisma.$queryRaw<
		Array<{ day: string; count: bigint; total: Prisma.Decimal }>
	>(Prisma.sql`
        SELECT
            to_char(
                (p."paidAt" AT TIME ZONE 'UTC')
                    AT TIME ZONE 'America/Argentina/Cordoba',
                'YYYY-MM-DD'
            ) AS day,
            count(*) AS count,
            sum(p.amount) AS total
        FROM payments p
        JOIN students s ON s.id = p."studentId"
        LEFT JOIN receipts r ON r.id = p."receiptId"
        WHERE p."isCancelled" = false
          AND p.method <> 'SCHOLARSHIP'
          AND COALESCE(r."locationId", s."locationId") IN (${Prisma.join(ids)})
        GROUP BY 1
        ORDER BY 1 DESC
    `);

	const months = groupCollectionArchive(
		rows.map((row) => ({
			day: row.day,
			count: Number(row.count),
			total: row.total.toFixed(2)
		}))
	);

	return { locations, locationId, months };
}
