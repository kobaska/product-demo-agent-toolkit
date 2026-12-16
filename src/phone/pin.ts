import { z } from 'zod'

export interface PhonePin {
  role: string
  label: string
  id: string
  nth: number
  of: number
  box: number[]
}

export const phonePin: z.ZodType<PhonePin> = z.strictObject({
  role: z.string(),
  label: z.string(),
  id: z.string(),
  nth: z.number().int(),
  of: z.number().int(),
  box: z.array(z.number()).length(4),
})
