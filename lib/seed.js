import bcrypt from 'bcryptjs';
import { passwordProblem } from './security.js';

const CAT_TREATS = [
  { id: 't1', name: 'Chicken Cat Treats', category: 'Cat treats', price: 3.00, available: true, photo: '', description: 'A small pack of soft chicken bites to feed the cats.', allergens: [] },
  { id: 't2', name: 'Tuna Cat Treats',    category: 'Cat treats', price: 3.00, available: true, photo: '', description: 'A small pack of tuna bites to feed the cats.',          allergens: [] },
  { id: 't3', name: 'Lickable Cat Treat', category: 'Cat treats', price: 2.50, available: true, photo: '', description: 'A creamy lickable treat. The cats love it.',            allergens: [] }
];


const TEAM_DEPARTMENTS = [
  {
    id: 'dept-cat-care',
    name: 'Cat Care & Welfare',
    description: "Looking after our cats' health, comfort, daily care and supervised interactions.",
    icon: '🐾',
    color: '#79523f',
    displayOrder: 1,
    visible: true
  },
  {
    id: 'dept-cafe',
    name: 'Café Operations',
    description: 'Preparing food and beverages while maintaining a clean and welcoming café environment.',
    icon: '☕',
    color: '#79523f',
    displayOrder: 2,
    visible: true
  },
  {
    id: 'dept-customer-service',
    name: 'Customer Service',
    description: 'Assisting guests with reservations, enquiries and their café experience.',
    icon: '♡',
    color: '#79523f',
    displayOrder: 3,
    visible: true
  },
  {
    id: 'dept-administration',
    name: 'Administration & Management',
    description: 'Coordinating staff, schedules and the daily management of Purrsona Meow.',
    icon: '✦',
    color: '#79523f',
    displayOrder: 4,
    visible: true
  }
];


// Fills in anything missing (rooms, sessions, rates, cats, menu, ...) and creates the staff accounts.
// Safe to run again: it never overwrites anything that exists.
export async function ensureSeeded({ store, engine, User, env = process.env, log = console.log }) {
  const snapshot = await store.loadAll();
  const staffNow = (await User.find({ role: 'handler' })).map(h => ({ username: h.username, name: h.name, role: 'handler', contact: h.contact || '' }));

  // The starting data is added ONCE, on a brand-new database. (An empty list in MongoDB looks the same as a list
  // nobody has filled in yet, so we write down that seeding happened. Then an admin can empty a list on purpose.)
  let changes = {};
  if (!snapshot.meta || !snapshot.meta.seeded) {
    const seedable = ['rooms', 'sessions', 'rates', 'holidays', 'cats', 'events', 'menuItems', 'faq'];
    const fresh = { ...snapshot };
    for (const key of seedable) if ((fresh[key] || []).length === 0) delete fresh[key];
    changes = engine.seed(fresh, staffNow).changes;
    changes.meta = { value: { seeded: true } };
    await store.apply(changes);
  }

  // The cat treats were added later. An existing database gets them once (an admin can delete them afterwards and they stay deleted).
  const now = await store.loadAll();
  if (!(now.meta && now.meta.catTreatsAdded)) {
    const upserts = (now.menuItems || []).some(i => i.category === 'Cat treats') ? [] : CAT_TREATS;
    const apply = { meta: { value: { ...(now.meta || {}), seeded: true, catTreatsAdded: true } } };
    if (upserts.length) apply.menuItems = { upserts, deletes: [] };
    await store.apply(apply);
    if (upserts.length) log('[seed] added the cat treats to the menu.');
  }


  // ---- Team and recruitment: one-time database setup ----

  const teamNow = await store.loadAll();

  if (!(teamNow.meta && teamNow.meta.teamManagementAdded)) {

    const teamChanges = {};

    // Add the original departments only if none exist.
    if (!(teamNow.teamDepartments || []).length) {
      teamChanges.teamDepartments = {
        upserts: TEAM_DEPARTMENTS,
        deletes: []
      };
    }

    // Set the initial recruitment email if not configured.
    if (teamNow.teamRecruitmentSettings === undefined) {
      teamChanges.teamRecruitmentSettings = {
        value: {
          email: 'snowyextraacc@gmail.com'
        }
      };
    }

    // Remember that the initial setup has been completed.
    teamChanges.meta = {
      value: {
        ...(teamNow.meta || {}),
        seeded: true,
        teamManagementAdded: true
      }
    };

    await store.apply(teamChanges);

    log('[seed] team and recruitment management initialised.');
  }



  const production = env.NODE_ENV === 'production';
  const staff = [
    { username: 'admin', name: 'Admin', role: 'admin',   contact: env.ADMIN_EMAIL || 'admin@example.com', pw: env.ADMIN_PASSWORD, dev: 'Admin@1234' },
    { username: 'aisha', name: 'Aisha', role: 'handler', contact: env.AISHA_EMAIL || 'aisha@example.com', pw: env.AISHA_PASSWORD, dev: 'Aisha@1234' },
    { username: 'ben',   name: 'Ben',   role: 'handler', contact: env.BEN_EMAIL || 'ben@example.com',     pw: env.BEN_PASSWORD,   dev: 'Ben@12345' }
  ];
  const created = [];
  for (const s of staff) {
    if (await User.findOne({ username: s.username })) continue;
    if (!s.pw && production) throw new Error('Set ' + s.username.toUpperCase() + '_PASSWORD (a strong password) before the first start, so the staff accounts are not created with a known password.');
    const password = s.pw || s.dev;
    const problem = passwordProblem(password);
    if (problem) throw new Error('The ' + s.username + ' password is too weak. ' + problem);
    await User.create({ name: s.name, username: s.username, role: s.role, contact: s.contact, passwordHash: await bcrypt.hash(password, 10) });
    created.push(s.username);
    if (!s.pw) log('[seed] ' + s.username + ' was created with the PRACTICE password ' + s.dev + '. Change it before anyone else can reach this site.');
  }
  return { seededKeys: Object.keys(changes).filter(k => k !== 'meta'), createdStaff: created };
}
