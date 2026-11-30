
const SECTION_IDS = [
  'welcome',
  'story',
  'mission',
  'catLover',
  'privateSpace',
  'foundCat',
  'stayConnected'
];

const MAX_IMAGE_SIZE = 300_000;
const MAX_TOTAL_IMAGE_SIZE = 8_000_000;
const MAX_GALLERY_IMAGES = 12;

const DEFAULT_HERO = {
  eyebrow: 'A LITTLE PLACE FULL OF LOVE',
  subtitle: 'Sipping Happiness, Purrfectly Brewed.',
  decoration: '♡ 🐾 ♡'
};

function validText(value, maxLength) {
  return typeof value === 'string' &&
    value.length <= maxLength &&
    value.trim().length > 0;
}

function validImage(value) {
  if (value === '') return true;
  if (typeof value !== 'string' || value.length > MAX_IMAGE_SIZE) return false;

  // Allow uploaded PNG, JPEG or WebP images.
  if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(value)) {
    return true;
  }

  // Allow existing cat images stored in the public/images folder.
  if (/^\/images\/[A-Za-z0-9._-]+\.(png|jpe?g|webp)$/i.test(value)) {
    return true;
  }

  // Also allow secure image URLs.
  try {
    const url = new URL(value);
    return url.protocol === 'https:';
  } catch {
    return false;
  }
}

function validSocialLink(value) {
  if (value === '') return true;

  try {
    const url = new URL(value);
    return url.protocol === 'https:';
  } catch {
    return false;
  }
}

function validateAboutUs(content) {
  if (!content || typeof content !== 'object' || Array.isArray(content)) {
    return 'Invalid About Us content.';
  }

  if (!validText(content.pageTitle, 80)) {
    return 'The page title is missing or too long.';
  }

  // Support older saved content that does not have hero settings yet.
  const hero = {
    ...DEFAULT_HERO,
    ...(content.hero || {})
  };

  if (!validText(hero.eyebrow, 80)) {
    return 'The small heading is missing or too long.';
  }

  if (!validText(hero.subtitle, 150)) {
    return 'The subtitle is missing or too long.';
  }

  if (!validText(hero.decoration, 40)) {
    return 'The decorative text is missing or too long.';
  }

  if (!Array.isArray(content.sections) ||
      content.sections.length !== SECTION_IDS.length) {
    return 'All 7 About Us sections are required.';
  }

  const cleanSections = [];

  for (let i = 0; i < SECTION_IDS.length; i++) {
    const section = content.sections[i];

    if (!section || section.id !== SECTION_IDS[i]) {
      return 'The About Us sections are not in the correct format.';
    }

    if (!validText(section.heading, 100)) {
      return 'Each section needs a heading of up to 100 characters.';
    }

    if (!Array.isArray(section.paragraphs) ||
        section.paragraphs.length < 1 ||
        section.paragraphs.length > 5 ||
        !section.paragraphs.every(p => validText(p, 1200))) {
      return 'Each section needs 1 to 5 paragraphs, up to 1200 characters each.';
    }

    if (section.image !== undefined && !validImage(section.image)) {
      return 'One of the section images is invalid or too large.';
    }

    cleanSections.push({
      id: section.id,
      heading: section.heading.trim(),
      paragraphs: section.paragraphs.map(p => p.trim()),
      image: section.image || ''
    });
  }

  const links = content.socialLinks;

  if (!links || typeof links !== 'object' || Array.isArray(links)) {
    return 'The social media links are invalid.';
  }

  for (const key of ['instagram', 'x', 'youtube']) {
    if (typeof links[key] !== 'string' || !validSocialLink(links[key])) {
      return 'One of the social media links is invalid.';
    }
  }

  if (!Array.isArray(content.gallery) ||
      content.gallery.length > MAX_GALLERY_IMAGES ||
      !content.gallery.every(validImage)) {
    return 'The gallery can contain up to 12 valid images.';
  }

  const images = [
    ...cleanSections.map(s => s.image),
    ...content.gallery
  ];

  const totalImageSize = images.reduce((total, img) => total + img.length, 0);

  if (totalImageSize > MAX_TOTAL_IMAGE_SIZE) {
    return 'The combined image size is too large. Please use smaller images.';
  }

  return {
    pageTitle: content.pageTitle.trim(),

    hero: {
      eyebrow: hero.eyebrow.trim(),
      subtitle: hero.subtitle.trim(),
      decoration: hero.decoration.trim()
    },

    sections: cleanSections,

    socialLinks: {
      instagram: links.instagram,
      x: links.x,
      youtube: links.youtube
    },

    gallery: [...content.gallery],
    galleryInitialized: content.galleryInitialized === true
  };
}

export default function aboutUsRoutes(app, ctx) {
  const { store, mutex, requireAuth } = ctx;

  // Anyone can retrieve the About Us content.
  app.get('/api/about-us', async (req, res) => {
    try {
      const snapshot = await store.loadAll();

      res.set('Cache-Control', 'no-cache');
      res.json(snapshot.aboutUs || null);
    } catch (err) {
      ctx.log('[about us] ' + err.message);
      res.status(500).json({ error: 'Could not load About Us content.' });
    }
  });

  // Only admins can update the About Us content.
  app.put('/api/admin/about-us', requireAuth('admin'), async (req, res) => {
    try {
      const clean = validateAboutUs(req.body);

      if (typeof clean === 'string') {
        return res.status(400).json({ error: clean });
      }

      await mutex.run(async () => {
        await store.apply({
          aboutUs: { value: clean }
        });
      });

      res.json({
        ok: true,
        message: 'About Us content saved successfully.'
      });
    } catch (err) {
      ctx.log('[about us save] ' + err.message);
      res.status(500).json({ error: 'Could not save About Us content.' });
    }
  });
}
