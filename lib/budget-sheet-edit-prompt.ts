import type { ProjectCurrency } from "./currency";

export function budgetSheetEditPrompt(fileUrl: string, currency: ProjectCurrency, language: "en" | "es"): string {
  if (language === "es") return `Abrí el Google Sheet vinculado en Google Drive con tu conector de Google Drive o Google Sheets. Escribí directamente en ese archivo para actualizar la columna «Gasto» de las partidas que te indique.

Destino en Google Sheets: ${fileUrl}
Moneda del presupuesto: ${currency}

Cuando diga «en Drive», «en la hoja» o «en el documento» sobre este gasto, usá el destino de Google Sheets indicado arriba.

1. Usá los pagos confirmados que te comparta en este chat. Una cotización, una factura sin constancia de pago o un monto pendiente no cuentan como gasto real.
2. En Google Sheets, verificá la pestaña y las columnas «Partida», «Fuera de objetivo», «Objetivo», «Cotización» y «Gasto» (puede llamarse «Gasto real»). Emparejá por identificador cuando esté disponible, o por nombre y capítulo. Si hay una coincidencia dudosa o un posible renombre, preguntame antes de escribir o crear una fila.
3. Si la partida ya existe, actualizá solo «Gasto». Leé el importe de la celda y sumá únicamente los pagos nuevos confirmados. Si no podés determinar si un pago ya está incluido, preguntame antes de sumarlo. Conservá «Objetivo», «Cotización», el identificador y el resto de esa fila. Si «Gasto» contiene una fórmula, reportala antes de reemplazarla.
4. Si la partida no existe, creá una fila con «Partida», «Fuera de objetivo» (Sí o No) y la «Cotización» comprobada. Ingresá en «Gasto» lo que ya se pagó y completá «Objetivo» solo si hay un importe confirmado. Si hay filas de subtotales, insertá la partida encima de ellas. Si falta la cotización o la clasificación, pedime ese dato antes de crear la fila. Usá montos numéricos en ${currency}.
5. Releé las celdas modificadas y reportá las partidas actualizadas o creadas, con sus rangos y datos pendientes. Si te falta permiso para editar la hoja, indicá qué acceso necesitás.

Partidas a actualizar o crear:
[Agregá tu pedido aquí. Si todavía no te indiqué las partidas o el alcance, esperá mi pedido.]`;

  return `Open the linked Google Sheet in Google Drive with your Google Drive or Google Sheets connector. Write directly to that file to update the “Gasto” column for the budget items I specify.

Destination in Google Sheets: ${fileUrl}
Budget currency: ${currency}

When I say “in Drive,” “in the sheet,” or “in the document” about this spending, use the Google Sheets destination above.

1. Use the confirmed payments I share in this chat. Quotes, invoices without proof of payment, and unpaid amounts do not count as actual spending.
2. In Google Sheets, verify the tab and the “Partida,” “Fuera de objetivo,” “Objetivo,” “Cotización,” and “Gasto” (possibly “Gasto real”) columns. Match by ID when available, or by name and chapter. Ask me about ambiguous matches or possible renames before writing or adding a row.
3. If the item already exists, update only “Gasto.” Read the current cell and add only newly confirmed payments. If you cannot tell whether a payment is already included, ask me before adding it. Preserve “Objetivo,” “Cotización,” the item ID, and the rest of that row. Flag any formula in a spending cell for review before replacing it.
4. If the item is missing, create a row with “Partida,” “Fuera de objetivo” (Sí or No), and the verified “Cotización.” Enter the amount already paid in “Gasto” and enter “Objetivo” only when confirmed. If there are subtotal rows, insert the item above them. Ask for any missing quote or classification before creating the row. Enter amounts as numbers in ${currency}.
5. Read back the edits and report the items updated or created, their ranges, and any outstanding details. If spreadsheet editing access is missing, tell me which access you need.

Items to update or create:
[Add your request here. If I have not provided items or scope yet, wait for my request.]`;
}
