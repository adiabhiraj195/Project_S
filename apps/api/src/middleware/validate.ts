import { z } from "zod";
import { uuidSchema } from "@story-engine/contracts";

export function parseWithSchema<TSchema extends z.ZodTypeAny>(
  schema: TSchema,
  data: unknown,
): z.infer<TSchema> {
  return schema.parse(data) as z.infer<TSchema>;
}

export function parseUuidParam(value: unknown, paramName: string): string {
  const result = uuidSchema.safeParse(value);
  if (!result.success) {
    throw new z.ZodError([
      {
        code: z.ZodIssueCode.invalid_string,
        validation: "uuid",
        path: [paramName],
        message: `${paramName} must be a valid UUID`,
      },
    ]);
  }
  return result.data;
}
