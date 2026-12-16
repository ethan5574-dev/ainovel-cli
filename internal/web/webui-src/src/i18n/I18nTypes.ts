import { createContext } from 'react'
import type { TranslationKey, UILanguage } from './translations'

export interface I18nContextType {
  lang: UILanguage
  setLang: (lang: UILanguage) => void
  t: (key: TranslationKey) => string
}

export const I18nContext = createContext<I18nContextType | null>(null)
