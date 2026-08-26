'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { AmegoClient, sign, splitTaxInclusive, buildInvoicePayload } = require('../amego');

const baseOrder = {
  id: 'CL20260826-7KQ2M',
  buyer: { name: '王小明', email: 'ming@example.com', phone: '0912345678' },
  items: [{ description: 'Claude 實戰單日課程報名費', quantity: 2, unit_price: 3600 }],
};

test('sign is md5(data + time + app_key)', () => {
  const data = JSON.stringify({ OrderId: 'A1' });
  const expected = crypto.createHash('md5').update(`${data}1700000000key`, 'utf8').digest('hex');
  assert.equal(sign(data, 1700000000, 'key'), expected);
});

test('tax split keeps sales + tax equal to the tax-inclusive total', () => {
  for (const total of [1, 99, 100, 3600, 7200, 12345]) {
    const { salesAmount, taxAmount, totalAmount } = splitTaxInclusive(total);
    assert.equal(totalAmount, total);
    assert.equal(salesAmount + taxAmount, total);
    assert.equal(taxAmount, Math.round(total - total / 1.05));
  }
});

test('tax split rejects non-positive totals', () => {
  assert.throws(() => splitTaxInclusive(0), RangeError);
  assert.throws(() => splitTaxInclusive(-100), RangeError);
});

test('B2C payload with a mobile barcode carrier', () => {
  const payload = buildInvoicePayload({
    ...baseOrder,
    invoice: { type: 'mobile', carrier_id: '/ABC+123' },
  });
  assert.equal(payload.OrderId, baseOrder.id);
  assert.equal(payload.BuyerIdentifier, '0000000000');
  assert.equal(payload.CarrierType, '3J0002');
  assert.equal(payload.CarrierId1, '/ABC+123');
  assert.equal(payload.CarrierId2, payload.CarrierId1);
  assert.equal(payload.PrintMark, 'N');
  assert.equal(payload.NPOBAN, '');
  assert.equal(payload.TotalAmount, 7200);
  assert.equal(payload.SalesAmount + payload.TaxAmount, 7200);
  assert.equal(payload.ProductItem[0].Amount, 7200);
});

test('B2B payload carries the tax id, the title and PrintMark=Y', () => {
  const payload = buildInvoicePayload({
    ...baseOrder,
    invoice: { type: 'company', tax_id: '28080623', title: '光貿科技股份有限公司' },
  });
  assert.equal(payload.BuyerIdentifier, '28080623');
  assert.equal(payload.BuyerName, '光貿科技股份有限公司');
  assert.equal(payload.PrintMark, 'Y');
  assert.equal(payload.CarrierType, '');
  assert.equal(payload.NPOBAN, '');
});

test('donation payload carries NPOBAN and no carrier', () => {
  const payload = buildInvoicePayload({ ...baseOrder, invoice: { type: 'donate', npoban: '25885' } });
  assert.equal(payload.NPOBAN, '25885');
  assert.equal(payload.CarrierType, '');
  assert.equal(payload.BuyerIdentifier, '0000000000');
});

test('issueInvoice posts signed form fields and normalises the reply', async () => {
  const seen = {};
  const client = new AmegoClient({
    apiBase: 'https://invoice-api.amego.tw/',
    sellerId: '12345678',
    appKey: 'app-key',
    fetchImpl: async (url, init) => {
      seen.url = url;
      seen.body = new URLSearchParams(init.body);
      seen.contentType = init.headers['Content-Type'];
      return new Response(
        JSON.stringify({ code: 0, msg: 'success', invoice_number: 'AB12345678', random_number: '4321' }),
        { status: 200 },
      );
    },
  });

  const result = await client.issueInvoice(
    { ...baseOrder, invoice: { type: 'member' } },
    { now: 1_700_000_000_000 },
  );

  assert.equal(seen.url, 'https://invoice-api.amego.tw/json/f0401');
  assert.equal(seen.contentType, 'application/x-www-form-urlencoded');
  assert.equal(seen.body.get('invoice'), '12345678');
  assert.equal(seen.body.get('time'), '1700000000');
  assert.equal(seen.body.get('sign'), sign(seen.body.get('data'), 1700000000, 'app-key'));
  assert.equal(JSON.parse(seen.body.get('data')).OrderId, baseOrder.id);
  assert.equal(result.invoice_number, 'AB12345678');
  assert.equal(result.random_number, '4321');
  assert.equal(result.total_amount, 7200);
});

test('a non-zero Amego code becomes an AmegoError carrying the code', async () => {
  const client = new AmegoClient({
    sellerId: '12345678',
    appKey: 'app-key',
    fetchImpl: async () => new Response(JSON.stringify({ code: 100, msg: '簽章錯誤' }), { status: 200 }),
  });

  await assert.rejects(
    () => client.issueInvoice({ ...baseOrder, invoice: { type: 'member' } }),
    (error) => error.name === 'AmegoError' && error.code === 100 && /簽章錯誤/.test(error.message),
  );
});

test('voidInvoice targets f0501', async () => {
  let path;
  let payload;
  const client = new AmegoClient({
    sellerId: '12345678',
    appKey: 'app-key',
    fetchImpl: async (url, init) => {
      path = url;
      payload = JSON.parse(new URLSearchParams(init.body).get('data'));
      return new Response(JSON.stringify({ code: 0, msg: 'success' }), { status: 200 });
    },
  });

  await client.voidInvoice({ invoiceNumber: 'AB12345678', invoiceDate: '20260826', reason: '重複下單' });
  assert.match(path, /\/json\/f0501$/);
  assert.deepEqual(payload, {
    CancelInvoiceNumber: 'AB12345678',
    InvoiceDate: '20260826',
    CancelReason: '重複下單',
  });
});
