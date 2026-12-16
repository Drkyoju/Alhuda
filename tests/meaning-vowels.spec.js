const { test, expect } = require('@playwright/test');

test('vowels that change the word stay the word the student reads', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#app-loading')).toBeHidden({ timeout: 30000 });
  await page.waitForFunction(() => typeof fixMeaningChangingVowels === 'function' && window.QUESTIONS_BANK);
  await page.evaluate(async () => {
    if (typeof ensureSpeechMapsLoaded === 'function') await ensureSpeechMapsLoaded();
    if (typeof seedQuestionsFromBundle === 'function') seedQuestionsFromBundle();
  });
  const shown = await page.evaluate(() => {
    const find = (id) => {
      for (const book of ['tawheed', 'usool', 'nawawi']) {
        const q = (QUESTIONS[book] || []).find((row) => row.id.startsWith(id));
        if (q) return q;
      }
      return null;
    };
    const paint = (id) => {
      const q = find(id);
      return {
        q: displayFieldText(q, 'q', q.q),
        a: (q.a || []).map((opt, i) => displayFieldText(q, 'a' + i, opt)),
      };
    };
    return {
      kept: {
        amr: fixMeaningChangingVowels('مِنْ أَمْرِ'),
        age: fixMeaningChangingVowels('كَمْ عُمْرُ النَّبِيِّ'),
        lahw: fixMeaningChangingVowels('الْخَلْقِ لِلَّهْوِ'),
        intend: fixMeaningChangingVowels('مَنْ هَمَّ بِحَسَنَةٍ'),
        angel: fixMeaningChangingVowels('الرِّيحُ مَلَكٌ'),
        created: fixMeaningChangingVowels('خَلَقَ اللَّهُ'),
        ashari: fixMeaningChangingVowels('حَدِيثُ أَبِي مَالِكٍ الْأَشْعَرِيِّ'),
        nawawi: fixMeaningChangingVowels('يَحْيَى بْنُ شَرَفٍ النَّوَوِيِّ'),
        abd: fixMeaningChangingVowels('مُحَمَّدٍ بْنُ عَبْدٌ الْوَهَّابِ'),
        fast: fixMeaningChangingVowels('صَوْمٌ رَمَضَانَ'),
        seventy: fixMeaningChangingVowels('فِي حَدِيثٍ السَّبْعِينَ'),
        shafa: fixMeaningChangingVowels('شَفَاعَةٌ النَّبِيِّ'),
        khudri: fixMeaningChangingVowels('أَبُو سَعِيدٍ الْخُدْرِيُّ'),
      },
      ilm: paint('17d8ac53'),
      knowledge: paint('3e9ff1c7'),
      creation: paint('075d3586'),
      matter: paint('196b5c4c'),
      scholars: paint('31c21ea2'),
      changed: paint('b08eb9e5'),
      types: paint('410ca1b0'),
      fever: paint('75617456'),
      cut: paint('de4b07b3'),
      ifNot: paint('e5367815'),
      kahin: paint('f48ef856'),
    };
  });

  expect(shown.kept.amr).toBe('مِنْ أَمْرِ');
  expect(shown.kept.age).toBe('كَمْ عُمْرُ النَّبِيِّ');
  expect(shown.kept.lahw).toBe('الْخَلْقِ لِلَّهْوِ');
  expect(shown.kept.intend).toBe('مَنْ هَمَّ بِحَسَنَةٍ');
  expect(shown.kept.angel).toBe('الرِّيحُ مَلَكٌ');
  expect(shown.kept.created).toContain('خَلَقَ اللَّهُ');
  expect(shown.kept.ashari).toBe('حَدِيثُ أَبِي مَالِكٍ الْأَشْعَرِيِّ');
  expect(shown.kept.nawawi).toBe('يَحْيَى بْنُ شَرَفٍ النَّوَوِيِّ');
  expect(shown.kept.abd).toBe('مُحَمَّدٍ بْنُ عَبْدِ الْوَهَّابِ');
  expect(shown.kept.fast).toBe('صَوْمُ رَمَضَانَ');
  expect(shown.kept.seventy).toBe('فِي حَدِيثِ السَّبْعِينَ');
  expect(shown.kept.shafa).toBe('شَفَاعَةُ النَّبِيِّ');
  expect(shown.kept.khudri).toBe('أَبُو سَعِيدٍ الْخُدْرِيُّ');

  expect(shown.ilm.q).toContain('عِلْمُ مَنَازِلِ');
  expect(shown.ilm.q).not.toContain('عَلَّمَ');
  expect(shown.knowledge.q).toContain('فِي عِلْمِ');
  expect(shown.creation.q).toContain('خَلْقُ الْإِنْسَانِ');
  expect(shown.creation.q).not.toContain('خَلَقَ');
  expect(shown.matter.a[0]).toBe('مَعْصِيَةُ اللَّهِ');
  expect(shown.matter.a[1]).toBe('أَمْرٌ مُبَاحٌ');
  expect(shown.scholars.q).toContain('هُمْ عُلَمَاءُ');
  expect(shown.scholars.q).not.toContain('هَمَّ');
  expect(shown.changed.q.startsWith('غَيَّرَ النَّبِيُّ')).toBe(true);
  expect(shown.types.q).toContain('أَنْوَاعُ التَّوْحِيدِ ثَلَاثَةٌ');
  expect(shown.fever.q).toContain('مِنَ الْحُمَّى');
  expect(shown.fever.q).toContain('قَطَعَهُ');
  expect(shown.cut.a[0]).toBe('قَطَعَهُ');
  expect(shown.ifNot.a[0]).toContain('فَإِنْ لَمْ');
  expect(shown.ifNot.a[0]).not.toContain('فَإِنَّ');
  expect(shown.kahin.a[0]).toContain('فَإِنْ صَدَّقَهُمْ');
});
