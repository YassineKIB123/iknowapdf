import { useCallback } from "react";
import { useLanguage } from "@/context/LanguageContext";

/** For words that only one tool uses: `say("Size", "Taille", "Tamaño", "Размер", "الحجم")`. */
export function useWords() {
  const { language } = useLanguage();
  return useCallback((en: string, fr: string, es: string, ru: string, ar: string) => ({ EN: en, FR: fr, ES: es, RU: ru, AR: ar })[language], [language]);
}
