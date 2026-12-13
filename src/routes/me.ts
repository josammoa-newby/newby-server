import { Router } from 'express';
import { sendSuccess } from '../lib/response.js';
import { rateLimit } from '../middlewares/rateLimit.js';
import * as accountService from '../services/accountService.js';
import { DELETE_RATE_LIMIT } from '../services/accountFlow.js';
import { validateAccountDelete } from '../services/accountValidation.js';
import * as profileService from '../services/profileService.js';
import * as statsService from '../services/statsService.js';
import { validateProfileUpdate } from '../services/authValidation.js';

const router = Router();

const deleteLimit = rateLimit(DELETE_RATE_LIMIT);

router.patch('/', async (req, res) => {
  sendSuccess(
    res,
    await profileService.updateMyProfile(req.user!.id, validateProfileUpdate(req.body)),
  );
});

// 경험치 · 직급 · 연속 기록
router.get('/stats', async (req, res) => {
  sendSuccess(res, await statsService.getStats(req.user!.id));
});

// 회원 탈퇴. 비밀번호를 한 번 더 확인한 뒤 auth user 를 삭제한다. (나머지 데이터는 외래 키 cascade)
router.delete('/', deleteLimit, async (req, res) => {
  const { password } = validateAccountDelete(req.body);
  sendSuccess(res, await accountService.deleteAccount(req.user!.id, password));
});

export default router;
