import { Router } from 'express';
import { DB_UNAVAILABLE_CODE, DB_UNAVAILABLE_MESSAGE } from '../lib/dbError.js';
import { sendSuccess } from '../lib/response.js';
import { checkHealth } from '../services/healthService.js';

const router = Router();

// 인증 없음. status 는 기존 응답과의 호환을 위해 유지한다
router.get('/', async (_req, res) => {
  const health = await checkHealth();
  if (health.ok) {
    sendSuccess(res, { status: 'ok', ...health });
    return;
  }
  res.status(503).json({
    success: false,
    data: health,
    error: { code: DB_UNAVAILABLE_CODE, message: DB_UNAVAILABLE_MESSAGE },
  });
});

export default router;
