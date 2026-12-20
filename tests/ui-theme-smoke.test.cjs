const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const BASE_URL = process.env.CLAW_TEST_URL || 'http://127.0.0.1:4173/';
const palettes = ['rose', 'lavender', 'mint', 'cream'];
const themes = ['light', 'dark'];

function rgb(value) {
  const hex = value.match(/^#([0-9a-f]{6})$/i);
  if (hex) return [0, 2, 4].map(i => parseInt(hex[1].slice(i, i + 2), 16));
  const modern = value.match(/color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/i);
  if (modern) return modern.slice(1, 4).map(Number).map(v => v * 255);
  const match = value.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
  assert.ok(match, `Expected computed RGB color, received: ${value}`);
  return match.slice(1, 4).map(Number);
}
function luminance(color) {
  const channels = rgb(color).map(v => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}
function contrast(foreground, background) {
  const a = luminance(foreground), b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

let browser;
test.before(async () => {
  browser = await chromium.launch({ headless: true });
});
test.after(async () => {
  if (browser) await browser.close();
});

test('theme and palette matrix: all 8 combinations render with readable premium slides', async () => {
  for (const theme of themes) {
    for (const palette of palettes) {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(() => localStorage.setItem('clawWelcomeSeen', '1'));
      await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
      await page.evaluate(({ theme, palette }) => {
        setTheme(theme);
        setPalette(palette);
      }, { theme, palette });

      const root = await page.evaluate(() => ({
        dark: document.body.classList.contains('dark'),
        palette: document.body.dataset.palette,
        colorScheme: getComputedStyle(document.body).colorScheme,
        background: getComputedStyle(document.body).backgroundColor,
        text: getComputedStyle(document.body).color,
        accent: getComputedStyle(document.querySelector('.premium-pet-orb')).color,
        pageIds: ['homePage','premiumPage','petsPage','carePage','guidePage','expensesPage','profilePage','settingsPage']
          .filter(id => !!document.getElementById(id))
      }));
      assert.equal(root.dark, theme === 'dark', `Wrong theme state: ${theme}/${palette}`);
      assert.equal(root.palette, palette, `Wrong palette state: ${theme}/${palette}`);
      assert.equal(root.colorScheme, theme, `Native form color-scheme mismatch: ${theme}/${palette}`);
      assert.equal(root.pageIds.length, 8, 'A primary app page is missing');
      assert.ok(contrast(root.text, root.background) >= 4.5, `Low body contrast in ${theme}/${palette}`);
      const controls = await page.evaluate(() => {
        const button = document.createElement('button');
        button.className = 'primary';
        button.textContent = 'Тест';
        document.body.appendChild(button);
        const cs = getComputedStyle(button);
        const result = { text: cs.color, background: cs.backgroundColor };
        button.remove();
        const accentLabel = document.createElement('span');
        accentLabel.className = 'nav-item active';
        accentLabel.textContent = 'Тест';
        document.body.appendChild(accentLabel);
        result.accentText = getComputedStyle(accentLabel).color;
        accentLabel.remove();
        return result;
      });
      assert.ok(contrast(controls.text, controls.background) >= 4.5, `Primary button contrast failed in ${theme}/${palette}`);
      assert.ok(contrast(controls.accentText, root.background) >= 4.5, `Accent label contrast failed in ${theme}/${palette}`);

      for (const section of ['home','pets','care','guide','expenses','profile','settings']) {
        await page.evaluate(section => navigate(section), section);
        const active = await page.evaluate(() => document.querySelector('.page.active')?.id);
        assert.equal(active, section + 'Page', `Section ${section} did not open in ${theme}/${palette}`);
        const sectionOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
        assert.equal(sectionOverflow, false, `Horizontal overflow in ${section}, ${theme}/${palette}`);
      }

      await page.evaluate(() => navigate('premium'));
      const premium = await page.evaluate(() => {
        const viewport = document.getElementById('premiumShowcaseViewport');
        const health = document.querySelector('.premium-health-demo');
        const pet = document.querySelector('.premium-pet-demo');
        const metric = document.querySelector('.premium-health-metrics>div');
        const petName = document.querySelector('.premium-pet-demo strong');
        const metricValue = document.querySelector('.premium-health-metrics strong');
        const metricLabel = document.querySelector('.premium-health-metrics small');
        const guide = document.querySelector('.premium-guide-demo');
        const guideTitle = document.querySelector('.premium-guide-demo h3');
        const plan = document.querySelector('.premium-plan-showcase-card');
        const style = el => {
          const cs = getComputedStyle(el);
          return { color: cs.color, background: cs.backgroundColor, border: cs.borderTopWidth, shadow: cs.boxShadow };
        };
        return {
          slides: viewport.querySelectorAll('.premium-showcase-slide').length,
          health: style(health), pet: style(pet), metric: style(metric),
          petName: style(petName), metricValue: style(metricValue), metricLabel: style(metricLabel),
          guide: style(guide), guideTitle: style(guideTitle), plan: style(plan),
          chartStroke: getComputedStyle(document.querySelector('.premium-health-line svg path:first-child')).stroke,
          accent: getComputedStyle(document.body).getPropertyValue('--accent').trim()
        };
      });
      assert.equal(premium.slides, 5, 'Premium carousel must contain five slides');
      assert.equal(premium.health.border, '0px', `Murka panel has an unwanted frame in ${theme}/${palette}`);
      assert.equal(premium.pet.border, '0px', `Murka header has an unwanted frame in ${theme}/${palette}`);
      assert.equal(premium.metric.border, '0px', `Murka metric tile has an unwanted frame in ${theme}/${palette}`);
      assert.equal(premium.pet.shadow, 'none', 'Murka header has a shadow');
      assert.equal(premium.metric.shadow, 'none', 'Murka metric tile has a shadow');
      assert.ok(contrast(premium.petName.color, premium.health.background) >= 4.5, `Murka name contrast failed in ${theme}/${palette}`);
      assert.ok(contrast(premium.metricValue.color, premium.metric.background) >= 4.5, `Murka metric contrast failed in ${theme}/${palette}`);
      assert.ok(contrast(premium.metricLabel.color, premium.metric.background) >= 4.5, `Murka label contrast failed in ${theme}/${palette}`);
      assert.ok(contrast(premium.guideTitle.color, premium.guide.background) >= 4.5, `Guide title contrast failed in ${theme}/${palette}`);
      assert.deepEqual(rgb(premium.chartStroke), rgb(premium.accent), `Murka chart does not use selected palette in ${theme}/${palette}`);

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      assert.equal(overflow, false, `Horizontal overflow at 390px in ${theme}/${palette}`);
      assert.deepEqual(errors, [], `Runtime errors in ${theme}/${palette}: ${errors.join('; ')}`);
      await page.close();
    }
  }
});

test('all main sections can be opened on mobile and desktop without runtime errors or horizontal overflow', async () => {
  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
    const page = await browser.newPage({ viewport });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => localStorage.setItem('clawWelcomeSeen', '1'));
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    for (const name of ['home','pets','care','guide','expenses','profile','settings','premium']) {
      await page.evaluate(name => navigate(name), name);
      const active = await page.evaluate(() => document.querySelector('.page.active')?.id);
      assert.equal(active, name + 'Page', `Navigation failed for ${name} at ${viewport.width}px`);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      assert.equal(overflow, false, `Horizontal overflow in ${name} at ${viewport.width}px`);
    }
    assert.deepEqual(errors, [], `Runtime errors at ${viewport.width}px: ${errors.join('; ')}`);
    await page.close();
  }
});


test('Guide content, search, article reader, favorites and Premium preview work across themes and mobile widths', async () => {
  for (const theme of themes) {
    for (const viewport of [{ width: 320, height: 740 }, { width: 390, height: 844 }, { width: 1280, height: 900 }]) {
      const page = await browser.newPage({ viewport });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(() => localStorage.setItem('clawWelcomeSeen', '1'));
      await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
      await page.evaluate(theme => setTheme(theme), theme);
      await page.evaluate(() => navigate('guide'));

      const overview = await page.evaluate(() => {
        const banner = document.querySelector('#guidePage .guide-intro-photo');
        const image = banner?.querySelector('img');
        const title = banner?.querySelector('h1');
        const rails = [...document.querySelectorAll('#guideTopicSections .guide-article-rail')];
        return {
          topicSections: document.querySelectorAll('#guideTopicSections .guide-topic-section').length,
          cards: document.querySelectorAll('#guideTopicSections .guide-article-card').length,
          premiumCards: document.querySelectorAll('#guideTopicSections .guide-article-card.is-premium').length,
          imageLoaded: !!image && image.complete && image.naturalWidth > 0,
          bannerTitle: title?.textContent?.trim(),
          bannerTextColor: title ? getComputedStyle(title).color : '',
          railCount: rails.length,
          pageOverflow: document.documentElement.scrollWidth > window.innerWidth + 1
        };
      });
      assert.equal(overview.topicSections, 6, 'Guide must show all six topic sections');
      assert.equal(overview.cards, 33, 'All Guide articles must be present in topic rails');
      assert.equal(overview.premiumCards, 13, 'Premium articles must be marked separately');
      assert.ok(overview.railCount >= 6, 'Horizontal article rails are missing');
      assert.ok(overview.imageLoaded, 'Guide banner image did not load');
      assert.equal(overview.bannerTitle, 'Гид по жизни с питомцем');
      assert.deepEqual(rgb(overview.bannerTextColor), [48, 43, 45], 'Banner title must stay dark in both app themes');
      assert.equal(overview.pageOverflow, false, `Guide causes page overflow at ${viewport.width}px in ${theme} theme`);

      const firstFreeCard = page.locator('#guideTopicSections .guide-topic-section:first-child .guide-article-rail:not(.guide-article-rail-premium) .guide-article-card').first();
      await firstFreeCard.click();
      await page.locator('#guideReader').waitFor({ state: 'visible' });
      assert.ok(await page.locator('#guideReader h1').count(), 'Free article reader did not open');
      const relatedPanel = page.locator('#guideReader .guide-reader-related');
      await relatedPanel.waitFor({ state: 'visible' });
      const relatedStyle = await relatedPanel.evaluate(element => {
        const style = getComputedStyle(element);
        return {
          display: style.display,
          rowGap: parseFloat(style.rowGap),
          padding: parseFloat(style.paddingTop),
          radius: parseFloat(style.borderTopLeftRadius),
          backgroundImage: style.backgroundImage
        };
      });
      assert.equal(relatedStyle.display, 'grid', 'Related materials must be laid out as a separated stack');
      assert.ok(relatedStyle.rowGap >= 10, 'Related material cards are too close together');
      assert.ok(relatedStyle.padding >= 12 && relatedStyle.radius >= 18, 'Related materials panel lacks its own visual frame');
      assert.match(relatedStyle.backgroundImage, /linear-gradient/, 'Related materials panel should have a subtle theme-aware surface');
      assert.ok(await relatedPanel.locator('.guide-article-card').count() > 0, 'Related materials cards are missing');
      await page.locator('#guideBookmarkButton').click();
      assert.equal(await page.locator('#guideBookmarkButton').getAttribute('aria-pressed'), 'true', 'Bookmark did not activate');
      await page.locator('#guideReader .guide-back-btn').click();
      await page.locator('#guideFavorites').waitFor({ state: 'visible' });
      assert.equal(await page.locator('#guideFavoritesList .guide-article-card').count(), 1, 'Favorite article was not restored to the favorites shelf');

      await page.locator('#guideSearchInput').fill('кошки');
      await page.locator('#guideResults').waitFor({ state: 'visible' });
      assert.ok(await page.locator('#guideArticleList .guide-article-card').count() > 0, 'Guide search returned no results for a known topic');
      await page.locator('#guideSearchClear').click();
      assert.equal(await page.locator('#guideResults').isHidden(), true, 'Clearing search did not restore the Guide overview');

      await page.locator('#guideTopicSections .guide-article-rail-premium .guide-article-card').first().click();
      await page.locator('#guideReader .premium-reader-hero').waitFor({ state: 'visible' });
      assert.ok(await page.locator('#guideReader .guide-premium-locked').count(), 'Premium preview is missing its full-version section');
      await page.locator('#guideReader .guide-back-btn').click();
      assert.equal(await page.locator('#guideReader').isHidden(), true, 'Back navigation did not close the Premium preview');

      assert.deepEqual(errors, [], `Guide runtime errors at ${viewport.width}px in ${theme} theme: ${errors.join('; ')}`);
      await page.close();
    }
  }
});


test('Guide library data, collections and every article are structurally complete', async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem('clawWelcomeSeen', '1'));
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => navigate('guide'));

  const audit = await page.evaluate(() => {
    const ids = guideArticles.map(article => article.id);
    const topics = Object.keys(guideTopics);
    const invalidArticles = guideArticles.filter(article =>
      !article.id || !article.title?.trim() || !article.lead?.trim() ||
      !topics.includes(article.topic) || !Array.isArray(article.sections) ||
      !article.sections.length || article.sections.some(section =>
        !Array.isArray(section) || !section[0]?.trim() ||
        !Array.isArray(section[1]) || (!section[1].length && !section[2]?.length) ||
        (section[2] && !Array.isArray(section[2]))
      ) || !article.note?.trim() ||
      (article.premium && (!Array.isArray(article.plan) || !article.plan.length ||
        !Array.isArray(article.watchFor) || !article.watchFor.length))
    );
    const invalidCollections = guideCollections.flatMap(collection =>
      collection.ids.filter(id => !ids.includes(id)).map(id => collection.id + ':' + id)
    );
    const duplicateCollectionIds = guideCollections.flatMap(collection => {
      const seen = new Set();
      return collection.ids.filter(id => seen.has(id) || !seen.add(id)).map(id => collection.id + ':' + id);
    });
    const topicCounts = Object.fromEntries(topics.map(topic => [
      topic, guideArticles.filter(article => article.topic === topic).length
    ]));
    const banner = document.querySelector('#guidePage .guide-intro-photo');
    const image = banner?.querySelector('img');
    const imageBox = image?.getBoundingClientRect();
    const bannerBox = banner?.getBoundingClientRect();
    return {
      total: guideArticles.length,
      premium: guideArticles.filter(article => article.premium).length,
      free: guideArticles.filter(article => !article.premium).length,
      duplicateIds: ids.filter((id, index) => ids.indexOf(id) !== index),
      invalidArticles: invalidArticles.map(article => article.id || '(missing id)'),
      invalidCollections,
      duplicateCollectionIds,
      collectionCount: guideCollections.length,
      topicCounts,
      bannerImageFits: !!imageBox && !!bannerBox &&
        Math.abs(imageBox.width - bannerBox.width) <= 4 &&
        Math.abs(imageBox.height - bannerBox.height) <= 4 &&
        getComputedStyle(image).objectFit === 'cover',
      bannerGeometry: imageBox && bannerBox ? {
        image: { x: imageBox.x, y: imageBox.y, width: imageBox.width, height: imageBox.height },
        banner: { x: bannerBox.x, y: bannerBox.y, width: bannerBox.width, height: bannerBox.height },
        objectFit: getComputedStyle(image).objectFit,
        position: getComputedStyle(image).position
      } : null
    };
  });

  assert.equal(audit.total, 33, 'Guide article count changed unexpectedly');
  assert.equal(audit.premium, 13, 'Premium article count changed unexpectedly');
  assert.equal(audit.free, 20, 'Free article count changed unexpectedly');
  assert.deepEqual(audit.duplicateIds, [], 'Article IDs must be unique');
  assert.deepEqual(audit.invalidArticles, [], 'Every article must have complete, valid content');
  assert.deepEqual(audit.invalidCollections, [], 'Collections must only reference existing articles');
  assert.deepEqual(audit.duplicateCollectionIds, [], 'A collection must not list the same article twice');
  assert.equal(audit.collectionCount, 7, 'Expected all seven curated collections');
  assert.ok(audit.bannerImageFits, 'Guide banner image geometry mismatch: ' + JSON.stringify(audit.bannerGeometry));

  for (const article of await page.evaluate(() => guideArticles.map(({ id, premium, sections }) => ({
    id, premium, sectionCount: sections.length
  })))) {
    if (article.premium) {
      await page.evaluate(id => openPremiumGuidePreview(id), article.id);
      await page.locator('#guideReader .premium-reader-hero').waitFor({ state: 'visible' });
      assert.equal(await page.locator('#guideReader .guide-premium-preview-outline li').count(), article.sectionCount,
        'Premium preview outline is incomplete: ' + article.id);
      assert.ok(await page.locator('#guideReader .guide-premium-locked').isVisible(),
        'Premium preview lock is missing: ' + article.id);
    } else {
      await page.evaluate(id => guideOpenArticle(id), article.id);
      await page.locator('#guideReader .guide-reader-hero').waitFor({ state: 'visible' });
      assert.equal(await page.locator('#guideReader .guide-reader-section[id^="guide-section-"]').count(), article.sectionCount,
        'Article sections did not render: ' + article.id);
      assert.ok((await page.locator('#guideReader .guide-reader-note').innerText()).trim().length > 20,
        'Article safety note is empty: ' + article.id);
    }
    await page.evaluate(() => guideBackToResults());
    assert.equal(await page.locator('#guideReader').isHidden(), true, 'Back navigation failed for ' + article.id);
  }

  for (const collection of await page.evaluate(() => guideCollections.map(({ id, ids }) => ({ id, count: ids.length })))) {
    await page.evaluate(id => guideSelectCollection(id), collection.id);
    assert.equal(await page.locator('#guideArticleList .guide-article-card').count(), collection.count,
      'Collection result count mismatch: ' + collection.id);
  }

  assert.deepEqual(errors, [], 'Guide content audit produced runtime errors: ' + errors.join('; '));
  await page.close();
});

