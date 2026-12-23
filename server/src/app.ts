import { createServer, type Server as HttpServer } from 'node:http';
import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import mongoose from 'mongoose';
import { config } from './config.js';
import { authRouter } from './routes/auth.js';
import { usersRouter } from './routes/users.js';
import { conversationsRouter } from './routes/conversations.js';
import { uploadsRouter } from './routes/uploads.js';
import { messagesRouter } from './routes/messages.js';
import { linkPreviewRouter } from './routes/linkPreview.js';
import { gifsRouter } from './routes/gifs.js';
import { pushRouter } from './routes/push.js';
import { aiRouter } from './routes/ai.js';
import { HttpError } from './services/chatService.js';
import { createSocketServer } from './sockets/index.js';

export function createApp(): { app: express.Express; httpServer: HttpServer } {
  const app = express();
  const httpServer = createServer(app);
  const io = createSocketServer(httpServer);

  app.set('trust proxy', 1); // Railway sits behind a proxy
  app.use(helmet());
  app.use(cors({ origin: config.CLIENT_ORIGIN, credentials: true }));
  app.use(express.json({ limit: '1mb' }));

  const writeLimiter = rateLimit({
    windowMs: 60_000,
    limit: 120,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
  });
  const authLimiter = rateLimit({
    windowMs: 60_000,
    limit: 30,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'daves-flow-chat-api',
      db: mongoose.connection.readyState === 1 ? 'connected' : 'not-connected',
      time: new Date().toISOString(),
    });
  });

  app.use('/api/auth', authLimiter, authRouter);
  app.use('/api/users', writeLimiter, usersRouter);
  app.use('/api/conversations', writeLimiter, conversationsRouter(io));
  app.use('/api/uploads', writeLimiter, uploadsRouter);
  app.use('/api/messages', writeLimiter, messagesRouter);
  app.use('/api/link-preview', writeLimiter, linkPreviewRouter);
  app.use('/api/gifs', writeLimiter, gifsRouter);
  app.use('/api/push', writeLimiter, pushRouter);
  app.use('/api/ai', aiRouter); // own stricter per-user limiter inside

  app.use((_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  // Central error handler: HttpError carries its status, everything else 500.
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    // express.json() failures (malformed JSON, body too large) carry a
    // 4xx status — surface that instead of a generic 500.
    const status =
      typeof err === 'object' && err !== null && 'status' in err
        ? (err as { status?: unknown }).status
        : undefined;
    if (typeof status === 'number' && status >= 400 && status < 500) {
      res.status(status).json({
        error: status === 413 ? 'Request body too large' : 'Malformed request body',
      });
      return;
    }
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  });

  return { app, httpServer };
}
