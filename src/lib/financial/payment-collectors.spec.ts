import { describe, expect, it } from 'vitest';
import { getPaymentCollectors } from './payment-collectors';

describe('Responsables del cobro', () => {
	it('identifica al cobrador y evita duplicados', () => {
		const payment = {
			userId: 'a',
			user: { firstName: 'Ana', lastName: 'Pérez' }
		};

		expect(getPaymentCollectors([payment, payment])).toEqual({
			names: ['Ana Pérez'],
			missing: false
		});
	});

	it('conserva la ausencia de responsable histórico', () => {
		expect(getPaymentCollectors([{ userId: null, user: null }])).toEqual({
			names: [],
			missing: true
		});
	});
});
