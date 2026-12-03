import { z } from 'zod';

const envSchema = z.object({
  VITE_API_BASE_URL: z.string().url(),
  VITE_RISK_FORECAST_ENABLED: z.string().optional().transform(value => value === 'true'),
  VITE_LOCAL_NATIONAL_FORECAST: z.string().optional().transform(value => value === 'true'),
});

const parsed = envSchema.safeParse(import.meta.env);

if (!parsed.success) {
  console.error(
    '❌ Invalid environment variables:',
    parsed.error.flatten().fieldErrors,
  );
  throw new Error('Missing or invalid environment variables');
}

export const env = parsed.data;