test('Guide search, reading progress, saved position and keyboard rail navigation remain usable', async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => localStorage.setItem('clawWelcomeSeen', '1'));
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => navigate('guide'));

  for (const query of ['кошки', 'собаки', 'здоровье', 'питание', 'уход', 'птицы', 'аквариум', 'рептилии']) {
    await page.locator('#guideSearchInput').fill(query);
    await page.locator('#guideResults').waitFor({ state: 'visible' });
    assert.ok(await page.locator('#guideArticleList .guide-article-card').count() > 0,
      'Search returned no results for category keyword: ' + query);
  }

  await page.locator('#guideSearchInput').fill('zzq-no-such-guide-topic');
  assert.equal(await page.locator('#guideArticleList .guide-article-card').count(), 0,
    'Unknown search query should not return unrelated articles');
  assert.match(await page.locator('#guideSearchStatus').innerText(), /Ничего не найдено/);
  await page.locator('#guideSearchClear').click();
  assert.equal(await page.locator('#guideResults').isHidden(), true, 'Search clear did not restore the overview');

  const freeArticle = await page.evaluate(() => guideArticles.find(article => !article.premium && article.sections.length > 1).id);
  await page.evaluate(id => guideOpenArticle(id), freeArticle);
  const contents = page.locator('#guideReader .guide-reader-contents');
  const sectionButtons = contents.locator('button');
  assert.ok(await sectionButtons.count() > 1, 'Multi-section article should expose a table of contents');
  await contents.locator('summary').click();
  await sectionButtons.nth(1).click({ force: true });
  await page.waitForTimeout(100);
  await page.evaluate(() => window.scrollTo(0, document.querySelector('#guide-section-1').getBoundingClientRect().top + window.scrollY - 100));
  await page.waitForTimeout(100);
  const savedProgress = await page.evaluate(id => ClawMobileStorage.read('clawGuideReadingProgress', {})[id], freeArticle);
  assert.equal(savedProgress?.index, 1, 'Reading position was not saved at the active section');
  await page.locator('#guideReader .guide-back-btn').click();
  await page.locator('#guideContinueReading').waitFor({ state: 'visible' });
  assert.ok(await page.locator('#guideContinueReadingList .guide-continue-card').count() > 0,
    'Continue reading shelf did not appear after saving progress');
  await page.locator('#guideContinueReadingList .guide-continue-card').first().click();
  await page.waitForFunction(() => {
    const section = document.querySelector('#guideReader #guide-section-1');
    return !!section && section.getBoundingClientRect().top >= 0 && section.getBoundingClientRect().top < 180;
  }, null, { timeout: 5000 });
  const reducedMotionTop = await page.evaluate(() => document.querySelector('#guideReader #guide-section-1')?.getBoundingClientRect().top);
  assert.ok(reducedMotionTop !== undefined && reducedMotionTop >= 0 && reducedMotionTop < 180,
    'Reduced-motion continue reading did not return to the saved section');

  await page.evaluate(() => guideBackToResults());
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.locator('#guideContinueReadingList .guide-continue-card').first().click();
  await page.waitForFunction(() => {
    const section = document.querySelector('#guideReader #guide-section-1');
    return !!section && section.getBoundingClientRect().top >= 0 && section.getBoundingClientRect().top < 180;
  }, null, { timeout: 5000 });
  const normalMotionTop = await page.evaluate(() => document.querySelector('#guideReader #guide-section-1')?.getBoundingClientRect().top);
  assert.ok(normalMotionTop !== undefined && normalMotionTop >= 0 && normalMotionTop < 180,
    'Smooth continue reading did not return to the saved section');

  await page.evaluate(() => guideBackToResults());
  const rail = page.locator('#guideTopicSections .guide-article-rail').first();
  await rail.focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
  const railScroll = await rail.evaluate(element => ({ left: element.scrollLeft, max: element.scrollWidth - element.clientWidth }));
  assert.ok(railScroll.max > 1 && railScroll.left > 0, 'Article rail cannot be keyboard-scrolled');
  assert.deepEqual(errors, [], 'Guide search/progress test produced runtime errors: ' + errors.join('; '));
  await page.close();
});


