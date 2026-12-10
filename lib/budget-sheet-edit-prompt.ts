import type { ProjectCurrency } from "./currency";

export function budgetSheetEditPrompt(fileUrl: string, budgetUrl: string, currency: ProjectCurrency, language: "en" | "es"): string {
  if (language === "es") return `Actualizá únicamente la columna «Gasto» de este presupuesto en Google Sheets con el gasto real registrado en House Planner.

Origen del gasto real en House Planner: ${budgetUrl}
Destino en Google Sheets: ${fileUrl}
Moneda del presupuesto: ${currency}

Cuando diga «en Drive», «en la hoja» o «en el documento» sobre este gasto, usá el destino de Google Sheets indicado arriba.

1. Consultá el importe pagado acumulado de cada partida en el presupuesto de House Planner. Usá ese total una sola vez. Las cotizaciones, facturas y montos pendientes no sustituyen el gasto real.
2. En Google Sheets, verificá la pestaña y las columnas «Partida», «Objetivo», «Cotización» y «Gasto» (puede llamarse «Gasto real»). Emparejá por identificador cuando esté disponible, o por nombre y capítulo. Si una fila es ambigua o no tiene un gasto verificable, dejala como está y señalala al terminar.
3. Escribí únicamente las celdas de «Gasto» que cambien. Usá valores numéricos en ${currency}. Conservá «Objetivo», «Cotización», identificadores, fórmulas y el resto de la hoja. Si una celda de «Gasto» contiene una fórmula, reportala para revisión antes de reemplazarla.
4. Releé las celdas modificadas y reportá qué partidas actualizaste, los rangos y cuáles quedaron pendientes. Si te falta acceso a House Planner o permiso para editar la hoja, indicá qué acceso necesitás.`;

  return `Update only the “Gasto” column in this Google Sheets budget with the actual spending recorded in House Planner.

Source of actual spending in House Planner: ${budgetUrl}
Destination in Google Sheets: ${fileUrl}
Budget currency: ${currency}

When I say “in Drive,” “in the sheet,” or “in the document” about this spending, use the Google Sheets destination above.

1. Read the accumulated paid amount for each item in the House Planner budget. Use that total once. Quotes, invoices, and unpaid amounts do not substitute for actual spending.
2. In Google Sheets, verify the tab and the “Partida,” “Objetivo,” “Cotización,” and “Gasto” (possibly “Gasto real”) columns. Match by ID when available, or by name and chapter. Leave ambiguous rows and unverifiable amounts intact and list them when you finish.
3. Write only changed cells in the spending column, as numbers in ${currency}. Preserve “Objetivo,” “Cotización,” existing IDs, formulas, and the rest of the sheet. Flag any formula in a spending cell for review before replacing it.
4. Read the edited cells back and report the items, ranges, and any unresolved matches. If House Planner or spreadsheet editing access is missing, tell me which access you need.`;
}
