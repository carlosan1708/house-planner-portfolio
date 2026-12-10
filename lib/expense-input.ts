export function normalizeCrcAmountInput(value: string) {
  const amount = value.replace(/CRC|₡|\s/gi, "");
  if (/^\d*(?:[.,]\d{0,2})?$/.test(amount)) return amount.replace(",", ".");
  // A separator followed by three digits is grouping. A different trailing
  // separator can introduce one or two decimal digits in either locale.
  const grouped = amount.match(/^(\d{1,3}([.,])\d{3}(?:\2\d{3})*)(?:([.,])(\d{1,2}))?$/);
  if (!grouped) return "";
  const [, integer, groupSeparator, decimalSeparator, fraction] = grouped;
  if (groupSeparator === decimalSeparator) return "";
  const whole = integer.replace(/[.,]/g, "");
  return fraction ? `${whole}.${fraction}` : whole;
}
