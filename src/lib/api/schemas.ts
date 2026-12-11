/** Request/response schemas shared by API routes and the client. */
import { z } from 'zod';
import type { SpoilerLevel } from '@/lib/types';

const spoilerLevel = z.union([z.literal(0), z.literal(25), z.literal(50), z.literal(75), z.literal(100)]);

export const MIN_TRACKS = 10;
export const MAX_TRACKS = 60;

export const generateRequestSchema = z.object({
  artistMbid: z.string().trim().min(1).max(64),
  spoilerLevel: spoilerLevel.default(50 satisfies SpoilerLevel),
  targetLength: z.number().int().min(MIN_TRACKS).max(MAX_TRACKS).default(25),
  includeRelatedArtists: z.boolean().default(true),
  revealSurprises: z.boolean().default(false),
  seed: z.number().int().min(0).max(0xffffffff).optional(),
});
export type GenerateRequest = z.infer<typeof generateRequestSchema>;

/** What the browser sees: no `source`, so setlist songs are indistinguishable. */
export const previewItemSchema = z.object({
  title: z.string().min(1).max(300),
  artistName: z.string().min(1).max(300),
  albumTitle: z.string().max(300).optional(),
});
export type PreviewItem = z.infer<typeof previewItemSchema>;

export interface GenerateResponse {
  artist: { mbid: string; name: string };
  tourName?: string;
  showsConsidered: number;
  seed: number;
  generatedAt: string;
  items: PreviewItem[];
}

export const exportRequestSchema = z.object({
  provider: z.literal('spotify').default('spotify'),
  playlistName: z.string().trim().min(1).max(100),
  description: z.string().max(300).optional(),
  items: z.array(previewItemSchema).min(1).max(MAX_TRACKS),
});
export type ExportRequest = z.infer<typeof exportRequestSchema>;

export interface ExportResponse {
  playlistUrl: string;
  matched: number;
  unmatched: PreviewItem[];
}
