import { Router } from 'express';
import { sendSuccess } from '../lib/response.js';
import * as overviewService from '../services/profileOverviewService.js';

const router = Router();

// 마이페이지 요약: 직급, 경험치, 연속 기록, 완료 미션 수, 채택된 답변 수, 이번 주 일기 기록
router.get('/overview', async (req, res) => {
  sendSuccess(res, await overviewService.getOverview(req.user!.id));
});

export default router;
