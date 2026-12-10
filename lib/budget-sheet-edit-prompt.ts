import type { ProjectCurrency } from "./currency";

export function budgetSheetEditPrompt(fileUrl: string, currency: ProjectCurrency, language: "en" | "es"): string {
  if (language === "es") return `Ayudame a actualizar el presupuesto de House Planner directamente en Google Sheets.

Hoja del proyecto: ${fileUrl}
Moneda del presupuesto: ${currency}

Cuando diga «en Drive», «en la hoja» o «en el documento» sobre este presupuesto, editá esta misma hoja. Si te doy una cotización, factura u otro archivo como respaldo, usalo como fuente para el cambio solicitado.

1. Abrí la hoja con el acceso de edición disponible. Antes de escribir, verificá el archivo, la pestaña, los encabezados y las filas afectadas. Si falta acceso de edición, decime qué permiso falta.
2. Aplicá únicamente los cambios que te pida. Buscá la partida por nombre y usá el capítulo u otros datos para distinguir coincidencias. Si quedan varias filas posibles, consultame antes de escribir.
3. Conservá los identificadores existentes y respetá la estructura y las fórmulas que queden fuera del cambio solicitado. Si renombrás una partida, editá su fila y anotá el nombre anterior y el nuevo para conservar sus vínculos en House Planner.
4. En cada partida nueva, completá «Partida» y marcá «Fuera de objetivo» con «Sí» o «No». Usá valores numéricos en ${currency} para los importes que te indique. Mantené los pagos y el inventario en House Planner.
5. Releé las celdas modificadas y confirmame qué cambió, indicando pestaña y rango. Para publicar esos cambios en House Planner, yo ejecuto «Analizar con IA», reviso las coincidencias y pulso «Confirmar y aplicar presupuesto».

Cambios solicitados:
[Escribí aquí qué querés agregar, cambiar o corregir. Esperá ese pedido antes de editar.]`;

  return `Help me update the House Planner budget directly in Google Sheets.

Project spreadsheet: ${fileUrl}
Budget currency: ${currency}

When I say “in Drive,” “in the sheet,” or “in the document” about this budget, edit this same spreadsheet. Use any quote, invoice, or other file I provide as a source for the requested change.

1. Open the spreadsheet using the available editing access. Verify the file, tab, column headers, and affected rows before writing. If editing access is missing, tell me which permission is needed.
2. Apply only the changes I request. Find the item by name and use its chapter or other details to distinguish matches. Ask me before editing if more than one row could be the right one.
3. Preserve existing identifiers and keep the structure and formulas outside the requested change intact. When renaming an item, edit its existing row and report the old and new names so I can preserve its links in House Planner.
4. For every new item, fill in “Partida” and “Fuera de objetivo,” using “Sí” or “No” as appropriate. Enter amounts I specify as numbers in ${currency}. Keep payments and inventory in House Planner.
5. Read the changed cells back and confirm what changed, including the tab and range. I publish changes in House Planner by running “Analyze with AI,” reviewing the matches, then choosing “Confirm and apply budget.”

Requested changes:
[Write what you want to add, change, or correct here. Wait for that request before editing.]`;
}
