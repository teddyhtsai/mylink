'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { isValidTaxId, isMobileBarcode, isNpoban, normaliseInvoice } = require('../validation');

test('統一編號 checksum', () => {
  for (const valid of ['28080623', '04595257', '12345675']) {
    assert.equal(isValidTaxId(valid), true, valid);
  }
  for (const invalid of ['12345678', '0000000', '1234567a', '', null]) {
    assert.equal(isValidTaxId(invalid), false, String(invalid));
  }
});

test('手機條碼 format', () => {
  assert.equal(isMobileBarcode('/ABC+123'), true);
  assert.equal(isMobileBarcode('/AB.C-12'), true);
  assert.equal(isMobileBarcode('ABC+1234'), false); // missing leading slash
  assert.equal(isMobileBarcode('/ABC+12'), false); // too short
  assert.equal(isMobileBarcode('/abc+123'), false); // lower case is not accepted raw
});

test('捐贈碼 format', () => {
  assert.equal(isNpoban('001'), true);
  assert.equal(isNpoban('25885'), true);
  assert.equal(isNpoban('12'), false);
  assert.equal(isNpoban('12345678'), false);
});

test('normaliseInvoice upper-cases and trims the carrier', () => {
  const result = normaliseInvoice({ type: 'mobile', carrier_id: ' /abc+123 ' });
  assert.deepEqual(result, { ok: true, value: { type: 'mobile', carrier_id: '/ABC+123' } });
});

test('normaliseInvoice reports the offending field', () => {
  assert.deepEqual(normaliseInvoice({ type: 'company', tax_id: '12345678', title: 'x' }).field, 'invoice.tax_id');
  assert.deepEqual(normaliseInvoice({ type: 'company', tax_id: '28080623' }).field, 'invoice.title');
  assert.deepEqual(normaliseInvoice({ type: 'donate', npoban: '1' }).field, 'invoice.npoban');
  assert.deepEqual(normaliseInvoice({ type: 'nope' }).field, 'invoice.type');
});

test('member carrier needs nothing extra', () => {
  assert.deepEqual(normaliseInvoice({}), { ok: true, value: { type: 'member' } });
});
