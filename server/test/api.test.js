'use strict';

/** End-to-end test of the checkout API in dry-run mode (no Amego account). */

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'course-api-'));
process.env.DATA_DIR = dataDir;
process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.AMEGO_ENABLED = '0';
process.env.SERVE_STATIC = '0';
process.env.PAYMENT_BANK_NAME = '國泰世華';
process.env.PAYMENT_BANK_ACCOUNT = '000-000-000000';

const { createApp } = require('../index');

const server = http.createServer(createApp());
let base;

test.before(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(() => {
  server.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const admin = { Authorization: 'Bearer test-admin-token' };

function post(pathname, body, headers = {}) {
  return fetch(`${base}${pathname}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body ?? {}),
  });
}

const validOrder = {
  course_id: 'claude-oneday',
  quantity: 2,
  buyer: { name: '王小明', email: 'ming@example.com', phone: '0912345678' },
  invoice: { type: 'mobile', carrier_id: '/ABC+123' },
};

test('GET /api/courses exposes the price', async () => {
  const res = await fetch(`${base}/api/courses`);
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.courses[0].id, 'claude-oneday');
  assert.equal(body.courses[0].price, 3600);
});

test('the full happy path: order → payment info → invoice', async () => {
  const created = await post('/api/orders', validOrder);
  const { order, access_token: token, payment } = await created.json();

  assert.equal(created.status, 201);
  assert.equal(order.status, 'pending_payment');
  assert.equal(order.total_amount, 7200, 'the server prices the order, not the browser');
  assert.equal(payment.reference, order.id);
  assert.equal(payment.bank_name, '國泰世華');
  assert.ok(token);

  const lookup = await fetch(`${base}/api/orders/${order.id}?token=${token}`);
  assert.equal((await lookup.json()).order.status, 'pending_payment');

  const paid = await post(`/api/orders/${order.id}/pay`, {}, admin);
  const paidBody = await paid.json();
  assert.equal(paid.status, 200);
  assert.equal(paidBody.order.status, 'completed');
  assert.match(paidBody.order.invoice.invoice_number, /^DRYRUN-/);

  // Issuing twice must not produce a second invoice for the same order.
  const again = await post(`/api/orders/${order.id}/pay`, {}, admin);
  assert.equal((await again.json()).already_issued, true);

  const voided = await post(`/api/orders/${order.id}/void`, { reason: '重複下單' }, admin);
  const voidedBody = await voided.json();
  assert.equal(voidedBody.order.status, 'cancelled');
  assert.equal(voidedBody.order.invoice.status, 'void');
});

test('a client-supplied price is ignored', async () => {
  const res = await post('/api/orders', { ...validOrder, quantity: 1, total_amount: 1, unit_price: 1 });
  const { order } = await res.json();
  assert.equal(order.total_amount, 3600);
});

test('validation errors name the field', async () => {
  const cases = [
    [{ ...validOrder, course_id: 'nope' }, 'course_id'],
    [{ ...validOrder, quantity: 99 }, 'quantity'],
    [{ ...validOrder, buyer: { ...validOrder.buyer, name: '' } }, 'buyer.name'],
    [{ ...validOrder, buyer: { ...validOrder.buyer, email: 'not-an-email' } }, 'buyer.email'],
    [{ ...validOrder, invoice: { type: 'company', tax_id: '12345678', title: 'x' } }, 'invoice.tax_id'],
    [{ ...validOrder, invoice: { type: 'mobile', carrier_id: 'ABC' } }, 'invoice.carrier_id'],
  ];
  for (const [body, field] of cases) {
    const res = await post('/api/orders', body);
    assert.equal(res.status, 400, field);
    assert.equal((await res.json()).field, field);
  }
});

test('an order cannot be read without its token', async () => {
  const { order } = await (await post('/api/orders', validOrder)).json();
  assert.equal((await fetch(`${base}/api/orders/${order.id}`)).status, 403);
  assert.equal((await fetch(`${base}/api/orders/${order.id}?token=wrong`)).status, 403);
  assert.equal((await fetch(`${base}/api/orders/${order.id}`, { headers: admin })).status, 200);
});

test('admin routes reject a missing or wrong token', async () => {
  const { order } = await (await post('/api/orders', validOrder)).json();
  assert.equal((await post(`/api/orders/${order.id}/pay`)).status, 401);
  assert.equal(
    (await post(`/api/orders/${order.id}/pay`, {}, { Authorization: 'Bearer nope' })).status,
    401,
  );
  assert.equal((await fetch(`${base}/api/orders`)).status, 401);
});

test('unknown orders 404 and malformed JSON 400s', async () => {
  assert.equal((await fetch(`${base}/api/orders/CL20260101-AAAAA?token=x`)).status, 404);
  const res = await fetch(`${base}/api/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{not json',
  });
  assert.equal(res.status, 400);
});
