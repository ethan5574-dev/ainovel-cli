import { useEffect, useState, type ReactNode } from 'react'
import { I18nContext } from './I18nTypes'
import { translations, type TranslationKey, type UILanguage } from './translations'

const STORAGE_KEY = 'ainovel:ui_language'

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<UILanguage>(() => {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved === 'en' || saved === 'vi') return saved
    return typeof navigator !== 'undefined' && navigator.language?.startsWith('vi') ? 'vi' : 'en'
  })

  function setLang(next: UILanguage) {
    setLangState(next)
    localStorage.setItem(STORAGE_KEY, next)
  }

  function t(key: TranslationKey): string {
    return translations[lang]?.[key] ?? translations.en[key] ?? key
  }

  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])

  return (
    <I18nContext.Provider value={{ lang, setLang, t }}>
      {children}
    </I18nContext.Provider>
  )
}
