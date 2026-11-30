import {
  ActiveTermsEnvelopeSchema,
  ConsentStatusEnvelopeSchema,
  SubmitConsentEnvelopeSchema,
  SubmitConsentRequestSchema,
  type ActiveTerm,
  type ConsentRecord,
  type ConsentStatusData,
  type SubmitConsentRequest,
} from "../../contracts/consents"
import type { BackendHttpClient } from "../../infrastructure/http/backend-http-client"
import { getLocalClientIp } from "../../infrastructure/http/client-ip"

const CONSENT_REQUEST_TIMEOUT_MS = 15_000

/** Fetches active Terms & Conditions records (optionally filtered by language and type). */
export async function fetchActiveTerms(
  http: BackendHttpClient,
  params: { language?: string; type?: "mandatory" | "optional" } = {},
): Promise<ActiveTerm[]> {
  const search = new URLSearchParams()
  search.set("language", params.language?.trim() || "en")
  if (params.type) {
    search.set("type", params.type)
  }
  const body = await http.getJson<unknown>(
    `/api/v2/terms-and-conditions/active?${search.toString()}`,
    {},
    AbortSignal.timeout(CONSENT_REQUEST_TIMEOUT_MS),
  )
  const parsed = ActiveTermsEnvelopeSchema.safeParse(body)
  if (!parsed.success) {
    throw new Error("Backend returned an invalid active terms response")
  }
  return parsed.data.data
}

/** Fetches the current user's T&C consent status for the given language. */
export async function fetchConsentStatus(
  http: BackendHttpClient,
  language = "en",
): Promise<ConsentStatusData> {
  const query = new URLSearchParams({ language }).toString()
  const body = await http.getJson<unknown>(
    `/api/v2/me/consents/status?${query}`,
    {},
    AbortSignal.timeout(CONSENT_REQUEST_TIMEOUT_MS),
  )
  const parsed = ConsentStatusEnvelopeSchema.safeParse(body)
  if (!parsed.success) {
    throw new Error("Backend returned an invalid consent status response")
  }
  return parsed.data.data
}

/** Submits the user's consent decision (terms_id + consent) to the backend. */
export async function submitConsent(
  http: BackendHttpClient,
  payload: SubmitConsentRequest,
): Promise<ConsentRecord> {
  const validPayload = SubmitConsentRequestSchema.parse(payload)
  const clientIp = getLocalClientIp()
  const body = await http.postJson<unknown>(
    "/api/v2/me/consents",
    validPayload,
    clientIp ? { "X-Client-IP": clientIp } : {},
    AbortSignal.timeout(CONSENT_REQUEST_TIMEOUT_MS),
  )
  const parsed = SubmitConsentEnvelopeSchema.safeParse(body)
  if (!parsed.success) {
    throw new Error("Backend returned an invalid consent submission response")
  }
  return parsed.data.data
}
