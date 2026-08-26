'use strict';

/**
 * File-backed order store: one JSON document per order under DATA_DIR/orders.
 *
 * Deliberately dependency-free — a course page sells tens of seats, not
 * thousands. Swap this module for a real database if that ever changes; the
 * rest of the server only uses create/get/update/list.
 */

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

const ID_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // no 0/O/1/I

function randomSuffix(length = 5) {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) out += ID_ALPHABET[bytes[i] % ID_ALPHABET.length];
  return out;
}

/** Order id doubles as the invoice OrderId, e.g. CL20260826-7KQ2M. */
function newOrderId(now = new Date()) {
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `CL${yyyy}${mm}${dd}-${randomSuffix()}`;
}

class OrderStore {
  constructor(dataDir) {
    this.dir = path.join(dataDir, 'orders');
  }

  async init() {
    await fs.mkdir(this.dir, { recursive: true });
  }

  #pathFor(orderId) {
    if (!/^[A-Z0-9-]{6,32}$/.test(String(orderId))) return null;
    return path.join(this.dir, `${orderId}.json`);
  }

  async #write(order) {
    const target = this.#pathFor(order.id);
    const tmp = `${target}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(order, null, 2), 'utf8');
    await fs.rename(tmp, target); // atomic within the same directory
    return order;
  }

  async create(draft, { now = new Date() } = {}) {
    await this.init();
    const order = {
      id: newOrderId(now),
      // Lets the buyer re-open their own order without exposing the others.
      access_token: crypto.randomBytes(16).toString('hex'),
      status: 'pending_payment',
      created_at: now.toISOString(),
      updated_at: now.toISOString(),
      invoice_result: null,
      ...draft,
    };
    return this.#write(order);
  }

  async get(orderId) {
    const target = this.#pathFor(orderId);
    if (!target) return null;
    try {
      return JSON.parse(await fs.readFile(target, 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  }

  async update(orderId, patch, { now = new Date() } = {}) {
    const existing = await this.get(orderId);
    if (!existing) return null;
    return this.#write({ ...existing, ...patch, updated_at: now.toISOString() });
  }

  async list() {
    await this.init();
    const files = (await fs.readdir(this.dir)).filter((name) => name.endsWith('.json'));
    const orders = await Promise.all(
      files.map((name) => this.get(path.basename(name, '.json'))),
    );
    return orders.filter(Boolean).sort((a, b) => b.created_at.localeCompare(a.created_at));
  }
}

module.exports = { OrderStore, newOrderId };
