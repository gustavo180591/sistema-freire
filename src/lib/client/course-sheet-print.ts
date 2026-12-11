export interface CourseSheetPrintData {
	letterheadUrl: string;
	career: string;
	metadata: Array<[string, string]>;
	rows: string[][];
	unmapped: string[];
}

const headers = [
	'Apellidos y nombres',
	'DNI',
	'TP 1',
	'1.er parcial',
	'Recup. 1',
	'TP 2',
	'2.º parcial',
	'Recup. 2',
	'Promedio',
	'Asistencia (%)',
	'Condición'
];
const widths = [22, 9, 7, 7, 7, 7, 7, 7, 7, 8, 12];

/** Imprime una fotografía de los datos guardados, sin alterar el documento original. */
export async function printCourseSheet(data: CourseSheetPrintData): Promise<void> {
	const preview = window.open('', '_blank', 'width=1200,height=850');
	if (!preview) {
		window.alert('Permití las ventanas emergentes para imprimir la planilla.');
		return;
	}
	preview.opener = null;
	try {
		const doc = preview.document;
		doc.documentElement.lang = 'es-AR';
		doc.title = 'Planilla de calificaciones de cursada - Freire';
		function append<K extends keyof HTMLElementTagNameMap>(
			parent: HTMLElement,
			tag: K,
			text?: string
		): HTMLElementTagNameMap[K] {
			const el = doc.createElement(tag);
			if (text !== undefined) el.textContent = text;
			parent.appendChild(el);
			return el;
		}
		const style = append(doc.head, 'style');
		style.textContent = `
			@page { size: A4 landscape; margin: 8mm; }
			* { box-sizing: border-box; }
			body { margin: 0; background: #e2e8f0; color: #111; font: 9pt/1.15 Arial, sans-serif; }
			.toolbar { padding: 12px; display: flex; gap: 10px; justify-content: center; }
			.toolbar button { background: white; border: 1px solid #5b21b6; color: #5b21b6; border-radius: 8px; padding: 8px 16px; font-weight: 600; cursor: pointer; }
			.sheet { width: 280mm; height: 192mm; background: white; margin: 0 auto 8mm; display: flex; flex-direction: column; gap: 1.5mm; }
			.content { flex: 0 0 auto; min-width: 0; }
			.letterhead { display: block; width: 100%; height: 27mm; object-fit: contain; margin-bottom: 1.5mm; }
			h1 { font-size: 12pt; text-align: center; margin: 1mm 0; }
			.career { font-weight: 600; text-align: center; margin: 1mm 0 2mm; overflow-wrap: anywhere; }
			.metadata { display: grid; grid-template-columns: 1fr 1fr; gap: 1mm 5mm; margin: 2mm 0; }
			.metadata p { margin: 0; overflow-wrap: anywhere; }
			table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 8pt; }
			th, td { border: .6pt solid #333; padding: 1mm .7mm; text-align: center; vertical-align: middle; overflow-wrap: anywhere; white-space: pre-line; }
			th { font-weight: bold; background: #f1f5f9; }
			td:first-child { text-align: left; }
			tr { break-inside: avoid; }
			.footer { flex: 0 0 auto; margin-top: auto; font-size: 7.5pt; }
			.footer p { margin: 0 0 1mm; overflow-wrap: anywhere; }
			.page-number { border-top: .6pt solid #777; padding-top: 1mm; text-align: right; font-weight: bold; }
			.review { margin: 1.5mm 0; font-size: 8pt; overflow-wrap: anywhere; }
			@media print {
				html, body { background: white; padding: 0; margin: 0; }
				.toolbar { display: none !important; }
				.sheet { margin: 0 auto; break-inside: avoid; }
				.sheet + .sheet { break-before: page; }
			}
		`;
		doc.body.replaceChildren();
		const toolbar = append(doc.body, 'div');
		toolbar.className = 'toolbar';
		const printButton = append(toolbar, 'button', 'Imprimir / Guardar PDF');
		printButton.disabled = true;
		printButton.onclick = () => preview.print();
		append(toolbar, 'button', 'Cerrar').onclick = () => preview.close();
		const status = append(toolbar, 'span', 'Preparando impresión…');
		// Un único recurso de imagen para todas las hojas; se valida antes de paginar.
		const response = await fetch(data.letterheadUrl, {
			credentials: 'same-origin',
			cache: 'no-store'
		});
		if (!response.ok || !response.headers.get('content-type')?.startsWith('image/'))
			throw new Error('No se pudo cargar el membrete institucional.');
		const blob = await response.blob();
		const imageUrl = await new Promise<string>((resolve, reject) => {
			const reader = new FileReader();
			reader.onload = () => resolve(String(reader.result));
			reader.onerror = () => reject(new Error('No se pudo leer el membrete.'));
			reader.readAsDataURL(blob);
		});
		if (preview.closed) return;
		const pages: Array<{
			sheet: HTMLDivElement;
			content: HTMLDivElement;
			tbody: HTMLTableSectionElement;
			footer: HTMLDivElement;
			number: HTMLDivElement;
			image: HTMLImageElement;
		}> = [];
		function newPage() {
			const sheet = append(doc.body, 'div');
			sheet.className = 'sheet';
			const content = append(sheet, 'div');
			content.className = 'content';
			const image = append(content, 'img');
			image.className = 'letterhead';
			image.alt = 'Membrete institucional';
			image.src = imageUrl;
			append(content, 'h1', 'PLANILLA DE CALIFICACIONES DE CURSADA');
			append(content, 'p', data.career).className = 'career';
			const metadata = append(content, 'div');
			metadata.className = 'metadata';
			for (const [label, value] of data.metadata) {
				const p = append(metadata, 'p');
				append(p, 'strong', `${label}: `);
				p.appendChild(doc.createTextNode(value));
			}
			const table = append(content, 'table');
			const cols = append(table, 'colgroup');
			for (const width of widths) append(cols, 'col').style.width = `${width}%`;
			const tr = append(append(table, 'thead'), 'tr');
			for (const heading of headers) append(tr, 'th', heading);
			const tbody = append(table, 'tbody');
			const footer = append(sheet, 'div');
			footer.className = 'footer';
			append(
				footer,
				'p',
				'Promedio preliminar, no constituye una calificación final oficial. La condición y asistencia manuales son registros de planilla.'
			);
			const number = append(footer, 'div', 'Página 0000 de 0000');
			number.className = 'page-number';
			const page = { sheet, content, tbody, footer, number, image };
			pages.push(page);
			return page;
		}
		let page = newPage();
		await page.image.decode();
		await doc.fonts.ready;
		if (preview.closed) return;
		const fits = (p: typeof page) =>
			p.footer.getBoundingClientRect().bottom <= p.sheet.getBoundingClientRect().bottom + 0.25 &&
			p.content.getBoundingClientRect().bottom <= p.footer.getBoundingClientRect().top - 1;
		if (!fits(page))
			throw new Error('El encabezado institucional excede el espacio disponible en A4.');
		for (const values of data.rows) {
			if (values.length !== headers.length)
				throw new Error('La planilla contiene una fila inválida.');
			const row = append(page.tbody, 'tr');
			for (const value of values) append(row, 'td', value);
			if (!fits(page)) {
				row.remove();
				if (!page.tbody.rows.length) throw new Error('Una fila no cabe completa en una hoja A4.');
				page = newPage();
				page.tbody.appendChild(row);
				if (!fits(page)) throw new Error('Una fila no cabe completa en una hoja A4.');
			}
		}
		if (!data.rows.length)
			append(append(page.tbody, 'tr'), 'td', 'No hay alumnos con inscripción activa.').colSpan =
				headers.length;
		// Las evaluaciones no ubicadas también se informan, sin ocultarlas.
		for (const evaluation of data.unmapped) {
			const p = append(page.content, 'p', `Evaluación pendiente de vinculación: ${evaluation}`);
			p.className = 'review';
			if (!fits(page)) {
				p.remove();
				page = newPage();
				page.content.appendChild(p);
			}
			if (!fits(page)) throw new Error('Una observación excede el espacio disponible en A4.');
		}
		await Promise.all(pages.map((p) => p.image.decode()));
		if (preview.closed) return;
		for (const [index, p] of pages.entries()) {
			p.number.textContent = `Página ${index + 1} de ${pages.length}`;
			if (!fits(p)) throw new Error('No se pudo ajustar la planilla a A4 sin cortes.');
		}
		status.textContent = `${pages.length} página(s)`;
		printButton.disabled = false;
		preview.focus();
		preview.print();
	} catch (cause) {
		preview.close();
		window.alert(cause instanceof Error ? cause.message : 'No se pudo preparar la impresión.');
	}
}
