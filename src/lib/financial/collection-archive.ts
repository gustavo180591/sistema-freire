import { centsMoney, moneyCents } from './daily-collection';

export type ArchiveDay = {
	day: string;
	count: number;
	total: string;
};

export type ArchiveMonth = {
	month: string;
	label: string;
	count: number;
	total: string;
	days: ArchiveDay[];
};

export function groupCollectionArchive(days: ArchiveDay[]): ArchiveMonth[] {
	const groups = new Map<string, ArchiveMonth>();
	const formatter = new Intl.DateTimeFormat('es-AR', {
		month: 'long',
		year: 'numeric',
		timeZone: 'UTC'
	});

	for (const day of [...days].sort((a, b) => b.day.localeCompare(a.day))) {
		const month = day.day.slice(0, 7);
		let group = groups.get(month);

		if (!group) {
			group = {
				month,
				label: formatter.format(new Date(month + '-01T12:00:00Z')),
				count: 0,
				total: '0.00',
				days: []
			};
			groups.set(month, group);
		}

		group.days.push(day);
		group.count += day.count;
		group.total = centsMoney(moneyCents(group.total) + moneyCents(day.total));
	}

	return [...groups.values()];
}
