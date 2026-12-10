import type { ProjectCurrency } from "./currency";

export function budgetSheetEditPrompt(fileUrl: string, budgetUrl: string, currency: ProjectCurrency, language: "en" | "es"): string {
  if (language === "es") return `Actualizá en Google Sheets el gasto real de las partidas que te indique. Creá la partida si todavía falta en la hoja.

Origen del gasto real en House Planner: ${budgetUrl}
Destino en Google Sheets: ${fileUrl}
Moneda del presupuesto: ${currency}

Cuando diga «en Drive», «en la hoja» o «en el documento» sobre este gasto, usá el destino de Google Sheets indicado arriba.

1. Consultá el importe pagado acumulado de cada partida en el presupuesto de House Planner. Usá ese total una sola vez. Las cotizaciones, facturas y montos pendientes no sustituyen el gasto real.
2. En Google Sheets, verificá la pestaña y las columnas «Partida», «Fuera de objetivo», «Objetivo», «Cotización» y «Gasto» (puede llamarse «Gasto real»). Emparejá por identificador cuando esté disponible, o por nombre y capítulo. Si hay una coincidencia dudosa o un posible renombre, preguntame antes de escribir o crear una fila.
3. Si la partida ya existe, actualizá solo «Gasto» con el importe verificado. Conservá «Objetivo», «Cotización», el identificador y el resto de esa fila. Si «Gasto» contiene una fórmula, reportala antes de reemplazarla.
4. Si la partida no existe, creá una fila con «Partida», «Fuera de objetivo» (Sí o No) y la «Cotización» comprobada. Registrá «Gasto» con el pagado acumulado verificado y completá «Objetivo» solo si hay un importe confirmado. Si falta la cotización o la clasificación, pedime ese dato antes de crear la fila. Usá montos numéricos en ${currency}.
5. Releé las celdas modificadas y reportá las partidas actualizadas o creadas, con sus rangos y datos pendientes. Si te falta acceso a House Planner o permiso para editar la hoja, indicá qué acceso necesitás.

Partidas a actualizar o crear:
[Agregá tu pedido aquí. Si todavía no te indiqué las partidas o el alcance, esperá mi pedido.]`;

  return `Update actual spending in Google Sheets for the budget items I specify. Create the item if it is missing from the sheet.

Source of actual spending in House Planner: ${budgetUrl}
Destination in Google Sheets: ${fileUrl}
Budget currency: ${currency}

When I say “in Drive,” “in the sheet,” or “in the document” about this spending, use the Google Sheets destination above.

1. Read the accumulated paid amount for each item in the House Planner budget. Use that total once. Quotes, invoices, and unpaid amounts do not substitute for actual spending.
2. In Google Sheets, verify the tab and the “Partida,” “Fuera de objetivo,” “Objetivo,” “Cotización,” and “Gasto” (possibly “Gasto real”) columns. Match by ID when available, or by name and chapter. Ask me about ambiguous matches or possible renames before writing or adding a row.
3. If the item already exists, update only “Gasto” with the verified amount. Preserve “Objetivo,” “Cotización,” the item ID, and the rest of that row. Flag any formula in a spending cell for review before replacing it.
4. If the item is missing, create a row with “Partida,” “Fuera de objetivo” (Sí or No), and the verified “Cotización.” Fill in “Gasto” with the verified paid amount and enter “Objetivo” only when confirmed. Ask for any missing quote or classification before creating the row. Enter amounts as numbers in ${currency}.
5. Read back the edits and report the items updated or created, their ranges, and any outstanding details. If House Planner or spreadsheet editing access is missing, tell me which access you need.

Items to update or create:
[Add your request here. If I have not provided items or scope yet, wait for my request.]`;
}
