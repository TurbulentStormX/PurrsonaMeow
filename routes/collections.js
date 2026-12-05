
import express from 'express';
import { diffSnapshots } from '../lib/rules.js';

// The admin pages (Manage Cats, Rates, Rooms, Hours, ...) save a whole list at once.
// Every item is checked against the data model (models/index.js), fields we do not know are thrown away,
// and a few links between collections are protected (you cannot delete a room that has bookings).


const LIST_KEYS = [
  'rooms',
  'sessions',
  'rates',
  'holidays',
  'cats',
  'events',
  'menuItems',
  'faq',
  'feedbackMessages',
  'teamDepartments',
  'teamStaffProfiles',
  'termsSections',
  'cafeRules'
];


const HH_MM = /^\d{2}:\d{2}$/;

const active = r =>
  r.status === 'Requested' || r.status === 'Assigned';

function checkOpenHours(v) {
  if (!v || !Array.isArray(v.weekly) || v.weekly.length !== 7) {
    return 'Opening hours need all 7 days.';
  }

  for (const d of v.weekly) {
    if (
      typeof d.open !== 'boolean' ||
      !HH_MM.test(d.from || '') ||
      !HH_MM.test(d.to || '')
    ) {
      return 'Each day needs open/closed and opening and closing times.';
    }

    if (d.open && d.to <= d.from) {
      return 'A day must close after it opens.';
    }
  }

  const periods = v.closedPeriods;

  if (!Array.isArray(periods) || periods.length > 20) {
    return 'The closed periods are not valid.';
  }

  for (const p of periods) {
    if (
      typeof p.id !== 'string' ||
      typeof p.name !== 'string' ||
      !HH_MM.test(p.from || '') ||
      !HH_MM.test(p.to || '') ||
      p.to <= p.from
    ) {
      return 'A closed period must end after it starts.';
    }
  }

  return '';
}

const checkSettings = v =>
  (
    v &&
    typeof v.breakMinutes === 'number' &&
    v.breakMinutes >= 0 &&
    v.breakMinutes <= 240
  )
    ? ''
    : 'The break must be from 0 to 240 minutes.';


