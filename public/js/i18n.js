(function registerTopicTranslator() {
  const topicKeys = {
    'academic process': 'student.topics.academicProcess',
    library: 'student.topics.library',
    cafeteria: 'student.topics.cafeteria',
    'it services': 'student.topics.itServices',
    other: 'student.topics.other',
    course: 'student.topics.course',
    teacher: 'student.topics.teacher'
  };
  const englishNames = {
    'student.topics.academicProcess': 'Academic Process',
    'student.topics.library': 'Library',
    'student.topics.cafeteria': 'Cafeteria',
    'student.topics.itServices': 'IT Services',
    'student.topics.other': 'Other',
    'student.topics.course': 'Course',
    'student.topics.teacher': 'Teacher'
  };
  window.translateTopicName = name => {
    const source = String(name ?? '');
    const key = topicKeys[source.trim().toLocaleLowerCase('en')];
    if (!key) return source;
    return window.i18next?.isInitialized ? window.i18next.t(key) : englishNames[key];
  };
})();

(async () => {
  try {
    const languages = ['en', 'kk', 'ru'];
    const responses = await Promise.all(languages.map(lng => fetch(`/locales/${lng}.json`)));
    if (responses.some(response => !response.ok)) throw new Error('Could not load language files.');
    const resources = {};
    for (let index = 0; index < languages.length; index += 1) {
      resources[languages[index]] = { translation: await responses[index].json() };
    }

    await i18next.use(i18nextBrowserLanguageDetector).init({
      resources,
      fallbackLng: 'en',
      supportedLngs: languages,
      detection: {
        order: ['localStorage', 'navigator'],
        caches: ['localStorage'],
        convertDetectedLanguage: language => {
          const base = language.toLowerCase().split(/[-_]/)[0];
          return base === 'kz' ? 'kk' : base;
        }
      },
      interpolation: { escapeValue: false }
    });

    const languageSelect = document.querySelector('#language-select');
    function updateTranslations() {
      const language = i18next.resolvedLanguage || i18next.language || 'en';
      document.documentElement.lang = language;
      if (languageSelect) languageSelect.value = language;

      document.querySelectorAll('[data-i18n]').forEach(element => {
        const translation = i18next.t(element.dataset.i18n);
        if (element.hasAttribute('data-i18n-html')) {
          element.innerHTML = translation;
          return;
        }
        const textNode = [...element.childNodes].find(node => node.nodeType === Node.TEXT_NODE);
        if (textNode) textNode.textContent = translation;
        else element.prepend(document.createTextNode(translation));
      });
      document.querySelectorAll('[data-i18n-placeholder]').forEach(element => {
        element.setAttribute('placeholder', i18next.t(element.dataset.i18nPlaceholder));
      });
      document.querySelectorAll('[data-i18n-aria-label]').forEach(element => {
        element.setAttribute('aria-label', i18next.t(element.dataset.i18nAriaLabel));
      });
      window.dispatchEvent(new Event('app:languageChanged'));
    }

    languageSelect?.addEventListener('change', () => {
      i18next.changeLanguage(languageSelect.value).catch(error => console.error('Could not change language:', error));
    });
    i18next.on('languageChanged', updateTranslations);
    updateTranslations();
  } catch (error) {
    console.error('Could not initialize translations:', error);
  }
})();
