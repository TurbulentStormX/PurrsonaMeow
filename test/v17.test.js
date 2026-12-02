import test from 'node:test';
import assert from 'node:assert/strict';
import { build, TOMORROW, SAT } from './helpers.js';
import { createHitpay } from '../lib/hitpay.js';

const envs = [];
const world = async (opts = {}) => { const e = await build(opts); envs.push(e); return e; };
test.after(() => envs.forEach(e => e.close()));
const get = async (e, code) => (await e.store.loadAll()).reservations.find(r => r.code === code);
const getOrder = async (e, code) => (await e.store.loadAll()).orders.find(o => o.code === code);
const resched = (e, code, date, time, token) => e.act('rescheduleReservation', { code, date, time }, token);

test('reschedule: a guest moves a confirmed booking at least a day ahead; the old time is kept in its history', async () => {
  const e = await world();
  const { cat, dog } = e.tokens;
  const b = (await e.book(cat, { time: '14:00' })).data.reservation;
  assert.match((await resched(e, b.code, TOMORROW, '16:00', dog)).data.error, /not yours/);
  assert.match((await resched(e, b.code, TOMORROW, '14:00', cat)).data.error, /already have/);
  assert.match((await resched(e, b.code, '2030-03-04', '15:00', cat)).data.error, /24 hours/);
  const done = await resched(e, b.code, TOMORROW, '16:00', cat);
  assert.equal(done.data.ok, true, JSON.stringify(done.data));
  const r = await get(e, b.code);
  assert.deepEqual([r.date, r.time, r.endTime, r.rescheduleCount, r.status], [TOMORROW, '16:00', '17:00', 1, 'Assigned']);
  assert.equal(r.rescheduledFrom[0].time, '14:00');
  assert.equal(r.amount, b.amount, 'same price');
  assert.ok(new Date(r.payBy) > new Date(b.createdAt));
});

test('reschedule: only twice, only a day ahead, and the old room slot is released', async () => {
  const e = await world();
  const { cat, dog } = e.tokens;
  const b = (await e.book(cat, { time: '14:00', guests: 2 })).data.reservation;
  assert.equal((await resched(e, b.code, TOMORROW, '15:00', cat)).data.ok, true);
  const other = await e.book(dog, { time: '10:00', roomId: 'P1', cats: ['c2'], guests: 1 });          // the 14:00 slot was freed
  assert.equal(other.data.ok, true, JSON.stringify(other.data));
  assert.equal((await resched(e, b.code, TOMORROW, '17:00', cat)).data.ok, true);
  assert.match((await resched(e, b.code, TOMORROW, '18:00', cat)).data.error, /already been moved 2 times/);
  const c = (await e.book(dog, { time: '16:00', cats: ['c4'], roomId: 'P2' })).data.reservation;
  e.clock.now = new Date(TOMORROW + 'T04:00:00').getTime();                            // 12 hours before 16:00
  assert.match((await resched(e, c.code, TOMORROW, '17:00', dog)).data.error, /24 hours/);
});

test('reschedule: cancelled bookings cannot be moved, and a day with a higher hourly rate is refused', async () => {
  const e = await world();
  const { cat } = e.tokens;
  const b = (await e.book(cat, { time: '14:00' })).data.reservation;
  const bad = await resched(e, b.code, SAT, '14:00', cat);
  assert.equal(bad.data.ok, false);
  assert.match(bad.data.error, /costs|rate/);
  await e.act('cancelReservation', { code: b.code }, cat);
  assert.match((await resched(e, b.code, TOMORROW, '16:00', cat)).data.error, /confirmed/);
});

test('orders: unpaid at first; the handler cannot serve until it is paid; the guest can pay or cancel (practice payment)', async () => {
  const e = await world();
  const { cat, dog, aisha } = e.tokens;
  const b = (await e.book(cat, { time: '14:00' })).data.reservation;
  const o = (await e.act('placeOrder', { reservationCode: b.code, lines: [{ id: 'd1', qty: 1 }] }, cat)).data.order;
  assert.equal(o.paid, false);
  assert.match((await e.act('markOrderServed', { code: o.code }, aisha)).data.error, /not been paid/);
  assert.match((await e.act('payOrder', { code: o.code, method: 'Card' }, dog)).data.error, /not yours/);
  assert.equal((await e.act('payOrder', { code: o.code, method: 'Card' }, cat)).data.order.paid, true);
  assert.match((await e.act('payOrder', { code: o.code, method: 'Card' }, cat)).data.error, /already paid/);
  assert.match((await e.act('cancelOrder', { code: o.code }, cat)).data.error, /already paid/);
  assert.equal((await e.act('markOrderServed', { code: o.code }, aisha)).data.order.status, 'Served');
  const o2 = (await e.act('placeOrder', { reservationCode: b.code, lines: [{ id: 'd1', qty: 2 }] }, cat)).data.order;
  assert.equal((await e.act('cancelOrder', { code: o2.code }, cat)).data.order.status, 'Cancelled');
  assert.match((await e.act('payOrder', { code: o2.code, method: 'Card' }, cat)).data.error, /cannot be paid/);
});

