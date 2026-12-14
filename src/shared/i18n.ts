import type { Language } from './types'

export const errors = {
  en: {
    invalidProvider: 'Choose OpenAI, Anthropic, or Ollama.',
    invalidEndpoint: 'Enter an HTTPS base URL without credentials, query parameters, or an operation path. For Ollama, http://127.0.0.1:11434 is also accepted.',
    invalidFields: 'Check the name and personality fields.',
    invalidModel: 'Enter a valid model ID.',
    invalidKey: 'Enter a valid API key.',
    keyRequired: 'Enter an API key for this provider.',
    encryptionUnavailable: 'AutoChat could not encrypt this key. Unlock your system keyring and try again.',
    invalidMemory: 'Enter a memory before saving.',
    invalidTopic: 'Enter a word or phrase with at least three characters.',
    failed: 'Could not complete this action. Try again.',
  },
  es: {
    invalidProvider: 'Elige OpenAI, Anthropic u Ollama.',
    invalidEndpoint: 'Introduce una URL base HTTPS sin credenciales, parámetros ni la ruta de una operación. Para Ollama, también se acepta http://127.0.0.1:11434.',
    invalidFields: 'Revisa el nombre y los rasgos de personalidad.',
    invalidModel: 'Introduce un identificador de modelo válido.',
    invalidKey: 'Introduce una clave de API válida.',
    keyRequired: 'Introduce una clave de API para este proveedor.',
    encryptionUnavailable: 'AutoChat no pudo cifrar la clave. Desbloquea el llavero del sistema e inténtalo de nuevo.',
    invalidMemory: 'Escribe un recuerdo antes de guardar.',
    invalidTopic: 'Escribe una palabra o frase de al menos tres caracteres.',
    failed: 'No se pudo completar esta acción. Inténtalo de nuevo.',
  },
} as const

export type ErrorCode = keyof typeof errors.en
export const appError = (code: ErrorCode) => new Error(`autochat:${code}`)
export const languageOf = (value: unknown): Language => value === 'es' ? 'es' : 'en'

export const desktopText = {
  en: {
    startupTitle: 'AutoChat could not start', startupMessage: 'Check access to the local AutoChat data directory and try again.',
    recoveredTitle: 'Some local data was damaged', recoveredMessage: 'AutoChat recovered what it could and is keeping a backup of the damaged data.', recoveredDetail: 'Review your memories, blocked topics, and conversation settings before continuing.',
    exportTitle: 'Export conversation', open: 'Open AutoChat', mute: 'Mute for 1 hour', unmute: 'Unmute notifications',
    pause: 'Pause conversation', resume: 'Resume conversation', quit: 'Quit AutoChat', unread: 'unread',
  },
  es: {
    startupTitle: 'AutoChat no pudo arrancar', startupMessage: 'Revisa el acceso a los datos locales de AutoChat e inténtalo de nuevo.',
    recoveredTitle: 'Algunos datos locales estaban dañados', recoveredMessage: 'AutoChat recuperó lo que pudo y guardó una copia de los datos dañados.', recoveredDetail: 'Revisa tus recuerdos, temas bloqueados y ajustes de conversación antes de continuar.',
    exportTitle: 'Exportar conversación', open: 'Abrir AutoChat', mute: 'Silenciar durante 1 hora', unmute: 'Reactivar avisos',
    pause: 'Pausar conversación', resume: 'Reanudar conversación', quit: 'Salir de AutoChat', unread: 'sin leer',
  },
} as const
