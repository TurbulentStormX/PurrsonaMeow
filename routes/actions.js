
import express from 'express';

// Every action the website can ask for. For each one: who may ask, and how the logged-in person
// (never the web page) fills in who they are. The rules themselves are in public/bookings.js.
const guestInfo = u => ({ name: u.name, email: u.email, phone: u.phone || '' });

const ACTIONS = {
  createReservation:            { roles: ['guest'],            args: (u, a) => [guestInfo(u), a.f] },
  cancelReservation:            { roles: ['guest', 'admin'],   args: (u, a) => u.role === 'admin' ? [a.code, 'admin'] : [a.code, 'guest', u.email] },
  payReservation:               { roles: ['guest'],            args: (u, a) => [a.code, a.method, u.email] },
  payCancellationFee:           { roles: ['guest'],            args: (u, a) => [a.code, a.method, u.email] },
  setCatStatus:                 { roles: ['handler'],          args: (u, a) => [a.catId, a.active, a.note, u.username] },
  editReservation:              { roles: ['admin'],            args: (u, a) => [a.code, a.changes] },
  addLeave:                     { roles: ['admin', 'handler'], args: (u, a) => [u.role === 'handler' ? u.username : a.username, a.start, a.end, a.reason, a.note] },
  removeLeave:                  { roles: ['admin'],            args: (u, a) => [a.id] },
  replaceCatInUpcomingBookings: { roles: ['admin'],            args: (u, a) => [a.catId] },
  addReview:                    { roles: ['guest'],            args: (u, a) => [a.code, u.email, a.data] },
  concludeReservation:           { roles: ['handler'],          args: (u, a) => [a.code, u.username, a.checkedIn] },
  placeOrder:                   { roles: ['guest'],            args: (u, a) => [guestInfo(u), a.reservationCode, a.lines] },
  markOrderServed:              { roles: ['handler', 'admin'], args: (u, a) => [a.code, { role: u.role, name: u.name }] },
  rescheduleReservation:        { roles: ['guest'],            args: (u, a) => [a.code, u.email, a.date, a.time] },
  payOrder:                     { roles: ['guest'],            args: (u, a) => [a.code, a.method, u.email] },
  cancelOrder:                  { roles: ['guest'],            args: (u, a) => [a.code, u.email] },
  subscribe:                    { roles: ['guest'],            args: (u, a) => [guestInfo(u), a.tierId] },
  cancelSubscription:           { roles: ['guest'],            args: u => [u.email] },
  submitFeedback:               { roles: null,                 args: (u, a) => [a.f] },
  clearPracticeData:            { roles: ['admin'],            args: () => [] }
};

export default function actionRoutes(app, ctx) {
  const { store, engine, mutex, User, optionalAuth, feedbackLimiter } = ctx;

  app.post('/api/action/:name', express.json({ limit: '100kb' }), optionalAuth, async (req, res) => {
    const action = Object.prototype.hasOwnProperty.call(ACTIONS, req.params.name)
      ? ACTIONS[req.params.name]
      : null;

    if (!action) {
      return res.status(404).json({ ok: false, error: 'Unknown action.' });
    }

    const user = req.user;

    if (action.roles) {
      if (!user) {
        return res.status(401).json({ ok: false, error: 'Please log in.' });
      }

      if (!action.roles.includes(user.role)) {
        return res.status(403).json({ ok: false, error: 'This is not available for your account.' });
      }
    }

    // With real payment switched on, the practice "pay" buttons must not mark a booking as paid for free
    if (ctx.hitpay && ctx.hitpay.enabled && (req.params.name === 'payReservation' || req.params.name === 'payCancellationFee' || req.params.name === 'payOrder')) {
      return res.status(400).json({ ok: false, error: 'Please pay online with PayNow.' });
    }

    if (req.params.name === 'submitFeedback') {
      const wait = feedbackLimiter.wait(req.ip);

      if (wait) {
        return res.status(429).json({
          ok: false,
          error: 'You have sent a lot of messages. Please try again later.'
        });
      }

      feedbackLimiter.fail(req.ip);
    }

    try {
      // One change at a time: load, run the rule, save what it changed.
      const result = await mutex.run(async () => {
        const snapshot = await store.loadAll();

        const staff = (await User.find({ role: 'handler' })).map(h => ({
          username: h.username,
          name: h.name,
          role: 'handler',
          contact: h.contact || ''
        }));

        const out = engine.call(
          snapshot,
          staff,
          req.params.name,
          action.args(user || {}, req.body || {})
        );

        await store.apply(out.changes);

        return out.result;
      });

      if (result && result.ok && result.reservation && ctx.mailer) {

        // Booking confirmation email to customer
        if (req.params.name === 'createReservation') {
          await ctx.mailer.bookingConfirmed(result.reservation);

          // Notify only the handler assigned to this reservation
          try {
            const assignedHandler = result.reservation.handlerUsername
              ? await User.findOne({
                  username: result.reservation.handlerUsername,
                  role: 'handler'
                }).select('name email')
              : null;

            if (
              assignedHandler?.email &&
              typeof ctx.mailer.staffNewReservation === 'function'
            ) {
              await ctx.mailer.staffNewReservation(
                result.reservation,
                assignedHandler.email,
                assignedHandler.name
              );
            } else {
              ctx.log?.('[email] Assigned handler email not found; staff notification skipped.');
            }
          } catch (error) {
            ctx.log?.('[email error] Staff notification failed: ' + error.message);
          }
        }

        // Payment receipt email, including food orders for this reservation
        if (req.params.name === 'payReservation') {
          const snapshot = await store.loadAll();

          const relatedOrders = (snapshot.orders || []).filter(
            order => order.reservation === result.reservation.code
          );

          await ctx.mailer.paymentReceived(
            result.reservation,
            relatedOrders
          );
        }

        // Reschedule email
        if (req.params.name === 'rescheduleReservation') {
          await ctx.mailer.bookingRescheduled(result.reservation, result.before);
        }

        // Booking cancellation email
        if (req.params.name === 'cancelReservation') {
          await ctx.mailer.bookingCancelled(result.reservation, {
            refund: result.refund,
            percent: result.percent,
            fee: result.fee,
            reason: result.reservation.cancelReason ||
              (result.reservation.cancelledBy === 'admin'
                ? 'Cancelled by café'
                : 'Cancelled by customer')
          });
        }
      }

      res.json(result);

    } catch (err) {
      ctx.log('[action error] ' + req.params.name + ': ' + err.message);
      res.status(400).json({
        ok: false,
        error: 'That request was not understood.'
      });
    }
  });
}