test('Photo History editor keeps the photo visible and saves direct crop and adjustment controls', async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 620 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem('clawWelcomeSeen', '1'));
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });

  await page.evaluate(() => {
    pets.push({ id: 'photo-editor-audit-pet', name: 'Тестовый питомец' });
    return openPetPhotoStoryEditor('photo-editor-audit-pet', null, {
      dataUrl: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='480' height='640'%3E%3Crect width='480' height='640' fill='%23c9a4a8'/%3E%3C/svg%3E",
      date: '2026-12-20',
      caption: 'Проверка редактора'
    });
  });
  const preview = page.locator('#photoStoryEditorPreview');
  await page.waitForFunction(() => {
    const image = document.getElementById('photoStoryEditorPreview');
    return !!image && image.complete && image.naturalWidth === 480;
  });
  const initial = await page.evaluate(() => {
    const stage = document.getElementById('photoStoryEditorStage');
    const image = document.getElementById('photoStoryEditorPreview');
    const box = document.querySelector('#modal .modal-box');
    return {
      stageWidth: stage.getBoundingClientRect().width,
      stageHeight: stage.getBoundingClientRect().height,
      imageWidth: image.getBoundingClientRect().width,
      imageHeight: image.getBoundingClientRect().height,
      visible: getComputedStyle(image).visibility !== 'hidden' && getComputedStyle(image).display !== 'none',
      stickyPosition: getComputedStyle(stage).position,
      stickyTop: getComputedStyle(stage).top
    };
  });
  assert.ok(initial.stageWidth > 250 && initial.stageHeight > 150, 'Editor preview stage is too small');
  assert.ok(initial.imageWidth > 100 && initial.imageHeight > 100 && initial.visible, 'The actual photo is not visible in the editor');
  assert.equal(initial.stickyPosition, 'sticky', 'Photo preview must stay pinned while editor controls scroll');
  assert.equal(initial.stickyTop, '0px', 'Sticky photo preview must stay at the top of the editor');

  await page.locator('.photo-story-editor-choices button[data-ratio="1:1"]').evaluate(button => button.click());
  const imageBox = await preview.boundingBox();
  assert.ok(imageBox, 'Photo preview disappeared after changing the crop ratio');
  await page.mouse.move(imageBox.x + imageBox.width / 2, imageBox.y + imageBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(imageBox.x + imageBox.width / 2 + 22, imageBox.y + imageBox.height / 2 + 18);
  await page.mouse.up();
  const position = await page.evaluate(() => ({ x: photoStoryEditorState.x, y: photoStoryEditorState.y }));
  assert.notEqual(position.x, 50, 'Dragging the photo did not change horizontal framing');
  assert.notEqual(position.y, 50, 'Dragging the photo did not change vertical framing');

  await page.locator('.photo-story-editor-choices button[data-preset="warm"]').evaluate(button => button.click());
  await page.locator('.photo-story-editor-range input').nth(4).evaluate(el => {
    el.value = '120';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.getByRole('button', { name: '↻ Повернуть' }).evaluate(button => button.click());
  assert.equal(await page.evaluate(() => photoStoryEditorState.rotate), 90, 'Rotate control did not update editor state');
  await page.getByRole('button', { name: '↶ Отменить' }).evaluate(button => button.click());
  assert.equal(await page.evaluate(() => photoStoryEditorState.rotate), 0, 'Undo did not restore the previous editor state');
  await page.getByRole('button', { name: '↷ Повторить' }).evaluate(button => button.click());
  assert.equal(await page.evaluate(() => photoStoryEditorState.rotate), 90, 'Redo did not restore the rotated editor state');

  await page.locator('.photo-story-editor-save').evaluate(button => button.click());
  await page.locator('#modalContent .pet-photo-story-view').waitFor({ state: 'visible' });
  const saved = await page.evaluate(async () => {
    const photos = await photoStoryDB.all('photo-editor-audit-pet');
    return photos[0]?.editor;
  });
  assert.equal(saved?.ratio, '1:1');
  assert.equal(saved?.preset, 'warm');
  assert.equal(saved?.rotate, 90);
  assert.equal(saved?.saturation, 120);
  assert.notEqual(saved?.x, 50);
  assert.notEqual(saved?.y, 50);

  await page.getByRole('button', { name: /Редактировать фото/ }).evaluate(button => button.click());
  await page.waitForFunction(() => {
    const image = document.getElementById('photoStoryEditorPreview');
    return !!image && image.complete && image.naturalWidth === 480;
  });
  assert.equal(await page.evaluate(() => photoStoryEditorState.preset), 'warm', 'Saved filters were not restored');
  assert.deepEqual(errors, [], 'Photo History editor produced runtime errors: ' + errors.join('; '));
  await page.close();
});


test('account controls stay honest until the private API endpoint is configured', async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem('clawWelcomeSeen', '1'));
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => {
    navigate('profile');
    openProfileSection('account');
  });
  const account = await page.evaluate(() => ({
    apiBase: window.CLAW_API_BASE,
    setupVisible: !document.getElementById('accountSetupNotice').hidden,
    loginHidden: document.getElementById('accountLoginCard').hidden,
    connectedHidden: document.getElementById('accountConnectedCard').hidden,
    syncClientReady: typeof clawSyncPush === 'function' && typeof clawSyncPull === 'function',
    menuPresent: [...document.querySelectorAll('.profile-menu-row')].some(button => button.textContent.includes('Аккаунт и синхронизация'))
  }));
  assert.equal(account.apiBase, '', 'Public API endpoint must remain empty until backend deployment');
  assert.equal(account.setupVisible, true, 'Account page must explain that server setup is still required');
  assert.equal(account.loginHidden, true, 'Login must not be offered against an unconfigured endpoint');
  assert.equal(account.connectedHidden, true, 'Cloud controls must stay hidden without a session');
  assert.equal(account.syncClientReady, true, 'Account and sync client functions must be available');
  assert.equal(account.menuPresent, true, 'Profile must include the account entry');
  const entitlement = await page.evaluate(() => {
    const inactive = guidePremiumPreviewEnabled();
    window.CLAW_PREMIUM_ACTIVE = true;
    const active = guidePremiumPreviewEnabled();
    window.CLAW_PREMIUM_ACTIVE = false;
    return { inactive, active };
  });
  assert.equal(entitlement.inactive, false, 'Premium articles must stay locked without a server-verified entitlement');
  assert.equal(entitlement.active, true, 'A verified Premium entitlement must unlock full articles');
  await page.evaluate(() => navigate('premium'));
  const plans = await page.locator('.premium-plan-action').evaluateAll(buttons => buttons.map(button => button.dataset.plan));
  assert.deepEqual(plans, ['monthly', 'yearly'], 'Premium must expose both existing subscription terms');
  assert.deepEqual(errors, [], 'Account settings produced runtime errors: ' + errors.join('; '));
  await page.close();
});
