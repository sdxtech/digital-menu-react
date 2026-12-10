import type { EulaContent } from './eula-content'

export type EulaDocument = {
  version: number
  title: string
  body: string
  content?: EulaContent
  publishedAt: string
}

export type EulaStatus =
  | ({ required: true } & EulaDocument)
  | { required: false; version: number | null }

export const eulaStatusKey = ['eula', 'status'] as const

export const formatEulaDate = (date: string) =>
  `${new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'medium',
    timeZone: 'Asia/Jakarta',
  }).format(new Date(date))} WIB`
