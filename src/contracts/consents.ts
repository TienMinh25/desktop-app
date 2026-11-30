import { z } from "zod"
import { createApiSuccessEnvelopeSchema } from "./api-response"

export const ConsentTermStatusSchema = z
  .object({
    terms_id: z.number().int().nonnegative(),
    type: z.string(),
    version: z.string(),
    language: z.string(),
    accepted: z.boolean(),
    needs_consent: z.boolean(),
    consented_at: z.string().nullable().optional(),
  })
  .loose()

export const ConsentStatusDataSchema = z
  .object({
    can_continue: z.boolean(),
    mandatory: ConsentTermStatusSchema.nullable().optional(),
    optional: ConsentTermStatusSchema.nullable().optional(),
  })
  .loose()

export const ConsentStatusEnvelopeSchema = createApiSuccessEnvelopeSchema(ConsentStatusDataSchema)

export const SubmitConsentRequestSchema = z
  .object({
    terms_id: z.number().int().positive(),
    consent: z.boolean(),
  })
  .strict()

export const ConsentRecordSchema = z.object({
  id: z.number().int(),
  user_id: z.number().int(),
  ldap: z.string(),
  user_name: z.string(),
  terms_id: z.number().int(),
  type: z.enum(["mandatory", "optional"]),
  version: z.string(),
  language: z.string(),
  consent: z.boolean(),
  consented_at: z.string(),
  consented_ip: z.string().nullable().optional(),
})

export const SubmitConsentEnvelopeSchema = createApiSuccessEnvelopeSchema(ConsentRecordSchema)

export const ActiveTermSchema = z
  .object({
    id: z.number().int().positive(),
    type: z.enum(["mandatory", "optional"]),
    version: z.string(),
    language: z.string(),
    title: z.string(),
    content: z.string(),
    is_active: z.boolean(),
    created_by: z.string().nullable().optional(),
    updated_by: z.string().nullable().optional(),
    created_at: z.string().optional(),
    updated_at: z.string().optional(),
  })
  .loose()

export const ActiveTermsEnvelopeSchema = createApiSuccessEnvelopeSchema(z.array(ActiveTermSchema))

export type ConsentTermStatus = z.infer<typeof ConsentTermStatusSchema>
export type ConsentStatusData = z.infer<typeof ConsentStatusDataSchema>
export type SubmitConsentRequest = z.infer<typeof SubmitConsentRequestSchema>
export type ConsentRecord = z.infer<typeof ConsentRecordSchema>
export type ActiveTerm = z.infer<typeof ActiveTermSchema>