test('orders: an unpaid order is cancelled after 30 minutes, and cancelling the booking cancels its open orders (a paid one is marked for refund)', async () => {
  const e = await world();
  const { cat } = e.tokens;
  const b = (await e.book(cat, { time: '14:00' })).data.reservation;
  const o1 = (await e.act('placeOrder', { reservationCode: b.code, lines: [{ id: 'd1', qty: 1 }] }, cat)).data.order;
  const o2 = (await e.act('placeOrder', { reservationCode: b.code, lines: [{ id: 's1', qty: 1 }] }, cat)).data.order;
  await e.act('payOrder', { code: o2.code, method: 'Card' }, cat);
  e.clock.now += 40 * 60000;
  await e.call('GET', '/api/data', undefined, cat);                                    // the sweep runs when data is read
  const a1 = await getOrder(e, o1.code), a2 = await getOrder(e, o2.code);
  assert.deepEqual([a1.status, a1.cancelReason], ['Cancelled', 'Not paid in time']);
  assert.equal(a2.status, 'Ordered', 'a paid order stays');
  await e.act('cancelReservation', { code: b.code }, cat);
  const c2 = await getOrder(e, o2.code);
  assert.deepEqual([c2.status, c2.refund], ['Cancelled', c2.total]);
});

// ---- real PayNow for an order ----
function fakeHitpay() {
  const calls = [], paidIds = new Set();
  let n = 0;
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init.method, body: init.body ? Object.fromEntries(new URLSearchParams(init.body)) : null });
    if (init.method === 'POST') { n++; return { ok: true, status: 200, json: async () => ({ id: 'req-' + n, url: 'https://securecheckout.sandbox.hit-pay.com/pay/req-' + n, status: 'pending' }) }; }
    const id = url.split('/').pop();
    const amount = calls.filter(c => c.method === 'POST')[Number(id.split('-')[1]) - 1].body.amount;
    return { ok: true, status: 200, json: async () => paidIds.has(id) ? { id, status: 'completed', amount, payments: [{ id: 'pay-' + id, status: 'succeeded', amount }] } : { id, status: 'pending', amount, payments: [] } };
  };
  const hitpay = createHitpay({ HITPAY_API_KEY: 'k', HITPAY_SALT: 's', HITPAY_BASE_URL: 'https://api.sandbox.hit-pay.com/v1' }, () => {}, fetchImpl);
  return { hitpay, calls, paidIds };
}
const webhook = (e, hit, fields) => fetch(e.base + '/api/pay/webhook', {
  method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ ...fields, hmac: hit.hitpay.sign(fields) }).toString()
}).then(r => r.status);

test('HitPay on: an order is paid through PayNow (practice button refused, signed webhook or the status check marks it paid, wrong amount refused)', async () => {
  const hit = fakeHitpay(), e = await world({ hitpay: hit.hitpay });
  const { cat, dog } = e.tokens;
  const b = (await e.book(cat, { time: '14:00' })).data.reservation;
  const o = (await e.act('placeOrder', { reservationCode: b.code, lines: [{ id: 'd1', qty: 2 }, { id: 's1', qty: 1 }] }, cat)).data.order;
  assert.equal((await e.act('payOrder', { code: o.code, method: 'Card' }, cat)).status, 400, 'no free payment');
  assert.match((await e.call('POST', '/api/pay/start', { code: o.code, kind: 'order' }, dog)).data.error, /not yours/);
  const start = await e.call('POST', '/api/pay/start', { code: o.code, kind: 'order' }, cat);
  assert.equal(start.data.ok, true, JSON.stringify(start.data));
  const asked = hit.calls[0].body;
  assert.deepEqual([asked.amount, asked.reference_number], [o.total.toFixed(2), o.code + ':order']);
  assert.match(asked.redirect_url, /pay\.html\?order=OR-/);
  assert.equal((await getOrder(e, o.code)).payRequest.id, 'req-1');

  const fields = { payment_id: 'zz991100', payment_request_id: 'req-1', amount: '5.00', currency: 'SGD', status: 'completed', reference_number: o.code + ':order' };
  assert.equal(await webhook(e, hit, fields), 200);
  assert.equal((await getOrder(e, o.code)).paid, false, 'wrong amount');
  assert.ok(e.logs.some(l => /does not match the order.*manual refund/.test(l)));

  assert.equal((await e.call('GET', '/api/pay/status?code=' + o.code + '&kind=order', undefined, dog)).status, 404);
  assert.equal((await e.call('GET', '/api/pay/status?code=' + o.code + '&kind=order', undefined, cat)).data.paid, false);
  hit.paidIds.add('req-1');
  assert.equal((await e.call('GET', '/api/pay/status?code=' + o.code + '&kind=order', undefined, cat)).data.paid, true);
  const paid = await getOrder(e, o.code);
  assert.deepEqual([paid.paid, paid.payment.method, paid.payment.amount], [true, 'PayNow', o.total]);
  assert.equal(await webhook(e, hit, { ...fields, amount: o.total.toFixed(2) }), 200, 'a repeat is harmless');
});

test('the shared rules and the data model know the new fields', async () => {
  const e = await world();
  const { cat } = e.tokens;
  const b = (await e.book(cat, { time: '14:00' })).data.reservation;
  await resched(e, b.code, TOMORROW, '16:00', cat);
  const r = await get(e, b.code);
  assert.equal(r.rescheduleCount, 1);
  const o = (await e.act('placeOrder', { reservationCode: b.code, lines: [{ id: 'd1', qty: 1 }] }, cat)).data.order;
  await e.act('payOrder', { code: o.code, method: 'PayNow' }, cat);
  const saved = await getOrder(e, o.code);
  assert.deepEqual([saved.paid, saved.payment.method], [true, 'PayNow']);
});
