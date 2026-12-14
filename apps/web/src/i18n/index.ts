import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import LanguageDetector from 'i18next-browser-languagedetector';
import es from './locales/es.json';
import en from './locales/en.json';
import pt from './locales/pt.json';

i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources: {
      es: { translation: es },
      en: { translation: en },
      pt: { translation: pt },
    },
    fallbackLng: 'es',
    supportedLngs: ['es', 'en', 'pt'],
    interpolation: { escapeValue: false },
    // Se entra siempre en español: NO se toma el idioma del navegador (pedido del 13/12; antes un
    // navegador en inglés o portugués abría el sitio en ese idioma). Solo cambia si el link trae
    // ?lng=en|pt o si el visitante ya eligió otro idioma con el selector (queda en la cookie).
    detection: {
      order: ['querystring', 'cookie'],
      lookupQuerystring: 'lng',
      // Cookie nueva a propósito: la anterior (et_lang) también guardaba el idioma detectado del
      // navegador, así que quien entró con el navegador en inglés seguía en inglés. Con el nombre nuevo
      // todos arrancan una vez en español y desde ahí solo cuenta lo que elijan con el selector.
      lookupCookie: 'et_idioma',
      caches: ['cookie'],
    },
  });

export default i18n;
