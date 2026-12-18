export function getPaymentCollectors(
	payments: Array<{
		userId: string | null;
		user: { firstName: string; lastName: string } | null;
	}>
) {
	const names = new Map<string, string>();
	let missing = payments.length === 0;

	for (const payment of payments) {
		if (!payment.userId || !payment.user) {
			missing = true;
			continue;
		}

		const name = `${payment.user.firstName} ${payment.user.lastName}`.trim();

		if (!name) {
			missing = true;
			continue;
		}

		names.set(payment.userId, name);
	}

	return { names: [...names.values()], missing };
}
