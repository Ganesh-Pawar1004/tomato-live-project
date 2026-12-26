import { z } from "zod";
export const uuid = z.string().uuid();
export const point = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });
export const orderInput = z.object({ restaurant_id: uuid, total: z.number().int().positive().max(100000000), restaurant_location: point, delivery_location: point });
export const statusInput = z.object({ status: z.enum(["ACCEPTED", "READY", "PICKED_UP", "DELIVERED", "CANCELLED"]) });
export const locationInput = point.extend({ seq: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional() });
export const actorsInput = z.object({
  riders: z.number().int().min(0).max(1000),
  restaurants: z.number().int().min(0).max(1000),
  customers: z.number().int().min(0).max(1000),
  near: point,
  rider_capacity: z.number().int().min(1).max(10).default(2),
});
export const paymentInput = z.object({ id: z.string().min(1).max(200), type: z.literal("payment.succeeded"), data: z.object({ order_id: uuid, amount: z.number().int().positive().max(100000000) }) });
export const supportInput = z.object({ order_id: uuid, question: z.string().min(1).max(1000) });
export const parse = (schema, value) => schema.parse(value);
