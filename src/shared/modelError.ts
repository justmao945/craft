import { z } from 'zod'

/** Provider error envelope shared by chat, tools, speech and image uploads. */
export const ModelErrorSchema = z.object({ error: z.object({ message: z.string() }) })
