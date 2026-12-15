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
      assert.equal(overview.cards, 31, 'All Guide articles must be present in topic rails');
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
