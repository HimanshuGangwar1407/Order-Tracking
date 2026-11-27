import { z } from "zod";

/**
 * Payload shapes for the simulated courier. A real courier's `types.ts` holds the zod schemas
 * for its API responses and webhook bodies, written from the courier's documentation.
 */
export const mockTrackingEventSchema = z.object({
  rawStatus: z.string().min(1),
  rawCode: z.string().nullish(),
  description: z.string().nullish(),
  location: z.string().nullish(),
  lat: z.number().nullish(),
  lng: z.number().nullish(),
  occurredAt: z.iso.datetime({ offset: true }),
});

export const mockWebhookUpdateSchema = z.object({
  awb: z.string().min(1),
  events: z.array(mockTrackingEventSchema),
});

/** A webhook body is one update or an array of them. */
export const mockWebhookBodySchema = z.union([mockWebhookUpdateSchema, z.array(mockWebhookUpdateSchema)]);

export type MockWebhookUpdate = z.infer<typeof mockWebhookUpdateSchema>;
