import { expect, it } from "bun:test"
import { ApiErrorEnvelopeSchema, parseApiErrorEnvelope } from "../../../src/contracts/api-response"

it("accepts a field-less 400 validation error", () => {
  const body = { metadata: { code: "1000" }, error: [{ message: "Invalid request" }] }
  expect(ApiErrorEnvelopeSchema.safeParse(body).success).toBe(true)
  expect(parseApiErrorEnvelope(body)).toEqual({ code: "1000", message: "Invalid request", fieldErrors: [{ message: "Invalid request" }] })
})
