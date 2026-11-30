import { expect, test } from '@playwright/test';

const studentId = process.env.FREIRE_E2E_STUDENT_ID?.trim();
const authStatePath = process.env.FREIRE_E2E_AUTH_STATE?.trim();
const eligibleSubjectId = process.env.FREIRE_E2E_ELIGIBLE_SUBJECT_ID?.trim();
const blockedSubjectId = process.env.FREIRE_E2E_BLOCKED_SUBJECT_ID?.trim();

test.use({
	storageState: authStatePath || undefined
});

const viewports = [
	{ name: 'desktop', width: 1440, height: 900 },
	{ name: 'tablet', width: 820, height: 1180 },
	{ name: 'mobile', width: 390, height: 844 }
] as const;

for (const viewport of viewports) {
	test.describe(`Trayectoria académica flexible - ${viewport.name}`, () => {
		test.use({ viewport: { width: viewport.width, height: viewport.height } });

		test('muestra tercer año sin cambiar el año administrativo ni aprobar el año en bloque', async ({
			page
		}) => {
			test.skip(
				!studentId || !authStatePath,
				'Requiere alumno de 2.º año y sesión local de Preceptoría'
			);

			await page.goto(`http://localhost:4173/alumnos/${studentId}/trayectoria`);

			await expect(page.getByText('Año administrativo: 2°')).toBeVisible();
			await expect(page.getByRole('button', { name: /1° año/ })).toBeVisible();
			await expect(page.getByRole('button', { name: /2° año/ })).toBeVisible();

			const thirdYear = page.getByRole('button', { name: /3° año/ });
			await expect(thirdYear).toBeVisible();
			await thirdYear.click();

			await expect(page.getByRole('heading', { name: '3° año' })).toBeVisible();
			await expect(page.getByText('Año administrativo: 2°')).toBeVisible();

			// Nunca ofrecer aprobar masivamente un año curricular superior.
			await expect(
				thirdYear.locator('..').getByRole('button', { name: /Aprobar año entero/ })
			).toHaveCount(0);

			if (eligibleSubjectId) {
				await expect(page.locator(`#quick-status-${eligibleSubjectId}`)).toBeEnabled();
			}

			if (blockedSubjectId) {
				await expect(page.locator(`#quick-status-${blockedSubjectId}`)).toBeDisabled();
			}
		});
	});
}
