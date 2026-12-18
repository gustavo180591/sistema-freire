import PDFDocument from 'pdfkit';
import { getInstitutionalLetterheadAsset } from '$lib/server/institution/institutional-letterhead-service';
import { drawInstitutionalLetterhead } from '$lib/server/pdf/institutional-letterhead';
import {
	COLLECTION_METHODS,
	COLLECTION_CONCEPTS,
	formatCollectionMoney,
	formatCollectionTimestamp,
	type CollectionRow
} from '$lib/financial/daily-collection';
import type { DailyCollection } from './daily-collection-service';

export async function generateDailyCollectionPdf(report: DailyCollection): Promise<Buffer> {
	const letterhead = await getInstitutionalLetterheadAsset();
	const doc = new PDFDocument({
		size: 'A4',
		margin: 40,
		bufferPages: true,
		info: { Title: 'Recaudación diaria ' + report.filters.day, Author: 'Instituto Paulo Freire' }
	});
	const chunks: Buffer[] = [];
	const done = new Promise<Buffer>((resolve, reject) => {
		doc.on('data', (chunk: Buffer) => chunks.push(chunk));
		doc.on('end', () => resolve(Buffer.concat(chunks)));
		doc.on('error', reject);
	});

	const width = doc.page.width - 80;
	const site = report.filters.locationId
		? (report.locations.find((l) => l.id === report.filters.locationId)?.name ?? 'Sede')
		: 'Todas las sedes autorizadas';
	const method = report.filters.method ? COLLECTION_METHODS[report.filters.method] : 'Todos';
	const responsible = report.filters.responsibleId
		? (report.responsibles.find((r) => r.id === report.filters.responsibleId)?.name ??
			'Sin movimientos')
		: 'Todos';

	function heading() {
		drawInstitutionalLetterhead(doc, letterhead, {
			horizontalMargin: 40,
			gapAfter: 10
		});
		doc
			.font('Helvetica-Bold')
			.fontSize(13)
			.fillColor('#172554')
			.text('Reporte financiero · Recaudación diaria', 40, doc.y, { width });
		doc.moveDown(0.5);
	}

	heading();
	doc.on('pageAdded', heading);

	function space(height: number) {
		if (doc.y + height > doc.page.height - 58) doc.addPage();
	}
	function section(title: string) {
		space(35);
		doc.moveDown(0.5);
		doc.font('Helvetica-Bold').fontSize(12).fillColor('#172554').text(title, 40, doc.y, { width });
		doc.moveDown(0.35);
	}
	function line(text: string, bold = false) {
		doc
			.font(bold ? 'Helvetica-Bold' : 'Helvetica')
			.fontSize(9)
			.fillColor('#111827');
		const height = doc.heightOfString(text, { width });
		space(height + 5);
		doc.text(text, 40, doc.y, { width });
		doc.moveDown(0.2);
	}
	function payment(row: CollectionRow, cancelled: boolean) {
		const title = row.student + '  ·  ' + formatCollectionMoney(row.amount);
		const details = [
			'Recibo: ' + (row.receipt ?? 'Sin recibo') + (row.receiptCancelled ? ' (anulado)' : ''),
			'Sede: ' + row.locationName + (row.locationFromRecord ? '' : ' (según legajo)'),
			'Medio: ' + COLLECTION_METHODS[row.method],
			'Responsable: ' + row.responsible,
			'Concepto: ' + (row.concepts.join(' / ') || 'Sin detalle'),
			cancelled
				? 'Anulado: ' + formatCollectionTimestamp(row.cancelledAt)
				: 'Pago: ' + formatCollectionTimestamp(row.paidAt)
		].join('  |  ');
		doc.font('Helvetica').fontSize(9);
		const height =
			doc.heightOfString(title, { width }) + doc.heightOfString(details, { width }) + 14;
		space(height);
		line(title, true);
		line(details);
		doc.moveDown(0.35);
	}

	line('Fecha: ' + report.filters.day.split('-').reverse().join('/') + '  |  Sede: ' + site);
	line(
		'Concepto: ' +
			(report.filters.concept === 'all' ? 'Todos' : COLLECTION_CONCEPTS[report.filters.concept])
	);
	line('Medio: ' + method + '  |  Responsable: ' + responsible);
	section('Resumen');
	for (const entry of report.summary.methods) {
		line(
			COLLECTION_METHODS[entry.method] +
				' · ' +
				entry.count +
				' cobro(s) · ' +
				formatCollectionMoney(entry.amount)
		);
	}
	line(
		'Total vigente: ' +
			formatCollectionMoney(report.summary.total) +
			' · ' +
			report.summary.count +
			' cobro(s)',
		true
	);
	section('Detalle de cobros vigentes');
	if (!report.rows.length) line('Sin cobros para los filtros seleccionados.');
	for (const row of report.rows) payment(row, false);
	section('Anulaciones del día');
	line(
		'Se informan por fecha de anulación. Si falta esa fecha, se usan los pagos del día. No acreditan por sí solas una devolución.'
	);
	if (!report.cancellations.length) line('Sin anulaciones registradas para el filtro.');
	for (const row of report.cancellations) payment(row, true);

	const range = doc.bufferedPageRange();
	for (let i = range.start; i < range.start + range.count; i++) {
		doc.switchToPage(i);
		const bottom = doc.page.margins.bottom;
		doc.page.margins.bottom = 0;
		doc
			.font('Helvetica')
			.fontSize(8)
			.fillColor('#64748b')
			.text('Página ' + (i + 1) + ' de ' + range.count, 40, doc.page.height - 32, {
				width,
				align: 'right',
				lineBreak: false
			});
		doc.page.margins.bottom = bottom;
	}
	doc.end();
	return done;
}
