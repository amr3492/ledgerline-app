// Default chart of accounts for a small Egyptian retailer. Amounts everywhere are integer piastres.
export const DEFAULT_COA = [
  ['1000', 'Cash on hand', 'asset', 'النقدية بالخزينة'],
  ['1010', 'Bank', 'asset', 'البنك'],
  ['1020', 'Card and wallet receipts clearing', 'asset', 'مقبوضات البطاقات والمحافظ (تحت التسوية)'],
  ['1100', 'Accounts receivable', 'asset', 'العملاء (مدينون)'],
  ['1200', 'Inventory', 'asset', 'المخزون'],
  ['1300', 'VAT input (recoverable)', 'asset', 'ضريبة القيمة المضافة على المشتريات'],
  ['2000', 'Accounts payable', 'liability', 'الموردون (دائنون)'],
  ['2050', 'Goods received not invoiced', 'liability', 'بضاعة مستلمة لم تُفوتر'],
  ['2100', 'VAT output (payable)', 'liability', 'ضريبة القيمة المضافة على المبيعات'],
  ['2200', 'Salaries payable', 'liability', 'مرتبات مستحقة'],
  ['2210', 'Social insurance payable', 'liability', 'تأمينات اجتماعية مستحقة'],
  ['2220', 'Income tax withheld payable', 'liability', 'ضريبة دخل محجوزة'],
  ['3000', "Owner's equity", 'equity', 'رأس مال المالك'],
  ['3100', 'Retained earnings', 'equity', 'أرباح مرحّلة'],
  ['4000', 'Sales revenue', 'revenue', 'إيرادات المبيعات'],
  ['4100', 'Sales returns and discounts', 'revenue', 'مرتجعات وخصومات المبيعات'],
  ['5000', 'Cost of goods sold', 'expense', 'تكلفة البضاعة المباعة'],
  ['5100', 'Salaries expense', 'expense', 'مصروف المرتبات'],
  ['5110', 'Employer social insurance expense', 'expense', 'تأمينات صاحب العمل'],
  ['5900', 'Cash over/short', 'expense', 'عجز وزيادة الخزينة'],
];

export async function seedCoa(db, list = DEFAULT_COA) {
  for (const a of list) {
    await db.run(`INSERT INTO accounts (code,name,type,name_ar) VALUES (?,?,?,?)
      ON CONFLICT(code) DO UPDATE SET name_ar = COALESCE(accounts.name_ar, excluded.name_ar)`, [a[0], a[1], a[2], a[3] ?? null]);
  }
}
