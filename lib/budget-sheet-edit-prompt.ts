import type { ProjectCurrency } from "./currency";

export function budgetSheetEditPrompt(fileUrl: string, paymentsUrl: string, currency: ProjectCurrency, language: "en" | "es"): string {
  if (language === "es") return `Registrá en House Planner los pagos confirmados que te comparta en este chat. Después abrí el Google Sheet vinculado en Google Drive y escribí directamente en ese archivo para actualizar la columna «Gasto».

Registro de pagos en House Planner: ${paymentsUrl}
Destino en Google Sheets: ${fileUrl}
Moneda del presupuesto: ${currency}

Cuando diga «en Drive», «en la hoja» o «en el documento» sobre este gasto, usá el destino de Google Sheets indicado arriba.

1. Verificá el proyecto y la hoja antes de editar. Usá los pagos confirmados que te comparta en este chat. Una cotización, una factura sin constancia de pago o un monto pendiente no cuentan como gasto real.
2. En House Planner, revisá los pagos existentes por referencia, monto y fecha cuando estén disponibles. Creá los pagos nuevos mediante «Registrar pago» y vinculalos a la partida publicada que corresponda. Si la partida todavía no está publicada, registrá el pago sin partida y anotá el nombre exacto para vincularlo después. Antes de guardar, comprobá que el monto del formulario respeta los céntimos. Si hay una coincidencia dudosa o un posible duplicado, preguntame antes de guardar.
3. Verificá que los pagos quedaron guardados. Para una partida existente en la hoja, actualizá solo «Gasto» con el total pagado verificado, sin volver a sumar pagos ya reflejados. Conservá «Objetivo», «Cotización», el identificador y el resto de la fila. Si «Gasto» contiene una fórmula o el acumulado es ambiguo, preguntame antes de sobrescribirlo.
4. Si falta la partida en la hoja, insertá una fila antes de los subtotales con «Partida», «Fuera de objetivo» (Sí o No), la «Cotización» comprobada y el «Gasto» confirmado. Completá «Objetivo» solo si hay un importe confirmado. Si falta la cotización o la clasificación, pedime ese dato antes de crear la fila. Usá valores numéricos en ${currency}.
5. Releé la hoja y reportá los pagos guardados, las celdas modificadas y los vínculos pendientes. Si alguna operación falla o falta permiso, indicá qué quedó hecho antes de reintentar para evitar duplicados.

Partidas a actualizar o crear:
[Agregá tu pedido aquí. Si todavía no te indiqué las partidas o el alcance, esperá mi pedido.]`;

  return `Record the confirmed payments I share in this chat in House Planner. Then open the linked Google Sheet in Google Drive and write directly to that file to update the “Gasto” column.

Record payments in House Planner: ${paymentsUrl}
Destination in Google Sheets: ${fileUrl}
Budget currency: ${currency}

When I say “in Drive,” “in the sheet,” or “in the document” about this spending, use the Google Sheets destination above.

1. Verify the project and spreadsheet before editing. Use the confirmed payments I share in this chat. Quotes, invoices without proof of payment, and unpaid amounts do not count as actual spending.
2. In House Planner, check existing payments by reference, amount, and date when available. Use “Record payment” for new payments and link them to the correct published budget item. If the item has not been published, record the payment without an item and note its exact name for later linking. Before saving, verify that the form preserves the exact decimal amount. Ask me about ambiguous matches or possible duplicates before saving.
3. Verify the payments were saved. For an existing item in the sheet, update only “Gasto” with the verified amount paid to date, without adding payments already reflected there. Preserve “Objetivo,” “Cotización,” the item ID, and the rest of the row. Ask me before overwriting a formula or an ambiguous total.
4. If the item is missing from the sheet, insert a row above the subtotals with “Partida,” “Fuera de objetivo” (Sí or No), the verified “Cotización,” and the confirmed “Gasto.” Enter “Objetivo” only when confirmed. Ask for a missing quote or classification before adding the row. Enter amounts as numbers in ${currency}.
5. Read the sheet back and report the saved payments, edited cells, and pending links. If an operation fails or you lack permission, report what was completed before retrying to avoid duplicates.

Items to update or create:
[Add your request here. If I have not provided items or scope yet, wait for my request.]`;
}
