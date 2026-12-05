import bcrypt from 'bcryptjs';
import { passwordProblem } from './security.js';

const CAT_TREATS = [
  { id: 't1', name: 'Chicken Cat Treats', category: 'Cat treats', price: 3.00, available: true, photo: '', description: 'A small pack of soft chicken bites to feed the cats.', allergens: [] },
  { id: 't2', name: 'Tuna Cat Treats',    category: 'Cat treats', price: 3.00, available: true, photo: '', description: 'A small pack of tuna bites to feed the cats.',          allergens: [] },
  { id: 't3', name: 'Lickable Cat Treat', category: 'Cat treats', price: 2.50, available: true, photo: '', description: 'A creamy lickable treat. The cats love it.',            allergens: [] }
];


const DEFAULT_TERMS_SECTIONS = [

  [
    'Bookings',
    [
      'Bookings are first come, first served. When you book, you choose the session, room, date, start time, number of hours and (where offered) your cats. If the time is free, your booking is confirmed straight away.',

      'You must be logged in to book. You are responsible for the details on your account.'
    ]
  ],

  [
    'Prices and payment',
    [
      'We charge per hour. The price depends on the session and on whether the day is a weekday, weekend or public holiday. The price is the same for any number of guests, up to the session limit.',

      'You pay after your booking is confirmed. We may change our prices, but a confirmed booking keeps the price it was booked at.'
    ]
  ],

  [
    'Cancelling and refunds',
    [
      'You can cancel before your session starts. If you have paid, the refund depends on how early you cancel: {{refundRules}}.',

      'If we cancel (for example a cat is unwell, a handler cannot come, or the café must close) you get a full refund. If a cat you chose is unwell we will give you another cat where we can.'
    ]
  ],

  [
    'Cat and staff welfare',
    [
      'Our cats and handlers rest{{breakDuration}} after every session and have a lunch break, so some times cannot be booked.',

      "Cats are never forced to take part. Please follow the Cafe rules and our handler's instructions. We may end a session if a cat or person is at risk.",

      'Customers must not provoke, chase, frighten, manhandle or forcefully restrain any cat. Rough handling and aggressive behaviour towards cats are strictly prohibited.',

      "Customers must respect the cats' personal space and allow them to approach voluntarily. Sleeping, resting or hiding cats must not be disturbed.",

      'The health, safety and comfort of our cats are our highest priorities. Cats may be withdrawn from sessions if they show signs of stress, fatigue, discomfort or illness.',

      'Our cat handlers may limit or stop interactions whenever necessary to protect the wellbeing of the cats. Customers must respect these decisions and follow all instructions provided by our staff.'
    ]
  ],

  [
    'Food and allergies',
    [
      'Menu items list their allergens for guidance. Our kitchen handles common allergens, so we cannot promise any item is free of traces. Please tell our staff about your allergies.'
    ]
  ],

  [
    'Your behaviour and safety',
    [
      'Children must be with an adult at all times. You are responsible for your own belongings. We are not responsible for injury caused by ignoring our rules or handler instructions.'
    ]
  ],

  [
    'Your information',
    [
      'We keep the details you give us (name, email, phone, bookings) only to run your booking and contact you. Your booking code only shows non-personal details to anyone who has it.'
    ]
  ],

  [
    'Copyright',
    [
      '© {{currentYear}} Cat Cafe Reservations. All rights reserved. The text, design and photos on this website belong to us or are used with permission. Please do not copy them without asking.'
    ]
  ],

  [
    'Changes',
    [
      'We may update these terms. The version on this page is the one that applies.'
    ]
  ]

].map((section, index) => ({

  id: 'term-' + (index + 1),

  title: section[0],

  content: section[1].join('\n\n'),

  icon: '',

  displayOrder: index + 1,

  visible: true

}));


// ---- Default café rules ----------------------------------------

const DEFAULT_CAFE_RULES = [

  [
    'Hand hygiene',
    'Wash or sanitise your hands before and after you touch the cats.'
  ],

  [
    'Respect the cats',
    'Let the cats come to you. Never chase, grab, pick up or wake a cat.'
  ],

  [
    'Gentle interaction',
    'Pet gently on the back and shoulders. Please do not touch the tummy, tail or paws.'
  ],

  [
    'Photography and noise',
    'No flash photography, and no loud noises or sudden movements.'
  ],

  [
    'Feeding the cats',
    'Do not feed the cats. Only our handlers give them treats.'
  ],

  [
    'Outside food and drinks',
    'No outside food or drink in the cat rooms. Order from our menu instead.'
  ],

  [
    'Children and supervision',
    'Children must be with an adult at all times, and must be gentle.'
  ],

  [
    'Respect personal space',
    'If a cat walks away, or hisses or scratches, give it space and tell your handler.'
  ],

  [
    'Follow handler instructions',
    "Follow your cat handler's instructions. They can end a session if a cat or person is at risk."
  ],

  [
    'Arrival and punctuality',
    'Please arrive on time. Your hours include everything, and the next guest starts after you.'
  ],

  [
    'Allergies',
    'Tell us about allergies, including cat allergies, before you book.'
  ]

].map((rule, index) => ({

  id: 'rule-' + (index + 1),

  title: rule[0],

  content: rule[1],

  icon: '',

  displayOrder: index + 1,

  visible: true

}));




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

  
  // ---- Terms and rules: one-time database setup ----

  const policyNow = await store.loadAll();

  if (!(policyNow.meta && policyNow.meta.policyManagementAdded)) {

    const policyChanges = {};


    // Add missing default Terms & Conditions sections.

    const existingTermIds = new Set(

      (policyNow.termsSections || []).map(
        record => record.id
      )

    );

    const missingTerms = DEFAULT_TERMS_SECTIONS.filter(

      record => !existingTermIds.has(record.id)

    );

    if (missingTerms.length) {

      policyChanges.termsSections = {

        upserts: missingTerms,

        deletes: []

      };

    }


    // Add missing default café rules.

    const existingRuleIds = new Set(

      (policyNow.cafeRules || []).map(
        record => record.id
      )

    );

    const missingRules = DEFAULT_CAFE_RULES.filter(

      record => !existingRuleIds.has(record.id)

    );

    if (missingRules.length) {

      policyChanges.cafeRules = {

        upserts: missingRules,

        deletes: []

      };

    }


    // Remember that the initial setup is complete.

    policyChanges.meta = {

      value: {

        ...(policyNow.meta || {}),

        seeded: true,

        policyManagementAdded: true

      }

    };


    // Save the initial policies.

    await store.apply(policyChanges);

    log('[seed] terms and rules management initialised.');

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
