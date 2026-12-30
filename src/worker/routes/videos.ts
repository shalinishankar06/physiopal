import type { Hono } from 'hono';
import { z } from 'zod';
import { first } from '../db';
import type { AppEnv } from '../env';
import { badRequest, forbidden, notFound } from '../http';
import { requireAppUser } from '../middleware';

const uuidSchema = z.string().uuid();

/**
 * Private video streaming. A physiotherapist can stream videos in their own
 * library; a patient can stream a video only when an active prescription
 * snapshot references it and they still have an active link with that
 * physiotherapist. The R2 bucket is never public.
 */
export function registerVideoRoutes(app: Hono<AppEnv>): void {
  app.on(['GET', 'HEAD'], '/api/videos/:id', requireAppUser, async (c) => {
    const user = c.get('user');
    const id = uuidSchema.safeParse(c.req.param('id'));
    if (!id.success) throw notFound('Video not found');
    const video = await first<{ id: string; object_key: string; physiotherapist_id: string; mime_type: string; original_name: string; size_bytes: number }>(
      c.env.DB,
      'SELECT id, object_key, physiotherapist_id, mime_type, original_name, size_bytes FROM exercise_videos WHERE id = ?',
      id.data,
    );
    if (!video) throw notFound('Video not found');
    let allowed = false;
    if (user.role === 'physiotherapist') {
      allowed = video.physiotherapist_id === user.id;
    } else if (user.role === 'patient') {
      const access = await first<{ id: string }>(
        c.env.DB,
        `SELECT pe.id FROM prescription_exercises pe
         JOIN prescriptions p ON p.id = pe.prescription_id
         JOIN doctor_patient_links l ON l.physiotherapist_id = p.physiotherapist_id AND l.patient_id = p.patient_id AND l.status = 'active'
         WHERE pe.video_id = ? AND p.patient_id = ? AND p.physiotherapist_id = ? AND p.status = 'active' LIMIT 1`,
        video.id,
        user.id,
        video.physiotherapist_id,
      );
      allowed = Boolean(access);
    }
    if (!allowed) throw forbidden('You do not have access to this video');

    const headers = new Headers({
      'Content-Type': video.mime_type,
      'Cache-Control': 'private, no-store',
      'Accept-Ranges': 'bytes',
      'Content-Disposition': `inline; filename="${video.original_name.replace(/["\r\n]/g, '_')}"`,
      'X-Content-Type-Options': 'nosniff',
    });
    const range = c.req.header('range');
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (match && (match[1] || match[2])) {
        const size = Number(video.size_bytes);
        let start: number;
        let end: number;
        if (match[1] === '') {
          const suffix = Number(match[2]);
          start = Math.max(0, size - suffix);
          end = size - 1;
        } else {
          start = Number(match[1]);
          end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
        }
        if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
          headers.set('Content-Range', `bytes */${size}`);
          return new Response(null, { status: 416, headers });
        }
        const object = await c.env.FILES.get(video.object_key, { range: { offset: start, length: end - start + 1 } });
        if (!object) throw notFound('Video file is missing');
        headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
        headers.set('Content-Length', String(end - start + 1));
        return new Response(c.req.method === 'HEAD' ? null : object.body, { status: 206, headers });
      }
    }
    const object = await c.env.FILES.get(video.object_key);
    if (!object) throw notFound('Video file is missing');
    headers.set('Content-Length', String(object.size));
    return new Response(c.req.method === 'HEAD' ? null : object.body, { status: 200, headers });
  });
}