export default function collectionRoutes(app, ctx) {
  const { store, models, User, mutex, requireAuth } = ctx;

  app.put(
    '/api/collection/:key',
    express.json({ limit: '4mb' }),
    requireAuth('admin'),
    async (req, res) => {

      const key = req.params.key;
      const input = req.body ? req.body.value : undefined;

      const bad = (status, error) =>
        res.status(status).json({ ok: false, error });


      // ========================================
      // RECRUITMENT SETTINGS
      // ========================================

      if (key === 'teamRecruitmentSettings') {

        const email = input && typeof input.email === 'string'
          ? input.email.trim()
          : '';

        if (
          !email ||
          email.length > 200 ||
          !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
        ) {
          return bad(
            400,
            'Please enter a valid recruitment email address.'
          );
        }

        const clean = { email };

        try {

          await mutex.run(async () => {

            const before = await store.loadAll();

            await store.apply(
              diffSnapshots(before, {
                ...before,
                [key]: clean
              })
            );

          });

          return res.json({ ok: true });

        } catch (err) {

          ctx.log(
            '[collection error] ' + key + ': ' + err.message
          );

          return bad(
            400,
            'The recruitment email could not be saved.'
          );
        }
      }


      // ========================================
      // SINGLE DOCUMENTS
      // ========================================

      if (key === 'openHours' || key === 'settings') {

        const problem = key === 'openHours'
          ? checkOpenHours(input)
          : checkSettings(input);

        if (problem) {
          return bad(400, problem);
        }

        const clean = key === 'openHours'
          ? {
              weekly: input.weekly.map(d => ({
                open: d.open,
                from: d.from,
                to: d.to
              })),

              closedPeriods: input.closedPeriods.map(p => ({
                id: p.id,
                name: p.name.slice(0, 80),
                from: p.from,
                to: p.to
              }))
            }
          : {
              breakMinutes: input.breakMinutes
            };

        await mutex.run(async () => {

          const before = await store.loadAll();

          await store.apply(
            diffSnapshots(before, {
              ...before,
              [key]: clean
            })
          );

        });

        return res.json({ ok: true });
      }


      // ========================================
      // COLLECTION VALIDATION
      // ========================================

      if (!LIST_KEYS.includes(key)) {
        return bad(404, 'Unknown list.');
      }

      if (!Array.isArray(input) || input.length > 300) {
        return bad(
          400,
          'Please send a list of up to 300 items.'
        );
      }

      // Check every item against the data model.
      const Model = models.collections[key];
      const idField = 'id';
      const clean = [];
      const seen = new Set();

      for (const item of input) {

        if (
          !item ||
          typeof item !== 'object' ||
          Array.isArray(item)
        ) {
          return bad(400, 'Every item must be an object.');
        }

        const doc = new Model(item);
        const error = doc.validateSync();

        if (error) {
          return bad(
            400,
            Object.values(error.errors).map(e => e.message)[0]
          );
        }

        const plain = doc.toObject();

        delete plain._id;

        if (seen.has(plain[idField])) {
          return bad(400, 'Two items have the same id.');
        }

        seen.add(plain[idField]);
        clean.push(plain);
      }


      try {

        const out = await mutex.run(async () => {

          const snapshot = await store.loadAll();
          const old = snapshot[key] || [];

          const removed = old
            .map(d => d[idField])
            .filter(id => !seen.has(id));

          const reservations = snapshot.reservations || [];

          // The server runs on cafe time (see server.js).
          const today = new Date(ctx.clock())
            .toLocaleDateString('en-CA');


          // ========================================
          // ROOM RELATIONSHIPS
          // ========================================

          if (key === 'rooms') {

            const used = reservations.find(
              r =>
                r.status !== 'Cancelled' &&
                removed.includes(r.roomId)
            );

            if (used) {
              return {
                status: 409,
                error: 'A room that has bookings cannot be deleted. Switch it off (Active) instead.'
              };
            }

            const inSession = (snapshot.sessions || [])
              .find(s =>
                (s.rooms || []).some(id =>
                  removed.includes(id)
                )
              );

            if (inSession) {
              return {
                status: 409,
                error: 'A room used by "' + inSession.name + '" cannot be deleted. Remove it from that session first.'
              };
            }
          }


          // ========================================
          // SESSION RELATIONSHIPS
          // ========================================

          if (key === 'sessions') {

            const roomIds = new Set(
              (snapshot.rooms || []).map(r => r.id)
            );

            const missing = clean.find(s =>
              (s.rooms || []).some(id =>
                !roomIds.has(id)
              )
            );

            if (missing) {
              return {
                status: 400,
                error: '"' + missing.name + '" uses a room that does not exist.'
              };
            }

            if (
              reservations.find(r =>
                r.status !== 'Cancelled' &&
                removed.includes(r.sessionId)
              )
            ) {
              return {
                status: 409,
                error: 'A session that has bookings cannot be deleted. Switch it off (Active) instead.'
              };
            }
          }


          // ========================================
          // CAT RELATIONSHIPS
          // ========================================

          if (key === 'cats') {

            const handlers = new Set(
              (await User.find({ role: 'handler' }))
                .map(h => h.username)
            );

            const nobody = clean.find(
              c => !handlers.has(c.handler)
            );

            if (nobody) {
              return {
                status: 400,
                error: nobody.name + ' needs a handler who exists.'
              };
            }

            if (
              reservations.find(r =>
                active(r) &&
                r.date >= today &&
                (r.cats || []).some(id =>
                  removed.includes(id)
                )
              )
            ) {
              return {
                status: 409,
                error: 'A cat in a coming booking cannot be deleted. Switch it off (Available) instead.'
              };
            }
          }


          // ========================================
          // RATE RELATIONSHIPS
          // ========================================

          if (key === 'rates') {

            const sessionIds = new Set(
              (snapshot.sessions || []).map(s => s.id)
            );

            const orphan = clean.find(
              r =>
                r.sessionId !== '' &&
                !sessionIds.has(r.sessionId)
            );

            if (orphan) {
              return {
                status: 400,
                error: '"' + orphan.name + '" is for a session that does not exist.'
              };
            }
          }


          // ========================================
          // TEAM DEPARTMENT RELATIONSHIPS
          // ========================================

          if (key === 'teamDepartments') {

            // Prevent deleting departments that still
            // contain assigned staff profiles.

            const assignedStaff = (
              snapshot.teamStaffProfiles || []
            ).find(profile =>
              removed.includes(profile.departmentId)
            );

            if (assignedStaff) {
              return {
                status: 409,
                                error: 'A role with assigned staff profiles cannot be deleted. Reassign or remove the staff profiles first.'
              };
            }

            // Department names must be unique.

            const departmentNames = new Set();

            for (const department of clean) {

              const name = department.name
                .trim()
                .toLowerCase();

              if (!name || departmentNames.has(name)) {
                return {
                  status: 400,
                  error: 'Role names must be non-empty and unique.'
                };
              }

              departmentNames.add(name);
            }
          }


          // ========================================
          // STAFF PROFILE RELATIONSHIPS
          // ========================================

          if (key === 'teamStaffProfiles') {

            const departmentIds = new Set(
              (snapshot.teamDepartments || [])
                .map(d => d.id)
            );

            const orphan = clean.find(
              item => !departmentIds.has(item.departmentId)
            );

            if (orphan) {
              return {
                status: 400,
               error: 'The selected role does not exist.'
              };
            }
          }


          // ========================================
          // TERMS AND RULES VALIDATION
          // ========================================

          if (
            key === 'termsSections' ||
            key === 'cafeRules'
          ) {

            const isRules = key === 'cafeRules';

            const prefix = isRules
              ? 'rule-'
              : 'term-';

            const defaultCount = isRules
              ? 11
              : 9;


            // Protect all original policies and rules.

            for (let i = 1; i <= defaultCount; i++) {

              const protectedId = prefix + i;

              const record = clean.find(
                item => item.id === protectedId
              );

              if (!record) {

                return {
                  status: 409,
                  error: 'Default policies and rules cannot be deleted.'
                };

              }

              if (record.visible !== true) {

                return {
                  status: 409,
                  error: 'Default policies and rules must remain visible.'
                };

              }

            }


            // Validate headings and content.

            const policyTitles = new Set();

            const allowedPlaceholders = [
              '{{refundRules}}',
              '{{breakDuration}}',
              '{{currentYear}}'
            ];

            const requiredPlaceholders = isRules

              ? {}

              : {
                  'term-3': '{{refundRules}}',
                  'term-4': '{{breakDuration}}',
                  'term-8': '{{currentYear}}'
                };


            for (const record of clean) {

              // Validate record identifier.

              if (
                typeof record.id !== 'string' ||
                !record.id.startsWith(prefix) ||
                !/^[a-zA-Z0-9-]+$/.test(record.id)
              ) {

                return {
                  status: 400,
                  error: 'Invalid policy identifier.'
                };

              }


              // Remove unnecessary whitespace.

              record.title = record.title.trim();

              record.content = record.content.trim();

              record.icon = (record.icon || '').trim();


              // Heading is required.

              if (!record.title) {

                return {
                  status: 400,
                  error: 'Every policy must have a heading.'
                };

              }


              // Content is required.

              if (!record.content) {

                return {
                  status: 400,
                  error: 'Every policy must have content.'
                };

              }


              // Prevent duplicate headings.

              const title = record.title.toLowerCase();

              if (policyTitles.has(title)) {

                return {
                  status: 400,
                  error: 'Policy headings must be unique.'
                };

              }

              policyTitles.add(title);


              // Validate display order.

              if (
                !Number.isInteger(record.displayOrder) ||
                record.displayOrder < 1 ||
                record.displayOrder > 999
              ) {

                return {
                  status: 400,
                  error: 'Display order must be a whole number between 1 and 999.'
                };

              }


              // Only café rules support icons.

              if (!isRules) {

                record.icon = '';

              }


              // Preserve required dynamic placeholders.

              const required =
                requiredPlaceholders[record.id];

              if (
                required &&
                !record.content.includes(required)
              ) {

                return {
                  status: 400,
                  error: 'Please retain the dynamic placeholder ' +
                    required + '.'
                };

              }


              // Preserve placeholders from existing records.

              const previous = old.find(
                item => item.id === record.id
              );

              if (previous) {

                for (const placeholder of allowedPlaceholders) {

                  if (
                    previous.content.includes(placeholder) &&
                    !record.content.includes(placeholder)
                  ) {

                    return {
                      status: 400,
                      error: 'Please retain the dynamic placeholder ' +
                        placeholder + '.'
                    };

                  }

                }

              }


              // Reject unknown placeholders.

              const usedPlaceholders =
                record.content.match(/\{\{[^{}]+\}\}/g) || [];

              for (const placeholder of usedPlaceholders) {

                if (!allowedPlaceholders.includes(placeholder)) {

                  return {
                    status: 400,
                    error: 'Unknown dynamic placeholder: ' +
                      placeholder
                  };

                }

              }

            }


            // At least one policy must remain visible.

            if (!clean.some(record => record.visible === true)) {

              return {
                status: 400,
                error: 'At least one policy must remain visible.'
              };

            }

          }




          // ========================================
          // SAVE COLLECTION
          // ========================================

          await store.apply(
            diffSnapshots(
              { [key]: old },
              { [key]: clean }
            )
          );

          return { status: 200 };

        });

        if (out.status !== 200) {
          return bad(out.status, out.error);
        }

        res.json({ ok: true });

      } catch (err) {

        ctx.log(
          '[collection error] ' + key + ': ' + err.message
        );

        bad(400, 'That could not be saved.');
      }
    }
  );
}
