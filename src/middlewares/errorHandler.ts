import type { ErrorRequestHandler } from 'express';
import { AppError } from '../lib/AppError.js';
import {
  DB_UNAVAILABLE_CODE,
  DB_UNAVAILABLE_MESSAGE,
  isDbUnavailable,
  summarizeDbOutage,
} from '../lib/dbError.js';
import { sendError } from '../lib/response.js';

export const errorHandler: ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  if (err instanceof AppError) {
    sendError(res, err.status, err.code, err.message);
    return;
  }
  // Supabase 장애(HTML 에러 페이지, Cloudflare 5xx, 네트워크 오류)는 한 줄 로그와 503 으로 바꾼다
  if (isDbUnavailable(err)) {
    console.error(summarizeDbOutage(err));
    sendError(res, 503, DB_UNAVAILABLE_CODE, DB_UNAVAILABLE_MESSAGE);
    return;
  }
  // body-parser 등이 던지는 4xx 에러
  const status = (err as { status?: number }).status;
  if (typeof status === 'number' && status >= 400 && status < 500) {
    sendError(res, status, 'BAD_REQUEST', 'Bad request');
    return;
  }
  console.error(err);
  sendError(res, 500, 'INTERNAL_ERROR', 'Internal server error');
};
